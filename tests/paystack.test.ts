import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { GatewayError, PaystackGateway, WebhookSignatureError } from "../src";

const SECRET = "sk_test_secret";

function mockFetch(status: number, body: unknown) {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }),
  );
}

const request = {
  reference: "ks-abc-paystack",
  idempotencyKey: "order_1",
  money: { amount: 500_000, currency: "NGN" },
  customer: { email: "ada@example.com" },
  callbackUrl: "https://shop.test/paid",
};

describe("PaystackGateway", () => {
  it("describes itself for a payment picker", () => {
    const gateway = new PaystackGateway({ secretKey: SECRET });
    expect([gateway.id, gateway.displayName]).toEqual(["paystack", "Paystack"]);
    expect(gateway.paymentMethods).toContain("bank_transfer");
    expect(new PaystackGateway({ secretKey: SECRET, displayName: "Pay with card or bank" }).displayName).toBe(
      "Pay with card or bank",
    );
  });
});

describe("PaystackGateway.initialize", () => {
  it("creates a transaction and returns a redirect checkout", async () => {
    const fetch = mockFetch(200, {
      status: true,
      data: { authorization_url: "https://checkout.paystack.com/x1", reference: "ks-abc-paystack" },
    });
    const gateway = new PaystackGateway({ secretKey: SECRET, fetch });

    const result = await gateway.initialize(request);

    expect(result.checkout).toEqual({ type: "redirect", url: "https://checkout.paystack.com/x1" });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://api.paystack.co/transaction/initialize");
    expect(init?.headers).toMatchObject({ Authorization: `Bearer ${SECRET}` });
    expect(JSON.parse(String(init?.body))).toMatchObject({
      email: "ada@example.com",
      amount: 500_000,
      currency: "NGN",
      reference: "ks-abc-paystack",
      callback_url: "https://shop.test/paid",
    });
  });

  it("limits the checkout to the chosen payment method's channel", async () => {
    const fetch = mockFetch(200, { data: { authorization_url: "https://checkout.paystack.com/x1" } });
    const gateway = new PaystackGateway({ secretKey: SECRET, fetch });
    await gateway.initialize({ ...request, paymentMethod: "bank_transfer" });
    await gateway.initialize({ ...request, paymentMethod: "bank_account" });
    await gateway.initialize(request);
    const channels = fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).channels);
    expect(channels).toEqual([["bank_transfer"], ["bank"], undefined]);
  });

  it("marks a 503 as retryable, so the caller can try again", async () => {
    const gateway = new PaystackGateway({ secretKey: SECRET, fetch: mockFetch(503, { message: "down" }) });
    await expect(gateway.initialize(request)).rejects.toMatchObject({ retryable: true, status: 503 });
  });

  it("marks a 400 as not retryable", async () => {
    const gateway = new PaystackGateway({ secretKey: SECRET, fetch: mockFetch(400, { message: "Invalid email" }) });
    const error = await gateway.initialize(request).catch((e) => e);
    expect(error).toBeInstanceOf(GatewayError);
    expect(error).toMatchObject({ retryable: false, status: 400 });
    expect(error.message).toContain("Invalid email");
  });

  it("marks a network failure as retryable", async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const gateway = new PaystackGateway({ secretKey: SECRET, fetch });
    await expect(gateway.initialize(request)).rejects.toMatchObject({ retryable: true });
  });
});

describe("PaystackGateway.verify", () => {
  it.each([
    ["success", "succeeded"],
    ["failed", "failed"],
    ["reversed", "failed"],
    ["abandoned", "pending"],
    ["ongoing", "pending"],
  ])("maps Paystack status %s to %s", async (paystackStatus, expected) => {
    const fetch = mockFetch(200, {
      data: { reference: "ks-abc", status: paystackStatus, amount: 500_000, currency: "NGN" },
    });
    const result = await new PaystackGateway({ secretKey: SECRET, fetch }).verify("ks-abc");
    expect(result.status).toBe(expected);
    expect(result.money).toEqual({ amount: 500_000, currency: "NGN" });
    expect(fetch.mock.calls[0]![0]).toBe("https://api.paystack.co/transaction/verify/ks-abc");
  });
});

describe("PaystackGateway.parseWebhook", () => {
  const gateway = new PaystackGateway({ secretKey: SECRET });
  const body = JSON.stringify({
    event: "charge.success",
    data: { id: 4099, reference: "ks-abc-paystack", amount: 500_000, currency: "NGN", status: "success" },
  });
  const sign = (payload: string, secret = SECRET) =>
    createHmac("sha512", secret).update(payload).digest("hex");

  it("accepts a correctly signed event", async () => {
    const event = await gateway.parseWebhook(body, { "x-paystack-signature": sign(body) });
    expect(event).toMatchObject({
      id: "charge.success:4099",
      type: "payment.succeeded",
      reference: "ks-abc-paystack",
      money: { amount: 500_000, currency: "NGN" },
    });
  });

  it("finds the signature header regardless of case", async () => {
    await expect(gateway.parseWebhook(body, { "X-Paystack-Signature": sign(body) })).resolves.toBeDefined();
  });

  it("accepts an upper-case hex signature", async () => {
    await expect(
      gateway.parseWebhook(body, { "x-paystack-signature": sign(body).toUpperCase() }),
    ).resolves.toBeDefined();
  });

  it("rejects a tampered body", async () => {
    const tampered = body.replace("500000", "1");
    await expect(gateway.parseWebhook(tampered, { "x-paystack-signature": sign(body) })).rejects.toThrow(
      WebhookSignatureError,
    );
  });

  it("rejects a signature made with another secret", async () => {
    await expect(
      gateway.parseWebhook(body, { "x-paystack-signature": sign(body, "sk_test_other") }),
    ).rejects.toThrow(WebhookSignatureError);
  });

  it.each([
    ["missing", {}],
    ["empty", { "x-paystack-signature": "" }],
    ["not hex", { "x-paystack-signature": "z".repeat(128) }],
    ["odd-length hex", { "x-paystack-signature": "abc" }],
    ["truncated", { "x-paystack-signature": sign(body).slice(0, 64) }],
  ])("rejects a %s signature", async (_, headers) => {
    await expect(gateway.parseWebhook(body, headers)).rejects.toThrow(WebhookSignatureError);
  });
});
