# Task library UX impact

Status: implementation gate

Reviewed: 2026-07-29

Decision: [ADR 0013](../adr/0013-personal-task-system-and-navigation.md)

Extended by:
[labels and saved views](./labels-saved-views-ux.md) and
[task import](./task-import-ux.md) under
[ADR 0014](../adr/0014-advanced-personal-task-workflows.md), and
[Tasks view action and List identity](./tasks-view-action-polish-ux.md) under
[ADR 0028](../adr/0028-task-library-action-and-list-identity-refinements.md)

## User outcome and frequency

The user can find, organize, review, and recover tasks without turning the
weekly planner into an administration screen. Opening Today or a List is a
frequent daily action. Creating and maintaining Lists, searching old notes,
reviewing Completed, and restoring Trash are less frequent but must remain
predictable.

Entry is one **Tasks** destination in the authenticated shell. Success means
the user can reach a useful smart view in one navigation action, understand
why each task is present, change organization without changing execution
placement, and return to the exact prior view with browser Back.

## Existing journey and regression surface

The implemented product opens in `/planner`. Desktop shows the weekly Backlog
and Monday–Sunday columns with a pinned Braindump rail; task details replace
that rail. Mobile shows one selected planner column and bottom navigation for
Planner, Braindump, and Account. Inline composers, task rows, the non-modal
inspector, direct completion, drag or keyboard ordering, a date picker, Undo,
and read-only entitlement behavior already carry routine work.

There is no task-library route, List model, cross-task search, smart-view
navigation, cursor pagination, soft-delete Trash, or batch assignment.
Completed tasks remain inline and ordinary deletion currently opens a named
confirmation before permanently removing the task.

The current standard journeys are:

- Inline capture: focus the visible composer → enter a title. Two actions.
- Move execution placement: open the calendar action → choose a destination.
  Two actions.
- Complete a visible task: activate completion. One action.
- Open details: activate the row body. One action.
- Delete: open task actions → choose Delete → confirm. Three actions.

The library must not add a step to those planner journeys. Adjacent regression
surfaces are the authenticated header and mobile bottom navigation, selected
week/day, Braindump capture, inspector focus, task ordering, optimistic
rollback, completed-minute totals, entitlement read-only state, browser
history, 375 px layout, and duplicate visible projections.

The existing experience was inspected in planner code, shared task
components, Storybook stories, end-to-end journeys, accessibility coverage,
and desktop and 375 px visual baselines. No live authenticated account or
physical touch device was available; mock planner behavior and repository
tests supplied the current Uredan baseline.

## Current pattern evidence

### Things

[Things' official default-list guide](https://culturedcode.com/things/support/articles/4001304/)
was reviewed on 2026-07-29. It distinguishes capture, schedule-oriented
views, the complete task collection, and Logbook without making every view a
top-level product mode. Its
[Quick Find guide](https://culturedcode.com/things/support/articles/2803584/)
shows that search can switch directly to matching lists and items while
preserving a compact navigation hierarchy. Uredan should borrow the separation
of capture, execution, organization, and historical review, not Things'
platform-specific sidebar density or native-only commands.

### Todoist

[Todoist's official project guide](https://www.todoist.com/help/articles/introduction-to-projects-TLTjNftLM)
and
[task guide](https://www.todoist.com/help/articles/introduction-to-tasks-080OAXric)
were reviewed on 2026-07-29. They provide one task record that can carry
project organization, dates, priority, and completion, while projects can be
reordered or archived separately. This supports independent task properties
and reversible List lifecycle. Uredan uses one-level Lists and a quieter,
day-first hierarchy instead of projects, sections, labels, or nested
taxonomies.

### Recoverable deletion

[Notion's official delete and restore guide](https://www.notion.com/help/duplicate-delete-and-restore-content)
and
[ClickUp's official Trash guide](https://help.clickup.com/hc/en-us/articles/6311742742423-Restore-items-from-the-Trash)
were reviewed on 2026-07-29. Both separate ordinary removal from later restore
or permanent deletion. Their retention periods and workspace administration
do not transfer to a single-user planner, but the recoverable boundary does:
routine deletion should not require an interruptive confirmation, while
permanent deletion should.

The research used current official help material rather than live paid
accounts. It establishes the interaction hierarchy, not visual styling or an
entitlement claim.

## Options and rejected alternatives

1. **Add Lists and filters to the planner's pinned rail.** Rejected because
   task organization would displace Braindump or the inspector, compete with
   horizontal planning space, and make the frequent planner path denser.
2. **Create a primary destination for every smart view, List, search, and
   Trash.** Rejected because permanent navigation would grow with user data,
   add mobile overflow, and make secondary lifecycle tools look as important
   as planning.
3. **Rename Braindump to Inbox and make it the entire library.** Rejected
   because capture, organization, execution placement, search, and historical
   recovery are different jobs. It would also erase established Uredan language.
4. **Add one Tasks destination with local navigation.** Selected. It is the
   smallest explicit product expansion that keeps task administration out of
   Planner while making smart views, Lists, search, Completed, and Trash
   discoverable together.

## Recommended integration and before/after steps

Desktop adds one **Tasks** link to the authenticated header. `/tasks/today`
opens a two-region library: a quiet local sidebar for smart views and Lists,
and one result pane. Mobile adds **Tasks** to bottom navigation and replaces
the local sidebar with a labelled view selector above the result list. The
last valid task-library view may be restored when returning to Tasks; a first
visit uses Today.

The smart-view order is Today, Upcoming, All, Important, Overdue, and
Completed. Active Lists follow under a Lists heading. Archived Lists and Trash
are secondary actions at the end of local navigation. Search is one field in
the Tasks header; filters and sort appear as compact chips or an anchored
menu. Query, filters, sort, and the selected view are reflected in the URL.
Pagination appends with an explicit **Load more** action and preserves scroll
and focus; infinite scrolling is not used.

ADR 0014 later places owner-created Saved views between smart views and Lists.
Label management and Import remain secondary Tasks actions beside Archived
items and Trash. They do not change the app-level destination or the
smart-view order.

Today de-duplicates tasks in the order Overdue, Due today, Planned today.
Upcoming uses the next future due or planned date. All, Important, and
Overdue show active tasks only. Completed is a dedicated recent-first history.
The reason a task appears is visible as restrained metadata; a task qualifying
for two rules is still one row in that smart view.

List management follows existing interaction escalation:

- Add and rename inline; Enter commits, Escape restores the prior name.
- Reorder using the same pointer, touch-hold, keyboard, and announcement
  contract as task ordering.
- Archive from an anchored actions menu and offer Undo.
- Open an Archived List read-only when its retained membership needs review,
  or restore it directly from Archived items. Archived-List tasks remain
  eligible for date- and priority-derived smart views, but the List is removed
  from active navigation and assignment choices.
- Remove an empty List directly with Undo. Removing a non-empty List requires
  one named confirmation and returns its tasks to Braindump.
- Assign one task through its actions menu or inspector. Use an explicit
  selection mode for batch assignment; persistent row checkboxes do not
  compete with completion controls.

Planner completed work moves behind a per-column **Completed, _n_** disclosure.
Today, future days, and weekly Backlog default collapsed so remaining work
stays in front; previous days default expanded so completed work is visible on
review. Opening a collapsed group and reopening a task takes two actions, a
deliberate `+1` for lower-priority historical work on current and future days.
The count remains visible and completed duration never contributes to
remaining-minute totals.

Ordinary task deletion becomes **Move to Trash**:

- Before: actions → Delete → confirm. Three actions.
- After: actions → Move to Trash. Two actions, `-1`, followed by Undo.
- Permanent delete: Trash row actions → Delete permanently → named
  confirmation. Three actions on an intentionally rare path.

Other step deltas:

| Journey                                      | Before | After | Delta |
| -------------------------------------------- | -----: | ----: | ----: |
| Inline planner capture                       |      2 |     2 |     0 |
| Move among day, Backlog, and no placement    |      2 |     2 |     0 |
| Complete a visible active task               |      1 |     1 |     0 |
| Open default Tasks smart view from Planner   |    N/A |     1 |   new |
| Open another smart view or List from Planner |    N/A |     2 |   new |
| Assign one task to a List from its row       |    N/A |     2 |   new |
| Create a List                                |    N/A |     2 |   new |

Assigning a List does not move the task out of a day or weekly Backlog.
Planning an unlisted task does not remove it from Braindump. Those are
simultaneous view projections of one task, not duplicate records.

## State, responsive, accessibility, and data contract

| Concern                | Required behavior                                                                                                                                        |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading                | Preserve the shell and local navigation. Use stable row skeletons only for the result region; appending a page does not blank existing results.          |
| Empty                  | Explain the selected scope in one sentence and offer one contextual action. Search empty state keeps the query and offers Clear filters.                 |
| Error                  | Keep the selected URL and prior results where safe. Show an inline retry; a failed appended page leaves already loaded rows intact.                      |
| Disabled and read-only | Keep navigation, search, filters, details, and exports readable. Disable every mutation with one adjacent entitlement explanation.                       |
| Optimistic rollback    | Roll back only the failed create, assignment, reorder, completion, archive, Trash, or restore layer. A late result cannot replace a newer change.        |
| Archived List          | Tasks stay assigned and smart-view eligible. Archive removes the List from active pickers; Open retains read-only review and Restore returns its order.  |
| Trash                  | Trashed tasks are excluded from Planner, Braindump, Lists, search, and smart views. Trash shows restore and permanent-delete actions only.               |
| Destructive            | Only non-empty List removal and permanent task deletion use a named confirmation. Ordinary Trash, restore, archive, and assignment remain direct.        |
| Desktop                | Local sidebar and result pane fit without changing planner columns or the pinned planner rail.                                                           |
| Mobile and touch       | Use one visible result list, a labelled selector, 44 px targets, safe-area spacing, explicit Load more, and existing touch-hold reorder.                 |
| Keyboard               | Local navigation precedes results in DOM order. The labelled search control is reachable directly; Escape clears its query, then leaves it.              |
| Reduced motion         | Result, disclosure, and navigation state changes are immediate; no list reflow animation is required.                                                    |
| Offline                | Preserve cached readable content if available and keep task-library mutations read-only. Only the separately labelled Quick Add queue may write locally. |

Every task row instance uses a composite view identity: canonical task ID plus
projection and group. Mutating one instance updates all visible projections,
but focus stays in the initiating projection. If that instance disappears,
focus moves to its next row, previous row, or local add control. It never
jumps to the same task in another group, List, Braindump, or planner column.
Undo recreates the source instance and exact order where the source supports
manual ordering.

The server derives the owner from the authenticated session. List, smart-view,
search, count, and pagination queries include explicit owner predicates and
stable cursor tie-breakers. Search input, filters, sort keys, List IDs, batch
IDs, and lifecycle transitions are boundary-validated. Client-supplied owner
IDs and arbitrary sort fields are rejected.

List membership is nullable and independent of placement. Removing a List
transactionally nulls the matching owner-scoped `list_id`; it does not rewrite
planned date, Backlog week, due fields, completion, or task order in unrelated
projections. Trash stores enough server-owned state to restore the same
organization and execution placement. The initial policy has no timed purge:
tasks remain until explicit permanent deletion or owner-account deletion. Any
later automatic retention window requires a superseding recovery decision.

Immediate Undo for an empty List recreates the List through the canonical
`lists.create` capability with its prior server-issued ID and sort key. The
owner remains session-derived, and explicit-ID creation requires the original
owner-scoped `lists.remove` mutation receipt for that exact List ID. This keeps
another account from occupying a known deleted ID while preserving idempotent
retries and saved-view references. Client-selected IDs and sort keys are
rejected on ordinary List creation. This restore path does not change Archived
Lists or make non-empty removal confirmation optional.

Task-library filtering, counting, and page slicing run in the owner-scoped
database query. Its opaque cursor records the preceding row's ID, version, and
offset; loading the next page rejects a changed checkpoint rather than
silently skipping or duplicating rows. This is a bounded response and stable
checkpoint contract, not keyset pagination: PostgreSQL still advances through
deep offsets. The disposable-database suite covers a 20,000-row mixed search
and filter fixture with a conservative first-page regression ceiling. The
2026-08-27 rollout audit below records larger `EXPLAIN (ANALYZE, BUFFERS)`
evidence; neither result changes the contract into keyset pagination.

Provider-neutral application operations must cover listing and managing Lists,
querying the same smart views and search filters, assigning tasks, completing
and reopening, moving to and restoring from Trash, and permanent deletion with
the same validation and ownership rules.

## Verification plan

- Unit-test smart-view membership and de-duplication, projection identities,
  stable sort and cursors, URL parsing, search matching, List lifecycle,
  completed totals, Trash restore, and optimistic-layer rollback.
- Integration-test owner isolation for every List, smart-view, search, batch,
  archive, Trash, restore, and permanent-delete query or mutation.
- Add Storybook interaction and accessibility coverage for task navigation,
  result lists, filters, selection mode, completed disclosure, loading, empty,
  error, archived, Trash, read-only, narrow viewport, and reduced motion.
- End-to-end test desktop and 375 px Tasks navigation, browser Back, URL
  restoration, smart-view de-duplication, search and filters, cursor loading,
  single and batch assignment, List archive/restore/remove, completed
  collapse/reopen, Trash/Undo/restore/permanent delete, and exact focus
  fallback.
- Re-run existing planner capture, moves among day, Backlog, and no execution
  placement, inspector, completion, drag and keyboard ordering, week
  navigation, entitlement, accessibility, layout, reduced-motion, offline,
  and failure-rollback journeys with no added standard-flow step.

## Narrow extension: search and filter disclosure

### User outcome and frequency

The user can scan a Tasks view without a permanent row of secondary controls,
then reveal clearly named search, filter, and sort controls when needed.
Opening a smart view or List is frequent; searching and refining that view is
occasional. Success means the default result header is quiet, the disclosure
is adjacent to the local Tasks actions, and every visible select explains both
the criterion and its current value before it is opened.

### Existing journey and regression surface

The implemented task library always renders search followed by five compact
selects and a **More filters** disclosure. Empty values appear as lowercase raw
tokens such as `any` and `default`, so adjacent triggers are indistinguishable
until opened. Search currently takes focus and Enter in one interaction; a
common filter takes one trigger and one option after the control is found.

The requested default disclosure adds one explicit opening action to the
occasional search or filter path, while view navigation, task capture, task
completion, details, and result review remain unchanged. An already active URL
must not pay that step or conceal its state. The adjacent regression surface is
Tasks header wrapping, the 375 px view selector, sticky-header height, URL and
saved-view restoration, Clear, advanced criteria, keyboard focus, loading and
empty results, read-only filtering, and Quick Add. The current desktop product
was inspected from the supplied authenticated screenshot on 2026-07-31;
repository code, shared stories, and the desktop/mobile end-to-end matrix
supplied the remaining baseline. A physical touch device was not available.

### Current pattern evidence

The accepted task-library decision already classifies search and filters as
secondary Tasks chrome and permits compact controls or progressive disclosure.
The accepted labels/saved-views research requires every restored criterion to
project back into editable controls. This is the exact existing interaction,
so new competitor research would not change the information hierarchy; the
extension only reduces its default prominence and repairs ambiguous labels.

### Options and rejected alternatives

1. **Keep every control permanently visible and capitalize raw values.**
   Rejected because criterion names would remain absent and the default Tasks
   header would still devote most of its width to occasional refinement.
2. **Move filtering into a modal or separate route.** Rejected because it would
   interrupt result review, add dismissal and restoration work, and separate
   editable controls from their results.
3. **Use one inline disclosure beside the existing Tasks actions.** Selected.
   It keeps context and URL authority intact, reduces default density, and
   makes the full surface reversible in place.

### Recommended integration and before/after steps

One **Filters** button with a filter icon sits in the local Tasks action cluster.
It controls the search, common filters, sort, Clear, result summary, and the
existing advanced criteria region. The surface defaults closed only when the
URL has no search, filters, or non-default sort. Any active criterion opens it
automatically, including saved-view and browser-history restoration.

Common select triggers use contextual sentence-case values: **Priority: Any**,
**Placement: Any**, **Due: Any**, **Label: Any**, and **Sort: Default**. Selected
values retain that prefix, and multiple criteria use their named counts. Clear
removes URL criteria without forcing the intentionally opened surface closed.

Step-count delta:

| Journey                                 | Before | After | Delta |
| --------------------------------------- | -----: | ----: | ----: |
| Open or review an unfiltered Tasks view |      1 |     1 |     0 |
| Search from a default Tasks view        |      2 |     3 |    +1 |
| Apply one filter from a default view    |      2 |     3 |    +1 |
| Edit a restored active search or filter |      1 |     1 |     0 |
| Clear active search and filters         |      1 |     1 |     0 |

### State, responsive, accessibility, and data contract

- Desktop and mobile use the same labelled disclosure. Controls wrap in place;
  the mobile Task view selector remains always visible and 44 px touch targets
  remain unchanged.
- The button exposes `aria-expanded` and `aria-controls`. Closing while focus
  is inside the surface returns focus to the button; opening leaves focus on
  the button so keyboard order remains predictable.
- Search submission, select menus, advanced criteria, and Clear retain their
  current keyboard behavior. There is no animation, modal focus trap, or
  reduced-motion variant.
- Active URL or saved-view criteria force the surface visible. Empty, loading,
  error, read-only, unavailable-label/List, and invalid saved-view states keep
  their existing semantics; filtering remains readable when mutations are
  disabled.
- Disclosure state is local presentation only. Query parameters, browser
  history, saved definitions, server ownership, authoritative results, error
  recovery, rollback, and destructive behavior do not change.

### Verification plan

- Add shared Storybook interaction coverage for the collapsed default,
  disclosure state, contextual control names, and focus return on close.
- End-to-end test desktop and 375 px default collapse, toggle behavior,
  contextual select values, search/filter URL updates, active-state restoration,
  Clear, browser history, and keyboard focus.
- Re-run existing task-library navigation, saved views, advanced filters,
  read-only, loading, empty/error, accessibility, Quick Add, and Tasks layout
  coverage plus the repository design and capability gates.

## Narrow correction: Any completion in label and List views

### User outcome and frequency

The single Uredan owner can review all tasks that share a label or List,
including completed history, whenever **Completion: Any** is selected. Opening
a label or List may be a daily review action. Success means `Any` truthfully
includes active and completed tasks, while **Active** and **Completed** still
narrow the same result in one existing filter action.

### Existing journey and regression surface

The current journey remains Tasks -> label or List -> optionally Filters ->
Completion. The standard-flow step delta is zero. The supplied authenticated
Edge view was inspected on 2026-08-12: a selected label rendered
**Completion: Active** and an empty result. Repository code shows that a label
view is the `All` query plus one label criterion. When the completion control
is changed to `Any`, the browser removes the completion criterion, but the
canonical `All` query then applies its active-only default before the label
criterion. The List query already owns active and completed sections, so the
two metadata views disagree.

The regression surface is label navigation, List navigation, direct label and
List filters, saved-view restoration, result counts, pagination, active and
completed grouping, explicit lifecycle filters, empty results, URL history,
and browser/MCP query parity. Search, capture, completion/reopening, focus,
layout, mobile navigation, read-only access, and task mutation rollback must
remain unchanged. The supplied live evidence covers desktop; repository
desktop and 375 px end-to-end fixtures cover the responsive interaction because
no authenticated narrow live session or physical touch device was available.

### Current pattern evidence

The accepted task-library research defines Lists as active and completed
sections and the labels/saved-views research defines labels as metadata that
does not change task completion. It also requires every structured criterion
to execute through the same owner-scoped query capability. This is the exact
accepted interaction and data model, so another competitor review would not
change the correction: `Any` must add no lifecycle restriction to a metadata
view, and no client-only merge may broaden paginated server results.

### Options and rejected alternatives

1. Rename `Any` to `Active`. Rejected because an explicit **Active** option
   already exists and completed label/List history would remain unreachable
   through the intended control.
2. Fetch completed tasks separately and merge them in the browser. Rejected
   because counts, cursor pagination, ownership, saved views, and MCP results
   would disagree with the visible browser result.
3. Treat a label-scoped `All` query and a List query with no completion
   criterion as inclusive of both lifecycle states. Selected because it makes
   the existing control truthful at the canonical query boundary without a
   new route, control, schema, or capability version.

### Recommended integration and before/after steps

Keep the existing URL, filter control, and navigation. A label view continues
to use `All` plus its stable label ID, and a List continues to use its List
view. With no completion criterion, both return active and completed tasks;
an explicit `active` or `completed` criterion narrows them. The unfiltered
`All`, Today, Upcoming, Important, and Overdue smart views retain their accepted
active-task defaults, and the dedicated Completed view remains recent-first.

Before and after, opening a label or List takes one navigation action and
changing completion takes one filter selection. No focus transition, recurring
step, modal, destination, or visible control changes.

### State, responsive, accessibility, and data contract

- Desktop, 375 px, keyboard, touch, focus, and reduced-motion behavior are
  unchanged because the existing select and result stack are reused.
- Loading and error states retain the current result surface and retry path.
  Empty state and result counts are calculated from the corrected canonical
  result rather than an active-only subset.
- Disabled and read-only views remain filterable. There is no mutation,
  optimistic rollback, destructive action, or new permission state.
- The server still derives the owner, validates stable label/List IDs, and
  applies the same owner predicate, ordering, and cursor rules. Browser and MCP
  adapters call the same query capability; no schema or capability ID changes.

### Verification plan

- Unit-test the fallback/application query with active and completed tasks
  sharing a label, including explicit Active and Completed narrowing.
- Integration-test the PostgreSQL repository with the same owner-scoped label
  fixture and assert deterministic inclusive results when completion is Any.
- End-to-end test label and List navigation at desktop and 375 px: complete a
  matching task, select **Completion: Any**, and verify the Reopen task remains
  visible; then verify Active and Completed still narrow correctly.
- Re-run focused Tasks filters/navigation plus format, architecture, MCP,
  lint, typecheck, database, and app build gates.

## Narrow extension: active-page revalidation

### User outcome and frequency

Planner and Tasks should notice authoritative changes made in another tab or
transport while the user leaves either page open. Revalidation is passive and
low-frequency: it adds no control or standard-flow step, and success means
current data becomes visible without interrupting the field, task row, picker,
or inspector the user is working in.

### Existing journey and regression surface

Both live surfaces already refresh on window focus, restored visibility,
reconnect, and the local `uredan:task-system-changed` event. Planner defers those
refreshes while an optimistic mutation or placement command is unsettled.
Tasks currently reloads its result region for each event. The extension adds a
bounded active-page timer to that accepted recovery pattern; it does not add a
new destination, command, modal, focus transition, or server capability.

The regression surface is the existing focus/visibility/reconnect behavior,
Planner optimistic state, Tasks pagination and filters, Quick Add and inspector
drafts, keyboard focus, hidden tabs, offline mode, initial loading, and failed
background requests. The implementation baseline was inspected in both client
components and their existing unit and end-to-end coverage. No physical
multi-tab mobile session was available.

### Current pattern evidence

The accepted Uredan task-library and offline-recovery research already requires
stable rows, preserved prior results, explicit reconnect recovery, and
focus-safe updates. Additional competitor research would not change this
narrow transport behavior because it introduces no visible workflow or
information hierarchy.

### Options and rejected alternatives

1. **Reload the route on a fixed interval.** Rejected because it can remount
   client state, reset drafts, move focus, and repeat server rendering.
2. **Poll continuously while hidden or offline.** Rejected because it wastes
   work and cannot return fresher data.
3. **Use one shared active-page policy with background data refresh.** Chosen.
   It preserves the established event paths and adds one low-frequency
   authoritative refresh while the page is visible and online.

### Recommended integration and before/after steps

The shared policy attempts revalidation at most once per 60-second active
interval. Focus, restored visibility, reconnect, and the existing local change
event may request an immediate refresh and restart that interval. Only one
refresh runs at a time; requests arriving while one is in flight collapse into
at most one deferred follow-up. Hidden, offline, or locally mutating pages
defer work and resume once the relevant state settles.

Background refresh keeps current Planner columns, Tasks rows, pagination,
focus, and inspector or Quick Add drafts mounted. It does not show an initial
loading skeleton, close an inspector, submit an edit, announce routine polling,
or replace a newer optimistic change. Initial loads, explicit retry, and
foreground navigation retain their existing loading and error treatment.
Tasks revalidates the complete cursor-page window the user has already loaded
and does not silently collapse the result back to its first page. Stable keyed
rows retain their DOM and focus. If the authoritative refresh removes the
focused projection, focus moves to its next surviving row, then its previous
row, then the local add control; it must not fall through to the document body.

### State, responsive, accessibility, and data contract

- Desktop, mobile, keyboard, touch, and reduced-motion paths gain no new
  control or animation.
- Hidden or offline state has no timer-driven network activity. Reconnect or
  restored visibility requests one refresh.
- An in-flight local mutation defers Planner revalidation; authoritative merge
  remains version-aware and keeps optimistic layers intact.
- A failed background request preserves currently rendered data and focus.
  Explicit foreground retry remains available for initial-load failures.
- The server remains authoritative and owner-scoped. Polling does not add a
  capability or bypass browser/MCP parity.

### Verification plan

- Unit-test the shared policy's active interval, hidden/offline pause,
  focus/visibility/reconnect requests, in-flight collapse, deferred resume, and
  disposal.
- Verify Planner and Tasks use the same policy and retain the local change
  event.
- Re-run focused client tests, TypeScript, ESLint, formatting, and existing
  Planner/Tasks end-to-end coverage where practical.

## Narrow extension: Tasks history, pagination, and appearance restoration

### User outcome and frequency

Opening task details and loading another result page are frequent, reversible
Tasks actions. Browser or system Back must first restore the immediately prior
Tasks context, and a shared or refreshed paginated URL must restore the same
bounded page window. Tasks must retain the selected light or dark appearance
through both transitions.

### Existing journey and regression surface

The accepted task-detail Back behavior gives Planner one same-document,
query-addressable history entry while its modal inspector is open. Tasks uses
the same inspector and full-screen mobile detail treatment, but previously kept
that state only in React. Tasks also retained a loaded cursor window during
background revalidation but omitted its page count from the URL. These are
narrow restoration defects, not new workflows: the ordinary open, close, and
Load more step counts remain unchanged.

The regression surface is explicit inspector Close/Back, browser Back and
Forward, stale or deleted tasks, focus fallback, filter/view navigation,
saved-view URLs, first load, Load more failure, background revalidation,
read-only state, and desktop/mobile light and dark surfaces.

### Current pattern evidence

The accepted Planner task-detail history contract and this brief's existing
URL-addressable task-library decision exactly govern these corrections.
ADR 0011 already requires semantic light/dark surfaces. Additional competitor
research would not change a same-component parity and token-compliance repair.

### Options and rejected alternatives

1. **Keep inspector and pagination state only in memory.** Rejected because
   browser Back, Forward, refresh, and shared URLs lose visible context.
2. **Add a task-details route or expose opaque database cursors.** Rejected
   because either changes the accepted contextual inspector or leaks an
   unstable checkpoint into durable navigation.
3. **Encode the selected task in the current URL, retain the namespaced history
   marker for local entry ownership, and encode a bounded loaded page count.**
   Chosen. It restores context without a dedicated route, request policy, new
   modal, or task capability.

### Recommended integration and before/after steps

- Opening details adds `task=<id>` to one namespaced same-document history
  entry while preserving the selected view and every active query criterion.
  Explicit Close consumes it; browser Back restores the prior URL and closes
  details; Forward restores a still-available task.
- Focus returns to the exact originating task instance, then its next row,
  previous row, or the Tasks add control.
- Successful Load more appends rows first, then records the loaded page count
  in the URL. Back or Forward reloads that bounded window; a failed request
  does not advance the URL.
- Filter, sort, saved-view, and destination changes start at page one.
- Tasks canvas, navigation, messages, and inspector use the existing semantic
  surface and state tokens in both light and dark appearance.

### State, responsive, accessibility, and data contract

- Desktop, mobile, touch, keyboard, and reduced motion add no control or
  animation. Mobile system Back and the visible Back action share the same
  dismissal result.
- Loading more preserves existing rows. Initial URL restoration may show the
  existing task-library loading state until the bounded page window resolves.
- Empty, error, disabled, read-only, rollback, and destructive behavior is
  unchanged. A stale Forward marker is removed rather than reviving a missing
  task.
- The URL contains only the selected task ID and a bounded page-count query
  value; the history state retains a namespaced local marker. Server-owned
  cursors, task content, ownership, and entitlement authority do not move into
  browser state.

### Verification plan

- Unit-test page-count URL normalization and complete-window restoration.
- End-to-end test Tasks Back/Forward inspector restoration, exact focus return,
  URL preservation, and semantic dark surfaces at narrow and desktop widths.
- Re-run search/filter/saved-view URL history, Load more, background
  revalidation, deletion, read-only, accessibility, and Planner inspector
  history coverage.

## Narrow extension: bounded Planner range loading

### User outcome and regression surface

A large Braindump must not make the Planner server render or a week refresh
load every matching task before returning its first usable page. The ordinary
Planner journey stays unchanged for a bounded result. When more rows exist,
the Braindump rail adds the already accepted explicit **Load more tasks**
pattern; it does not add a destination, modal, automatic scroll request, or
recurring step for smaller planners.

The adjacent surface is initial server rendering, week navigation, scheduled
and weekly-Backlog visibility, Braindump capture and ordering, completed rows,
background revalidation, offline replica bootstrap, MCP pagination, optimistic
mutation rollback, focus, and narrow touch layouts.

### Evidence, options, and decision

The accepted task-library research above already prefers explicit cursor
loading over infinite scroll and requires stable checkpoints, preserved rows,
focus, and failure recovery. That exact interaction is reused here, so a new
competitor workflow does not need to be introduced.

Keeping the full repository read and slicing in application memory was
rejected because SQL, metadata joins, server serialization, and the browser
still handled every Braindump row. Automatically draining every API cursor was
also rejected because it only split the same unbounded foreground work into
more network requests. The chosen path applies the owner-scoped range,
deterministic order, cursor checkpoint, and limit in PostgreSQL; server render
and each browser request consume one page.

### State and verification contract

- The initial and refreshed page replaces its bounded authoritative range;
  explicit later pages append and de-duplicate without removing optimistic
  layers or already visible groups.
- While loading, the action is disabled and labelled **Loading more…**.
  Failure preserves current tasks and the retry action. The final page replaces
  the action with a focusable polite status, **All tasks in this planner range
  are loaded.**
- Keyboard and touch use the same labelled action. Focus stays on the action
  after an appended page and moves to the final status when the action is
  removed. No motion is added, and desktop and narrow Braindump layouts share
  the same footer.
- Moving or reordering a task is disabled while a live Planner range has
  omitted pages, because the atomic placement contract requires the complete
  affected order. Adjacent copy explains that all pages must be loaded first;
  task details repeats the reason beside its disabled planning control.
  Completion, editing, List assignment, due dates, and capture remain
  available. Returning to the server-rendered week refetches its first page
  whenever another range replaced that week's cursor, so **Load more tasks**
  cannot disappear while rows are still omitted.
- If an allowed edit changes the cursor checkpoint, **Load more tasks**
  refreshes page one and asks the user to load more again instead of retrying
  a permanently stale cursor. Moving to an unloaded date drains that
  destination's bounded pages before the exact move, replaces only the
  destination groups, and never truncates the already loaded Braindump.
- Empty, read-only, destructive, and mutation rollback behavior is unchanged;
  reading another page is allowed when entitlement is read-only. The offline
  replica retains its existing bounded change-feed synchronization and hides
  the range cursor after a complete authoritative sync.
- Verify owner isolation and deterministic no-duplicate pagination with a
  dense mixed-completion Braindump fixture, reject a changed checkpoint, test
  cursor scope and legacy decoding, test append semantics with an optimistic
  layer, cover the complete-range placement gate, and cover the shared
  Braindump footer interaction in Storybook.

## Narrow extension: stable mobile primary navigation

Reviewed: 2026-08-02

Amended: 2026-08-07 by the accepted navigation-density follow-up in
[planner-task-library-polish-ux.md](./planner-task-library-polish-ux.md).

### User outcome and frequency

On every mobile visit, the three frequent primary destinations stay in the
same left-to-right order: **Braindump**, **Planner**, **Tasks**. Planner remains
the default `/planner` view even though Braindump is the first compact action.
The active destination is immediately visible, and Account remains available
once in the authenticated header. Navigation takes one action before and after
this change; no recurring step is added.

### Existing journey and regression surface

The live authenticated product was inspected at 375 px. Planner rendered
Planner, Tasks, Braindump, Account, while Tasks rendered Planner, Braindump,
Tasks, Account. Both routes exposed current-page semantics, but the only visual
difference was a subtle foreground color. The duplicated Account destination
was already available in the mobile header.

The adjacent surface is the Planner/Braindump in-page switch, Tasks routing,
top account access, safe-area spacing, Quick Add clearance, touch targets,
keyboard focus, light and dark appearance, and compact-layout accessibility.
Desktop navigation and task behavior remain unchanged.

### Current pattern evidence

The accepted task-library research above already establishes Planner,
Braindump, and Tasks as the mobile primary destinations, while Account owns
occasional preferences. This is the exact existing information architecture,
so additional external product research would not change the correction.
Current Uredan code, E2E coverage, and the live 375 px journey supplied the
route-specific evidence.

### Options and rejected alternatives

1. Keep four items and only reorder Planner. Rejected because Account remains
   duplicated and consumes primary-navigation space.
2. Let each route keep its own order and emphasize only the active item.
   Rejected because spatial movement persists between destinations.
3. Keep the three destinations in one fixed order, place immediate capture
   first, and preserve Planner as the default route state. Selected: Account is
   already present in the header, while a semantic accent surface makes the
   current destination visible without a new color token.

### Recommended integration and before/after steps

Both mobile bars use three equal columns in the order Braindump, Planner,
Tasks. Planner and Braindump remain in-page buttons on the Planner route;
Tasks remains a link. Tasks keeps three route links. The active item uses
`aria-current="page"`, the existing accent surface, and accent foreground.
Account access stays in the existing top control. Standard navigation remains
one action, for a step-count delta of zero.

### State, responsive, accessibility, and data contract

- The change applies below 768 px; desktop is unchanged and the bar retains
  safe-area padding.
- Three equal-width items preserve generous touch targets. Existing focus
  rings remain visible for keyboard use, and hover styling does not replace
  the current-page state.
- No animation beyond the existing color transition is introduced, so reduced
  motion needs no separate behavior.
- Loading, empty, error, disabled, read-only, offline, optimistic rollback,
  destructive, ownership, entitlement, and server-authoritative data behavior
  are unaffected. The navigation remains available in those states exactly as
  before.

### Verification plan

- At 375 px, assert three items in the same DOM order on Planner and Tasks.
- Assert Planner, Braindump, and Tasks each expose current-page semantics and
  the visible accent class when active.
- Assert Account is absent from bottom navigation and the existing top account
  control remains visible.
- Re-run compact Planner/Braindump switching, Tasks navigation, safe-area
  layout, accessibility, type checks, lint, and the app build.

## Narrow extension: nullable List membership and List icons

### User outcome and frequency

The user can leave a task unassigned, recognize an assigned List from its icon
and name, and optionally choose a familiar icon while creating or editing a
List. Reviewing List membership is frequent on task cards and in task details;
changing a List icon is occasional. Success means **No list** is distinct from
Braindump, an assigned List is recognizable wherever it appears, and leaving
the icon unset produces a consistent standard List glyph.

### Existing journey and regression surface

The current database already stores nullable `list_id`, and every task mutation
already accepts `null`. The browser, however, labels that value **Braindump** in
Planner, task details, Quick Add, and batch assignment. That copy conflicts with
ADR 0019: a planned unlisted task is not in Braindump, and removing a List does
not change execution placement. User Lists currently store only a name and show
a generic glyph inconsistently; the anchored create and rename surfaces have no
icon field.

Before, clearing membership is picker -> Braindump. After, it is picker -> No
list: the same two actions and no new standard-flow step. Creating a named List
remains open anchored editor -> enter name -> Create; the optional icon stays at
its default and adds no required action. Editing an icon reuses the existing
anchored List editor and adds no modal or destination.

Adjacent regressions are Planner placement, Braindump projection, List create,
edit, archive, restore, remove/Undo, batch assignment, Quick Add, task details,
task-card metadata, Tasks navigation and filters, imports, archived Lists,
read-only access, optimistic concurrency, mobile wrapping, focus return, and
browser/MCP schema compatibility. The current code, stories, and Playwright
journeys were inspected on 2026-08-06; no authenticated production account or
physical touch device was used.

### Current pattern evidence

[Linear's current project documentation](https://linear.app/docs/project-overview)
was reviewed on 2026-08-06. It keeps icon choice in existing project properties
and limits selection to presets, so recognition metadata does not create a new
management destination. [Notion's current icon guidance](https://www.notion.com/help/guides/page-icons-and-covers)
was also reviewed on 2026-08-06. It makes icons optional and exposes the default
icon at the title rather than requiring icon selection during creation. Uredan
adopts the low-interruption parts: optional preset selection, consistent reuse,
and a fallback. It rejects uploads, arbitrary emoji/color, and decorative icon
prominence because Lists remain quiet single-user organization.

### Options and rejected alternatives

1. Continue labelling null membership Braindump. Rejected because it conflates
   organization with execution placement and describes planned unlisted tasks
   incorrectly.
2. Make Braindump a persisted system List. Rejected because it would duplicate
   placement state, require migration/backfill, and break the accepted exclusive
   Planner model.
3. Add arbitrary emoji, uploads, or a separate List-settings page. Rejected
   because it expands data and moderation requirements and adds a destination
   for an occasional presentation choice.
4. Label null membership **No list**, keep Braindump as the Inbox-icon execution
   destination, and add one optional bounded icon field to the anchored List
   create/edit surface. Selected because it preserves the existing data axes and
   adds no standard-flow step.

### Recommended integration and before/after steps

- Planner, task details, Quick Add, and batch assignment replace the null option
  label **Braindump** with **No list**. Assignment remains one immediate,
  reversible mutation and never changes placement or due fields.
- Braindump retains its existing Inbox icon in the panel, mobile navigation, and
  placement controls. It does not appear as a user List option.
- Assigned Lists show their selected icon and visible name in task metadata,
  navigation, filters, and every picker. A null icon uses the standard List
  glyph. **No list** uses a distinct unassigned glyph in editable controls and
  is omitted from quiet read-only metadata.
- The existing anchored New/Edit List surface includes one optional labelled
  preset selector. Default is **List**; saving a changed name and icon is one
  optimistic-concurrency mutation. Escape or Cancel restores both fields and
  returns focus to the invoking action.
- List removal says tasks will have no List. It preserves each task's current
  Braindump, Backlog, or day placement. Undo restores the removed List with its
  icon.

### State, responsive, accessibility, and data contract

- **Desktop, mobile, keyboard, and touch:** the existing anchored editor and
  selects retain their position, keyboard semantics, 44 px touch targets, and
  focus return. Icon choices always include text; narrow rows truncate the List
  name before hiding or shrinking the glyph.
- **Loading, empty, error, disabled, and read-only:** missing icon data renders
  the default immediately. A failed create/update keeps both draft fields and
  the editor open. Read-only disables icon and name changes while preserving
  icons in navigation and task metadata.
- **Archive, removal, rollback, and destructive behavior:** archive/restore keep
  the icon. Removal retains its existing confirmation boundary and Undo restores
  the icon. Failed optimistic changes restore only the prior List record.
- **Reduced motion:** icon changes are immediate and add no animation.
- **Data and parity:** `task_lists.icon` is nullable and validated against the
  bounded preset at every application and repository write boundary. The
  additive migration performs no backfill; null is the
  standard List fallback. Owner predicates, versions, mutation IDs, and server
  authority remain unchanged. Versioned List list/create/update capabilities
  expose the new field through both browser and MCP adapters while the existing
  strict contracts remain available.

### Verification plan

- Unit-test icon validation, nullable persistence, create/update idempotency,
  owner isolation, optimistic version conflicts, serialization, and v1/v2 MCP
  compatibility.
- Storybook-test default, custom, Braindump, and No-list glyphs with visible
  text, focus, disabled state, narrow width, and accessibility.
- End-to-end test creating a List with a custom icon, seeing it on an assigned
  task, clearing to No list without changing placement, editing/removing/Undoing
  the List, and retaining the existing Braindump Inbox icon on desktop and 375
  px mobile.
- Run migration-chain checks, format, architecture, MCP parity, lint, typecheck,
  unit tests, Storybook interactions/accessibility, production builds, and the
  focused responsive browser journeys.

## Narrow completion: issue 47 query and rollout evidence

Reviewed: 2026-08-27

### Outcome, insertion point, and UX impact

This closes the evidence gap for the accepted task-library journey rather than
adding another control or step. Search, filter disclosure, result counts,
sorting, URL restoration, clear-all, empty/error states, and explicit **Load
more** retain the behavior specified above. The standard-flow step delta is
zero. Brand guidance, the shared task-library primitive, its Storybook states,
and the desktop/375 px Playwright journey were revalidated; no token, copy,
navigation, responsive, focus, touch, loading, empty, error, disabled,
read-only, rollback, destructive, or reduced-motion contract changes.

The review used current code, stories, focused automated browser coverage, and
an isolated PostgreSQL fixture. It did not use production customer data, an
authenticated production account, or a physical touch device. The accepted
Linear, Things, Todoist, and Sunsama evidence above remains the exact pattern,
so no materially new workflow research is needed.

### Database and privacy evidence

The repository derives the owner before constructing the query and repeats the
owner predicate in the base task query and every List, label, checklist, due,
Trash, and cursor relationship. Boundary schemas cap search text, filter count,
cursor size, sort values, and page size. Database integration coverage now
searches List names, label names, and checklist text directly and proves that a
matching task owned by another user is absent.

The application telemetry contract records a stable route template and bounded
machine fields only. It never records the request URL, query string, search
text, task title, notes, List name, label name, or checklist text. The task
route logs unexpected failures by bounded error type only. Shareable URL state
therefore remains available to the browser without copying task content into
Uredan analytics or application logs.

The following existing indexes were reviewed against the generated query
shapes:

| Query shape                         | Supporting index or constraint                                            | Review result                                 |
| ----------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------- |
| Planner date range/manual order     | `tasks_owner_date_order_idx`                                              | Used by the synthetic range plan.             |
| Completed history                   | `tasks_owner_completion_idx`                                              | Used backward with incremental sort.          |
| List membership/manual order        | `task_organization_owner_list_order_idx`                                  | Used for owner/List membership and order.     |
| Due filters and due-first sort      | `task_due_owner_date_idx`                                                 | Matches the owner/date/time/task access path. |
| Label filtering/search relationship | assignment primary key plus `task_label_assignments_owner_label_task_idx` | Covers owner/task and owner/label directions. |
| Checklist search relationship       | `task_checklist_items_owner_task_order_idx`                               | Covers the owner/task correlation.            |

Broad case-insensitive substring search across title, notes, List, label, and
checklist text cannot use those B-tree indexes. A new index is not justified by
the measured result, and adding one would create migration and write costs
without current evidence of user benefit. If production observation exceeds
the budget below, a separate online-index decision should evaluate a bounded
PostgreSQL text-search or trigram strategy.

### Synthetic performance audit

PostgreSQL 17 ran in an isolated local Docker container with warmed buffers.
The fixture contained one owner with 100,000 tasks, 20 Lists, 100 labels,
100,000 label assignments, and 200,000 checklist items. It contained no user
or production data. `EXPLAIN (ANALYZE, BUFFERS, TIMING OFF, SUMMARY ON)`
reported:

| Query                                     | Execution time |
| ----------------------------------------- | -------------: |
| Broad metadata-search count               |     113.269 ms |
| Broad metadata-search first page, 51 rows |      53.455 ms |
| Completed-history first page, 51 rows     |       0.128 ms |
| One 5,000-task List first page, 51 rows   |       8.162 ms |
| Planner-range first page                  |       4.054 ms |

Count and page statements execute concurrently, so their times are not added
to predict repository latency. The automated disposable-database test uses a
20,000-task title/notes fixture, asserts the exact filtered total and stable
second page, and keeps the first page under a deliberately conservative 1.5 s
CI ceiling. The observed 100,000-task audit is comfortably inside that ceiling,
while leaving headroom for shared runners. Deep OFFSET cost remains an explicit
limitation; the checkpoint protects consistency, not constant-time traversal.

### Completion verification

- Keep unit coverage for schema validation, cursor scope/staleness, sort and
  filter semantics, URL parsing, Uredan telemetry redaction, and MCP/browser
  parity.
- Run the disposable PostgreSQL integration test for large paging, metadata
  search, owner isolation, Planner range paging, and changed checkpoints.
- Re-run the responsive task-library Playwright journey and shared Storybook
  interaction/accessibility states for filters, clear-all, counts, empty,
  error, loading, narrow width, keyboard focus, and explicit loading of later
  pages.
- Run format, architecture, environment, MCP, recovery, lint, typecheck,
  database, test, Storybook, build, and focused end-to-end gates before release.

## Narrow correction: removing the selected view from the compact picker

### User outcome and frequency

Removing a List, archiving a List or label, or hiding a smart view is
occasional organization work. Success means the owner lands where the action
says it goes: **All tasks** after a List removal or archive, and the next
visible view after hiding the current smart view. This is the same on a phone
as on a desktop, with no extra Back step.

### Existing journey and regression surface

Below the `md` breakpoint, Tasks shows the views in the **Task view** picker, a
Base UI `Select` in `TaskLibrary`. On 2026-12-21 the full Playwright suite
failed two tests at 375 px in Chromium and WebKit: "uses explicit selection to
assign tasks and safely removes a nonempty List" and "creates a colored label,
assigns it from a task card, and preserves its lifecycle". Desktop passed.

When the owner opened the view from the picker and then removed it, Tasks
pushed `/tasks/all` as intended and then `/tasks/today`. So the owner landed on
Today, with an extra history entry. The cause is in Base UI 1.8:

- Once the picker's items have mounted, which focusing its trigger is enough
  for, `SelectPositioner` resets a Select whose selected item leaves its items
  to the value the Select mounted with.
- It does this in the same commit, before the new `selectedId` reaches the
  store, and reports it through `onValueChange` with reason `"none"`.
- The picker treated that as the owner choosing Today.
- Typing on the closed trigger also reports `"none"`, so the reason alone cannot
  tell the two apart.

The regression surface is every picker choice, by pointer, touch, keyboard,
and typing on the closed trigger. It also covers the List and label lifecycle
actions, hiding a smart view, and Tasks URL history.

### Current pattern evidence

This restores the accepted behavior: desktop navigation and the removal
handlers already move to All tasks or to the hidden view's fallback. No new
pattern is introduced, so no competitor review applies.

### Options and rejected alternatives

1. **Ignore every change with reason `"none"`.** Rejected: typing on the closed
   trigger would stop choosing a view.
2. **Remount the picker whenever its items change.** Rejected: an open picker
   would close and a focused trigger would lose focus when a sync adds a List.
3. **Change the shared `Select`.** Rejected: other consumers may rely on Base
   UI's reset, and the Settings section picker cannot lose its selected item
   within a page.
4. **Ignore a `"none"` change only while the last committed selection has just
   left the items (chosen).** `TaskLibrary` records the selection and its item
   IDs in a layout effect. That effect runs after the picker's own, so during
   the reset it still holds the selection being reset.

### State, responsive, accessibility, and data contract

- The desktop navigation, every picker choice, focus, and touch targets are
  unchanged.
- Choosing a view after a removal still navigates.
- Loading, empty, error, read-only, and offline states are unchanged.
- No data, mutation, rollback, or capability changes.

### Verification plan

- The story `Product/TaskLibrary/Narrow Picker Selection Removed` picks a List
  in the narrow-viewport picker and removes it while Tasks moves to All. It checks that
  no view change is reported and that a later choice still navigates. It fails
  without the fix: the picker shows Today.
- The two Tasks end-to-end tests above pass at 375 px in Chromium and WebKit,
  unchanged.
- Not covered: a selected List that disappears through sync, for example after
  it is deleted on another device. Tasks keeps its `list:` view, so the first
  reset is ignored, but the next change to the picker's items is reported as a
  choice of the view it mounted with. Before this correction that happened at
  once. Tasks reconciling a vanished selected List is a separate change.
