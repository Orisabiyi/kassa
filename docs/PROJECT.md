# Kassa: project scope

> One open TypeScript API for payment gateways in every market. Let customers choose how to
> pay, send them to the gateway's hosted checkout, and confirm the payment safely.

---

## 1. Problem

Customers pay the way they trust, and that differs by market: bank transfer and USSD through
Paystack in Nigeria, UPI through Razorpay in India, PIX through Mercado Pago in Brazil, cards
and SEPA debit through Stripe or Mollie in Europe. A business selling in several markets needs
several gateways, and each has its own API shape, status codes, webhook format and signature
scheme. The glue code gets rewritten in every codebase, and that glue is where double charges,
missed confirmations and unverified webhooks come from.

Existing options don't fit an international developer who wants a library:

- Most open-source wrappers target one region's gateways (often only Nigerian ones).
- Open-source orchestration platforms are servers you deploy and operate, not libraries.
- Commercial orchestrators charge fees and hold the integration.

## 2. What sets Kassa apart

1. **A neutral core with regional adapters.** The core is small and stable; each gateway is an
   adapter behind one `Gateway` contract, so coverage grows market by market, often from
   contributors who know their local gateways.
2. **A conformance suite as the quality bar.** Every adapter must pass the same shared tests
   (`tests/conformance.ts`), so a community adapter is as trustworthy as a core one.
3. **Customers choose a payment method, not a brand.** `listPaymentMethods` groups gateways by
   how customers pay ("card", "bank_transfer", "ussd"), and `createPayment` can open the
   checkout on the chosen method.
4. **Runs on every JavaScript runtime.** Only `fetch` and Web Crypto: Node 20+, Bun, Deno,
   Cloudflare Workers and edge functions. A test keeps Node-only APIs out of `src/`.
5. **Safe by default.** Fingerprinted idempotency keys, constant-time webhook signature checks,
   replay protection where the gateway signs timestamps, webhook event IDs for deduplication,
   and an expected-amount check on verification.
6. **Free and open.** MIT-licensed, no hosted service, no fees, no telemetry. Money settles
   directly into the developer's own gateway accounts.

## 3. Non-goals (for now)

- **Card data handling.** Customers pay on the gateway's hosted page, which keeps users out of
  PCI DSS scope.
- **Holding funds, or a hosted service.** Kassa is a library.
- **Subscriptions, payouts and split payments.** Possible later; one-time checkout comes first.
- **Browser usage.** Server-side only, because secret keys must never reach a browser.

## 4. Core concepts

| Concept | Meaning |
|---|---|
| **Money** | Integer amount in the currency's minor unit plus an ISO 4217 code: `{ amount: 2500, currency: "USD" }` is $25.00, `{ amount: 500000, currency: "NGN" }` is ₦5,000. Currencies without a minor unit (JPY) use whole units. No floats, ever. |
| **Gateway adapter** | A class that translates Kassa calls to one provider's API. It declares an `id`, a `displayName`, its `supportedCurrencies` and its `paymentMethods`. |
| **Payment method** | A way to pay: `card`, `bank_transfer`, `bank_account`, `ussd`, `mobile_money`, `qr`, or a gateway-specific method such as Stripe's `sepa_debit`. |
| **Checkout** | The hosted page URL the customer is redirected to in order to pay. |
| **Reference** | The ID to verify a payment with and match its webhooks: Kassa's own for Paystack, the Checkout Session ID for Stripe. |

## 5. Design

### 5.1 Public API

```ts
const kassa = new Kassa({
  gateways: [
    new PaystackGateway({ secretKey: env.PAYSTACK_SECRET_KEY }),
    new StripeGateway({ secretKey: env.STRIPE_SECRET_KEY, webhookSecret: env.STRIPE_WEBHOOK_SECRET }),
  ],
  // Optional: defaults to an in-memory store. Use Redis or a database in production.
  idempotencyStore: new MemoryIdempotencyStore(),
});

kassa.listPaymentMethods({ currency: "NGN" });
// -> [{ method: "card", gateways: ["paystack"] }, { method: "bank_transfer", gateways: ["paystack"] }, …]

kassa.listGateways({ currency: "USD" });
// -> [{ id, displayName, supportedCurrencies, paymentMethods }, …]

const result = await kassa.createPayment({
  idempotencyKey: `order_${order.id}`,
  gateway: "paystack",            // where the customer chose to pay
  paymentMethod: "bank_transfer", // optional
  money: { amount: 500000, currency: "NGN" },
  customer: { email: "ada@example.com" },
  callbackUrl: "https://shop.example.com/paid",
});
// result.checkout -> { type: "redirect", url }

await kassa.verifyPayment(result.gateway, result.reference, { expected: order.money });
// -> { status: "succeeded" | "pending" | "failed", money, … } or AmountMismatchError

await kassa.handleWebhook("paystack", rawBody, headers);
// -> { id, type: "payment.succeeded" | "payment.failed" | "unknown", gateway, reference, money, raw }
```

### 5.2 Checkout per gateway

- **Paystack:** `POST /transaction/initialize` returns an `authorization_url`. A chosen payment
  method becomes `channels`.
- **Stripe:** `POST /v1/checkout/sessions` (mode `payment`, one line item built from the amount
  and `description`) returns the session `url`. `callbackUrl` becomes `success_url` and is
  required; a chosen payment method becomes `payment_method_types`.

### 5.3 Idempotency

Every `createPayment` call needs an `idempotencyKey`, usually derived from the order ID. The
first successful result is stored under that key, and any repeat call returns it instead of
creating a second checkout. The request is fingerprinted (SHA-256 via Web Crypto), so reusing a
key for a different payment is an error. Concurrent calls with the same key share one request.
Where a gateway supports it, the key is also forwarded (Stripe's `Idempotency-Key` header).

The store is an interface (`get` and `set`), so production users can back it with Redis or
Postgres. The in-memory store is for tests and single-instance apps.

### 5.4 Webhooks

`handleWebhook(gatewayId, rawBody, headers)`:

1. Verifies the signature over the **raw** body with `crypto.subtle.verify` (constant time).
   - **Paystack:** HMAC-SHA512 of the body with the secret key, in `x-paystack-signature`.
   - **Stripe:** HMAC-SHA256 of `"{timestamp}.{body}"` with the endpoint secret, in
     `Stripe-Signature`. Timestamps more than 5 minutes off are rejected to stop replays.
2. Normalises the event to `payment.succeeded`, `payment.failed` or `unknown`, with an `id` the
   caller can use to skip redelivered events.
3. Rejects with `WebhookSignatureError` if verification fails; the caller responds with 400.

### 5.5 Adapter contract

The `Gateway` interface in `src/types.ts` is the contract, and `tests/conformance.ts` is its
executable specification. `CONTRIBUTING.md` walks through adding a gateway. Adapters are written
**only from each provider's public documentation**.

## 6. Gateway coverage

One well-tested gateway per region before going deep in any one region.

| Region | Gateway | Status |
|---|---|---|
| Africa | Paystack | ✅ Supported |
| Global | Stripe | ✅ Supported |
| Africa | Bachs | ✅ Supported |
| Africa | Flutterwave | Next |
| India | Razorpay | Wanted |
| Latin America | Mercado Pago | Wanted |
| Europe | Mollie | Wanted |
| Southeast Asia | Xendit | Wanted |
| Global | PayPal | Wanted |

## 7. Roadmap

| Version | Scope | Done when |
|---|---|---|
| **0.1** | Core API, Paystack and Stripe hosted checkout, payment methods, Web Crypto, conformance suite, contributor guide and CI *(done)*; verify both adapters against real sandbox accounts and record fixtures; publish to npm | `pnpm add @kassajs/core` works and a real test payment completes on each gateway |
| **0.2** | One gateway per region (Flutterwave, Razorpay, Mercado Pago, Mollie); filter payment methods by customer country as well as currency | Each new adapter passes the conformance suite and a sandbox payment |
| **0.3** | Refunds; webhook helpers for common frameworks (Next.js, Express, Hono) | Refunds work on every supported gateway |
| **0.4** | Opt-in automatic fallback: try the next gateway offering the same method when one is down, with circuit breakers | A demo payment still goes through with one gateway switched off |
| **1.0** | Stable adapter contract; adapters as separate packages (`@kassajs/stripe`, …); docs site | No breaking changes planned to the contract |

## 8. Testing strategy

- **Unit:** listing, payment methods, idempotency, amount checks and validation, against a fake
  in-memory gateway.
- **Conformance:** every adapter runs the shared suite: self-description, hosted checkout, error
  classification, no secret leakage, status mapping and webhook signatures.
- **Adapter-specific:** request body shape, status and event mapping, against fixtures based on
  real responses with `fetch` mocked.
- **Portability:** a test fails if `src/` uses Node-only APIs.
- **Integration (manual, or CI with secrets):** real sandbox calls before each release.
- **CI:** typecheck, tests and build on Node 20, 22 and 24 for every push and pull request.

## 9. Sustainability

Kassa stays free: MIT, no paid tier, no fees on payments. Maintenance can be supported through
GitHub Sponsors or Open Collective, and gateway coverage comes from contributors through the
adapter contract and conformance suite.

## 10. Risks

| Risk | Mitigation |
|---|---|
| Gateway APIs change | Fixture tests catch drift; each adapter links the API docs it was written against. |
| Community adapters vary in quality | The conformance suite is required for every adapter; PRs state the API version and sandbox testing. |
| Users move real money through bugs | Strict tests, a clear pre-1.0 warning, and `SECURITY.md` for private reports. |
| Payment method names differ across gateways | Kassa defines common method names; adapters map them to their gateway's terms and may add gateway-specific ones. |
| Currencies differ across gateways | Adapters declare `supportedCurrencies`; listing and `createPayment` only offer gateways that can charge the currency. |
