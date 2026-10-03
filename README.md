# uredan

Uredan is a calm, mobile-friendly day planner for deciding what belongs now and
keeping everything else close. The MVP combines a rolling seven-day planner,
an unscheduled Braindump, automatic rollover, Google sign-in, a cardless
72-hour trial, and Stripe Managed Payments subscriptions.

The repository is a pnpm/Turborepo monorepo:

| Workspace              | Purpose                                                   | Local URL               |
| ---------------------- | --------------------------------------------------------- | ----------------------- |
| `apps/app`             | Authenticated planner and server routes                   | `http://localhost:3000` |
| `apps/web`             | Landing, pricing, FAQ, and legal pages                    | `http://localhost:3001` |
| `apps/storybook`       | Shared component workshop                                 | `http://localhost:6006` |
| `packages/brand`       | Time-adaptive logo, assets, and tokens                    | —                       |
| `packages/ui`          | shadcn preset `bKZTObBI` components built on Base UI      | —                       |
| `packages/application` | Server-only capability registry and application boundary  | —                       |
| `packages/mcp`         | Disabled-by-default, provider-neutral MCP transport       | —                       |
| `packages/auth`        | UI-free Neon Auth boundary                                | —                       |
| `packages/db`          | Drizzle schema, migrations, and owner-scoped repositories | —                       |
| `packages/billing`     | Stripe plans, Checkout, webhooks, and entitlements        | —                       |
| `plugins/uredan`       | Shared Codex and Claude plugin distribution package       | —                       |

## Product decisions

- Google-only sign-in is provided by Neon Auth. Uredan’s custom sign-in surface
  uses Base UI; no Radix components are used.
- The free trial starts on the first authenticated product request, lasts
  exactly 72 hours, and never asks for a card.
- The weekly plan is €9.99 each week.
- The annual plan is shown as €7.99/week and charged as one €407.49 annual
  payment. The checkout disclosure always shows the annual total.
- Expired accounts remain readable. All task mutations are rejected on the
  server until an entitlement becomes active again.
- Stripe Managed Payments is the merchant of record. Only signed webhook state
  grants paid access.

Brand and interaction rules live in [`docs/design`](./docs/design), and
architectural decisions live in [`docs/adr`](./docs/adr).
The installable-app boundary, offline cache policy, and future mobile-store
packaging checklist live in [`docs/pwa.md`](./docs/pwa.md).
The provider-neutral task capability contract and MCP delivery status live in
[`docs/mcp.md`](./docs/mcp.md). A stateless JSON `POST /mcp` transport is
present but undiscoverable by default. It has no production principal verifier
or application composition until the separate OAuth rollout lands.
Marketplace packaging, validation, publication, and update procedures live in
[`docs/plugin-marketplaces.md`](./docs/plugin-marketplaces.md).

## Local development

Requirements: Node.js 22 and pnpm 10.34.5 through Corepack.

```sh
pnpm install
cp .env.example .env.local
pnpm dev
```

The checked-in example defaults to deterministic mock auth and billing. In
that mode the planner persists demo changes in the browser and Checkout does
not create a payment. This makes the complete UI reviewable without production
credentials.

`UREDAN_BILLING_MODE` accepts three explicit modes:

- `mock` keeps local and CI checkout deterministic and is rejected in
  production;
- `disabled` makes subscription controls unavailable and returns HTTP 503 from
  checkout, portal, and webhook endpoints without initializing Stripe;
- `live` enables Stripe Checkout, portal, webhook, cancellation, and
  reconciliation behavior.

`UREDAN_MCP_ENABLED` defaults to `false`. Do not enable it in Development,
Preview, or Production until the accepted OAuth verifier and production task
application are composed and interoperability, rate-limit, and rollout gates
have passed. Even when set early, the incomplete production composition
challenges `POST /mcp` instead of inventing a principal.

Read-only calendar integrations have two independent, off-by-default gates:
`UREDAN_CALENDAR_PLATFORM_ENABLED` exposes the provider-neutral foundation and
cleanup surface, while `UREDAN_GOOGLE_CALENDAR_ENABLED` permits new Google
connections and synchronization. Local development may use
`UREDAN_GOOGLE_CALENDAR_MODE=mock`; every deployed environment requires `live`,
its own OAuth client, and separate versioned credential-encryption and
provider-identity keyrings. Key names are deterministic SHA-256 IDs, and old
keys remain configured until the authenticated retirement inventory is clear.
Calendar consent never reuses or authenticates the Neon Auth session.

GitHub work sources follow the same two-stage, off-by-default rollout shape.
`UREDAN_WORK_SOURCES_ENABLED` exposes the provider-neutral cleanup and task-link
foundation; `UREDAN_GITHUB_ENABLED` permits GitHub App authorization, read-only
synchronization, Available work, and exact-URL Quick Add suggestions. The
integration reads only selected repository metadata, issues, pull requests,
discussions, assignment, and review-request state. It never changes GitHub. Hosted
environments require `UREDAN_GITHUB_MODE=live`, an environment-specific GitHub
App, exact same-origin callback and webhook URLs, and separate versioned
credential-encryption and provider-identity keyrings. See
[`docs/deployment.md`](./docs/deployment.md#read-only-github-work-source-rollout-gate)
for the rollout and rollback gate.

All provider work now follows the bounded manifest, conformance, identity,
permission, browser/MCP, and pull-request evidence contract in
[`docs/integrations.md`](./docs/integrations.md). Registering a provider in the
roadmap does not enable it or widen the shipped Calendar and GitHub boundaries.

With a dedicated server-only
`UREDAN_TASK_SUGGESTIONS_AI_GATEWAY_API_KEY`, the existing duration, label, and
task-grouping controls can request bounded suggestions from
`openai/gpt-6-luna` through Vercel AI Gateway. Suggestions never save or
assign values themselves. Use a separate Gateway project key in each
environment, do not reuse these keys for future chat AI, and keep Gateway
prompt logging disabled.

Useful focused commands:

```sh
pnpm dev:app
pnpm dev:web
pnpm storybook
```

## Connect development services

Use disposable development resources, never production credentials.

1. Create or select a nonproduction Neon project and enable Neon Auth.
2. Enable Google in Neon Auth and configure a development OAuth client. Add
   `http://localhost:3000/api/auth/callback/google` to the provider’s allowed
   callback URLs, plus the callback URL shown by Neon if it differs.
3. Set `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `NEON_AUTH_BASE_URL`, and a
   32-character-or-longer `NEON_AUTH_COOKIE_SECRET`.
4. Create Stripe test-mode recurring EUR prices:
   - weekly: €9.99 every week;
   - annual: €407.49 every year.
5. Set the Stripe secret, webhook secret, and price IDs from `.env.example`.
6. Change `UREDAN_AUTH_MODE` and `UREDAN_BILLING_MODE` to `live`.
7. Review the SQL in `packages/db/migrations`, then migrate only the intended
   disposable database:

```sh
pnpm --filter @uredan/db db:migrate
```

Forward Stripe test events to:

```text
POST http://localhost:3000/api/billing/webhook
```

## Verification

```sh
pnpm format:check
pnpm check:architecture
pnpm env:check
pnpm mcp:check
pnpm lint
pnpm typecheck
pnpm db:check
pnpm test
pnpm storybook:build
pnpm build
pnpm test:e2e
```

The architecture gates reject Radix imports or dependencies, verify every
public shared UI source has a colocated Storybook story, and enforce registered
browser/MCP capability mappings plus the server-only application boundary.

The opt-in disposable-PostgreSQL route suite is documented in
[`docs/testing.md`](./docs/testing.md). It stays skipped unless
`UREDAN_RUN_DB_INTEGRATION=1` is explicitly set.

## Deploy to Vercel

Create two Vercel projects from this repository:

| Vercel project | Root directory | Secrets                         |
| -------------- | -------------- | ------------------------------- |
| Uredan app     | `apps/app`     | Neon, Stripe, cron, public URLs |
| Uredan website | `apps/web`     | public URLs only                |

Connect the app project to a Neon database through the Vercel Marketplace.
Keep Production on a dedicated Neon project and use an isolated development
project with branch-per-preview. Configure Google OAuth separately for
production and nonproduction.

Set the app project’s `CRON_SECRET`; `apps/app/vercel.json` invokes the daily
subscription reconciliation route. Also set a high-entropy
`RATE_LIMIT_SECRET` of at least 32 characters. Uredan uses it only to HMAC owner
and request-source identifiers before storing rate-limit windows in Postgres;
use different values for production and nonproduction.

Task suggestions are available when the dedicated, environment-specific Gateway
key is configured; Production requires it and local development may leave it
empty. There is no suggestion rollout flag. Keep prompt logging disabled and
retain the OpenAI-only route, default API no-training policy, bounded budgets,
and environment isolation in ADR 0023. **Copy for assistant** and **Open in
Codex** are explicit local exports from the existing task surfaces; they prepare
content for user review and never submit it automatically.

After a successful `main` CI run, GitHub Actions automatically verifies the
immutable migration ledger, applies the expand-only chain under a PostgreSQL
advisory lock, stages both exact-SHA Vercel Production builds, smoke-tests
them, records durable rollback targets, and promotes them. A serialized
watchdog completes or restores an interrupted two-project promotion. Keep
Vercel's native `main` deployment disabled so it cannot bypass that
migration-first order.

If Stripe is being connected in a later rollout, set
`UREDAN_BILLING_MODE=disabled` and omit Stripe secrets. The subscription UI will
remain visibly unavailable, reconciliation will no-op, and no Stripe client is
created. This is a temporary deployment state and does not grant paid
entitlement.

When Stripe is ready, add the production-only keys and price IDs, configure its
production webhook for `/api/billing/webhook`, subscribe at minimum to Checkout
completion, subscription lifecycle, and invoice payment events, then change
`UREDAN_BILLING_MODE` to `live`.

GitHub Actions validates formatting, architecture, types, tests, Storybook,
migrations, application builds, and browser smoke tests. Vercel’s Git
integration creates previews for each app; the separate serialized release
workflow owns production migration, staging, verification, promotion, and
automatic restoration.

The complete environment map, preview migration path, production release
credentials, and merge-to-production checklist live in
[`docs/deployment.md`](./docs/deployment.md). Backup retention, point-in-time
recovery, the restore drill, and its recorded evidence live in
[`docs/recovery.md`](./docs/recovery.md).

See [`CONTRIBUTING.md`](./CONTRIBUTING.md), [`AGENTS.md`](./AGENTS.md), and
[`SECURITY.md`](./SECURITY.md) before making changes.
