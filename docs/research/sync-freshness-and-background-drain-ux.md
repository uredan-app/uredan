# Sync freshness and background drain UX impact

Status: design gate for
[ADR 0057](../adr/0057-sync-change-notification-and-background-drain.md),
accepted 2026-11-28

Reviewed: 2026-11-08

Backlog item: LF-33.

Implementation note (2026-11-28): the leader tab of decision A.1 shipped with LF-30 at today's
fixed 30-second cadence. Its visible details and verification are in the
[local-first shell amendment](./local-first-authenticated-shell-ux.md#amendment-replica-cost-one-sync-leader-and-atomic-commands-2026-11-28).

## User outcome and frequency

- **Fresher remote changes.** While Uredan is visible, a change from another
  device or an MCP client appears sooner. Within about 15 seconds when
  something is actively editing elsewhere, and within 30 to 60 seconds
  otherwise.
- **Draining without a tab.** On Chromium browsers, changes made offline upload
  after the connection returns even if every Uredan tab was closed. The next
  open then shows no pending count.

Both are continuous infrastructure with no control or destination. Success:
the owner never sees new chrome, notifications, or prompts, and other devices
converge sooner.

## Existing journey and regression surface

Traced in code on 2026-11-08. Each visible tab polls every 30 seconds and syncs
on focus, visibility, `online`, and after a local command. The service worker
has no sync code. The existing sync activity glyph (ADR 0010, 2026-10-03
amendment) shows healthy transient activity. The recovery notice shows only
offline, delayed, rejected, conflicted, unsafe-storage, and update states.

Adjacent behavior that must not regress:

- healthy-state silence;
- the sync activity glyph and inspector;
- backoff and `Retry-After`;
- the offline notice count;
- sign-out with pending work and the session fence;
- account switching;
- reminder notifications;
- the offline shells.

## Current pattern evidence

Accepted Uredan research governs:

- [offline sync UX](./offline-sync-ux.md) keeps healthy sync invisible;
- [sync activity UX](./sync-activity-ux.md) defines the transient glyph;
- [docs/pwa.md](../pwa.md) keeps push copy generic and limits the worker.

The platform evidence reviewed on 2026-11-08 is in ADR 0057's context: Vercel
duration and Fluid compute, WebSockets beta, Neon pooling, the Background Sync
API, and Web Push `userVisibleOnly`. Linear's documentation says changes sync
in real time and retry after restarts. Uredan stays poll-based for now, because
its infrastructure has no pub/sub store. This changes no interaction, so
further product research would not change it.

## Options and rejected alternatives

- **Selected:** adaptive leader-tab polling, plus Chromium Background Sync
  gated by session verification.
- **Rejected: a Web Push tickle.** Every push must show a notification, so
  routine sync would interrupt the owner.
- **Rejected for now: SSE, long polling, and WebSockets.** See ADR 0057. None
  of them adds UI, so choosing them later changes no UX decision.
- **Rejected: a "sync now" button or a background-sync setting.** It adds a
  control for something the owner should not need to manage.

## Recommended integration and before/after steps

There are no steps before or after: the standard flow's step delta is zero.
The only visible differences are timing:

- Remote edits appear sooner while visible.
- The offline notice count reaches zero on its own after reconnection on
  Chromium, even if all tabs were closed.

## State, responsive, accessibility, and data contract

- **Healthy.** No new UI or announcement. The activity glyph may appear more
  often during 15-second bursts, within its existing transient rules.
- **Offline.** Unchanged notice. On Chromium the queued work may finish before
  the next open, and then nothing is shown.
- **Errors.** A background drain that stops because of a session mismatch,
  fence, newer projection, or permanent rejection leaves the outbox. The next
  page shows the existing notice or Review. The service worker never shows a
  notification for sync.
- **Sign-out and account switch.** The worker checks the fence before every
  write and verifies the session before uploading, so a signed-out or switched
  account is never uploaded for. Sign-out copy is unchanged.
- **Keyboard, touch, focus, narrow viewport, reduced motion, read-only,
  loading, empty, destructive.** Not applicable. Nothing is rendered, and
  entitlement stays server-authoritative.

## Verification plan

- **Unit:** cadence selection (burst, normal, idle, hidden); leader election
  hand-off when the leader tab closes; tag registration conditions.
- **Service-worker tests:** run against the bundled worker:
  - lock contention with an open tab;
  - fence present;
  - inactive activation;
  - newer projection version;
  - `/api/sync/session` 401 and owner mismatch;
  - the batch and time cap with a retry request;
  - no `showNotification` call on any path.
- **Playwright, Chromium, live mode:** queue changes offline, close every tab,
  restore the network, wait for the sync event, then open the app and confirm
  no pending count and server state. Repeat with a signed-out cookie and
  confirm nothing uploaded. WebKit and Firefox confirm that registration is
  skipped and the foreground path still drains.
- **Regression:** sync activity glyph, recovery notice, sign-out, account
  switch, reminder push, and offline shell suites.

## Amendment: adaptive cadence ships (2026-12-07)

Reviewed: 2026-12-07

ADR 0057 decision A.3, rollout step 2. The leader tab (LF-30) and the empty-pull fast path
(LF-31) are merged, so the fixed 30-second interval becomes adaptive. The implementation
contract is in
[Offline Planner replica modules](../offline-planner-replica.md#adaptive-sync-cadence-adr-0057-a3).
It adds no control, step, modal, destination, copy, or announcement, and the storage and
protocol are unchanged.

### User outcome and frequency

While Uredan is visible, a change made by another device or an MCP client appears within about
15 seconds while that source keeps editing, and within 30 seconds otherwise. A visible tab that
nobody has touched for ten minutes polls every 60 seconds instead of 30. This affects every
visible session continuously.

### Existing journey and regression surface

Traced in `sync-cadence.ts`, `replica.ts`, and `sync-leader.ts` on 2026-12-07. Each visible tab
ticked every 30 seconds; the leader dropped a tick within 24 seconds of its last sync. Focus,
visibility, `online`, `offline`, and local commands synced at once. Backoff and `Retry-After`
deferred automatic syncs. Nothing about those triggers changes.

Adjacent behavior that must not regress, unchanged from this brief: healthy-state silence, the
sync activity glyph and details, backoff and `Retry-After`, the offline notice, sign-out and the
session fence, account switching, and the offline shells.

### Current pattern evidence

This brief's accepted evidence still governs; this is the exact interaction it decided (timing
only, no surface). External products would not change a polling interval that has no UI.

### Options and rejected alternatives

- **Selected:** each tab keeps the same cadence state. Tabs share input and the leader shares
  the remote changes it applies over the replica's coordination channel; every visible tab
  paces its ticks by that state, and the leader drops a tick within 80 percent of the current
  interval after its last sync.
- **Rejected: every visible tab ticks every 15 seconds and only the leader decides.** It works,
  but forwards up to four no-op requests per tab each minute and makes the sync activity of
  follower tabs flicker more often.
- **Rejected: idle from the leader's own input only.** The leader may be a background tab while
  the owner works in another, which would wrongly slow the cadence to 60 seconds.
- **Rejected: sharing timestamps in `localStorage`.** It writes to disk on input and compares
  wall clocks across tabs. Channel messages carry no time and are stamped on arrival.

### Recommended integration and before/after steps

The standard-flow step delta is zero.

| Situation                                                         | Before  | After                      |
| ----------------------------------------------------------------- | ------- | -------------------------- |
| Visible, owner active, nothing editing elsewhere                  | 30 s    | 30 s                       |
| Visible, a pull applied a change this device did not make (2 min) | 30 s    | 15 s                       |
| Visible, no input in any tab for 10 minutes                       | 30 s    | 60 s                       |
| Visible and idle, but something is editing elsewhere              | 30 s    | 15 s                       |
| Visible and idle, but a change still waits to upload              | 30 s    | 30 s                       |
| Every tab hidden                                                  | none    | none                       |
| Focus, visibility regained, `online`, `offline`, a local command  | at once | at once                    |
| Backoff or `Retry-After` active                                   | waits   | waits (overrides interval) |

### State, responsive, accessibility, and data contract

- **Input** is a pointer press or move, a key press, a wheel or touch start, focus, or a
  return to the tab. Listeners are passive and capture-phase; a tab shares input at most every
  30 seconds. Opening a tab counts as input.
- **Remote change** means a pulled task change that is newer than the server row this device
  already held, at a revision none of the same sync's uploads was applied at. An online command
  whose result carries the task's new version (a full task result, checklist edits, or label
  assignment) writes it into that row first, so its echo is not remote. A snapshot page (cursor
  null or "0") never counts. Entity changes (Lists, labels, saved views, preferences, Trash) never count:
  online entity commands do not write their result into the replica, so this device's own edit
  could not be told apart. A task trashed or moved elsewhere still arrives as a task change. A
  remote edit that the server collapses into this device's own later change on the same task is
  not seen; the next remote edit is.
- **Healthy:** no new UI. The activity glyph may appear every 15 seconds during a burst, within
  its existing transient rules.
- **Errors, offline, read-only, sign-out, account switch:** unchanged. A cadence message carries
  no task, owner, or time data, and a purged or closed replica stops its schedule.
- **Keyboard, touch, focus, narrow viewport, reduced motion, loading, empty, destructive:** not
  applicable. Nothing is rendered.
- **Rollback:** `PLANNER_SYNC_ADAPTIVE_CADENCE = false` in `sync-cadence.ts` restores the fixed
  30 seconds in every tab and the leader. A replica takes the value as its `adaptiveSyncCadence`
  option, which tests set directly.
- **Known gaps (follow-up):** this device's own reminder and recurrence edits, and a label
  rename, recolour, or delete, still count as remote changes. The reminder and recurrence
  endpoints do not return the task's new version, so the replica cannot record it, and a label
  change bumps every task carrying the label without the new versions reaching the replica. Each
  such edit costs up to two minutes of 15-second polling, never a missed change. The follow-up
  has those endpoints return the task version and the client write it back.
- **Known gap (follow-up):** a tab opened during a burst starts at 30 seconds until the next
  remote change, because cadence messages are not replayed to a joining tab. Only a follower's
  timer is affected; the leader that saw the change keeps 15 seconds, and freshness is never
  worse than the steady interval.
- **Server cost:** at most four polls a minute from one browser during a burst, against the
  240-per-minute pull limit (decision B3); an up-to-date poll stays on the fast path.

### Verification

- **Unit (`planner-replica-cadence.test.ts`):** interval selection for burst, steady, idle,
  idle-with-burst, and rollback; own-upload echoes, own online-command echoes, entity changes, and
  snapshots are not remote, while a newer version after an online command is; a replica with
  adaptive cadence off keeps a fixed 30 seconds after a remote change and after idling; input sharing
  throttle and arrival stamping; tick pacing with re-arming on a burst and on input after idle;
  every input kind; triggers and cleanup; the leader's 15-second polling after a remote change
  and its return to 30 seconds; `Retry-After` overriding a burst; a follower paced by its
  leader's remote changes; follower input keeping an idle leader at 30 seconds.
- **Unit (`rate-limit.test.ts`):** the pull policy admits 240 costly pulls per owner each minute,
  apart from uploads and other owners.
- **Regression:** the replica sync, sync faults, coordination, and leader suites, and
  `use-planner-session.test.ts`.
- **Playwright, Chromium, one worker:** `sync-leader-tabs.spec.ts`, `sync-activity.spec.ts`, and
  the smoke suite.

## Amendment: Background Sync ships switched off (2026-12-08)

Track F's third change ships decision B2 behind
`PLANNER_BACKGROUND_SYNC_ENABLED = false`, so nothing a user sees changes
until the rollout flips it.

- **Outcome when on.** On Chromium, a change made offline reaches the server
  after reconnection even if every Uredan tab closed first. Other devices and
  MCP clients see it sooner, and the durability warning clears sooner.
- **Journey and insertion point.** No new step, control, or message. The page
  registers the one-shot tag only while queued changes are stuck offline or
  after a failed sync; the existing offline and sync-error states are
  unchanged. When the owner next opens Uredan, the queue is already empty, or
  the tab uploads the rest as before.
- **States.** No notification, badge, toast, or sound is ever shown, so
  ADR 0010's silent healthy sync holds. A rejected session, a session-ending
  fence, an account switch, or another build's projection leaves the queue for
  the next page, which shows its usual state. Conflicts stay for the owner to
  review in the existing queue review. Safari and Firefox have no Background
  Sync and keep today's behavior, including the durability warning.
- **Rejected for this change.** Holding the leader lock during a drain: a tab
  opened meanwhile would follow a leader that never answers. Running when a
  tab leads: that tab already uploads. Recording the server's rejection from
  the worker: the next page verifies again and decides, as today.
- **Rollback.** Turn the constant off; the next build has no `sync` handler.
- **Verification.** Unit tests cover every guard and outcome against a real
  replica database and against the built worker with the switch on; e2e is not
  possible while the switch is off and is part of enabling it.

## Amendment: drain hardening before the switch flips (2026-12-10)

The #804 review found gaps that must close before
`PLANNER_BACKGROUND_SYNC_ENABLED` is turned on. The switch stays off, so
nothing a user sees changes yet.

- **A tab that opens during a drain.** The drain holds the owner's sync lock
  for its whole run, and stops before its next request once a tab leads. The
  tab's first sync waits until the drain's current request ends. A hung
  request is aborted at the run's 30-second deadline, or 10 seconds after it
  started if that is later, so the wait is 40 seconds at most from the start
  of the drain. That tab shows its usual syncing state meanwhile.
- **Registration.** The page registers the tag again on each stuck phase, and
  when it is hidden or unloaded with changes queued, whatever the phase. A tag
  the browser fired while a tab was still open (the drain answers `busy` and
  rejects, so the browser retries) is therefore not lost when that tab then
  closes. A repeat registration coalesces, so this adds no requests and no UI.
- **Pull cost.** A drain sends a request only while a change is uploadable, so
  a run never refreshes data for its own sake, as decision B2 requires.
- **Rejected.** Registering on every pending-count change, which adds nothing
  the hide and unload registration doesn't already cover. Loading the drain
  from a separate script on demand, which a service worker cannot do after
  installation; the bundle is cut instead (see `docs/pwa.md`).
- **Verification.** Unit tests cover a tab opening mid-drain, hung request and
  session aborts, upload-only runs, a projection upgraded mid-drain, and the
  registration hook. e2e remains part of enabling the switch.
