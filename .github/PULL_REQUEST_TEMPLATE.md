## What changes

<!-- One or two sentences. Say what and why. -->

## Type

- [ ] SDK code (`src/`)
- [ ] Tests
- [ ] Documentation (`site/`, `README.md`, `CONTRIBUTING.md`)
- [ ] CI, release or repository files
- [ ] New gateway adapter

## Checklist

- [ ] `pnpm typecheck` passes
- [ ] `pnpm test` passes
- [ ] `pnpm build` passes
- [ ] I added or updated tests for behaviour I changed
- [ ] I updated the docs for any public API change
- [ ] The docs build locally with `pnpm --dir site build`
- [ ] No secret keys, real customer data or private API details are in the diff

## Docs

<!-- For doc changes: what page changed, and what a reader should now understand? -->

## New gateway (skip if not applicable)

- [ ] Adapter is in `src/gateways/<id>.ts` and implements `Gateway`
- [ ] It passes `describeGatewayConformance` in `tests/<id>.test.ts`
- [ ] It is exported from `src/index.ts`
- [ ] It has a page at `site/docs/05_gateways/<id>.mdx` and a row in the gateway table
- [ ] The README gateway table is updated
- [ ] Webhook events to enable are documented

API version written against:

Tested against a real sandbox account: yes / no

## Notes for reviewers

<!-- Anything risky, or a decision you want a second opinion on. -->
