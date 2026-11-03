# Repeated-rollover coaching UX impact

Status: implementation gate

Reviewed: 2026-11-03

Issue: [#29](https://github.com/uredan-app/uredan/issues/29)

Related research: [Sunsama task workflows](./sunsama-task-workflows.md),
[task consolidation, backlog rollover, and completion history](./task-consolidation-backlog-rollover-and-completion-history-ux.md),
and [daily capacity and planning ritual](./daily-capacity-planning-ritual-ux.md).

## User outcome and frequency

Work that keeps carrying forward should get one calm, optional choice: keep it
today, give it another day, finish it, or return it to Braindump. The user is
the single planner owner. The suggestion is occasional by design. It appears at
most once per local day, only for a task that has carried forward at least
three times, and only while that task sits on Today. Success means the user
either acts in one press, or ignores or keeps it and is not asked about that
task again until it carries forward three more times.

Rollover itself does not change. Incomplete past work still rolls
automatically, transactionally, and idempotently to the saved-timezone Today,
and `rolloverCount` still increases by the number of crossed day and week
boundaries (`packages/db/src/repositories/profiles.ts`).

## Existing journey and regression surface

Traced in the current code (`planner-client.tsx`, `DayColumn`, `TaskCard`,
`TaskDayPicker`, and the planner e2e suites) on 2026-11-03:

1. Signing in, or crossing local midnight, runs rollover. Overdue incomplete
   tasks move to Today and their persisted `rolloverCount` increases.
2. Today's column shows the composer, calendar events, and the ordered tasks.
   `rolloverCount` is already carried through the replica, sync protocol,
   browser API, and MCP task projection. `TaskCard` shows it as a neutral
   "Rolled over N times" count, with no suggestion attached.
3. To defer a task, the user opens the card's day picker (one press, then a
   choice) or uses `move-tomorrow`/`move-next-week-backlog`. Completing takes one
   press on the checkbox. Returning to Braindump uses the day picker or a drag.

The standard flow, rollover, ordering, the day picker, completion
celebration, the Plan ritual, and drag-and-drop must not change. The adjacent
regression surface is the Today column content order, the empty-state
condition, mobile day swipe, quick-link filtering, and focus fallback after a
move.

## Current pattern evidence

Reviewed 2026-11-03 from primary help material. The live product UIs were not
signed into for this review.

- **Sunsama:**
  [Task rollover: the basics](https://help.sunsama.com/docs/task-rollover-and-recurring-tasks-the-basics).
  Incomplete tasks roll automatically at midnight. Tasks that roll over
  "multiple consecutive days" move automatically to an archive, with a
  user-adjustable threshold. Archived tasks stay there until the user moves,
  completes, or deletes them. The accepted
  [Sunsama task workflows](./sunsama-task-workflows.md) research also records
  Sunsama's recommendation to return repeatedly rolled work to the backlog. The
  useful lesson is that a repeated-rollover threshold is a meaningful signal.
  The rejected lesson is the automatic move: it relocates work without the
  user's decision.
- **Todoist:**
  [Plan your day with the Today view](https://www.todoist.com/help/articles/plan-your-day-with-the-today-view-UVUXaiSs).
  Overdue work is gathered in Today, and the user postpones it by dragging to
  the end of Today or by rescheduling to later in the week. There is no prompt
  for repeatedly postponed work. The useful lesson is that deferral stays at
  the point of use and is reversible. The gap is that nothing distinguishes
  chronically deferred work from a single slip.

Neither product interrupts the user with a modal for this. Uredan takes
Sunsama's threshold signal, keeps Todoist's point-of-use deferral, and never
moves work automatically.

## Options and rejected alternatives

1. **Inline notice in Today's column, one per day (chosen).** This is a small
   non-modal region below the composer that names one task and offers the four
   choices. It adds no step, because ignoring it costs nothing. It is
   discoverable where the task already lives and it works identically on
   desktop and mobile.
2. **Per-card badge or row inside `TaskCard`.** Rejected. It adds density to
   every rolled card, repeats across several tasks, and conflicts with the
   accepted compact task-card resting state. It also touches the most contended
   shared component.
3. **Toast after rollover.** Rejected. It is transient, it hides choices behind
   a timer, it competes with sync and undo toasts, and it fails users who open
   the app later.
4. **Step in the Plan ritual.** Rejected for this issue. ADR 0041 keeps the
   ritual optional without a Planner-entry step. Adding a mandatory review would
   be a recurring step that needs an ADR. The ritual's existing rolled-work
   review remains unchanged.
5. **Automatic return to Braindump after N rollovers (Sunsama archive).**
   Rejected by the issue and the brand guide. It moves work without consent.
6. **Server-persisted dismissal.** Rejected for now. A dismissal is a
   presentation acknowledgement, not task state. Persisting it would add a
   column, an expand-only migration, a replica and sync-protocol field, and a
   new versioned MCP capability, all for a hint. MCP clients already receive
   `rolloverCount` and can perform every offered action through existing tools.

## Recommended integration and before/after steps

**Threshold.** A task is eligible when all of these hold:

- it is planned on the saved-timezone Today and visible under the active
  quick-link filter;
- it is incomplete, not in Trash, and not a checklist child;
- its `rolloverCount` is at least **3** (`ROLLOVER_COACHING_THRESHOLD`).

At most one suggestion is shown. The candidate is the eligible task with the
highest `rolloverCount`, with ties broken by Today's order.

**Dismissal and rate limiting.** Every resolution (Keep today, Reschedule,
Complete, Move to Braindump) records an acknowledgement of the task's
`rolloverCount` at that moment and the local day it happened. Then:

- no further suggestion, for any task, appears until the next saved-timezone
  day;
- the same task becomes eligible again only after it carries forward **3
  more** times (`rolloverCount >= acknowledged + 3`).

The record therefore survives a reschedule that lands the task on Today again
without new rollovers.

**Persistence.** Acknowledgements are device-local presentation state in
`localStorage` under `uredan:planner:rollover-coaching:v1:<owner>`. They follow
the precedent of the dismissible alpha notice, quick links, and Braindump
visibility. Each entry holds only opaque task IDs and integer counts, with no
titles or notes. The store is bounded to the 100 most recent entries. If
storage is unavailable, acknowledgement lasts only for the session. Another
device may show the same suggestion once more, which is the accepted trade-off
for avoiding new owner data.

**Actions.** Each choice calls an existing authoritative mutation path. The
notice never moves, completes, or deletes a task by itself.

| Choice            | Path                                                                  |
| ----------------- | --------------------------------------------------------------------- |
| Keep today        | No task mutation; records the acknowledgement                         |
| Reschedule        | `TaskDayPicker` with the planner's day options → `moveTaskToGroup`    |
| Complete          | `toggleTask` (replica or canonical, with celebration and undo intact) |
| Move to Braindump | `moveTaskToGroup(task, null)`                                         |

**Before/after steps.** The standard planning flow is unchanged (delta 0).
Deferring or completing the suggested task still takes one press from the
notice, the same as from the card. Ignoring the notice requires no action.

**Copy.** The copy is nonjudgmental, has no count, and neither blames nor
uses words like "overdue":

- Heading: "Still a fit for today?"
- Body: "“{title}” has carried forward a few times. Keep it here, or give it a
  place that fits better."
- Actions: "Keep today", "Reschedule", "Complete", "Move to Braindump".
- Failure: "That didn’t save. Your task is unchanged."

Unit tests forbid "overdue", "late", "behind", "again", "fail", "procrastin",
and "should".

## State, responsive, accessibility, and data contract

- **Entry:** the notice is a labelled `section` region before calendar events
  and the task list in Today's column. It does not take focus on appearance.
- **Completion and focus return:**
  - Keep and Complete return focus to the task card's details control in
    Today. Complete falls back to Today's first control.
  - Reschedule and Move to Braindump reuse `moveTaskToGroup`'s Today
    fallback focus and its live announcement.
  - The day picker returns focus to Reschedule when it is cancelled.
- **Cancellation:** Escape closes the day picker. Ignoring the notice keeps
  everything unchanged.
- **Loading and pending:** while an action is pending, every notice control is
  disabled and the region is `aria-busy`.
- **Error and rollback:** if the action is rejected, an inline error appears,
  the notice stays, and nothing is acknowledged. Existing optimistic rollback
  in `toggleTask` and `moveTaskToGroup` restores the task.
- **Disabled:** when placement controls are temporarily unavailable, actions
  are disabled with the reason given in text.
- **Read-only (expired access, lease, or replica write lock):** no suggestion
  is shown, because none of its actions are available.
- **Empty:** no eligible task means no notice and no layout change.
- **Offline:** the same as the existing day picker and completion. Replica
  mutations queue offline.
- **Responsive:** a two-column action grid fits the 18 rem desktop column and
  a 375 px phone. Touch targets are 44 px below `md` and 32 px at `md` and up.
  The same component appears on the mobile selected day when it is Today.
- **Keyboard:** natural tab order (Keep, Reschedule, Complete, Move to
  Braindump). Enter and Space activate controls. The popover traps focus while
  open.
- **Reduced motion:** the notice uses no entrance animation. The only motion
  is the shared spinner, which already stops under `motion-reduce`.
- **Data:** no schema, migration, capability, or environment change. Ownership
  and entitlement stay server-enforced through the existing mutation paths.

## Verification plan

- Unit-test the selection rules: the threshold boundary, completed, trashed,
  child, and non-Today tasks, highest-count choice, read-only, the
  acknowledgement re-eligibility interval, the one-per-day limit, a
  timezone-derived day boundary, bounded storage, and malformed storage.
- Unit-test the forbidden-word copy guard.
- Add Storybook stories with interaction tests for the default state, Keep
  focus and callback, the Reschedule day picker, an action failure that keeps
  the notice, disabled, pending, 375 px, and reduced motion. Add the
  `DayColumn` story with a notice.
- Regress the existing planner e2e suites. Demo data has a maximum
  `rolloverCount` of 1, so the notice does not appear there and they should be
  unchanged.
- Run the root gates: format, architecture, env, MCP, recovery, lint,
  typecheck, unit tests, and the Storybook build and test.
