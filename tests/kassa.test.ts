import { beforeEach, describe, expect, it } from "vitest";
import { AmountMismatchError, GatewayError, Kassa, ValidationError } from "../src";
import type { CreatePaymentInput } from "../src";
import { FakeGateway } from "./fake-gateway";

let paystack: FakeGateway;
let stripe: FakeGateway;
let kassa: Kassa;
let counter = 0;

const payment = (overrides: Partial<CreatePaymentInput> = {}): CreatePaymentInput => ({
  idempotencyKey: `order_${++counter}`,
  gateway: "paystack",
  money: { amount: 500_000, currency: "NGN" },
  customer: { email: "ada@example.com" },
  ...overrides,
});

beforeEach(() => {
  paystack = new FakeGateway("paystack", ["NGN", "USD"], "Paystack", ["card", "bank_transfer", "ussd"]);
  stripe = new FakeGateway("stripe", ["USD", "EUR"], "Stripe", ["card", "sepa_debit"]);
  kassa = new Kassa({ gateways: [paystack, stripe], generateReference: () => "ks-test" });
});

describe("listGateways", () => {
  it("lists every registered gateway in order", () => {
    expect(kassa.listGateways()).toEqual([
      {
        id: "paystack",
        displayName: "Paystack",
        supportedCurrencies: ["NGN", "USD"],
        paymentMethods: ["card", "bank_transfer", "ussd"],
      },
      { id: "stripe", displayName: "Stripe", supportedCurrencies: ["USD", "EUR"], paymentMethods: ["card", "sepa_debit"] },
    ]);
  });

  it("lists only the gateways that offer a payment method", () => {
    expect(kassa.listGateways({ paymentMethod: "ussd" }).map((g) => g.id)).toEqual(["paystack"]);
    expect(kassa.listGateways({ paymentMethod: "card", currency: "EUR" }).map((g) => g.id)).toEqual(["stripe"]);
  });
});

describe("listPaymentMethods", () => {
  it("groups the gateways by the ways to pay they offer", () => {
    expect(kassa.listPaymentMethods()).toEqual([
      { method: "card", gateways: ["paystack", "stripe"] },
      { method: "bank_transfer", gateways: ["paystack"] },
      { method: "ussd", gateways: ["paystack"] },
      { method: "sepa_debit", gateways: ["stripe"] },
    ]);
  });

  it("only includes gateways that can charge the currency", () => {
    expect(kassa.listPaymentMethods({ currency: "EUR" })).toEqual([
      { method: "card", gateways: ["stripe"] },
      { method: "sepa_debit", gateways: ["stripe"] },
    ]);
  });

  it("lists only the gateways that can charge a currency", () => {
    expect(kassa.listGateways({ currency: "eur" }).map((g) => g.id)).toEqual(["stripe"]);
    expect(kassa.listGateways({ currency: "USD" }).map((g) => g.id)).toEqual(["paystack", "stripe"]);
  });
});

describe("createPayment", () => {
  it("creates the checkout on the chosen gateway only", async () => {
    const result = await kassa.createPayment(payment({ gateway: "stripe", money: { amount: 2500, currency: "USD" } }));
    expect(result).toEqual({
      gateway: "stripe",
      reference: "ks-test",
      checkout: { type: "redirect", url: "https://pay.stripe.test/ks-test" },
    });
    expect(paystack.calls).toHaveLength(0);
  });

  it("passes the payment details to the gateway", async () => {
    await kassa.createPayment(
      payment({ callbackUrl: "https://shop.test/paid", description: "Order #1", metadata: { orderId: "1" } }),
    );
    expect(paystack.calls[0]).toMatchObject({
      reference: "ks-test",
      money: { amount: 500_000, currency: "NGN" },
      callbackUrl: "https://shop.test/paid",
      description: "Order #1",
      metadata: { orderId: "1" },
    });
  });

  it("opens the checkout on the payment method the customer chose", async () => {
    await kassa.createPayment(payment({ paymentMethod: "ussd" }));
    expect(paystack.calls[0]?.paymentMethod).toBe("ussd");
  });

  it("does not try another gateway when the chosen one fails", async () => {
    paystack.mode = "down";
    await expect(kassa.createPayment(payment())).rejects.toMatchObject({ retryable: true, status: 503 });
    expect(stripe.calls).toHaveLength(0);
  });

  it("passes on a gateway's validation error", async () => {
    paystack.mode = "reject";
    await expect(kassa.createPayment(payment())).rejects.toBeInstanceOf(GatewayError);
  });
});

describe("verifyPayment", () => {
  const expected = { amount: 500_000, currency: "NGN" };

  it("verifies with the gateway that created the payment", async () => {
    await expect(kassa.verifyPayment("stripe", "ref")).resolves.toMatchObject({ gateway: "stripe" });
    await expect(kassa.verifyPayment("nope", "ref")).rejects.toBeInstanceOf(ValidationError);
  });

  it("passes when the paid amount matches the expected amount", async () => {
    paystack.verified = { status: "succeeded", money: { amount: 500_000, currency: "ngn" } };
    await expect(kassa.verifyPayment("paystack", "ref", { expected })).resolves.toMatchObject({
      status: "succeeded",
    });
  });

  it.each([
    ["a different amount", { amount: 100, currency: "NGN" }],
    ["a different currency", { amount: 500_000, currency: "USD" }],
    ["an unknown amount", undefined],
  ])("throws when a successful payment was for %s", async (_, money) => {
    paystack.verified = { status: "succeeded", money };
    const error = await kassa.verifyPayment("paystack", "ref", { expected }).catch((e) => e);
    expect(error).toBeInstanceOf(AmountMismatchError);
    expect(error).toMatchObject({ gateway: "paystack", reference: "ref", expected, actual: money });
  });

  it("doesn't compare amounts for payments that haven't succeeded", async () => {
    paystack.verified = { status: "pending", money: { amount: 1, currency: "NGN" } };
    await expect(kassa.verifyPayment("paystack", "ref", { expected })).resolves.toMatchObject({
      status: "pending",
    });
  });
});

describe("idempotency", () => {
  it("returns the same checkout for a repeated key without calling the gateway again", async () => {
    const input = payment();
    const first = await kassa.createPayment(input);
    const second = await kassa.createPayment(input);
    expect(second).toEqual(first);
    expect(paystack.calls).toHaveLength(1);
  });

  it("shares one request between concurrent calls with the same key", async () => {
    const input = payment();
    const [a, b] = await Promise.all([kassa.createPayment(input), kassa.createPayment(input)]);
    expect(a).toEqual(b);
    expect(paystack.calls).toHaveLength(1);
  });

  it.each([
    ["amount", { money: { amount: 999, currency: "NGN" } }],
    ["gateway", { gateway: "stripe", money: { amount: 500_000, currency: "USD" } }],
    ["metadata", { metadata: { orderId: "2" } }],
    ["callbackUrl", { callbackUrl: "https://elsewhere.test" }],
    ["description", { description: "Something else" }],
    ["payment method", { paymentMethod: "ussd" }],
    ["cancelUrl", { cancelUrl: "https://shop.test/cancelled" }],
  ])("rejects a key reused with a different %s", async (_, change) => {
    const input = payment({ metadata: { orderId: "1" }, callbackUrl: "https://shop.test", description: "Order #1" });
    await kassa.createPayment(input);
    await expect(kassa.createPayment({ ...input, ...change })).rejects.toBeInstanceOf(ValidationError);
  });

  it("treats metadata in a different key order as the same request", async () => {
    const input = payment({ metadata: { a: "1", b: "2" } });
    const first = await kassa.createPayment(input);
    await expect(kassa.createPayment({ ...input, metadata: { b: "2", a: "1" } })).resolves.toEqual(first);
  });

  it("does not remember failures, so the caller can retry", async () => {
    paystack.mode = "down";
    const input = payment();
    await expect(kassa.createPayment(input)).rejects.toBeInstanceOf(GatewayError);
    paystack.mode = "ok";
    await expect(kassa.createPayment(input)).resolves.toMatchObject({ gateway: "paystack" });
  });
});

describe("validation", () => {
  it.each([
    ["a decimal amount", { money: { amount: 5000.5, currency: "NGN" } }],
    ["a zero amount", { money: { amount: 0, currency: "NGN" } }],
    ["a bad currency", { money: { amount: 100, currency: "NAIRA" } }],
    ["a bad email", { customer: { email: "not-an-email" } }],
    ["an empty idempotency key", { idempotencyKey: " " }],
    ["a missing gateway", { gateway: "" }],
    ["an unknown gateway", { gateway: "nope" }],
    ["a gateway that can't charge the currency", { gateway: "stripe" }],
    ["a payment method the gateway doesn't offer", { paymentMethod: "sepa_debit" }],
  ])("rejects %s without calling a gateway", async (_, overrides) => {
    await expect(kassa.createPayment(payment(overrides))).rejects.toBeInstanceOf(ValidationError);
    expect(paystack.calls).toHaveLength(0);
    expect(stripe.calls).toHaveLength(0);
  });

  it("normalises the currency to upper case", async () => {
    await kassa.createPayment(payment({ money: { amount: 100, currency: "ngn" } }));
    expect(paystack.calls[0]?.money.currency).toBe("NGN");
  });

  it("refuses duplicate gateway ids", () => {
    expect(() => new Kassa({ gateways: [paystack, new FakeGateway("paystack")] })).toThrow(ValidationError);
  });
});
