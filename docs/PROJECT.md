# Kassa: project scope

> One TypeScript API for Nigerian and global payment gateways. List the gateways you support,
> let customers pick one, and take the payment on that gateway's hosted checkout.

---

## 1. Problem

Platforms that sell to customers in Nigeria and abroad need more than one payment gateway:
Paystack for local cards, bank transfers and USSD; Stripe for international cards. Every
provider has its own API shape, status codes, webhook format and signature scheme, so the glue
code gets rewritten in every codebase. That glue is where double charges, missed confirmations
and unverified webhooks come from.

## 2. Goals

1. **One interface:** `listGateways`, `createPayment`, `verifyPayment` and `handleWebhook`
   behave the same for every gateway.
2. **Customer choice:** the developer lists the gateways they support; the customer picks one;
   the payment is created on that gateway.
3. **Hosted checkout everywhere:** every gateway returns a URL to redirect the customer to, so
   the frontend needs no gateway-specific code.
4. **No double charges:** idempotency keys make retries safe; the same key always returns the
   same checkout.
5. **Verified webhooks only:** every webhook is signature-checked with a timing-safe compare
   before it is trusted.
6. **Typed and tested:** strict TypeScript, no runtime dependencies, and every gateway adapter
   tested against recorded fixtures.

## 3. Non-goals (v1)

- **Card data handling.** Customers pay on the gateway's own hosted page. This keeps users out
  of PCI DSS scope.
- **Holding funds.** Money settles directly into the developer's own gateway accounts.
- **Refunds, payouts, subscriptions and split payments.** Candidates for v2.
- **Browser usage.** Server-side only, because secret keys must never reach a browser.
- **A hosted service.** It is a library.

## 4. Core concepts

| Concept | Meaning |
|---|---|
| **Money** | Integer amount in the currency's minor unit plus an ISO code: `{ amount: 500000, currency: "NGN" }` is ₦5,000, `{ amount: 2500, currency: "USD" }` is $25. No floats, ever. |
| **Gateway adapter** | A small class that translates Kassa calls to one provider's API. Each adapter has an `id`, a `displayName` and the currencies it supports. |
| **Checkout** | The hosted page URL the customer is redirected to in order to pay. |
| **Reference** | The ID to verify a payment with and match its webhooks: Kassa's own for Paystack, the Checkout Session ID for Stripe. |

## 5. Design

### 5.1 Public API

```ts
const kassa = new Kassa({
  gateways: [
    new PaystackGateway({ secretKey: process.env.PAYSTACK_SECRET_KEY! }),
    new StripeGateway({
      secretKey: process.env.STRIPE_SECRET_KEY!,
      webhookSecret: process.env.STRIPE_WEBHOOK_SECRET!,
    }),
  ],
  // Optional: defaults to an in-memory store. Use Redis or a database in production.
  idempotencyStore: new MemoryIdempotencyStore(),
});

kassa.listGateways({ currency: "NGN" });
// -> [{ id: "paystack", displayName: "Paystack", supportedCurrencies: [...] }]

const result = await kassa.createPayment({
  idempotencyKey: `order_${order.id}`,
  gateway: "paystack", // what the customer picked
  money: { amount: 500000, currency: "NGN" },
  customer: { email: "ada@example.com" },
  callbackUrl: "https://shop.example.com/paid",
});
// result.gateway   -> "paystack"
// result.reference -> store it with the order
// result.checkout  -> { type: "redirect", url }

const status = await kassa.verifyPayment(result.gateway, result.reference);

const event = await kassa.handleWebhook("paystack", rawBody, headers);
// -> { type: "payment.succeeded", gateway, reference, money, raw }
```

### 5.2 Checkout per gateway

- **Paystack:** `POST /transaction/initialize` returns an `authorization_url`.
- **Stripe:** `POST /v1/checkout/sessions` (mode `payment`, one line item built from the
  amount and `description`) returns the session `url`. `callbackUrl` becomes `success_url` and is
  required.

### 5.3 Idempotency

Every `createPayment` call needs an `idempotencyKey`, usually derived from the order ID. The
first successful result is stored under that key, and any repeat call (a double-clicked
button, a client retry) returns the stored result instead of creating a second checkout. The
request is fingerprinted, so reusing a key for a different payment is an error. Where a gateway
supports it, the key is also forwarded (Stripe's `Idempotency-Key` header) as a second layer of
protection.

The store is an interface (`get` and `set`), so production users can back it with Redis or
Postgres. The in-memory store is for tests and single-instance apps.

### 5.4 Webhooks

`handleWebhook(gatewayId, rawBody, headers)`:

1. Verifies the signature using the **raw** request body. A parsed and re-serialised body
   fails verification.
   - **Paystack:** HMAC-SHA512 of the body with the secret key, sent in `x-paystack-signature`.
   - **Stripe:** HMAC-SHA256 of `"{timestamp}.{body}"` with the endpoint secret, sent in
     `Stripe-Signature`. Timestamps older than 5 minutes are rejected to stop replays.
2. Normalises the event to `payment.succeeded`, `payment.failed` or `unknown`.
3. Throws `WebhookSignatureError` if verification fails. The caller should respond with 400.

## 6. Gateway support

| Gateway | v1 | Notes |
|---|---|---|
| Paystack | ✅ | Hosted checkout. NGN, GHS, ZAR, KES, USD. |
| Stripe | ✅ | Stripe Checkout (hosted). |
| Flutterwave | Phase 2 | Strong Africa coverage; sandbox is easy to get. |
| OPay | Later | Developer access takes longer to arrange. |
| Interswitch | Later | Same as OPay. |
| Nomba | Later | Same as OPay. |

Adapters are written **only from each provider's public documentation**.

## 7. Milestones

| Phase | Scope | Done when |
|---|---|---|
| **0. Core** *(done)* | Types, idempotency, Paystack and Stripe hosted checkout, gateway listing, webhooks, unit tests | `pnpm test` and `pnpm build` pass |
| **1. Sandbox-verified** | Run both adapters against real sandbox accounts; record responses as test fixtures | A real test payment completes on each gateway |
| **2. Third gateway** | Flutterwave adapter | Passes the same adapter test suite |
| **3. Automatic fallback** | Optional routing: try the next gateway when one is down, with circuit breakers | Kill one gateway in a demo and the payment still goes through |
| **4. Launch** | Docs site, npm publish `0.1.0`, blog post | Installable with `pnpm add` |

## 8. Testing strategy

- **Unit:** gateway listing, idempotency and money validation, against a fake in-memory gateway.
- **Adapter:** each adapter is tested against recorded JSON fixtures with `fetch` mocked:
  checkout creation, verification, and webhook parsing and signature checks.
- **Integration (manual or CI with secrets):** real sandbox calls, run before each release.
- **Signatures:** valid, tampered, wrong-secret and expired-timestamp cases for every gateway.

## 9. Risks

| Risk | Mitigation |
|---|---|
| Gateway APIs change | Fixture tests catch drift. Each adapter links the API docs it was written against. |
| Users move real money through bugs | Strict tests and a clear "pre-1.0" warning; `SECURITY.md` explains how to report issues. |
| Slow sandbox access for OPay, Interswitch and Nomba | Ship with Paystack and Stripe first; add the others when access comes through. |
| Currencies differ across gateways | Adapters declare `supportedCurrencies`; `listGateways({ currency })` only offers gateways that can charge it. |
