# Contributing to Kassa

Thanks for helping. Kassa aims to be one open interface for every payment gateway, in every
market, and most of that coverage comes from contributors who know their local gateways.

## Ground rules

- **Public documentation only.** Write adapters from each gateway's public API docs. Don't use
  code or knowledge you only have through an employer or an NDA.
- **No runtime dependencies, no Node-only APIs** in `src/`. Use `fetch` and Web Crypto
  (`crypto.subtle`, `crypto.randomUUID`). `tests/runtime.test.ts` enforces this.
- **Never log or include secret keys** in errors, test output or fixtures. Use obvious fakes like
  `sk_test_secret`.
- **Security issues** go through [`SECURITY.md`](SECURITY.md), not public issues.

## Setup

You need Node 20+ and pnpm (the version is pinned in `package.json`; `corepack enable` sets it up).

```bash
pnpm install
pnpm test        # all tests, including every adapter's conformance suite
pnpm typecheck
pnpm build
```

The documentation site in `site/` has its own package and its own lockfile, so it never changes the
SDK build:

```bash
pnpm --dir site install   # first time only
pnpm --dir site dev       # preview the docs on http://localhost:5173/kassa/
pnpm --dir site build     # static site in site/dist
```

## Adding a gateway

An adapter is one class that implements the `Gateway` interface in
[`src/types.ts`](src/types.ts). [`src/gateways/paystack.ts`](src/gateways/paystack.ts) is the
simplest one to copy.

### 1. Write the adapter: `src/gateways/<id>.ts`

```ts
export class ExampleGateway implements Gateway {
  readonly id = "example";                 // lower-case, stable: users pass it to createPayment
  readonly displayName: string;            // what customers see; let users override it
  readonly supportedCurrencies: readonly string[];
  readonly paymentMethods: readonly PaymentMethod[];

  async initialize(request: InitializeRequest): Promise<InitializeResponse> { … }
  async verify(reference: string): Promise<VerifyResult> { … }
  async parseWebhook(rawBody: string, headers: Headers): Promise<WebhookEvent> { … }
}
```

What each method must do:

- **`initialize`** creates a checkout on the gateway's **hosted page** and returns
  `{ reference, checkout: { type: "redirect", url } }`.
  - Make the HTTP call with `requestJson` from `src/internal/http.ts`. It turns failures into
    `GatewayError` and marks network errors, timeouts, HTTP 5xx and 429 as retryable.
  - If the response is missing what you need, throw a retryable `GatewayError`, not a `TypeError`.
  - Forward `request.idempotencyKey` if the gateway supports idempotency keys, and keep the
    request body identical for the same key.
  - If `request.paymentMethod` is set, limit the checkout to that method.
- **`verify`** looks up a payment and maps the gateway's status to `"succeeded"`, `"pending"` or
  `"failed"`. Only map to `"succeeded"` when the money has actually been captured. Return the
  amount in minor units with an upper-case currency.
- **`parseWebhook`** checks the signature over the **raw** body with `verifyHmacHex` from
  `src/internal/crypto.ts` (or another constant-time check) before parsing anything, and rejects
  with `WebhookSignatureError` if it fails. Reject stale timestamps if the gateway signs them.
  Then map the event to `payment.succeeded`, `payment.failed` or `unknown`, with an `id` for
  deduplication.
- Accept an injectable `fetch` and `baseUrl`, and a `now` clock if you check timestamps, so the
  adapter can be tested without the network.
- Link the API docs you wrote it against in the class's doc comment.

### 2. Test it: `tests/<id>.test.ts`

Run the shared conformance suite, then add tests for anything specific to your gateway (request
body shape, status mapping, event types):

```ts
import { describeGatewayConformance } from "./conformance";

describeGatewayConformance("Example", {
  create: (fetch) => new ExampleGateway({ secretKey: "sk_test_secret", fetch }),
  secretKey: "sk_test_secret",
  request: { reference: "ks-test", idempotencyKey: "order_1", money: { amount: 1000, currency: "USD" },
             customer: { email: "ada@example.com" }, callbackUrl: "https://shop.test/paid" },
  initializeResponse: { /* a real create-checkout response from the docs or your sandbox */ },
  verifyResponses: [{ status: "succeeded", response: { /* … */ } } /* , pending, failed */],
  successWebhook: { reference: "…", body: JSON.stringify({ /* a real success event */ }) },
  signWebhook: (body, secret = "whsec_test") => ({ "x-example-signature": /* sign it */ "" }),
});
```

Base fixtures on real responses: from the gateway's docs, or better, recorded from its sandbox
with secrets and personal data removed.

### 3. Export and document it

- Export the class and its options type from [`src/index.ts`](src/index.ts).
- Add a row to the gateway table in [`README.md`](README.md).
- Add a page at `site/docs/05_gateways/<id>.mdx`, following the other gateway pages, and a row in
  `site/docs/05_gateways/index.mdx`. Include the options, the method mapping, the status mapping
  and the webhook events to enable.
- Add the webhook events to the table in `site/docs/05_gateways/index.mdx`.

### 4. Open a pull request

Say which API version you wrote against and whether you tested it against a real sandbox
account. CI runs the typecheck, every test and the build on Node 20, 22 and 24. The pull request
template has the full checklist, including the docs page.

## Writing documentation

The documentation site is a React app in [`site/`](site). It has its own package, so Node and
pnpm versions for the SDK do not affect it.

### Where the pages live

All pages are markdown or MDX in `site/docs/`, in the folder order they appear in the sidebar:

```text
site/docs/
  01_get-started.mdx
  02_concepts/
    money.mdx
  03_guides/
    webhooks.mdx
  04_api/
    kassa.mdx
  05_gateways/
    index.mdx
    paystack.mdx
```

- A numeric prefix on a folder or file sets its order. The prefix is removed from the URL, so
  `01_get-started.mdx` is `/docs/get-started`.
- Every page needs frontmatter with a `title`. The title is the sidebar label and the page heading.
  `description` is the line under the heading, the search text and the page meta description.
- A folder uses its `index.mdx` as the section overview. Without one, the folder name becomes the
  section label.
- The gateways folder is an accordion in the sidebar. Its `index.mdx` sets `accordion: true` and
  `open: true`, so it starts open.

```mdx
---
title: Verify a payment
description: Check the amount and status with the gateway before you fulfil an order.
---
```

### Writing the page

- Write about the code, not from memory. Read `src/` before you describe a method, a default or an
  error.
- Link other docs pages with absolute site paths, e.g. `[Webhooks](/docs/guides/webhooks)`. The site
  adds the Pages base path for you.
- Use the `<Callout>` component for one important warning or tip. It takes `type` (`note`, `tip` or
  `warning`), an optional `title`, and children.
- Use `ts` on code fences. Code is highlighted at build time and gets a copy button.
- Do not use tabs. The docs have one sidebar and one line of content.
- Leave out a top-level `#` heading. The frontmatter title renders it.

```mdx
<Callout type="warning" title="Always pass the raw body">
A parsed and re-serialized body breaks the signature check.
</Callout>
```

### What the build generates

`pnpm --dir site build` generates these from the pages, so you never write them by hand:

- a plain `.md` copy of each page, behind the "Copy as markdown" button
- `llms.txt`, an index for AI tools
- a search index
- one prerendered HTML file per route, plus `404.html`

The Contributing page in the docs is generated from this file. Edit `CONTRIBUTING.md`, not the docs
page.

### Check your change

Run `pnpm --dir site typecheck` and `pnpm --dir site build`. The docs workflow runs the same build
on every pull request that touches `site/`, and deploys on `main`.

## Other changes

For anything bigger than a bug fix or an adapter, open an issue first so we can agree on the
approach. Keep pull requests small and focused, with tests for the behaviour you change.

## Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org): `feat:`, `fix:`, `docs:`,
`test:`, `refactor:`, `build:`, `ci:` or `chore:`, followed by a short description in the
imperative, e.g. `feat: add Razorpay adapter`.

## Releasing (maintainers)

1. Move the changes under a new version heading in [`CHANGELOG.md`](CHANGELOG.md) and bump
   `version` in `package.json` in the same pull request.
2. After it is merged, tag `main` and push the tag:
   ```sh
   git tag v0.2.0 && git push origin v0.2.0
   ```
3. The [release workflow](.github/workflows/release.yml) checks that the tag matches
   `package.json`, runs every check, publishes to npm with provenance and creates the GitHub
   release from the changelog. npm trusts the workflow directly (trusted publishing), so no npm
   token is stored in the repository.
