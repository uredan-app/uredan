# Uredan architecture

## System overview

Uredan is a pnpm/Turborepo monorepo deployed as two Vercel projects. The public
website is intentionally separated from the authenticated product and its
secrets.

```text
Browser
  |-- uredan website (apps/web) ------> @uredan/ui + @uredan/brand
  `-- uredan app (apps/app)
          |-- Neon Auth (Google only)
          |-- browser routes --------\
          |                            > @uredan/application --ports--> @uredan/db adapters
          |-- /mcp + WorkOS OAuth ----/                                      |
          `-- billing routes/jobs ----> @uredan/billing --> Stripe

Storybook (apps/storybook) ----------> @uredan/ui + @uredan/brand
```

## Workspace responsibilities

| Workspace              | Responsibility                                                        |
| ---------------------- | --------------------------------------------------------------------- |
| `apps/app`             | Authenticated planner, server actions, route handlers, cron endpoints |
| `apps/web`             | Public landing, pricing, FAQ, and legal pages; no product secrets     |
| `apps/storybook`       | Component documentation, interactions, accessibility, viewports       |
| `packages/brand`       | Logo source/exports, phase rules, brand tokens and guidance           |
| `packages/ui`          | shadcn/Base UI primitives and shared product components               |
| `packages/db`          | Drizzle schema, migrations, owner-scoped repositories                 |
| `packages/auth`        | Neon Auth adapter, session validation, test adapter                   |
| `packages/billing`     | Stripe adapter, webhook normalization, entitlements, test adapter     |
| `packages/application` | Server-only principals, capability registry, schemas, and use cases   |
| `packages/mcp`         | Server-only MCP tool, OAuth-token, protocol, and audit adapters       |
| Root configuration     | Shared TypeScript, lint, formatting, Turbo, and environment contracts |

The dependency graph flows from applications into packages. Applications do
not import one another. `web` cannot depend on `application`, `mcp`, `db`,
`auth`, or `billing`. Server-only packages must guard against client bundling.
`application` owns domain orchestration behind injected ports and does not
depend on `db`, billing providers, React, Next.js, or MCP libraries. `mcp`
depends on `application` and protocol/auth libraries but not on React, Next.js,
UI, or repositories.

## Interface and rendering model

Use Next.js App Router and React Server Components for authenticated data
loading, with client islands for drag-and-drop and low-latency task edits.
Server actions and route handlers validate input with Zod, derive ownership
from the Neon Auth session, and return authoritative records.

Authenticated user-data capabilities are declared in typed application
registries. The original MCP v1 registry remains stable for existing clients;
materially changed task contracts use versioned IDs and tools in the expanded
task manifest.
Browser adapters derive a trusted application principal from a validated Neon
session. MCP derives the same principal shape only after WorkOS token,
resource, scope, client, and local-grant verification. Neither transport
accepts an owner ID. `pnpm mcp:check` enforces parity, schema versions,
transport-to-repository boundaries, and server-only package direction.

Desktop initially renders today plus six upcoming days with a pinned,
toggleable Braindump rail. Mobile renders one selected day and bottom
navigation. Task drag-and-drop uses `@dnd-kit/react`, dedicated handles,
keyboard controls, touch activation, announcements, and equivalent move
menus. Optimistic client state rolls back on persistence failure.

Task dates are local calendar dates, not instants. User timezone is a persisted
IANA identifier. The first authenticated request after a local-day change
rolls incomplete historical tasks to today in one idempotent transaction.

## Authentication and ownership

Neon Managed Auth is wrapped by `@uredan/auth` so its beta API does not leak
across the application. Google is the only enabled provider.

Production and nonproduction use separate Neon projects:

```text
Vercel Production --> production Neon + production Google OAuth
Vercel Preview/Dev --> development Neon + disposable preview branches
```

Every repository method includes an owner predicate, and PostgreSQL owner
policies provide defense in depth. A client-supplied user or owner ID is never
trusted.

## MCP and external application access

The provider-neutral MCP server is a stateless Streamable HTTP endpoint at
`POST /mcp`. It exposes generated tool registrations from the stable v1
registry and expanded versioned task manifest, and calls only
`@uredan/application`. It has no SSE transport,
resources, prompts, or experimental protocol tasks in v1. Weekly Backlog,
offline revision/tombstone visibility, saved timezone, and appearance
preferences are part of the canonical capability contract.

WorkOS Standalone Connect authorizes external clients; Neon Auth remains the
login authority. Tokens are bound to the exact environment-specific `/mcp`
resource and are accepted only after signature, issuer, audience, expiry,
client, scope, provider-active, owner-claim, and local-grant checks. Production
and nonproduction WorkOS resources and secrets are isolated. The server and
Settings onboarding share `UREDAN_MCP_ENABLED` and fail closed on partial
configuration.

MCP writes use the same owner lock, transactions, revision/change records, and
tombstones as browser and offline-sync writes. Browser replicas therefore
observe external changes through the existing sync stream; the browser sync
protocol is not itself exposed as an MCP tool.

The historical `GET /api/tasks` URL remains a bounded compatibility reader.
Its former POST, item-mutation, and reorder methods return `410 Gone`; all new
writes use the idempotent, expected-version `/api/task-system/*` adapters so a
legacy route cannot bypass recurrence, reminder, entitlement, or conflict
policy.

## Trial, billing, and entitlements

The app creates the 72-hour trial atomically on the first authenticated product
request. An entitlement service is the single server-side decision point for
write access.

```text
trialing or active --------------------------> write allowed
cancel_at_period_end before current end ----> write allowed
past_due within 72-hour grace --------------> write allowed
expired/canceled/unpaid/paused -------------> read only
```

Stripe Managed Payments exposes two server-mapped plan keys:

- `weekly_eur`: EUR 9.99 every week;
- `annual_eur`: EUR 407.49 every year, presented as EUR 7.99/week.

The browser never supplies a Stripe price ID. A Checkout success page is
informational. Signed webhook events, stored uniquely by event ID, are the
authority for subscription state. A protected daily reconciliation job repairs
missed events.

## Data and migrations

Neon Postgres stores profiles, tasks, subscriptions, idempotent billing events,
privacy-minimal MCP grants and audit events, and versioned sync state. Neon Auth
owns its managed schema. Product migrations must not edit managed Auth tables.

Drizzle migrations are additive and compatible with both the currently
deployed and next application version. CI rebuilds a disposable PostgreSQL
database from the entire migration chain. Preview deployments use disposable
development-project branches. After successful `main` CI, one serialized
release verifies immutable migration hashes, takes a PostgreSQL advisory lock,
and applies the expand-only production chain before any compatible deployment
is promoted.

## Delivery

GitHub Actions runs source validation with mock auth/billing and disposable
PostgreSQL. Vercel Git integration creates separate previews for `apps/app` and
`apps/web`. `main` is the production branch. The release workflow verifies an
unbroken chain of merged pull requests from its exact SHA to the prior
successful GitHub Deployment, with one immutable bootstrap SHA, so accidental
direct-push gaps cannot mutate production. The serialized workflow owns
production migration, staging, health verification, promotion, and automatic
restoration of both projects. A versioned pending record exists before aliases
change, and the serialized watchdog completes or restores it after runner
loss.
The current private-repository plan cannot protect the workflow from a writer
who can change repository Actions; that stronger boundary requires GitHub Pro
or an external protected release controller.

Only `apps/app` receives Neon, Stripe, WorkOS, and cron secrets. Vercel
Production uses production resources; Development and Preview use isolated
nonproduction resources. Live Stripe and production WorkOS credentials are
production-only.

## Observability

`apps/app/src/lib/telemetry.ts` builds every operational record and accepts
only bounded machine-readable values: an allowlisted field name and a boolean,
safe integer, `null`, or short token. Customer content, raw identities, network
addresses, credentials, connection strings, payment data, and provider payloads
are dropped rather than logged, and each drop is counted. Adding a field means
editing the allowlist and its redaction tests.

`withRouteTelemetry` emits one `route_request` record per request with a
propagated or generated request ID, the route template, status, outcome,
duration, a stable error code, and the deployment's environment, release, and
region. Owners are correlated as a keyed hash, never as an identity. Every
instrumented response echoes `x-request-id`.

Health is three surfaces: dependency-free liveness at `/api/health/live`,
bounded database and Auth readiness at `/api/health/ready`, and the existing
migration-ledger gate at `/api/health` that the production release smoke test
depends on. None discloses dependency credentials, hostnames, or customer
information. Readiness is a continuous monitor, not a release gate, so a
provider outage cannot roll back a healthy deployment.

The alert policy is checked in beside the emitter and covers sustained 5xx,
dependency unavailability, sustained 429, authentication failures, webhook
failures, and missed scheduled runs, each with a role owner and a runbook.
Objectives, runbooks, and post-deployment smoke checks live in
[docs/observability.md](./docs/observability.md); see ADR 0044.

MCP telemetry is content-free: request ID, owner, hashed OAuth client identity,
tool/category, bounded outcome/reason, timestamp, and duration only. It never
records task content or IDs, tool arguments/results, tokens, OAuth codes,
authorization headers, provider payloads, network addresses, or raw errors.

Architectural decisions are recorded in `docs/adr/`. Change an accepted
decision by adding a superseding ADR rather than rewriting history.
