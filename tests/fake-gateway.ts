import { GatewayError } from "../src/errors";
import type {
  Gateway,
  InitializeRequest,
  InitializeResponse,
  VerifyResult,
  WebhookEvent,
} from "../src/types";

export type FakeMode = "ok" | "down" | "reject";

/** An in-memory gateway whose behaviour can be switched per test. */
export class FakeGateway implements Gateway {
  mode: FakeMode = "ok";
  calls: InitializeRequest[] = [];
  /** What `verify` reports. */
  verified: Pick<VerifyResult, "status" | "money"> = { status: "succeeded" };

  constructor(
    readonly id: string,
    readonly supportedCurrencies: readonly string[] = ["NGN", "USD"],
    readonly displayName = id,
    readonly paymentMethods: readonly string[] = ["card"],
  ) {}

  async initialize(request: InitializeRequest): Promise<InitializeResponse> {
    this.calls.push(request);
    switch (this.mode) {
      case "down":
        throw new GatewayError(`${this.id}: HTTP 503: unavailable`, this.id, true, 503);
      case "reject":
        throw new GatewayError(`${this.id}: HTTP 400: invalid email`, this.id, false, 400);
      case "ok":
        return {
          reference: request.reference,
          checkout: { type: "redirect", url: `https://pay.${this.id}.test/${request.reference}` },
          raw: {},
        };
    }
  }

  async verify(reference: string): Promise<VerifyResult> {
    return { gateway: this.id, reference, ...this.verified, raw: {} };
  }

  async parseWebhook(): Promise<WebhookEvent> {
    return { gateway: this.id, type: "unknown", raw: {} };
  }
}
