# Offline sync UX impact

Status: implementation gate

Reviewed: 2026-07-28

## 2026-11-07 sync resilience and version-skew recovery

- **Outcome and frequency:** after a deploy, an open tab or cached offline shell
  keeps syncing when the server adds a field. If the tab's code really is too
  old, the owner sees one calm **Update available** notice with **Reload**, not
  a generic failure or a blocked queue. One invalid queued change no longer
  holds back the others. After a database restore, a stale device rebuilds its
  copy without losing queued work. This happens rarely, around deploys and
  incidents. The standard flow gains zero steps.
- **Existing journey and regression surface:** traced the existing sync notice
  (`planner-sync-notice.tsx`), its conflict/error/offline precedence, the queue
  review highlight (`lastFailedMutationId`), the replica transport, and
  `/api/sync`, using code, unit tests, and the PostgreSQL route integration test.
  Before this change, a new response field or enum value made every open tab fail
  with a validation error until a manual reload. One invalid mutation answered the
  whole batch with 400, and a cursor ahead of the server stayed stuck. The
  authenticated app was not run in a browser for this change. Mock mode never
  calls `/api/sync` (LF-40), so the live states are covered by replica
  fault-injection and route tests instead.
- **Current pattern evidence (reviewed 2026-11-07, help documentation only):**
  [Todoist](https://www.todoist.com/help/articles/update-todoist-to-the-latest-version-G8Oa5yeHV)
  shows a quiet "New version available" notice with an indicator on the avatar.
  Choosing it reloads the web app. [Rainbow](https://help.openrainbow.com/hc/en-us/articles/30629513000594)
  shows a dismissible banner that suggests reloading to switch to a new web
  release. Both keep work in place and let the person choose when to reload. The
  Todoist, Linear, and Notion offline evidence above still governs
  degraded-state treatment. The live product UI was not inspected.
- **Options and integration:** reuse the single existing sync notification
  (selected). It replaces a generic "could not sync" error in place when this
  code is too old, and otherwise appears only while sync is healthy. Rejected:
  automatic reload, which could interrupt typing or an open dialog; a modal; a
  persistent header badge, because ADR 0010 keeps healthy sync silent apart from
  its activity glyph; and clearing the replica, which would risk queued work.
  A poison mutation now becomes the existing "needs attention" review item
  instead of a blocked queue. An older server that still refuses whole batches
  keeps the existing queue-review highlight.
- **States and input:** the notice keeps its precedence. Open review and
  conflicts come first, then unsafe storage, then a required update, then sync
  errors, then offline guidance. An optional update hint shows only while sync is
  idle or running, and stays closed once dismissed in that tab. A required
  update, persistent, says how many changes are saved on this device. Reload is
  the notice's existing action button, so keyboard, touch, focus, 375 px mobile,
  and reduced-motion behavior are the toaster's and are unchanged. Loading and
  empty states do not change. Read-only entitlement remains server-authoritative,
  and an unknown entitlement label falls back from `canWrite`. Nothing is
  destroyed: the outbox and conflicts survive reloads and cursor resets.
  Automatic retries back off, and a user gesture or Retry may try sooner, except
  during a server `Retry-After` window.
- **Verification:** `planner-replica-sync-faults.test.ts` covers poison
  mutations, whole-batch isolation, cursor reset and anchors, unknown fields and
  enums, incompatible responses, captive-portal bodies, 429/503 `Retry-After`,
  attempts, backoff, and placement anchors.
  `planner-sync-notice*.test.tsx` covers notice precedence, copy, the Reload
  action, and dismissal. The protocol, server, route, and PostgreSQL integration
  tests cover per-item receipts, canonical/legacy replay, and typed resets. The
  existing sync, queue-recovery, offline Quick Add, and notice suites still pass.
  A live-mode browser pass is part of LF-40.

## 2026-10-09 completed-history minute sync recovery

- **Outcome and frequency:** completed-history corrections and following task
  moves synchronize automatically, including corrections derived from a
  completion time between five-minute slots. This repairs background sync after
  an occasional completed-task reorder; the standard flow gains zero steps.
- **Existing journey and evidence:** inspected the authenticated Edge Planner,
  its failed Network request, production diagnostics, completed-history research,
  application schemas, replica commands, and repository tests. The failing
  `/api/sync` batch has seven completed-timing corrections and three placements;
  mutation index 1 supplies start minute 66 and duration 15. The canonical and
  sync schemas accept it, but the repository's five-minute restriction throws a
  `ZodError` and leaves all ten changes in the durable outbox. Desktop and the
  responsive Planner were observed while opening developer tools; local
  verification uses synthetic data in disposable PostgreSQL.
- **Current pattern and design:** revalidated ADR 0010, ADR 0036's completed
  correction amendment, and the completed Plan-order follow-up in
  [Planner flow research](./planner-task-library-flow-refinements-ux.md).
  Restacking preserves the earliest existing completed start, which can be any
  local minute. The versioned canonical capability already accepts every whole
  minute inside the same day. This repairs that exact pattern; additional
  competitor research would not change the decision. Brand/UI guidance, logo,
  tokens, shared controls, and Storybook coverage remain applicable.
- **Options and integration:** align completed-history persistence with the
  existing minute-resolution contract (selected). Rounding queued corrections
  would change the owner's historical interval; tightening the request schema
  would strand previously accepted offline work; dropping mutations or clearing
  site data would lose changes. Active-task scheduling and gesture snapping
  retain their existing validation and saved increment.
- **States and input:** entry, completion, cancellation, focus return, desktop,
  375 px mobile, keyboard, touch, and reduced motion retain existing controls.
  Loading/empty states do not change. Errors retain pending work and Retry;
  read-only rejection, conflicts and rollback remain server-authoritative.
  No destructive action, storage reset, migration, new surface, or new capability
  applies. Owner, expected-version, completion/planned-day, positive duration,
  midnight bounds, atomic revision and immutable receipt checks stay enforced.
  The saved IANA timezone determines the completion end, never the client instant.
- **Verification plan:** reproduce the production minute-66 failure before the
  fix. Exercise minute-resolution and five-minute corrections, midnight bounds,
  a subsequent placement in the same batch, duplicate replay without another
  revision, and persisted timezone conversion through the authenticated route
  and PostgreSQL. Cover repository boundary validation and browser/MCP contract
  parity; rerun replica sync and correction tests and required root gates.
- **Verified evidence:** repository tests and the authenticated PostgreSQL route
  reproduced `not_multiple_of` and HTTP 500 before the writer repair. Afterward,
  all 12 PostgreSQL sync tests, 18 repository tests, and 65 focused replica,
  protocol, and route tests passed. Exact minute 66, ordinary minute 600,
  minute 1439 ending at midnight, following placement, saved Zagreb timezone,
  and receipt replay were verified. `pnpm check`, `pnpm db:check`, and both
  product builds passed. Production-build Playwright Plan journeys passed on
  Chromium desktop and 375 px touch (three passed, one intentionally skipped
  desktop-only reference). Production recovery awaits the normal release.

## 2026-10-05 empty legacy namespace cleanup recovery

- **Outcome and insertion point:** current Planner tasks remain available across
  reload when cleanup of an empty legacy IndexedDB namespace fails. Startup and
  capture retain their existing controls and zero extra flow steps.
- **Evidence:** the expanded browser matrix encountered an intermittent
  unverified-replica quarantine. A separate deterministic regression reproduces
  the defect on current `main`: reading an empty legacy namespace writes a
  cancelled activation marker; failed deletion retains it; the next read treats
  that marker as legacy user data and rejects an existing canonical store.
  This establishes the cleanup defect independently of the broader browser
  failure's trigger. Validation uses synthetic local stores; live owner data
  and production browser storage were not inspected.
- **Accepted pattern and design:** revalidate this offline recovery brief,
  ADR 0010, namespace/session tests, and the existing migration boundary. This
  repairs the established data-preserving startup journey. Brand/UI guidance,
  logo, tokens, controls, and Storybook primitives remain applicable; no new
  workflow or competitor pattern is introduced.
- **Options:** classify the exact reserved cancelled activation marker as
  cleanup metadata and avoid creating/quarantining an empty source (chosen);
  reset current tasks, ignore every legacy metadata record, or bypass the
  conflicting-store guard (rejected because these risk data loss or authority).
- **States and input:** empty legacy cleanup may retry safely; real legacy
  tasks, outbox, owner/session metadata, conflicts, and caches still follow
  verified migration and fail closed on an unverified populated destination.
  Loading, empty/error, offline/read-only, keyboard/touch/focus, narrow viewport,
  reduced motion, rollback, and destructive controls retain their existing
  behavior. This does not change server ownership, entitlements, task capability
  contracts, browser/MCP semantics, or the migration ledger.
- **Verification:** reproduce failure before the fix; retain current task and
  metadata counts through deletion failure and a previous-version marker;
  preserve populated-source migration and conflicting-store rejection tests.
  Run replica namespace, session, ownership, projection, coordination, and sync
  suites, repeated production-build capture/reload, root gates, and required CI.
  Keep the full browser and external OAuth gates separate.

## 2026-10-05 offline appearance boot recovery

- **Outcome and insertion point:** reopening the saved Planner without a network
  retains the current device appearance and timezone mirrors. Reload remains
  reload -> saved tasks, with zero additional capture, planning, or setup steps.
- **Current evidence:** epic #34's expanded browser release check reproduced an
  offline appearance failure on a clean main checkout. The affected code and
  tests are unchanged from the epic's starting point. The current offline boot
  script marks the shell only in its unavailable state; the normal loading and
  ready states allow cached server `ThemePreferenceSync` to commit its stale
  defaults over current mirror cookies. The real PWA browser scenario covers
  legacy-cookie migration, cached tasks, dark/time theme, phase, and reconnect.
- **Pattern and design:** revalidate this accepted offline journey, ADR 0010,
  theme preferences, current root layout, offline Planner, and ThemeRuntime.
  This repairs the exact established cached-shell behavior and adds no materially
  new workflow requiring competitor research. Existing Figtree, Stone surfaces,
  theme tokens, logo, and shared controls remain applicable.
- **Options:** emit the existing appearance boot script for every offline
  Planner phase (chosen); run only after React effects (rejected because cached
  preference sync can already overwrite mirrors); change authenticated layout
  synchronization globally (rejected because normal online preference sync is
  correct). Keep parsing limited to the existing validated preference mirrors.
- **States and input:** loading, ready, empty, and unavailable shells all receive
  the same early appearance and offline marker. Keyboard, focus, touch, narrow
  viewport, reduced motion, read-only, failure, rollback, and destructive task
  behavior keep their current controls. No task, entitlement, owner, OAuth,
  storage, or application/MCP contract changes; this is offline presentation.
- **Verification:** repeat the production-build PWA browser scenario before and
  after the correction, including cookie migration, root/canvas theme, saved
  task access, offline edits, reconnect, and cache privacy. Correct two adjacent
  test assumptions using Task details' actual date dialog and visibility
  rather than DOM absence for offscreen day columns. The PWA fixture waits for
  both cached shell documents and detaches the online layout before replacing
  mirrors, preventing a late online preference effect from rewriting the fixture. Retain desktop/mobile
  task-details cases, root gates, MCP boundaries, and the product builds before
  resuming the broader browser release matrix.

## 2026-10-04 work-session sync recovery

- **Outcome and frequency:** restore automatic task synchronization for an owner
  whose tasks have external work-session history. This affects every background
  pull until the affected task revision is acknowledged.
- **Existing journey and evidence:** the authenticated production Planner shows
  task sync failures while Calendar sync completes. Production `/api/sync` logs
  classify empty-upload failures as response-phase `ZodError`s. The shared
  Planner metadata loader spreads repository work-session rows, including
  `ownerId`, into the strict public sync shape. The application/MCP adapter
  already projects an explicit public work-session allowlist.
- **Current pattern:** revalidated ADR 0010, this brief, and the existing
  work-session UX contract against the Planner, sync protocol, and application
  adapter. This is repair of the accepted automatic-sync journey, so additional
  competitor research would not change the insertion point. Brand, UI guide,
  logo, tokens, and existing components remain applicable.
- **Options:** reuse the canonical work-session projection for Planner metadata
  (selected); widen the public schema to accept repository ownership fields
  (rejected because internal persistence data is not public task metadata); drop
  work-session history (rejected because it hides valid owner-visible history).
- **Integration and steps:** reuse the canonical projection before initial
  Planner serialization and background sync. Standard-flow step delta is zero;
  no new command, modal, destination, or recovery step.
- **States and input:** desktop, 375 px mobile, keyboard, touch, focus, and reduced
  motion keep the existing controls and behavior. Empty history stays empty;
  loading and retryable errors retain the durable outbox and current notices.
  Read-only owners still pull history; rejected edits, rollback, deletion, and
  conflict Review remain server-authoritative. No storage reset or data deletion
  is part of recovery. Cancellation and focus return are unchanged because this
  repair adds no interaction.
- **Verification:** reproduce a nonempty repository row failing the strict sync
  response before the fix; cover initial Planner metadata and background pulls
  with working and terminal history, backlinks, dates, and absence of internal
  owner/client fields. Exercise the real sync route against disposable PostgreSQL
  with another owner isolated and read-only pulls allowed. Retain desktop/mobile
  sync, cross-tab, and offline recovery browser coverage; after the protected
  release, verify the affected production tab receives a successful task pull.

## User outcome and frequency

An authenticated Uredan user who has opened the planner online at least once can
continue creating, editing, completing, moving, reordering, and deleting tasks
without a network connection. Their work survives reloads and restarts on that
device and synchronizes automatically after reconnection.

Offline tolerance is continuous infrastructure, not a destination or setup
flow. Every task mutation uses it, but ordinary successful synchronization
should be invisible. Success means that the current task interaction completes
locally without waiting for the network, queued work is durable, and all of the
user's devices converge after the server accepts or explicitly rejects each
change.

First sign-in and the first planner bootstrap still require a network
connection. The server remains authoritative for authentication, ownership,
entitlement, rollover, validation, and final conflict outcomes.

## Existing journey and regression surface

The current planner is optimistic-online. Its standard task journeys are:

- Create: focus the inline composer, enter a title, and press Enter.
- Complete: activate the task's completion control.
- Edit: open the existing inspector and save an individual field inline.
- Change date: open the anchored date control and select a destination.
- Reorder or move: use the dedicated pointer, touch-hold, or keyboard handle.
- Delete: open task details, choose Delete, and accept the single named
  confirmation.

Offline sync adds zero steps to all six journeys. It does not add an offline
setup screen, per-day download action, top-level destination, recurring modal,
or duplicate task command. Existing focus restoration, Undo, keyboard and
touch parity, selected task context, and read-only controls remain unchanged.

The affected regression surface includes:

- the inline composer, task controls, date picker, drag handle, inspector, and
  deletion confirmation on desktop and compact layouts;
- optimistic rollback and late-response protection;
- arbitrary date navigation and Braindump availability;
- exact focus restoration after a move, delete, range change, or failed save;
- the entitlement boundary, timezone rollover, sign-out, and account switching;
- storage initialization, schema upgrades, eviction, and multi-tab access.

The investigation reviewed the current code, Playwright journeys, and approved
Chromium desktop and 375 px mobile screenshots. A live authenticated planner
was not used because this worktree does not contain a disposable authenticated
Neon environment; server behavior is covered through mock auth and disposable
PostgreSQL integration tests.

## Current pattern evidence

### Todoist

Todoist enables offline mode automatically after a user has signed in and
opened the app online. Edits synchronize automatically after reconnection. It
shows a warning only when synchronization fails and offers manual
synchronization from secondary account/settings surfaces.

This supports automatic preparation, automatic retry, and degraded-state-only
visibility. Uredan should improve on Todoist's support advice to manually copy
unsynced data by retaining rejected work in a built-in recovery record.

- [Use Todoist while offline](https://www.todoist.com/help/articles/use-todoist-while-offline-4rbaZw)
- [Troubleshoot syncing issues in Todoist](https://www.todoist.com/help/articles/troubleshoot-syncing-issues-in-todoist-d6dDzzpF)
- [Troubleshoot browser storage issues in Todoist](https://www.todoist.com/help/articles/troubleshoot-browser-storage-issues-in-todoist-TIOWbHDBy)

### Linear

Linear retains failed changes locally, retries after reconnection, and restores
the queue after restart. It reveals a pending count only when changes
accumulate or transmission is slow. Its documented last-writer behavior can
overwrite later work, so Uredan adopts its quiet pending-state pattern but not
raw whole-record last-write-wins merging.

- [Linear download, real-time sync, and offline mode](https://linear.app/docs/get-the-app)

### Notion

Notion exposes offline readiness and visibly disables unavailable behavior, but
its manual page-download model, browser limitation, and partial database
coverage are inappropriate for a small daily planner. Uredan makes the complete
owned task set and Braindump available automatically.

- [Use Notion pages offline](https://www.notion.com/help/use-pages-offline)

Research used current first-party public documentation. The products were not
opened in authenticated accounts, so undocumented visual placement,
screen-reader announcements, and conflict dialogs were not independently
exercised.

## Options and rejected alternatives

### Selected: automatic local-first planner with degraded-state notices

The browser database is the immediate planner read/write surface. Normal sync
has no persistent indicator. Offline, delayed, rejected, and unsafe-storage
states reuse the planner's existing notice region. A true unresolved conflict
may open one explicit Review dialog, because it is an exceptional decision
that cannot be resolved safely in the standard flow.

This option adds no normal-flow steps or permanent navigation and keeps task
commands at their current point of use.

### Rejected: manual offline preparation

Per-day or per-range downloads make users predict connectivity loss and make
Braindump coverage ambiguous. Uredan's task set is small enough to bootstrap
automatically.

### Rejected: permanently visible sync status

A constant “Synced” badge adds noise to a quiet planner, competes with the
trial banner, and does not help with routine decisions. Mobile header space is
already constrained at 375 px.

### Rejected: network-first with cached request responses

Caching authenticated task responses does not produce durable mutations,
idempotent replay, merging, or deletion propagation. Product records belong in
a user-partitioned browser database, not the service-worker response cache.

### Rejected for the MVP: a general CRDT or managed replication service

Uredan has scalar task fields and a small single-user domain. Semantic task
commands and server revisions are easier to explain and validate than a
document CRDT. A managed replication service remains a future option if the
domain expands enough to justify another operational dependency.

## Recommended integration and before/after steps

Before:

1. The user performs an existing task action.
2. React shows an optimistic change.
3. The browser waits for an HTTP mutation.
4. Success confirms the change; a network failure rolls it back.

After:

1. The user performs the same task action.
2. One browser transaction updates the local task and durable outbox.
3. Synchronization runs automatically with no healthy checking, pending-count,
   or recovered notification and no additional action.
4. A permanent server rejection preserves the attempted change and exposes
   Review without blocking unrelated planner work.

The normal-flow step delta is zero. Retry and Review appear only during
degraded recovery.

## State, responsive, accessibility, and data contract

### Visibility and copy

| State                            | Treatment                                                 |
| -------------------------------- | --------------------------------------------------------- |
| Synced                           | No persistent UI or announcement                          |
| Saving locally                   | No routine progress; retain input only if storage is slow |
| Offline without pending work     | Quiet “Offline” notice                                    |
| Offline with pending work        | “Offline · N changes saved on this device”                |
| Reconnected and syncing          | No notification; synchronize in the background            |
| Recovered                        | No notification                                           |
| Retryable server/network failure | Persistent amber notice with Retry                        |
| Permanent rejection or conflict  | Persistent “N changes need attention” with Review         |
| Browser storage failure          | Immediate alert; do not claim that work is safely saved   |

“Saved” means durable on this device. “Synced” means acknowledged by the
server. Rejected work is “Not synced,” never “Unsaved.”

The notice stays in normal document flow and never covers a composer, date
strip, inspector, or bottom navigation. Desktop and compact layouts use the
same existing notice position. There is no sync spinner under reduced motion.

### Input and focus

- Connectivity changes never move focus.
- Healthy checking, upload, queue decrement, and recovered transitions are not
  announced. The visible task projection already confirms the local action.
- Rejection and unsafe-storage failures use an alert.
- Retry and Review are keyboard reachable and have a 44 by 44 px effective
  touch target.
- Review uses the existing accessible dialog primitive only for an explicit
  conflict and returns focus to its trigger.
- Pointer, touch, and keyboard task commands all write the same semantic local
  mutation.

### Loading, empty, disabled, read-only, rollback, and destructive behavior

- Initial local hydration preserves the planner layout; it does not replace
  the page with a spinner.
- An empty local database is bootstrapped online, then empty task lists behave
  exactly as today.
- Offline availability does not override read-only entitlement. The client
  stops new mutations at the last known entitlement end instant.
- The server re-evaluates entitlement for every upload. Rejected work remains
  reviewable instead of disappearing.
- A failed local transaction rolls back the visible optimistic layer
  immediately because the change is not durable.
- A permanent server conflict rebases the task to server state while retaining
  the local command and recoverable values.
- Deletion remains one guarded action. A stale edit cannot resurrect a
  server-deleted task without an explicit restore.
- Sign-out with pending work first attempts sync. If it cannot safely finish,
  sign-out presents an explicit discard-or-cancel decision before local data
  is purged.

### Data ownership

The local database is partitioned by the validated session's user ID, but the
sync request never supplies an owner ID. Instead, the online page supplies an
opaque server-issued binding for that owner and login session. A same-origin
verification endpoint must install the exact owner-and-session activation
marker before a live replica opens. Account switching immediately quarantines
the previously active partition, and sign-in return URLs cannot jump directly
to the offline shell. The binding is omitted from the offline bootstrap, and
reconnecting the cached shell hard-loads the authenticated planner before
synchronization.

Sign-out and account deletion perform pending-work handling, product-data
clearing, and a cross-tab session-ending fence atomically. Late tab writes stay
blocked; an ambiguous sign-out response can remove the fence only after the
same current session is verified online. Task titles and notes are never logged
as sync diagnostics.

## Verification plan

- Unit-test local entity-plus-outbox atomicity, replay order, duplicate
  acknowledgement, conflict rebase, rank generation, and browser schema
  upgrades.
- Integration-test authenticated owner isolation, strict payload bounds,
  response loss after commit, receipt idempotency, cursor pagination without
  gaps, change tombstones, and exact entitlement rejection.
- Exercise create, edit, complete, move, reorder, and delete while offline,
  reload offline, reconnect, and verify convergence in Chromium and WebKit.
- Test two tabs and two devices for different-field edits, same-field edits,
  move/move, and delete/edit conflicts.
- Re-run the existing desktop and 375 px mobile standard flows, keyboard drag,
  touch-hold drag, date Undo, guarded deletion, inspector focus, read-only
  controls, reduced motion, and accessibility scans.
- Test timezone and daylight-saving rollover with queued title and placement
  changes.
- Test storage denial/quota failure, account switching, sign-out with pending
  work, old client schema versions, and recovery from a permanently rejected
  mutation.

## 2026-08-09 mutation-queue recovery addendum

### User outcome and frequency

Routine local task changes continue to add zero steps and synchronize quietly.
A transient server failure must leave the complete ordered queue durable and a
retry must resume from immutable mutation receipts without duplicating an
already committed effect. A permanent validation or conflict outcome settles
only that mutation and keeps later independent work moving.

### Existing journey and regression surface

The production journey and accepted external pattern evidence above still
apply exactly, so additional product research would not change this narrow
repair. The regression surface is the existing automatic and manual Retry path,
dependent create-then-edit batches, different-field stale edits, multi-tab
coordination, and the degraded-state notice. Entry, focus, completion,
cancellation, desktop, 375 px, keyboard, touch, and reduced-motion behavior do
not change. The standard-flow step delta remains zero.

### Options and rejected alternatives

- **Selected:** keep the semantic outbox and server-authoritative application
  capabilities, preserve the legacy constrained receipt classification while
  adding the exact protocol mutation kind additively, and add privacy-safe phase
  diagnostics plus focused integration coverage.
- **Rejected:** split every batch into one HTTP request per mutation. It hides
  the adapter defect, increases contention and rate-limit pressure, and does not
  improve correctness.
- **Rejected:** drop or skip the first failing mutation. It can silently lose
  user intent and violates ordered, recoverable synchronization.
- **Rejected:** log request bodies or task values. Titles, notes, label names,
  owner/session identifiers, scope tokens, and raw payloads are unnecessary for
  diagnosis and must remain out of logs.

### State, data contract, and verification

Loading, empty, disabled, read-only, rollback, destructive, and conflict states
retain the behavior above. A retryable server failure stays in the durable
outbox; the client never claims server acknowledgement until a receipt/result is
returned. Structured diagnostics record only request correlation, execution
phase, mutation index and kind, aggregate counts, duration, validation codes and
paths, and safe error classification. Existing and added tests together cover
dependent create-then-edit batches, an existing-task label assignment, rollback
on a failed mutation, receipt replay after a lost response, independent
permanent outcomes, and log redaction. The full desktop/mobile interaction
matrix is not repeated because this repair changes no rendered control or focus
behavior; the existing sync notice test and an authenticated production
readback cover the affected recovery journey.

## 2026-08-27 optimistic-concurrency closure addendum

### User outcome, existing journey, and current evidence

Issue #50 closes the remaining proof gap in the accepted sync journey; it does
not add another task command, destination, setup step, or permanent status. A
task change made in one open tab becomes visible in another without a reload or
focus move. Changes made on separate devices continue to converge through the
server revision and conflict contract above. The standard-flow step delta
remains zero.

The first-party product evidence was revalidated on 2026-08-27. Todoist still
documents automatic offline editing and reconnect synchronization, Linear still
documents durable local retries with a delayed pending-count treatment, and
Notion still documents explicit offline availability with bounded coverage.
Those current patterns continue to support quiet healthy sync and visible
degraded recovery. Uredan retains the earlier decision to avoid Linear's
documented last-writer overwrite behavior and Notion's manual preparation step.

### Options and rejected alternatives

- **Selected:** keep the existing shared IndexedDB projection and
  `BroadcastChannel` refresh for tabs, the bounded focus/online/visibility and
  30-second visible-page sync triggers for devices, and the existing Review
  dialog for an explicit server conflict. Add browser proof that a peer tab
  refreshes while retaining focus, and retain server/database tests as the
  authority for separate-device revision and owner-isolation behavior.
- **Rejected:** add a persistent “Synced” badge or foreground refresh action.
  This adds noise and a normal-flow step without improving correctness.
- **Rejected:** add a mock-only URL that turns the production sync protocol on
  in browser tests. It would create a second authentication/runtime contract
  and would not prove the owner-locked PostgreSQL path.

### State, responsive, accessibility, and data contract

Entry, completion, cancellation, keyboard, pointer, touch, reduced-motion,
loading, empty, disabled, read-only, rollback, destructive, and conflict
behavior remain as specified above. A peer refresh preserves keyed task-card
focus. A separate-device stale write returns structured changed fields and both
recoverable local and authoritative server values; it never accepts an owner ID
from the client. Healthy peer refresh has no announcement, while the existing
conflict notification and Review action remain the exceptional recovery entry.

### Verification plan

- Run the focused desktop browser journey with two open tabs. Rename a task in
  one tab, assert that the peer renders the new title without navigation or
  reload, and assert that the peer's focused task remains focused.
- Keep `planner-replica-coordination.test.ts` authoritative for shared-database
  refresh, owner-scoped Web Lock serialization, and session fences.
- Keep `planner-replica-sync.test.ts` authoritative for server rebase, local
  intent preservation, conflict retry, pending durability, and reconnect.
- Keep the live PostgreSQL sync route suite authoritative for immutable receipt
  replay, same-field conflict, delete/edit conflict, commit-ordered revisions,
  atomic multi-row pulls, owner isolation, and read-only pull access.
- Re-run the sync notice, active-page revalidation, route validation and
  privacy-safe telemetry tests, then the relevant architecture, MCP, lint,
  typecheck, and browser gates.
