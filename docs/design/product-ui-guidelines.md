# Nunc product UI guidelines

Status: MVP design gate

Last updated: 2026-07-27

## Product principle

The planner should make the current day feel finite and understandable. It is
quiet infrastructure for decisions, not a dashboard competing for attention.
Use whitespace, alignment, and borders before color, shadows, or decoration.

## Foundation

Nunc uses shadcn source components backed by Base UI (`@base-ui/react`).
Radix packages and imports are not allowed. Figtree is the product typeface,
Lucide supplies icons, and Stone is the neutral scale.

Use the shared tokens in `@nunc/brand` for color, spacing, type, radius, motion,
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

- A horizontally scrollable seven-day range begins with today.
- Day columns are 288–320 px wide and separated by Stone-200 borders.
- Braindump is a pinned 320 px rail on wide viewports and a toggleable sheet
  when horizontal space is constrained.
- The header remains visually light and shows range navigation, Today, and
  account controls.

Mobile planner:

- Under 768 px, show one selected day rather than compressed columns.
- Use a horizontally scrollable date strip and bottom navigation for Planner,
  Braindump, and Settings.
- Avoid page-level horizontal overflow.
- Bottom controls respect safe-area insets.

## Surface and elevation

- Page canvas: white.
- Planner regions: white with Stone-200 borders.
- Hover/selected rows: Stone-50.
- Muted or completed regions: Stone-50/100.
- Overlays only: a soft two-part shadow.

Do not put ordinary task cards inside elevated cards. Task rows should read as
items in a list. Shadows are reserved for dialogs, sheets, popovers, menus,
drag overlays, and toasts.

## Task anatomy

A compact task row contains:

1. Drag handle.
2. Completion control.
3. Flexible title.
4. Optional planned-minute estimate.
5. Optional priority indicator.
6. Optional rollover count.
7. Overflow actions.

The entire non-control body opens task details. Controls remain independently
focusable. Completed tasks use reduced emphasis and a struck title without
reducing contrast below WCAG AA.

Day headers display the local date, quick-add action, and total remaining
planned minutes. Braindump uses the same task anatomy without a date.

## Interaction

Every pointer drag action has a keyboard and menu equivalent:

- Move to Today or Tomorrow.
- Choose any valid calendar date.
- Move to day.
- Send to Braindump.
- Move before or after another item.

Use a dedicated handle so tapping a task still opens details. Require a brief
hold before touch dragging. Pointer, keyboard, and menu movement all use the
same atomic command. Persist only on drop, update optimistically, and remove
only the failed optimistic change if persistence fails; a late response must
never overwrite a newer edit or move.

Task planning dates are date-only values. The editor always offers Braindump
and an explicit calendar-date input, even when the chosen date is outside the
visible seven-day range. Changing task details and destination is one save
operation, not two sequential mutations.

Deleting a task requires a destructive confirmation that names the task.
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

## Color use

Semantic color must remain restrained:

- Neutral foreground and borders carry ordinary states.
- Red is reserved for destructive actions and errors.
- Amber may indicate high priority or trial urgency.
- Green may confirm success, but completion should not depend on green alone.
- The time gradient is identity, not a generic selection or button fill.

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

## Focus and accessibility

- Meet WCAG 2.2 AA contrast.
- Use a 2 px Stone-900 focus ring with a 2 px white offset.
- Preserve logical DOM order when columns scroll horizontally.
- Announce drag pickup, destination, drop, and cancellation.
- Announce the destination list and one-based position while moving.
- Labels must remain available to assistive technology when visually hidden.
- Dialogs and sheets trap focus, return focus to their trigger, close with
  Escape, and expose a labelled title.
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

A component used by a second production consumer moves to `@nunc/ui` and gains
a colocated story in the same change. Every export from `@nunc/ui` always has
a story.

Stories cover relevant variants, loading/empty/error/disabled states, keyboard
focus, reduced motion, and a narrow viewport. Interactive components include
interaction tests and accessibility checks.

The brand `Logo` is independently reusable and therefore ships with its own
Storybook story in `@nunc/brand`.
