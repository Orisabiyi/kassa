# Security policy

Kassa sits in the payment path, so security reports are taken seriously.

## Reporting a vulnerability

**Please do not open a public issue for security problems.** Report them privately through
GitHub's "Report a vulnerability" button on this repository's Security tab. Include the steps to
reproduce, the affected version, and the impact you expect.

You'll get an acknowledgement within 72 hours and a plan for a fix as soon as the issue is
confirmed.

## Scope

In scope: webhook signature verification, idempotency logic that could cause a double
charge or a lost payment, and leaking secret keys (for example in error messages or logs).

Kassa never handles card data; customers pay on each gateway's own hosted page or SDK.
