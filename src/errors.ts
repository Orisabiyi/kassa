import type { Money } from "./types";

export class KassaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** The input to a Kassa call was invalid. Fix the call; retrying won't help. */
export class ValidationError extends KassaError {}

/** A gateway call failed. */
export class GatewayError extends KassaError {
  constructor(
    message: string,
    readonly gateway: string,
    /**
     * True when the same call may succeed if tried again: network errors, timeouts, HTTP 5xx
     * and 429. Retrying with the same idempotency key is safe.
     */
    readonly retryable: boolean,
    readonly status?: number,
  ) {
    super(message);
  }
}

/**
 * A payment succeeded, but for a different amount or currency than expected. Don't fulfil the
 * order; investigate it.
 */
export class AmountMismatchError extends KassaError {
  constructor(
    readonly gateway: string,
    readonly reference: string,
    readonly expected: Money,
    readonly actual: Money | undefined,
  ) {
    super(
      `${gateway}: payment ${reference} was for ${
        actual ? `${actual.amount} ${actual.currency}` : "an unknown amount"
      }, expected ${expected.amount} ${expected.currency}.`,
    );
  }
}

/** A webhook's signature was missing, invalid or expired. Respond with HTTP 400. */
export class WebhookSignatureError extends KassaError {
  constructor(
    message: string,
    readonly gateway: string,
  ) {
    super(message);
  }
}
