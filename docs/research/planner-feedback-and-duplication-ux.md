# Planner feedback, day-plan emphasis, and duplication UX impact

Reviewed: 2026-08-07

## User outcome and frequency

Completing a task gives a brief, optional sense of progress without delaying the
next action. Planner failures remain visible and recoverable without pushing the
day rail down. Opening Plan for today starts flexible unfinished work at the next
available planning increment from now, while deliberately fixed work remains
visually and textually distinct. Dense day columns keep the Completed disclosure
below the final active task. A desktop user can duplicate one task from its
existing context menu.

Completion and timeline review are frequent. Sync recovery and duplication are
occasional. The entry points remain the task completion control, Planner header
Plan action, existing notification layer, existing day column, Settings, and the
existing desktop task context menu. No destination, modal, recurring step, or
permanent task-card control is added.

Success means a confirmed completion creates one non-interactive confetti spray
from the activated completion button when enabled; the same completion remains
quiet when the device setting is off or reduced motion is requested. Notices never alter Planner geometry. Automatic
today blocks begin no earlier than now, fixed blocks retain their exact saved
times, the Completed disclosure never overlaps a card, and Duplicate creates one
active copy without changing the source.

## Existing journey and regression surface

The current completion control applies an optimistic state, waits for the local
durable replica or server-authoritative mutation, rolls back on failure, and
announces the result. Planner also mounts a shared Sonner toaster, but generic
`notice` text and the persistent replica sync state still render as rows above
the day rail. Those rows cause the supplied desktop captures to shift vertically.

Plan already filters completed tasks, derives flexible starts in list order,
flows them around fixed intervals, and marks each summary item as Fixed or
Automatic. It currently derives from working-hours start even when that time is
already past, and both states use the same visual surface. The five-minute sync
contract shown failing in the supplied capture was repaired on current main by
PR #155; queued five-minute starts remain recoverable through Retry.

DayColumn owns one vertical scroller. Its terminal insertion drop target uses a
negative bottom margin, which can pull the Completed disclosure upward over the
last active card. Context-menu selection, task details, completion, planning,
copy, drag, inline properties, mobile ellipsis actions, offline restore,
recurrence, and reminders are the adjacent regression surface.

The running production captures and supplied crop were inspected. The current
code, accepted ADRs, research, shared stories, and deterministic Planner tests
were also inspected. Production itself was not modified or used for writes.

## Current pattern evidence

- [Todoist task completion](https://www.todoist.com/help/articles/introduction-to-tasks-080OAXric)
  (reviewed 2026-08-06) makes completion feedback optional in Settings and keeps
  separate desktop/web and mobile preferences. This supports a device-specific
  presentation preference rather than a task-data mutation.
- [Asana celebrations](https://asana.com/de/inside-asana/new-celebrations)
  (reviewed 2026-08-06) makes task-completion celebrations optional and
  occasional. Uredan uses the requested single short confetti spray and does not
  add gamification, scores, or a new productivity system.
- [`react-confetti-boom`](https://github.com/almond-bongbong/react-confetti-boom)
  (reviewed 2026-08-07) exposes a bounded one-shot boom with viewport-relative
  `x` and `y` coordinates. Uredan keeps its existing celebration boundary and
  theme-derived semantic colors, replacing only the custom particle renderer.
- [Todoist task duplication](https://www.todoist.com/help/articles/introduction-to-tasks-080OAXric)
  (reviewed 2026-08-06) places Duplicate in the task menu, creates an active
  copy, and intentionally excludes notification-like history. Uredan follows
  that menu placement and excludes reminders, recurrence linkage, completion,
  rollover history, and a fixed timeline start.
- The accepted Uredan [action notification](./action-notifications-ux.md),
  [day timeline](./day-timeline-ux.md), and
  [task context menu](./task-context-menu-multi-select-ux.md) research already
  cover the exact overlay, deterministic scheduling, and menu primitives. Their
  focus, responsive, rollback, and MCP decisions remain applicable.

## Options and rejected alternatives

1. Keep in-flow sync and notice rows. Rejected because they move the day rail
   after initial layout and duplicate the mounted notification system.
2. Auto-dismiss every sync failure. Rejected because pending local work needs a
   persistent Retry or Review action. The selected integration uses one stable,
   deduplicated overlay notification until the state resolves.
3. Persist new start times for every automatic task when Plan opens. Rejected
   because viewing Plan must not create mutations or turn flexible work into
   fixed work. The selected integration changes only the derivation anchor.
4. Move fixed tasks that are earlier than now. Rejected because fixed placement
   is deliberate and server-authoritative. Only flexible work starts from now.
5. Add a permanent Duplicate icon or a new keyboard shortcut. Rejected because
   duplication is occasional and the requested context menu already owns
   secondary actions. This avoids shortcut conflicts and card clutter.
6. Clone completion, reminder, recurrence, and fixed-time state. Rejected because
   it would create a completed copy, duplicate notification delivery or future
   occurrences, and deliberately overlap a fixed block. The selected copy keeps
   task content, estimate, priority, List, planned/due placement, labels, and
   active checklist titles while resetting lifecycle and scheduling history.
7. Keep the custom top-of-viewport fall. Rejected because it cannot communicate
   which completion action produced the celebration and does not meet the
   requested button-origin behavior.
8. Build a second custom particle system around the button. Rejected because it
   would preserve bespoke animation code after selecting a maintained,
   MIT-licensed React component with the required one-shot coordinate API.
9. Use `react-confetti-boom` inside the existing shared celebration boundary.
   Selected because it changes only rendering, accepts the button center as
   viewport-relative coordinates, and leaves preference, confirmation, focus,
   and lifecycle ownership in Uredan.

## Recommended integration and before/after steps

- Completion remains **activate completion -> confirmed state**. After
  confirmation, the app emits one pointer-transparent confetti spray from the
  activated completion button. Menu and batch paths, which activate no button,
  use a neutral viewport-center fallback. Step delta is zero. Reopen and failed
  completion never celebrate.
- Settings adds one checked-by-default **Task completion confetti on this
  device** checkbox under Appearance. Changing it is immediate and reversible.
- The existing shared celebration component remains the only reusable primitive.
  The brand and product UI guides were revalidated: no new token, gradient,
  control, elevation, sound, or identity treatment is introduced.
- Generic Planner notices and replica states use the existing toaster. Passive
  feedback follows the normal timeout. Offline or failing sync with pending work
  stays persistent and exposes Retry or Review. Returning to idle dismisses it.
- Plan for today derives flexible work from
  `max(working-hours start, now rounded up to the saved increment)`. Other dates
  still derive from working-hours start. Fixed blocks keep their saved start and
  use a stronger border/tint plus the visible word **Fixed**.
- The final insertion target may overlap the lower edge of the last active card
  for hit testing, but it contributes no negative bottom margin. The Completed
  disclosure therefore begins after the card and remains in the same scroller.
- Desktop duplication is **right-click task -> Duplicate task**. The copy is
  active and placed in the same planning and List context. It copies content,
  estimate, priority, due date/time, labels, and incomplete checklist titles;
  it clears fixed timeline start, recurrence, reminder, completion, and rollover
  history. The source is unchanged. Existing create, label, and checklist
  capabilities carry the operation; no new canonical task semantic is added.

## State, responsive, accessibility, and data contract

- **Reduced motion:** `prefers-reduced-motion: reduce` always suppresses
  confetti even when the checkbox is enabled. The effect is `aria-hidden`,
  pointer-transparent, non-focusable, and removed after a bounded duration.
- **Responsive/touch:** confetti spans the visual viewport without overflow or
  safe-area controls and uses the same completion-button center on mouse, touch,
  and keyboard activation. Notifications retain existing desktop/mobile offsets.
  Duplicate remains in the desktop context menu; mobile retains its established
  details and ellipsis actions without a new long-press gesture.
- **Keyboard/focus:** keyboard completion uses the focused button's center;
  completion focus and announcements do not change. Toasts
  do not steal focus and their Retry/Review action remains keyboard reachable.
  Plan blocks retain arrow and resize commands. Duplicate returns focus through
  the existing menu and announces the created copy.
- **Loading/empty:** no celebration occurs without a confirmed completion. An
  empty Plan remains empty. Preference loading defaults to enabled and resolves
  synchronously from local storage on the client.
- **Error/rollback:** completion rollback emits no confetti. Duplicate failure
  leaves the source unchanged and reports one error notification. A copy created
  before optional label/checklist follow-up fails remains visible and the
  notification states which metadata needs retry; no source data is removed.
- **Disabled/read-only/offline:** read-only users cannot complete or duplicate.
  Duplicate is disabled while canonical metadata cannot be loaded offline;
  existing offline capture and completion remain unchanged. Fixed Plan controls
  keep their existing per-task pending state.
- **Data:** the confetti setting is a device-local presentation preference. It
  stores no task content and needs no server or MCP capability. Duplicate is a
  browser composition of the existing versioned create, label assignment, and
  checklist capabilities; authentication, ownership, entitlement,
  idempotency, and server versions stay authoritative.
- **Destructive:** none. Reopening a completed task and deleting a duplicate use
  their existing paths.

## Verification plan

- Shared unit/Storybook coverage: confetti trigger, button-origin normalization,
  expiry, disabled and reduced motion; timeline now rounding, fixed/flexible visual and textual distinction,
  narrow layout, keyboard controls; dense DayColumn with a visible non-overlapped
  Completed disclosure.
- App tests: device preference default/toggle persistence; sync notification
  deduplication, persistent Retry/Review, sanitized raw failure, and idle cleanup;
  confirmed completion versus failure/reopen celebration; duplicate payload,
  reset fields, labels/checklist follow-up, read-only and offline disabled states.
- Planner E2E at desktop and 375 px: complete a task and observe one bounded
  celebration launched from the completion button without layout shift; disable the setting and verify no effect;
  induce a sync/generic failure and verify the rail geometry stays fixed;
  open Plan today and verify automatic starts from now while fixed tasks retain
  their highlighted exact time; fill a day and verify Completed follows the last
  card; right-click and duplicate a task.
- Re-run existing details, inline actions, context selection, drag/reorder,
  mobile swipe/ellipsis, timeline movement/resize, offline sync, read-only,
  formatting, architecture, MCP, lint, typecheck, unit, Storybook, build, and
  focused Chromium/WebKit gates.
