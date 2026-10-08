# Uredan agent guide

This file is the default operating contract for every human and automated
contributor in this repository. A more specific `AGENTS.md` may tighten these
rules for a subtree, but it must not weaken the security, design-system, or
release requirements below.

## Worktree startup

When an automated agent is operating in a Git worktree, it must update from
the latest remote `main` before starting task-specific inspection or work.
First inspect `git status`; if the worktree is safe to update, fetch
`origin/main` and create or rebase the task branch on `origin/main`
(`git pull --rebase origin main` is acceptable when already on a branch).
Only then may the agent inspect task files, edit, generate, test, or
implement.

If unrelated changes, conflicts, missing credentials, or network access make
that update unsafe or impossible, stop and report the blocker. Never stash,
discard, overwrite, or merge around user changes merely to satisfy this
startup requirement.

## Product contract

Uredan is a single-user, English-first daily planner. The MVP consists of:

- a responsive planner with rolling day columns on desktop and one selected
  day on mobile;
- an owner-scoped daily-capacity preference and the optional, resumable guided
  planning ritual accepted by ADR 0041, without an automatic Planner-entry step;
- an unscheduled Braindump list;
- accessible task creation, editing, completion, reordering, moving, and
  rollover;
- Google-only sign-in through Neon Auth;
- free, cardless alpha access with no day limit until subscriptions launch,
  followed by the app-managed 72-hour trial accepted in ADR 0004;
- Stripe Managed Payments subscriptions at EUR 9.99 per week or EUR 407.49 per
  year, with the annual price displayed as EUR 7.99/week;
- device-following, light, and dark appearance modes plus the curated neutral,
  single-hue, multi-hue, and time-of-day themes accepted in ADR 0011;
- a separate public website, authenticated app, and Storybook.

Calendar integrations beyond the bounded read-only event overlay accepted by
ADR 0027, timers, recurrence, subtasks, projects, teams, AI, voice capture, and
native applications are not part of the MVP unless a later accepted ADR adds
them.

[ADR 0012](./docs/adr/0012-mcp-first-application-access.md) accepts one narrow
AI expansion: provider-neutral, authenticated MCP access to canonical Uredan
capabilities. MCP is a primary application adapter, not an automation wrapper
around browser routes. Every new authenticated user-data or workflow
capability ships with browser and MCP semantics in the same change unless its
registry entry records an allowed presentation, sign-in, billing, account
administration, or internal-operations exemption.

[ADR 0023](./docs/adr/0023-ai-assisted-task-suggestions.md) accepts a second
bounded AI expansion: optional duration and existing-label suggestions at the
current property controls plus an editable title suggestion while grouping
selected tasks. Suggestions never mutate a task until the user applies or
submits them, manual controls remain complete, and browser and MCP adapters call
the same owner-scoped application capability.

[ADR 0027](./docs/adr/0027-read-only-calendar-integrations.md) accepts one
bounded calendar expansion: Google Calendar is the first provider, connection
management lives in authenticated Settings, and each provider supports multiple
independently authorized accounts for one Uredan owner. Selected read-only
events may appear in Planner, Plan, and Timeline. External events remain
distinct from tasks and cannot be edited or converted automatically; an owner
may explicitly create one populated task or reversibly hide an event only from
the ordinary Planner. Busy timed events constrain derived automatic task
placement, while Free events and user-fixed task starts do not. Credentials,
selected calendars, health, and cleanup remain connection-scoped, while an
exact external resource keeps one owner/provider identity when the same shared
calendar is reachable through more than one account. Calendar projections and
actions use the provider-neutral application boundary and browser/MCP parity;
provider OAuth and connection administration may use the accepted
account-administration exemption. Calendar publishing, non-Google providers,
and broader two-way behavior remain separately gated.

[ADR 0038](./docs/adr/0038-read-only-github-work-sources.md) accepts one
bounded external-work expansion: GitHub Issues and Pull Requests may be
discovered read-only through repository-scoped GitHub App access and explicitly
turned into linked Uredan tasks. Connections remain in Settings; a
provider-neutral Available work panel owns discovery, direct Add, deterministic
Add to..., and desktop drag placement without becoming navigation. GitHub and
Uredan remain separate authorities, browser and MCP discovery/linking ship
together, and Uredan never writes issue, pull-request, review, or repository
data. Other work providers, write-back, automatic import, code-review surfaces,
and workflow automation remain separately gated.

[ADR 0051](./docs/adr/0051-read-only-github-discussions-work-sources.md) accepts
read-only GitHub Discussions as a third GitHub work-item kind in that same
Available work panel. Discussions follow the GitHub work-source gates, use a
separate Discussions-read permission, never widen Issue or Pull Request
authority, and keep GitHub as the source authority with browser/MCP v2 parity.

[ADR 0040](./docs/adr/0040-bounded-provider-integration-platform.md) accepts
the provider-neutral generalization of the Calendar, GitHub, MCP, and work-session
precedents. Connection administration remains in Settings; selected provider
items reuse Calendar projections, contextual Available work, canonical task
capture, and task-detail provenance without adding a destination, integration
inbox, or recurring Planner step. Providers declare versioned observe,
capture/link, prepare, publish-after-review, and selected-field-sync
capabilities with independent accounts, connection-independent resource
identity, least-privilege scopes, health/recovery, and browser/MCP parity.
External systems remain authoritative for their resources while Uredan owns the
task lifecycle. Outbound mutation, many-source task consolidation, signed
events, and arbitrary automation remain separately gated.

[ADR 0043](./docs/adr/0043-read-only-azure-devops-work-sources.md) accepts one
bounded Azure DevOps expansion: Entra-backed Azure DevOps Services accounts may
observe selected Boards work items and Repos pull requests in the existing
Available work journey and explicitly create linked Uredan tasks. Azure DevOps
Server, personal access tokens, legacy Azure DevOps OAuth, MSA-only accounts,
automatic import, lifecycle coupling, source-code ingestion, and provider
write-back remain excluded. The documented `vso.code` permission is broader
than Uredan's pull-request projection, so the adapter must retain an exact
endpoint and field allowlist and must not claim least provider-side authority.
Polling and bounded refetch are authoritative; optional service hooks are only
authenticated channel-token hints. Browser/MCP parity, independent connection
recovery, default-off rollout, and provider-specific conformance remain gates
before Azure can enter the runtime registry.

[ADR 0048](./docs/adr/0048-gmail-explicit-message-capture-and-reviewed-draft-handoff.md)
accepts one bounded Gmail expansion: a Google Workspace add-on may explicitly
capture the message currently in view into one linked canonical Uredan task
only when a documented, live-verified provider-supported mechanism yields a
validated, account-aware Gmail backlink, and a separately enabled capability
may create one fully reviewed Gmail-owned draft from a task. Until that link
mechanism and validator pass provider conformance, capture remains unavailable;
an unavailable or unsafe backlink never creates an unlinked fallback task.
**Source link unavailable** is a later retained-source state after client,
account, disconnect, or access loss. Gmail connections remain separate from
Google sign-in and Calendar; metadata capture excludes message bodies, quoted
history, and attachments, while draft creation requests the restricted `gmail.compose`
scope just in time. Uredan never scans a mailbox or sends, archives, marks,
labels, or deletes Gmail content. Current-message capture has a narrow accepted
provider-presentation exemption because only the add-on receives temporary
message authority; task/source behavior and draft preparation otherwise retain
the provider-neutral application boundary, browser/MCP parity, idempotency,
independent account recovery, and default-off rollout gates.

[ADR 0050](./docs/adr/0050-alpha-gmail-apps-script-capture-and-source-links.md)
accepts the alpha implementation amendment: an Apps Script Workspace add-on may
use temporary `gmail.addons.current.message.readonly` authority only to resolve
the exact current message and obtain its provider-generated staged-web
permalink. The server validates the exact Google identity-token audience,
connected subject, host/path/query/thread backlink contract, and commits task,
provider-neutral source link, bounded Gmail projection, and receipt atomically.
An additive generic source-link authority may serve Gmail and later providers
while GitHub remains exclusively on its legacy transition path. This does not
authorize thread inspection, body retention, mailbox access, sending, archive,
labels, deletion, automatic import, implicit deployment enablement, or a mobile
source-return claim without physical-device evidence.

[ADR 0049](./docs/adr/0049-slack-message-capture-and-reviewed-posting.md)
accepts Slack as Uredan's first messaging provider. The first capability is an
explicit message shortcut that reads only the selected message context, opens a
private editable confirmation, and atomically creates one linked canonical
task for the individually authorized Uredan owner. A workspace installation
and bot credential never authorize every Slack member or expose the installer's
tasks; each invoking Slack user binds separately to their own Uredan owner.
Ambient history, search, mirroring, automatic import, and task-lifecycle
coupling remain excluded. App mentions, reviewed `chat:write` publication, and
paid-workspace Slack Lists are independent default-off capabilities; capture
uses `commands` without history or write scopes. Browser/provider/MCP parity,
signed-request verification, exact-source deduplication, default-off rollout,
and provider-specific conformance remain gates before Slack can enter the
runtime registry.

[ADR 0052](./docs/adr/0052-linear-work-sources-and-reviewed-issue-creation.md)
accepts a bounded Linear expansion: independently authorized accounts may
observe selected issues, sub-issues, and projects in Available work and
explicitly capture one linked canonical task through Add, Add to..., or a valid
desktop drop. Project capture creates one planning task, never a List or child
import. A separately enabled capability may publish one real Linear issue from
an exact, editable task-details review using just-in-time `issues:create`
consent. Individual read OAuth, selected team/project fences, immutable
workspace/resource identity, generic source-link authority, browser/MCP parity,
bounded metadata and retention, and durable duplicate-safe publication recovery
are gates. Broad write/admin scopes, automatic import, lifecycle coupling,
issue editing/deletion, project creation, and many-source consolidation remain
excluded. Live targeted-permission and exact-result recovery conformance is
required before outbound enablement; accepted design or mock evidence does not
prove a deployed connector.

## Repository shape

Use pnpm workspaces and Turborepo. The intended dependency direction is:

```text
apps/app ---------> packages/{ui,brand,application,db,auth,billing}
apps/app ---------> packages/mcp -> packages/application
apps/web ---------> packages/{ui,brand}
apps/storybook ---> packages/{ui,brand}
packages/ui ------> Base UI
```

Applications must not import source files from another application. Packages
must expose public entrypoints; consumers must not reach into package-internal
paths. Database, auth, and billing code stays server-only and must never be
imported by `apps/web`.

## Capability and MCP parity

`@uredan/application` is the server-only, provider-neutral boundary for
authenticated user-data and workflow capabilities. Browser routes and MCP
tools construct trusted principals from their validated authentication
adapters and call the same application use case. Transport code must not import
repositories or reproduce ownership, entitlement, timezone, rollover,
ordering, conflict, or deletion logic.

The original MCP v1 contracts remain in
`packages/application/src/capability-registry.json`. Register every new or
materially changed task capability in
`packages/application/src/capability-manifest.json` with versioned schemas, its
browser entrypoint, and an MCP tool and least-privilege scope. A changed v1
contract receives a versioned capability and tool instead of silently breaking
existing clients. Exemptions are limited to presentation, sign-in, billing,
account administration, and internal operations, and require an accepted ADR.

Lists, due dates, search, Trash, Quick Add, recurrence, reminders, checklists,
labels, and imports are not complete until browser and MCP adapters share
contract coverage. `@uredan/mcp` is server-only and must not import Next.js,
React, UI packages, or database repositories.

Run `pnpm mcp:check` for every capability or package-boundary change. A green
registry check does not imply that the disabled transport has production
OAuth, a production principal, or production access. See `docs/mcp.md` and
ADR 0012.

## Required design sequence

Brand and interaction guidance is an implementation gate, not cleanup work.
Before adding feature UI:

1. complete the UX-safe feature gate below;
2. update or confirm the brand guide, UI guide, logo assets, and design tokens;
3. model any reusable primitive in `packages/ui`;
4. add its required Storybook coverage;
5. then compose the product feature.

The visual language is minimalist Stone gray with paired light/dark surfaces
and Figtree typography. Gradients are reserved for the circular, time-adaptive
Uredan identity, deliberate small accents, and the low-chroma authenticated-app
canvas themes accepted in ADR 0011.

Use shadcn preset `bKZTObBI` with Base UI (`@base-ui/react`). Radix packages,
imports, generated primitives, and copy-pasted Radix implementations are not
allowed. Do not change the preset, typeface, token family, icon set, or radius
policy without an accepted ADR.

## UX-safe feature gate

Every new user-visible feature or material behavior change must use
`.agents/skills/uredan-ux-safe-feature/SKILL.md` before implementation. This
includes navigation, commands, forms, settings, task interactions, and auth,
billing, server, or data changes that alter a user-visible state. A code-only
refactor is exempt only when its affected journey and relevant tests establish
that behavior is unchanged.

The investigation must:

1. trace the existing journey using the relevant available running product,
   code, stories, and tests; run the product when practical and document access
   limitations;
2. identify the feature's user outcome, frequency, insertion point, standard
   flow step delta, and adjacent regression surface;
3. inspect at least two relevant current products for a materially new
   workflow, or cite and revalidate accepted Uredan research for an exact pattern;
4. compare credible integration options and choose the least disruptive one;
5. define the applicable responsive, keyboard, touch, focus, loading, empty,
   error, disabled, read-only, rollback, and destructive behavior before code,
   documenting why a relevant state or input mode does not apply;
6. record a UX impact brief and a whole-journey verification plan.

Put research for a materially new workflow in
`docs/research/<feature>-ux.md`. A narrow extension may update an existing
research or design document when it records the same evidence, decision,
rejected alternatives, and regression plan.

Do not silently add a recurring step, standard-flow modal, top-level
destination, duplicate command, or relocated capability. If the least
disruptive option still requires one, or the feature conflicts with the Product
contract, obtain an explicit product decision and record it in an accepted ADR
before implementation.

## Shared component and Storybook rule

A component used in a second production location in the monorepo becomes a
public `@uredan/ui` component in that same change. Every public export from
`@uredan/ui` has a colocated `*.stories.tsx` file.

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
- Emit operational records through `apps/app/src/lib/telemetry.ts` and prefer
  `withRouteTelemetry` for a new route handler. Telemetry accepts only
  allowlisted fields holding bounded machine values, so a new field means
  editing that allowlist and its redaction tests. See
  [docs/observability.md](./docs/observability.md).

Neon Auth is isolated by environment:

- production uses its own Neon project, production data, Uredan-owned Google
  OAuth credentials, and production-only Vercel environment variables;
- development and preview use a separate Neon project, synthetic data, and
  branch-per-preview;
- production databases or identities are never cloned into previews.

Production recovery has its own contract in
[docs/recovery.md](./docs/recovery.md), accepted by ADR 0045. A restore drill
creates a recovery branch from history that no deployment can reach, never
restores the production branch in place, uses an ephemeral credential revoked
at teardown, and commits only a date, restore point, evidence version, digest,
verdict, and teardown state.

## Billing rules

Stripe Managed Payments is the merchant of record. The browser sends only the
plan key `weekly_eur` or `annual_eur`; the server maps that value to an
environment-specific Stripe price ID.

While `UREDAN_BILLING_MODE=disabled`, authenticated alpha access has no day
limit and remains writable regardless of the persisted trial end. The stored
trial window is not extended or deleted. When payment and subscription
capability launches with `UREDAN_BILLING_MODE=live`, the app-managed trial
begins idempotently on the first authenticated app request and ends exactly 72
hours later under ADR 0004. Neither mode requires a payment method to start.
Expired trial or subscription data remains readable, while every task mutation
outside alpha access is rejected on the server.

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
Preview deployments use disposable Neon branches. After successful `main` CI,
the serialized production release verifies the immutable migration ledger,
takes a database advisory lock, applies only the checked-in expand-only chain,
and does so before either compatible application is promoted. Never bypass the
automatic migration policy against shared or production data, and never place
seed/test data in a production migration.

## Commands

Run commands from the repository root:

```sh
pnpm install
pnpm dev
pnpm format:check
pnpm check:architecture
pnpm env:check
pnpm mcp:check
pnpm recovery:check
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
- every affected capability ID has matching browser and MCP coverage or an
  allowed, reasoned registry exemption, and `pnpm mcp:check` passes;
- authentication, ownership, entitlements, webhook authority, and secrets
  remain server-enforced;
- schema changes include a safe migration and rollback/forward-fix notes;
- public behavior, architecture, environment variables, and ADRs are updated
  when the contract changes, including `.env.example`, the environment map in
  `docs/deployment.md`, and the contract in
  `scripts/check-environment-contract.mjs`;
- every new user-visible feature or material user-visible behavior change has a
  completed UX impact brief linked in the pull request, including
  current-pattern evidence and regression coverage;
- `pnpm format:check`, `pnpm check:architecture`, `pnpm env:check`,
  `pnpm mcp:check`, `pnpm recovery:check`, `pnpm lint`, `pnpm typecheck`,
  relevant tests, and relevant builds pass;
- logs contain no task notes, OAuth tokens, payment details, secrets, or raw
  webhook bodies;
- the pull request explains validation evidence and any rollout risk.

## Local development and testing notes

These notes apply to every contributor and runner, not only Cursor Cloud.

Local development uses mock auth and billing by default (`UREDAN_AUTH_MODE=mock`
and `UREDAN_BILLING_MODE=mock` from `.env.example`), so `pnpm dev` needs no
Postgres, Neon Auth, Stripe, or Google OAuth. `pnpm dev` serves the planner
(`@uredan/app`, `http://localhost:3000`), the marketing site (`@uredan/web`,
`http://localhost:3001`), and Storybook (`http://localhost:6006`) together;
`pnpm dev:app`, `pnpm dev:web`, and `pnpm storybook` run one at a time. The
root gates (`pnpm test`, `pnpm db:check`, `pnpm check:architecture`,
`pnpm mcp:check`, `pnpm lint`, `pnpm typecheck`, and the builds) all run
without external services.

The mock planner uses an offline IndexedDB replica per mock owner, coordinated
over `BroadcastChannel`. This has two non-obvious consequences:

- Under `next dev`, React Strict Mode double-mounts the replica, so leftover or
  stale replica state can be detected and quarantined. It surfaces as an
  "Offline capture needs attention" toast with the Braindump composer disabled
  and the list appearing empty. Recover by clearing site data (Chrome DevTools
  → Application → Clear site data) and reloading; a clean replica creates and
  persists tasks across reloads. `next build`/`next start` and CI do not
  double-mount and are unaffected.
- Run Playwright e2e with a single worker outside CI: `CI=1 pnpm test:e2e:smoke`
  or add `--workers=1`. Default parallel workers share one mock-owner IndexedDB
  on a single origin and collide, producing spurious "already contains
  unverified data" quarantine failures such as "persists a Braindump capture".
  CI already pins `workers: 1`.

e2e requires Playwright browsers, which `pnpm install` does not fetch:
`pnpm --filter @uredan/app exec playwright install --with-deps chromium webkit`.
`pnpm test:e2e` builds and serves the app and reuses servers already on
3000/3001, so stop `pnpm dev` first if you want it to run its own production
build.

`next dev` and `next build` rewrite the committed `apps/*/next-env.d.ts`
`.next/types` vs `.next/dev/types` reference. That churn is environment noise;
do not commit it.

## Cursor Cloud specific instructions

The only Cursor-Cloud-specific configuration is the VM startup update script,
which runs `pnpm install --frozen-lockfile`. Everything else a cloud agent
needs is in "Local development and testing notes" above and applies to every
runner.
