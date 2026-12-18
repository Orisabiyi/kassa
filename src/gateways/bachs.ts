import { GatewayError, ValidationError, WebhookSignatureError } from "../errors";
import { getHeader, verifyHmacHex } from "../internal/crypto";
import { requestJson } from "../internal/http";
import type {
  Gateway,
  Headers,
  InitializeRequest,
  InitializeResponse,
  Money,
  PaymentMethod,
  PaymentStatus,
  VerifyResult,
  WebhookEvent,
} from "../types";

export interface BachsOptions {
  /** `sk_sandbox_…` keys talk to the sandbox, `sk_live_…` keys to production. */
  secretKey: string;
  /** The signing secret of your webhook endpoint, from Developer Portal → Webhooks. */
  webhookSecret: string;
  displayName?: string;
  /**
   * Ways to pay on your Bachs checkout. Default ["card", "bank_transfer", "mobile_money"]; add
   * "opay" or "crypto" if you've enabled them.
   */
  paymentMethods?: PaymentMethod[];
  supportedCurrencies?: string[];
  /** Reject webhooks signed more than this long ago, to stop replays. Default 300s. */
  webhookToleranceSeconds?: number;
  /** Defaults to the sandbox for `sk_sandbox_` keys and to production otherwise. */
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
  /** Clock in milliseconds, injectable for tests. */
  now?: () => number;
}

interface Charge {
  status: string;
  amount: string;
  currency: string;
}

interface CheckoutSession {
  checkout_id: string;
  checkout_url: string;
  status: string; // "open", "completed", "expired" or "cancelled"
  payment_status: string | null; // "succeeded", "processing", "failed", …
  amount: string;
  currency: string;
  charge: Charge | null; // null until the customer submits a payment
}

/** Charge statuses that mean the money was collected. */
const PAID = new Set(["succeeded", "accepted", "overpaid", "partially_refunded"]);

/** Currencies with no minor unit: Kassa's amount is already whole francs or shillings. */
const ZERO_DECIMAL = new Set(["BIF", "CLP", "DJF", "GNF", "JPY", "KMF", "KRW", "PYG", "RWF", "UGX", "VND", "XAF", "XOF", "XPF"]);

const MOBILE_MONEY = new Set(["GHS", "KES", "MWK", "RWF", "TZS", "UGX", "XAF", "XOF", "ZMW"]);

/**
 * Bachs adapter using Checkout Sessions: Bachs's hosted payment page.
 * Written against the public API docs: https://docs.bachs.io/guides/checkout/checkout-sessions
 */
export class BachsGateway implements Gateway {
  readonly id = "bachs";
  readonly displayName: string;
  readonly supportedCurrencies: readonly string[];
  readonly paymentMethods: readonly PaymentMethod[];
  private readonly baseUrl: string;
  private readonly http: { fetch: typeof fetch; timeoutMs: number };
  private readonly now: () => number;

  constructor(private readonly options: BachsOptions) {
    if (!options.secretKey) throw new Error("BachsGateway: secretKey is required.");
    if (!options.webhookSecret) throw new Error("BachsGateway: webhookSecret is required.");

    this.displayName = options.displayName ?? "Bachs";
    this.supportedCurrencies = options.supportedCurrencies ?? [
      "USD", "GBP", "EUR", "CAD", "AUD", "NGN", "GHS", "KES", "MWK", "RWF", "TZS", "UGX", "XAF", "XOF", "ZMW",
    ];
    this.paymentMethods = options.paymentMethods ?? ["card", "bank_transfer", "mobile_money"];
    this.baseUrl =
      options.baseUrl ??
      (options.secretKey.startsWith("sk_sandbox_") ? "https://sandbox-api.bachs.io" : "https://api.bachs.io");
    this.http = { fetch: options.fetch ?? fetch, timeoutMs: options.timeoutMs ?? 10_000 };
    this.now = options.now ?? Date.now;
  }

  async initialize(request: InitializeRequest): Promise<InitializeResponse> {
    const { currency } = request.money;

    // Everything in this body must stay the same across retries of one idempotency key, which is
    // why Kassa's random per-call reference isn't sent.
    const body = {
      pricing: { currency, amount: toMajor(request.money.amount, currency) },
      customer: { email: request.customer.email, name: request.customer.name },
      success_url: request.callbackUrl,
      cancel_url: request.cancelUrl,
      payment_method_types: request.paymentMethod ? [toCorridor(request.paymentMethod, currency)] : undefined,
      // Set last so caller metadata can't overwrite it.
      metadata: { ...request.metadata, kassa_idempotency_key: request.idempotencyKey },
    };

    const session = (await requestJson(
      this.id,
      `${this.baseUrl}/v1/checkout-sessions`,
      {
        method: "POST",
        headers: {
          ...this.headers(),
          "Content-Type": "application/json",
          // Bachs's own idempotency, as a second layer under Kassa's.
          "Idempotency-Key": `${request.idempotencyKey}:bachs`,
        },
        body: JSON.stringify(body),
      },
      this.http,
    )) as Partial<CheckoutSession>;

    if (!session.checkout_id || !session.checkout_url) {
      throw new GatewayError("bachs: response had no checkout session", this.id, true);
    }

    return { reference: session.checkout_id, checkout: { type: "redirect", url: session.checkout_url }, raw: session };
  }

  async verify(reference: string): Promise<VerifyResult> {
    const session = (await requestJson(
      this.id,
      `${this.baseUrl}/v1/checkout-sessions/${encodeURIComponent(reference)}`,
      { method: "GET", headers: this.headers() },
      this.http,
    )) as Partial<CheckoutSession>;

    if (typeof session.status !== "string") {
      throw new GatewayError("bachs: response had no checkout session", this.id, true);
    }

    // Once the customer pays, the charge holds what was actually collected.
    const charge = session.charge ?? undefined;

    return {
      gateway: this.id,
      reference,
      status: mapStatus(session.status, charge?.status),
      money: charge ? moneyOf(charge.amount, charge.currency) : moneyOf(session.amount, session.currency),
      raw: session,
    };
  }

  async parseWebhook(rawBody: string, headers: Headers): Promise<WebhookEvent> {
    const { timestamp, signatures } = readSignature(headers);
    if (!timestamp || signatures.length === 0) {
      throw new WebhookSignatureError("bachs: missing X-Bachs-Signature", this.id);
    }

    const signedPayload = `${timestamp}.${rawBody}`;
    if (!(await verifyHmacHex("SHA-256", this.options.webhookSecret, signedPayload, signatures))) {
      throw new WebhookSignatureError("bachs: invalid webhook signature", this.id);
    }

    const ageSeconds = Math.abs(this.now() / 1000 - Number(timestamp));
    if (!Number.isFinite(ageSeconds) || ageSeconds > (this.options.webhookToleranceSeconds ?? 300)) {
      throw new WebhookSignatureError("bachs: webhook timestamp outside tolerance", this.id);
    }

    const event = JSON.parse(rawBody) as {
      id?: string;
      type?: string;
      data?: {
        checkout_id?: string | null;
        status?: string;
        amount?: string;
        currency?: string;
        expected_amount?: string; // only on overpaid collections
      };
    };
    const data = event.data ?? {};

    return {
      id: event.id,
      gateway: this.id,
      type: eventType(event.type, data.status),
      reference: data.checkout_id ?? undefined,
      money: moneyOf(data.expected_amount ?? data.amount, data.currency),
      raw: event,
    };
  }

  private headers(): Record<string, string> {
    return { Authorization: `Bearer ${this.options.secretKey}` };
  }
}

/** Bachs signs `{timestamp}.{raw body}`. Prefer the V2 header, which carries a signature per valid secret. */
function readSignature(headers: Headers): { timestamp?: string; signatures: string[] } {
  const v2 = getHeader(headers, "x-bachs-signature-v2");

  if (v2) {
    // Format: t=<unix seconds>,v1=<hex>[,v1=<hex>…]
    let timestamp: string | undefined;
    const signatures: string[] = [];

    for (const part of v2.split(",")) {
      const [key, value] = part.split("=", 2).map((s) => s.trim());
      if (key === "t") timestamp = value;
      if (key === "v1" && value) signatures.push(value);
    }

    return { timestamp, signatures };
  }

  const signature = getHeader(headers, "x-bachs-signature");

  return { timestamp: getHeader(headers, "x-bachs-timestamp"), signatures: signature ? [signature] : [] };
}

/**
 * Bachs names its methods per currency ("NGN_CARD", "MOMO_GHS", …). Map Kassa's method to the
 * one for this payment's currency, or refuse a combination Bachs doesn't offer.
 */
function toCorridor(method: PaymentMethod, currency: string): string {
  switch (method) {
    case "card":
      return currency === "NGN" ? "NGN_CARD" : "USD_CARD";
    case "bank_transfer":
      if (currency === "NGN") return "NGN_BANK_TRANSFER";
      break;
    case "mobile_money":
      if (MOBILE_MONEY.has(currency)) return `MOMO_${currency}`;
      break;
    case "opay":
      if (currency === "NGN") return "NGN_OPAY";
      break;
    case "crypto":
      return "CRYPTO";
  }

  throw new ValidationError(`bachs: "${method}" isn't available for ${currency} payments.`);
}

function mapStatus(status: string, chargeStatus: string | undefined): PaymentStatus {
  if (chargeStatus && PAID.has(chargeStatus)) return "succeeded";
  if (status === "expired" || status === "cancelled") return "failed";

  // The session is still open: not paid yet, a payment is processing, or a failed attempt the
  // customer can retry. A refunded or underpaid charge also lands here, never as succeeded.
  return "pending";
}

function eventType(type: string | undefined, status: string | undefined): WebhookEvent["type"] {
  switch (type) {
    case "collection.succeeded":
      // Webhook statuses are upper case; the API's are lower case.
      return ["SUCCEEDED", "ACCEPTED", "OVERPAID"].includes(status?.toUpperCase() ?? "") ? "payment.succeeded" : "unknown";
    case "checkout.expired":
      return "payment.failed";
    default:
      // collection.failed is sent for the first failed attempt, but the checkout stays open and
      // the customer can try again, so it doesn't mean the payment failed.
      return "unknown";
  }
}

/** Bachs amounts are strings in major units with two decimals: "5000.00" is ₦5,000. */
function toMajor(amount: number, currency: string): string {
  if (ZERO_DECIMAL.has(currency.toUpperCase())) return `${amount}.00`;

  return `${Math.floor(amount / 100)}.${String(amount % 100).padStart(2, "0")}`;
}

function moneyOf(amount: string | undefined, currency: string | undefined): Money | undefined {
  const match = typeof amount === "string" ? /^(\d+)(?:\.(\d+))?$/.exec(amount) : null;
  if (!match || !currency) return undefined;

  const code = currency.toUpperCase();
  const digits = ZERO_DECIMAL.has(code) ? 0 : 2;
  const fraction = (match[2] ?? "").padEnd(digits, "0");

  // A fraction finer than the currency's minor unit can't be represented exactly.
  if (/[1-9]/.test(fraction.slice(digits))) return undefined;

  return { amount: Number(match[1]) * 10 ** digits + Number(fraction.slice(0, digits) || "0"), currency: code };
}
