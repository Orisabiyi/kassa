import { GatewayError, WebhookSignatureError } from "../errors";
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

export interface PaystackOptions {
  /** Secret key (sk_test_… or sk_live_…). Also used to verify webhooks. */
  secretKey: string;
  /** Name to show customers. Default "Paystack". */
  displayName?: string;
  /** Ways to pay on your Paystack checkout. Defaults to the main channels Paystack offers. */
  paymentMethods?: PaymentMethod[];
  /** Override the currencies this account can charge. */
  supportedCurrencies?: string[];
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

interface PaystackTransaction {
  reference: string;
  status: string;
  amount: number;
  currency: string;
}

/**
 * Paystack adapter (hosted checkout).
 * Written against the public API docs: https://paystack.com/docs/api/transaction/
 */
export class PaystackGateway implements Gateway {
  readonly id = "paystack";
  readonly displayName: string;
  readonly supportedCurrencies: readonly string[];
  readonly paymentMethods: readonly PaymentMethod[];
  private readonly baseUrl: string;
  private readonly http: { fetch: typeof fetch; timeoutMs: number };

  constructor(private readonly options: PaystackOptions) {
    if (!options.secretKey) throw new Error("PaystackGateway: secretKey is required.");
    this.displayName = options.displayName ?? "Paystack";
    this.supportedCurrencies = options.supportedCurrencies ?? ["NGN", "GHS", "ZAR", "KES", "USD"];
    this.paymentMethods = options.paymentMethods ?? ["card", "bank_transfer", "bank_account", "ussd", "mobile_money", "qr"];
    this.baseUrl = options.baseUrl ?? "https://api.paystack.co";
    this.http = { fetch: options.fetch ?? fetch, timeoutMs: options.timeoutMs ?? 10_000 };
  }

  async initialize(request: InitializeRequest): Promise<InitializeResponse> {
    const body = (await requestJson(
      this.id,
      `${this.baseUrl}/transaction/initialize`,
      {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({
          email: request.customer.email,
          amount: request.money.amount,
          currency: request.money.currency,
          reference: request.reference,
          callback_url: request.callbackUrl,
          metadata: {
            ...request.metadata,
            idempotency_key: request.idempotencyKey,
            // Paystack sends the customer here when they press cancel on the checkout.
            ...(request.cancelUrl ? { cancel_action: request.cancelUrl } : {}),
          },
          channels: request.paymentMethod ? [toChannel(request.paymentMethod)] : undefined,
        }),
      },
      this.http,
    )) as { data?: { authorization_url?: string; reference?: string } };

    const url = body.data?.authorization_url;
    if (!url) throw new GatewayError("paystack: response had no authorization_url", this.id, true);
    return {
      reference: body.data?.reference ?? request.reference,
      checkout: { type: "redirect", url },
      raw: body,
    };
  }

  async verify(reference: string): Promise<VerifyResult> {
    const body = (await requestJson(
      this.id,
      `${this.baseUrl}/transaction/verify/${encodeURIComponent(reference)}`,
      { method: "GET", headers: this.headers() },
      this.http,
    )) as { data?: PaystackTransaction };

    const tx = body.data;
    if (!tx) throw new GatewayError("paystack: response had no transaction data", this.id, true);
    return {
      gateway: this.id,
      reference,
      status: mapStatus(tx.status),
      money: { amount: tx.amount, currency: tx.currency },
      raw: body,
    };
  }

  async parseWebhook(rawBody: string, headers: Headers): Promise<WebhookEvent> {
    const signature = getHeader(headers, "x-paystack-signature");
    if (!signature) throw new WebhookSignatureError("paystack: missing x-paystack-signature", this.id);
    if (!(await verifyHmacHex("SHA-512", this.options.secretKey, rawBody, [signature]))) {
      throw new WebhookSignatureError("paystack: invalid webhook signature", this.id);
    }

    const event = JSON.parse(rawBody) as {
      event?: string;
      data?: Partial<PaystackTransaction> & { id?: number | string };
    };
    const data = event.data ?? {};
    return {
      // Paystack events have no ID of their own; the event name plus the transaction ID is unique.
      id: event.event && data.id !== undefined ? `${event.event}:${data.id}` : undefined,
      gateway: this.id,
      type: event.event === "charge.success" ? "payment.succeeded" : "unknown",
      reference: data.reference,
      money:
        typeof data.amount === "number" && data.currency
          ? { amount: data.amount, currency: data.currency }
          : undefined,
      raw: event,
    };
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.options.secretKey}`,
      "Content-Type": "application/json",
    };
  }
}

/** Kassa's method names are Paystack's channel names, except "bank_account" (Paystack's "bank"). */
function toChannel(method: PaymentMethod): string {
  return method === "bank_account" ? "bank" : method;
}

function mapStatus(status: string): PaymentStatus {
  if (status === "success") return "succeeded";
  if (status === "failed" || status === "reversed") return "failed";
  // "abandoned", "ongoing", "pending", "processing", "queued": the customer may still pay.
  return "pending";
}
