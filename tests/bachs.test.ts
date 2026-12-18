import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { BachsGateway, ValidationError, WebhookSignatureError } from "../src";
import { describeGatewayConformance } from "./conformance";

const WEBHOOK_SECRET = "bachs_whsec_test";
const NOW_MS = 1_765_000_000_000;

function mockFetch(status: number, body: unknown) {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
    new Response(JSON.stringify(body), { status }),
  );
}

const gatewayWith = (fetch: typeof globalThis.fetch = mockFetch(200, {}), secretKey = "sk_sandbox_x") =>
  new BachsGateway({ secretKey, webhookSecret: WEBHOOK_SECRET, fetch, now: () => NOW_MS });

// Shapes from https://docs.bachs.io/api-reference/checkout-sessions/get-checkout-session
const session = {
  checkout_id: "chk_2N3o4P5q6R7s8T9u",
  checkout_url: "https://sandbox-checkout.bachs.io/c/V8xQ2mZpLj9RfTa",
  status: "open",
  expires_at: "2026-04-27T13:00:00Z",
  created_at: "2026-04-27T12:00:00Z",
};

const charge = (status: string, amount = "5000.00") => ({
  payment_id: "ch_1a2b3c4d5e6f",
  status,
  amount,
  amount_paid: amount,
  currency: "NGN",
});

const request = {
  reference: "ks-abc",
  idempotencyKey: "order_1",
  money: { amount: 500_000, currency: "NGN" },
  customer: { email: "ada@example.com", name: "Ada" },
  callbackUrl: "https://shop.test/paid",
};

const collection = (status = "SUCCEEDED", extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    id: "evt_3ab4e0d5d27445cf8a52ab3d8cb8f0b1",
    type: "collection.succeeded",
    created_at: "2026-09-22T10:41:18.402Z",
    organization_id: "acct_7KpQ2mNv4XbR9dLc",
    data: { charge_id: "ch_1a2b3c4d5e6f", checkout_id: session.checkout_id, status, amount: "5000.00", currency: "NGN", ...extra },
  });

function sign(body: string, secret = WEBHOOK_SECRET, t = NOW_MS / 1000) {
  return createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
}

describeGatewayConformance("Bachs", {
  create: (fetch) => gatewayWith(fetch),
  secretKey: "sk_sandbox_x",
  request,
  initializeResponse: session,
  verifyResponses: [
    { status: "succeeded", response: { ...session, status: "completed", payment_status: "succeeded", amount: "5000.00", currency: "NGN", charge: charge("succeeded") } },
    { status: "pending", response: { ...session, payment_status: null, amount: "5000.00", currency: "NGN", charge: null } },
    { status: "failed", response: { ...session, status: "expired", payment_status: null, amount: "5000.00", currency: "NGN", charge: null } },
  ],
  successWebhook: { reference: session.checkout_id, body: collection() },
  signWebhook: (body, secret = WEBHOOK_SECRET) => ({
    "x-bachs-signature-v2": `t=${NOW_MS / 1000},v1=${sign(body, secret)}`,
  }),
});

describe("BachsGateway", () => {
  it("describes itself for a payment picker", () => {
    const gateway = gatewayWith();
    expect([gateway.id, gateway.displayName]).toEqual(["bachs", "Bachs"]);
    expect(gateway.paymentMethods).toEqual(["card", "bank_transfer", "mobile_money"]);
  });

  it("picks the sandbox or production API from the key", async () => {
    for (const [key, host] of [["sk_sandbox_x", "sandbox-api.bachs.io"], ["sk_live_x", "api.bachs.io"]]) {
      const fetch = mockFetch(200, session);
      await gatewayWith(fetch, key).initialize(request);
      expect(new URL(String(fetch.mock.calls[0]?.[0])).host).toBe(host);
    }
  });
});

describe("BachsGateway.initialize", () => {
  it("creates a checkout session for the amount in major units", async () => {
    const fetch = mockFetch(200, session);
    const result = await gatewayWith(fetch).initialize({ ...request, cancelUrl: "https://shop.test/cart", metadata: { order: "42" } });

    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://sandbox-api.bachs.io/v1/checkout-sessions");
    expect(init?.headers).toMatchObject({ Authorization: "Bearer sk_sandbox_x", "Idempotency-Key": "order_1:bachs" });
    expect(JSON.parse(String(init?.body))).toEqual({
      pricing: { currency: "NGN", amount: "5000.00" },
      customer: { email: "ada@example.com", name: "Ada" },
      success_url: "https://shop.test/paid",
      cancel_url: "https://shop.test/cart",
      metadata: { order: "42", kassa_idempotency_key: "order_1" },
    });
    expect(result).toMatchObject({ reference: session.checkout_id, checkout: { type: "redirect", url: session.checkout_url } });
  });

  it.each([
    [1, "USD", "0.01"],
    [2550, "USD", "25.50"],
    [100_000, "XOF", "100000.00"],
    [5000, "UGX", "5000.00"],
  ])("sends %i %s as %s", async (amount, currency, expected) => {
    const fetch = mockFetch(200, session);
    await gatewayWith(fetch).initialize({ ...request, money: { amount, currency } });
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body)).pricing.amount).toBe(expected);
  });

  it.each([
    ["card", "NGN", "NGN_CARD"],
    ["card", "USD", "USD_CARD"],
    ["bank_transfer", "NGN", "NGN_BANK_TRANSFER"],
    ["mobile_money", "GHS", "MOMO_GHS"],
    ["opay", "NGN", "NGN_OPAY"],
  ])("limits the checkout to %s in %s as %s", async (method, currency, corridor) => {
    const fetch = mockFetch(200, session);
    await gatewayWith(fetch).initialize({ ...request, money: { amount: 1000, currency }, paymentMethod: method });
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body)).payment_method_types).toEqual([corridor]);
  });

  it("refuses a method Bachs doesn't offer in that currency, without calling Bachs", async () => {
    const fetch = mockFetch(200, session);
    const payment = { ...request, money: { amount: 1000, currency: "USD" }, paymentMethod: "bank_transfer" };
    await expect(gatewayWith(fetch).initialize(payment)).rejects.toBeInstanceOf(ValidationError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("includes Bachs's own error message", async () => {
    const fetch = mockFetch(400, { detail: "success_url must be a public URL", error_code: "VALIDATION_ERROR" });
    const error = await gatewayWith(fetch).initialize(request).catch((e) => e);
    expect(error.message).toContain("success_url must be a public URL");
  });
});

describe("BachsGateway.verify", () => {
  const verify = (response: unknown) => gatewayWith(mockFetch(200, response)).verify(session.checkout_id);

  it.each([
    ["succeeded", "succeeded"],
    ["accepted", "succeeded"],
    ["overpaid", "succeeded"],
    ["processing", "pending"],
    ["failed", "pending"],
    ["underpaid", "pending"],
    ["refunded", "pending"],
  ])("maps a %s charge on an open session to %s", async (chargeStatus, status) => {
    const result = await verify({ ...session, amount: "5000.00", currency: "NGN", charge: charge(chargeStatus) });
    expect(result.status).toBe(status);
  });

  it("maps a cancelled session to failed", async () => {
    expect((await verify({ ...session, status: "cancelled", charge: null })).status).toBe("failed");
  });

  it("reports what the charge collected, in minor units", async () => {
    const result = await verify({ ...session, status: "completed", amount: "5000.00", currency: "NGN", charge: charge("succeeded", "5000.00") });
    expect(result.money).toEqual({ amount: 500_000, currency: "NGN" });
  });

  it("looks the session up by its checkout ID", async () => {
    const fetch = mockFetch(200, { ...session, charge: null });
    await gatewayWith(fetch).verify("chk_a/b");
    expect(fetch.mock.calls[0]?.[0]).toBe("https://sandbox-api.bachs.io/v1/checkout-sessions/chk_a%2Fb");
  });
});

describe("BachsGateway.parseWebhook", () => {
  const parse = (body: string, headers?: Record<string, string>) =>
    gatewayWith().parseWebhook(body, headers ?? { "x-bachs-signature-v2": `t=${NOW_MS / 1000},v1=${sign(body)}` });

  it("normalises a successful collection", async () => {
    const event = await parse(collection());
    expect(event).toMatchObject({
      id: "evt_3ab4e0d5d27445cf8a52ab3d8cb8f0b1",
      type: "payment.succeeded",
      reference: session.checkout_id,
      money: { amount: 500_000, currency: "NGN" },
    });
  });

  it("reports the price, not the extra, for an overpaid collection", async () => {
    const event = await parse(collection("OVERPAID", { amount: "5200.00", expected_amount: "5000.00", received_amount: "5200.00" }));
    expect(event).toMatchObject({ type: "payment.succeeded", money: { amount: 500_000 } });
  });

  it("doesn't treat an underpaid collection as paid", async () => {
    expect((await parse(collection("UNDERPAID"))).type).toBe("unknown");
  });

  it("maps an expired checkout to payment.failed", async () => {
    const body = JSON.stringify({ id: "evt_2", type: "checkout.expired", data: { checkout_id: session.checkout_id, status: "expired", amount: "19.00", currency: "USD" } });
    expect(await parse(body)).toMatchObject({ type: "payment.failed", reference: session.checkout_id });
  });

  it("doesn't fail the payment on a failed attempt, since the customer can retry", async () => {
    const body = JSON.stringify({ id: "evt_3", type: "collection.failed", data: { checkout_id: session.checkout_id, status: "FAILED" } });
    expect((await parse(body)).type).toBe("unknown");
  });

  it("accepts the V1 headers", async () => {
    const body = collection();
    const event = await parse(body, { "X-Bachs-Timestamp": String(NOW_MS / 1000), "X-Bachs-Signature": sign(body) });
    expect(event.type).toBe("payment.succeeded");
  });

  it("accepts any of the signatures while a secret is being rotated", async () => {
    const body = collection();
    const header = `t=${NOW_MS / 1000},v1=${sign(body, "old_secret")},v1=${sign(body)}`;
    expect((await parse(body, { "x-bachs-signature-v2": header })).type).toBe("payment.succeeded");
  });

  it("rejects a replay signed outside the tolerance", async () => {
    const body = collection();
    const t = NOW_MS / 1000 - 301;
    await expect(parse(body, { "x-bachs-signature-v2": `t=${t},v1=${sign(body, WEBHOOK_SECRET, t)}` })).rejects.toBeInstanceOf(
      WebhookSignatureError,
    );
  });
});
