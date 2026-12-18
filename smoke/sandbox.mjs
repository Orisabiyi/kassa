// Sandbox check: runs the built package against the real Paystack, Stripe and Bachs test APIs.
// Reads test keys from .env (never committed):
//
//   pnpm build && node --env-file=.env smoke/sandbox.mjs
//
// It creates real (test-mode) hosted checkouts and verifies them. Nothing is charged:
// sk_test_ and sk_sandbox_ keys only. A gateway whose key is missing is skipped.

import { BachsGateway, Kassa, PaystackGateway, StripeGateway } from "../dist/index.js";

const env = globalThis.process?.env ?? {};
for (const name of ["PAYSTACK_SECRET_KEY", "STRIPE_SECRET_KEY"]) {
  if (env[name] && !env[name].startsWith("sk_test_")) {
    console.error(`${name} is not a test key (sk_test_...). Refusing to run against live mode.`);
    globalThis.process.exit(1);
  }
}
if (env.BACHS_SECRET_KEY && !env.BACHS_SECRET_KEY.startsWith("sk_sandbox_")) {
  console.error("BACHS_SECRET_KEY is not a sandbox key (sk_sandbox_...). Refusing to run against live mode.");
  globalThis.process.exit(1);
}

const gateways = [];
if (env.PAYSTACK_SECRET_KEY) gateways.push(new PaystackGateway({ secretKey: env.PAYSTACK_SECRET_KEY }));
if (env.STRIPE_SECRET_KEY) {
  gateways.push(new StripeGateway({ secretKey: env.STRIPE_SECRET_KEY, webhookSecret: env.STRIPE_WEBHOOK_SECRET ?? "unused" }));
}
if (env.BACHS_SECRET_KEY) {
  gateways.push(new BachsGateway({ secretKey: env.BACHS_SECRET_KEY, webhookSecret: env.BACHS_WEBHOOK_SECRET ?? "unused" }));
}
if (gateways.length === 0) {
  console.error("No test keys found. Copy .env.example to .env and fill in sk_test_ keys.");
  globalThis.process.exit(1);
}

const kassa = new Kassa({ gateways });
const run = Date.now().toString(36);
let failures = 0;

async function step(name, fn) {
  try {
    const detail = await fn();
    console.log(`  ok    ${name}${detail ? `  (${detail})` : ""}`);
  } catch (error) {
    failures++;
    console.log(`  FAIL  ${name}\n        ${error?.name}: ${error?.message}`);
  }
}

const cases = [
  { gateway: "paystack", money: { amount: 500000, currency: "NGN" }, paymentMethod: "card" },
  { gateway: "paystack", money: { amount: 500000, currency: "NGN" }, paymentMethod: "bank_transfer" },
  { gateway: "stripe", money: { amount: 2500, currency: "USD" }, paymentMethod: "card" },
  { gateway: "bachs", money: { amount: 500000, currency: "NGN" }, paymentMethod: "bank_transfer" },
  { gateway: "bachs", money: { amount: 2500, currency: "USD" }, paymentMethod: "card" },
];

for (const c of cases) {
  if (!gateways.some((g) => g.id === c.gateway)) {
    console.log(`  skip  ${c.gateway} (no key)`);
    continue;
  }
  const label = `${c.gateway} ${c.paymentMethod} ${c.money.amount} ${c.money.currency}`;
  let created;
  const input = {
    idempotencyKey: `sandbox-${run}-${c.gateway}-${c.paymentMethod}`,
    gateway: c.gateway,
    paymentMethod: c.paymentMethod,
    money: c.money,
    customer: { email: "sandbox@example.com" },
    callbackUrl: "https://example.com/paid",
    description: "Kassa sandbox check",
    metadata: { source: "kassa-sandbox" },
  };

  await step(`${label}: create hosted checkout`, async () => {
    created = await kassa.createPayment(input);
    if (!created.checkout.url.startsWith("https://")) throw new Error(`bad url ${created.checkout.url}`);
    return created.checkout.url;
  });
  if (!created) continue;

  await step(`${label}: same idempotency key returns the same checkout`, async () => {
    const again = await kassa.createPayment(input);
    if (again.checkout.url !== created.checkout.url) throw new Error("got a different checkout");
  });

  await step(`${label}: verify unpaid checkout is pending`, async () => {
    const result = await kassa.verifyPayment(c.gateway, created.reference, { expected: c.money });
    if (result.status !== "pending") throw new Error(`status ${result.status}`);
    return `status ${result.status}`;
  });
}

await step("unknown reference is reported as an error, not success", async () => {
  const id = gateways[0].id;
  try {
    const result = await kassa.verifyPayment(id, `ks-does-not-exist-${run}`);
    if (result.status === "succeeded") throw new Error("unknown reference verified as succeeded");
    return `${id} status ${result.status}`;
  } catch (error) {
    if (error?.name !== "GatewayError") throw error;
    return `${id} ${error.name}, retryable=${error.retryable}`;
  }
});

console.log(failures ? `${failures} sandbox check(s) failed` : "All sandbox checks passed");
if (failures) globalThis.process.exit(1);
