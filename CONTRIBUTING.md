# Contributing to Uredan

## Prerequisites

- Node.js 26
- pnpm 11 (install Corepack separately if needed)
- Docker or another local PostgreSQL 17 instance for database checks

Copy `.env.example` to `.env.local` only for local development. Never commit
real credentials. Local work and automated tests should use the mock auth and
billing adapters unless the change specifically requires a stable test
environment.

## Development workflow

1. Branch from an up-to-date `main` with `feat/`, `fix/`, or `chore/`.
2. Install with `pnpm install --frozen-lockfile` when the lockfile is already
   current. Run plain `pnpm install` only when intentionally changing
   dependencies.
3. Use `pnpm dev` for the workspace or a filtered Turbo task for one app.
4. Keep changes within the architecture and dependency direction in
   `ARCHITECTURE.md`.
5. For authenticated user-data or workflow changes, update the capability
   registry and ship browser and MCP semantics together, or record one allowed
   reasoned exemption.
6. Add tests and documentation with the implementation.
7. Run the relevant root validation commands before opening a pull request.

Pull-request titles use Conventional Commit style, for example:
`feat(planner): move tasks between days`.

## Design-first changes

Feature UI starts only after the corresponding brand and interface guidance
exists. Use shadcn preset `bKZTObBI` with Base UI and the shared Uredan tokens.
Do not add Radix.

Move a component to `@uredan/ui` when it gains a second production consumer.
Every `@uredan/ui` export has a colocated story, including meaningful variants,
responsive behavior, interaction coverage, and accessibility validation.

## Database changes

Change the Drizzle schema and generate a migration as one reviewed unit:

- inspect generated SQL before committing;
- use additive, backward-compatible changes;
- stay within the automatic expand-only SQL policy;
- commit the generated Drizzle snapshot with every appended migration;
- include forward-fix or rollback notes in the pull request;
- validate the full migration sequence with `pnpm db:check`;
- do not mutate shared Neon branches manually;
- never mix production seed data with a schema migration.

The normal automatic path permits new tables/types, constraints and indexes on
a table created in that migration, and nullable metadata-only columns on
existing tables. Destructive cleanup, backfills, existing-table indexes, and
nontransactional changes require a separately accepted online-migration ADR;
do not weaken or bypass the checker.

## MCP-first capability changes

`@uredan/application` is the canonical server-only use-case boundary. Browser
routes and MCP tools derive trusted principals from their own validated
authentication adapters and call it directly; they do not call one another or
import repositories.

The original MCP v1 registry remains stable for existing clients. Every new or
materially changed task capability is recorded in the expanded capability
manifest with a versioned ID, application use case, browser adapter, MCP tool
plus scope and schema identity, or an exemption. Breaking v1 behavior requires
a new versioned capability and tool.
Exemptions are limited to presentation, sign-in/authentication, billing,
account administration, and internal operations and must explain why no
external semantic equivalent exists.

Run `pnpm mcp:check` whenever a route, use case, schema, tool, or exemption
changes. Pull requests list affected capability IDs and prove equivalent
authoritative results and stable errors across mapped adapters. Newer planner
features such as Weekly Backlog, offline revisions/tombstones, timezone
semantics, and saved appearance preferences are part of this parity contract.

## Validation

The complete CI contract is:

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
pnpm storybook:test
pnpm build
pnpm test:e2e
```

During iteration, use Turbo filters to run only changed packages and their
dependents. Before handoff, run every gate relevant to the touched behavior.

For UI changes, include desktop and 375px mobile evidence. Test pointer, touch,
keyboard, and action-menu alternatives when task movement is affected.

For auth or billing changes, test failure and replay paths as well as success.
A checkout redirect is not subscription evidence; assert the result of a
signed webhook. Test the 72-hour trial boundary with a controlled clock.

For MCP changes, test feature-off and partial configuration, OAuth discovery
and resource binding, owner/client/scope/revocation isolation, content-free
audit and rate-limit behavior, and shared browser/MCP semantics. Production
enablement also requires nonproduction smoke evidence from Inspector, Codex,
Claude, and one generic Streamable HTTP OAuth client; do not add client-specific
server behavior.

## Pull requests

Complete the pull-request template. Keep a pull request focused enough to
review safely. Vercel Git integration creates independent `app` and `web`
previews. After a current `main` push passes CI, the serialized production
workflow migrates, stages, verifies, and promotes that exact SHA automatically.

Merging toward production requires:

- an unbroken pull-request merge chain from the prior successful production
  ledger (or its immutable first-release bootstrap);
- all required checks passing;
- reviewed expand-only schema migration, if present;
- review of the relevant Vercel previews;
- a documented rollback or forward-fix path for risky changes.
