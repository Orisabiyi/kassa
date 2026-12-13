// Runtime smoke test: runs the built package (dist/index.js) end to end using only
// web-standard APIs, so the same file runs unchanged on Node, Bun and Deno.
//
//   node smoke/runtime-smoke.mjs
//   bun smoke/runtime-smoke.mjs
//   deno run --allow-read smoke/runtime-smoke.mjs
//
// No network: gateway HTTP calls go to a fake fetch, and webhooks are signed here
// with crypto.subtle, independently of the library's own verification code.

import {
  AmountMismatchError,
  Kassa,
  PaystackGateway,
  StripeGateway,
  WebhookSignatureError,
} from "../dist/index.js";

const runtime =
  typeof Deno !== "undefined" ? `Deno ${Deno.version.deno}`
  : typeof Bun !== "undefined" ? `Bun ${Bun.version}`
  : `Node ${globalThis.process?.versions?.node}`;

let failures = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`  ok    ${name}`);
  } catch (error) {
    failures++;
    console.log(`  FAIL  ${name}\n        ${error?.stack ?? error}`);
  }
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
async function rejects(promise, ErrorClass) {
  try {
    await promise;
  } catch (error) {
    assert(error instanceof ErrorClass, `expected ${ErrorClass.name}, got ${error?.name}: ${error?.message}`);
    return;
  }
  throw new Error(`expected ${ErrorClass.name}, but it resolved`);
}

async function hmacHex(algorithm, secret, payload) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: algorithm }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(payload)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

// Fake gateway APIs: answers by URL, records every call.
const calls = [];
const fakeFetch = async (url, init = {}) => {
  const u = String(url);
  calls.push({ url: u, init });
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  if (u.endsWith("/transaction/initialize")) {
    const sent = JSON.parse(init.body);
    return json({ status: true, data: { authorization_url: "https://checkout.paystack.com/abc", reference: sent.reference } });
  }
  if (u.includes("/transaction/verify/")) {
    return json({ status: true, data: { reference: "ps-ref", status: "success", amount: 500000, currency: "NGN" } });
  }
  if (u.endsWith("/v1/checkout/sessions")) {
    return json({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1", status: "open", payment_status: "unpaid" });
  }
  return new Response("not found", { status: 404 });
};

const PAYSTACK_KEY = "sk_test_paystack";
const STRIPE_WEBHOOK_SECRET = "whsec_smoke";
const NOW_MS = 1_765_000_000_000;

const kassa = new Kassa({
  gateways: [
    new PaystackGateway({ secretKey: PAYSTACK_KEY, fetch: fakeFetch }),
    new StripeGateway({ secretKey: "sk_test_stripe", webhookSecret: STRIPE_WEBHOOK_SECRET, fetch: fakeFetch, now: () => NOW_MS }),
  ],
});

console.log(`Kassa runtime smoke test on ${runtime}`);

await check("lists payment methods for a currency", () => {
  const methods = kassa.listPaymentMethods({ currency: "NGN" }).map((m) => m.method);
  assert(methods.includes("card") && methods.includes("bank_transfer"), `got ${methods}`);
});

await check("creates a Paystack payment and generates a reference", async () => {
  const result = await kassa.createPayment({
    idempotencyKey: "order-1",
    gateway: "paystack",
    paymentMethod: "bank_transfer",
    money: { amount: 500000, currency: "NGN" },
    customer: { email: "ada@example.com" },
  });
  assert(result.checkout.url === "https://checkout.paystack.com/abc", `url ${result.checkout.url}`);
  assert(/^ks-[0-9a-f]{20}$/.test(result.reference), `reference ${result.reference}`);
  const sent = JSON.parse(calls.at(-1).init.body);
  assert(sent.channels?.[0] === "bank_transfer", `channels ${JSON.stringify(sent.channels)}`);
});

await check("replays an idempotent request without calling the gateway again", async () => {
  const before = calls.length;
  await kassa.createPayment({
    idempotencyKey: "order-1",
    gateway: "paystack",
    paymentMethod: "bank_transfer",
    money: { amount: 500000, currency: "NGN" },
    customer: { email: "ada@example.com" },
  });
  assert(calls.length === before, "gateway was called again");
});

await check("creates a Stripe Checkout Session", async () => {
  const result = await kassa.createPayment({
    idempotencyKey: "order-2",
    gateway: "stripe",
    money: { amount: 2500, currency: "USD" },
    customer: { email: "ada@example.com" },
    callbackUrl: "https://shop.test/paid",
  });
  assert(result.checkout.url.startsWith("https://checkout.stripe.com/"), `url ${result.checkout.url}`);
});

await check("verifies a payment and catches a wrong amount", async () => {
  const ok = await kassa.verifyPayment("paystack", "ps-ref", { expected: { amount: 500000, currency: "NGN" } });
  assert(ok.status === "succeeded", `status ${ok.status}`);
  await rejects(kassa.verifyPayment("paystack", "ps-ref", { expected: { amount: 100, currency: "NGN" } }), AmountMismatchError);
});

const paystackBody = JSON.stringify({ event: "charge.success", data: { id: 42, reference: "ps-ref", amount: 500000, currency: "NGN" } });

await check("accepts a signed Paystack webhook (HMAC-SHA512)", async () => {
  const signature = await hmacHex("SHA-512", PAYSTACK_KEY, paystackBody);
  const event = await kassa.handleWebhook("paystack", paystackBody, { "x-paystack-signature": signature });
  assert(event.type === "payment.succeeded" && event.id === "charge.success:42", JSON.stringify(event));
});

await check("accepts a webhook body passed as bytes", async () => {
  const signature = await hmacHex("SHA-512", PAYSTACK_KEY, paystackBody);
  const event = await kassa.handleWebhook("paystack", new TextEncoder().encode(paystackBody), { "X-Paystack-Signature": signature });
  assert(event.reference === "ps-ref", JSON.stringify(event));
});

await check("rejects a tampered Paystack webhook", async () => {
  const signature = await hmacHex("SHA-512", PAYSTACK_KEY, paystackBody);
  await rejects(kassa.handleWebhook("paystack", paystackBody.replace("500000", "1"), { "x-paystack-signature": signature }), WebhookSignatureError);
});

const stripeBody = JSON.stringify({
  id: "evt_1",
  type: "checkout.session.completed",
  data: { object: { id: "cs_test_1", payment_status: "paid", amount_total: 2500, currency: "usd" } },
});

await check("accepts a signed Stripe webhook (HMAC-SHA256)", async () => {
  const t = NOW_MS / 1000;
  const v1 = await hmacHex("SHA-256", STRIPE_WEBHOOK_SECRET, `${t}.${stripeBody}`);
  const event = await kassa.handleWebhook("stripe", stripeBody, { "stripe-signature": `t=${t},v1=${v1}` });
  assert(event.type === "payment.succeeded" && event.id === "evt_1", JSON.stringify(event));
});

await check("rejects a Stripe webhook signed with the wrong secret", async () => {
  const t = NOW_MS / 1000;
  const v1 = await hmacHex("SHA-256", "whsec_wrong", `${t}.${stripeBody}`);
  await rejects(kassa.handleWebhook("stripe", stripeBody, { "stripe-signature": `t=${t},v1=${v1}` }), WebhookSignatureError);
});

if (failures > 0) {
  console.log(`${failures} check(s) failed on ${runtime}`);
  if (typeof Deno !== "undefined") Deno.exit(1);
  globalThis.process.exit(1);
}
console.log(`All checks passed on ${runtime}`);
