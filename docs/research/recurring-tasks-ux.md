# Recurring tasks UX impact

Status: implementation gate

Reviewed: 2026-08-21

Decision: [ADR 0014](../adr/0014-advanced-personal-task-workflows.md)

## User outcome and frequency

The user can define a routine once, complete or skip each occurrence without
losing history, and change future behavior without filling the planner with
copies. Creating or editing a schedule is occasional; completing a recurring
occurrence is a frequent one-action task flow.

Recurrence enters through a labelled **Repeat** field in the task inspector or
mobile details view. Success means one active occurrence appears in the same
Planner, Braindump or List, and smart-view projections as a normal task; the
next occurrence is created exactly once when the current one completes or is
skipped.

## Existing journey and regression surface

Uredan currently stores independent List/Braindump organization, day or weekly
Backlog execution placement, due date/time, and completion. Completing a task
is one direct action. Reopening, moving, rollover, Trash, and projection focus
operate on one canonical task.

There is no series, recurrence rule, occurrence identity, skip action, or
current-versus-future edit scope. Simply resetting one completed row would
erase completion history; eagerly creating future rows would inflate Today,
Upcoming, counts, reminders, and pagination.

The standard one-action completion and two-action task capture or placement
flows must not change. Adjacent regressions include rollover, completed
collapse, due/overdue grouping, reminders, checklist reset, labels, List
assignment, Trash, optimistic concurrency, timezone changes, duplicate
projections, import, read-only entitlement, and MCP parity.

The current Uredan baseline was inspected through task, planner, date, inspector,
and completion guidance and tests. There is no implemented recurrence UI to
run; implementation verification therefore requires new stories, deterministic
clock tests, and end-to-end series journeys.

The Undo safety extension revalidates the same one-active-occurrence pattern.
Undoing a skip may discard the untouched occurrence that the server created
only as the skip's reversible counterpart. Once that generated occurrence has
been edited, it is user data: the server must preserve it, leave the series and
previous skipped occurrence unchanged, and return a conflict. This does not add
a standard-flow step or modal. A reminder delivery claim or retry is also an
authoritative change even when it does not bump the reminder version: claimed
time/token, delivery attempts, or a scheduled retry make the generated
occurrence ineligible for deletion.

The Stop reminder extension was revalidated on 2026-07-29 against the accepted
reminder lifecycle. Stop makes the current occurrence standalone and
transactionally cancels its pending reminder. Undo Stop may restore that exact
reminder only when it is still in the future and its latest cancellation reason
is `series_stopped`; delivered reminders, expired reminders, and cancellations
for another user or task lifecycle action remain authoritative. The
reattachment and eligible reminder restoration share one owner transaction.

### Reopen the immediately previous occurrence (2026-08-21)

#### User outcome and frequency

A user can correct an accidental completion after recurrence has already
created the following task. Reopening is occasional, remains the same direct
one-action control, and succeeds when that generated following occurrence is
still current and incomplete. The completed occurrence becomes active again;
the following task leaves active planning but remains recoverable in Trash.

#### Existing journey and regression surface

The supplied authenticated production capture was inspected on 2026-08-21.
The user activates **Reopen**, but the ordinary completion capability rejects
the historical occurrence because the recurrence series has already advanced;
the local-first shell retains the attempt as a sync conflict. Existing code and
tests intentionally lock closed recurrence history and route completion through
the series transition, but expose no inverse completion command after the next
occurrence is materialized.

Before and after, the standard journey is completed task -> **Reopen**, with a
zero-step delta and no added focus transition, modal, destination, or editor.
The adjacent regression surface is the one-active-occurrence invariant,
completed history, generated-task edits, reminders, checklist state, Trash and
Restore, sequence uniqueness, optimistic/local-first reconciliation, Status
transitions, read-only access, concurrent completion, browser/MCP parity, and
focus fallback across Planner and Tasks.

#### Current pattern evidence

The accepted Uredan recurrence evidence already distinguishes an occurrence
from its series template, keeps one canonical current occurrence, preserves
history, and treats Trash as the recoverable task lifecycle. The existing Skip
Undo proof also establishes that inverse transitions must be owner-locked and
atomic. The Todoist, Things, and Microsoft To Do sources reviewed above were
revalidated for this exact insertion point on 2026-08-21; none would justify a
new control or confirmation. The user supplied the product decision that the
incomplete following task may be archived when reopening the previous one.

#### Options and rejected alternatives

1. Keep the conflict and require manual cleanup. Rejected because the direct
   Reopen control claims an inverse transition but cannot correct this common
   recurrence result.
2. Permanently delete only an untouched generated task. Rejected because an
   incomplete following task may contain user edits that should remain
   recoverable.
3. Leave the following task active while reopening the previous one. Rejected
   because it creates two active occurrences and makes later sequence and
   occurrence-count behavior ambiguous.
4. Move the incomplete following task to recoverable Trash, detach it from the
   series, and restore the previous completed occurrence as current in one
   transaction. Selected because it preserves user data, sequence continuity,
   and the existing one-action control.

#### Recommended integration and before/after steps

Route Reopen through the same server-authoritative completion capability used
by browser, offline synchronization, and MCP. Resolve recurrence membership
under the owner lock. When the requested task is the immediately previous
completed occurrence and the generated current task is incomplete, atomically:

1. remove the generated task's occurrence link and move that task to Trash;
2. cancel its pending reminder with the ordinary Trash reason;
3. clear completion on the previous task; and
4. restore that previous occurrence as the series current occurrence.

The generated task's title, notes, checklist state, attachments, and other
edits remain recoverable in Trash. Restoring it later creates a standalone task
rather than a second series current occurrence. If the generated occurrence is
complete, is no longer current, is not the next sequence, or either task or the
series changed concurrently, reject the transition and preserve all state.

#### State, responsive, accessibility, and data contract

- Desktop, 375 px mobile, pointer, touch, keyboard, focus, and reduced-motion
  behavior do not change. The same labelled Reopen control remains the entry
  point and the initiating projection retains the existing fallback.
- Loading and local pending state keep the attempted reopen reviewable until
  server acknowledgement. Success removes the following task from active
  projections through the normal replica deletion record. Failure rolls back
  only the attempted completion field and retains both authoritative tasks.
- Read-only disables Reopen as before. There is no new empty, disabled,
  destructive-confirmation, or permission state. Trash is recoverable and
  permanent deletion remains separately confirmed.
- Ownership, entitlement, expected task version, series version, occurrence
  status and sequence, and following-task completion are verified inside one
  transaction. The task completion browser and MCP adapters share the same
  capability and stable task result; no owner or lifecycle proof comes from
  the client.
- No schema migration or new UI primitive is required. The persistence command
  adds an internal recurrence transition while the registered completion
  capability retains its input and output shape.

#### Verification plan

- Domain-test reopening only the immediately previous completed occurrence,
  preserving paused series state, and rejecting complete, non-current, or
  non-contiguous following occurrences.
- Persistence-test the atomic completed -> active restoration, incomplete
  generated task -> Trash transition, occurrence-link removal, reminder
  cancellation, edited-task preservation, sequence reuse, owner isolation,
  task/series version conflicts, and full rollback on failure.
- Exercise the existing browser route and MCP completion tool with
  `completed: false`; assert the same reopened task and side effects. Cover the
  planner sync retry that previously became **Needs attention**.
- Re-run ordinary non-recurring completion/reopen, active recurrence
  completion, Status completion/reopen, Trash/Restore, recurrence Undo,
  reminders, Planner and Tasks projections, formatting, architecture, MCP,
  lint, typecheck, focused tests, and the relevant build.

### Completion after moving the current occurrence (2026-08-11)

#### User outcome and frequency

A user who forgot to complete a recurring task can move that occurrence to the
day where it belonged and complete it there. The next fixed occurrence then
follows from the completed task's current planned or due anchor. This is an
occasional recovery inside the frequent one-action completion flow. Success for
a daily task moved from today to yesterday is one completed task on yesterday
and one new active task on today.

#### Existing journey and regression surface

The journey remains **Move** -> choose the earlier date -> **Complete**. It adds
no control, prompt, focus transition, destination, or step. Before this
correction, completion always advanced a fixed series strictly past saved local
Today, even when the current task's selected recurrence anchor had been moved.
That skipped today's occurrence and made the move ineffective for recurrence.

The regression surface is unchanged overdue completion, planned- and due-date
anchors, daily/weekly/monthly/yearly rules, after-completion rules, occurrence
limits and end dates, completion rollback, concurrent placement changes,
reminder materialization, future previews, Planner projection focus, and
browser/MCP parity.

#### Current pattern evidence

The accepted Todoist, Things, and Microsoft To Do evidence above already
distinguishes postponing or moving one occurrence from changing its repeating
template, and Uredan already keeps placement, completion history, and the
series template independent. This correction changes only the authoritative
date used while closing a moved occurrence, so new external workflow research
would not change the insertion point or interaction choice.

#### Options and rejected alternatives

1. Keep advancing every fixed occurrence past local Today. Rejected because it
   ignores the user's explicit correction of the current occurrence's date.
2. Re-anchor the stored series whenever any task placement or due-date command
   runs. Rejected because it would change previews and skip/Trash behavior
   before completion and couple every ordinary task mutation to recurrence.
3. Let the browser or MCP caller submit the completion base date. Rejected
   because a stale or untrusted client value must not control recurrence.
4. On completion, have the owner-scoped server resolve whether the canonical
   selected anchor represents an explicit move or post-rollover backdate.
   Calculate the next fixed rule date strictly after that selected anchor;
   otherwise retain overdue catch-up behavior from local Today. Selected
   because it honors the move without treating automatic rollover as a rule
   re-phase.

#### Recommended integration and before/after steps

The standard flow remains two direct actions and completion remains its second,
one-action transition. For a fixed rule, an unchanged occurrence and an
automatically rolled occurrence continue to materialize the first rule date
strictly after the later of the stored anchor and local Today. If the selected
anchor was explicitly moved, or a planned occurrence was backdated after the
day's rollover (including back to its stored anchor), completion instead
materializes the first rule date strictly after the current task anchor. The
rule definition still owns weekday, day-of-month, annual date, interval size,
end date, and count limits; the moved anchor becomes the origin for that
transition.

After-completion rules continue to use the authoritative local completion date.
Skip and Trash keep their accepted overdue behavior. The new occurrence may be
Today when the completed task was moved to yesterday; it is still created only
once and does not move focus away from the initiating completed-task projection.

#### State, responsive, accessibility, and data contract

- Desktop, 375 px mobile, pointer, touch, keyboard, focus return, reduced
  motion, loading, empty, disabled, read-only, and destructive behavior do not
  change because no presentation or control changes.
- The server derives the current anchor from the owner-scoped canonical task;
  the browser and MCP adapters cannot supply it. Concurrent task placement and
  completion are serialized under the owner lock: completion either uses the
  latest committed canonical anchor or the later mutation conflicts, never a
  stale internal date.
- Failed completion keeps the current occurrence active and removes no task.
  Successful completion still cancels the old reminder and materializes at
  most one reset checklist/reminder occurrence in the same transaction.
- Date-only and saved-timezone semantics remain intact. No timestamp conversion,
  schema migration, entitlement change, or new capability shape is introduced.
  Browser and MCP use the same `recurrence.apply` application path.

#### Verification plan

- Add a domain test proving a moved daily occurrence completed today can create
  today's next occurrence while an unchanged overdue occurrence still skips to
  the next future date.
- Add persistence coverage proving the completion base is derived from the
  current owner-scoped planned or due anchor, automatic rollover preserves the
  existing phase, and locked serialization cannot commit a stale transition.
- Retain coverage for weekly/monthly/yearly calculation, after-completion,
  occurrence limits, end dates, reminders, checklist reset, idempotency,
  completion rollback, future previews, and recurrence Undo.
- Run the application and app recurrence suites plus format, architecture, MCP,
  lint, typecheck, and the relevant build gates. No screenshot or Storybook
  change is required because layout, controls, focus, and responsive behavior
  are unchanged.

### Scheduled-time defaults and task-details editing (2026-08-12)

#### User outcome and frequency

A user can inspect, set, change, or clear a task's scheduled Timeline time from
task details, and a planned-date recurring task keeps that saved time when the
next canonical occurrence is created. Reading task details is frequent;
changing an exact start and defining future recurrence defaults are occasional.
Success means a task scheduled for 09:30 exposes 09:30 in details and its next
planned-date occurrence materializes at 09:30 unless the future template was
explicitly changed.

#### Existing journey and regression surface

The shared task-details surface already edits placement, planned duration,
priority, List, due date/time, and Repeat. A persisted scheduled time is visible
above Planner card titles and editable through Plan/Timeline drag and keyboard
movement, but task details omit the field. Recurrence templates also omit the
scheduled start, so materialization loses it even though the task remains
planned on an authoritative occurrence date.

The standard journey remains open task details -> inspect or change a field ->
Close, with a zero-step delta for users who do not edit the value. The affected
regression surface is Planner and Tasks details, date moves that clear an
invalid start, Timeline drag/keyboard editing, five-minute validation,
current/future/all recurrence scopes, planned- versus due-date anchors,
completion/skip/Trash materialization, recurrence Undo, offline reconciliation,
read-only access, narrow layouts, and browser/MCP parity.

#### Current pattern evidence

The accepted Timeline research already establishes `planned_start_minutes` as
the nullable server-authoritative fixed start, its five-minute grid, and its
visible `HH:mm` presentation. The accepted recurrence research above already
establishes that planned-date occurrences copy future task defaults while
due-date series do not infer execution placement. The existing due-time field
in task details supplies the exact labelled time-input, blur-save, keyboard,
read-only, and narrow-layout pattern. This is a narrow completion of those
accepted patterns, so another competitor comparison would not change the
surface or interaction choice.

#### Options and rejected alternatives

1. Keep scheduled time editable only through Plan/Timeline. Rejected because
   task details then remain incomplete and the value is undiscoverable outside
   the planning scale.
2. Add another task-card clock control. Rejected because cards already expose
   the persisted time above the title and another compact property action would
   duplicate a frequent surface.
3. Put scheduled time inside the Repeat editor. Rejected because the value is a
   normal task field whether or not the task repeats.
4. Add one always-visible **Scheduled time** field beneath **Plan for**, reuse
   the existing owner-scoped Timeline mutation, and include the nullable value
   in planned-date recurrence defaults. Selected because it completes the
   existing details hierarchy without a new surface or capability.

#### Recommended integration and before/after steps

Task details always render **Scheduled time** after **Plan for**. An unplanned
or weekly-Backlog task shows an empty disabled field plus concise guidance to
plan the task for a day first. A planned task may enter an `HH:mm` value on the
existing five-minute grid or clear it; blur or Enter saves, Escape restores the
last confirmed value, and a failed save retains the attempted value with an
inline retryable error. Successful save stays in details and updates every
projection through the existing local-first task path.

Creating or updating planned-date recurrence defaults stores the scheduled
time. **This task**, **Future tasks**, and **All tasks** retain their existing
scope meanings. Completing, skipping, or trashing the current occurrence
materializes the next planned-date task with that template time. A due-date
anchor stores no scheduled time because its next occurrence has no planned day.
Future non-canonical Planner previews remain outside Timeline and do not become
editable task instances merely because the template contains a start.

#### State, responsive, accessibility, and data contract

- Desktop and 375 px task details use the same labelled native time control;
  it wraps with the existing single-column placement section, retains a 44 px
  touch target, adds no motion, and causes no horizontal overflow.
- Keyboard order is **Plan for** then **Scheduled time**. Enter saves through
  blur, Escape restores the confirmed value without dismissing details, and
  Close retains the existing focus return. Pointer and touch use the same
  control. Reduced motion does not apply.
- Loading and empty details keep the stable field. Read-only disables editing
  while preserving the value. Unplanned and Backlog placement disable the
  field with its reason. A failed mutation preserves the draft and authoritative
  task state; moving away from a day clears an invalid saved start through the
  existing placement invariant. There is no destructive behavior.
- `plannedStartMinutes` remains nullable, owner-scoped, server-authoritative,
  and constrained to 0-1439 in five-minute increments. The existing
  `planning.timeline.set` browser/MCP capability remains the mutation boundary.
  Recurrence template schemas add the optional nullable default with new schema
  versions; existing stored templates without the field read as no scheduled
  time. No database migration, entitlement, timezone, or owner-input change is
  required.

#### Verification plan

- Add task-details component coverage for visible configured, empty, disabled,
  read-only, five-minute, clear, Enter, Escape, save-failure, and focus behavior.
- Extend focused Planner browser coverage at desktop and 375 px to open details,
  set and clear a scheduled time, observe the card value, reload, and confirm no
  overflow or console error.
- Add recurrence domain and persistence coverage proving the next planned-date
  occurrence copies the template time, old templates default safely, due-date
  materialization clears it, scope updates remain versioned, and untouched
  generated-occurrence Undo detection includes it.
- Re-run Timeline, placement clearing, recurrence completion/skip/Undo,
  offline-sync, application/MCP schemas, app unit tests, Storybook accessibility,
  format, architecture, MCP, lint, typecheck, database checks, and the app build.

## Current pattern evidence

[Todoist's recurring-date guide](https://www.todoist.com/help/articles/introduction-to-recurring-dates-YUYVJJAV)
was reviewed on 2026-07-29. It distinguishes fixed schedules from
completion-relative schedules, supports a bounded scheduler, changes only the
next occurrence when postponing, and moves an overdue completion to a future
date rather than creating every missed copy.

[Things' repeating to-do guide](https://culturedcode.com/things/support/articles/2803564/)
was reviewed on 2026-07-29. It uses a separate repeating template, generates
task copies, resets checklist state, and lets users pause, resume, change, or
stop future generation. That makes current occurrence versus future template
semantics explicit.

[Microsoft To Do's due-date and reminder guide](https://support.microsoft.com/en-us/todo/add-due-dates-and-reminders-in-microsoft-to-do)
was reviewed on 2026-07-29. It keeps Repeat in task details and offers daily,
weekday, weekly, monthly, yearly, and custom choices without adding a new
primary destination.

Uredan combines the useful boundaries: a server-owned series template, one real
active occurrence, fixed or after-completion rules, and progressive task
details. It does not copy natural-language parsing, nested recurring projects,
calendar integration, or speculative future rows.

### Production-summary clarification (2026-08-06)

The authenticated production details view was rechecked from the supplied
desktop capture after setting a daily rule. Its collapsed Repeat field showed
only `Every day`, while the Planner correctly retained the current occurrence
as the sole active task. The frequency-only summary can reasonably imply that
future daily cards should already exist, especially after the longer helper
copy was intentionally moved behind the progressive editor.

The accepted Todoist, Things, and Microsoft To Do evidence above still applies,
and no additional destination or editor is needed. Materializing every future
task remains rejected because it would change canonical task identity,
completion, per-occurrence edits, reminders, counts, pagination, and MCP
semantics. Rendering non-canonical preview cards is also rejected because they
would look actionable without having safe completion or edit behavior.

The least disruptive correction is truthful summary copy in the existing
Repeat field: an active rule reads its frequency followed by `One task at a
time`; a paused rule continues to name the paused state. Opening Add/Edit repeat
reveals one concise explanation that the next task is created after the current
one is completed, skipped, or moved to Trash. This adds no standard-flow step,
focus transition, mutation, optimistic state, server capability, schema, or
responsive surface. Loading, error, read-only, offline, keyboard, touch, and
reduced-motion behavior remain unchanged. Storybook and Planner E2E coverage
must verify the collapsed summary, progressive explanation, and unchanged
single active occurrence contract.

### Repeat editor language and form refinement (2026-08-07)

#### User outcome and frequency

When the occasional Repeat editor is open, the user can understand every
selected value and optional boundary without interpreting implementation
tokens or guessing what an empty field means. Success is a sentence-case,
compact editor whose saved rule is unchanged.

#### Existing journey and regression surface

The standard flow remains **Add/Edit repeat** -> adjust the inline rule ->
**Add/Save repeat**, with Cancel or Escape collapsing the editor and returning
focus to the trigger. The production screenshot shows raw select values
(`daily`, `planned_date`), blank optional-boundary controls, and duplicate
one-task-at-a-time guidance. Adjacent regressions are rule serialization,
planned/due anchor availability, weekly validation, scope controls, focus
return, narrow task details, read-only/offline states, and the single active
occurrence contract.

#### Current pattern evidence

The accepted Todoist, Things, and Microsoft To Do evidence above remains
applicable because this is a language and hierarchy repair inside the existing
editor, not a new recurrence workflow. Uredan's shared Select already supports
explicit display content, and `TaskDayPicker` is the accepted keyboard- and
touch-safe Calendar surface for product date values. Additional competitor
research would not change those established product conventions.

#### Options and rejected alternatives

1. Leave native/raw values and add more helper text. Rejected because it makes
   the editor longer without fixing the controls themselves.
2. Replace the editor with recurrence presets or a new modal. Rejected because
   it adds a surface and changes the accepted progressive flow.
3. Keep the form and refine its display values, empty states, grouping, and
   date picker. Selected because it removes ambiguity with no step or data
   change.

#### Recommended integration and before/after steps

- Render sentence-case labels in both recurrence and anchor select triggers;
  option values remain unchanged.
- Present the optional end date and occurrence count together. Use **No end
  date** and **No limit** as explicit empty states, with one short precedence
  explanation.
- Use the shared Calendar for end-date selection and keep clearing the date a
  direct choice in that picker.
- Keep the one-task-at-a-time explanation once at the top of the editor and
  remove its duplicate footer.
- Standard-flow step delta is zero. Save, Cancel, Escape, and focus return are
  unchanged.

#### State, responsive, accessibility, and data contract

- Desktop and mobile use the same labels and vertically wrapping form. The
  Calendar remains within the viewport and controls retain 44 px effective
  targets.
- Selects, count input, end-date trigger, scope radios, and actions keep their
  existing keyboard order and accessible names. Reduced motion does not apply
  because no new animation is introduced.
- Loading, pending, error, read-only, and offline behavior remains unchanged.
  Collapsed summaries stay readable, and explicit empty values are visible
  whenever the editor is available.
- Cancel and Escape discard the open draft presentation and return focus to
  Add/Edit repeat. Failed saves retain the attempted rule and inline error.
- No task, series, schema, capability, ownership, entitlement, MCP, or
  persistence contract changes. The server remains authoritative.

#### Verification plan

- Extend Storybook interactions for sentence-case trigger values, explicit
  empty boundaries, Calendar selection/clearing, focus return, active rules,
  narrow layout, read-only, offline, loading, and error states.
- Add a focused Planner details journey on desktop and 375 px mobile for the
  refined defaults and weekly save, while retaining the existing create, pause,
  and resume journey.
- Re-run UI unit, Storybook accessibility, application type/lint, production
  build, and focused recurrence browser checks.

### Selected-weekday control repair (2026-08-10)

#### User outcome and frequency

When defining an occasional selected-weekdays repeat, the user can see which
days are selected, change the set without losing their place in task details,
and save the exact schedule they chose. Success means every weekday has an
immediate visible and programmatic selection state and the resulting Planner
forecast follows only the saved days.

#### Existing journey and regression surface

The supplied authenticated Edge capture and current `TaskRecurrenceControl`,
Storybook, Planner end-to-end, task-details, and recurrence-scheduler paths were
inspected. The standard flow remains **Add/Edit repeat** -> choose **Selected
weekdays** -> toggle days -> **Add/Save repeat**. The current weekday surface
renders each visible day as a label around a visually hidden Base UI checkbox.
The visible label has no selected treatment, while focus moves to a one-pixel
off-screen control inside the task-details scroll container. That composition
can move the editor out of view and does not give the pointer-facing control one
unambiguous activation path. Existing coverage selects the weekly pattern but
never changes an individual weekday, so it proves neither the submitted array
nor its scheduled forecast.

Adjacent regressions are the daily/monthly/yearly editors, weekly empty-set
validation, save/cancel/Escape focus return, the card-level repeat popover,
desktop and full-screen mobile task-details scrolling, read-only/offline/pending
states, recurrence forecast dates, and the one-active-occurrence contract. The
standard-flow step delta is zero.

#### Current pattern evidence and options

The accepted Todoist, Things, and Microsoft To Do evidence above still governs
this exact Repeat editor. Uredan's existing grouped filter and task-property
choices already use real buttons with `aria-pressed` plus a distinct selected
variant. New competitor research would not change the insertion point or data
contract.

1. Add selected CSS to the labels while retaining hidden checkboxes. Rejected
   because the off-screen focus target and ambiguous nested activation remain.
2. Expose ordinary checkboxes beside weekday names. Rejected because it changes
   the compact established weekday-button presentation without improving the
   schedule model.
3. Use one in-flow toggle button per weekday with `aria-pressed` and the shared
   selected button treatment. Chosen because visible state, focus, pointer,
   touch, and keyboard activation all belong to the same element while the
   existing weekday-array draft remains unchanged.

#### Recommended integration and state contract

- Keep the seven buttons in the existing wrapping fieldset. Selected days use
  the shared secondary surface; unselected days use the outline treatment.
  `aria-pressed` exposes the same state without relying on color.
- Pointer, touch, Enter, and Space toggle exactly one day and leave focus on
  that visible button. Toggling a visible day does not change the enclosing
  task-details or repeat-popover scroll position.
- Desktop retains compact controls. Mobile keeps 44 px effective targets and
  wraps without horizontal overflow. Reduced motion does not apply because no
  animation is added.
- Loading, pending, read-only, and offline disable the same visible buttons.
  An empty set keeps the current inline error and disabled Save action. Cancel
  and Escape discard the draft and return focus as before; a failed save keeps
  the attempted set for retry.
- No server, schema, ownership, entitlement, capability, MCP, recurrence-rule,
  or scheduler change is required. The saved sorted weekday array remains the
  server-authoritative input.

#### Verification plan

- Extend the shared Storybook interaction to toggle several weekdays, assert
  visible and `aria-pressed` states, and verify the exact sorted array submitted
  on save.
- Extend the Planner details journey on desktop and 375 px mobile to assert
  stable internal scroll position while toggling, then verify that the planned
  repeat forecast appears only on the chosen weekday.
- Re-run shared UI type/lint/tests and Storybook accessibility/build, focused
  recurrence application tests, Planner browser coverage, required repository
  gates, and the app build.

### Planned-occurrence previews (2026-08-09)

#### User outcome and frequency

After setting a fixed planned-date repeat, the user can see which already
loaded future Planner days the routine is expected to land on without waiting
for the current task to be completed. Repeat setup remains occasional; reading
the upcoming rhythm is part of ordinary daily and weekly planning. Success is
a truthful visual forecast that never claims another canonical task exists.

#### Existing journey and regression surface

The existing Planner renders one canonical task card in exactly one execution
destination. Repeat setup keeps the same **Add/Edit repeat** flow and the server
still materializes only the current occurrence. The 28-day rail, future day
columns, and current Repeat summary provide the insertion point without a new
destination, control, or recurring step.

Static code, Storybook, and Planner end-to-end coverage were inspected on
2026-08-09. A pre-change Playwright run was attempted, but the clean worktree
had no production `.next` build, so the configured production web server could
not start; whole-journey browser verification is required after the feature
build. The adjacent regression surface is real-task completion, editing,
selection, dragging, ordering, planned-time totals, Timeline, mobile day
swiping, loading and failed days, read-only access, offline restore, recurrence
pause/stop/Undo, fixed-date skipping, and task/MCP response parity.

#### Current pattern evidence

[Todoist recurring dates](https://www.todoist.com/help/articles/introduction-to-recurring-dates-YUYVJJAV)
and its
[calendar layout guide](https://www.todoist.com/help/articles/use-the-calendar-layout-in-todoist-lPHRQTu0o)
were revalidated on 2026-08-09. Todoist keeps future occurrences hidden in
ordinary layouts but can reveal them in its Upcoming calendar, showing that a
date-planning surface can forecast a series without making every future row
part of the default task list.

[Things repeating to-dos](https://culturedcode.com/things/support/articles/2803564/)
was revalidated on 2026-08-09. Things retains a repeating template and creates
the actionable copy when its day arrives. That reinforces the boundary between
a future schedule indication and the one task that can currently be completed
or edited.

[Microsoft To Do due dates and reminders](https://support.microsoft.com/en-us/todo/add-due-dates-and-reminders-in-microsoft-to-do)
was revalidated on 2026-08-09. Repeat remains inside task details and scheduled
tasks appear in the existing Planned hierarchy rather than a new recurrence
destination. Uredan keeps that existing-surface placement but uses a visibly
non-interactive preview because its one-active-occurrence identity contract is
stricter.

#### Options and rejected alternatives

1. Keep only `One task at a time` copy. Rejected because it explains the data
   model but does not answer which future days the routine will occupy.
2. Materialize future canonical tasks. Rejected because it changes identity,
   storage, completion, reminder, search, pagination, and MCP semantics.
3. Render full planning projections with disabled task controls. Selected in
   the 2026-08-09 follow-up because a future routine occupies real capacity
   even though its canonical occurrence does not exist yet. The projection
   mirrors the series template's planning metadata and remains visibly marked
   as a planned repeat, without rendering fake task controls.
4. Render title-only passive previews in the existing future day columns.
   Rejected in the follow-up because they understate planned capacity and hide
   the priority, List, labels, duration, checklist, and reminder defaults the
   user already assigned to future occurrences.

#### Recommended integration and before/after steps

For an active, fixed, planned-date series, the application returns a bounded
set of authoritative future anchor dates calculated from the saved recurrence
rule, current occurrence sequence, local Today, end date, and occurrence-count
limit. The Planner filters that forecast to its loaded dates and renders one
full planning projection after the real active-task stack. It uses the task-row
surface and metadata hierarchy, plus visible **Planned repeat** text, while
remaining distinguishable through a dashed border and quiet surface treatment.

The projection reads from the saved future-task template, not the current
occurrence, so future-only changes appear immediately and truthfully. It shows
the future title and notes, planned duration, priority, List, labels, checklist
count reset to `0 / total`, repeating state, and any rule-based reminder at its
projected local date and time. It contributes its duration to the future day's
remaining planned-time total on desktop and mobile. It does not infer a due
date, planned start, completion state, attachment, or rollover count because
those values are occurrence-specific or are not copied by recurrence. It has
no task ID, completion or property controls, links, focus stop, selection state,
context menu, drag behavior, Timeline block, or mutation path.

Paused series, stopped series, due-date anchors, and after-completion rules do
not render day previews because no future planned day is currently
authoritative. Projections are absent for past and unloaded/failed days. They
count toward the displayed remaining planned-time total and suppress the empty
day illustration because they occupy planned capacity. They do not count as
canonical tasks in pagination, search, smart views, weekly review, completion
history, or accessibility task counts. Repeat creation, editing, completion,
and day navigation gain zero steps and zero focus transitions.

#### State, responsive, accessibility, and data contract

- Desktop, tablet, and 375 px mobile place the projection in the same day
  content flow after real tasks, with wrapping titles, metadata, and no
  horizontal overflow. Both the desktop day header and mobile day strip add its
  duration to the same remaining planned-time total.
- The projection is non-interactive and omitted from the tab order. Its full
  accessible text identifies it as a planned repeat and enumerates the visible
  planning metadata without exposing task actions. It is status content, not a
  disabled task card.
- Touch, keyboard, focus return, reduced motion, drag, selection, and swipe
  behavior remain unchanged because the row owns no input and introduces no
  animation.
- Loading or failed day data suppresses projections rather than showing a
  forecast beside unavailable canonical tasks. Read-only users may see the
  same projection and total. Offline restore shows only projection data already present in its
  authoritative bootstrap; no client clock invents new dates.
- Creating, editing, pausing, resuming, stopping, skipping, undoing, or
  completing recurrence replaces the affected forecast from the same
  application response. Failure retains the last confirmed forecast.
- The provider-neutral recurrence get/create/apply results own the bounded date
  projection, so browser and MCP adapters receive identical rule semantics.
  Planner bootstrap uses the same application projection function. No schema
  migration, new user record, owner input, entitlement rule, or destructive
  behavior is introduced.

#### Verification plan

- Unit-test bounded fixed-date projection across daily, weekly, monthly, yearly,
  overdue, end-date, occurrence-count, paused, due-anchor, and
  after-completion cases.
- Extend recurrence application and MCP protocol tests for the projected dates
  on get, create, and apply responses.
- Add DayColumn Storybook interaction and accessibility coverage showing that
  projections wrap, expose full planning metadata, remain unfocusable, affect
  desktop and mobile totals, and do not block empty-space day swiping.
- Extend the Planner recurrence journey on desktop and 375 px mobile to prove
  projections appear immediately after save on subsequent loaded days, mirror
  future-task metadata, remain non-actionable, disappear on pause, and leave
  one real task card.
- Re-run the existing recurrence editor, task completion, drag/reorder,
  Timeline, planned-total, loading/error, read-only, offline, and narrow-layout
  regression gates.

### Single-date planned-repeat exceptions (2026-08-17)

#### User outcome and frequency

A user can acknowledge that one future routine will not happen on one specific
date without changing the repeating schedule. This is an occasional planning
correction while scanning the ordinary Planner. Success means that exact
planned-repeat projection and its planned time leave the day, later
materialization skips the date, and following dates continue on the saved rule.

#### Existing journey and regression surface

The Planner already renders a bounded, non-canonical planned-repeat projection
after the real task stack. Before this change it is wholly passive: it has no
focus stop or mutation path, so avoiding one forecast date requires changing
the rule, pausing the complete series, or waiting for a canonical occurrence to
exist. Those alternatives change more than the one known exception.

The ordinary scan, task completion, and recurrence-editor flows gain no step.
The new path is one direct Dismiss action on the exact projection, with an
optional Undo notification. The regression surface is future-date calculation,
occurrence-count and end-date limits, materialization after complete/skip/Trash,
planned-time totals, duplicate series on one date, rule changes, pause/stop,
Planner focus fallback, read-only and offline state, 375 px touch targets,
idempotency, owner isolation, local replica refresh, and browser/MCP parity.

#### Current pattern evidence

[Google Calendar's recurring-event deletion guidance](https://support.google.com/calendar/answer/37113?hl=en-GB)
was reviewed on 2026-08-17. It distinguishes one instance from this-and-future
or the complete series, confirming that a point exception should not silently
rewrite the series.

[Outlook's recurring appointment guidance](https://support.microsoft.com/en-us/outlook/delete-an-appointment-or-a-meeting)
was reviewed on 2026-08-17. It likewise separates deleting an occurrence from
deleting the series at the event itself. Uredan adopts the direct, instance-
scoped choice but keeps the action reversible because the target is only a
future planning projection.

[Todoist's recurring-date guidance](https://www.todoist.com/help/articles/introduction-to-recurring-dates-YUYVJJAV)
was revalidated on 2026-08-17. Postponing or rescheduling affects the next
occurrence while the underlying fixed schedule remains intact. Uredan does not
copy postponement: Dismiss means no task on that local date and leaves later
rule dates unchanged.

#### Options and rejected alternatives

1. Add excluded dates to the Repeat editor. Rejected because a known exception
   is discovered while scanning a particular day and should not require opening
   the canonical task, then navigating an advanced form.
2. Materialize the projection and reuse **Skip this occurrence**. Rejected
   because it would create a canonical task solely to remove it, inflate
   lifecycle history, and break the one-active-occurrence contract.
3. Treat dismissal as a device-local hidden projection. Rejected because
   another browser and the recurrence materializer would still create the task.
4. Put one Dismiss action on the projected card, persist a server-authoritative
   date exception, and offer Undo. Selected because it changes only the exact
   date at the point of use and keeps the saved rule understandable.

#### Recommended integration and before/after steps

Keep the planned-repeat card's dashed, quiet surface and metadata. Add one
trailing icon-only Dismiss action using the existing compact task-action tier:
32 px on desktop and at least 44 px on touch. Its accessible name includes the
task title and full local date. The card itself remains outside the tab order;
Dismiss is its only interactive descendant and no task identity or property
control is implied.

On activation, keep the projection visible while only that action is pending.
After server acknowledgement, remove it, recalculate the day's planned-time
total, announce the change, return focus to the next row, previous row, or
local composer, and show a five-second Undo action. Undo removes the exception
and returns focus to the restored Dismiss action when the projection remains
eligible. Neither direction opens a modal or navigates. The repeating rule,
template, current canonical task, and standard completion flow do not change.

| Journey                                 | Before | After | Delta |
| --------------------------------------- | -----: | ----: | ----: |
| Scan a future planned-repeat projection |      0 |     0 |     0 |
| Complete the current recurring task     |      1 |     1 |     0 |
| Dismiss one projected date              |    N/A |     1 |   new |
| Restore immediately with Undo           |    N/A |     1 |   new |

#### State, responsive, accessibility, and data contract

- Desktop, tablet, and 375 px layouts keep the same card rhythm, wrapping, and
  horizontal bounds. The action uses the shared focus ring and reduced motion
  replaces its progress animation with a static glyph.
- Pointer, touch, Enter, and Space activate the same action. Dismissal never
  starts card drag, selection, details, day swipe, or Timeline behavior.
- Loading and pending preserve the last confirmed projection. A failed request
  keeps it visible and publishes one recoverable action error without moving
  focus. Read-only and offline states keep the forecast and expose the action as
  unavailable with its reason. There is no destructive confirmation.
- The browser does not optimistically invent recurrence dates. The server
  verifies that the target is a future projection of the active planned-date
  series, stores one unique owner/series/date exception, advances the series
  version, and returns the complete recalculated bounded forecast. Retry uses
  the same idempotency key.
- Materialization skips stored exception dates while preserving rule cadence.
  A dismissed date is not an occurrence, does not create lifecycle history, and
  does not consume the occurrence-count limit. Due-date and after-completion
  rules cannot accept projection exceptions because they expose no authoritative
  future Planner dates.
- Persistence is additive through an owner-scoped exception table with one
  unique row per series and date. Application rollback leaves compatible rows
  unused; database rollback is a later forward fix, never a same-release drop.
- A new provider-neutral write capability sets one preview date visible or
  dismissed. Browser and MCP adapters share validation, ownership,
  idempotency, output dates, and safe errors under `tasks:write`.

#### Verification plan

- Unit-test preview calculation and next materialization across one or several
  exceptions, daily/weekly/monthly/yearly rules, moved and overdue anchors,
  end dates, occurrence counts, pause/stop, and after-completion rejection.
- Integration-test owner isolation, exact-date uniqueness, idempotent retry,
  restore, stale or non-projected dates, series-version updates, task metadata
  revision, and concurrent recurrence transitions.
- Add shared interaction and accessibility coverage for the one labelled
  action, pending, failure-preserving, disabled/read-only, offline, narrow, and
  reduced-motion states.
- Extend the Planner journey at desktop and 375 px to dismiss one future date,
  observe the total and focus fallback, Undo it, verify later projected dates
  remain, reload, and confirm the same server-authored forecast.
- Add browser/MCP contract coverage and run recurrence, planner sync, database
  migration, formatting, architecture, MCP, lint, typecheck, Storybook, and app
  build gates.

### Planned-repeat Dismiss visibility refinement (2026-08-29)

#### User outcome and frequency

A person scanning future repeat projections sees the routine and its planning
metadata without a permanent trailing removal control competing for attention.
Dismiss remains an occasional one-action correction at the exact projection.
Success means the action is hidden only at fine-pointer rest, appears on hover
or keyboard focus, and stays visible when hover is unavailable or the mutation
is pending.

#### Existing journey and regression surface

The user-supplied production screenshot and current shared story were reviewed
on 2026-08-29. Both show the icon-only Dismiss action permanently at the
projection's trailing edge. The journey remains scan the projection, reveal the
contextual action when needed, then activate Dismiss; activation, acknowledgement,
Undo, and focus return do not gain a step. The scan path remains zero actions and
the Dismiss path remains one activation.

The regression surface is desktop pointer discovery, keyboard tab order and
focus reveal, 375 px and coarse-pointer reachability, disabled read-only/offline
reasons, pending feedback, reduced motion, metadata wrapping, projection width,
Dismiss/Undo focus restoration, and the existing server-authoritative exception
contract.

#### Current pattern evidence

Planner day-header actions already stay mounted, use opacity for a stable layout,
and reveal on fine-pointer hover or `focus-within`, while coarse pointers keep
them visible. Canonical task cards likewise reveal contextual unset actions from
the card's hover and focus state. This is an exact extension of accepted Uredan
patterns at the same task-card-shaped surface, so additional external-product
research would not change the insertion point or interaction choice.

#### Options and rejected alternatives

1. Keep Dismiss permanently visible. Rejected because it is the visual noise the
   owner explicitly asked to remove from ordinary projection scanning.
2. Remove it from layout and the tab order until pointer hover. Rejected because
   keyboard users could not discover or focus the projection's only action.
3. Keep the action mounted, hide it by opacity only at fine-pointer rest, reveal
   it on hover or `focus-within`, keep pending feedback visible, and leave it
   visible for coarse pointers. Selected because it preserves layout, tab order,
   touch access, and the existing one-action mutation.

#### Recommended integration and before/after steps

Apply the existing responsive contextual-action media conditions to the trailing
Dismiss button. At desktop fine-pointer rest it has zero opacity and ignores
pointer hits; hovering the planned-repeat projection or moving keyboard focus to
the button restores full opacity and pointer behavior. The button retains its
complete accessible name and hover title. At 375 px or with a coarse pointer it
is visible without a preparatory gesture. A pending spinner remains visible even
if the pointer leaves. Scan remains zero steps; Dismiss and Undo remain one
activation each.

#### State, responsive, accessibility, and data contract

- Desktop fine-pointer, 375 px, touch, and keyboard presentations use the same
  mounted control. The projection itself remains `role="note"` and outside the
  tab order; its one button remains the only focus stop.
- Focus reveal is immediate and uses no positional motion. The existing 120 ms
  opacity transition is removed under reduced motion. Hiding by opacity keeps
  metadata and card width stable.
- Pending keeps its spinner visible. Failure preserves the projection. Disabled,
  read-only, and offline states retain the existing title reason and stay visible
  on coarse pointers; there is no new loading, empty, rollback, destructive, or
  permission state.
- Dismissal, Undo, focus fallback, owner validation, entitlement, idempotency,
  recurrence versions, projected totals, browser/MCP parity, and persistence are
  unchanged.

#### Verification plan

- Extend the planned-repeat shared story to assert zero opacity at fine-pointer
  rest, focus reveal, stable card width, and visible pending feedback; retain
  disabled-reason and narrow stories. Cover real pointer hover in the Planner
  browser journey.
- Extend the existing Planner recurrence journey to assert hidden-at-rest and
  hover/focus reveal on desktop, always-visible behavior at 375 px, Dismiss,
  total recalculation, Undo, and restored-button focus.
- Re-run shared UI and Storybook tests, the focused desktop/mobile Planner
  journey, formatting, architecture, environment, MCP, recovery, lint,
  typecheck, and relevant builds.

## Options and rejected alternatives

1. **Reset the same task after completion.** Rejected because completion
   history, checklist state, reminders, and occurrence-specific edits would be
   overwritten.
2. **Materialize every future occurrence.** Rejected because long-running
   series would flood Planner, Upcoming, search, pagination, and storage.
3. **Treat recurrence as automatic rollover.** Rejected because rollover
   repairs unfinished planned work; recurrence creates a distinct piece of
   work on a rule.
4. **Store a series and materialize one active occurrence.** Selected. It keeps
   history, bounds visible work, supports idempotent generation, and leaves
   normal task projections intact.
5. **Always delete the generated occurrence when undoing a skip.** Rejected
   because an edited occurrence contains user-authored state and cannot be
   treated as an internal rollback artifact.
6. **Require destructive confirmation or `tasks:delete` for every skip Undo.**
   Rejected because the safe case removes only the untouched server-generated
   counterpart, while adding a recurring destructive step would make a
   reversible workflow interruptive.
7. **Allow Undo only while the generated occurrence is untouched.** Selected.
   The server applies the restore and internal cleanup atomically; otherwise it
   returns a structured conflict and preserves both tasks and the current
   series state.

## Recommended integration and before/after steps

The inspector adds **Repeat** below planned and due fields. Its anchored picker
offers Daily, Weekdays, Weekly, Monthly, Yearly, After completion, and Custom.
Custom progressively exposes interval, weekdays or calendar anchor, an
optional end date, and an optional occurrence count. Count one includes only
the current occurrence; when both bounds are set, the first one reached stops
generation. The user must select whether planned date or due date is the rule
anchor; weekly Backlog cannot anchor recurrence.

The task row shows one quiet repeat icon with an accessible rule summary.
Opening the row still opens details. Completing it remains one action. The
authoritative response completes that occurrence and returns the next active
occurrence when one exists, updating all visible projections without moving
focus to a duplicate.

Occurrence actions are **Skip this occurrence**, **Edit repeat**, **Pause**,
**Resume**, and **Stop repeating**. Ordinary title, notes, placement, due,
priority, duration, label, and checklist changes default to **This task**.
Choosing to update series defaults uses an inline scope control labelled
**This task** / **Future tasks** / **All tasks**, not a confirmation modal.
**Future tasks** updates only the series template. **All tasks** updates that
template and the current active occurrence atomically. It never rewrites
completed, skipped, trashed, or detached history. Stopping leaves the current
occurrence as a normal task.

Step counts:

| Journey                                  | Before | After | Delta |
| ---------------------------------------- | -----: | ----: | ----: |
| Complete a visible task                  |      1 |     1 |     0 |
| Capture a non-recurring task             |      2 |     2 |     0 |
| Move one occurrence                      |      2 |     2 |     0 |
| Add a common rule from an open inspector |    N/A |     2 |   new |
| Add a custom rule from an open inspector |    N/A |     4 |   new |
| Skip from the task actions menu          |    N/A |     2 |   new |
| Stop repeating from an open inspector    |    N/A |     2 |   new |
| Change future occurrence defaults        |    N/A |     3 |   new |
| Change current and future defaults       |    N/A |     3 |   new |

Escape closes the innermost rule picker and returns focus to Repeat. Successful
save stays in the inspector. A failed schedule change keeps the attempted rule
and inline retry without altering the active occurrence.

Skip Undo remains one direct action. If the generated occurrence changed after
the skip, the inline recurrence error explains that Undo is no longer
available and refreshes authoritative series state. The edited occurrence
remains current; no confirmation dialog, focus move, or destructive fallback
is introduced. Browser and MCP adapters expose the same conflict through the
shared `recurrence.apply` capability.

Stop Undo also remains one direct action. It reattaches the standalone
occurrence and restores only an eligible future reminder that Stop itself
cancelled. A past, delivered, expired, removed, rescheduled, completed,
trashed, or skip-cancelled reminder stays unchanged. Failure rolls back both
reattachment and reminder restoration.

## Blocked Trash action UX impact (2026-10-03)

### User outcome and frequency

When moving a paused repeating task to Trash is rejected, explain the reason
and how to resolve it. This is an occasional recovery path for the same owner
who manages the repeat; success means the task stays intact and the existing
inspector error names the paused state and the Edit repeat recovery actions.

### Existing journey and regression surface

The production Planner inspector exposes Move to Trash on a task labelled
Every week · Paused. Its recurrence loader succeeds, but the client rejects
closing a paused occurrence before issuing a mutation and replaces the reason
with a generic failure. The user has no next step. The affected journey is
open details -> Move to Trash -> read error -> Edit repeat -> Stop repeating
or Resume -> retry Trash. Adjacent paths are active recurring Trash and next
occurrence creation, standalone Trash and Undo, historical occurrence guards,
conflict reconciliation, field autosave, and failed optimistic deletion.

### Current pattern evidence

Revalidated against the production report and deployed commit
`b8484989e1e4a3e32d1b009dceabc4a4abcf3a7c`, the recurrence transition client,
Planner deletion handler, task inspector, InlineError story, and existing
Planner browser tests. ADR 0014 and this brief already accept separate Stop
repeating and occurrence Trash actions; the current application requires an
active series for closing an occurrence. The product UI guide requires retained
errors beside their recovery context and actionable sanitized copy. This exact
pattern needs no additional external-product research. Production was inspected
read-only; local synthetic browser coverage will exercise recovery.

### Options and rejected alternatives

Disabling Trash would remove the opportunity to explain a failed activation.
Automatically stopping or resuming would change recurrence intent. A new modal
or notification would add interruption and duplicate the inspector's retained
error. Preserve the recurrence guard and carry its known, safe explanation to
the existing inline error instead. Unknown transport failures retain the
generic fallback; structured conflicts retain their current reconciliation.

### Recommended integration and before/after steps

Keep the standard Trash flow at the same step count (delta zero). For a paused
series, explain that Trash is blocked and direct the user to Edit repeat: Stop
repeating keeps this task standalone, while Resume permits closing this
occurrence and creating the next one. A historical occurrence has its own
explanation that the series moved on. Keep details open, preserve edits and
placement, and let the user use the existing repeat controls or close details.

### State, responsive, accessibility, and data contract

Reuse the existing InlineError alert, Figtree, paired semantic error tokens,
logo assets, and design tokens; no shared primitive, story, navigation, or
animation changes are needed. Desktop and 375 px copy wraps inside the inspector.
Pointer, touch, and keyboard use the same Trash and repeat controls. Failure
retains focus, resets pending state, and rolls back only the attempted deletion.
Empty, loading, offline, read-only, and disabled behavior stays unchanged.
Deletion remains recoverable; no confirmation or irreversible action is added.
The live series response is authoritative, including when the card's metadata
is stale. No application capability, owner check, schema, browser/MCP contract,
or server mutation behavior changes; this is presentation of an existing guard.

### Verification plan

Unit-test paused and historical guards without mutation, including stale card
metadata and a stopped series' standalone fallback. In synthetic desktop and
375 px browser coverage, activate Trash with the keyboard and touch, assert
the accessible reason, retained task/edits/focus, no mutation and no duplicate
notification, then stop repeating and successfully retry Trash. Retain existing
ordinary deletion/Undo, generic failure, read-only, active recurrence, and
conflict checks. Run formatting, architecture, environment, MCP, recovery,
lint, typecheck, relevant tests, and product builds.

Local verification on 2026-10-03 passed 16 browser checks across Chromium and
WebKit at desktop 1280 px and mobile 375 px, including keyboard/touch failure,
accessibility, retained task/notes, no rejected mutation, stop-and-retry recovery,
ordinary Trash/Undo, generic failure, and read-only behavior. The final focused
unit run passed 44 tests, and the root test suite, required source gates, and
both product builds passed. Shared components and their stories are unchanged.

## State, responsive, accessibility, and data contract

| Concern            | Required behavior                                                                                                                                                                                                                                                                                          |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading            | Preserve task details; use a stable text skeleton only for the Repeat field. Completion pending does not show two occurrences.                                                                                                                                                                             |
| Empty              | Unset reads `Add repeat`; no rule is inferred from a planned or due date.                                                                                                                                                                                                                                  |
| Error              | Keep the active occurrence and last server rule. Preserve attempted input for retry and announce generation or save failure. A rejected skip Undo preserves the edited generated occurrence and refreshes authoritative series state.                                                                      |
| Disabled/read-only | Render the rule and series status, but disable completion, skip, pause, resume, stop, and edits with one entitlement explanation.                                                                                                                                                                          |
| Rollback           | Failed completion restores the occurrence and checklist state; failed next-generation removes only that optimistic appearance. Failed Stop or Undo Stop preserves both the prior series attachment and authoritative reminder state.                                                                       |
| Destructive        | Skip, pause, and stop are reversible workflow changes with Undo. Skip Undo may hard-delete only its untouched server-generated counterpart; any changed occurrence causes a conflict and is preserved. Trash follows ADR 0013; permanent deletion of user data remains the only named destructive confirm. |
| Desktop            | Use the existing inspector and anchored picker; no planner sidebar, new column, or route.                                                                                                                                                                                                                  |
| Mobile/touch       | Use the dedicated details view, 44 px targets, labelled scope control, and a compact vertically scrolling custom-rule form.                                                                                                                                                                                |
| Keyboard/focus     | Logical field order, native radio semantics for scope, arrow-key day selection, Escape return, and projection-aware fallback after completion.                                                                                                                                                             |
| Reduced motion     | Occurrence replacement is immediate; no celebratory or repeating animation.                                                                                                                                                                                                                                |
| Offline            | Series controls are read-only offline. Offline Quick Add cannot create a recurring rule.                                                                                                                                                                                                                   |

The owner-scoped series stores a versioned rule, anchor kind, timezone, task
defaults, paused/stopped state, and next-generation key. Each occurrence stores
`series_id`, occurrence anchor date, sequence, and status. A unique owner,
series, and sequence constraint plus the completion/skip idempotency key makes
generation safe to retry.

Dates are calculated in the saved IANA timezone. Date-only occurrences do not
shift through UTC or DST. A monthly rule whose day does not exist uses that
month's last valid day. Fixed completion creates the first rule date strictly
after the authoritative local Today; after-completion uses the local completion
date. The server, not a client clock or background tab, owns the result.

Checklist titles/order and reminder rules belong to series defaults; occurrence
completion state and delivered reminder state do not. Current-only edits never
rewrite the template. Future-only edits never rewrite the current occurrence.
All-scope edits update only the current active occurrence plus the template;
historical occurrences remain immutable. Series and current-task edits use
compare-and-set versioning so a late response cannot replace a newer occurrence
or rule.

Provider-neutral capabilities cover create/update/pause/resume/stop series,
complete/skip occurrences, and list series state. Browser and MCP adapters run
the same transition and date contract. `recurrence.apply` remains a
`tasks:write`, non-destructive capability because Undo cannot hard-delete a
changed occurrence; the persistence guard, not the caller, proves that the
generated task is still the original rollback artifact.

## Verification plan

- Unit-test every frequency, interval, weekday set, monthly end-of-month,
  yearly leap day, fixed versus after-completion, overdue completion, end date,
  occurrence count and combined-bound precedence, pause/resume/stop,
  current/future/all scope, immutable history, and checklist reset.
- Integration-test owner isolation, unique occurrence generation, concurrent
  completion, retry after timeout, Trash versus Stop, reminder cancellation,
  eligible future-reminder restoration on Undo Stop, preservation of
  delivered/expired/other-reason reminders, entitlement rejection,
  series-version conflicts, successful Undo for an untouched generated
  occurrence, claimed/retrying reminder conflicts, and atomic conflict
  preservation after any generated-occurrence edit.
- Add Storybook interaction and accessibility coverage for unset, common and
  custom rules, scope selection, paused/stopped, pending, error, read-only,
  narrow viewport, keyboard, touch, and reduced motion.
- End-to-end test desktop and 375 px create, complete, skip, edit current,
  edit future, pause/resume/stop, completed history, planner/List/Braindump
  projections, browser focus, DST/timezone, offline/read-only, and rollback.
- Re-run non-recurring capture, completion, reopening, rollover, placement,
  due views, checklist, reminder, Trash, search, pagination, and import paths
  with unchanged standard-flow steps.
