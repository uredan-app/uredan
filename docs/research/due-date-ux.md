# Due date UX impact

Status: implementation gate

Reviewed: 2026-07-29

Decision: [ADR 0013](../adr/0013-personal-task-system-and-navigation.md)

Extended by:
[task reminder UX](./task-reminders-ux.md) under
[ADR 0014](../adr/0014-advanced-personal-task-workflows.md)

## User outcome and frequency

The user can record when work is actually due without pretending that the due
date is the day they intend to work on it. Adding or changing a due date is an
occasional task-editing action; noticing due today or overdue work is a daily
review action.

Entry is the existing task inspector, a compact task action where appropriate,
and the optional fields in global Quick Add. Success means due information is
visible before it becomes urgent, changing it does not move the task between a
day, weekly Backlog, List, or Braindump, and Today shows each qualifying task
once.

## Existing journey and regression surface

Uredan currently has one date concept for execution placement: a task belongs to
one planned day, one weekly Backlog, or neither. The task calendar action moves
between those placements. Planned dates are stored as date-only values and use
the saved IANA timezone. The inspector independently saves title, notes,
planned minutes, and priority.

There is no due field, due time, overdue state, due-date smart view, or due
metadata on a task row. Reusing the placement calendar control for due dates
would make one icon perform two different jobs and risk moving work when the
user only meant to record a deadline.

The existing standard journeys take two actions for inline capture and two
actions for a placement move. Those counts must remain unchanged. Adjacent
regression surfaces are task-row density, planner remaining-minute totals,
calendar accessibility, inspector autosave, Today calculation, timezone
changes, rollover, duplicate smart-view membership, read-only entitlement,
optimistic rollback, and 375 px task details.

The current experience was inspected through planner and inspector code,
shared task and calendar components, Storybook stories, end-to-end tests, and
desktop and mobile visual baselines. No live authenticated Uredan account or
physical travel/DST test was available; deterministic timezone tests must
cover those transitions.

## Current pattern evidence

### Things

[Things' official scheduling guide](https://culturedcode.com/things/support/articles/2803579/)
was reviewed on 2026-07-29. It distinguishes the date work becomes actionable
from a deadline and presents both without requiring separate task records.
That separation maps to Uredan's planned date versus due date. Uredan should not
copy Things' native calendar layout or platform-specific reminders.

### Microsoft To Do

[Microsoft To Do's official due-date and reminder guide](https://support.microsoft.com/en-us/todo/add-due-dates-and-reminders-in-microsoft-to-do)
was reviewed on 2026-07-29. It exposes due dates as an optional task property
with quick relative choices and a calendar, separately from reminder
notifications. This supports a lightweight due-date picker and confirms that a
due time must not silently imply a notification.

### Todoist

[Todoist's official task guide](https://www.todoist.com/help/articles/introduction-to-tasks-080OAXric)
was reviewed on 2026-07-29. It lets dates coexist with project organization,
priority, duration, and completion. Uredan should borrow independent properties,
not its natural-language parser, recurrence, labels, or project hierarchy.

Official help material was used instead of live paid accounts. The evidence
supports the information model and progressive disclosure, not copied wording
or styling.

## Options and rejected alternatives

1. **Treat the planned date as the due date.** Rejected because planning work
   early would falsely move its deadline, while recording a deadline would
   overcommit the planner.
2. **Add a second calendar icon to every compact task row.** Rejected because
   two unlabeled date controls are difficult to distinguish and make dense
   planner columns noisier.
3. **Store one timestamp and derive its displayed date.** Rejected because DST
   or travel could shift the calendar date, conflicting with Uredan's date-only
   ownership rule.
4. **Add an independent Due field in the inspector and Quick Add, with quiet
   row metadata.** Selected. It reuses the shared Calendar and existing
   field-save behavior without changing placement controls or standard
   capture.

## Recommended integration and before/after steps

The inspector adds a labelled **Due** field after execution placement. Its
anchored picker contains short Today, Tomorrow, This weekend, and one-week
choices, the shared Calendar, and **Remove due date** when set. **This
weekend** means Sunday at the end of the current Monday–Sunday week in the
user's saved local date semantics. If that date duplicates another visible
shortcut, render it only once. Selecting a date commits immediately and keeps
the inspector open. An optional **Time** control appears only after a due date
exists. It uses a validated local wall-clock value and does not schedule a
notification.

Task rows expose one compact due-date control:

- when unset, show only the calendar icon;
- when set, add a short unambiguous date without a badge or chip;
- due-today and overdue dates use restrained semantic text color without a
  visible `Due` or `Overdue` prefix;
- the accessible name always includes the complete due state;
- an optional time follows the date without replacing its accessible label.

The inspector and applicable task-library group headings retain visible due
state wording. The compact row's calendar means deadline; desktop execution
placement uses drag and its keyboard equivalent, while mobile placement lives
under ellipsis. In a narrow row, the date stays in the action row or yields to
icon-only presentation before truncating the title.

Today includes overdue, due-today, and planned-today tasks once, using the ADR
group precedence. Rollover changes a past incomplete planned date but never a
due date. Completion preserves due fields for history; reopening recomputes
smart-view membership from the unchanged values.

Step counts:

| Journey                                   | Before | After |    Delta |
| ----------------------------------------- | -----: | ----: | -------: |
| Inline task capture                       |      2 |     2 |        0 |
| Move execution placement                  |      2 |     2 |        0 |
| Open task details                         |      1 |     1 |        0 |
| Set due date from an open inspector       |    N/A |     2 |      new |
| Set due date and time from open inspector |    N/A |     4 |      new |
| Remove due date from an open inspector    |    N/A |     2 |      new |
| Add a due date during global Quick Add    |    N/A |     2 | optional |

The optional Quick Add count is opening Due and choosing a date; it is not
part of the standard title-only capture path. Escape closes the innermost
calendar or time picker and returns focus to its trigger. A successful save
returns focus to that trigger; a failed save keeps the picker or field
available with the user's value and an inline retry.

## State, responsive, accessibility, and data contract

| Concern              | Required behavior                                                                                                                                   |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading              | Preserve the current task and inspector layout. Due metadata may use one stable text skeleton; never replace the inspector with a spinner.          |
| Empty                | Unset Due reads `Add due date`; no placeholder date is inferred from placement.                                                                     |
| Error                | Keep the last server value authoritative, retain the attempted local value for retry, announce what failed, and leave unrelated fields interactive. |
| Pending and disabled | Disable only the Due controls for that task while their mutation is pending. Explain read-only entitlement once at the surface level.               |
| Read-only            | Render due date/time and overdue state, but expose no editable picker or quick action.                                                              |
| Rollback             | A failed due edit restores only due fields and does not undo a newer title, List, placement, priority, duration, completion, or order change.       |
| Destructive          | Clearing a due date is reversible task editing, not destructive deletion; commit directly and offer Undo where the existing field pattern allows.   |
| Desktop              | Use the existing anchored popover and non-modal inspector; do not add a planner rail or dialog.                                                     |
| Mobile and touch     | The dedicated details view uses the same labelled field, shared Calendar, 44 px targets, and safe-area spacing without horizontal overflow.         |
| Keyboard and focus   | Calendar arrow-key behavior is unchanged. Popovers return focus to Due or Time; validation feedback is programmatically associated.                 |
| Reduced motion       | Picker and metadata changes are immediate; no countdown, pulse, or overdue animation is introduced.                                                 |
| Offline              | Show stored due values in the explicit read-only offline state and do not imply that edits are queued.                                              |

Store `due_date` as nullable `YYYY-MM-DD`. Store `due_time` as a nullable local
`HH:mm` value that is valid only when `due_date` is present. Due-today and
overdue membership compare dates in the user's persisted IANA timezone; time
does not make a task overdue partway through its due day.

The saved timezone owns the wall-clock interpretation. A DST transition or
confirmed timezone change preserves the displayed due date and due time rather
than converting them through UTC and shifting either value. ADR 0014 adds one
independent time-based reminder with server-owned timezone and delivery
semantics. A due time alone still does not create a reminder.

The server validates date and time formats, rejects time without date, derives
the owner from the validated session, and applies an explicit owner predicate.
Clearing a due date clears due time in the same owner-scoped mutation.
Placement, List membership, completion, and due changes remain independently
versioned for optimistic rollback.

Provider-neutral task create, update, list, and search operations expose the
same independent due fields and date semantics. Browser-only parsing or hidden
timezone conversion is not permitted.

## Verification plan

- Unit-test due validation, date labels, Today/Upcoming/Overdue membership,
  group de-duplication, This weekend across weekday and Sunday boundaries,
  completion/reopen, rollover independence, timezone changes, DST boundaries,
  clearing date/time, and isolated optimistic rollback.
- Integration-test owner-scoped due writes and queries, invalid formats,
  read-only rejection, concurrent independent field edits, and
  server-authoritative responses.
- Add Storybook interaction and accessibility coverage for unset, future, due
  today, overdue, date with time, picker keyboard use, pending, error,
  read-only, narrow viewport, long locale-independent labels, and reduced
  motion.
- End-to-end test setting, changing, and clearing Due on desktop and 375 px;
  placement and List preservation; Today de-duplication; browser timezone
  mismatch; focus return; read-only state; and failed-save recovery.
- Re-run existing title-only capture, placement picker, moves among day,
  Backlog, and no execution placement, rollover, completion, inspector
  autosave, remaining-minute totals, layout, accessibility, and cross-browser
  calendar journeys with no added standard-flow step.
