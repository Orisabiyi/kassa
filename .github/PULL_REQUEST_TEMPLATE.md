## What this changes

<!-- One or two sentences. Link the issue if there is one. -->

## Checklist

- [ ] `pnpm typecheck`, `pnpm test` and `pnpm build` pass
- [ ] New behaviour has tests
- [ ] No secret keys, webhook secrets or customer data in code, tests or fixtures

### For a new gateway adapter

- [ ] Written only from the gateway's public docs (link: )
- [ ] Runs `describeGatewayConformance` with fixtures based on real responses
- [ ] Tested against a real sandbox account (say which API version)
- [ ] Exported from `src/index.ts` and added to the README's gateway table
