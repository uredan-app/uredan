# Task draft and startup continuity UX impact

Status: implementation gate

Reviewed: 2026-08-09

Extends:
[Global Quick Add UX](./global-quick-add-ux.md),
[Offline sync UX](./offline-sync-ux.md), and
[ADR 0010](../adr/0010-offline-first-task-sync.md)

## User outcome and frequency

People can refresh or briefly leave an authenticated Uredan route without
losing an unfinished task title or the task options they have already chosen.
This applies to frequent inline capture in Braindump, Weekly Backlog, and
planned days, and to the app-global Quick Add surface on Planner, Tasks,
Settings, Import, and reminder routes.

Success means a same-session refresh restores the draft at its original
destination, successful submission or an explicit clear removes it, and app
startup reveals task content once without an intermediate status card or a
second list-level loading state.

## Existing journey and regression surface

Inline composers currently retain title, priority, planned time, List, due
date, and labels only in component memory. Quick Add retains title, List,
placement, due date and time, priority, planned time, and labels only while its
owning client remains mounted. Closing Quick Add preserves that memory, but a
refresh discards it. The shared planner replica already provides an
owner-and-session-bound IndexedDB partition and clears product data behind the
existing sign-out and account-deletion fence.

Planner route loading currently mounts `OfflinePlanner` as the Suspense
fallback. A device with a saved replica can therefore render cached tasks,
replace them with a new live Planner client whose local replica is not ready,
and then render the tasks again. The fallback also shows an interruptive
`Opening your saved planner` card before the ordinary app surface. Tasks route
loading has the same cached-client handoff and then replaces its route skeleton
with a different task-list loading state and a visible `Loading Braindump`
message.

The standard capture flow is still focus or open -> enter title and optional
properties -> submit. The step-count delta is zero. Adjacent regression
surfaces are destination isolation, idempotent retry, explicit clearing,
failed submission, account switching and sign-out, offline restore, browser
storage failure, desktop and mobile loading geometry, focus, reduced motion,
and the existing service-worker offline Planner fallback.

## Current pattern evidence

The accepted Global Quick Add research already establishes title-first
capture, complete draft retention after failure, explicit `Clear draft`, and
no navigation or extra confirmation. The accepted Offline sync research
already establishes the owner-and-session-bound IndexedDB replica, immediate
local recovery after hydration, account-switch quarantine, atomic sign-out
clearing, and an app-shaped initial hydration state instead of a spinner.
Those exact patterns were revalidated against the current `TaskComposer`,
`QuickAddPanel`, `PlannerClient`, `TasksClient`, route loading components, and
replica session fence on 2026-08-09.

This is a narrow recovery and loading correction, not a new workflow or
information-architecture decision. Additional competitor research would not
change the accepted insertion point, controls, or standard-flow steps, so the
existing Uredan evidence remains the more direct basis.

## Options and rejected alternatives

1. Store drafts in unpartitioned `localStorage`. Rejected because task content
   could outlive the validated account session and bypass the replica's
   account-switch and sign-out fence.
2. Keep rendering the cached Planner as the live route fallback. Rejected
   because two separately mounted Planner clients cannot hand off task and
   focus state without the observed content reversal.
3. Remove skeletons and show an empty Planner while data hydrates. Rejected
   because an empty destination would falsely imply that tasks disappeared.
4. Persist serializable creation fields in the active replica partition and
   use one route-shaped skeleton until the owning client is ready. Selected
   because it adds no control or step, reuses the existing privacy boundary,
   and gives loading one stable geometry.

## Recommended integration and before/after steps

Each contextual destination owns one draft key. Braindump uses the same key on
Planner and Tasks; every planned day and Weekly Backlog keeps an independent
key. Quick Add uses one app-global key so its draft follows the authenticated
user between routes. Persist title and every serializable option after each
change together with any retry idempotency keys. Restore only after the active
owner/session replica is validated. A late storage read never overwrites text
entered since the page mounted.

Successful authoritative creation clears the matching draft. Escape in an
inline composer, `Clear draft` in Quick Add, sign-out, and account deletion are
explicit discard paths. Closing Quick Add, navigating between authenticated
routes, an ordinary reload, a failed submit, and a transient network failure
preserve the draft. Local file and clipboard attachment blobs remain scoped to
the current document: browsers cannot safely recreate a prior file selection,
so refresh restores the title and options but not unsubmitted binary content.

Planner and Tasks route fallbacks render their normal route hierarchy as one
reduced-motion-safe skeleton. They never mount a second cached route client.
The offline service-worker document still opens the validated local Planner,
but its brief IndexedDB read uses the same Planner skeleton rather than an
interstitial status card. The live client does not replace that skeleton with
another visible loading message; it reveals loaded content or the contextual
error state once.

Before and after, ordinary capture has the same steps. Refresh recovery changes
from re-entering every value to zero recovery steps.

## State, responsive, accessibility, and data contract

- Empty drafts create no durable record. Metadata-dependent controls restore
  beside their current List and label options without delaying the title.
- A storage write failure keeps the live form values and shows a quiet inline
  warning to keep the page open or copy the draft. It never claims durability.
- Read-only and disabled composers may display a restored draft but cannot
  submit until the existing entitlement allows it. Draft recovery grants no
  write authority.
- Failed and in-flight submission keep the complete durable draft and its
  idempotency keys. Only authoritative success clears it, preventing a refresh
  after an ambiguous response from creating a duplicate task.
- Desktop, 375 px mobile, keyboard, touch, focus return, reduced motion, and
  software-keyboard behavior retain their current controls and step counts.
  Skeleton motion is removed under reduced motion.
- Drafts are presentation-only browser state. Browser and MCP task-creation
  capabilities, ownership predicates, entitlement checks, task schemas, and
  server authority do not change.
- Sign-out and account deletion clear drafts inside the same replica metadata
  transaction and session fence as the existing product partition. Another
  owner or session cannot load or update them.
- Attachment files are not serialized or logged. Draft titles and option
  values are not emitted to diagnostics.

## Verification plan

- Unit-test replica draft read/write/delete, same-session access, different
  owner/session rejection, sign-out clearing, malformed-record filtering, and
  late-load protection for newly typed input.
- Add shared component interaction coverage for controlled contextual and
  Quick Add drafts, option restoration, explicit clearing, pending submit,
  failed submit, idempotency-key reuse, storage warning, and reduced motion.
- End-to-end test Planner Braindump, a planned day, and global Quick Add with
  title plus options across reload; verify independent destination drafts,
  successful clear, explicit clear, failed submission retention, and route
  navigation at desktop and 375 px.
- Assert the live Planner and Tasks startup sequences never render saved tasks,
  remove them for another loading state, and add them again. Route loading must
  contain no `Opening your saved planner` copy and no visible nested
  `Loading tasks` or `Loading Braindump` phase.
- Re-run contextual creation, Quick Add from non-Planner routes, offline
  Planner restore, account switching, sign-out, read-only behavior,
  accessibility, formatting, architecture, MCP parity, lint, typecheck,
  focused Playwright, and the relevant product and Storybook builds.

## Narrow follow-up: restore Today alignment after replica startup

Reviewed: 2026-08-11

### User outcome and frequency

A desktop user opening or refreshing Planner should begin with Today as the
first visible day after the pinned Braindump rail. This occurs on every desktop
Planner startup. Success retains the accepted 12 px inset without requiring the
user to activate **This week** or horizontally scroll past the current week's
Backlog.

### Existing journey and regression surface

The replica startup skeleton now precedes the complete Planner. The existing
Today alignment layout effect runs while that skeleton is mounted, finds no
planner scroller, and does not run again when replica startup reveals the
Planner because readiness is absent from its dependencies. The scroller stays
at its default leading offset, so the complete range-start Backlog is visible
before Today.

The standard flow remains open or refresh Planner -> use Today, with a step
delta of zero. Adjacent regressions are the stable startup skeleton, desktop
Braindump collapsed and expanded states, the complete range-start Backlog,
earlier mounted days, seven-day navigation, range recycling, mobile's selected
day, focus, reduced motion, read-only state, and offline replica recovery.

### Current pattern evidence

[ADR 0016](../adr/0016-continuous-desktop-planner.md) and the current product UI
guidelines already require initial desktop Planner entry and the centered Today
control to align Today 12 px inside the visible rail edge. The startup
continuity decision in this document requires one route-shaped skeleton until
the replica is ready. This is a narrow lifecycle correction between those two
accepted patterns, so additional external-product research would not change the
interaction or information hierarchy.

### Options and rejected alternatives

1. Leave Backlog first and rely on **This week** for recovery. Rejected because
   it adds a recurring correction step and contradicts the accepted Today
   anchor.
2. Remove or relocate the complete range-start Backlog. Rejected because it
   changes accepted week-level placement and Backlog access.
3. Remove the startup skeleton. Rejected because it can expose false empty or
   reversing task content while the owner/session replica initializes.
4. Re-run the existing layout alignment when replica startup reveals the real
   Planner. Chosen because it restores the accepted position without changing
   any surface, task placement, focus, or data contract.

### Recommended integration and before/after steps

Keep the pending Today target while the skeleton is mounted. When replica
startup becomes ready and the planner scroller exists, run the existing
alignment once and consume that target. Ordinary capture, Backlog use, week
navigation, and Today recovery retain their current controls and step counts.

### State, responsive, accessibility, and data contract

- Desktop aligns Today after fresh entry and refresh with Braindump expanded or
  collapsed; mounted Backlog and earlier days remain just outside the visible
  leading edge.
- Mobile keeps its selected-day alignment and fixed Backlog segment; touch,
  keyboard, focus order, and focus location do not change.
- Loading retains one stable skeleton. Empty, error, disabled, read-only,
  rollback, destructive, and reduced-motion behavior is unchanged because the
  correction only sets the existing horizontal presentation offset after
  readiness.
- Task placement, `backlog_week_start`, replica persistence, ownership,
  entitlement, browser capabilities, and MCP schemas do not change.

### Verification plan

- Extend the desktop Planner browser reference to verify the 12 px Today inset
  after initial replica startup and after `page.reload()`.
- Retain coverage for the complete current-week Backlog, earlier mounted days,
  centered Today recovery, Braindump collapse, seven-day navigation, range
  recycling, and mobile's independent selected-day behavior.
- Run formatting, architecture, MCP parity, lint, typecheck, focused Planner
  Chromium coverage, and the app build.

## Narrow follow-up: keep Planner range refresh visually quiet

Reviewed: 2026-08-12

### User outcome and frequency

People should keep reading and using the Planner without task rows moving when
its active date range refreshes. Range refresh runs during ordinary Planner use,
including range navigation and server reconciliation. Success means loading adds
no visible row or copy above the task stack and changes no column geometry.

### Existing journey and regression surface

Planner day and weekly Backlog columns currently replace their task stack with
visible `Loading tasks` or `Loading backlog` copy while a previously unloaded
part of the range resolves. That temporary row changes the list position before
disappearing. The standard flow remains open or navigate Planner -> read or act
on tasks, with a step delta of zero. The regression surface is day and Backlog
range loading, retained task projections, disabled placement controls, focus,
mobile and desktop geometry, contextual failures, and assistive loading state.

### Current pattern evidence

This document already requires the live Planner to reveal content without a
second visible list-level loading phase. The product UI guidelines also require
current application content to remain mounted after initial load and reserve
visible feedback for actionable failures. The Tasks library already keeps its
rows in place during a background refresh. This is a narrow correction to that
accepted pattern, so external workflow research would not change the decision.

### Options and rejected alternatives

1. Keep the loading row but reserve permanent space for it. Rejected because it
   leaves routine synchronization competing with the user's tasks.
2. Replace the row with a spinner or skeleton. Rejected because it still makes
   background work visible and can replace confirmed task content.
3. Keep the existing column geometry and task projection visually unchanged,
   expose only the existing non-visual busy state, and render contextual copy
   only if loading fails. Selected because it removes the distraction without
   hiding recovery.

### Recommended integration and before/after steps

Day and weekly Backlog range loading adds no visible content. Existing tasks,
headers, totals, and focus remain where they were; unavailable mutation controls
retain their current disabled boundary until the range is authoritative. A
failed unresolved range still shows its existing inline error and retry guidance.
Initial route loading keeps the one route-shaped Planner skeleton.

### State, responsive, accessibility, and data contract

- Desktop, 375 px mobile, keyboard, touch, focus, and reduced-motion behavior
  keep the same controls and geometry. Loading moves no focus.
- Empty unresolved ranges do not show a false empty-state message. Loaded empty
  ranges retain their ordinary empty treatment.
- Error feedback remains visible and announced; read-only, rollback,
  destructive, and disabled behavior is unchanged.
- The range keeps its existing `aria-busy` state while unresolved, without a
  duplicate live-region announcement for routine loading.
- Task data, replica synchronization, ownership, entitlement, browser and MCP
  capabilities, and server authority do not change.

### Verification plan

- Unit-test that unresolved loading produces no visible range message while an
  unresolved failure retains the correct day or Backlog error.
- Assert no visible `Loading tasks` or `Loading backlog` copy remains in the
  Planner implementation, while route skeleton and contextual failure copy stay.
- Run focused Planner unit and Chromium coverage plus formatting, architecture,
  MCP parity, lint, typecheck, and the app build.

## 2026-08-13 shell-first Braindump startup follow-up

### User outcome, journey, and existing evidence

Opening an authenticated product route prioritizes usable structure: the
persistent shell renders first, Braindump capture becomes available second,
and task-library or Planner server reconciliation starts only after the local
replica is ready. This affects every cold open and refresh. Success means a
user can begin typing into the owner/session-bound Braindump draft while the
remaining task data is unresolved, without seeing false empty content or a
second task store.

ADR 0025 already requires a persistent shell and immediate IndexedDB projection;
this document already requires one stable loading geometry and late-read draft
protection. Current code was revalidated on 2026-08-13: Planner waits for a
server task range and then for replica sync before revealing its client, while
Tasks hides its complete client until both the selected task view and
Braindump network reads resolve. This is a lifecycle correction to the exact
accepted flow, so more external workflow research would not alter the order.

### Options and decision

1. Put a second unpartitioned composer into route loading files. Rejected
   because it cannot safely identify the owner/session or share the durable
   draft and outbox.
2. Keep the full skeleton until every read resolves. Rejected because it makes
   capture depend on unrelated task-library latency.
3. Render false empty Planner/Tasks lists immediately. Rejected because empty
   is a data conclusion, not a loading state.
4. Load only validated shell/session context on the server, initialize the
   canonical owner/session replica, reveal the existing Braindump composer,
   then start server reconciliation while the remaining route retains its
   shaped loading state. Selected because it preserves one replica, one draft,
   one composer, and server authority.

### Before/after, state, and accessibility

Before: shell -> full route skeleton -> server task read -> replica sync ->
Braindump. After: shell -> local replica and existing Braindump composer ->
background server task read -> reconciled Planner/Tasks. The capture step count
remains one focus plus typing; waiting is removed.

- Typing before draft hydration wins over a late stored read. Submission waits
  for the canonical local replica transaction and never claims success before
  durability. Storage failure keeps the draft visible with existing recovery.
- Cached Braindump rows may appear with the composer as soon as the replica is
  initialized. Unresolved Planner or Tasks data keeps its route-shaped loading
  treatment; no false empty message or focus movement appears.
- Shell navigation, desktop Braindump toggle, mobile Braindump destination,
  keyboard focus, 44 px touch targets, safe areas, read-only authority,
  offline lease, reduced motion, sign-out fencing, and errors retain their
  existing contracts.
- The server still validates the session, owner, entitlement, and sync scope
  before activating the replica. Task reconciliation remains background work;
  no new browser queue, database schema, capability, or MCP semantic is added.

### Verification plan

- Route-test that Planner requests shell context without a blocking task-range
  read and begins sync only after local initialization exposes Braindump.
- Browser-delay Planner and Tasks task endpoints; assert the persistent header
  appears, then the existing Braindump composer accepts and preserves typing,
  while the remaining data region stays loading and later reconciles once.
- Cover desktop and 375 px mobile, fresh and cached replica, offline, storage
  error, read-only, reload, keyboard focus, no content reversal, and no visible
  nested `Loading Braindump` message.
- Run formatting, architecture, MCP, lint, typecheck, focused unit and browser
  tests, Storybook where shared surfaces change, and the app build.
