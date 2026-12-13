# Kassa

**One TypeScript API for Nigerian and global payment gateways. List the gateways you support,
let customers pick one, and take the payment on that gateway's hosted checkout, with safe
retries and verified webhooks.**

> *Kassa* is the word for "checkout" in Dutch, Swedish, Finnish, Russian and more: one
> checkout for every gateway, in every market.

> ⚠️ **Pre-release (0.x).** The API may change. Test thoroughly with sandbox keys before
> handling real money.

## Why

Customers have their own preferences for how to pay: a Nigerian card through Paystack, an
international card through Stripe. Supporting more than one gateway means writing the same glue
code several times, because each has its own API, statuses, webhook format and signature scheme.
Kassa puts them behind one interface:

- **One flow for every gateway:** list them, create a payment on the one the customer picks, and
  redirect the customer to that gateway's hosted checkout page.
- **No double charges:** idempotency keys make every call safe to retry.
- **Verified webhooks:** every webhook is signature-checked in constant time, with replay
  protection where the gateway supports it.
- **No card data:** customers pay on the gateway's own page, which keeps you out of PCI scope.
- **No runtime dependencies,** strict types, and tests for every adapter.

## Server-side only

Kassa runs on your backend: Node.js 18+, or any runtime with `fetch` and `node:crypto`
(Next.js route handlers on the Node runtime, Express, Fastify, NestJS, Bun). It needs your
gateways' **secret keys**, which must never reach a browser or mobile app. Your frontend only
shows the list of gateways and follows the checkout URL your backend returns.

## Supported gateways

| Gateway | Status | Checkout |
|---|---|---|
| Paystack | ✅ | Hosted payment page |
| Stripe | ✅ | Stripe Checkout (hosted payment page) |
| Flutterwave | Planned | |
| OPay, Interswitch, Nomba | Planned | |

## Quick start

```bash
pnpm add kassa
```

```ts
import { Kassa, PaystackGateway, StripeGateway } from "kassa";

export const kassa = new Kassa({
  gateways: [
    new PaystackGateway({ secretKey: process.env.PAYSTACK_SECRET_KEY! }),
    new StripeGateway({
      secretKey: process.env.STRIPE_SECRET_KEY!,
      webhookSecret: process.env.STRIPE_WEBHOOK_SECRET!,
    }),
  ],
});
```

### 1. Show the payment options

```ts
// GET /api/payment-options?currency=NGN
kassa.listGateways({ currency: "NGN" });
// [{ id: "paystack", displayName: "Paystack", supportedCurrencies: ["NGN", "GHS", …] }]
```

`currency` filters out gateways that can't charge it. Change the name customers see with
`displayName`, e.g. `new PaystackGateway({ secretKey, displayName: "Card, bank or USSD" })`.

### 2. Create the payment on the gateway the customer picked

```ts
// POST /api/checkout  { gateway: "paystack" }
// Amounts are in minor units: 500000 kobo = ₦5,000; 2500 cents = $25.00.
const payment = await kassa.createPayment({
  idempotencyKey: `order_${order.id}`,
  gateway: body.gateway,
  money: { amount: 500_000, currency: "NGN" },
  customer: { email: "ada@example.com" },
  callbackUrl: "https://shop.example.com/paid",
  description: `Order #${order.id}`,
});

await saveOnOrder(order.id, { gateway: payment.gateway, reference: payment.reference });
return { url: payment.checkout.url }; // the frontend redirects the customer here
```

Only the chosen gateway is called. If it's down, `createPayment` throws a `GatewayError` with
`retryable: true`: let the customer try again or pick another option.

### 3. Confirm the payment

Use webhooks as the source of truth, and `verifyPayment` when the customer lands back on your
`callbackUrl`:

```ts
const { status } = await kassa.verifyPayment(order.gateway, order.reference);
// "succeeded" | "pending" | "failed"
```

Paystack adds `?reference=…` to the callback URL. For Stripe, put `{CHECKOUT_SESSION_ID}` in the
URL (e.g. `https://shop.example.com/paid?session_id={CHECKOUT_SESSION_ID}`) and Stripe fills it in.

### Webhooks

Pass the **raw** request body. A parsed and re-serialised body will fail signature checks.

```ts
// Next.js route handler: app/api/webhooks/[gateway]/route.ts
import { WebhookSignatureError } from "kassa";

export async function POST(req: Request, { params }: { params: Promise<{ gateway: string }> }) {
  const { gateway } = await params;
  try {
    const event = await kassa.handleWebhook(gateway, await req.text(), Object.fromEntries(req.headers));
    if (event.type === "payment.succeeded") await markOrderPaid(event.gateway, event.reference);
    return new Response("ok");
  } catch (error) {
    if (error instanceof WebhookSignatureError) return new Response("bad signature", { status: 400 });
    throw error;
  }
}
```

In the Stripe dashboard, send these events to your endpoint: `checkout.session.completed`,
`checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed` and
`checkout.session.expired`.

## Where the money goes

Payments settle into **your own** Paystack or Stripe account, the one whose secret keys you
registered, and pay out to your bank on that gateway's normal schedule. Kassa never holds
funds.

## Idempotency

The same `idempotencyKey` always returns the same checkout, so a double-clicked button can't
create two. Reusing a key with a different gateway, amount, currency, email, `callbackUrl`,
`description` or `metadata` throws a `ValidationError`. Failed calls aren't remembered, so the
same key can be retried.

The default in-memory store only protects a single process. Use a shared `idempotencyStore`
(Redis, a database) when you run more than one server instance. Even then, two simultaneous
calls with the same key on different instances can both create a checkout; if that matters,
hold a per-key lock around `createPayment`.

## Development

```bash
pnpm install
pnpm test        # unit and adapter tests
pnpm typecheck
pnpm build       # ESM + CJS + type declarations in dist/
```

See [`docs/PROJECT.md`](docs/PROJECT.md) for the full scope, design decisions and roadmap.

## License

MIT
