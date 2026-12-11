# Testing

The normal test command stays deterministic and does not contact PostgreSQL:

```sh
pnpm test
```

## Pull-request and full CI

Pull-request CI retains one always-required `Validate monorepo` status. A small classifier starts
up to three parallel macro-lanes for quality and unit tests, PostgreSQL and migration integration,
and browser plus product validation. A lightweight aggregator succeeds only when every affected
lane succeeds. Formatting, architecture, MCP parity, plugin packaging, lint, migration policy,
typechecking, unit tests, affected product builds, Storybook, focused Chromium smoke, and the
opt-in PostgreSQL suites therefore remain merge-blocking when applicable. Draft pull requests do
not acquire a runner; `ready_for_review` starts validation and `converted_to_draft` cancels stale
work.

The quality and product lanes restore lane-scoped `.turbo/cache` artifacts. Ordinary app changes
run Vitest tests related to the exact base/head comparison; package manifests, root task graphs,
test configuration, missing comparison metadata, and manual validation run the complete app unit
suite. The app unit command explicitly disables live PostgreSQL integration so its successful
result is safe to cache. PostgreSQL suites use the separate `test:db` command and always execute
uncached against the disposable service database.

Formatting checks added and modified files through `pnpm format:changed --base <sha> --head <sha>`.
Prettier configuration, package metadata, an empty comparison, or manual validation fails open to
the full `pnpm format:check` contract.

`scripts/ci-impact.mjs` classifies the pull-request diff. Application API, server persistence,
provider-neutral capability, database, authentication, billing, MCP, release-controller, workflow,
and root task-graph changes run the disposable PostgreSQL and migration-runner suites. Shared UI,
brand, and Storybook changes run Storybook interactions and accessibility. Application and website
presentation code, brand, shared UI, and end-to-end test changes run focused Chromium smoke at the
reviewed 375 px and 1280 px viewports. Unit tests, Storybook-only files, application API routes, and
explicit `*-server` helpers do not independently trigger generic browser smoke. Classification
fails open for an empty diff or changes to CI and root task configuration.

The dense Planner drag Long Tasks probe is a hardware-timing benchmark, so it does not run in the
ordinary shared-runner smoke. It remains in the complete manual browser matrix and can be targeted
with `pnpm --filter @uredan/app test:e2e:performance`. Deterministic drag collision unit coverage
and the stable functional browser smoke remain pull-request gates.

Linear native drag has an isolated configured-host browser suite:

```sh
pnpm --filter @uredan/app test:e2e:linear-drag
```

Its localhost-only Vite fixture composes the real Planner/Tasks clients, source
controls, drag session, destination selection and transport parsers. Test-only
navigation, shell surroundings and synthetic intercepted API responses avoid
enabling Linear in mock mode or adding a production test route. It verifies
native gestures and actual rendered geometry in desktop Chromium/WebKit, plus
touch capture at 375 px. Chromium desktop/touch run in the affected browser CI
lane; the complete local command includes WebKit. Browser fixture/spec edits
also trigger that lane. This is presentation evidence; it does not certify a
live provider grant, authentication, persistence or publication. Those retain
their separate application/PostgreSQL and live-conformance gates.

The fixture binds only to `127.0.0.1:3002` and fails if that port is occupied.
Traces, failure screenshots and successful drop-cue screenshots are written
under `apps/app/test-results/linear-drag`.

Affected app and website builds normally run as exact-head Vercel Previews. The required GitHub job
waits for the corresponding `Vercel – uredan-app` or `Vercel – uredan-web` status. A discovered
Preview failure fails CI. If an expected status does not appear, GitHub builds only the affected
product as a safe fallback; a missing integration therefore cannot bypass build validation.

The full Chromium and WebKit viewport matrix remains available through the manual `Full CI`
workflow. It is a browser diagnostic rather than a duplicate of the required pull-request lanes.
Chromium and WebKit each run all four viewport profiles on an isolated runner, with one worker
per runner, one retry, and the existing 45-minute job limit. Separate mock-owner replicas prevent
cross-runner storage collisions. Neither engine cancels the other on failure. Each job uploads its
own report, screenshots and traces on success or failure, without recording video. The workflow
has no schedule while the complete matrix is being stabilized. Relevant risk lanes still block
the pull request that introduces a change.

## Live PostgreSQL route tests

The task-route integration suite imports the real route handlers, validates a
signed test session, uses the request-controlled clock, and runs the production
repositories against PostgreSQL. It is opt-in:

```sh
UREDAN_RUN_DB_INTEGRATION=1 \
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/uredan_test \
pnpm --filter @uredan/app test:db
```

`test:db` selects every `apps/app/src` file whose name contains
`.integration.test.`, so a new PostgreSQL suite needs only that suffix and the
`UREDAN_RUN_DB_INTEGRATION` guard; there is no file list to update. An opt-in
suite that needs more than the database, such as the sync cost benchmark, skips
itself unless its own variable is set.

The target must already have the complete checked-in migration chain. The
harness refuses to start unless:

- `NODE_ENV` is `test`;
- `UREDAN_RUN_DB_INTEGRATION` is exactly `1`;
- the process is not running on Vercel;
- the URL uses PostgreSQL; and
- the database name is explicitly test-scoped and does not contain a
  production or staging marker.

It truncates every table in the `public` schema of that validated test
database, reading the list from the catalog so a new table needs no harness
change, and removes the synthetic `neon_auth.user` fixture rows between cases.
Product migrations write only to `public` and seed no rows there, and the
migration ledger lives in the separate `drizzle` schema, so nothing the
migration chain owns is cleared.

The `@uredan/db` repository suites run the same way:

```sh
UREDAN_RUN_DB_INTEGRATION=1 \
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/uredan_test \
pnpm --filter @uredan/db test:db
```

That `test:db` selects every `packages/db/tests` file whose name contains
`.integration.test.ts`. The migration-runner suite
(`migrations.integration.test.mjs`) needs its own database and runs separately,
as described below.

GitHub Actions supplies a disposable PostgreSQL 17 service, prepares the
minimal managed-auth schema, applies every migration, and then runs both
`test:db` commands. This CI run is the authoritative execution proof when a developer does
not have local PostgreSQL.

The live suite covers owner-scoped create/range/update-and-move/completion/
reorder/delete behavior, foreign-owner non-disclosure, representative
400/401/403/404/429/503 responses, and concurrent idempotent rollover. The 429
case seeds an already-consumed test window instead of generating a request
burst; the 503 case removes the test-only HMAC configuration so the route must
fail closed without destabilizing PostgreSQL.

## Migration-runner integration tests

CI creates a second disposable database named `uredan_migration_test` and sets:

```sh
UREDAN_RUN_MIGRATION_INTEGRATION=1
MIGRATION_TEST_DATABASE_URL_UNPOOLED=postgresql://postgres:postgres@localhost:5432/uredan_migration_test
```

That suite is isolated from route tests. It proves concurrent runners serialize
on the advisory lock, replay is a no-op, edited applied SQL is rejected by its
stored hash, failed pending DDL rolls back, and a failed session releases the
lock. The test harness validates the test-scoped database name before dropping
and recreating its schemas.

`pnpm db:check` separately proves the Drizzle journal is append-only, existing
SQL and snapshots have not changed relative to the CI base commit, and a
temporary `drizzle-kit generate` pass produces no migration from the current
schema.

## Release-controller tests

`pnpm test:scripts` exercises the production controller without contacting
GitHub or Vercel. It covers paginated provenance and status ordering,
read-after-write reconciliation for lost or rate-limited GitHub POSTs,
same-SHA replay skipping, bootstrap-compatible rollback health checks, partial
cross-project restoration, runner-loss completion, malformed recovery
payloads, and protection from older orphan records. `pnpm check:architecture`
also locks the watchdog, recovery-before-stop ordering, replay gates, and
disabled native Vercel `main` deployment into the repository contract.

## UX-safe feature verification

Every new user-visible feature or material journey change starts with the UX
impact brief required by `AGENTS.md`. Its verification plan must cover two
things separately:

1. the new user outcome from entry through completion, cancellation, and
   recovery; and
2. the existing standard flow it touches, proving that step count, context,
   focus, discoverability, and failure recovery did not regress unexpectedly.

Choose unit, Storybook interaction, accessibility, integration, and end-to-end
coverage from the brief's actual risk. Interactive changes include desktop and
375 px mobile evidence plus the relevant keyboard, pointer, touch, read-only,
failure, rollback, and reduced-motion paths. Inspect the rendered interface
whenever hierarchy, density, focus, overlay placement, or responsive layout
changes.

A change claiming no user-visible behavior must name the affected journey and
identify the regression evidence that supports that claim. Pull requests link
the UX impact brief and the resulting whole-journey validation rather than
using a checklist as a substitute for evidence.

## Offline task synchronization

Offline-sync unit tests use a disposable fake IndexedDB implementation. They
must prove that a task projection and its outbox command commit atomically,
that reload restores pending work, and that server changes are rebased before
remaining semantic commands are replayed.

### Task Library stale-page race

`apps/app/src/components/tasks-client-replica.test.tsx` mounts the actual
`TasksClient` against a live-mode replica, disposable fake IndexedDB, and the
injectable `heldFetch` barrier from `planner-replica-test-support.ts`. It runs in
ordinary `pnpm test`, with no database, authentication provider, or network access:

```sh
pnpm --filter @uredan/app exec vitest run src/components/tasks-client-replica.test.tsx
```

The tests finish an initial sync, begin a background Task Library page load,
complete or create a task through the component's action callbacks, and hold the
resulting `/api/sync` response. While the real replica outbox remains non-empty,
they resolve a page that still lists the completed task or omits the creation.
A server-only title change confirms that the page reached the DOM before
asserting that completion stays hidden and creation keeps its position. After
acknowledging the mutation and observing an empty outbox, a fresh page supplies
new titles, membership, and order to prove server authority resumes.

Only shell presentation, pointer sorting, completion audio, and the action
controls are simplified. Replica persistence, subscription, synchronization,
mutations, task-page loading, filtering, and reconciliation use production code.
The affected journey is `/tasks` completion and capture during background
refresh; this test-only change adds no user-visible behavior or flow steps.

The existing mock-auth Playwright lane cannot produce this race: mock replicas
commit directly without an outbox. A browser lane with live synchronization would
require an additional server configuration or a disposable PostgreSQL setup.
The component lane covers the defect without widening runtime configuration;
the opt-in route tests below separately cover the real sync server contract.

Historical replay for [issue #607](https://github.com/uredan-app/uredan/issues/607)
copied only the new test and `heldFetch` helper into temporary `git archive`
snapshots, reusing the installed test dependencies under Node 22. Both DOM
assertions fail on `8150074`: completion reappears after the stale page, and the
creation disappears from its previous position. Both pass on `da1c438`, the
merge of [PR #606](https://github.com/uredan-app/uredan/pull/606), and current
`main`. Historical production source was not patched during these runs.

The live PostgreSQL route suites (`apps/app/src/app/api/sync/*.integration.test.ts`)
are also the authoritative proof for:

- immutable mutation receipt replay after a lost response;
- commit-ordered, owner-filtered cursors without skipped commits, including
  concurrent writers serialized by the owner transaction lock;
- atomic continuation of a revision containing more than one pull page;
- one shared revision for upgraded reorder and rollover writes;
- reconciliation of nullable prior-version rows and writes that skipped the
  change log at a snapshot bootstrap only, explicit deletion tombstones,
  unchanged no-op pulls, and owner isolation;
- one shared reconciliation revision for a prior-version multi-row write;
- a paged snapshot bootstrap at the head revision without tombstones, followed
  by a forward pull of every change made while it was paged, with marked
  snapshot continuations that an unmarked or misplaced continuation cannot
  imitate;
- an up-to-date poll that takes no owner lock, row lock, history scan, or
  write (not even the pull rate limit), a costly pull that consumes it, and
  uploads that lock only the tasks they change;
- task pages with status metadata served while a writer holds the owner lock,
  and a status read that skips a task deleted meanwhile;
- `hasMore` when rows committed after the head read remain unread, on an
  incremental page and on a snapshot's last page;
- full incremental pages past superseded changes, including a continued group
  whose remaining changes were superseded between pages;
- bounded pruning of superseded changes below the retention horizon that keeps
  every task's latest change, with a typed cursor reset below the horizon;
- expired receipts whose mutations are settled as `rejected/invalid`, never
  re-applied, while retained receipts still replay as duplicates, and a
  never-uploaded sequence below the receipt horizon that still applies, with
  the gap list bounded to the newest 512;
- pruning serialized with writers by the owner lock while polls proceed, and
  overlapping retention runs that never claim an owner twice;
- different-field merge and same-field conflict behavior;
- deletion tombstones and rollover-originated pull changes;
- read-only entitlement rejection without losing pull access.
- unlimited alpha mutation access after the stored trial end only while billing
  is disabled, with the live-mode boundary unchanged.

Browser coverage first completes one online planner bootstrap and service
worker activation. It then takes the context offline, cold-navigates to the
planner fallback, performs a normal task journey against IndexedDB, reloads
offline, and verifies that the work remains durable. Cache inspection permits
only the two data-free offline documents and content-hashed Next.js assets; it
also searches cached bodies for owner, email, and task content. The offline
shell must not call `/api/sync`; reconnect performs a hard authenticated
planner navigation before uploads resume.

## Browser quality matrix

`pnpm test:e2e` starts the built planner and website on ports 3000 and 3001.
The Playwright suite runs both Chromium and WebKit at each reviewed viewport:

Planner journey ownership, the complete migration matrix, and commands for one
journey, the focused Chromium Planner lane, and the full manual Planner matrix
are documented in [Planner end-to-end journeys](../apps/app/e2e/planner/README.md).

| Profile      | Viewport   | Input model              |
| ------------ | ---------- | ------------------------ |
| Mobile       | 375 × 812  | mobile layout and touch  |
| Tablet       | 768 × 1024 | mobile context and touch |
| Desktop      | 1280 × 800 | desktop                  |
| Wide desktop | 1440 × 900 | desktop                  |

The mock planner always opens at `2026-07-27`, uses UTC, and receives a fresh
browser context per test. The full matrix guards page-level overflow for both
apps. A mobile and desktop reference for each engine additionally cover
keyboard menus and drag activation, inline task capture, non-modal task
inspection, guarded deletion, mobile navigation, arbitrary date-only scheduling,
direct date movement and undo,
read-only disabled controls, reduced motion, 200% zoom-equivalent reflow,
pricing disclosures, and WCAG A/AA axe scans of the planner, inspector, website,
and expanded FAQ. Read-only and forced HTTP-mutation-failure fixtures are
accepted only when the planner is already running in explicit mock mode; live
authentication, entitlement, and task state always remain authoritative.

## Visual baseline review

Approved viewport screenshots live in
`apps/app/e2e/__screenshots__/<browser>-<profile>/`. The visual gate covers the
planner, task date picker, task inspector, and website in Chromium and WebKit at
the mobile and desktop reference sizes. Browser engine and viewport are part of
the baseline path; operating system is deliberately excluded so CI exercises
the same reviewed contract. A one-percent pixel-difference budget absorbs
platform-specific font antialiasing without accepting structural movement.

To change a baseline intentionally:

1. Run the built applications and the focused quality test with
   `--update-snapshots`.
2. Inspect every changed expected image and the corresponding Playwright HTML
   report at full size. Confirm typography, truncation, focus, overlays,
   time-adaptive branding, safe areas, and page-level overflow.
3. Run the same focused test again without `--update-snapshots`.
4. Commit expected images and explain the visual change in the pull request.

Playwright normally retains a screenshot, video, and trace for each failure.
The manual full matrix disables video but retains screenshots and traces. CI
uploads `apps/app/playwright-report` and `apps/app/test-results` for 14 days
so unexpected differences can be compared without accepting them.
