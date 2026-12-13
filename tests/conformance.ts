import { describe, expect, it, vi } from "vitest";
import { GatewayError, WebhookSignatureError } from "../src";
import type { Gateway, InitializeRequest, PaymentStatus } from "../src";

/**
 * Everything the conformance suite needs to exercise one gateway adapter. Build it from the
 * gateway's public API docs (ideally from recorded sandbox responses).
 */
export interface ConformanceFixture {
  /** Create the adapter. It must make every HTTP call through `fetch`. */
  create(fetch: typeof globalThis.fetch): Gateway;
  /** The secret the adapter was created with, to check it never leaks into error messages. */
  secretKey: string;
  /** A valid request for a currency the adapter supports. */
  request: InitializeRequest;
  /** The gateway's response to a successful create-checkout call. */
  initializeResponse: unknown;
  /** The gateway's responses to a verify call, and the status each should map to. */
  verifyResponses: { status: PaymentStatus; response: unknown }[];
  /** A raw webhook body for a successful payment, and the reference it should report. */
  successWebhook: { body: string; reference: string };
  /** Headers that sign `body` with the adapter's webhook secret, or with `secret` if given. */
  signWebhook(body: string, secret?: string): Record<string, string>;
}

function respond(status: number, body: unknown) {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }),
  );
}

function fail(error: unknown) {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit): Promise<Response> => {
    throw error;
  });
}

/**
 * The behaviour every Kassa gateway adapter must have. Call it from the adapter's test file:
 *
 * ```ts
 * describeGatewayConformance("Paystack", { create: (fetch) => new PaystackGateway({ … }), … });
 * ```
 */
export function describeGatewayConformance(name: string, fixture: ConformanceFixture): void {
  describe(`${name} conforms to the Gateway contract`, () => {
    it("describes itself for a payment picker", () => {
      const gateway = fixture.create(respond(200, {}));
      expect(gateway.id).toMatch(/^[a-z0-9-]+$/);
      expect(gateway.displayName.trim()).not.toBe("");
      expect(gateway.supportedCurrencies.length).toBeGreaterThan(0);
      for (const currency of gateway.supportedCurrencies) expect(currency).toMatch(/^[A-Z]{3}$/);
      expect(gateway.paymentMethods.length).toBeGreaterThan(0);
      expect(gateway.supportedCurrencies).toContain(fixture.request.money.currency);
    });

    it("creates a hosted checkout with one request and returns its URL", async () => {
      const fetch = respond(200, fixture.initializeResponse);
      const response = await fixture.create(fetch).initialize(fixture.request);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(response.reference).toMatch(/\S/);
      expect(response.checkout.type).toBe("redirect");
      expect(new URL(response.checkout.url).protocol).toBe("https:");
    });

    describe("classifies failures so callers know whether retrying can help", () => {
      it.each([500, 502, 503, 429])("HTTP %i is retryable", async (status) => {
        const error = await fixture.create(respond(status, { message: "unavailable" })).initialize(fixture.request).catch((e) => e);
        expect(error).toBeInstanceOf(GatewayError);
        expect(error).toMatchObject({ gateway: fixture.create(respond(200, {})).id, retryable: true, status });
      });

      it.each([400, 401, 404, 422])("HTTP %i is not retryable", async (status) => {
        const error = await fixture.create(respond(status, { message: "rejected" })).initialize(fixture.request).catch((e) => e);
        expect(error).toBeInstanceOf(GatewayError);
        expect(error).toMatchObject({ retryable: false, status });
      });

      it("a network failure is retryable", async () => {
        const error = await fixture.create(fail(new TypeError("fetch failed"))).initialize(fixture.request).catch((e) => e);
        expect(error).toBeInstanceOf(GatewayError);
        expect(error).toMatchObject({ retryable: true });
      });

      it("a timeout is retryable", async () => {
        const timeout = new DOMException("The operation timed out.", "TimeoutError");
        const error = await fixture.create(fail(timeout)).initialize(fixture.request).catch((e) => e);
        expect(error).toBeInstanceOf(GatewayError);
        expect(error).toMatchObject({ retryable: true });
        expect(error.message).toMatch(/timed out/);
      });

      it("an unexpected response body is a GatewayError, not a crash", async () => {
        const gateway = fixture.create(respond(200, {}));
        await expect(gateway.initialize(fixture.request)).rejects.toBeInstanceOf(GatewayError);
        await expect(gateway.verify(fixture.successWebhook.reference)).rejects.toBeInstanceOf(GatewayError);
      });
    });

    it("never puts the secret key in an error message", async () => {
      const failures = [respond(401, {}), respond(500, {}), respond(200, {}), fail(new TypeError("fetch failed"))];
      for (const fetch of failures) {
        const error = await fixture.create(fetch).initialize(fixture.request).catch((e) => e);
        expect(error).toBeInstanceOf(GatewayError);
        expect(String(error.message)).not.toContain(fixture.secretKey);
      }
    });

    it.each(fixture.verifyResponses.map((v) => [v.status, v.response] as const))(
      "maps a verify response to %s",
      async (status, response) => {
        const result = await fixture.create(respond(200, response)).verify(fixture.successWebhook.reference);
        expect(result.status).toBe(status);
        expect(result.reference).toBe(fixture.successWebhook.reference);
      },
    );

    describe("webhooks", () => {
      const { body, reference } = fixture.successWebhook;
      const gateway = () => fixture.create(respond(200, {}));

      it("accepts a correctly signed success event and normalises it", async () => {
        const event = await gateway().parseWebhook(body, fixture.signWebhook(body));
        expect(event).toMatchObject({ gateway: gateway().id, type: "payment.succeeded", reference });
        expect(event.money?.currency).toMatch(/^[A-Z]{3}$/);
        expect(Number.isSafeInteger(event.money?.amount)).toBe(true);
      });

      it("rejects a tampered body", async () => {
        const tampered = body.replace(reference, `${reference}x`);
        await expect(gateway().parseWebhook(tampered, fixture.signWebhook(body))).rejects.toBeInstanceOf(
          WebhookSignatureError,
        );
      });

      it("rejects a signature made with another secret", async () => {
        await expect(
          gateway().parseWebhook(body, fixture.signWebhook(body, "not-the-real-secret")),
        ).rejects.toBeInstanceOf(WebhookSignatureError);
      });

      it("rejects a webhook with no signature", async () => {
        await expect(gateway().parseWebhook(body, {})).rejects.toBeInstanceOf(WebhookSignatureError);
      });
    });
  });
}
