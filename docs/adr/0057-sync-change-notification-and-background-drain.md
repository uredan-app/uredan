# ADR 0057: Sync change notification and background outbox drain

- Status: Accepted
- Date: 2026-11-08 (proposed); accepted 2026-11-28
- Extends: [ADR 0010](./0010-offline-first-task-sync.md)
- Related:
  [ADR 0025 (reminder delivery)](./0025-reminder-delivery-production-rollout.md),
  [ADR 0044 (telemetry)](./0044-privacy-safe-operational-telemetry.md), and
  [ADR 0055](./0055-multi-entity-offline-replica-and-outbox.md)
- Backlog items: LF-33, with LF-30, LF-31, and LF-42
- UX brief:
  [Sync freshness and background drain](../research/sync-freshness-and-background-drain-ux.md)

Decision B2 partially amends ADR 0010's rule that reconnection hard-loads the
authenticated planner before any upload. The owner accepted it on
2026-11-28. The accepted decisions are listed at the end.

## Context

- **Freshness.** Each visible tab polls `/api/sync` every 30 seconds, and syncs
  again on focus, visibility, `online`, and after a local command
  (`apps/app/src/components/planner/use-planner-session.ts`). A change made on
  another device, or by an MCP client, therefore appears after up to 30 seconds
  while Uredan is visible. With several tabs open, every tab pulls (LF-30).
  Pull-only requests are not rate-limited, and each pull currently runs owner
  reconciliation (LF-31).
- **Draining.** The outbox drains only while a tab is open. ADR 0010 calls
  Background Sync a progressive enhancement and says tabs do not run redundant
  syncs. Neither is built (LF-42). `docs/pwa.md` keeps background task sync out
  of the MVP "until explicitly scoped".
- **Service worker.** `apps/app/public/sw.js` is a hand-written static file. It
  caches the offline shells, deduplicates reminder pushes, and has no `sync`
  handler, session logic, or replica access.
- **Session binding.** A sync request needs the cookie session and the
  owner-and-session HMAC scope token. The token has no expiry. It is
  server-rendered into the page, held in memory for sync, and also persisted in
  replica metadata as `sessionBinding` and `activeSessionBinding`, which
  `/api/sync/session` verifies at activation. ADR 0010 requires a fresh
  authenticated page before any upload from a reconnecting offline shell.
- **Platform limits** (reviewed 2026-11-08):
  - Vercel Functions run on Fluid compute by default. The maximum duration is
    300 seconds by default, and up to 800 seconds on Pro. Every SSE stream,
    long poll, or WebSocket ends at that limit and must reconnect.
  - Provisioned memory is billed for an instance's whole lifetime, while CPU is
    billed only while code runs. Instances share no memory, so fanning a change
    out to the connections on other instances needs an external pub/sub store.
    Vercel's guide recommends Redis.
  - WebSockets on Vercel are in public beta. The app is deployed only in
    `iad1`.
  - Neon's pooled connections do not support `LISTEN`/`NOTIFY`; that needs a
    direct connection.
  - Uredan's push subscriptions use `userVisibleOnly: true`, so every push must
    show a notification. Push payloads must stay generic (ADR 0025, reminder
    delivery). Subscriptions exist only for owners who turned on reminders.
  - Background Sync is a Chromium-only API. A page can register it only while
    a window is open. It fires when connectivity returns, even after the tab
    closes, with a capped run time and browser-managed retries.

## Decision

### A. Change notification: adaptive polling, no push channel

Keep pull-based convergence as the only notification mechanism, and make it
cheaper and faster:

1. **One leader tab polls.** Each browser elects one leader tab per owner with
   a Web Lock. Only the leader polls, and it broadcasts results to the other
   tabs over the existing replica BroadcastChannel. This is LF-30, which the
   client-cost work owns. A command in any tab still syncs immediately.
2. **A cheap empty pull.** A pull whose cursor and anchor match the owner head
   returns at once, without reconciliation or task reads. This is LF-31's
   head-revision fast path, which the server-cost work owns. Pull-only
   requests get a Postgres-backed rate limit of 240 per minute per owner,
   the limit that shipped in PR #769. That
   is well above the cadence below, so it stops runaway loops without limiting
   ordinary use.
3. **Adaptive cadence** while the leader tab is visible:
   - **15 seconds** for two minutes after a pull applies a change this device
     did not make. This catches an MCP client or another device actively
     editing.
   - **30 seconds** otherwise. This is today's interval.
   - **60 seconds** after ten minutes without input in any tab.
   - **None** while hidden, as today.

   Focus, visibility, `online`, and local commands still sync at once. Backoff
   and `Retry-After` from ADR 0010's 2026-11-07 amendment still override every
   interval.

Server push was rejected for now:

- **SSE.** Each stream holds a function instance's memory for up to 300
  seconds, then reconnects. A stream has no change signal to wait on: without a
  pub/sub store it must query the database every few seconds, which costs more
  than the client poll it replaces, and `LISTEN` needs a direct connection
  that Neon's pooler does not provide.
- **Long polling.** It has the same waiting problem as SSE, with more
  reconnects.
- **WebSockets.** In beta on Vercel, with the same fan-out problem.
- **Web Push tickle.** `userVisibleOnly` means every tickle shows a
  notification. Browsers penalize or revoke subscriptions that push without
  one. Only owners with reminders on have a subscription. A visible "Uredan
  updated" notification for routine sync would break ADR 0010's silent healthy
  state.

**Revisit trigger.** If Uredan accepts a pub/sub dependency for another
reason, or live MCP updates become a product requirement, SSE for the visible
leader tab becomes reasonable. One subscriber per function instance would fan
out to that instance's streams, with a 270-second stream lifetime and polling
as the fallback. That would be a new ADR.

### B. Background drain: Chromium Background Sync with session verification

Use one-shot Background Sync, where supported, to drain the outbox after the
last tab closes. It never pulls without pending work, never shows a
notification, and never uploads attachments (ADR 0056).

- **Registration.** While a window is open, the replica registers the tag
  `uredan-outbox` after a local command leaves work queued while offline, and
  after a sync that ends with queued work and a retryable error. Unsupported
  browsers skip it silently.
- **Service worker guards.** On the `sync` event the worker:
  1. takes the owner's existing sync Web Lock without waiting; if a tab holds
     it, the tab is syncing and the event ends;
  2. reads the active-owner and session-activation markers, and stops if the
     session-ending fence is present, the activation is not active, or the
     stored `taskProjectionVersion` is newer than the worker's build;
  3. verifies the stored binding with `/api/sync/session` against the current
     cookie session, exactly as a page activation does. It stops if the
     response is 401 or 403, or if the owner or session does not match;
  4. runs the same sync engine the tabs use, with the stored scope token. It
     uploads outbox batches and applies results and changes to the replica
     under the usual session-fence check before every write;
  5. stops after 30 seconds or five batches. Remaining work rejects the event
     so the browser retries later. A permanent stop resolves it, leaving the
     outbox for the next page.
- **Amendment to ADR 0010.** "Reconnection hard-loads the authenticated
  planner before any upload" becomes "before any upload, the session binding is
  verified against the current cookie session: by a hard-loaded authenticated
  page, or by the service worker's call to `/api/sync/session`". Cached
  offline shells still hard-load before they upload.
- **Bundling.** The worker becomes a build output that imports the replica's
  sync engine, and is versioned with the same build ID as the app
  (`/sw.js?build=<id>`). Its caching and push behavior stay unchanged. It reads
  replica stores only through the replica modules, so the storage contract
  (`docs/offline-planner-replica.md`) keeps one owner.
- **Privacy.** The worker sends nothing a tab would not send. Service-worker
  diagnostics carry only counts and outcome codes through the existing
  telemetry allowlist.
- **No Periodic Background Sync.** It needs an installed app and engagement,
  exists only in Chromium, and would pull while Uredan is closed, at a cost and
  with no user benefit until the app opens.

### Documentation

LF-42 corrects ADR 0010's claims in `docs/pwa.md` and
`docs/offline-planner-replica.md` to describe what ships under this decision.
Decision B2 is accepted, so Background Sync ships behind its default-off
constant as described under Rollout and rollback.

## Consequences

- While visible, remote changes appear within about 15 seconds during active
  editing elsewhere, and within 30 to 60 seconds otherwise. Several tabs cost
  one poll instead of one per tab.
- On Chromium, queued work uploads after reconnection even when no tab is open.
  Safari and Firefox keep today's behavior, and the durability warning still
  applies there.
- The service worker gains session-bound code and a build step, which increases
  its test surface: the fence, owner switch, projection-version, and lock tests
  must also run against it.
- No new infrastructure, environment variable, or always-on connection is
  added.

## Rollout and rollback

1. LF-30 (leader tab) and LF-31 (fast path), owned by their sessions, ship
   first.
2. Adaptive cadence ships in the client. Rollback restores the fixed 30 seconds.
3. The bundled worker ships with Background Sync registration behind a client
   constant that defaults off. It is enabled after the fence, owner-switch,
   and lock tests pass against the worker build. Rollback turns the constant
   off; registered tags then find the handler inert and resolve.

## Accepted decisions

The owner accepted every recommended option on 2026-11-28. Each alternative
below is recorded as rejected. B3 was accepted at 240 pull-only requests per
minute per owner, the limit that shipped in PR #769, instead of the 30 first
proposed.

- **B1 Change notification.** Accepted: adaptive leader-tab polling with LF-31's
  fast path; no push channel. Rejected alternative: SSE for the visible leader
  tab with server-side head checks every five seconds and 270-second streams.
- **B2 Background drain.** Accepted: Chromium one-shot Background Sync, gated by
  session verification, amending ADR 0010's hard-load rule. Rejected
  alternative: no background drain; correct ADR 0010 to foreground-only.
- **B3 Pull rate limit.** Accepted: 240 pull-only requests per minute per owner,
  as shipped in PR #769. Rejected alternative: leave pulls unlimited and rely on
  the fast path.
