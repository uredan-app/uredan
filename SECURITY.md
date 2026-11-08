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
- MCP bearer tokens are verified for signature, exact issuer and `/mcp`
  audience, expiry, OAuth client, active provider state, explicit scopes,
  namespaced owner claim, and a matching active local grant before an
  application principal exists.
- WorkOS Standalone Connect never replaces Neon Auth. Its guarded completion
  derives the owner from the server session and redirects only to the configured
  AuthKit origin.
- Production and nonproduction WorkOS resources, clients, grants, and secrets
  are isolated. Partial MCP configuration fails closed.

### Account lifecycle

- Free alpha access has no payment or cancellation dependency under ADR 0053.
  Dormant billing schema and versioned export fields cannot enable charging.
- Account deletion validates same-origin, owner/session-bound intent, revokes
  connected authority, and prepares durable attachment cleanup before asking
  Neon Auth to remove the identity. Generic Auth proxy deletion paths are
  blocked. ADR 0054 accepts one dedicated project-scoped Neon Editor key per
  environment for this exact adapter. The owner explicitly approved its
  broader standing branch, database-role and restore authority on 2026-11-08.
  The application allowlist is not a provider permission restriction. Actual
  restores/drills remain human-only, with ephemeral database roles and no
  recovery data-plane routing. Only verified deletion completion is success;
  no browser can select a target or invoke broader management operations.
- Auth rejection preserves identity and canonical planner records; connections
  already removed are not restored. A lost response is unconfirmed, not proof
  of rollback. See [account deletion proof](docs/account-deletion.md).

### Application and data

- Validate untrusted input at server boundaries and use parameterized database
  access.
- Render task Markdown through the constrained product renderer; never render
  task content as untrusted HTML.
- Apply CSRF and same-origin protections to state-changing browser requests.
- Rate-limit sign-in, task mutation, provider webhook, account deletion, and
  cron endpoints appropriately. MCP additionally limits unauthenticated source
  traffic and independent owner-plus-client read, write, and delete budgets
  through privacy-preserving Postgres keys.
- Keep security headers, including a restrictive Content Security Policy,
  enabled in production.
- Send only generic reminder copy and opaque identifiers through Web Push.
  Restrict subscription endpoints to reviewed browser push-service hosts and
  reject redirects.
- Never edit Neon Auth's managed schema from a product migration.
- Rehearse production recovery under the contract in
  [docs/recovery.md](docs/recovery.md). A restore holds production data, so a
  drill creates a recovery branch from history that no hosted database/Auth
  configuration or app data-plane route may reach, never restores the production
  branch in place, uses an ephemeral database role revoked at teardown, and ends
  in rotation. ADR 0054's dedicated production Editor key can reach recovery
  branches through the provider control plane; it does not authorize use of
  those broader powers. Commit only a drill date, restore point,
  evidence version, digest, verdict, and teardown state; never a connection
  string, endpoint id, row count, owner id, or task content.
- An MCP request may omit `Origin` for a native client. A present origin must
  exactly match the configured app origin. Only an Authorization-header bearer
  credential is accepted; query and cookie tokens are rejected.
- Foreign and missing task IDs are indistinguishable. MCP inputs never accept
  owner IDs, timezone overrides, raw ordering keys, numeric positions, or
  revisions.

### Secrets and logs

- Commit only placeholders in `.env.example`; `.env*` files with values remain
  ignored.
- Production secrets exist only in the Production scope of the relevant
  `apps/app` Vercel project.
- Rotate a credential immediately if it reaches source control, build output,
  logs, screenshots, support content, or a preview environment.
- The Vercel team owner is the accountable rotation owner for every hosted
  secret. Per-secret systems of record and rotation triggers are recorded in
  [Secret rotation ownership](docs/deployment.md#secret-rotation-ownership).
- `pnpm env:check` and `pnpm env:audit:hosted` validate the hosted environment
  contract without printing, logging, or writing a configured value. The
  hosted audit proves Production and nonproduction cookie, rate-limit, and cron
  secrets are distinct by comparing digests, and fails closed when a value it
  must compare cannot be read.
- Treat `WEB_PUSH_VAPID_PRIVATE_KEY` as a production-only secret. Treat push
  subscription endpoints, `p256dh` keys, and authentication secrets as
  sensitive account data; never log them or include them in support output.
  The VAPID public key is intentionally public.
- Do not log task titles or notes, access/refresh tokens, session cookies,
  database URLs, Stripe keys, card details, customer addresses, push
  subscription data, or raw webhook bodies.
- MCP audit and operational events never contain task IDs or content, tool
  arguments/results, OAuth codes, authorization headers, client secrets,
  provider payloads, network addresses, or raw exceptions.

## Dependency and change safety

CI uses a frozen lockfile, rejects Radix packages/imports, checks capability
parity and server-only transport boundaries, verifies that the environment
contract still matches `.env.example` and the documented environment map, and
runs lint, typecheck, tests, migration validation, Storybook accessibility
checks, production builds, and browser smoke tests. The protected production
release audits the hosted Vercel environment contract before any migration or
promotion.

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
