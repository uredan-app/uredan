# Labels and saved views UX impact

Status: implementation gate

Reviewed: 2026-07-29

Decision: [ADR 0014](../adr/0014-advanced-personal-task-workflows.md)

## User outcome and frequency

The user can connect related tasks across Lists and dates, then save a useful
task-library filter without changing where work is organized or planned.
Applying a familiar label or opening a saved view may be daily; managing names
and filter definitions is occasional.

Entry is the existing task inspector, Tasks filter bar, explicit batch
selection, and secondary Tasks local navigation. Success means labels remain
flat and quiet, saved views restore a validated URL-addressable query in one
action, and neither feature adds planner chrome or a top-level destination.

## Existing journey and regression surface

ADR 0013 defines one List or Braindump for organization, independent
day/Backlog placement, smart views, search, filters, sorting, URL state, and
batch List assignment. There is no many-to-many metadata, label lifecycle, or
named saved filter.

The existing planner capture and movement flows must not gain fields or steps.
Adjacent regressions include task-row density, smart-view de-duplication,
search/filter URLs, cursor pagination, archived Lists, completed and Trash
visibility, batch selection, Quick Add, import, duplicate projections,
keyboard navigation, and provider-neutral query validation.

The accepted task-library journey and current filter/search design supplied
the Uredan baseline. The implementation was revalidated on 2026-07-29: saved
definitions already accept search, List, label, placement, due state, absolute
planned/due date ranges, multi-priority, completion, and sort, while the
browser adapter handled only a subset. This narrow completion closes that
adapter gap without adding another destination or changing the accepted
pattern, so the previously reviewed product evidence remains applicable.

## Current pattern evidence

[Todoist's labels guide](https://www.todoist.com/help/articles/introduction-to-labels-dSo2eE)
was reviewed on 2026-07-29. It applies multiple labels across project
boundaries, exposes them in task creation and details, and supports lifecycle
management.
[Todoist's filters guide](https://www.todoist.com/help/articles/introduction-to-filters-V98wIH)
was reviewed on 2026-07-29. It distinguishes built-in views from user-created
filters and saves combined date, project, label, priority, and search criteria.

[Things' tags guide](https://culturedcode.com/things/support/articles/2803581/)
was reviewed on 2026-07-29. It keeps tags independent of date/list context,
supports multi-item assignment, narrows the current list with a filter bar,
and exposes a cross-list tag result through search.

[TickTick's tag-management guide](https://help.ticktick.com/articles/7055782255804809216)
was revalidated on 2026-07-29. It keeps text labels while allowing a tag color
to be changed, and deleting a tag removes it from tasks without deleting those
tasks.
[Asana's tag guide](https://help.asana.com/s/article/tags?language=en_US) and
[tag API](https://developers.asana.com/reference/tags) were revalidated on
2026-07-29. They expose rename and delete as explicit lifecycle actions and
use a bounded color vocabulary while retaining the tag name.

Uredan adopts many-to-many flat metadata, task-library filtering, batch
assignment, named reusable views, and a small optional visual color token. It
rejects user-entered color values, color-only meaning, inherited or nested
tags, custom shortcuts, free-form query syntax, widgets, and additional
primary navigation.

## Options and rejected alternatives

1. **Use more Lists instead of labels.** Rejected because a task can belong to
   only one organization home while contexts can overlap.
2. **Display every label on every planner row.** Rejected because dense columns
   would become a metadata dashboard and long names would compete with titles.
3. **Expose a free-form saved-query language.** Rejected because syntax errors,
   renames, injection boundaries, and inaccessible mobile editing add cost
   without improving the accepted filter controls.
4. **Allow arbitrary colors or color-based task semantics.** Rejected because
   free color values drift across themes and color alone is inaccessible.
5. **Add flat labels, eight curated color tokens, and the existing structured
   task-library filters.** Selected. It reuses validated controls, keeps the
   label name authoritative, and limits color to a quiet recognition aid.

## Recommended integration and before/after steps

Task details add a **Labels** multi-select. Selecting or removing a label saves
immediately; Create label is an inline option after a unique validated name is
entered. An explicit task-library selection mode assigns labels in batch.
Planner rows show no label chips by default. Task-library rows show at most two
Stone text chips plus `+n`; the accessible name exposes the complete set.

Tasks local navigation adds **Saved views** between smart views and Lists.
**Save view** appears only when the current search/filter/sort differs from its
base view. It opens an anchored name field; Enter saves and Escape cancels.
Selecting a saved view restores its stable structured query and URL. Rename,
reorder, archive, and restore follow List patterns. Saved views never appear in
app-level navigation.

The filter bar keeps common filters immediately available and progressively
discloses the remaining structured criteria. Opening a saved view projects
every criterion back into those controls; the browser must never reject an
otherwise valid stored definition. The URL remains an editable representation,
while `tasks.query` resolves the owner-scoped saved-view ID and executes the
stored definition as the authority. A direct structured query and the same
saved-view ID are available to MCP clients through that capability.

Label management is a secondary Tasks action. Create, rename, and choose one
of Stone, blue, teal, green, amber, orange, rose, or violet inline; archive
directly with Undo; restore from Archived labels. Color is never shown without
the label text and never changes query meaning. Archived labels keep task
assignments and saved-view references but leave active pickers.

Permanent deletion is available only for an already archived label and uses a
named destructive confirmation. It removes that label's assignments without
deleting or moving tasks. A saved view that references the deleted label, a
removed List, or an unsupported migrated criterion keeps its definition,
shows a clear invalid filter, and offers Edit rather than silently broadening
results.

Step counts:

| Journey                                    | Before |            After | Delta |
| ------------------------------------------ | -----: | ---------------: | ----: |
| Standard capture                           |      2 |                2 |     0 |
| Move task among planner placements         |      2 |                2 |     0 |
| Apply existing label from open inspector   |    N/A |                2 |   new |
| Create and apply label from open inspector |    N/A |                3 |   new |
| Change a managed label color               |    N/A |                2 |   new |
| Permanently delete an archived label       |    N/A | 2 + confirmation |   new |
| Filter current Tasks view by label         |    N/A |                2 |   new |
| Save configured view                       |    N/A |                2 |   new |
| Open saved view while already in Tasks     |    N/A |                1 |   new |
| Batch-apply label                          |    N/A |    3 + selection |   new |

Batch count is enter selection mode, select tasks, choose Labels, then choose a
label; the variable row selections are not counted as a recurring standard
step. Popovers return focus to their trigger. Archiving a currently selected
label or view focuses the next item, previous item, then section action.

## State, responsive, accessibility, and data contract

| Concern            | Required behavior                                                                                                                                  |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading            | Keep task results and local navigation stable. Load label choices or a saved definition locally without blanking the current view.                 |
| Empty              | No labels offers Create label. No saved views explains `Save the current filters`; an empty result preserves every active criterion.               |
| Error              | Preserve attempted names/selections and current results. Identify invalid criteria or failed assignment with Retry.                                |
| Duplicate/invalid  | Names are case-insensitively unique. Associate validation feedback and never create a visually duplicate label or saved view.                      |
| Disabled/read-only | Labels and saved definitions remain visible and filterable; create, assignment, recolor, edit, reorder, archive, restore, and delete are disabled. |
| Rollback           | Restore only the failed label, assignment, order, or saved-view mutation and retain newer task/filter changes.                                     |
| Destructive        | Archive/restore is direct with Undo. Permanent deletion is a second-step action on an archived label with a named confirmation.                    |
| Desktop            | Use Tasks local sidebar, filter bar, anchored pickers, and inspector; no planner sidebar or extra rail.                                            |
| Mobile/touch       | Saved views join the labelled Tasks selector; pickers use searchable 44 px rows, selected-state text, and safe-area spacing.                       |
| Keyboard/focus     | Multi-select uses checkbox semantics, chips have named remove buttons, reordered views announce position, and popovers return focus.               |
| Reduced motion     | Filter results and chip changes update immediately; reorder uses only the existing direct-manipulation overlay.                                    |
| Offline            | Existing cached labels/views may render read-only. Assignment, management, saving, and query refresh are unavailable offline.                      |

Absolute date criteria use the shared calendar picker. A `between` criterion
adds an inclusive ending date; switching to another operator removes the
ending date. List and priority criteria use checkbox semantics so one or many
values round-trip without loss. A stored view loads without blanking current
results, and a missing or archived definition produces a named error rather
than silently falling back to broader results.

Labels use owner-scoped stable IDs, normalized names, an allowlisted color
token, archived state, and a many-to-many owner-validated task join. Color is
presentational; names remain visible and searchable. Saved views store a
versioned, structured query of allowlisted field IDs, operators, values, and
sort—not executable text. URL serialization uses the same parser as stored
views.

Queries explicitly owner-scope tasks, labels, Lists, and saved views. Label
filters participate in stable cursor ordering and smart-view de-duplication.
Task label assignment never changes List, planned date, weekly Backlog, due,
completion, recurrence, or order.

Concurrent rename, recolor, archive, restore, and permanent deletion use
compare-and-set versions. Archived stable IDs keep saved views valid.
Permanent deletion removes assignments, advances every affected task version
and sync revision, and leaves the stable ID in saved-view definitions as an
explicit invalid criterion. Import matches labels by normalized owner name
only after preview and records whether a batch created or reused each label.

Provider-neutral capabilities manage labels and saved views and extend
`tasks_list` with the same structured filter schema. Browser URLs are an
adapter representation, not a second query language.

## Verification plan

- Unit-test name normalization, bounded color tokens, case collisions,
  assignment, archive/restore/delete, structured-query validation, URL round
  trip, invalid references, smart-view de-duplication, stable cursors, and
  isolated optimistic rollback.
- Integration-test owner isolation for label joins and deletion, batch
  assignment, task survival and revision after label deletion, saved-query
  invalidation, concurrent versions, read-only rejection, and import reuse.
- Add Storybook interaction and accessibility coverage for empty/populated
  pickers, long names, chip overflow, batch selection, saved navigation,
  invalid criteria, loading, error, read-only, narrow viewport, keyboard,
  touch, and reduced motion.
- End-to-end test desktop and 375 px create/apply/remove, recolor,
  archive/restore/permanent-delete confirmation, batch labels, filter/clear,
  save/open/rename/reorder/archive/restore, URL and browser Back, pagination,
  invalid List/label references, import, and exact focus.
- Re-run title-only capture, task placement, List/Braindump organization,
  smart views, search, completed/Trash, inspector, planner density,
  entitlement, offline, and projection-update journeys.

## Follow-up: compact card assignment and selected color cues

Reviewed: 2026-08-03

Decision:
[ADR 0021](../adr/0021-compact-task-label-actions-and-color-cues.md)

### User outcome and frequency

A user can apply or remove a familiar label directly from a task row and can
recognize selected labels and priorities by their existing small color cues.
Card-level assignment may be frequent during planning; creating or recoloring a
label and configuring Tasks filters remain occasional. Success keeps the label
name authoritative, preserves the current task context, and adds no modal,
destination, filter surface, or recurring capture step.

The 2026-08-03 visual follow-up changes the subordinate label-color mark from a
generic circle to the existing tag glyph colored by the same curated token.
This improves object recognition without changing any step, focus transition,
state, responsive behavior, or data contract. Priority keeps its distinct
priority-circle indicator.

### Existing journey and regression surface

The authenticated production Planner capture supplied on 2026-08-03 shows
assigned label names after the due-date action with one neutral tag icon. The
shared `TaskCard`, `TaskLabelPicker`, compact property controls, Planner and
Tasks clients, Storybook stories, and responsive end-to-end tests were
revalidated. Planner already loads the active label catalog for Quick Add and
task rows already carry assigned label IDs and names, but task-card assignment
still requires opening task details. Tasks label and priority filter triggers
and options are text-only. Label creation selects a named color value to the
right of the name field even though dropdown options already pair swatches and
names. The shipped follow-up initially used generic circular swatches for label
colors; the product decision is to reuse the existing label tag shape so the
cue reads as label metadata rather than an unrelated status dot.

The adjacent regression surface is compact action-row width, long and multiple
labels, details clicks, card drag and mobile swipe exclusion, priority/duration/
due actions, duplicate task projections, filter URL state, Quick Add and task-
details assignment, label creation/recoloring, read-only and offline rendering,
focus return, isolated rollback, and task-version conflicts.

### Current pattern evidence

The accepted product comparison above was revalidated against the current
implementation on 2026-08-03. Todoist, Things, TickTick, and Asana already
established flat many-to-many metadata, named labels, bounded optional colors,
and task-context assignment. The accepted compact-task-control research also
establishes icon/value triggers with anchored editors for frequent row-level
properties. This is a narrow composition of those exact reviewed patterns, so
another external-product comparison would not change the integration choice.

### Options and rejected alternatives

1. Keep assignment only in task details. Rejected because the already visible
   card metadata remains non-interactive while adjacent frequent properties are
   directly editable.
2. Turn each visible label into a separate action. Rejected because multiple
   focus stops, overlapping removal semantics, and long names would destabilize
   compact rows.
3. Add a Planner label filter or management panel. Rejected because it changes
   the execution-first journey and duplicates Tasks.
4. Use one compact anchored multi-select and make its assigned values carry
   bounded colored-tag-plus-name cues. Selected because it reuses the canonical
   picker and assignment capability without changing page context.
5. Keep generic circular label swatches. Rejected because the same shape is
   already used for priority and can read as status rather than label identity.

### Recommended integration and before/after steps

- Apply or remove an existing label: open details -> open Labels -> choose ->
  close details becomes Labels action -> choose, reducing the frequent path by
  two steps without changing task placement or navigation.
- Cancel: Escape or outside press closes the anchored picker and returns focus
  to the exact card trigger.
- Label creation: the selected color trigger moves before the name and shows a
  compact colored tag glyph; opening it still exposes the eight visible color
  names with matching tag glyphs.
- Tasks filtering: choosing a label or priority keeps the same two-step Select
  flow and URL contract; selected labels gain the colored tag glyph while
  priority retains its established circle.

### State, responsive, accessibility, and data contract

| Concern            | Required behavior                                                                                                                                                      |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading            | Keep task rows stable; label actions are unavailable until the active catalog resolves, while assigned names remain visible.                                           |
| Empty              | An empty card picker states that no active labels are available; no placeholder assignment is created.                                                                 |
| Error              | Keep the prior server-authoritative selection, attempted picker open, and show an inline retry-oriented error without changing another property.                       |
| Disabled/read-only | Assigned names and colored tag glyphs remain visible; selected, pending, offline, Trash, batch-selection, and read-only rows do not imply an available label mutation. |
| Rollback           | Restore only the failed assignment and retain newer priority, duration, due, placement, completion, and filter changes.                                                |
| Desktop/mobile     | Use the existing compact row region and anchored popover; show at most two names plus a count, retain 44 px touch targets, and do not create page-level overflow.      |
| Keyboard/focus     | One labelled trigger opens checkbox semantics; visible option text remains present, Escape returns focus, and interactive descendants do not initiate card movement.   |
| Touch/swipe        | The label trigger is excluded from card drag and mobile day swipe just like existing property controls.                                                                |
| Reduced motion     | Picker and indicator changes use existing reduced-motion treatment; color changes do not animate.                                                                      |
| Destructive        | Assignment is reversible and introduces no confirmation or deletion path.                                                                                              |

The Planner and Tasks browser adapters call the existing owner-scoped
`labels.assign` capability with expected task version and idempotency key.
The assignment response is authoritative. The already loaded active label
catalog supplies presentational color tokens, so task query schemas, database
shape, capability versions, and MCP tools do not change.

### Verification plan

- Add shared Storybook interaction and static coverage for empty, assigned,
  multiple, long, read-only, pending, error, keyboard, and narrow task-label
  triggers plus compact tag-glyph-only color selection.
- End-to-end test card assignment and removal, selected tag/name rendering,
  exact focus return, label/priority filter trigger and option indicators, URL
  persistence, and creation with a non-default token.
- Re-run task details and Quick Add label assignment, card details, completion,
  priority, duration, due, movement, mobile swipe, dense Planner/Tasks layout,
  read-only/offline behavior, filter clearing, accessibility, and MCP registry
  checks.

## Follow-up: contextual Tasks sidebar management

Reviewed: 2026-08-04

Decision: narrow extension of [ADR 0014](../adr/0014-advanced-personal-task-workflows.md)

### User outcome and frequency

A user can recognize labels by their existing curated color cue and start
creating a saved view, List, or label from the matching Tasks sidebar section.
Creation is occasional, while recognizing and opening these destinations may
be daily. Success keeps the current task results in place, removes layout
shift from management controls, and does not add a destination or recurring
step.

### Existing journey and regression surface

The desktop Tasks sidebar already groups Saved views, Lists, and Labels, but
its section headings have no creation actions and label rows omit the color
cue shown in task cards, filters, and pickers. Creation, rename, and recolor
actions currently insert a form above the entire task library, shifting both
the sticky controls and result pane. Mobile replaces the sidebar with the
accepted labelled view selector, so it still needs a compact equivalent entry.

The 2026-08-04 implementation review covered `TaskLibrary`, the Tasks client,
its Storybook stories, and the responsive Tasks end-to-end suite. The accepted
Todoist, Things, TickTick, and Asana evidence above still applies: this change
only completes the already accepted local-navigation and anchored-editor
pattern, so another external-product comparison would not alter the decision.

Adjacent regressions include navigation selection, saved-filter eligibility,
empty sections, mobile view selection, focus return, sticky control geometry,
read-only/offline state, name validation, label color naming, mutation errors,
Undo, and URL restoration.

### Options and rejected alternatives

1. Keep creation in the result-pane toolbar. Rejected because it is detached
   from the section it changes and leaves empty sidebar sections inert.
2. Add a separate management destination or modal. Rejected because these are
   small reversible edits that should preserve Tasks context.
3. Expand management forms in document flow. Rejected because every open or
   close shifts the task results and sticky controls.
4. Put quiet add actions in the matching section headers and use one
   contextual floating editor. Selected because it makes ownership clear,
   keeps results stable, and reuses the current controls and mutations.

### Recommended integration and before/after steps

- Desktop section headings expose named add actions for Saved views, Lists,
  and Labels. Mobile exposes the same actions beside the compact view selector.
- Saving a view remains available only when the current structured query
  differs from its base view; the unavailable action explains that filters
  must be configured first.
- Label navigation rows show the existing colored tag glyph before the visible
  name. Color remains decorative and never replaces text.
- Create, rename, and recolor open a non-modal contextual editor above the
  unchanged result pane. Escape or Cancel closes it and returns focus to the
  exact trigger. Submitting successfully closes it; a validation or request
  error keeps the draft and editor open.
- Opening one editor closes any other management editor. Destructive List and
  label confirmations retain their existing dedicated confirmation behavior.

| Journey                                       | Before | After | Delta |
| --------------------------------------------- | -----: | ----: | ----: |
| Open a saved view, List, or label             |      1 |     1 |     0 |
| Start creating a List or label from sidebar   |      2 |     1 |    -1 |
| Start saving the configured view from sidebar |      2 |     1 |    -1 |
| Rename or recolor a selected item             |      1 |     1 |     0 |

### State, responsive, accessibility, and data contract

| Concern            | Required behavior                                                                                                                      |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| Loading            | Keep navigation and task results mounted; disable metadata creation until the catalog resolves.                                        |
| Empty              | Keep the named section and add action visible when it has no items.                                                                    |
| Error              | Preserve the draft, selected color, current navigation, and result list; expose the existing request error without closing the editor. |
| Disabled/read-only | Keep names and label cues visible; add and edit actions are disabled with an explanatory accessible name or description.               |
| Rollback           | Existing server-authoritative mutations and isolated rollback remain unchanged.                                                        |
| Desktop            | Use the matching sidebar section action and a floating editor; opening it never changes document height or sticky-control position.    |
| Mobile/touch       | Put equivalent 44 px actions beside the labelled selector; the editor clears bottom navigation and safe areas.                         |
| Keyboard/focus     | Actions have explicit names; Escape and Cancel return focus to the exact trigger; color options retain visible names and tag glyphs.   |
| Reduced motion     | The editor uses the existing short opacity/scale treatment and removes it under reduced motion.                                        |
| Destructive        | No destructive behavior moves into the editor; existing named confirmations and Undo paths remain unchanged.                           |

This changes presentation only. Owner-scoped label, List, saved-view, task,
URL, capability, version, and MCP contracts remain unchanged.

### Verification plan

- Add shared TaskLibrary Storybook coverage for colored navigation items,
  empty-section add actions, mobile actions, keyboard activation, and disabled
  saved-view creation.
- End-to-end test sidebar label color, section creation entry, no result-pane
  layout shift, Escape focus return, successful create/rename/recolor, and the
  compact mobile equivalent.
- Re-run Tasks navigation, filters, saved-view URL/history, List and label
  lifecycle, archived items, task-card label assignment, read-only/offline,
  accessibility, narrow viewport, reduced motion, and MCP registry checks.

## Follow-up: exact label-create anchoring

Reviewed: 2026-08-12

### User outcome and frequency

A user who activates the Labels section's add action sees the New label editor
beside that exact action, so the occasional creation flow keeps its visible
origin and current Tasks context. Success preserves the existing create,
Cancel, and Escape behavior without adding a step or moving task results.

### Existing journey and regression surface

The accepted contextual-sidebar flow is add action -> complete the floating
editor -> create or cancel. The supplied production view showed the editor at
the desktop viewport's top-right instead of beside the Labels action. Code
inspection found that New List already uses the shared anchored popover while
New label still uses the earlier fixed viewport-corner editor class. The
regression surface is desktop and compact section actions, collision-aware
placement, nested color selection, outside dismissal, Escape/Cancel focus
return, validation errors, read-only state, and result-pane geometry. The
standard-flow step delta remains zero.

### Current pattern evidence

The contextual Tasks sidebar brief above already requires a floating editor
owned by the exact section trigger, and the current New List editor revalidates
that behavior in the same component with Base UI positioning, focus return,
outside-press isolation, narrow-width collision handling, and reduced-motion
treatment. This is a correction to that exact accepted Uredan pattern, so new
external-product research would not change the interaction decision.

### Options and rejected alternatives

1. Keep the fixed viewport-corner editor. Rejected because it breaks spatial
   ownership and the accepted contextual-editor contract.
2. Render the form inline below Labels. Rejected because it shifts navigation
   and task results.
3. Reuse the anchored New List popover composition for New label. Selected
   because it restores proximity without changing the form or data behavior.

### Recommended integration and before/after steps

On desktop, prefer opening the editor below and aligned with the visible
Labels add action; the shared positioner may flip it above or shift it only as
needed to avoid a viewport collision. On compact layouts, anchor it to the
visible labelled action and keep the editor within viewport and safe-area
bounds. Create still selects the new label; Cancel and Escape close and return
focus to the exact invoking action. Opening another management editor still
closes the current one.

### State, responsive, accessibility, and data contract

Loading, empty, validation error, saving, read-only, rollback, destructive,
and data behavior do not change. The editor retains its labelled dialog
semantics, autofocus, named color selector, 44 px compact targets, keyboard
operation, outside-press isolation, and reduced-motion behavior. This is a
presentation-only correction with no owner, task, label, URL, application,
browser, MCP, persistence, or entitlement contract change.

### Verification plan

- At 1280 px, assert the label editor remains adjacent to the Labels action,
  matching New List while allowing collision-aware placement above or below.
- At 375 px, assert the editor stays in the viewport, opens from the compact
  Label action, and does not create horizontal overflow or collide with bottom
  navigation.
- Verify Escape and Cancel return focus, outside press does not activate the
  underlying task library, validation errors keep the anchored editor open,
  and successful creation retains the current selection behavior.
- Re-run focused Tasks interaction coverage, format, architecture, MCP, lint,
  type checking, and the relevant app build.

## Rename recovery

### Journey and decision

On 2026-12-22 we rechecked the label and saved view journeys above,
[list labels](./list-scoped-labels-ux.md) and
[task details](./task-details-and-braindump-ux.md) against the Planner
at 1280 and 375 px. People organizing tasks routinely edit names. A failed
write should be rare, but they need to know which draft failed and be able
to retry without retyping it. These established interactions already cover
the entry points and save behavior. Another product comparison would not
change how Uredan should report a failed write within them.

Keep the same four steps for lists, labels, list labels and saved views.
Open the menu, choose the edit action, change the name and save with the
button or Enter. For task titles, open details, edit and press Enter or
leave the field. Both paths add zero steps. A toast could disappear before
someone returns to the field. A second dialog would interrupt keyboard
navigation and cover the draft on mobile. Use the existing inline alert
next to the field and associate it with the input.

### Recovery and verification

Keep the draft on failure. Show which control retries a list label edit
separately from retrying a failed load. Clear the previous failure when
saving again, announce progress and prevent overlapping writes. Keep the
title focusable while saving so moving through other fields still works.
Preserve Escape to discard an unsaved edit and focus return on close.
Keep existing touch targets, wrapping, reduced motion and read-only rules.

Exercise a rejected write, a delayed retry, repeated submission and
successful recovery in the editor tests. Recheck keyboard focus and
navigation, label assignment, archive and restore, and saved view history
on desktop and mobile. Empty names, loading, permissions, destructive
actions and background sync or rollback keep their existing behavior.
This change affects feedback for the immediate write only.
