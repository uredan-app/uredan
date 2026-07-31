# Uredan product UI guidelines

Status: product design gate

Last updated: 2026-08-01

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

- One horizontally scrollable, continuous day rail supports planning across
  week boundaries. Today is the first visible day on initial load and after
  activating the centered Today control.
- Keep the client DOM and range query bounded to 28 days. Extend and recycle
  the rail in seven-day increments while preserving the visible scroll anchor,
  focus, exact date-only values, and reduced-motion preference.
- The active range's Weekly Backlog remains before its day columns. It holds
  tasks intended for that Monday-Sunday week without a committed day and
  changes with seven-day range navigation.
- Day columns are 288–320 px wide and separated by open gutters rather than
  enclosing borders.
- Each visible desktop column shows the relative day or weekday, then a quiet
  month-and-day label such as `August 1`. The full date remains accessible.
- Braindump is a pinned 320 px left rail on wide viewports and a toggleable
  sheet when horizontal space is constrained.
- Opening task details replaces the left rail with a non-modal inspector. The
  planner remains interactive, and closing the inspector restores Braindump.
- One full-width planner scroller owns desktop horizontal overflow across the
  rail and weekly columns. Do not add a nested week-only scrollbar beside the
  rail.
- The header remains visually light and shows icon-labelled Planner and Tasks
  links, seven-day previous/next navigation centered in the viewport, a
  relative range label, and account controls. Selecting the range label
  returns to Today and left-aligns its day column.

Mobile planner:

- Under 768 px, show one selected day rather than compressed columns.
- Use a horizontally scrollable strip with the visible week's Backlog followed
  by its weekdays, and bottom navigation for Planner, Braindump, Tasks, and
  Account.
- Show each day's remaining planned minutes in the weekday strip. Do not repeat
  the selected date or its total in a second header above the task list.
- A horizontal swipe that begins on non-interactive empty day space moves one
  day. Crossing Sunday or Monday loads the adjacent week. Task rows, form
  controls, popovers, and drag handles never initiate day navigation.
- Task details use a dedicated in-app view with an explicit Back action, not a
  centered dialog over the planner.
- Avoid page-level horizontal overflow.
- Bottom controls respect safe-area insets.

Authenticated navigation and Tasks:

- Planner remains the default and primary execution view. Do not add a
  permanent sidebar or another pinned planner rail.
- Tasks is the single library destination for Today, Upcoming, All, Important,
  Overdue, Completed, saved views, Lists, labels, search, filters, Import,
  Archived items, and Trash.
- Desktop adds one Tasks link to the light authenticated header. Inside Tasks,
  use a local sidebar and one result pane.
- Mobile exposes Tasks in bottom navigation and uses a compact labelled view
  selector instead of compressing a sidebar.
- Smart and saved views, individual Lists, labels, search, Import, Archived
  items, and Trash are secondary task-library navigation, not top-level app
  destinations.
- Keep selected task view, search, filters, sort, and pagination in the URL
  where applicable so browser Back restores context.
- Keep Tasks search, filter, and sort controls collapsed by default behind one
  **Filters** disclosure beside the local add/actions cluster. Automatically
  reveal the surface whenever a search, filter, or non-default sort is active;
  closing it returns focus to the disclosure. Compact select triggers use
  sentence case and pair the criterion with its current value, for example
  **Priority: Any** and **Sort: Default**.
- Today shows each active task at most once, grouped in this order: Overdue,
  Due today, Planned today. Upcoming uses the next future due or planned date;
  Important means incomplete high-priority work; Completed is recent-first.
- Search matches titles and notes. Use explicit Load more with stable cursor
  ordering rather than infinite scrolling. Manual order is available only
  where one stable destination owns that order.

Week and day labels:

- Weeks start on Monday and end on Sunday in the user's saved timezone.
- Use `This week`, `Last week`, and `Next week` for seven-day range anchors,
  then relative labels such as `2 weeks ago` or `In 2 weeks`.
- Whenever visible, label the current local day `Today` and the following local
  day `Tomorrow`. Use weekday labels for every other column.
- Keep the full weekday, month, day, and year in accessible names even when
  the visible label is relative.

## Browser chrome and installed surfaces

The website and app opt into `viewport-fit=cover`. Both resolve browser theme
color to their current neutral light or dark canvas; browser metadata never
uses a gradient. Page backgrounds extend to every device edge while
interactive content, sticky headers, bottom navigation, and legal/footer
content remain inside `env(safe-area-inset-*)`.

The public website remains a browser-first marketing surface. The
authenticated planner may run in standalone display mode when installed. An
installed launch starts at `/planner`, uses the static day-phase app icon, and
applies the same saved runtime appearance as the browser after launch. Manifest
splash color remains a deterministic light neutral because a static manifest
cannot reliably encode a per-user preference.

Offline task state follows the durable owner-partitioned replica and semantic
outbox accepted by
[ADR 0010](../adr/0010-offline-first-task-sync.md). Label every local mutation
as saved on this device until server acknowledgement. Browser-only operations
such as notification permission and file selection remain unavailable
offline, and server authority still governs entitlement and reconciliation.

### Alpha access notice

While the unlimited alpha access policy in
[ADR 0015](../adr/0015-unlimited-alpha-access.md) is active, the website and
authenticated product show one compact inline notice that names the alpha
state and says access is free without a time limit until subscriptions launch.
Use a quiet Stone surface, a visible `Alpha` label, and normal sentence case.
The notice is not dismissible, interactive, urgent, or modal and adds no focus
stop or standard-flow step. It wraps without horizontal scrolling at 375 px
and remains inside safe-area content gutters. Do not use the identity gradient,
a warning role, motion, or a badge without the explanatory sentence.

## Surface and elevation

- Page canvas: Stone-50 in light mode and Stone-900 in dark mode, optionally
  with the selected low-chroma ambient gradient.
- Planner day regions: flat and borderless.
- Hover/selected rows: the paired semantic accent surface.
- Muted or completed regions: the paired semantic muted surface.
- Task rows: an opaque semantic card surface with one restrained, low soft
  shadow and no strong default outline. Selection and focus may add their
  semantic border or ring. Drag hover uses a quiet insertion gap plus, when
  useful, a one-pixel inset destination boundary rather than a focus ring.
- Planner task rows use the compact 8 px card inset. Keep effective control
  targets accessible while avoiding empty padding around the two-row anatomy.
- Overlays only: a soft two-part shadow.

Keep task elevation quieter than dialogs, sheets, popovers, menus, drag
overlays, and toasts. The day remains the flat organizing surface, and task
rows should read as actions in a list rather than ornamental cards nested
inside another elevated container. Ambient gradients stay behind these
surfaces; they never fill ordinary task rows, controls, dialogs, or semantic
messages.

The sign-in panel uses the raised neutral surface over the app canvas and the
shared semantic overlay shadow. Do not derive elevation from foreground or text
color: a light foreground becomes a glow in dark mode and makes the surrounding
canvas appear inconsistent. The panel remains distinct through its surface,
border, and darkening shadow without changing the sign-in journey.

## Task anatomy

A compact task row contains:

1. A flexible title as the first focusable and visual item.
2. Optional notes plus one quiet metadata and property-control region.
3. A second action row with a labelled **Complete** action and checkmark first;
   completed tasks expose **Reopen** with a reversal icon.
4. An always-available clock and priority-circle control on writable rows. A
   set duration adds its compact minute value; no priority uses an outlined
   circle. Visible picker options and accessible names state priority in text.
5. A due-date control that shows only its calendar when unset and adds a short
   date when set. It is visually plain text, never a badge or chip.
6. A drag handle for execution placement and order on desktop.
7. A mobile ellipsis control for execution placement and other overflow
   actions when needed.

Optional List, repeat, reminder, checklist progress, and label metadata share
one quiet metadata region. Planner rows omit label chips and show only the most
decision-relevant values. Task-library rows show at most two neutral label
chips plus a count. A compact due control may communicate overdue or due-today
state with restrained semantic text color while keeping the full state in its
accessible name, inspector, and applicable task-library group heading; do not
repeat visible `Due` or `Overdue` prefixes inside every row. The row's calendar
always means deadline. Execution placement uses drag on desktop and the mobile
ellipsis or labelled inspector field as its non-pointer alternatives.

The entire non-control body opens the non-modal task inspector. Controls remain
independently focusable. A selected task has a quiet border and surface state
that does not depend on color alone. Completed tasks use reduced emphasis and a
struck title without reducing contrast below WCAG AA.

Desktop day labels display the relative day or weekday with a quiet month and
day underneath. On mobile, the weekday strip owns both the selected-day
context and total remaining planned minutes.
A title-first quick-add composer is the first raised surface in the task list
and uses the same primary and secondary row rhythm as a task card. Its
secondary submit control is absent from the focus and accessibility order until
a draft exists; do not imitate completion, date, or reorder controls before the
task is created. When idle, the absent action row must not reserve height. The
composer input has no independent visible border; focus is shown on the outer
composer surface with the shared focus treatment. Braindump uses the same task and composer anatomy and may show
planned or due metadata because organization is independent of those dates.

Weekly Backlog uses the planner-column anatomy. It is scoped to the visible
Monday–Sunday week and means "intend to place this week, day not chosen."
Braindump is the organization home for every task not assigned to a List. A
task may therefore render in weekly Backlog and Braindump at the same time.
These are two projections of one task, not duplicate records. Do not merge the
two concepts or add Weekly Backlog as a permanent navigation destination.

Organization, execution placement, deadline, and lifecycle are independent:

- Organization is one List or Braindump.
- Execution placement is one planned day, one weekly Backlog, or neither.
- Due date and optional due time do not move or organize a task.
- Active, completed, and Trash lifecycle preserves the other task fields.

Assigning a List never changes a planned day or Backlog week. Moving among a
day, Backlog, and no placement never changes List membership or due fields.
The same canonical task can appear in Planner, its List or Braindump, and one
or more smart views.

Within each planner column and List section, completed tasks are expanded by
default behind a labelled disclosure with a visible count. A user may collapse
the group locally. Completed minutes are excluded from remaining totals, and
direct reopening uses the same predictable focus fallback as active rows.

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

The shared inline composer inherits its destination from the containing day,
weekly Backlog, List, or Braindump. Enter creates a task and keeps capture
available. Command/Ctrl + Enter creates the task and opens its inspector.
Escape clears and leaves the composer. A successful ordinary submit restores
title focus even when its revealed submit control was activated; an async
completion never steals focus after the user moves elsewhere.

The authenticated shell owns one non-modal global Quick Add surface. The
desktop New task control, app-level `Q` shortcut, and persistent mobile add
action open that same surface without navigating. It always defaults to
Braindump with no execution placement; List, planned date, due date/time,
priority, duration, and existing labels remain progressively disclosed. `Q`
does not fire from an editable control or while another overlay or drag
operation owns input. Escape unwinds a nested picker before closing Quick Add
and returning focus to the exact invoker. A failed submit preserves the
complete draft, and retry is idempotent.

Offline Quick Add uses the same active owner-partitioned planner replica and
semantic outbox as contextual creation; it must not create a second local
queue. A successful atomic local write announces **Saved on this device** and
remains pending until server acknowledgement. Storage failure keeps the draft
available for copy rather than claiming success.

Every pointer drag action has a keyboard equivalent on the same dedicated
handle. On mobile, the task ellipsis exposes a compact non-drag destination
list; on every viewport the labelled inspector field remains available:

- Move to Today or Tomorrow.
- Move to one week from Today.
- Move to the visible week's Backlog.
- Remove from plan.
- Choose any valid calendar date.

The placement control never changes List or Braindump organization. **Remove
from plan** clears day or Backlog placement while preserving that independent
membership.

Dragging a Braindump task into a day or weekly Backlog is the direct-manipulation
equivalent of that placement control. Crossing into a planning column changes
execution placement while preserving the task's Braindump membership and
organization order; dragging within Braindump changes only organization order.
The same dedicated handle and keyboard drag contract cover both outcomes.

Use a dedicated handle so tapping a task still opens details. Require a brief
hold before touch dragging. Pointer and keyboard reordering use the same atomic
command, including exact placement before or after another item. Persist only
on drop, update optimistically, and remove only the failed optimistic change if
persistence fails; a late response must never overwrite a newer edit or move.
During hover, keep the dragged task as the moving object and open only an
insertion gap between surrounding rows. Do not render the task as landed in
the destination before drop or outline the whole destination with the shared
focus ring.

On mobile, horizontal day swiping is an optional shortcut over the existing
weekday buttons and week arrows. It begins only on empty, non-interactive day
space, requires a clearly horizontal gesture, preserves vertical page
scrolling, and does not animate under reduced motion. A swipe left advances one
day and a swipe right returns one day; week boundaries retain the same selected
weekday context by loading the adjacent calendar week.

Task planning dates and weekly backlog keys are date-only values. The mobile
ellipsis placement action and inspector placement field open an anchored
popover with a short single-line destination list, a divider, and the explicit
shared shadcn Calendar. Do not duplicate the visible week's seven days as
verbose action rows above the calendar.
User-facing date inputs must compose that Calendar rather than use a native
`input[type="date"]`, so keyboard, touch, focus, and visual behavior stay
consistent across browsers. Selecting a destination commits immediately,
appends to that destination by default, keeps the user in the current view, and
offers Undo. Exact ordering remains a separate drag or keyboard action.

The task inspector saves title, notes, planned minutes, priority, List,
execution placement, due date/time, one reminder, recurrence, labels, and
checklist items as independent field changes. Title saves on Enter or blur and
reverts on Escape. Notes and minutes save on blur; discrete choices save
immediately. Due uses a labelled anchored picker with short relative choices
and the shared Calendar. Optional Time appears only after a due date exists.
Show saving and inline failure state without blocking unrelated planner
interaction.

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

Repeat is an anchored, progressively disclosed rule editor. It materializes one
active task occurrence at a time and requires planned date or due date as its
explicit anchor. An optional occurrence count sits beside the optional end
date. Completing a recurring occurrence stays a one-action task flow. Scope
controls distinguish **This task**, **Future tasks**, and **All tasks** without
a confirmation modal. All means the template plus the current active
occurrence; completed history is never rewritten. Skip, pause, resume, and stop
are direct and offer Undo where applicable.

Reminder supports an exact local date/time independent of due fields or a
bounded minutes-before-due rule when both due date and time exist. Setting it
never requests browser permission. Account's explicit Enable notifications
action owns that prompt; the server owns schedule, due-linked rescheduling,
delivery, Snooze, and Dismiss. Show Notifications off, Permission denied,
Unsupported, scheduled, delivered, dismissed, snoozed, and suspended read-only
states honestly.

Checklist items remain one level deep in details. They have only title,
completion, and order; parent completion never blocks on item state. Task rows
show completed/total progress, never expanded children. Item addition,
completion, rename, reorder, and deletion use the same inline, focus, Undo, and
rollback rules as other task fields.

Labels are flat named metadata independent of List and placement. Each label
may use one curated Stone, blue, teal, green, amber, orange, rose, or violet
token as a subordinate recognition aid; text remains present in every picker,
chip, filter, and management row. Create and assign through a searchable
multi-select; Quick Add reuses that multi-select for optional assignment
without showing label controls in its title-first state. Planner rows do not
show label chips. Saved views store only validated task-library filters and
appear in Tasks local navigation. Every stored search, List, label, placement,
due-state, absolute planned/due date, multi-priority, completion, and sort
criterion is editable through the Tasks filter surface and executed by the
same canonical query capability. Do not add a free-form query language,
arbitrary colors, color-only state, inheritance, or nesting.

Archive and restore remain direct and reversible. Permanent label deletion is
available only from Archived labels, names the label in a destructive
confirmation, and returns focus to the next archived item, previous item, then
the section action. Deletion removes assignments without deleting tasks.
Saved views keep a deleted stable label ID as a visible invalid criterion;
never remove that filter or run a broadened result implicitly.

List creation and renaming are inline. List archive, restore, assignment, and
empty-List removal are direct and offer Undo. Removing a non-empty List uses
one named confirmation and returns its tasks to Braindump while preserving
their execution placement and due fields. Archived-List tasks remain eligible
for date- and priority-derived smart views; the List leaves active navigation
and assignment choices. Batch assignment uses an explicit selection mode
instead of persistent row checkboxes.

Import is an infrequent dedicated Tasks route, not a dialog or integration.
The Choose step accepts a generic CSV, the documented Uredan CSV, or Todoist CSV
exports. A generic CSV adds an in-page **Map CSV columns** step before Preview:
show a source example beside each destination, require one unique Title
mapping, suggest only deterministic approved heading aliases, and identify
every populated ignored column in Preview. File selection and any required
mapping must lead to an owner-scoped Preview before commit. Preview names every
mapped, unsupported, invalid, and duplicate outcome; no task is visible until
the bounded batch commits atomically. Refresh and retry reuse the same
idempotency key and reviewed mapping. Result offers Undo import without
modifying pre-existing matched content.

Ordinary task deletion means Move to Trash. It commits directly, removes all
visible projections, and offers immediate Undo. Restore from Trash is direct
and returns the stored organization and execution placement. Only permanent
deletion requires a destructive confirmation that names the task.
Cancellation returns focus to its invoking Trash row. Success moves focus to
the next row, previous row, or the view's add control, in that order. A failed
Trash, restore, or permanent-delete mutation restores the exact initiating
view instance and announces failure without undoing newer work.
Trash has no automatic time-based purge. A task remains recoverable until the
user permanently deletes it or deletes the owning account.

Controls have at least a 44 × 44 px effective touch target. Visible controls
may be smaller when surrounding padding supplies the target.

## Timezone and date ownership

The saved IANA timezone in Account defines Today, rollover, due-date grouping,
trial date labels, and the first day shown by the planner. Browser timezone
detection may suggest a change but never silently changes the saved timezone.

- Show the saved timezone with a human-readable current UTC offset.
- When the browser and saved zones differ, present a quiet, explicit update
  action and keep the existing zone until the user confirms.
- Validate timezone identifiers before persistence and keep the previous value
  on failure.
- Daylight-saving transitions and travel must not turn date-only task values
  into timestamps or shift their calendar date.
- Due date is date-only. Optional due time is a local `HH:mm` wall-clock value,
  is valid only with a due date, and does not make a task overdue partway
  through that day. A confirmed timezone change preserves both displayed
  values.
- Recurrence calculates date-only anchors in the saved timezone. A missing
  monthly day uses the last valid day; completing an overdue fixed occurrence
  creates the next future occurrence instead of every missed copy.
- Reminder date/time also preserves its displayed wall clock after a confirmed
  timezone change. A DST gap uses the first valid instant after the gap; an
  ambiguous repeated time uses the earlier instant. The server, not a browser
  timer, owns delivery and deduplication.
- A timezone change refreshes planner context so Today and rollover are
  recalculated from the authoritative saved zone, then refreshes due smart
  views, recurrence, and reminder schedules from that same authority.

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

## Public AI access explanation

The public website may explain Uredan's provider-neutral AI access at `/ai`.
Lead with planning outcomes and concrete examples before protocol terminology.
Keep setup, endpoint copy, active connections, and revocation in authenticated
Settings; the public page links into that existing journey and never renders a
token, secret, grant, provider identifier, owner ID, or environment value.

Link the page from the existing website Product navigation without adding a
planner control or authenticated top-level destination. Use the normal website
shell, type, Stone surfaces, focus treatment, and responsive section rhythm.
Do not use vendor logos, a separate AI visual identity, decorative gradients,
chat mockups, or claims that Uredan supplies the external AI client. At 375 px,
examples and permission groups stack without horizontal overflow. The complete
decision and regression contract is recorded in
`docs/research/mcp-public-page-ux.md`.

## Color use

Semantic color must remain restrained:

- Neutral foreground and borders carry ordinary states.
- Red is reserved for destructive actions and errors.
- Amber may indicate high priority or trial urgency.
- Green may confirm success, but completion should not depend on green alone.
- Selected theme gradients color only the authenticated app or public
  website's ambient canvas and identity moments. They are not generic
  selection or button fills.
- Every theme supplies separate light and dark treatments. `system` resolves
  from the live device preference, while an explicit mode always wins.
- `time` uses the saved timezone in the authenticated app and the browser's
  local IANA timezone on the public website, with the existing
  dawn/day/sunset/night phase boundaries. Phase never overrides the selected
  lightness.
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
Task-library pagination preserves existing rows and uses an explicit Load more
action. Trashed tasks are excluded from every active projection. Archived Lists
remain readable and keep their task assignments.

Planner range pagination also uses an explicit Load more action. While omitted
pages remain, disable date moves and Braindump/day reordering, explain the
complete-order requirement beside the action and in task details, and leave
non-placement task edits available. Restore the correct cursor whenever the
user returns to a previously viewed week. A stale Load more checkpoint
refreshes page one before retry. An exact move to an unloaded destination
loads every destination page without replacing the visible Braindump.

Import keeps Choose, Preview, Commit, and Result states distinct and never
reveals a partial batch. Offline Quick Add distinguishes local Waiting,
Syncing, Needs attention, storage unavailable, and server-synced states.
Reminder surfaces distinguish saved data from browser subscription and actual
delivery state. Recurrence never renders an optimistic second occurrence before
the authoritative transition.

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
- Treat each rendered task as a view instance: canonical task ID plus
  projection and group. Update all appearances after a mutation, but keep
  focus in the initiating projection.
- Labels must remain available to assistive technology when visually hidden.
- Dialogs and sheets trap focus, return focus to their trigger, close with
  Escape, and expose a labelled title.
- Popovers return focus to their trigger. The non-modal task inspector does not
  trap focus and exposes a labelled region plus an explicit close/back action.
- Movement and destructive actions restore a predictable focus target after
  success, cancellation, disappearance, and rollback.
- If an initiating task instance disappears, focus its next row, previous row,
  or local add control, in that order. Never jump to another projection of the
  same task. Undo restores the source instance and exact local order where
  manual ordering applies.
- Checklist item deletion focuses its next item, previous item, then Add item.
  Recurring completion uses the initiating task instance's fallback and never
  jumps to the new occurrence in another projection.
- Import error summaries link to the exact preview row. After commit, focus the
  View imported tasks action; Back or refresh must not resubmit.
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

Every planner or task-library change is checked at:

- 375 × 812 px mobile.
- 768 × 1024 px tablet.
- 1280 × 800 px laptop.
- 1440 × 900 px desktop.

Verify long titles, empty and dense days, 200% zoom, keyboard-only navigation,
touch movement, duplicate task projections, collapsed completion, search and
filters, recurrence scope, reminder permission, long checklists, label
overflow, import Preview, offline queue and software keyboard, reduced motion,
read-only entitlement, and error rollback.

## Shared component and Storybook rule

A component used by a second production consumer moves to `@uredan/ui` and gains
a colocated story in the same change. Every export from `@uredan/ui` always has
a story.

Stories cover relevant variants, loading/empty/error/disabled states, keyboard
focus, reduced motion, and a narrow viewport. Interactive components include
interaction tests and accessibility checks.

The brand `Logo` is independently reusable and therefore ships with its own
Storybook story in `@uredan/brand`.
