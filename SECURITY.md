# Security policy

## Reporting a vulnerability

Do not open a public issue for a suspected vulnerability. Use GitHub's private
security-advisory reporting for this repository and include reproduction steps,
affected routes or commits, expected impact, and any suggested mitigation.

Do not include real OAuth tokens, payment information, database credentials,
customer task content, or webhook payloads in a report.

## Supported version

Until the first stable release, only the current production commit on `main`
receives security fixes.

## Security invariants

### Authentication and authorization

- Google sign-in is handled by Neon Auth; OAuth client secrets remain in Neon.
- Sessions are validated on the server before protected data is loaded.
- User ownership is derived from the session, never request input.
- Every product query has an explicit owner predicate.
- Production Auth and data live in a production-only Neon project. Previews
  use a separate development project with synthetic data.

### Billing

- Stripe secret keys and webhook secrets are server-only.
- Only server-defined plan keys can select a price.
- Verify the signature against the unmodified webhook body before parsing or
  processing it.
- Store each event ID once and make processing safe to replay.
- Checkout redirects never grant an entitlement.
- Trial and subscription write access is enforced at every server mutation.
- Account deletion confirms renewable-subscription cancellation before
  deleting product or identity data.

### Application and data

- Validate untrusted input at server boundaries and use parameterized database
  access.
- Task notes are plain text in the MVP; never render them as untrusted HTML.
- Apply CSRF and same-origin protections to state-changing browser requests.
- Rate-limit sign-in, task mutation, checkout, webhook, account deletion, and
  cron endpoints appropriately.
- Keep security headers, including a restrictive Content Security Policy,
  enabled in production.
- Never edit Neon Auth's managed schema from a product migration.

### Secrets and logs

- Commit only placeholders in `.env.example`; `.env*` files with values remain
  ignored.
- Production secrets exist only in the Production scope of the relevant
  `apps/app` Vercel project.
- Rotate a credential immediately if it reaches source control, build output,
  logs, screenshots, support content, or a preview environment.
- Do not log task titles or notes, access/refresh tokens, session cookies,
  database URLs, Stripe keys, card details, customer addresses, or raw webhook
  bodies.

## Dependency and change safety

CI uses a frozen lockfile, rejects Radix packages/imports, and runs lint,
typecheck, tests, migration validation, Storybook accessibility checks,
production builds, and browser smoke tests.

Schema changes are additive and backward-compatible. Production migrations and
deployments originate from a CI-validated `main` pull-request chain anchored to
the previous successful controller ledger, with an immutable bootstrap SHA.
The automatic release uses an unpooled connection, advisory lock, immutable
hash ledger, strict project/deployment identifiers, staged verification, and
durable fail-closed restoration. Recovery runs before the emergency stop so
disabling new production mutations cannot strand mixed aliases. The current
private-repository plan does not isolate Actions secrets from a repository
writer who can replace the workflow; use GitHub Pro branch/Environment
protection or an external release controller for a multi-writer threat model.
High-risk auth, billing, ownership, deletion, or migration changes need
explicit failure-path and rollback/forward-fix evidence in the pull request.
