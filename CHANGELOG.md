# Changelog

All notable changes to Kassa are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). Until 1.0, minor versions may include breaking
changes; they are called out below.

## [Unreleased]

### Added

- **Documentation site** in `site/`: a React app with a home page, guides, a full API reference,
  gateway pages, client-side search, copy-as-markdown on every page and an `llms.txt` index. The
  new [docs workflow](.github/workflows/docs.yml) builds it and deploys it to GitHub Pages. It is
  a separate package and does not change the SDK build.
- A pull request template with the SDK, docs and new-gateway checklists.

### Changed

- `CONTRIBUTING.md` now has a "Writing documentation" section and the docs commands.

## [0.2.0] - 2026-12-18

### Added

- **Bachs** gateway (`BachsGateway`): Bachs Checkout Sessions, with cards, NGN bank transfer and
  mobile money in GHS, KES, TZS, UGX, RWF, XAF, XOF, MWK and ZMW. Webhooks are checked against
  `X-Bachs-Signature-V2` (or the V1 headers) with a 300s replay window. Verified in the Bachs
  sandbox with real card payments and real webhook deliveries.

### Changed

- `GatewayError` messages now include the gateway's `detail` field when it sends one, so Bachs's
  own error text shows up instead of "request failed".

## [0.1.0] - 2026-12-14

First public release, published to npm as `@kassajs/core`.

### Added

- `Kassa`: one API in front of several payment gateways. You register the gateways your
  platform offers; the customer picks one; Kassa sends them to that gateway's hosted checkout.
- Gateways: **Paystack** (hosted checkout; NGN, GHS, ZAR, KES, USD) and **Stripe**
  (Stripe Checkout; USD, EUR, GBP, CAD, AUD by default).
- `listGateways()` and `listPaymentMethods()` to build a "choose how to pay" screen, filtered
  by currency. `createPayment({ paymentMethod })` opens the checkout on that method.
- `createPayment({ cancelUrl })`: where the customer lands if they cancel the checkout.
- `verifyPayment(gateway, reference, { expected })`: asks the gateway for the real status and
  throws `AmountMismatchError` if the amount or currency paid differs from the order.
- `handleWebhook()`: verifies the gateway's signature (HMAC-SHA512 for Paystack, HMAC-SHA256
  with a timestamp tolerance for Stripe) and normalises the event, including an `id` for
  skipping repeated deliveries.
- Idempotency: the same `idempotencyKey` returns the same checkout; reusing it for a different
  payment throws `ValidationError`. Pluggable store (`get` / `set`) for Redis or a database;
  in-memory by default.
- Errors: `GatewayError` with `retryable` (network, timeouts, 5xx, 429), `ValidationError`,
  `AmountMismatchError`, `WebhookSignatureError`. Secret keys never appear in error messages.
- Runs on Node 20+, Bun, Deno and edge runtimes: Web Crypto and `fetch` only, zero runtime
  dependencies, ESM and CommonJS builds with type declarations.
- A shared conformance test suite every gateway adapter must pass, and a contributor guide
  for adding a gateway.

[0.2.0]: https://github.com/Orisabiyi/kassa/releases/tag/v0.2.0
[0.1.0]: https://github.com/Orisabiyi/kassa/releases/tag/v0.1.0
