# Uredan product UI guidelines

Status: MVP design gate

Last updated: 2026-07-29

## Product principle

The planner should make the current day feel finite and understandable. It is
quiet infrastructure for decisions, not a dashboard competing for attention.
Use whitespace and alignment before color or decoration. The flat day surface
may use restrained elevation to distinguish individual task actions without
turning the planner into a stack of ornamental cards.

## Foundation

Uredan uses shadcn source components backed by Base UI (`@base-ui/react`).
Radix packages and imports are not allowed. Figtree is the product typeface,
Lucide supplies icons, and Stone is the neutral scale.

Use the shared tokens in `@uredan/brand` for color, spacing, type, radius, motion,
and elevation. Product code must not introduce a second neutral palette or
recreate brand gradients.

## Layout and spacing

Use a 4 px base unit and prefer the 8 px rhythm for visible layout:

- 4 px: close icon/text adjustment only.
- 8 px: compact inline gap.
- 12 px: dense control padding.
- 16 px: default component and card padding.
- 24 px: section gap.
- 32 px: major region gap.
- 48–64 px: marketing and empty-state breathing room.

Desktop planner:

- A horizontally scrollable Monday–Sunday calendar week keeps work in one
  stable weekly context rather than a rolling seven-day window.
- The visible week's Backlog is the first planner column before Monday. It
  holds tasks intended for that week without a committed day and scrolls with
  the day columns.
- Day columns are 288–320 px wide and separated by open gutters rather than
  enclosing borders.
- Each visible desktop column keeps a compact date label because several days
  remain visible at once.
- Braindump is a pinned 320 px rail on wide viewports and a toggleable sheet
  when horizontal space is constrained.
- Opening task details replaces the right rail with a non-modal inspector. The
  planner remains interactive, and closing the inspector restores Braindump.
- The header remains visually light and shows previous/next week navigation,
  a relative week label, and account controls. Selecting the week label returns
  to the current week and Today.

Mobile planner:

- Under 768 px, show one selected day rather than compressed columns.
- Use a horizontally scrollable strip with the visible week's Backlog followed
  by its weekdays, and bottom navigation for Planner, Braindump, and Settings.
- Show each day's remaining planned minutes in the weekday strip. Do not repeat
  the selected date or its total in a second header above the task list.
- A horizontal swipe that begins on non-interactive empty day space moves one
  day. Crossing Sunday or Monday loads the adjacent week. Task rows, form
  controls, popovers, and drag handles never initiate day navigation.
- Task details use a dedicated in-app view with an explicit Back action, not a
  centered dialog over the planner.
- Avoid page-level horizontal overflow.
- Bottom controls respect safe-area insets.

Week and day labels:

- Weeks start on Monday and end on Sunday in the user's saved timezone.
- Use `This week`, `Last week`, and `Next week` for adjacent weeks, then
  relative labels such as `2 weeks ago` or `In 2 weeks`.
- Whenever visible, label the current local day `Today` and the following local
  day `Tomorrow`. Use weekday labels for every other column.
- Keep the full weekday, month, day, and year in accessible names even when
  the visible label is relative.

## Browser chrome and installed surfaces

The website and app opt into `viewport-fit=cover`. The public website uses its
white canvas as browser theme color. The authenticated app resolves browser
theme color to its current neutral light or dark canvas; browser metadata never
uses a gradient. Page backgrounds extend to every device edge while interactive
content, sticky headers, bottom navigation, and legal/footer content remain
inside `env(safe-area-inset-*)`.

The public website remains a browser-first marketing surface. The
authenticated planner may run in standalone display mode when installed. An
installed launch starts at `/planner`, uses the static day-phase app icon, and
applies the same saved runtime appearance as the browser after launch. Manifest
splash color remains a deterministic light neutral because a static manifest
cannot reliably encode a per-user preference.

Offline state is explicit and read-only. Never imply that a task mutation was
queued or saved unless a later accepted data-sync design provides server
reconciliation, ownership enforcement, conflict behavior, and error recovery.

## Surface and elevation

- Page canvas: Stone-50 in light mode and Stone-900 in dark mode, optionally
  with the selected low-chroma ambient gradient.
- Planner day regions: flat and borderless.
- Hover/selected rows: the paired semantic accent surface.
- Muted or completed regions: the paired semantic muted surface.
- Task rows: an opaque semantic card surface with one restrained, low soft
  shadow and no strong default outline. Selection, focus, and drag states may
  add a border or ring.
- Overlays only: a soft two-part shadow.

Keep task elevation quieter than dialogs, sheets, popovers, menus, drag
overlays, and toasts. The day remains the flat organizing surface, and task
rows should read as actions in a list rather than ornamental cards nested
inside another elevated container. Ambient gradients stay behind these
surfaces; they never fill ordinary task rows, controls, dialogs, or semantic
messages.

## Task anatomy

A compact task row contains:

1. A flexible title as the first focusable and visual item.
2. Optional notes and planned-minute, priority, or rollover metadata.
3. A second action row with completion first.
4. A calendar action for changing the planned day.
5. A drag handle.
6. Overflow actions when additional commands are needed.

The entire non-control body opens the non-modal task inspector. Controls remain
independently focusable. A selected task has a quiet border and surface state
that does not depend on color alone. Completed tasks use reduced emphasis and a
struck title without reducing contrast below WCAG AA.

Desktop day labels display the relative day or weekday. On mobile, the weekday
strip owns both the selected-day context and total remaining planned minutes.
A title-first quick-add composer is the first raised surface in the task list
and uses the same primary and secondary row rhythm as a task card. Its
secondary submit control is absent from the focus and accessibility order until
a draft exists; do not imitate completion, date, or reorder controls before the
task is created. Braindump uses the same task and composer anatomy without a
date.

Weekly Backlog uses the planner-column anatomy. It is scoped to the visible
Monday–Sunday week and means "intend to place this week, day not chosen."
Braindump remains the unplanned capture home. Do not merge the two concepts or
add Weekly Backlog as a permanent navigation destination.

## Interaction

Use this escalation order for every user-facing interaction:

1. Direct manipulation or inline control.
2. Anchored popover or menu.
3. Non-modal inspector.
4. Modal dialog only for an irreversible or externally interruptive decision.

Creating, renaming, completing, reordering, scheduling, unscheduling, changing
a planned day, duration, priority, or notes must not require a blocking dialog.
Centered dialogs remain appropriate for destructive confirmation, billing, and
conflicts that require an explicit decision.

The shared quick-add composer inherits its destination from the containing day
or Braindump. Enter creates a task and keeps capture available. Command/Ctrl +
Enter creates the task and opens its inspector. Escape clears and leaves the
composer. A successful ordinary submit restores title focus even when its
revealed submit control was activated; an async completion never steals focus
after the user moves elsewhere. The global New task control and mobile add
control focus the composer for the currently selected destination instead of
opening a separate form.

Every pointer drag action has a keyboard equivalent on the same dedicated
handle. A task's date popover provides a compact non-drag destination list:

- Move to Today or Tomorrow.
- Move to one week from Today.
- Move to the visible week's Backlog.
- Send to Braindump.
- Choose any valid calendar date.

Use a dedicated handle so tapping a task still opens details. Require a brief
hold before touch dragging. Pointer and keyboard reordering use the same atomic
command, including exact placement before or after another item. Persist only
on drop, update optimistically, and remove only the failed optimistic change if
persistence fails; a late response must never overwrite a newer edit or move.

On mobile, horizontal day swiping is an optional shortcut over the existing
weekday buttons and week arrows. It begins only on empty, non-interactive day
space, requires a clearly horizontal gesture, preserves vertical page
scrolling, and does not animate under reduced motion. A swipe left advances one
day and a swipe right returns one day; week boundaries retain the same selected
weekday context by loading the adjacent calendar week.

Task planning dates and weekly backlog keys are date-only values. The task
calendar action opens an anchored popover with a short single-line destination
list, a divider, and the explicit shared shadcn Calendar. Do not duplicate the
visible week's seven days as verbose action rows above the calendar.
User-facing date inputs must compose that Calendar rather than use a native
`input[type="date"]`, so keyboard, touch, focus, and visual behavior stay
consistent across browsers. Selecting a destination commits immediately,
appends to that destination by default, keeps the user in the current view, and
offers Undo. Exact ordering remains a separate drag or keyboard action.

The task inspector saves title, notes, planned minutes, and priority as
independent field changes. Title saves on Enter or blur and reverts on Escape.
Notes and minutes save on blur; discrete choices save immediately. Show saving
and inline failure state without blocking unrelated planner interaction.

## Task detail Back behavior UX impact

### User outcome and frequency

People should be able to inspect a task and use the browser, system, or in-app
Back action to return to the same planner context. Opening and dismissing task
details is a high-frequency, reversible action. Success means the first Back
action closes details without navigating away from the planner, while a
subsequent Back action retains its ordinary browser meaning.

### Existing journey and regression surface

The task body opens the existing non-modal inspector. On desktop it replaces
Braindump in the right rail; on mobile it becomes the dedicated in-app task
view. The inspector already has an explicit Close or Back action and restores
focus to the originating task or visible-list fallback. Before this behavior,
opening details did not create an in-document history entry, so browser or
system Back could leave `/planner` while details were still visible.

The adjacent regression surface is the explicit Close/Back action, focus
return, switching directly between inspected tasks on desktop, task deletion,
opening a freshly created task, week navigation while details remain open,
browser Forward, query parameters, and ordinary browser navigation when no
inspector is open. The standard pointer and keyboard flow keeps the same number
of steps.

### Current pattern evidence

This is a narrow correction to the accepted Uredan inspector pattern already
defined in this guide: mobile details are an in-app view with an explicit Back
action, desktop details are a non-modal inspector, and both return focus when
closed. The existing planner interaction and end-to-end coverage establish the
same dismissal contract, so additional product research would not change the
decision.

### Options and rejected alternatives

1. **Leave browser history unchanged and rely only on the visible action.**
   Rejected because system Back is a standard mobile recovery path and leaving
   the planner contradicts the dedicated in-app detail view.
2. **Navigate task details to a new route.** Rejected because it would replace
   the accepted contextual inspector, add loading and routing states, and
   disrupt desktop planning.
3. **Add one same-document history entry while details are open.** Chosen
   because it gives browser, system, and visible Back the same result without
   changing the URL, data model, or planner layout.

### Recommended integration and before/after steps

- Before, browser/system Back: open task details → Back leaves the planner.
- After, browser/system Back: open task details → Back closes details and
  restores planner context.
- Explicit Close/Back consumes the same temporary history entry, closes details
  immediately, and returns focus using the existing rules.
- Switching from one inspected task to another replaces the current temporary
  entry rather than stacking task details.
- Browser Forward may restore the still-existing task details. If the task no
  longer exists, the planner stays closed and removes the stale marker.
- Once details are closed, the next browser Back action navigates normally.

### State, responsive, accessibility, and data contract

- **Desktop, mobile, touch, and keyboard:** behavior is identical for browser
  controls, system gestures/buttons, and the inspector's labelled action.
- **Focus:** dismissal returns focus to the originating task, then the existing
  visible-list fallback. Forward restoration focuses the inspector action.
- **Loading, error, disabled, and read-only:** task details remain dismissible
  in every state. History handling performs no request and cannot block task
  saves or their inline errors.
- **Empty and destructive:** empty lists do not expose task details. Successful
  deletion closes details and uses the established next/previous/composer focus
  order; a stale Forward entry must not revive a deleted task.
- **Rollback and reduced motion:** not applicable. Dismissal changes client
  presentation only and adds no animation or task mutation.
- **URL and data:** preserve the current planner URL, including week query
  parameters. The temporary namespaced history state contains only a task ID;
  it changes no owner-scoped or server-authoritative data.

### Verification plan

- Add cross-browser desktop and 375 px coverage proving browser Back closes
  details while the URL and planner remain, Forward restores details, explicit
  Back consumes its entry, and Back navigates normally afterward.
- Re-run existing inspector edit, focus return, creation, deletion, week
  navigation, read-only, accessibility, and layout coverage.
- Verify no new shared component, route, modal, loading state, or narrow-layout
  change is introduced.

Deleting a task requires a destructive confirmation that names the task.
Deletion is invoked from the inspector or task actions and uses exactly one
confirmation dialog; it must not require opening one dialog to reach another.
Confirmation restores focus to the invoking task when cancelled. A successful
delete moves focus to the next task, previous task, or the list's add control,
in that order. A failed delete restores the task at its exact position and
announces the failure without undoing newer work.

Controls have at least a 44 × 44 px effective touch target. Visible controls
may be smaller when surrounding padding supplies the target.

## Timezone and date ownership

The saved IANA timezone in Settings defines Today, rollover, trial date labels,
and the first day shown by the planner. Browser timezone detection may suggest
a change but never silently changes the saved timezone.

- Show the saved timezone with a human-readable current UTC offset.
- When the browser and saved zones differ, present a quiet, explicit update
  action and keep the existing zone until the user confirms.
- Validate timezone identifiers before persistence and keep the previous value
  on failure.
- Daylight-saving transitions and travel must not turn date-only task values
  into timestamps or shift their calendar date.
- A timezone change refreshes planner context so Today and rollover are
  recalculated from the authoritative saved zone.

## AI access in Settings

MCP access is an occasional account integration, not a planner command. Keep it
inside authenticated Settings after Subscription and before Delete account.
Do not add an AI button to the planner header, a top-level navigation
destination, a setup wizard, or vendor-specific connection controls.

The section exposes one canonical, wrapping endpoint with a labelled copy
action; concise OAuth, scope, read-only, and permanent-delete explanations;
client setup documentation; and content-free active connection management.
Never render or copy tokens, secrets, OAuth codes, internal environment values,
provider identifiers, or owner IDs.

At 375 px, endpoint text and actions stack without horizontal overflow. Copy
feedback is announced without moving focus. Disconnecting a client uses one
confirmation because it immediately interrupts an external integration; failed
revocation leaves the last confirmed connection visible and focused. AI access
is online-only and appears only when the same rollout gate enables `/mcp`.

The complete entry, state, focus, responsive, and account-lifecycle contract is
recorded in `docs/research/mcp-ai-access-ux.md`.

## Color use

Semantic color must remain restrained:

- Neutral foreground and borders carry ordinary states.
- Red is reserved for destructive actions and errors.
- Amber may indicate high priority or trial urgency.
- Green may confirm success, but completion should not depend on green alone.
- Selected theme gradients color only the authenticated app's ambient canvas
  and identity moments. They are not generic selection or button fills.
- Every theme supplies separate light and dark treatments. `system` resolves
  from the live device preference, while an explicit mode always wins.
- `time` uses the saved timezone and the existing dawn/day/sunset/night phase
  boundaries. Phase never overrides the selected lightness.
- Theme changes do not continuously animate. Use at most the 180 ms phase
  transition, and make the change immediate under reduced motion.

Priority must include a text label or accessible name, never color alone.

## Type scale

- Marketing display: 48/52 desktop, 36/40 mobile, weight 600.
- Page heading: 28/34, weight 600.
- Section heading: 20/26, weight 600.
- Body: 15/22, weight 400.
- Control: 14/20, weight 500.
- Metadata: 12/16, weight 500.

Use tabular numerals for dates, durations, prices, and countdowns.

## States

Every async surface defines:

- Loading: preserve layout; use quiet skeletons only where latency is visible.
- Empty: one plain sentence and one next action.
- Error: explain what did not save and provide retry where useful.
- Disabled: communicate the reason in adjacent copy or a tooltip.
- Read-only: preserve task visibility, disable all mutation paths, and show one
  clear subscription action.

Do not replace application content with a spinner after initial load.

### Action notifications

Use the shared notification layer for asynchronous action feedback that is not
tied to a field, open confirmation, failed list, or persistent system state.
Examples include a failed completion or reorder, checkout or billing-portal
launch failure, and the optional Undo for a successful cross-list move.

- Keep routine task success quiet when the changed interface already confirms
  it.
- Show passive action failures for eight seconds and deduplicate repeated
  failures by operation.
- Keep a notification with Undo or another unique recovery action present until
  the user acts or dismisses it. Expose at most one action.
- Do not move focus when a notification appears. Use the notification's polite
  live region as the only announcement for that message.
- Keep validation, retained-draft, popover, destructive-confirmation, and
  auto-save errors beside their recovery control. Never duplicate the same
  failure inline and in a notification.
- Keep failed list/page loads and offline, delayed, rejected, conflict,
  entitlement, and unsafe-storage states in their persistent contextual
  surfaces.
- Route notifications from an open modal through a scoped instance of the same
  toaster mounted inside that modal. This keeps the message in the modal
  accessibility tree and focus boundary; do not leave visually overlaid
  feedback hidden outside it.
- Dismiss route-owned notifications on navigation and prevent unresolved
  actions from publishing new notifications after their originating route
  unmounts.
- Use semantic surface, foreground, border, status, and focus tokens. Position
  compact notifications away from mobile navigation and safe-area edges, and
  preserve reduced-motion behavior.

The complete decision and verification contract is recorded in
`docs/research/action-notifications-ux.md`.

### Offline and synchronization

The planner is automatically available offline after its first authenticated
bootstrap. Offline behavior does not add a setup flow, download control,
navigation destination, or step to an ordinary task command.

- Keep normal synchronized state visually quiet.
- Use the existing planner notice region only for offline, delayed, rejected,
  conflicted, or unsafe-storage states.
- “Saved on this device” means the local task and pending command are durable.
  Reserve “Synced” for server acknowledgement.
- The offline planner follows the latest validated device-local appearance
  mirror and cached saved timezone. Appearance changes remain online-only and
  never enter the task mutation queue.
- Never announce each queued command or queue decrement. Announce connectivity
  loss, recovery, and actionable rejection once.
- A true unresolved conflict may use one Review dialog. Keep routine retries
  inline and allow unrelated planner work to continue.
- Connectivity changes never move focus or cover planner controls.
- Cached entitlement cannot grant write access. Preserve server-rejected local
  work for review instead of silently deleting it.

The complete interaction and recovery contract is recorded in
`docs/research/offline-sync-ux.md`.

## Focus and accessibility

- Meet WCAG 2.2 AA contrast.
- Use the paired 2 px semantic focus ring with a 2 px semantic background
  offset.
- Preserve logical DOM order when columns scroll horizontally.
- Announce drag pickup, destination, drop, and cancellation.
- Announce the destination list and one-based position while moving.
- Labels must remain available to assistive technology when visually hidden.
- Dialogs and sheets trap focus, return focus to their trigger, close with
  Escape, and expose a labelled title.
- Popovers return focus to their trigger. The non-modal task inspector does not
  trap focus and exposes a labelled region plus an explicit close/back action.
- Movement and destructive actions restore a predictable focus target after
  success, cancellation, disappearance, and rollback.
- Dates include weekday, month, day, and year in accessible names.

Never remove outlines without supplying the shared focus treatment.

## Motion

Motion explains state change and should finish quickly:

- Hover/focus feedback: 120 ms.
- Logo phase crossfade: 180 ms.
- Sheet/dialog entry: 200 ms.
- Drag overlay: follows direct manipulation without decorative easing.

Use opacity and transform only. Under reduced motion, remove movement and make
state changes immediate.

## Responsive verification

Every planner change is checked at:

- 375 × 812 px mobile.
- 768 × 1024 px tablet.
- 1280 × 800 px laptop.
- 1440 × 900 px desktop.

Verify long titles, empty and dense days, 200% zoom, keyboard-only navigation,
touch movement, reduced motion, read-only entitlement, and error rollback.

## Shared component and Storybook rule

A component used by a second production consumer moves to `@uredan/ui` and gains
a colocated story in the same change. Every export from `@uredan/ui` always has
a story.

Stories cover relevant variants, loading/empty/error/disabled states, keyboard
focus, reduced motion, and a narrow viewport. Interactive components include
interaction tests and accessibility checks.

The brand `Logo` is independently reusable and therefore ships with its own
Storybook story in `@uredan/brand`.
