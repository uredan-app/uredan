# Nunc agent guide

This file is the default operating contract for every human and automated
contributor in this repository. A more specific `AGENTS.md` may tighten these
rules for a subtree, but it must not weaken the security, design-system, or
release requirements below.

## Product contract

Nunc is a single-user, English-first daily planner. The MVP consists of:

- a responsive planner with rolling day columns on desktop and one selected
  day on mobile;
- an unscheduled Braindump list;
- accessible task creation, editing, completion, reordering, moving, and
  rollover;
- Google-only sign-in through Neon Auth;
- an app-managed, cardless 72-hour trial;
- Stripe Managed Payments subscriptions at EUR 9.99 per week or EUR 407.49 per
  year, with the annual price displayed as EUR 7.99/week;
- a separate public website, authenticated app, and Storybook.

Calendar integrations, timers, recurrence, subtasks, projects, teams, AI,
voice capture, native applications, and dark product surfaces are not part of
the MVP unless a later accepted ADR adds them.

## Repository shape

Use pnpm workspaces and Turborepo. The intended dependency direction is:

```text
apps/app ---------> packages/{ui,brand,db,auth,billing}
apps/web ---------> packages/{ui,brand}
apps/storybook ---> packages/{ui,brand}
packages/ui ------> Base UI
```

Applications must not import source files from another application. Packages
must expose public entrypoints; consumers must not reach into package-internal
paths. Database, auth, and billing code stays server-only and must never be
imported by `apps/web`.

## Required design sequence

Brand and interaction guidance is an implementation gate, not cleanup work.
Before adding feature UI:

1. update or confirm the brand guide, UI guide, logo assets, and design tokens;
2. model any reusable primitive in `packages/ui`;
3. add its required Storybook coverage;
4. then compose the product feature.

The visual language is minimalist white/Stone gray with Figtree typography.
Gradients are reserved for the circular, time-adaptive Nunc identity and
deliberate small accents.

Use shadcn preset `bKZTObBI` with Base UI (`@base-ui/react`). Radix packages,
imports, generated primitives, and copy-pasted Radix implementations are not
allowed. Do not change the preset, typeface, token family, icon set, or radius
policy without an accepted ADR.

## Shared component and Storybook rule

A component used in a second production location in the monorepo becomes a
public `@nunc/ui` component in that same change. Every public export from
`@nunc/ui` has a colocated `*.stories.tsx` file.

Stories cover meaningful variants and states, including narrow viewport,
keyboard focus, disabled/loading/empty/error behavior, and reduced motion when
applicable. Interactive shared components include interaction tests. New
components must pass the Storybook accessibility checks.

## Server and data rules

- Derive the user ID from the server-validated Neon Auth session. Never accept
  an owner ID from client input.
- Validate all server actions, route handlers, jobs, and webhook-derived
  records at their boundary.
- Every product query includes an explicit owner predicate even when PostgreSQL
  row-level policies are also present.
- Store task dates as date-only `YYYY-MM-DD` values and evaluate local-day
  behavior with the user's persisted IANA timezone.
- Keep task rollover transactional and idempotent.
- Client optimism is a presentation detail. The server response is the
  authority, and failed optimistic changes must roll back.

Neon Auth is isolated by environment:

- production uses its own Neon project, production data, Nunc-owned Google
  OAuth credentials, and production-only Vercel environment variables;
- development and preview use a separate Neon project, synthetic data, and
  branch-per-preview;
- production databases or identities are never cloned into previews.

## Billing rules

Stripe Managed Payments is the merchant of record. The browser sends only the
plan key `weekly_eur` or `annual_eur`; the server maps that value to an
environment-specific Stripe price ID.

The trial begins idempotently on the first authenticated app request and ends
exactly 72 hours later. It does not require Checkout or a payment method.
Expired trial or subscription data remains readable, while every task mutation
is rejected on the server.

A signed Stripe webhook is the authority for subscription entitlements.
Checkout success redirects, query parameters, and client state must never
grant access. Webhook event IDs are unique and processing is idempotent.
Account deletion cancels renewable billing first and stops if that operation
cannot be confirmed.

Use mock auth and billing adapters for deterministic local and pull-request
tests. Preview environments never receive live Stripe keys. Only production
uses live mode.

## Database and migration safety

Drizzle schema changes require a checked-in migration and a review of generated
SQL. Migrations must be additive and backward-compatible with the currently
deployed application. Do not rename or drop a column, table, index, enum value,
or constraint in the same release that stops using it.

CI validates the complete migration chain against a disposable database.
Preview deployments use disposable Neon branches. A production migration runs
once, through an approval-protected workflow, before the compatible application
is promoted. Never run an unreviewed migration against shared or production
data, and never place seed/test data in a production migration.

## Commands

Run commands from the repository root:

```sh
pnpm install
pnpm dev
pnpm format:check
pnpm check:architecture
pnpm lint
pnpm typecheck
pnpm db:check
pnpm test
pnpm storybook:build
pnpm storybook:test
pnpm build
pnpm test:e2e
```

Use filtered Turbo tasks while iterating, but run the relevant root gates
before handing off. Do not rewrite unrelated files or regenerate the lockfile
without a dependency change.

## Definition of Done

A change is complete only when:

- behavior and acceptance criteria are covered by the appropriate unit,
  integration, Storybook interaction, accessibility, or end-to-end tests;
- loading, empty, error, read-only, keyboard, touch, and narrow-viewport states
  affected by the change have been considered;
- new shared UI exports have colocated stories;
- there are no Radix dependencies or imports;
- authentication, ownership, entitlements, webhook authority, and secrets
  remain server-enforced;
- schema changes include a safe migration and rollback/forward-fix notes;
- public behavior, architecture, environment variables, and ADRs are updated
  when the contract changes;
- `pnpm format:check`, `pnpm check:architecture`, `pnpm lint`,
  `pnpm typecheck`, relevant tests, and relevant builds pass;
- logs contain no task notes, OAuth tokens, payment details, secrets, or raw
  webhook bodies;
- the pull request explains validation evidence and any rollout risk.
