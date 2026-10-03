# Sync activity UX impact

Reviewed: 2026-10-03. Product direction: the owner requested a small animated
sync indicator immediately before Timeline, retained while hovered, with
clickable live timing and data details. This amends only healthy-sync visibility
in [ADR 0010](../adr/0010-offline-first-task-sync.md).

## User outcome and frequency

Understand what this browser is synchronizing without interrupting task work.
Sync happens at startup, after edits, on focus/reconnection, and periodically.
Inspection is optional; ordinary task journeys gain zero steps.

## Existing journey and regression surface

Planner uses an owner/session-bound IndexedDB replica and bounded task sync
pages. Calendar projections refresh independently, including in the background
when existing events remain visible. Lists and label catalogs also load in the
background. The route-owned header action slot places Timeline before New task.
Task edits finish locally; offline, conflict, network, and unsafe-storage
recovery stays in the existing notice and Review surfaces.

Reviewed code, replica tests, shared Popover/Button stories, and the owner's
production screenshot. Ran mock Planner at desktop and 375 px before changes.
The documented development Strict Mode replica quarantine occurred; production
build verification uses clean browser contexts. Production data is not modified.
Regression surface: header spacing, Timeline and New task access, route portals,
keyboard focus, responsive day navigation, retained calendar events, sync retries,
server acknowledgement, account separation, and read-only access.

## Current pattern evidence

Revalidated first-party material on 2026-10-03:

- [Linear](https://linear.app/docs/get-the-app) exposes sync state and pending
  counts near the workspace identity when delivery takes time, while retaining
  changes locally. Supports a compact contextual indicator and honest counts.
- [Todoist](https://www.todoist.com/help/articles/troubleshoot-syncing-issues-in-todoist-d6dDzzpF)
  distinguishes pending local changes from server synchronization and warns
  against discarding local data during recovery. Supports preserving existing
  recovery rather than treating a spinner as proof of success.

Only official documentation was accessed; authenticated competitor UI was not
available. Existing [offline-sync research](./offline-sync-ux.md) and
[quiet-sync research](./instant-task-settings-and-quiet-sync-ux.md) still govern
local completion, authority, privacy, and recovery. The explicit owner request
changes their healthy-sync visibility decision, not their data contract.

## Options and rejected alternatives

- Persistent status badge: rejected for header noise and mobile width.
- Toast per request or modal inspector: rejected for interruption and focus loss.
- Global interception of every fetch: rejected because incidental requests and
  provider administration do not describe planner sync, and raw payloads could
  leak into diagnostics.
- Selected: small header glyph with an anchored read-only Popover, fed by actual
  task replica, calendar projection, and metadata catalog lifecycles.

## Recommended integration and before/after steps

Insert a reserved icon slot directly before desktop Timeline and in the same
mobile header action area. Fade/scale in over 120 ms, out over 180 ms; no layout
shift. Hide healthy idle glyphs after a short completion grace period. Hover,
keyboard focus, and an open Popover pin the control until released. Completed
work replaces spinning with a static completion glyph; cancelled/failed requests
never claim success. Escape/outside press dismisses using existing Base UI
semantics and restores focus. No retry action duplicates existing recovery.

Before: edit locally -> background sync. After: same two steps, with optional
click -> inspect -> Escape. No destination or recurring step is added.

## State, responsive, accessibility, and data contract

- Loading: each actual operation has a start instant and live elapsed time,
  updated every second only while details are open. Concurrent operations remain
  separate. Counts are confirmed records/changes/pages, not guessed transfer
  bytes, percentages, or provider-wide progress. Calendar means fetching the
  confirmed Uredan projection, not observing the server's Google sync job.
- Completed: retain a bounded recent history in memory for this mounted owner
  session; freeze duration at completion. Show Today/Yesterday/date and local
  clock time in the owner's persisted IANA timezone.
- Empty: no idle chrome before any activity; the reserved slot remains empty until activity has run. Offline/read-only: inspection is readable, uploads retain existing
  entitlement checks, and offline changes are described as waiting.
- Error/cancellation: retain truthful status and aggregate counts; existing
  notices own recovery. Abort settles the activity and does not show success.
- Focus/touch: native named button, Enter/Space to open, Escape to close, focus
  return, 44 px mobile target and existing 32 px desktop control. The glyph remains while focused even after
  completion. Mobile relies on open/focus pinning rather than hover.
- Responsive: 375 px header and viewport-bounded popover, wrapping content,
  scrollable history, no horizontal overflow. Paired light/dark semantic tokens.
- Reduced motion: static glyph and immediate transitions. No per-second live
  announcements and no healthy-sync notification flood.
- Rollback/destructive: inspector has no mutations; existing local rollback,
  conflict retention, deletion, and sign-out behavior stay authoritative.
- Privacy/MCP: transient aggregate presentation only under ADR 0012's
  presentation exemption. No new API, user-data capability, owner input, storage,
  telemetry, secret, task title/note, resource identifier, or provider authority.

## Verification plan

Test activity concurrency, bounded history, incremental counts, failed/cancelled
settlement, late updates, and frozen timings. Test real replica multi-page
success/retry/failure reporting. Storybook covers active/completed/error/empty,
hover/focus/open retention, live seconds, mobile, dark, and reduced motion with
interaction and accessibility checks. Browser tests delay actual calendar
responses, inspect live details, complete while hovered/open, close via Escape,
and re-run Timeline, New task, task capture, and navigation at desktop/375 px.
Run root formatting, architecture, environment, MCP, recovery, lint, typecheck,
unit tests, relevant Storybook tests/build and app/web builds before PR delivery.

## Verified evidence

2026-10-03: root `pnpm check` passed (formatting, lint, typecheck, unit tests,
architecture, environment, MCP, plugin, and recovery gates); `pnpm db:check`,
app/web production builds, and the Storybook build passed. All 511 Storybook
interaction/accessibility checks passed, including eight SyncStatus stories.
The [sync activity browser journeys](../../apps/app/e2e/planner/sync-activity.spec.ts)
passed 12 cases in Chromium and WebKit at 1280 px desktop and 375 px touch widths.
Verified actual delayed calendar fetches, per-second duration changes, frozen
completion durations, confirmed record counts, no source-title leakage, hover,
open/focus retention, Escape return, stable header geometry, viewport bounds,
accessibility scans, cancelled range requests, failed refreshes, read-only
inspection, and static reduced-motion feedback. Desktop/mobile screenshots
were inspected; production-build mock Planner and New task were also checked
with agent-browser. Task protocol delivery remains covered by replica tests;
no production owner data or provider sync job was used in this local proof.
