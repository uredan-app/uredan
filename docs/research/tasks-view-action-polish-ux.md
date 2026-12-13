# Tasks view action and List identity UX impact

Status: implementation gate

Reviewed: 2026-08-10

Decision: [ADR 0028](../adr/0028-task-library-action-and-list-identity-refinements.md)

## User outcome and frequency

A person can scan a quiet Tasks header, reach infrequent maintenance commands
without competing with daily task actions, hide predefined smart views they do
not use, and recognize Lists from a broader icon and bounded color choice.
Files, task selection, opening smart views, and using the desktop Braindump are
daily or repeated actions. Import, List or saved-view maintenance, smart-view
visibility, and List identity changes are occasional.

Success means **Files** and **Select** remain visible when applicable, one final
ellipsis owns infrequent actions, every hidden smart view can be restored,
Braindump task context menus behave like Tasks result menus, List reordering
saves without a validation error, long Quick Add titles remain readable, and a
future repeat preview stays identifiable without repeating visible text beside
its repeat icon.

## Existing journey and regression surface

The current Tasks result header renders Files, Import tasks, Select, and every
selected List, label, or saved-view maintenance action as peers. A selected
List can expose Edit, Move up, Move down, Archive, and Remove at once. The
predefined smart-view set is always present. The desktop Tasks Braindump renders
the shared `TaskCard` without the Base UI context-menu wrapper used by result
rows. List reorder sends `expectedVersions` as an array although the browser and
application boundary require an exact ID-to-version record, so the server
rejects the command. Quick Add still uses a one-line input even though
contextual capture already uses the accepted wrapping textarea. List identity
is limited to seven neutral icons. A future recurrence projection renders both
the repeat icon and visible **Planned repeat** text.

Before, Import is one visible header action and List maintenance is one visible
icon per command. After, open the final ellipsis and choose the command: one
extra action on intentionally infrequent maintenance, with no extra modal or
destination. Files and entering selection mode retain their current one-action
paths. Hiding the selected smart view is ellipsis -> Hide view; restoring it is
ellipsis -> Show _view_. List creation remains name -> optional icon/color ->
Create, with both identity fields optional.

Adjacent regression surfaces are desktop and 375 px Tasks headers, the compact
view selector, direct URLs and browser Back, filters, selected task state,
Braindump and result task projections, context-menu keyboard and pointer use,
List create/edit/archive/remove/Undo/reorder, saved-view reorder, focus return,
read-only and offline states, Quick Add Enter submission and draft recovery,
List rendering in every task picker/card/Timeline projection, recurrence
accessibility, and browser/MCP strict-schema compatibility.

The current code, shared components, Storybook stories, and mock Playwright
journeys were inspected on 2026-08-10. No authenticated production account or
physical touch device was used for the baseline; repository mock journeys
provide the reproducible responsive and interaction surface.

## Current pattern evidence

The accepted [Task library UX](./task-library-ux.md) already keeps Import and
management secondary, uses anchored actions for List lifecycle, and requires
URL restoration. [Desktop task context menu and multi-selection
UX](./task-context-menu-multi-select-ux.md) already requires Tasks Braindump
parity and visible alternatives. [Compact task-card controls
UX](./compact-task-card-controls-ux.md) already accepts a bounded wrapping
textarea for title-first capture. The label decision in
[ADR 0021](../adr/0021-compact-task-label-actions-and-color-cues.md) already
defines the eight named recognition colors, visible text, dark/light contrast,
and non-color meaning needed for an icon color picker.

These are exact current Uredan patterns rather than a materially new workflow,
so another external product comparison would not change the least-disruptive
integration. The earlier icon research in Task library UX remains applicable:
identity belongs in the existing anchored editor, is optional, uses a bounded
preset, and appears consistently rather than creating a List-settings
destination.

## Options and rejected alternatives

1. Keep every command visible. Rejected because occasional maintenance crowds
   Files, Select, and the title at narrow widths.
2. Move Files and Select into the menu too. Rejected because they are frequent
   view/task actions and selection needs visible state and cancellation.
3. Use separate overflow menus for global, List, and saved-view actions.
   Rejected because duplicated ellipses make scope and order unclear.
4. Keep Files and Select visible, then place Import and current-context
   maintenance in one final ellipsis. Chosen because it preserves frequent
   paths and makes the last control predictably hold secondary actions.
5. Persist hidden smart views as task data or add a Settings page. Rejected
   because visibility is reversible presentation preference, not canonical task
   state or an account-administration workflow.
6. Store a device-local hidden-view allowlist, expose **Hide this view** for the
   selected predefined view, and show explicit restore actions in the same
   overflow. Chosen because direct URLs remain valid and the preference has a
   nearby recovery path.
7. Accept arbitrary icon names, emoji, uploads, or CSS colors. Rejected because
   strict clients, rendering safety, contrast, and consistent recognition need
   bounded values.
8. Expand the curated Lucide preset and reuse the existing Stone, blue, teal,
   green, amber, orange, rose, and violet tokens for the icon only. Chosen.
9. Remove recurrence identity from future previews. Rejected because the
   non-canonical state must remain understandable. Keep the repeat glyph and
   accessible **Planned repeat** name while removing only the adjacent visible
   words.

## Recommended integration and before/after steps

- Render Files, the active selection controls, and Select first. Render one
  labelled **More task view actions** dropdown last.
- Put Import tasks in every applicable overflow. Put selected saved-view
  Rename/Move/Archive and selected List Edit/Move/Archive/Delete after Import in
  that same menu. Preserve disabled boundary items for first/last ordering.
- For a predefined smart view, include **Hide _view_**. Save hidden IDs in a
  versioned device-local preference. Hiding the current view navigates to the
  first still-visible smart view, then a saved view or List when necessary.
  When any are hidden, list each **Show _view_** recovery action in the same
  menu. Direct navigation to a hidden view remains valid and its overflow can
  restore it.
- Wrap Tasks Braindump cards in the same fine-pointer Base UI context menu and
  reuse the same selection and action content as Tasks result cards. Mobile
  remains on the visible ellipsis and normal tap behavior.
- Encode List reorder versions as an exact `{ [listId]: version }` record.
- Make Quick Add Title the same one-row, auto-growing, bounded textarea used by
  contextual capture. Enter still submits; Shift+Enter does not create a
  second capture mode.
- Expand List icons with a curated, named Lucide preset. Add one optional List
  color token whose default is Stone. Use that color only on the List icon in
  navigation, assignment choices, details, Quick Add, cards, and Timeline;
  visible List names and accessible names remain authoritative.
- Replace visible **Planned repeat** text with an icon-only marker whose hover
  title and accessible name remain **Planned repeat**.

## State, responsive, accessibility, and data contract

- **Desktop and pointer:** the final overflow is anchored to its ellipsis and
  returns focus on Escape. Right-click works across result and Braindump rows;
  context menus supplement visible controls.
- **Mobile and touch:** the same result overflow fits without horizontal page
  overflow and keeps 44 px effective targets. No long-press task context menu
  is enabled. The compact Tasks selector contains only visible smart views.
- **Keyboard and focus:** the overflow follows Files/selection in DOM order,
  uses menu roving focus, exposes complete command names, and returns focus to
  its trigger. Hiding the current view focuses the next view context. Quick Add
  keeps Enter submission and Escape/popup focus behavior.
- **Loading, empty, disabled, read-only, and offline:** task-view visibility is
  immediately available from local preference. Maintenance actions preserve
  their existing disabled reasons. Import remains reachable while a task view
  is read-only. Empty smart, saved, or List sections do not invalidate the
  recovery route.
- **Error and rollback:** failed List/saved-view reorder leaves the prior order
  and reports the existing inline error. Invalid local preference data falls
  back to all smart views visible. Failed List create/update keeps name, icon,
  and color drafts in the existing editor.
- **Archive, removal, destructive behavior:** Archive stays direct with Undo.
  Empty List removal keeps Undo; non-empty removal keeps the named confirmation.
  Moving Delete into overflow does not change either boundary.
- **Reduced motion:** menus, preference changes, icon changes, wrapping, and
  repeat-marker refinement add no motion.
- **Data and parity:** `task_lists.color_token` is additive and nullable; null
  resolves to Stone. Values are limited to the accepted eight-token set.
  Versioned v3 List list/create/update/archive/restore/reorder capabilities and
  MCP tools expose icon and color while v1/v2 remain strict and compatible.
  Smart-view visibility, menu placement, wrapping, and preview wording use the
  presentation exemption and do not change task semantics.

## Verification plan

- Unit-test hidden-view parsing/toggling/fallback, exact List-version encoding,
  expanded icon and color validation, v1/v2 stripping, and v3 schemas.
- Storybook-test expanded colored icons, create/edit selections, long Quick Add
  wrapping and Enter submission, future-repeat icon-only identity, menu
  keyboard/focus/disabled states, narrow viewport, and reduced motion.
- Browser-test Tasks header action order and overflow on smart/List/saved views,
  hide/restore persistence, direct hidden-view URLs, List reorder request
  payload, Braindump right-click actions, Quick Add long text, 375 px fit, and
  the existing selection/details/filter journeys.
- Run migration-chain checks, architecture and MCP registry checks, format,
  lint, typecheck, unit/integration tests, Storybook tests/build, application
  build, and focused responsive Tasks/Planner Playwright coverage.

## Follow-up: direct capture in task views

Reviewed: 2026-08-16

### User outcome and frequency

A person can capture a task without leaving the smart, saved, List, or label
view that supplies its useful context. The new task inherits every
single-valued, constructive property expressed by that view, so it remains in
the current result set without re-entering the same List, Label, priority, or
exact date. Capture in a working view may be frequent. Success is title ->
Enter, the same two actions as the existing contextual composer, with the
current view and result position preserved.

### Existing journey and regression surface

The production Tasks view supplied on 2026-08-16 exposes the global **New
task** action, which intentionally defaults to Braindump, but no result-local
composer. A person adding a task to the selected **Gredice** List must open
Quick Add, reveal List, choose Gredice, and submit. Planner day, Backlog, List,
and Braindump guidance already establishes a top-mounted `TaskComposer` that
inherits its containing destination, submits with Enter, remains available for
another capture, restores drafts, and keeps optional properties progressive.

After this change, a constructible Tasks view places that same composer first
in the result pane. The List example becomes title -> Enter, reducing the
standard flow from four actions to two. Global Quick Add remains page-neutral
and still defaults to Braindump. The regression surface is smart/List/label and
saved-view navigation; URL filters and Back; empty, loading, error, read-only,
and offline states; draft partitioning; List-scoped Labels; exact task
eligibility after creation; result ordering; task details focus; 375 px layout;
and the existing Planner, Braindump, and global Quick Add composers.

The supplied authenticated desktop app state and the repository code, shared
component stories, and mock Playwright journeys were inspected on 2026-08-16.
The production account was not mutated, and no physical touch device was used;
the 375 px mock journey supplies the reproducible narrow and touch-target
coverage.

### Current pattern evidence

[GitHub Projects filtering](https://docs.github.com/en/issues/planning-and-tracking-with-projects/customizing-views-in-your-project/filtering-projects)
was reviewed on 2026-08-16. GitHub applies filtered metadata to an item added
inside a filtered view, which preserves the local result context. Its same-
field multi-value syntax is explicitly OR, demonstrating why an arbitrary
alternative must not be selected silently.

[Linear project guidance](https://linear.app/docs/projects) was reviewed on
2026-08-16. Creating from a project view carries project context, while
[Linear custom views](https://linear.app/docs/custom-views) remain filtered
projections. Uredan adopts direct contextual capture and visible property
defaults, but rejects a modal issue form and does not guess a value for a
projection that expresses multiple or relative possibilities.

### Options and rejected alternatives

1. Reuse the authenticated header's global Quick Add and infer the page behind
   it. Rejected because ADR 0013 deliberately makes that surface page-neutral
   and Braindump-defaulting.
2. Add a **New task** button that opens a prefilled modal. Rejected because it
   adds interruption and duplicates the existing title-first composer.
3. Render the existing `TaskComposer` above every Tasks result and let
   non-matching creations disappear. Rejected because search, sort, OR filters,
   relative ranges, Overdue, and Completed are not safely writable task
   properties.
4. Render the existing inline composer only when the current view has one
   deterministic, valid task-property assignment. Selected because the common
   List, Label, Important, Today, All, and exact saved-view paths become direct
   without inventing data.

### Recommended integration and before/after steps

- Put one inline `TaskComposer` above the task groups in each constructible
  Tasks result. It is not a header button, modal, new navigation item, or second
  capture component.
- A List view inherits that List. A label view and an all-label criterion
  inherit the applicable Labels. A single priority criterion inherits its
  priority, and Important inherits High. Today inherits a planned date of
  Today unless another exact compatible criterion requires the due-date path.
  An exact planned or due date inherits that date. Explicit Active, No
  priority, No due date, and Unscheduled criteria use the canonical default
  values they already describe.
- A same-field OR with multiple Lists, priorities, or any-of Labels is
  ambiguous. Search and sort are projections, not properties. Backlog without
  a week, relative or ranged dates without another exact satisfying default,
  Upcoming or Overdue without an exact satisfying date, Completed, Trash,
  Files, Archived items, unavailable metadata, and contradictory criteria do
  not render a local composer. Global Quick Add remains available.
- Keep a separate persisted contextual draft for the exact selected view and
  filter identity. Apply inherited defaults when the first title text appears,
  preserving the existing idle one-row composer and progressive property row.
  Successful submission or Escape clears that draft; the next title receives
  the same current-view defaults.
- Insert a created matching task through the existing local-first creation and
  query reconciliation path. Keep surviving task IDs in their current order
  and retain the query-defined insertion behavior.

### State, responsive, accessibility, and data contract

- **Desktop, mobile, pointer, and touch:** the composer uses the existing
  bounded raised surface, wraps without horizontal overflow, and retains 32 px
  compact controls with 44 px effective touch targets. It precedes the first
  result group at 1280 px and 375 px.
- **Keyboard and focus:** the title is the first result focus target. Enter
  creates and restores title focus; Escape clears the local draft. Existing
  property picker focus return and screen-reader names identify the selected
  view as the destination.
- **Loading and error:** the route-shaped loading or contextual retry surface
  remains authoritative; no editable composer appears in place of unresolved
  results or metadata needed by inherited properties.
- **Empty:** a constructible empty view keeps the composer as its immediate
  action and retains the existing plain explanation below it. No illustration
  or second add button is introduced.
- **Disabled and read-only:** the result and inherited context remain visible,
  while the composer uses the existing disabled controls and the task-library
  write-access explanation. Archived Lists and lifecycle-management views do
  not gain creation.
- **Offline and rollback:** the composer uses the existing owner/session-bound
  replica, durable draft, semantic outbox, and field-scoped follow-up behavior.
  Missing metadata disables that contextual path rather than silently dropping
  an inherited List or Label. A failed create restores the complete title and
  inherited property draft.
- **Reduced motion and destructive behavior:** no motion or destructive action
  is added.
- **Authority and parity:** the browser calls the existing owner-scoped task
  creation, List assignment, and Label assignment capabilities. View-to-draft
  derivation is presentation context; it adds no task field, route payload,
  database migration, or MCP-only behavior.

### Verification plan

- Unit-test deterministic defaults for All, Today, Important, List, Label, and
  exact saved filters; reject search, OR alternatives, relative-only dates,
  completion, lifecycle views, contradictions, and unavailable scoped Labels.
- Browser-test direct creation in a List and filtered view, inherited visible
  properties, retained result eligibility and focus, empty results, 375 px
  overflow, and absence from Completed, Trash, Files, and Archived items.
- Re-run global Quick Add, Tasks navigation/filter/history, Braindump capture,
  task details, local-first synchronization, read-only/offline behavior,
  shared `TaskComposer` interaction/accessibility stories, format,
  architecture, MCP, lint, typecheck, focused tests, Storybook, and app build.

## Follow-up: Tasks command failures stay visible

Short-form UX-safe gate for a bug fix (LF-38 follow-up, PR #844). The accepted
briefs already describe a Tasks command failure as an inline error with results
preserved: this document's "Error and rollback" state, and
[labels and saved views](./labels-saved-views-ux.md)
("Preserve attempted names/selections and current results"). The fix delivers
that design; it adds no step, destination, or command.

### The bug

A failed Tasks command (completion, bulk List, label, priority, status or due
changes, inspector edits, List/label/saved-view management) set the page's one
`error` and then requested a refresh. That refresh is a background reload, and
its success path cleared `error` in the same update, so no command failure was
ever shown unless the reload also failed. The same reload also hid the LF-26
notice that a catalog refresh failed and the saved catalog is in use. When the
error did survive, `TaskLibrary` showed it in place of the results, with a
Try again that only reloads, so the user lost sight of their tasks.

### Decision and rejected alternatives

- **Chosen: a non-blocking command error above the preserved results.**
  `TaskLibrary` gains an optional `commandError`, rendered above the results
  with the existing `InlineError` treatment (`role="alert"`), without a reload
  button and without taking focus. It wraps at 375 px.
- **Rejected: error notifications (toasts), as Planner does.** That would move
  Tasks failures away from the inline error the accepted briefs describe and
  make two presentations for one page.
- **Rejected: only stop the background reload from clearing `error`.** The
  error would then replace the results until the user changed view, and Try
  again would reload without clearing it.

### Command errors and load errors

They are separate states. A **load error** means there are no results to show:
the view failed to load, or a label or saved view could not be resolved (its
filters are not broadened). It keeps today's behaviour: it replaces the results,
offers Try again, and any successful load clears it. When both exist, the load
error wins and the command error is not shown.

A **command error** leaves the results valid. It is shown above them until:

- the next command, which clears it on success or replaces it on failure;
- a foreground load, including Load more;
- a change of query: another view, List, label, saved view, filter, sort or
  search. The message belongs to the query where the command failed, so it
  does not follow the user to another view.

A background reload of the same query, which every command requests, never
clears it. That holds when the reload brings a List catalog that differs from
this device's copy, for example a List renamed elsewhere, or the server's order
restored after a List edit here. A catalog change is not a change of query.

A failed **catalog refresh** (Lists, List labels, or labels and saved views)
follows the LF-26 notice rules. With a catalog saved on this device it is a
command-style notice above the results. With none saved, it is a load error in
Archived, which lists that catalog and would otherwise show a misleading
"No archived items"; in other views the tasks are still valid, so it shows
above them.

### States

- **Loading:** a foreground load shows the existing skeleton and clears the
  command error; a background reload keeps both the results and the message.
  A reload that shows the skeleton, such as Archived's catalog refresh, keeps
  the message mounted above it, so it is not announced again.
- **Repeated failure:** each failure is a new alert, so the same text failing
  again is announced again instead of appearing unchanged.
- **Empty:** the command error shows above the existing empty state.
- **Read-only and offline:** unchanged; commands that are refused before they
  run report as they do today.
- **Keyboard and focus:** the message is announced and does not move focus; the
  control the user acted on keeps focus.
- **Reduced motion:** no motion is added.

### Regression plan

- Storybook: `TaskLibrary` with a command error over results, over empty
  results, together with a load error (the load error wins), at 375 px, across
  a reload (the same alert stays mounted), and repeated (a new alert). An
  interaction test asserts the results stay visible and the message is
  announced, with the accessibility checks.
- Characterization: the Tasks completion failure and the bulk List and bulk
  label failures, with the fetch still answering, show their message above the
  tasks after the background reload; the next successful command, a view
  change and a search clear it. It survives a reload that brings a List renamed
  elsewhere, and one after a List is renamed here. A repeated failure is a new
  alert. Archived with no saved catalog shows Try again, not "No archived
  items".
- Re-run the Tasks command characterization suites, the Tasks e2e specs for
  properties, completion and selection, format, lint, typecheck, Storybook build
  and tests, and the app build.

### Selection completion reports once

A short-form addition to the same gate. Completing or reopening a selection
(the context menu or `E` with more than one task selected) ran each task's
completion with its own inline failure. After the change above, which announces
each failure as a new alert, a full device storage announced the same message
once per task. Separately, and older than that change, a later task's success
cleared an earlier task's failure, so a partly failed selection could end with
no message.

- **Chosen:** the selection collects its failures, conflicts included, and
  shows one command error after the last task: "N of M tasks could not be
  marked complete" (or "incomplete"), followed by each distinct reason. A
  selection with one task that changes keeps that task's own message. Tasks
  that saved stay saved, and the selection clears as before.
- **Rejected: keep the first failure only.** It hides how much of the selection
  did not change.
- **Rejected: a notification per failed task.** It repeats the announcement this
  fixes and moves Tasks failures away from the inline error.
- **Unchanged:** a task whose change is blocked, for example while it is still
  saving, keeps its existing information notification and is not counted as a
  failure. Single-task completion, its message and its sound are unchanged.
- **Regression:** characterization selects two tasks and presses `E`. With
  every write failing, one alert is announced and nothing completes. With the
  first write failing, the failure stays after the second task saves, and one
  task completes.
