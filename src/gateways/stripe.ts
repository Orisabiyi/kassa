import { GatewayError, ValidationError, WebhookSignatureError } from "../errors";
import { getHeader, verifyHmacHex } from "../internal/crypto";
import { requestJson } from "../internal/http";
import type {
  Gateway,
  Headers,
  InitializeRequest,
  InitializeResponse,
  PaymentMethod,
  PaymentStatus,
  VerifyResult,
  WebhookEvent,
} from "../types";

export interface StripeOptions {
  /** Secret key (sk_test_… or sk_live_…). */
  secretKey: string;
  /** Webhook endpoint signing secret (whsec_…). */
  webhookSecret: string;
  /** Name to show customers. Default "Stripe". */
  displayName?: string;
  /**
   * Ways to pay on your Stripe checkout, as Stripe payment method types ("card", "link",
   * "sepa_debit", "ideal", …). Default ["card"]; list the others you've enabled in Stripe.
   */
  paymentMethods?: PaymentMethod[];
  /** Override the currencies this account can charge. */
  supportedCurrencies?: string[];
  /** Reject webhooks signed more than this long ago, to stop replays. Default 300s. */
  webhookToleranceSeconds?: number;
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
  /** Clock in milliseconds, injectable for tests. */
  now?: () => number;
}

interface CheckoutSession {
  id: string;
  url: string | null;
  /** "open", "complete" or "expired". */
  status: string;
  /** "paid", "unpaid" or "no_payment_required". */
  payment_status: string;
  amount_total: number | null;
  currency: string | null;
}

/**
 * Stripe adapter using Checkout Sessions: Stripe's hosted payment page.
 * Written against the public API docs: https://docs.stripe.com/api/checkout/sessions
 */
export class StripeGateway implements Gateway {
  readonly id = "stripe";
  readonly displayName: string;
  readonly supportedCurrencies: readonly string[];
  readonly paymentMethods: readonly PaymentMethod[];
  private readonly baseUrl: string;
  private readonly http: { fetch: typeof fetch; timeoutMs: number };
  private readonly now: () => number;

  constructor(private readonly options: StripeOptions) {
    if (!options.secretKey) throw new Error("StripeGateway: secretKey is required.");
    if (!options.webhookSecret) throw new Error("StripeGateway: webhookSecret is required.");
    this.displayName = options.displayName ?? "Stripe";
    this.supportedCurrencies = options.supportedCurrencies ?? ["USD", "EUR", "GBP", "CAD", "AUD"];
    this.paymentMethods = options.paymentMethods ?? ["card"];
    this.baseUrl = options.baseUrl ?? "https://api.stripe.com";
    this.http = { fetch: options.fetch ?? fetch, timeoutMs: options.timeoutMs ?? 10_000 };
    this.now = options.now ?? Date.now;
  }

  async initialize(request: InitializeRequest): Promise<InitializeResponse> {
    if (!request.callbackUrl) {
      throw new ValidationError("stripe: callbackUrl is required; Stripe sends the customer there after paying.");
    }
    const form = new URLSearchParams({
      mode: "payment",
      success_url: request.callbackUrl,
      customer_email: request.customer.email,
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": request.money.currency.toLowerCase(),
      "line_items[0][price_data][unit_amount]": String(request.money.amount),
      "line_items[0][price_data][product_data][name]": request.description ?? "Payment",
    });
    if (request.cancelUrl) form.set("cancel_url", request.cancelUrl);
    if (request.paymentMethod) form.set("payment_method_types[0]", request.paymentMethod);
    for (const [key, value] of Object.entries(request.metadata ?? {})) {
      form.set(`metadata[${key}]`, value);
    }
    // Set last so caller metadata can't overwrite it. Everything in this body must stay the same
    // across retries of one idempotency key: Stripe rejects a reused Idempotency-Key whose
    // parameters changed, which is why Kassa's random per-call reference isn't sent.
    form.set("metadata[kassa_idempotency_key]", request.idempotencyKey);

    const session = (await requestJson(
      this.id,
      `${this.baseUrl}/v1/checkout/sessions`,
      {
        method: "POST",
        headers: {
          ...this.headers(),
          "Content-Type": "application/x-www-form-urlencoded",
          // Stripe's own idempotency, as a second layer under Kassa's.
          "Idempotency-Key": `${request.idempotencyKey}:stripe`,
        },
        body: form.toString(),
      },
      this.http,
    )) as Partial<CheckoutSession>;

    if (!session.id || !session.url) {
      throw new GatewayError("stripe: response had no checkout session", this.id, true);
    }
    return { reference: session.id, checkout: { type: "redirect", url: session.url }, raw: session };
  }

  async verify(reference: string): Promise<VerifyResult> {
    const session = (await requestJson(
      this.id,
      `${this.baseUrl}/v1/checkout/sessions/${encodeURIComponent(reference)}`,
      { method: "GET", headers: this.headers() },
      this.http,
    )) as Partial<CheckoutSession>;

    if (typeof session.status !== "string" || typeof session.payment_status !== "string") {
      throw new GatewayError("stripe: response had no checkout session", this.id, true);
    }
    return {
      gateway: this.id,
      reference,
      status: mapStatus(session.status, session.payment_status),
      money: moneyOf(session),
      raw: session,
    };
  }

  async parseWebhook(rawBody: string, headers: Headers): Promise<WebhookEvent> {
    const header = getHeader(headers, "stripe-signature");
    if (!header) throw new WebhookSignatureError("stripe: missing Stripe-Signature", this.id);

    // Format: t=<unix seconds>,v1=<hex>[,v1=<hex>…]
    let timestamp: string | undefined;
    const signatures: string[] = [];
    for (const part of header.split(",")) {
      const [key, value] = part.split("=", 2).map((s) => s.trim());
      if (key === "t") timestamp = value;
      if (key === "v1" && value) signatures.push(value);
    }
    if (!timestamp || signatures.length === 0) {
      throw new WebhookSignatureError("stripe: malformed Stripe-Signature", this.id);
    }

    const signedPayload = `${timestamp}.${rawBody}`;
    if (!(await verifyHmacHex("SHA-256", this.options.webhookSecret, signedPayload, signatures))) {
      throw new WebhookSignatureError("stripe: invalid webhook signature", this.id);
    }
    const ageSeconds = Math.abs(this.now() / 1000 - Number(timestamp));
    if (!Number.isFinite(ageSeconds) || ageSeconds > (this.options.webhookToleranceSeconds ?? 300)) {
      throw new WebhookSignatureError("stripe: webhook timestamp outside tolerance", this.id);
    }

    const event = JSON.parse(rawBody) as {
      id?: string;
      type?: string;
      data?: { object?: Partial<CheckoutSession> };
    };
    const session = event.data?.object ?? {};
    return {
      id: event.id,
      gateway: this.id,
      type: eventType(event.type, session.payment_status),
      reference: session.id,
      money: moneyOf(session),
      raw: event,
    };
  }

  private headers(): Record<string, string> {
    return { Authorization: `Bearer ${this.options.secretKey}` };
  }
}

function mapStatus(status: string, paymentStatus: string): PaymentStatus {
  if (paymentStatus === "paid") return "succeeded";
  if (status === "expired") return "failed";
  // "open" (not paid yet), or "complete" but "unpaid" (a delayed method like a bank debit).
  return "pending";
}

function eventType(type: string | undefined, paymentStatus: string | undefined): WebhookEvent["type"] {
  switch (type) {
    case "checkout.session.completed":
      // Delayed payment methods complete the session before the money arrives; their result
      // comes later as async_payment_succeeded or async_payment_failed.
      return paymentStatus === "paid" ? "payment.succeeded" : "unknown";
    case "checkout.session.async_payment_succeeded":
      return "payment.succeeded";
    case "checkout.session.async_payment_failed":
    case "checkout.session.expired":
      return "payment.failed";
    default:
      return "unknown";
  }
}

function moneyOf(session: Partial<CheckoutSession>): VerifyResult["money"] {
  return typeof session.amount_total === "number" && session.currency
    ? { amount: session.amount_total, currency: session.currency.toUpperCase() }
    : undefined;
}
