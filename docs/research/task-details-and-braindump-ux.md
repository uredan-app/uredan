# Task details and Braindump UX impact

Status: accepted implementation brief

Reviewed: 2026-09-01

Current operational exception: ADR 0033's Google-derived-data transfer pause
continues after Google OAuth data-access approval and omits **Copy for
assistant** and **Open in Codex** from task details in every responsive,
read-only, and offline state. The historical header guidance below applies only
when that separately reviewed handoff capability is available; Close/Back
remains and ordinary task copy remains available from the task menu.

Decision:
[ADR 0018](../adr/0018-task-details-dialog-and-braindump-disclosure.md)

## User outcome, frequency, and insertion point

A user can open one task in a calm, focused details surface without losing the
day they were viewing, keep active Braindump work fast to load, and reveal
completed captures only when needed. Task inspection and contextual capture
are frequent actions in Planner and Tasks. Braindump completion review and
panel collapse are occasional controls in the existing left rail; neither adds
a destination or a standard-flow step. When the desktop panel is collapsed,
its complete rail column is removed and the authenticated header identity
remains the persistent restore control.

Success means desktop details are centered, mobile details are full-screen,
all pickers reuse the card interaction, the planner scroll anchor is unchanged,
and creating or scanning an ordinary active task does not fetch completed
Braindump history.

## Existing journey and regression surface

The current Planner replaces its left Braindump rail with a non-modal
inspector. `openInspectTask` then explicitly scrolls the shared day rail to
`left: 0`, producing the reported loss of context. Tasks uses a sticky details
surface at extra-large widths and a fixed full-screen surface below that.
Task details use a mix of shared date pickers, a numeric duration input, and a
generic priority select.

Braindump receives every unlisted task in the planner-range query, including
completed items, and renders them in one sequence. Its panel cannot collapse.
The supplied production screenshots and the August 1 composer reference were
inspected together with Planner, Tasks, TaskInspector, TaskCard, TaskComposer,
BraindumpPanel, shared stories, repository range pagination, browser history,
offline replica, keyboard drag, and end-to-end coverage. The composer reference
confirms a compact raised surface with a title-first draft and submit action.

The collapsed desktop state was rechecked on 2026-08-03 using the supplied
production Planner captures, `PlannerClient`, `DayColumn`, the existing desktop
collapse end-to-end test, and the accepted product UI guidance. Replacing the
viewport-height wrapper with a 48 px restore surface removed the empty rail and
preserved focus. The follow-up production capture shows that the remaining
`top: 5.75rem` sticky inset lowers that surface beside the composer and task
rows, while every Backlog and day column begins with a 48 px list header. The
restore action therefore looks detached even though it already occupies the
correct first grid column.

Adjacent regressions are same-document Back and Forward, focus return, dialog
dismissal, destructive task removal, inline save errors, picker focus, desktop
horizontal scroll, mobile safe areas, duplicate Planner/Braindump projections,
range pagination, offline snapshots, completed day visibility, composer draft
retention, read-only state, and 375 px action-row wrapping.

## Current-product comparison

- [Todoist task view](https://www.todoist.com/help/articles/use-the-task-view-to-manage-tasks-in-todoist-eDeRDO0C)
  was revalidated on 2026-08-01. It opens one task view from a row, collects
  date, priority, labels, reminders, and richer details in that focused surface,
  and uses a dedicated mobile task view. Uredan adopts the focused, single-task
  hierarchy while retaining independent autosave and its own simpler field set.
- [Asana task fields](https://help.asana.com/s/article/task-fields) and
  [task actions](https://help.asana.com/s/article/task-actions) were revalidated
  on 2026-08-01. Asana opens task details from the row, keeps all task fields in
  one details surface, and offers a full-screen focus mode. Uredan uses a
  centered desktop dialog and automatic full-screen mobile layout instead of
  a second user-selected mode.
- The accepted [Sunsama workflow study](./sunsama-task-workflows.md) still
  governs direct card controls, progressive capture, and Braindump-to-day
  planning. Uredan keeps those frequent operations outside details even though
  the richer editor now uses a modal focus boundary.

## Options and decision

1. Keep the rail inspector and remove only the scroll reset. This fixes the bug
   but does not satisfy the explicit centered/full-screen product direction.
2. Navigate to a dedicated task route. This gives mobile a full page but loses
   same-document Planner and Tasks context and adds route loading states.
3. Use a centered desktop dialog that becomes full-screen below 768 px. Chosen.
   It preserves the background geometry, reuses the established Base UI dialog
   focus and dismissal contract, and gives mobile one stable safe-area surface.

For Braindump, loading all completed history initially was rejected because it
does work outside the active-planning path. Hiding it after loading was rejected
because it does not improve initial performance. The chosen split loads active
Braindump rows with the bounded planner range, retains completed rows required
by visible day and Backlog projections, and fetches the full completed
Braindump projection only when its disclosure opens.

For panel collapse, removing the rail without a persistent restore target was
rejected as undiscoverable. The earlier compact left-edge restore control fixed
the empty full-height surface but still reserves 48 px and exists only in
Planner. The 2026-08-05 follow-up instead uses the authenticated Planner/Tasks
header identity as the persistent toggle, with an adjacent Inbox glyph and
explicit expanded state. The mark remains unmodified, the collapsed rail takes
no horizontal space, and the same presentation state survives navigation
between the two work destinations. Mobile has a dedicated Braindump
destination, so panel collapse does not apply there.

## Before and after flow

- Details: select task → rail replacement → horizontal jump becomes select task
  → centered/full-screen dialog, with no rail movement or scroll change.
- Planned time or priority in details: edit generic field → blur/select becomes
  activate the same card picker → choose/save.
- Braindump startup: fetch active and completed unlisted tasks → render all
  becomes fetch active unlisted plus visible planned work → render active.
- Completed review: scan mixed list becomes activate **Completed** → loading or
  retry → completed rows.
- Composer options: type title → submit becomes type title → optional property
  controls appear → submit. Ignoring the options adds no step.
- Braindump collapse: activate **Collapse Braindump** or the expanded header
  identity -> the full rail column disappears and focus rests on the header
  toggle. Activate **Show Braindump** in that same position to restore the rail.
  Step delta: zero; Planner and Tasks share the state.

## State, responsive, accessibility, and data contract

| Dimension          | Contract                                                                                                                                                                                                                                                   |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop            | Dialog is centered, bounded, and scrolls internally. Planner and Tasks geometry remain unchanged beneath an inert backdrop. A collapsed Braindump removes its rail column; the header mark plus adjacent Inbox glyph remains the labelled restore control. |
| Mobile/touch       | Dialog fills the viewport and safe areas. All writable card controls remain visible; Braindump panel collapse is not added.                                                                                                                                |
| Keyboard           | Opening traps focus in details. Escape and the labelled Close action dismiss. Pickers return focus to their trigger. Composer Enter submits and Control/Command+Enter submits then opens details.                                                          |
| Focus              | Close, outside dismissal, and browser Back return to the originating task instance, then next row, previous row, or composer. Opening and closing never focus or scroll the day rail.                                                                      |
| Loading            | Completed Braindump keeps its disclosure and panel geometry, announces loading, and disables duplicate requests. Details preserve the task form while individual saves run.                                                                                |
| Empty              | An opened completed section with no rows says `No completed thoughts yet.` Active Braindump retains its existing empty guidance.                                                                                                                           |
| Error              | Completed loading shows an inline Retry action. Composer and picker failures retain every attempted value. Details field failures remain beside their form.                                                                                                |
| Disabled/read-only | Details remain dismissible. Pickers render current values without mutation. Completed history can still be read. Collapse and expand remain presentation-only.                                                                                             |
| Hover/focus        | Unset duration and due controls may hide visually only on hover-capable desktop. `focus-within` reveals them before keyboard use; set values and priority remain visible.                                                                                  |
| Reduced motion     | Dialog entry and disclosure changes use the shared reduced-motion treatment; rail collapse does not slide.                                                                                                                                                 |
| Rollback           | No presentation disclosure needs rollback. Task create and property mutations keep existing field-scoped optimistic rollback and server authority.                                                                                                         |
| Destructive        | Move to Trash remains the existing direct recoverable action. Its success closes details; permanent deletion is unchanged.                                                                                                                                 |
| Data/parity        | No task semantic changes. Existing owner-scoped create, completion, organization, placement, due, priority, and duration contracts and MCP tools remain authoritative.                                                                                     |

Completed-task lazy loading deduplicates by canonical task ID. A completed task
with a visible planned day stays in that day's completed disclosure and is not
loaded into Braindump. Reopening an unplanned completed task moves it to the
active Braindump sequence immediately.

## Whole-journey verification plan

- Storybook-test desktop centered and 375 px full-screen dialog composition,
  focus trap/return, Escape, reduced motion, long content, read-only, pending,
  and inline error states.
- Storybook-test blank and drafted composers, property selection, successful
  reset, retained failure, Braindump collapsed/restored states, and completed
  loading, empty, error, retry, expanded, and collapsed states.
- Unit and integration-test the planner range exclusion, owner predicate,
  completed query pagination, canonical deduplication, and active/completed
  projection transitions.
- End-to-end test Planner and Tasks details on desktop and mobile, browser
  Back/Forward, outside/Escape/Close dismissal, focus return, TaskInspector
  pickers, unchanged horizontal scroll, panel collapse/restore, compact
  collapsed-control geometry and list-header alignment, deferred completed
  loading, reopening, card hover/focus controls, and composer options.
- Re-run continuous-day loading and recycling, pointer/keyboard drag, duplicate
  projections, pagination guards, offline replica, read-only entitlement,
  accessibility, 200% zoom, touch targets, formatting, architecture, MCP
  parity, lint, typecheck, unit tests, Storybook tests/build, application build,
  and cross-browser planner/task-library E2E.

## 2026-08-30 expanded Plan backdrop continuity

### User outcome and frequency

A user who opens task details from the full-screen Plan timeline keeps the
selected day's Plan surface visible beneath the modal backdrop. Inspecting a
planned task is frequent within Plan; success means details opens and closes
without the Plan, Braindump, selected day, timeline position, or task-list
context disappearing or being recreated. The standard flow remains **open
Plan -> open task details -> close details**, with a step-count delta of zero.

### Existing journey and regression surface

The accepted dialog contract keeps Planner geometry mounted beneath an inert
backdrop, and the accepted Plan contract keeps the selected day in one
in-Planner focus surface. The task-list Planner already follows that contract.
Full Plan instead conditionally removes its complete surface while a task is
inspected, leaving only the backdrop and dialog until details closes. This is a
narrow lifecycle regression in an accepted pattern, so the Todoist, Asana, and
Uredan evidence above remains applicable and additional external research
would not change the insertion point or hierarchy.

Adjacent regressions are desktop and mobile Plan rendering, modal focus and
inertness, Escape/outside/Close dismissal, focus return to the originating
timeline block or task card, selected-day and scroll continuity, Braindump
visibility, loading and calendar projections, read-only details, reduced
motion, and ordinary Planner task details.

### Options and rejected alternatives

1. Make the modal backdrop opaque. Rejected because it would conceal rather
   than preserve context and would weaken the shared dialog treatment.
2. Recreate a decorative Plan background inside the dialog portal. Rejected
   because it would duplicate state and could drift from the authoritative
   selected day.
3. Keep the existing Plan surface mounted while details is open. Selected
   because the dialog already supplies focus containment, inertness, dismissal,
   and backdrop presentation without changing either workflow.

### Recommended integration and before/after steps

Remove task-inspector activity from the condition that mounts full Plan. The
dialog remains the only active focus surface while open; the unchanged Plan
and optional desktop Braindump remain rendered underneath. Closing details
returns focus through the existing origin contract and reveals the same Plan
instance. No new control, destination, overlay, motion, or data request is
introduced.

### State, responsive, accessibility, and data contract

- Desktop and 375 px layouts retain their current centered and full-screen
  dialog geometry. The backdrop shows stable Plan context on desktop; mobile
  retains the mounted Plan underneath its viewport-filling dialog.
- Keyboard, pointer, touch, Escape, outside dismissal, browser history, focus
  trapping, and focus return keep the existing task-details behavior. The
  background remains inert and cannot be manipulated through the dialog.
- Loading, empty, error, disabled, read-only, calendar-event, offline rollback,
  destructive, and reduced-motion behavior do not change because no task or
  planning state is copied or mutated. The mounted surface continues to render
  its current authoritative projection.
- No schema, ownership, entitlement, route, application capability, browser
  contract, or MCP contract changes.

### Verification plan

- Add desktop browser coverage that opens full Plan, opens details from a
  timeline block, asserts the same full Plan and Braindump remain visible
  beneath the modal backdrop, then closes details and verifies focus returns to
  that block.
- Retain the existing 375 px task-details, Plan navigation, modal dismissal,
  ordinary Planner context, reduced-motion, accessibility, and no-overflow
  coverage.
- Run formatting, architecture, MCP, lint, typecheck, focused Planner browser
  tests, application tests, and the relevant build.

## 2026-08-15 URL-backed task-details navigation

### User outcome and frequency

Opening any Planner or Tasks card exposes the selected task in the current URL.
The browser or system Back action then closes details before returning to an
earlier page. Task inspection is frequent; the standard flow remains activate
task -> review or edit -> dismiss, with no added step or destination.

### Existing journey and regression surface

The current shared history helper pushes an opaque task marker while leaving
the URL unchanged. Planner and Tasks restore the dialog from that marker, but
the visible navigation entry is indistinguishable from its background page.
The existing dialog, card activation, focus restoration, Back/Forward tests,
Tasks filters and pagination URL, Planner start/view URL, optimistic task-ID
resolution, stale-task cleanup, and deletion paths were revalidated.

The regression surface is opening, switching, closing, direct URL entry,
Back/Forward, stale or deleted tasks, exact focus return, horizontal Planner
scroll, Tasks filters and page count, mobile system Back, read-only details,
and Next.js history-state interoperability.

### Current pattern evidence

ADR 0018 and this brief already accept a contextual centered/full-screen dialog
with one same-document navigation entry. The task-library brief already makes
view, filter, sort, and page restoration URL-authoritative. Encoding the open
task in that same URL is a narrow navigation correction to the exact accepted
interaction, so the revalidated Uredan evidence is sufficient and another
competitor comparison would not change the surface choice.

### Options and rejected alternatives

1. Keep the same-URL history marker. Rejected because the open state is not
   represented in the navigated URL.
2. Add a dedicated task page. Rejected because it would replace the accepted
   contextual dialog, add route loading, and lose the visible Planner or Tasks
   background.
3. Add `task=<id>` to the current Planner or Tasks query while retaining a
   namespaced history marker only to identify locally owned entries. Chosen
   because it makes navigation explicit without adding a screen or task API.

### Recommended integration and before/after steps

- Opening a card changes the current URL to the same path and query plus
  `task=<id>`, using one pushed entry; the dialog opens as it does today.
- Opening another task while details is already active replaces only `task` in
  that entry instead of stacking dialogs.
- Back restores the exact prior Planner/Tasks URL and closes details. Forward
  restores a still-loaded task. Close, Escape, and desktop outside press consume
  the same entry.
- A direct URL with a valid loaded task first establishes the same URL without
  `task` as a local base entry, then restores the task entry. Its first Back
  therefore closes details. Invalid or stale task values are removed in place.

The standard-flow step delta is zero.

### State, responsive, accessibility, and data contract

- Desktop, 375 px mobile, pointer, touch, keyboard, focus trapping, focus
  return, safe areas, and reduced motion retain the accepted dialog behavior.
- Loading, empty, field error, disabled, read-only, optimistic rollback, and
  destructive task behavior do not change. Details remain dismissible in every
  state; deletion cannot leave a stale task query behind.
- Existing Planner `start`/`view` and Tasks view/filter/sort/saved/pages
  parameters are preserved byte-for-byte except for normal URLSearchParams
  serialization. The hash is preserved.
- The URL exposes the existing opaque task ID, not task content. Server session,
  owner predicates, entitlements, mutations, application capabilities, and MCP
  parity remain authoritative and unchanged.

### Verification plan

- Unit-test task-query parsing, addition, replacement, removal, malformed
  values, preservation of unrelated query/hash state, and private Next.js state
  stripping.
- End-to-end test Planner and Tasks opening to a changed URL, Back closing to
  the exact prior URL before the previously visited page, Forward restoration,
  direct URL seeding, stale cleanup, and explicit Close.
- Re-run exact focus return, desktop horizontal scroll, 375 px system/visible
  Back equivalence, Tasks filter/page history, deletion, read-only details,
  formatting, architecture, MCP, lint, typecheck, focused tests, and app build.

## 2026-08-06 advanced-property progressive disclosure

### User outcome and frequency

A user opening task details sees the fields needed for ordinary editing first,
while infrequent Labels, Repeat, and Reminder configuration stays compact until
requested. The current value remains scannable. Success removes explanatory
clutter and long always-open option sets without hiding saved state or adding a
route, modal, confirmation, or persistence step.

### Existing journey and regression surface

The supplied authenticated Edge task-details capture, `TaskInspector`,
`TaskAdvancedProperties`, shared label, recurrence, and reminder controls,
their Storybook interactions, and Planner end-to-end advanced-property journey
were inspected. Labels currently render their complete search and checkbox
list inline. Reminder renders shortcuts, due-relative choices, date/time
fields, and delivery helper copy at all times. Repeat already hides its rule
form, but leaves lifecycle controls and helper copy expanded for an existing
series. The List field also repeats an independence disclaimer directly above
the separately labelled planning and due fields.

The accepted label, recurrence, reminder, and focused-details research already
requires anchored or progressive editors inside the same dialog. This change
applies that exact hierarchy, so further competitor research would not alter
the decision. Regression surfaces are autosave status, optimistic label
rollback, recurrence lifecycle and Undo, reminder delivery honesty and Undo,
loading/error/read-only/offline states, Escape nesting, focus return, 375 px
scrolling, and accessibility names.

### Options and rejected alternatives

1. Keep every advanced editor inline. Rejected because it makes opening details
   present configuration before intent and buries ordinary task fields.
2. Move advanced properties to another route or nested modal. Rejected because
   it loses task context and adds an unnecessary navigation or focus boundary.
3. Keep concise summaries in details, open Labels in the existing anchored
   popover, and disclose Repeat/Reminder editors inline from Add/Edit. Chosen
   because it reuses current components and preserves every mutation path.

### Recommended integration and before/after steps

- List: scan field plus disclaimer becomes scan the clearly labelled field;
  step delta zero.
- Labels: scan full catalogue -> toggle becomes activate Labels summary ->
  search/toggle. Editing adds one intentional disclosure step; Escape dismisses
  the anchored picker and returns focus to Labels.
- Repeat and Reminder: opening details no longer exposes option sets. Activate
  Add/Edit to reveal them; save returns to the concise summary. Cancel or
  Escape collapses and returns focus to the trigger.
- Checklist remains inline because task execution commonly uses its current
  items directly.

### State, responsive, accessibility, and data contract

- Desktop uses one anchored Labels popover and inline Repeat/Reminder
  disclosures inside the existing centered dialog. Mobile uses the same order
  and full-screen details surface with 44 px targets and no horizontal overflow.
- Summaries report loading, unset, saved, paused/suspended, delivered, and
  read-only states. Errors and Undo remain visible after an editor collapses;
  failures preserve attempted input and keep the relevant editor available.
- Add/Edit triggers expose `aria-expanded`; Escape unwinds the innermost
  popover/editor before the task dialog. Cancel restores focus to the trigger.
- Offline and read-only states remain readable and disable only mutations.
  Delivery limitations stay available inside the expanded Reminder editor.
- No server read, mutation, ownership, entitlement, schema, recurrence,
  reminder, label, or MCP semantic changes. Destructive behavior is unchanged.

### Verification plan

- Storybook-test Labels field-trigger/popover focus and selected summary;
  Repeat and Reminder collapsed, add/edit, cancel/Escape, loading, saved,
  pending, error, read-only, offline, narrow, and reduced-motion states.
- End-to-end test details initial hierarchy, absent advanced option controls,
  label create/apply in the popover, recurrence add/pause/resume, reminder
  set/remove/Undo, focus return, and removal of the List disclaimer.
- Re-run task-details close/Back/history/focus, autosave, read-only, rollback,
  desktop/mobile screenshots, accessibility, formatting, architecture, MCP
  parity, typecheck, unit tests, Storybook, and app build.

## 2026-08-09 multiline task-title follow-up

### Outcome and current-pattern evidence

A user can read and edit a long task title in details without horizontal
clipping, matching the wrapping title already visible on its task card. Long
titles are occasional, while opening details and editing a title are frequent.
The current `TaskCard`, `TaskInspector`, accepted details dialog, desktop
bounded layout, and 375 px full-screen layout were revalidated. This is the
exact accepted task-details pattern, so new competitor research would not
change the insertion point.

The details header currently truncates the title to one line and the Task field
uses a single-line input. Updating only the header was rejected because the
editable field would still hide overflow. A contenteditable replacement was
rejected because it changes form, paste, selection, and accessibility
semantics. The chosen option uses the existing shared textarea as a wrapping
title field, preserves the 240-character limit, and keeps the current Enter or
blur save plus Escape revert contract.

Before and after remain **open details -> edit Task -> Enter or blur**. Step
delta: zero. The header and field wrap naturally on desktop, 375 px mobile, at
200% zoom, and in read-only state. The field remains labelled **Task**, keeps
its focus ring and pasted-attachment behavior, and may be vertically resized
without horizontal overflow. Saving, inline errors, disabled state, modal
focus, Back/Close return, loading, rollback, destructive behavior, reduced
motion, ownership, schemas, browser capabilities, and MCP semantics do not
change.

Verification covers static/component rendering of the textarea and wrapped
header, desktop and 375 px browser measurements for a long title, Enter/blur
save, Escape revert, read-only display, focus return, accessibility, and the
existing task-details regression suite.

## 2026-08-13 task text capacity and details-header follow-up

### Outcome, journey, and accepted evidence

Users can keep more context directly on a task: titles grow from 240 to 360
characters and notes from 2,000 to 4,000 characters. Opening details shows the
single editable Task field without repeating the same title as a visual
subheader. The accepted wrapping title field, focused dialog, autosave, and
storage schemas already support these values; this is a bounded capacity and
hierarchy correction, not a new workflow. Additional product research would
not change the existing field or modal insertion point.

The standard journey remains **open details -> edit Task or Notes -> Enter or
blur**, with a step delta of zero. Contextual composers, Quick Add, grouping,
browser routes, local drafts, and browser/MCP application inputs use the same
360-character title boundary. Notes accept 4,000 characters through browser
and MCP task create/update paths. Persisted legacy reads retain their wider
500/10,000 compatibility ceiling.

### State and verification contract

- The visible details header contains **Task details**, the presentation-only
  **Open in Codex** action accepted by ADR 0033, and Close/Back; the modal's
  screen-reader title may still include the task title so simultaneous dialogs
  remain distinguishable.
- Long title and notes fields wrap and scroll inside the existing bounded
  desktop/full-screen mobile dialog without page overflow at 375 px and 200%
  zoom. Touch targets and focus order do not change.
- Exact-limit input succeeds; one character over is blocked or rejected at
  UI, draft, browser, application, and MCP boundaries. Existing stored values
  up to the legacy read ceiling remain readable.
- Empty, read-only, pending, error, rollback, attachment paste, reduced motion,
  destructive behavior, owner authority, and entitlement behavior are
  unchanged.
- Unit-test application schemas and draft parsing at both boundaries; update
  shared component/static coverage; browser-test the visible header, exact
  limits, save/reload, mobile wrapping, and accessibility; run architecture,
  MCP, database, formatting, lint, typecheck, relevant tests, Storybook, and
  app build gates.

## 2026-08-13 task-details completion follow-up

### User outcome and frequency

A user who is already reviewing a task can complete it without closing details
and finding the same task card. Completion is frequent, but task details remains
an optional focused surface. Success means the existing details footer offers
one direct **Complete task** action for an active task and **Reopen task** after
completion, using the same canonical completion behavior as the card.

### Existing journey and regression surface

Today, completing from a card is one activation, while completing from details
requires Close or Back, locating the card, and activating its completion
control. The accepted details dialog already keeps lifecycle state current and
its footer already owns direct Move to Trash. The standard details flow changes
from **open details -> close -> complete card** to **open details -> complete**,
removing two steps without changing ordinary card completion.

This is a narrow extension of the accepted Uredan task-details and card
completion patterns, so the existing Todoist, Asana, and Uredan evidence above
still applies and new external research would not change the insertion point.
The regression surface is active and completed projections, recurring-task
transition, optimistic rollback, completion celebration, read-only state,
footer wrapping, modal focus, mobile safe areas, and details history/focus
return.

### Options and rejected alternatives

1. Put completion in another overflow menu. Rejected because completion is a
   frequent direct action and the details footer has room for lifecycle actions.
2. Complete and close the dialog automatically. Rejected because it discards
   the user's focused context and makes immediate reversal harder.
3. Add a direct Complete/Reopen action to the existing footer. Selected because
   it preserves the dialog, reuses the canonical mutation, and adds no new
   surface or confirmation.

### Recommended integration and before/after steps

The status remains at the footer's leading edge. A wrapping action group at the
trailing edge places Complete/Reopen before Move to Trash. Activation keeps the
dialog open, changes the action label from Complete to Reopen after the
authoritative local mutation, and keeps focus on that same action. Completion
from Planner retains the existing optional device-local celebration from the
button's bounds; reopening never celebrates.

### State, responsive, accessibility, and data contract

- Desktop and 375 px mobile use the same footer order and wrapping. Both actions
  retain at least 44 px effective touch targets without horizontal overflow.
- The visible action and accessible name are **Complete task** or **Reopen
  task**. Pending completion makes both footer lifecycle actions unavailable;
  the dialog remains dismissible. Success does not move focus.
- Read-only and Trash details keep lifecycle mutation unavailable. Empty and
  loading states do not apply because the action exists only for a resolved
  task. Reduced motion suppresses celebration through the existing preference.
- Failure leaves the previous lifecycle state in place and reports recovery in
  the details surface. Completion is reversible rather than destructive; Move
  to Trash remains separate.
- The browser and MCP completion contracts do not change. Planner and Tasks
  call their existing owner-scoped, entitlement-enforced completion path,
  including effective Status selection, recurring-task transition, and
  optimistic rollback.

### Verification plan

- Static-test active, completed, and read-only footer states and action order.
- Browser-test completion and reopening inside details at 1280 px and 375 px,
  focus retention, dialog persistence, completed projection, recurring behavior,
  and the unchanged Close/Back path.
- Re-run task-card completion, accessibility, Storybook, formatting,
  architecture, MCP, lint, typecheck, app tests, and production builds.

## 2026-10-08 task-details opening focus follow-up

### UX impact brief and existing-pattern evidence

The accepted ADR 0018 journey remains **capture with Control+Enter -> edit task
details -> Close/Back -> created task card**. The standard flow step delta is
zero. This follow-up restores the existing initial Close/Back focus contract;
it adds no destination, command, or confirmation. The brand, tokens, typography,
dialog dimensions, and header order remain consistent with the current brand
and product UI guides.

The complete Linux WebKit matrix on PR #654 reproduced a failed initial Back
focus assertion in the 375 px contextual-capture journey on both attempts.
The dialog was visible and correctly sized. Current code gives the shared
task-details popup no explicit initial focus while the application separately
requests Close focus after two animation frames. The current header also has
actions before Close/Back. The existing ADR, research, stories, and browser
assertion revalidate this exact Uredan pattern. Local mock browser journeys and
Storybook provide product access; authenticated production host acceptance
remains separately gated.

[Base UI's dialog focus contract](https://base-ui.com/react/components/dialog#custom-focus-management)
provides a popup-owned `initialFocus` callback. Its default chooses the first
tabbable element, or the popup after touch input. This supports an explicit
Close/Back target without changing shared Dialog defaults.

### Options and decision

- Increase the application's animation-frame delay: rejected because a longer
  delay still competes with the popup lifecycle and may steal later user focus.
- Change initial focus for every Dialog: rejected because unrelated dialogs
  have different intended entry controls.
- Let TaskDetailsDialog choose its own Close/Back element through Base UI:
  selected because both Planner and Tasks share the accepted details journey.
  Scope the lookup to the opening popup; retain Base UI's fallback if no close
  control exists.

### State and whole-journey verification contract

- Desktop, narrow viewport, keyboard, and touch openings focus the existing
  Close/Back button. It is a safe non-editing target and does not open the
  mobile keyboard. Tab and Shift+Tab stay inside details; Escape and Back/Close
  keep their existing dismissal and task-card focus-return behavior.
- Initial focus does not depend on entrance motion or reduced-motion settings.
  Resolved read-only details remain dismissible. Loading or empty task details
  have no popup until a task resolves; no new loading or empty surface applies.
- Focus does not mutate data, so mutation pending, errors, optimistic rollback,
  completion, and Move to Trash retain their current semantics. No new
  destructive action, entitlement, ownership, or browser/MCP capability is
  introduced; this is the accepted presentation exemption.
- Add Storybook interaction coverage with an earlier header action so default
  first-control focus cannot accidentally satisfy the Close assertion. Verify
  initial focus, keyboard trapping, and narrow-viewport Escape dismissal.
- Re-run the original contextual capture browser journey in Chromium and
  WebKit on desktop and mobile, including its exact dialog geometry and focus
  return. Cover existing Tasks details, completion, read-only, and dismissal
  journeys, shared accessibility stories, root gates, and the full browser
  matrix before recording final acceptance.

### Follow-up: retain editing focus after opening

The [complete #656 matrix](https://github.com/uredan-app/uredan/actions/runs/37717127302)
passes all 330 Chromium cases without retries, but WebKit records 202 passed,
one failed, one flaky and 680 intentional skips. The original inline-editing
journey loses title focus after Tab or Escape; the saved desktop screenshot
shows Close focused. Both desktop attempts fail. This remains a failed complete
receipt despite the earlier focused successes.

The popup now establishes Close/Back focus, while four application entry paths
still schedule the former unconditional two-frame focus call. An early Close
assertion can succeed before that second call finishes; it can then pull focus
back after the user starts editing. Remove that competing application helper
and its Planner/Tasks opening and history-restoration calls. Base UI already
guards its opening focus against closure and focus moving to another control
inside the popup. Keep that single popup-owned lifecycle, the existing initial
target, and the existing dismissal/focus-return paths.

For the single planner owner, optional details is a frequent capture and review
surface. Success means **open -> Close/Back focus -> Tab -> edit or cancel the
field -> dismiss -> task focus**, with no added step. This is the same accepted
ADR 0018 keyboard pattern, with unchanged brand, responsive, touch, loading,
read-only, error, rollback, destructive, and reduced-motion contracts above.
Verify the original inline-editing case repeatedly on mobile and desktop
Chromium/WebKit without retries, together with contextual capture, direct task
URLs, Back/Forward, checklist/child details, completion, failure recovery, and
Task Library focus return. Preserve every original focus assertion and the
complete matrix gate.

The application follow-up shipped in
[PR #657](https://github.com/uredan-app/uredan/pull/657), merged as
`f081c7fe51b9cae6ff5b69b94d934a957f34cb87`. Local production-build adjacent
journeys pass 33 cases with three intentional skips and zero retries. The
[Linux diagnostic](https://github.com/uredan-app/uredan/actions/runs/37727630603)
repeats the original contextual-capture and inline-editing cases ten times in
all four mobile/desktop Chromium/WebKit references: 80 passed, zero failures,
zero skips and zero retries. Required CI and the combined root/migration gates
pass. The [complete matrix](https://github.com/uredan-app/uredan/actions/runs/37728058474)
then passes 534 cases, with 1,234 intentional profile/input skips and zero failures
or retries across all eight profiles. Its source tree equals the actual merge.
These results do not establish external OAuth or native-host acceptance.
