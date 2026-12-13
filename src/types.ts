/** ISO 4217 currency code, upper case. Common ones are listed for autocomplete. */
export type Currency = "NGN" | "GHS" | "ZAR" | "KES" | "USD" | "EUR" | "GBP" | (string & {});

/**
 * An amount of money in the currency's minor unit: kobo for NGN, cents for USD and EUR, pence
 * for GBP. `{ amount: 500000, currency: "NGN" }` is ₦5,000. Never use floats for money.
 */
export interface Money {
  amount: number;
  currency: Currency;
}

/**
 * A way for the customer to pay. Common methods are listed for autocomplete; an adapter can
 * offer others, e.g. Stripe's "sepa_debit" or "ideal".
 */
export type PaymentMethod =
  | "card"
  | "bank_transfer"
  | "bank_account"
  | "ussd"
  | "mobile_money"
  | "qr"
  | (string & {});

export interface Customer {
  email: string;
  name?: string;
}

/** Where to send the customer to pay: the gateway's hosted checkout page. */
export interface Checkout {
  type: "redirect";
  url: string;
}

export type PaymentStatus = "pending" | "succeeded" | "failed";

export type Headers = Record<string, string | string[] | undefined>;

/** A registered gateway, as you'd show it to a customer choosing how to pay. */
export interface GatewayInfo {
  id: string;
  /** Name to show customers, e.g. "Paystack". */
  displayName: string;
  supportedCurrencies: string[];
  paymentMethods: PaymentMethod[];
}

/** One way to pay, with the gateways that offer it, for a "how would you like to pay?" list. */
export interface PaymentMethodOption {
  method: PaymentMethod;
  /** IDs of the gateways that offer this method, in registration order. */
  gateways: string[];
}

export interface CreatePaymentInput {
  /**
   * Makes the call safe to retry: the same key always returns the same checkout.
   * Derive it from something stable, e.g. `order_${order.id}`.
   */
  idempotencyKey: string;
  /** ID of the gateway the customer chose, e.g. from `listGateways()`. */
  gateway: string;
  /**
   * Open the checkout on just this way to pay, e.g. the method the customer picked from
   * `listPaymentMethods()`. It must be one the gateway offers. Leave it out to offer them all.
   */
  paymentMethod?: PaymentMethod;
  money: Money;
  customer: Customer;
  /** Where the gateway sends the customer after paying. Required by Stripe. */
  callbackUrl?: string;
  /**
   * Where the customer goes if they cancel the checkout. Adds a back or cancel button on
   * Stripe; on Paystack, the cancel button goes here instead of to `callbackUrl`.
   */
  cancelUrl?: string;
  /** What the customer is paying for, shown on checkout pages that support it. */
  description?: string;
  metadata?: Record<string, string>;
}

export interface CreatePaymentResult {
  /** The gateway that created the checkout. Use it to verify the payment later. */
  gateway: string;
  /** The gateway's reference for this payment. Store it with the order; pass it to `verifyPayment`. */
  reference: string;
  checkout: Checkout;
}

export interface VerifyResult {
  gateway: string;
  reference: string;
  status: PaymentStatus;
  money?: Money;
  /** The gateway's original response, for logging and debugging. */
  raw: unknown;
}

export interface WebhookEvent {
  /**
   * Identifies this event. Gateways resend webhooks until they get a 2xx response, so the same
   * event can arrive more than once: record the IDs you've handled and skip repeats.
   */
  id?: string;
  gateway: string;
  type: "payment.succeeded" | "payment.failed" | "unknown";
  reference?: string;
  money?: Money;
  /** The gateway's original event payload. */
  raw: unknown;
}

/** The request Kassa sends to an adapter. */
export interface InitializeRequest {
  /** Kassa's own reference for this payment. */
  reference: string;
  idempotencyKey: string;
  money: Money;
  customer: Customer;
  callbackUrl?: string;
  cancelUrl?: string;
  description?: string;
  metadata?: Record<string, string>;
  /** Limit the checkout to this method. Always one of the adapter's `paymentMethods`. */
  paymentMethod?: PaymentMethod;
}

export interface InitializeResponse {
  /** The reference to verify the payment with (may be the gateway's own ID). */
  reference: string;
  checkout: Checkout;
  raw: unknown;
}

/**
 * A gateway adapter. Implement this to add a new payment provider.
 *
 * Adapters must throw `GatewayError` for provider failures, with `retryable: true` only when
 * the same call may succeed if tried again (network errors, timeouts, HTTP 5xx and 429).
 */
export interface Gateway {
  /** Short lower-case ID, e.g. "paystack". */
  readonly id: string;
  /** Name to show customers, e.g. "Paystack". */
  readonly displayName: string;
  /** Upper-case ISO currency codes this gateway can charge. */
  readonly supportedCurrencies: readonly string[];
  /** Ways to pay on this gateway's checkout. */
  readonly paymentMethods: readonly PaymentMethod[];
  initialize(request: InitializeRequest): Promise<InitializeResponse>;
  verify(reference: string): Promise<VerifyResult>;
  /** Verify the signature on a webhook and normalise it. Rejects with `WebhookSignatureError`. */
  parseWebhook(rawBody: string, headers: Headers): Promise<WebhookEvent>;
}
