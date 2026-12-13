import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { StripeGateway, ValidationError, WebhookSignatureError } from "../src";
import { describeGatewayConformance } from "./conformance";

const WEBHOOK_SECRET = "whsec_test";
const NOW_MS = 1_765_000_000_000;

function mockFetch(status: number, body: unknown) {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
    new Response(JSON.stringify(body), { status }),
  );
}

const gatewayWith = (fetch: typeof globalThis.fetch = mockFetch(200, {})) =>
  new StripeGateway({ secretKey: "sk_test_x", webhookSecret: WEBHOOK_SECRET, fetch, now: () => NOW_MS });

const session = { id: "cs_test_123", url: "https://checkout.stripe.com/c/pay/cs_test_123" };

const request = {
  reference: "ks-abc",
  idempotencyKey: "order_1",
  money: { amount: 2500, currency: "USD" },
  customer: { email: "ada@example.com" },
  callbackUrl: "https://shop.test/paid",
};

describeGatewayConformance("Stripe", {
  create: (fetch) => gatewayWith(fetch),
  secretKey: "sk_test_x",
  request,
  initializeResponse: session,
  verifyResponses: [
    { status: "succeeded", response: { ...session, status: "complete", payment_status: "paid" } },
    { status: "pending", response: { ...session, status: "open", payment_status: "unpaid" } },
    { status: "failed", response: { ...session, status: "expired", payment_status: "unpaid" } },
  ],
  successWebhook: {
    reference: "cs_test_123",
    body: JSON.stringify({
      id: "evt_1",
      type: "checkout.session.completed",
      data: { object: { id: "cs_test_123", payment_status: "paid", amount_total: 2500, currency: "usd" } },
    }),
  },
  signWebhook: (body, secret = WEBHOOK_SECRET) => {
    const t = NOW_MS / 1000;
    return { "stripe-signature": `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}` };
  },
});

describe("StripeGateway", () => {
  it("describes itself for a payment picker", () => {
    const gateway = gatewayWith();
    expect([gateway.id, gateway.displayName]).toEqual(["stripe", "Stripe"]);
    expect(gateway.paymentMethods).toEqual(["card"]);
  });
});

describe("StripeGateway.initialize", () => {
  it("creates a hosted Checkout Session and returns its URL", async () => {
    const fetch = mockFetch(200, session);
    const result = await gatewayWith(fetch).initialize({
      ...request,
      description: "Order #1",
      metadata: { orderId: "1" },
    });

    expect(result).toMatchObject({
      reference: "cs_test_123",
      checkout: { type: "redirect", url: session.url },
    });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://api.stripe.com/v1/checkout/sessions");
    expect(init?.headers).toMatchObject({ "Idempotency-Key": "order_1:stripe" });
    const form = new URLSearchParams(String(init?.body));
    expect(Object.fromEntries(form)).toMatchObject({
      mode: "payment",
      success_url: "https://shop.test/paid",
      customer_email: "ada@example.com",
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": "usd",
      "line_items[0][price_data][unit_amount]": "2500",
      "line_items[0][price_data][product_data][name]": "Order #1",
      "metadata[orderId]": "1",
      "metadata[kassa_idempotency_key]": "order_1",
    });
  });

  it("adds a cancel URL only when one is given", async () => {
    const fetch = mockFetch(200, session);
    await gatewayWith(fetch).initialize({ ...request, cancelUrl: "https://shop.test/cancelled" });
    await gatewayWith(fetch).initialize(request);
    const cancel = fetch.mock.calls.map(([, init]) => new URLSearchParams(String(init?.body)).get("cancel_url"));
    expect(cancel).toEqual(["https://shop.test/cancelled", null]);
  });

  it("limits the checkout to the chosen payment method", async () => {
    const fetch = mockFetch(200, session);
    await gatewayWith(fetch).initialize({ ...request, paymentMethod: "card" });
    await gatewayWith(fetch).initialize(request);
    const types = fetch.mock.calls.map(([, init]) => new URLSearchParams(String(init?.body)).get("payment_method_types[0]"));
    expect(types).toEqual(["card", null]);
  });

  it("requires a callbackUrl to send the customer back to", async () => {
    const fetch = mockFetch(200, session);
    await expect(gatewayWith(fetch).initialize({ ...request, callbackUrl: undefined })).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends the same body for every attempt with one idempotency key, so Stripe won't reject a retry", async () => {
    const fetch = mockFetch(200, session);
    await gatewayWith(fetch).initialize({ ...request, reference: "ks-first" });
    await gatewayWith(fetch).initialize({ ...request, reference: "ks-second" });
    expect(fetch.mock.calls[0]![1]?.body).toBe(fetch.mock.calls[1]![1]?.body);
  });

  it("doesn't let caller metadata overwrite Kassa's own key", async () => {
    const fetch = mockFetch(200, session);
    await gatewayWith(fetch).initialize({ ...request, metadata: { kassa_idempotency_key: "spoofed" } });
    const form = new URLSearchParams(String(fetch.mock.calls[0]![1]?.body));
    expect(form.get("metadata[kassa_idempotency_key]")).toBe("order_1");
  });

  it("throws a retryable GatewayError when the response has no checkout URL", async () => {
    await expect(gatewayWith(mockFetch(200, { id: "cs_1" })).initialize(request)).rejects.toMatchObject({
      retryable: true,
    });
  });
});

describe("StripeGateway.verify", () => {
  it.each([
    ["complete", "paid", "succeeded"],
    ["open", "unpaid", "pending"],
    ["complete", "unpaid", "pending"],
    ["expired", "unpaid", "failed"],
  ])("maps a %s session with payment_status %s to %s", async (status, paymentStatus, expected) => {
    const fetch = mockFetch(200, {
      ...session,
      status,
      payment_status: paymentStatus,
      amount_total: 2500,
      currency: "usd",
    });
    const result = await gatewayWith(fetch).verify("cs_test_123");
    expect(result.status).toBe(expected);
    expect(result.money).toEqual({ amount: 2500, currency: "USD" });
    expect(fetch.mock.calls[0]![0]).toBe("https://api.stripe.com/v1/checkout/sessions/cs_test_123");
  });
});

describe("StripeGateway.parseWebhook", () => {
  const eventBody = (type: string, object: Record<string, unknown> = {}) =>
    JSON.stringify({
      id: "evt_1",
      type,
      data: { object: { id: "cs_test_123", amount_total: 2500, currency: "usd", ...object } },
    });
  const body = eventBody("checkout.session.completed", { payment_status: "paid" });
  const header = (timestampSec: number, secret = WEBHOOK_SECRET, payload = body) =>
    `t=${timestampSec},v1=${createHmac("sha256", secret).update(`${timestampSec}.${payload}`).digest("hex")}`;
  const nowSec = NOW_MS / 1000;

  it("accepts a correctly signed, recent event", async () => {
    const event = await gatewayWith().parseWebhook(body, { "stripe-signature": header(nowSec - 10) });
    expect(event).toMatchObject({
      id: "evt_1",
      type: "payment.succeeded",
      reference: "cs_test_123",
      money: { amount: 2500, currency: "USD" },
    });
  });

  it.each([
    ["checkout.session.completed", "unpaid", "unknown"],
    ["checkout.session.async_payment_succeeded", "paid", "payment.succeeded"],
    ["checkout.session.async_payment_failed", "unpaid", "payment.failed"],
    ["checkout.session.expired", "unpaid", "payment.failed"],
    ["customer.created", undefined, "unknown"],
  ])("maps %s (payment_status %s) to %s", async (type, paymentStatus, expected) => {
    const payload = eventBody(type, { payment_status: paymentStatus });
    const event = await gatewayWith().parseWebhook(payload, {
      "stripe-signature": header(nowSec, WEBHOOK_SECRET, payload),
    });
    expect(event.type).toBe(expected);
  });

  it("accepts the header when another v1 signature is also present (secret rotation)", async () => {
    const withExtra = `t=${nowSec},v1=${"0".repeat(64)},${header(nowSec).split(",")[1]}`;
    await expect(gatewayWith().parseWebhook(body, { "Stripe-Signature": withExtra })).resolves.toBeDefined();
  });

  it("rejects an old timestamp, to stop replays", async () => {
    await expect(
      gatewayWith().parseWebhook(body, { "stripe-signature": header(nowSec - 301) }),
    ).rejects.toThrow(WebhookSignatureError);
  });

  it("rejects a signature made with another secret", async () => {
    await expect(
      gatewayWith().parseWebhook(body, { "stripe-signature": header(nowSec, "whsec_other") }),
    ).rejects.toThrow(WebhookSignatureError);
  });

  it.each([
    ["garbage", "garbage"],
    ["no signature", `t=${nowSec}`],
    ["no timestamp", "v1=" + "0".repeat(64)],
    ["a non-hex signature", `t=${nowSec},v1=${"z".repeat(64)}`],
  ])("rejects a header with %s", async (_, value) => {
    await expect(gatewayWith().parseWebhook(body, { "stripe-signature": value })).rejects.toThrow(
      WebhookSignatureError,
    );
  });
});
