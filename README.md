# Kassa

**One open TypeScript API for payment gateways in every market.** Let customers choose how to
pay, send them to the gateway's hosted checkout, and confirm the payment safely, whether that's
Paystack in Lagos or Stripe in London.

> *Kassa* is the word for "checkout" in Dutch, Swedish, Finnish, Russian and more: one
> checkout for every gateway, in every market.

> ⚠️ **Pre-release (0.x).** The API may change. Test thoroughly with sandbox keys before
> handling real money.

**Docs:** the documentation site lives in [`site/`](site). The
[docs workflow](.github/workflows/docs.yml) builds it and deploys it to GitHub Pages. It is not
part of the SDK package or the SDK build.

## Why Kassa

Customers trust the way they already pay. In Nigeria that's a bank transfer or USSD through
Paystack; in Europe it might be a card or SEPA debit through Stripe; elsewhere it's a local
gateway you haven't integrated yet. Every gateway has its own API, statuses, webhook format and
signature scheme, so selling in more than one market means writing the same glue code over and
over. Kassa puts every gateway behind one interface:

- **Customers choose how to pay:** list the payment methods your gateways offer ("Card", "Bank
  transfer", "USSD") and open the checkout on the one the customer picks.
- **Hosted checkout everywhere:** every gateway returns a URL to redirect to. No card data on
  your servers, no gateway-specific frontend code.
- **Safe by default:** idempotency keys prevent double checkouts, webhooks are signature-checked
  in constant time with replay protection where supported, events carry IDs for deduplication,
  and `verifyPayment` can confirm the exact amount was paid.
- **Runs everywhere:** no runtime dependencies and no Node-only APIs, just `fetch` and Web
  Crypto.
- **Adapters you can trust:** every gateway passes the same conformance test suite, so adding
  your market's gateway is a well-defined job.

## Runs on your server, on any runtime

Kassa works on Node.js 20+, Bun, Deno, Cloudflare Workers and edge functions (Vercel, Netlify),
in any framework: Next.js, Express, Fastify, Hono, NestJS. It needs your gateways' **secret
keys**, so it runs on the server only; never ship those keys to a browser or app. Your frontend
shows the payment options and follows the checkout URL your server returns.

## Gateways

| Gateway | Markets | Status |
|---|---|---|
| [Paystack](https://paystack.com) | Nigeria, Ghana, South Africa, Kenya | ✅ Supported |
| [Stripe](https://stripe.com) | Global | ✅ Supported (Stripe Checkout) |
| [Bachs](https://bachs.io) | Nigeria, Ghana, Kenya and mobile money across Africa; cards in USD, GBP, EUR, CAD, AUD | ✅ Supported (Bachs Checkout) |
| Flutterwave | Africa | 🙋 Wanted |
| Razorpay | India | 🙋 Wanted |
| Mercado Pago | Latin America | 🙋 Wanted |
| Mollie | Europe | 🙋 Wanted |
| Xendit | Southeast Asia | 🙋 Wanted |
| PayPal | Global | 🙋 Wanted |

Know one of these, or a gateway in your market? [Adding one](CONTRIBUTING.md#adding-a-gateway)
is a single class plus the shared test suite.

## Quick start

```bash
pnpm add @kassajs/core
```

```ts
import { Kassa, PaystackGateway, StripeGateway } from "@kassajs/core";

export const kassa = new Kassa({
  gateways: [
    new PaystackGateway({ secretKey: process.env.PAYSTACK_SECRET_KEY! }),
    new StripeGateway({
      secretKey: process.env.STRIPE_SECRET_KEY!,
      webhookSecret: process.env.STRIPE_WEBHOOK_SECRET!,
      supportedCurrencies: ["USD", "EUR", "GBP"],
    }),
  ],
});
```

### Amounts

Amounts are integers in the currency's **minor unit**, never floats:

| You want to charge | `money` |
|---|---|
| $25.00 | `{ amount: 2500, currency: "USD" }` (cents) |
| €9.99 | `{ amount: 999, currency: "EUR" }` (cents) |
| £12.50 | `{ amount: 1250, currency: "GBP" }` (pence) |
| ₦5,000 | `{ amount: 500000, currency: "NGN" }` (kobo) |
| ¥1,500 | `{ amount: 1500, currency: "JPY" }` (yen has no minor unit) |

### 1. Show the ways to pay

```ts
// GET /api/payment-options?currency=EUR
kassa.listPaymentMethods({ currency: "EUR" });
// [{ method: "card", gateways: ["stripe"] }]

kassa.listPaymentMethods({ currency: "NGN" });
// [{ method: "card", gateways: ["paystack"] },
//  { method: "bank_transfer", gateways: ["paystack"] },
//  { method: "ussd", gateways: ["paystack"] }, …]
```

Prefer to show gateways instead? `kassa.listGateways({ currency })` returns each gateway's `id`,
`displayName`, currencies and payment methods. Change the name customers see with
`displayName`, and declare the methods you've enabled with `paymentMethods`, e.g.
`new StripeGateway({ …, paymentMethods: ["card", "sepa_debit", "ideal"] })`.

### 2. Create the payment where the customer chose

```ts
// POST /api/checkout  { gateway: "stripe", paymentMethod: "card" }
const payment = await kassa.createPayment({
  idempotencyKey: `order_${order.id}`,
  gateway: body.gateway,
  paymentMethod: body.paymentMethod, // optional: open the checkout on just this method
  money: { amount: 2500, currency: "USD" },
  customer: { email: "ada@example.com" },
  callbackUrl: "https://shop.example.com/paid",
  cancelUrl: "https://shop.example.com/cart", // optional: where the cancel button goes
  description: `Order #${order.id}`,
});

await saveOnOrder(order.id, { gateway: payment.gateway, reference: payment.reference });
return { url: payment.checkout.url }; // the frontend redirects the customer here
```

Only the chosen gateway is called. If it's down, `createPayment` throws a `GatewayError` with
`retryable: true`: let the customer try again or choose another option.

### 3. Confirm the payment

Use webhooks as the source of truth, and `verifyPayment` when the customer lands back on your
`callbackUrl`. Pass the order's amount as `expected` and Kassa throws `AmountMismatchError` if a
successful payment was for anything else:

```ts
const { status } = await kassa.verifyPayment(order.gateway, order.reference, {
  expected: order.money,
});
// "succeeded" | "pending" | "failed"
```

Paystack adds `?reference=…` to the callback URL. For Stripe, put `{CHECKOUT_SESSION_ID}` in the
URL (e.g. `https://shop.example.com/paid?session_id={CHECKOUT_SESSION_ID}`) and Stripe fills it in.

### Webhooks

Pass the **raw** request body; a parsed and re-serialised body fails signature checks. Gateways
resend webhooks until they get a 2xx, so skip event IDs you've already handled.

```ts
// Next.js route handler: app/api/webhooks/[gateway]/route.ts
import { WebhookSignatureError } from "@kassajs/core";

export async function POST(req: Request, { params }: { params: Promise<{ gateway: string }> }) {
  const { gateway } = await params;
  try {
    const event = await kassa.handleWebhook(gateway, await req.text(), Object.fromEntries(req.headers));
    if (event.id && (await alreadyHandled(event.id))) return new Response("ok");
    if (event.type === "payment.succeeded") await markOrderPaid(event.gateway, event.reference, event.money);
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

## Errors

| Error | Meaning | What to do |
|---|---|---|
| `ValidationError` | The call was invalid: bad amount, unknown gateway, reused idempotency key… | Fix the call. |
| `GatewayError` | The gateway failed or rejected the request. `retryable` says whether trying again can help. | Retry if `retryable`, or let the customer choose another option. |
| `AmountMismatchError` | A payment succeeded for a different amount or currency than `expected`. | Don't fulfil the order; investigate. |
| `WebhookSignatureError` | A webhook's signature was missing, invalid or expired. | Respond with HTTP 400. |

All extend `KassaError`.

## Where the money goes

Payments settle into **your own** gateway accounts, the ones whose secret keys you registered,
and pay out to your bank on each gateway's normal schedule. Kassa never holds funds and takes
no fees: it's a free, MIT-licensed library, not a service.

## Idempotency

The same `idempotencyKey` always returns the same checkout, so a double-clicked button can't
create two. Reusing a key with a different gateway, payment method, amount, currency, email,
`callbackUrl`, `cancelUrl`, `description` or `metadata` throws a `ValidationError`. Failed calls aren't
remembered, so the same key can be retried.

The default in-memory store only protects a single process. Use a shared `idempotencyStore`
(Redis, a database) when you run more than one server instance. Even then, two simultaneous
calls with the same key on different instances can both create a checkout; if that matters,
hold a per-key lock around `createPayment`.

## Contributing

Kassa grows one market at a time, and contributions are very welcome, especially adapters for
gateways in your country. See [`CONTRIBUTING.md`](CONTRIBUTING.md) to get started, and
[`docs/PROJECT.md`](docs/PROJECT.md) for the design and roadmap. For documentation
changes, read [Writing documentation](CONTRIBUTING.md#writing-documentation). Report security problems
privately as described in [`SECURITY.md`](SECURITY.md).

```bash
pnpm install
pnpm test        # unit tests and every adapter's conformance suite
pnpm typecheck
pnpm build       # ESM + CJS + type declarations in dist/
```

## License

MIT
