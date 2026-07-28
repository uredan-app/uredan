# Nunc architecture

## System overview

Nunc is a pnpm/Turborepo monorepo deployed as two Vercel projects. The public
website is intentionally separated from the authenticated product and its
secrets.

```text
Browser
  |-- nunc website (apps/web) ------> @nunc/ui + @nunc/brand
  `-- nunc app (apps/app)
          |-- Neon Auth (Google only)
          |-- server actions/routes --> @nunc/db --> Neon Postgres
          `-- billing routes/jobs ----> @nunc/billing --> Stripe

Storybook (apps/storybook) ----------> @nunc/ui + @nunc/brand
```

## Workspace responsibilities

| Workspace          | Responsibility                                                        |
| ------------------ | --------------------------------------------------------------------- |
| `apps/app`         | Authenticated planner, server actions, route handlers, cron endpoints |
| `apps/web`         | Public landing, pricing, FAQ, and legal pages; no product secrets     |
| `apps/storybook`   | Component documentation, interactions, accessibility, viewports       |
| `packages/brand`   | Logo source/exports, phase rules, brand tokens and guidance           |
| `packages/ui`      | shadcn/Base UI primitives and shared product components               |
| `packages/db`      | Drizzle schema, migrations, owner-scoped repositories                 |
| `packages/auth`    | Neon Auth adapter, session validation, test adapter                   |
| `packages/billing` | Stripe adapter, webhook normalization, entitlements, test adapter     |
| Root configuration | Shared TypeScript, lint, formatting, Turbo, and environment contracts |

The dependency graph flows from applications into packages. Applications do
not import one another. `web` cannot depend on `db`, `auth`, or `billing`.
Server-only packages must guard against client bundling.

## Interface and rendering model

Use Next.js App Router and React Server Components for authenticated data
loading, with client islands for drag-and-drop and low-latency task edits.
Server actions and route handlers validate input with Zod, derive ownership
from the Neon Auth session, and return authoritative records.

Desktop initially renders today plus six upcoming days with a pinned,
toggleable Braindump rail. Mobile renders one selected day and bottom
navigation. Task drag-and-drop uses `@dnd-kit/react`, dedicated handles,
keyboard controls, touch activation, announcements, and equivalent move
menus. Optimistic client state rolls back on persistence failure.

Task dates are local calendar dates, not instants. User timezone is a persisted
IANA identifier. The first authenticated request after a local-day change
rolls incomplete historical tasks to today in one idempotent transaction.

## Authentication and ownership

Neon Managed Auth is wrapped by `@nunc/auth` so its beta API does not leak
across the application. Google is the only enabled provider.

Production and nonproduction use separate Neon projects:

```text
Vercel Production --> production Neon + production Google OAuth
Vercel Preview/Dev --> development Neon + disposable preview branches
```

Every repository method includes an owner predicate, and PostgreSQL owner
policies provide defense in depth. A client-supplied user or owner ID is never
trusted.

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

Neon Postgres stores profiles, tasks, subscriptions, and idempotent billing
events. Neon Auth owns its managed schema. Product migrations must not edit
managed Auth tables.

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

Only `apps/app` receives Neon, Stripe, and cron secrets. Vercel Production uses
production resources; Development and Preview use isolated nonproduction
resources. Live Stripe credentials are production-only.

## Observability

Log structured request, webhook event, and reconciliation identifiers without
customer task content or secrets. Alert on repeated webhook/reconciliation
failures. Health endpoints must not disclose dependency credentials or
customer information.

Architectural decisions are recorded in `docs/adr/`. Change an accepted
decision by adding a superseding ADR rather than rewriting history.
