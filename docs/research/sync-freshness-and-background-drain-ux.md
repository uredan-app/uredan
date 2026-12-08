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
