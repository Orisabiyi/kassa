import { AmountMismatchError, ValidationError } from "./errors";
import { type IdempotencyStore, MemoryIdempotencyStore } from "./idempotency";
import type {
  CreatePaymentInput,
  CreatePaymentResult,
  Gateway,
  GatewayInfo,
  Headers,
  Money,
  PaymentMethod,
  PaymentMethodOption,
  VerifyResult,
  WebhookEvent,
} from "./types";

/**
 * gateways: the gateways your platform offers, in the order `listGateways()` returns them.
 * idempotencyStore: defaults to an in-memory store. Use a shared store (Redis, a database) in production.
 * generateReference: generates Kassa's reference for each payment. Must only use letters, digits and `-`.
 */
export interface KassaOptions {
  gateways: Gateway[];
  idempotencyStore?: IdempotencyStore;
  generateReference?: () => string;
}

export class Kassa {
  private readonly gateways = new Map<string, Gateway>();
  private readonly inFlight = new Map<string, Promise<CreatePaymentResult>>();
  private readonly store: IdempotencyStore;
  private readonly generateReference: () => string;

  constructor(options: KassaOptions) {
    if (options.gateways.length === 0) throw new ValidationError("Provide at least one gateway.");

    this.store = options.idempotencyStore ?? new MemoryIdempotencyStore();
    this.generateReference =
      options.generateReference ?? (() => `ks-${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`);

    for (const gateway of options.gateways) {
      if (this.gateways.has(gateway.id)) {
        throw new ValidationError(`Gateway "${gateway.id}" is registered twice.`);
      }

      this.gateways.set(gateway.id, gateway);
    }
  }

  /**
   * The gateways you registered, in registration order, for showing customers how they can pay.
   * Pass `currency` and/or `paymentMethod` to list only the gateways that can take them.
   */
  listGateways(options: { currency?: string; paymentMethod?: PaymentMethod } = {}): GatewayInfo[] {
    const currency = options.currency?.toUpperCase();
    const { paymentMethod } = options;

    return [...this.gateways.values()]
      .filter((gateway) => !currency || gateway.supportedCurrencies.includes(currency))
      .filter((gateway) => !paymentMethod || gateway.paymentMethods.includes(paymentMethod))
      .map((gateway) => ({
        id: gateway.id,
        displayName: gateway.displayName,
        supportedCurrencies: [...gateway.supportedCurrencies],
        paymentMethods: [...gateway.paymentMethods],
      }));
  }

  /**
   * Every way to pay across your gateways, each with the gateways that offer it, so customers
   * can choose how to pay ("Card", "Bank transfer") rather than which company processes it.
   * Pass `currency` to include only gateways that can charge it.
   */
  listPaymentMethods(options: { currency?: string } = {}): PaymentMethodOption[] {
    const byMethod = new Map<PaymentMethod, string[]>();

    for (const gateway of this.listGateways(options)) {
      for (const method of gateway.paymentMethods) {
        byMethod.set(method, [...(byMethod.get(method) ?? []), gateway.id]);
      }
    }

    return [...byMethod].map(([method, gateways]) => ({ method, gateways }));
  }

  /**
   * Create a checkout on the gateway the customer chose. Send the customer to
   * `result.checkout.url` to pay.
   *
   * Safe to retry: the same idempotency key always returns the same checkout, and concurrent
   * calls with the same key share one request to the gateway.
   */
  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    const normalized = validate(input);
    const gateway = this.gateway(normalized.gateway);

    if (!gateway.supportedCurrencies.includes(normalized.money.currency)) {
      throw new ValidationError(`Gateway "${gateway.id}" does not support ${normalized.money.currency}.`);
    }

    if (normalized.paymentMethod !== undefined && !gateway.paymentMethods.includes(normalized.paymentMethod)) {
      throw new ValidationError(
        `Gateway "${gateway.id}" does not offer the payment method "${normalized.paymentMethod}".`,
      );
    }

    const fingerprint = await fingerprintOf(normalized);

    const stored = await this.store.get(normalized.idempotencyKey);

    if (stored) {
      assertSameRequest(stored.fingerprint, fingerprint, normalized.idempotencyKey);
      return stored.result;
    }

    // Concurrent calls with the same key share one request instead of racing.
    const pending = this.inFlight.get(normalized.idempotencyKey);
    if (pending) return pending;

    const request = this.initialize(gateway, normalized)
      .then(async (result) => {
        await this.store.set(normalized.idempotencyKey, { fingerprint, result });
        return result;
      })
      .finally(() => this.inFlight.delete(normalized.idempotencyKey));
    this.inFlight.set(normalized.idempotencyKey, request);

    return request;
  }

  /**
   * Check a payment's status with the gateway that created it.
   *
   * Pass `expected` (the order's amount) to make sure a successful payment was for that exact
   * amount and currency: if it wasn't, this throws `AmountMismatchError` instead of returning.
   */
  async verifyPayment(
    gatewayId: string,
    reference: string,
    options: { expected?: Money } = {},
  ): Promise<VerifyResult> {
    if (!reference) throw new ValidationError("reference is required.");

    const result = await this.gateway(gatewayId).verify(reference);
    const { expected } = options;

    if (expected && result.status === "succeeded" && !sameMoney(expected, result.money)) {
      throw new AmountMismatchError(gatewayId, reference, expected, result.money);
    }

    return result;
  }

  /**
   * Verify and normalise a webhook. Pass the raw request body exactly as received:
   * a parsed and re-serialised body will fail signature verification.
   */
  async handleWebhook(
    gatewayId: string,
    rawBody: string | Uint8Array,
    headers: Headers,
  ): Promise<WebhookEvent> {
    const body = typeof rawBody === "string" ? rawBody : new TextDecoder().decode(rawBody);

    return await this.gateway(gatewayId).parseWebhook(body, headers);
  }

  private async initialize(gateway: Gateway, input: CreatePaymentInput): Promise<CreatePaymentResult> {
    const response = await gateway.initialize({
      reference: this.generateReference(),
      idempotencyKey: input.idempotencyKey,
      money: input.money,
      customer: input.customer,
      callbackUrl: input.callbackUrl,
      cancelUrl: input.cancelUrl,
      description: input.description,
      metadata: input.metadata,
      paymentMethod: input.paymentMethod,
    });

    return { gateway: gateway.id, reference: response.reference, checkout: response.checkout };
  }

  private gateway(id: string): Gateway {
    const gateway = this.gateways.get(id);
    if (!gateway) throw new ValidationError(`Unknown gateway "${id}".`);

    return gateway;
  }
}

function validate(input: CreatePaymentInput): CreatePaymentInput {
  if (!input.idempotencyKey?.trim()) throw new ValidationError("idempotencyKey is required.");

  if (!input.gateway) {
    throw new ValidationError("gateway is required: pass the ID of the gateway the customer chose.");
  }

  const { amount, currency } = input.money ?? {};

  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new ValidationError(
      "money.amount must be a positive whole number in minor units (e.g. kobo or cents), not a decimal.",
    );
  }

  if (typeof currency !== "string" || !/^[A-Za-z]{3}$/.test(currency)) {
    throw new ValidationError("money.currency must be a 3-letter ISO code, e.g. NGN.");
  }

  if (!input.customer?.email?.includes("@")) {
    throw new ValidationError("customer.email must be a valid email address.");
  }

  return { ...input, money: { amount, currency: currency.toUpperCase() } };
}

async function fingerprintOf(input: CreatePaymentInput): Promise<string> {
  const { gateway, money, customer, callbackUrl, cancelUrl, description, metadata, paymentMethod } = input;
  const sortedMetadata = Object.entries(metadata ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  const data = new TextEncoder().encode(
    JSON.stringify([
      gateway,
      money.amount,
      money.currency,
      customer.email,
      callbackUrl ?? null,
      description ?? null,
      sortedMetadata,
      paymentMethod ?? null,
      cancelUrl ?? null,
    ]),
  );
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));

  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sameMoney(expected: Money, actual: Money | undefined): boolean {
  return (
    actual !== undefined &&
    actual.amount === expected.amount &&
    actual.currency.toUpperCase() === expected.currency.toUpperCase()
  );
}

function assertSameRequest(storedFingerprint: string, fingerprint: string, key: string): void {
  if (storedFingerprint !== fingerprint) {
    throw new ValidationError(
      `Idempotency key "${key}" was already used for a different payment. Use a new key.`,
    );
  }
}
