# Offline checklist operations UX impact

Status: design gate for the 2026-11-08 amendment, accepted 2026-11-28, to
[ADR 0034](../adr/0034-canonical-checklist-tasks-and-expandable-cards.md)

Reviewed: 2026-11-08

Backlog items: LF-16 and LF-17.

## User outcome and frequency

Offline, an owner can work with checklists as they do online:

- add checklist items;
- reorder them;
- remove one and undo the removal;
- split a task's estimate into two tasks;
- group selected tasks as a checklist.

Completing, renaming, and editing a linked child already works offline,
because each child is an ordinary task. Adding and checking items is
daily work. Splitting and grouping are occasional planning actions.

Success has two parts. None of these controls is disabled only because the
device is offline. And no checklist command ever writes to a task the replica
does not hold, which today can drop a change with "Task not found".

## Existing journey and regression surface

Traced in code on 2026-11-08. The app was not run for this design; mock auth
does not exercise `/api/sync` (LF-40).

- **Checklist commands.** The expanded parent card and task details share
  them. Each is one request to the checklist route, carrying the parent version,
  an item count for add and restore, and an index for reorder. All are disabled
  offline. The details panel falls back to the cached children for reading.
- **Removing a child** moves it to Trash. Its Undo restores and relinks it
  within the undo window.
- **Split** follows **task details → Split task → review two durations →
  Split** (ADR 0036). It is disabled offline.
- **Group as checklist** comes from multi-select in Planner and Tasks, through
  the context menu or the bulk bar. It is disabled offline.
- **Reaching a child before the replica holds it.** A child that the canonical
  route just created can be visible before the next pull brings it into the
  replica. Planner guards some paths with `replicaHasTask`; others write
  without the check.

Adjacent journeys that must not regress:

- the expand/collapse disclosure and its `aria-expanded` state;
- child-card controls that reuse ordinary card anatomy;
- the reorder handle with pointer, touch, and keyboard, and Move up/down;
- the parent List cascade;
- scheduled children appearing in Planner days;
- legacy title-only items and their promotion;
- Duplicate's checklist warning (LF-10);
- conflict Review.

## Current pattern evidence

The interaction is the accepted one in
[Checklist task cards UX](./checklist-task-cards-ux.md),
[Checklist task continuity UX](./checklist-task-continuity-ux.md), and, for
Split, [Planner and task library flow refinements](./planner-task-library-flow-refinements-ux.md).
Grouping's multi-select entry is in
[Task context menu and multi-select UX](./task-context-menu-multi-select-ux.md).
The offline treatment is the accepted pattern in
[offline sync UX](./offline-sync-ux.md). The 2026-11-08 revalidation of Todoist
and Linear documentation found nothing about checklist or subtask behavior
offline beyond general local completion. This changes availability only, so
further research would not change it.

## Options and rejected alternatives

- **Selected:** one semantic mutation per operation, applied atomically by the
  server. Grouping is all-or-nothing. Legacy promotion and conversion stay
  online.
- **Rejected: replay the existing index and count commands offline.** One
  concurrent add elsewhere turns every queued add and reorder into a conflict.
- **Rejected: decompose grouping into many task mutations.** A partial failure
  would leave some sources moved into a parent and others not, which the
  owner never asked for.
- **Alternative kept for acceptance: keep grouping online.** It checks up to
  100 tasks. The recommendation instead matches bulk List and label changes,
  which already work offline.
- **Rejected: hide checklist controls offline.** It hides capability and
  invites a different mental model offline.

## Recommended integration and before/after steps

| Journey                   | Before (offline) | After                                                    | Step delta                |
| ------------------------- | ---------------- | -------------------------------------------------------- | ------------------------- |
| Add checklist items       | Disabled         | Type and press Enter, as online                          | from unavailable to 1     |
| Reorder children          | Disabled         | The same handle, keyboard, or Move up/down               | from unavailable to 1     |
| Remove a child, then Undo | Disabled         | Remove; Undo in the toast                                | from unavailable to 1     |
| Split task                | Disabled         | Details, Split task, review, Split                       | from unavailable to 4     |
| Group as checklist        | Disabled         | The same multi-select steps as online                    | from unavailable, 0 extra |
| Promote legacy items      | Not possible     | Still needs a connection; runs automatically when online | 0                         |

Online step counts are unchanged.

## State, responsive, accessibility, and data contract

- **Offline.** The controls are enabled once the server has advertised their
  mutation kind. The four item kinds (add, reorder, remove, restore) count as
  one: the checklist reads its items from the replica only while all four are
  advertised, so with a subset every item command keeps its online path, online
  and offline. New children appear inside the expanded parent at once and
  count toward its progress. A grouped parent appears where the shared placement
  was, and its sources move inside it.
- **Legacy items.** Offline, a legacy title-only item is shown read-only, and
  the section reads "Connect to the internet to change items created before
  task cards." Promotion runs on the next online open.
- **Shared checklist primitive.** `TaskChecklist` (`@uredan/ui`) carries this
  state through `savesOffline`, which the details panel passes only while all
  four checklist kinds would queue. Offline with it:
  - add, the reorder handle, Move up and down, Delete, and Undo stay enabled for
    linked items;
  - a legacy row never moves on its own: its handle, its actions (Convert
    included), and Upgrade stay disabled;
  - a linked item may still move past a legacy row, by handle, keyboard, or
    Move up and down alike, because a legacy row stays a drop target;
  - an Undo that restores through the online route, such as one for an item
    deleted before the checklist saved on this device, stays disabled
    (`undoNeedsConnection`), and the Undo row reads "Connect to the internet to
    undo.", which also describes the button;
  - when legacy rows exist, the section reads "Connect to the internet to
    change items created before task cards." instead of "Connect to the
    internet to change checklist items."; without legacy rows it shows
    neither.

  Without `savesOffline`, the offline state is unchanged. Stories:
  `OfflineSavesOnDevice`, `OfflineSavesOnDeviceWithLegacyItems`,
  `OfflineSavesOnDeviceKeyboardReorder`, `OfflineSavesOnDeviceTaskCards`,
  `OfflineSavesOnDeviceNarrow`, and `OfflineUndoNeedsConnection`.

- **Split.** Task details keeps **Split task** enabled offline only while the
  server advertises `split-duration` and the replica holds the task. The same
  dialog then saves both tasks on this device: the source keeps the reviewed
  estimate, and the copy appears directly after it with the source's details,
  labels, and the fixed start after its remaining time. Otherwise, offline,
  **Split task** stays focusable and says why, as the Status picker (#846) and
  the checklist's Undo do: "Connect to the internet to split this task."
  describes the button, and opening it by touch or keyboard shows the dialog
  with that line in its description and every choice disabled. Online, the
  split goes to the server as before. Read-only, completed, checklist-item, and
  calendar tasks stay disabled with no connection reason, as online.
- **Group as checklist.** Multi-select keeps **Group as checklist** enabled
  offline in Planner and Tasks while the server advertises
  `group-as-checklist`. The same dialog then saves the parent and moves every
  source inside it on this device, all or nothing, planned as the server plans
  it. A source the replica does not hold shows "This change needs a
  connection." in the dialog, and a source grouping refuses shows the server's
  message, each changing nothing.
- **An unadvertised kind.** Online, every command keeps today's online path,
  including how that path waits for the task's queued changes. Offline, the
  control stays disabled, except **Split task**, which says why, as above,
  and **Group as checklist** in the Planner and Tasks selection menu, which
  shows "Connect to the internet to group these tasks." under its label and
  as its accessible description. Base UI keeps a disabled menu item
  focusable, so arrowing to it announces the reason; Enter and the pointer do
  nothing. Read-only selections, or one with a checklist task, stay plainly
  disabled: connecting would not enable them. Both pages pass the selection to
  `groupMenuState`, which holds that rule.
- **A task the replica does not hold.** While online, the command pulls first.
  While offline, it shows "needs a connection" and changes nothing.
- **Conflict.** Review shows one item per operation:
  - for a group, Review reads which fields of the selected tasks changed, since
    the parent was never created and the server returns no task. When a selected
    task only moved to another List or day, it says so, then compares where the
    tasks are now with where the owner grouped them. If they no longer share the
    day or List they shared, it adds "These tasks are no longer on the same day,
    so they can't be grouped again." (or "in the same List", or both) and offers
    **Discard** only: grouping them would pull a task out of where another
    device put it, which the owner never chose. When they shared no List, the
    reason reads "no longer all without a List"; when they shared no day, "no
    longer all in Braindump". If they moved together, it names where the
    checklist goes, such as "Group again puts the checklist in “Errands”,
    planned for tomorrow.", as Review names a checklist-add's change, and offers
    **Group again** and **Discard**. Days and backlogs read as Planner labels
    them, against the owner's today in their timezone: "today", "tomorrow",
    "Wednesday, August 12" (with the year only when it differs), "this week’s
    backlog", "next week’s backlog", or "the backlog for the week of August 17".
    Grouping takes every source off its own day, and out of its List unless
    they all share one. When another device moved a source to a new List or
    day since, Group again takes it out of that too, and the line names it:
    "…, and takes “Pay rent” out of “Home”." The owner grouped tasks from
    different Lists or days knowing they would leave them, so Group again
    stays offered; treating such a source as apart was rejected because it
    would refuse a regroup that differs from the owner's own only in a place
    the line now names. If they are back where they were, it adds "Group again
    groups the same tasks as they are now.". Group again
    groups the same tasks, in the same order, under the same title, where this
    device shows them now. When a selected task was deleted
    or moved to Trash, Review says "A selected task was deleted or moved to
    Trash on another device, so the group can't include every task."; when a
    grouping rule now refuses one, such as a task that became recurring, it
    shows that rule's message. Both offer **Discard** only: Group again never
    groups fewer tasks than the owner chose, and it checks the same on this
    device before it queues;
  - for a split, Review reads the task as the server has it now: a split rule
    it breaks gives that rule's message, such as "A completed task cannot be
    split.", else "This task's planned time changed on another device, so the
    split no longer fits it.", with **Discard** only. The owner chose both
    durations against the estimate they saw, so neither Retry nor a second
    split keeps their choice. The task already shows as the server has it, with
    no copy, and Discard removes the split from Review. A task removed on
    another device keeps the general
    "This task was removed on another device." wording;
  - for an item's **Undo**, "This item was deleted forever on another device,
    so Undo can't put it back." when the child was deleted forever, else "This
    item or its checklist changed on another device, so Undo can't put it
    back.", with **Discard** only: no rebuild puts the item back as it was.
    Discard leaves the item off the checklist. Its child is not in Trash: either
    conflict means it was deleted for good or lives elsewhere now;
  - for added items, "The checklist changed on another device.", with **Try my
    change again**, which adds the same items between the same neighbours under
    the parent as it is now, where a first sync of the change would place them.
    When both neighbours are gone, Review says Retry adds them at the end. When
    the parent now breaks a rule, such as becoming recurring, Review shows that
    rule's message and offers only **Discard**, because Retry never adds fewer
    items than the owner did. When the checklist already has them, Retry clears
    the change;
  - for a moved item, "The checklist changed on another device.", with **Try my
    change again**, which moves the same item between the same neighbours under
    the parent as it is now. When both neighbours are gone, Review says Retry
    moves it to the end. No rule refuses a move, so Retry is always offered.
    When the item left the checklist, Review says there is nothing to move.
    When it already sits where the move puts it, Review names the neighbour
    that places it ("already follows “A”", or "already comes before “B”" once
    the item before it is gone) or says it is already first or last, because
    another order can satisfy the same neighbours. Retry then clears the change;
  - for a removed item, "The checklist changed on another device. Retry removes
    the item and moves it to Trash.", with **Try my change again**, which
    removes the same item under the parent as it is now. No rule refuses a
    removal, so Retry is always offered. When the item already left the
    checklist, Review says there is nothing to remove, and Retry clears the
    change. A removal that Retry sends shows no **Undo**, because the item's
    panel did not make it; its child is restored from Trash instead.

  Server state is shown on the cards after the pull.

- **Error.** A local write failure rolls back the whole operation's projection,
  and the existing storage notice appears.
- **Read-only.** Entitlement read-only disables these commands as today.
- **Destructive.** Removing a child stays recoverable through Trash and Undo.
  A removal sent by Review's Retry offers no Undo, and stays recoverable
  through Trash. Nothing new is permanent, except what a deleted unsynced
  capture made, below.
- **Deleting an unsynced capture.** Deleting a device-local capture from
  Quick Add's offline captures discards every change queued for it, as before,
  and any of its own changes in Set aside, which could never sync without it.
  A split copy or checklist children made from it offline exist only through
  those changes, so they are removed with it, and Quick Add's Undo restores
  only the capture. If another change still uses the capture or one of those
  tasks, such as a group that includes the capture or an edit to the split
  copy, nothing is deleted and no Undo is offered. Quick Add's alert reads
  "Another queued change uses this capture or a task made from it. Delete it
  after it syncs." for a queued change, or "A change set aside in Review uses
  this capture or a task made from it. Restore that change, then delete this
  capture after it syncs." for one set aside, because Restore would otherwise
  return it to the queue pointing at a deleted task. That alert is fixed above
  the mobile navigation, outside the captures popover, and wraps instead of
  truncating, so the whole reason stays readable at 375 px.
- **Keyboard, touch, focus.** Unchanged. Focus after adding, Undo, Group, and
  Split follows the online behavior exactly; the offline path only changes
  where the result is saved. Offline, a **Split task** that needs a connection
  stays in the tab order so keyboard and screen-reader users reach its reason;
  Cancel or Escape closes its dialog and returns focus to it, as online.
- **Narrow viewport and reduced motion.** No layout change. Expansion animation
  follows the existing reduced-motion rule.
- **Data.** The server applies each operation in one owner-locked transaction
  at one revision. Its result is authoritative. The replica uses the same rules
  through a shared pure module.

## Verification plan

- **Unit:** materialization of each operation; List inheritance and cascade;
  placement transfer; split adjacency and fixed start; local Undo cancel;
  `affectedTaskIds` ordering; refusing to write to a task that is not in the
  replica; deleting an unsynced capture after each kind, and its refusal, with
  the refusal shown in Quick Add's alert; every kind of the family has a
  projection, a command, and, before it is turned on, a Retry rebuilder; each
  rebuilder queues the change again over the server's parent, keeps it for
  Discard when a rule now refuses it, and Review offers Retry exactly when it
  queues or clears the change; a Discard-only kind keeps its conflict on Retry,
  and the conflict shows the server's state, which Discard keeps, also after a
  reload; Group again queues the same tasks over their current List and
  placement, and keeps the conflict when a source is gone, now refused, or no
  longer shares the day or List the sources shared; Review offers Group again
  exactly when it queues, names the destination with Planner's day labels when
  it moved, and names each task it takes out of a List or day another device
  moved it to.
- **Page clients:** Planner and Tasks split through task details, advertised
  online and offline (saved on this device), and unadvertised online (the
  server route) and offline (refused, nothing changed). Task details says why
  an offline split needs a connection, on the button and in the dialog, with
  every choice disabled. Planner and Tasks group
  two selected tasks, advertised online and offline (saved on this device) and
  with a source the rules refuse (its message in the dialog, nothing changed),
  and unadvertised online (the server route) and offline (refused in Planner,
  disabled in Tasks; in both, the selection menu's **Group as checklist** says
  it needs a connection, but not for a selection with a checklist task). The
  real Planner card's menu shows the reason only when the connection is all
  that stops grouping. Storybook covers the menu item with and without the
  reason, keyboard focus on it while disabled, and the accessibility check.
- **Server integration:** each conflict rule; group all-or-nothing when one
  source changed its List, placement, or recurrence, or was trashed; split with
  a changed estimate, a completed source, or a source deleted forever, and a
  resent split that makes no second copy; add overflow at 100; `checklists.apply_v3`,
  `tasks.split_duration_v2`, and `tasks.group_as_checklist_v4` browser and MCP
  contract parity.
- **Playwright, one worker, live client** (`e2e/planner/offline-checklist-operations.spec.ts`):
  offline, add three items, reorder one (by keyboard at 1280 px, with Move up
  at 375 px touch), remove one and Undo, split a task, and group two tasks;
  delete a split unsynced capture, and see the refused delete of a capture a
  queued group uses. Reconnect with uploads refused (503), reload, and check
  this device still shows every change; then let the upload through and check
  the server state, and reload once more to check the settled rows. Group and
  the refused delete run at 1280 px only, because selecting several tasks needs
  a fine pointer. The page runs the live replica (an init script switches the
  client props, which works under both `next dev`, the smoke's server, and
  `next start`) against a fake `/api/sync`: it advertises the six kinds only in its
  own responses (no environment change), parses every upload with the server's
  request and mutation schemas, and answers with increasing revisions and no
  rows, so each change settles through the replica's own fold. "Server state"
  is that upload log, in order, with each payload checked, plus the 40
  PostgreSQL cases in `checklist-capabilities.integration.test.ts`, which cover
  how the real server applies them. It runs in the Chromium smoke on every pull
  request, at 375 and 1280 px; WebKit runs locally and in the full suite.
- **Regression:** checklist card Storybook interactions, Planner scheduled
  children, the List cascade, Duplicate with a checklist, and the conflict
  Review suites.

## Amendment 2026-12-14: reminder and repeat summaries in task details

### User outcome and frequency

Track D. Task details show a task's reminder and repeat status offline, from
what this device already holds, while every change still needs a connection
(ADR 0055).

Before this, the panel skipped its two reads offline and fell back to its
empty states. A task with a reminder read "No reminder set", and a repeating
task read "Does not repeat". That broke the reminder brief's Offline rule,
"Existing reminders are readable". The card's Repeat popover, which Tasks and
Planner open offline too, showed a disabled editor with the default "Daily"
rule.

The fix applies every time task details open offline. It also replaces
"Loading reminder…" and "Loading recurrence…" while the reads are on their way
online.

### Existing journey and regression surface

Traced in code on 2026-12-14 at `e44993ca`. The local planner runs the panel in
mock mode, which this change leaves alone. So the live path was verified with
component tests against the real controls and with Storybook in a real
browser.

Today, once the task is ready, task details read
`/api/task-system/tasks/{id}/reminder` and
`/api/task-system/recurrence?taskId=`. The reminder and repeat controls then
show the result and its actions. Offline, the load effect skips both reads.

Must not regress:

- online loading, editing, and Undo;
- mock mode;
- read-only;
- the card's Repeat popover in Planner and Tasks;
- reconnect;
- the panel's checklist and Labels sections.

### Current pattern evidence

No new pattern. The view follows the accepted Offline rows of the reminder and
recurring-task briefs. The disabled-but-focusable control with its reason is
the pattern from the offline status and List label assignment brief.

### Options and rejected alternatives

- **Keep the empty states offline.** Rejected: they say a task has no reminder
  or does not repeat when it does.
- **Keep the last full read on the device.** Rejected: it adds a second copy of
  server records outside the replica, which no sync keeps fresh. The
  projection already holds what a summary needs.
- **Allow changes from the projection before the read.** Rejected: every change
  needs the reminder's or series' ID and version, which the projection lacks,
  and an edit needs the series' rule.
- **Project the rule, IDs, and versions.** Rejected for now: it changes the
  sync protocol, and the summary needs none of them.

### Decision

- **When it shows.** In live mode, until the panel has read that task's
  reminder or series: offline, while a read is on its way, and after a failed
  read. Once a read lands, the full control replaces the summary in place.
- **Reminder.**
  - Shown: "{date} at {time} ({zone})" from the projected reminder, in the full
    control's format. It adds " · Suspended" for a suspended reminder, and
    " · Paused" for a scheduled reminder while read-only.
  - With no projected reminder, it says "No upcoming reminder". Delivered,
    expired, and dismissed reminders are not projected, so "No reminder set"
    could be false.
  - Hidden: the "· N minutes before due" schedule; the delivered, expired, and
    dismissed states and their notes; the delivery notes; Snooze, Dismiss, and
    Undo.
- **Repeat.**
  - Shown: "Repeats · One task at a time" while active, "Repeats · Paused"
    while paused, and "Does not repeat" otherwise.
  - Hidden: the rule (pattern, interval, end, and anchor); Skip, Pause,
    Resume, and Stop; Update defaults; the future dates and template defaults;
    and Undo.
- **Editing waits for a successful read.** **Edit reminder** or **Add
  reminder**, and **Edit repeat** or **Add repeat**, stay in place, disabled
  but focusable.
  - Offline, each one is described by a visible reason: "Connect to the
    internet to create or change a reminder." and "Connect to the internet to
    change recurrence."
  - Before this, a failed read left **Add** enabled even when the task had a
    reminder or series the panel never read.
- **Recovery.** After a failed read, **Try again** reads that section again,
  and the control becomes editable when the read lands. Reconnecting and
  reopening the details also read again.
- **The card's Repeat popover** keeps its editor closed until the series is
  read. Online, the editor opens on the series it read.
- **Steps.** Unchanged: no new control, modal, or step.

### State, responsive, accessibility, and data contract

- **Offline.** The summary, and a disabled but focusable Edit or Add, described
  by the visible reason.
- **Reading.** The section is `aria-busy`, with no reason. When the read lands,
  the full control replaces the summary in place, and focus stays on Edit.
- **Failed read.**
  - The error shows as an alert and describes Edit.
  - **Try again** reads only that section. Focus moves to Edit while it reads.
  - Offline, Try again is hidden, because the reason says what to do.
- **Read-only.** The summary with its existing labels; the control stays
  disabled.
- **Narrow and touch.** The same rows. The reason wraps under the summary with
  no horizontal scroll at 375 px.
- **Live production change.** Editing now waits for a successful read, and the
  card's Repeat popover no longer opens its editor offline. Both take effect
  for every live owner when this ships, with no switch.
- **Data.** No new kind, schema, migration, or MCP capability. The view reads
  the projected task's `reminder` and `recurrenceStatus`. The worker is
  unchanged: at `e44993ca` it measured 405,776 raw and 116,466 gzip bytes with
  and without this change.

### Verification

- **Component tests** (`task-advanced-properties-summaries.test.tsx`), rendered
  through the real controls:
  - offline, both summaries show with their reasons, and nothing is read;
  - with nothing projected, "No upcoming reminder" and "Does not repeat";
  - offline, the summaries follow the projection as it changes;
  - online, each summary shows until its read lands, then the full control
    replaces it in place with focus kept;
  - a failed reminder or repeat read, then **Try again**, then editable;
  - reconnecting reads again;
  - the card's repeat editor stays closed offline, and online opens on the
    series it read, not the default;
  - mock mode is unchanged.
- **Storybook interaction tests**, with the accessibility checks set to fail on
  errors: the offline, paused, suspended, nothing-projected, while-reading,
  failed-read-then-Try-again, failed-read-offline, card-popover, and 375 px
  summaries.
- **Revert checks.** Reverting each fix fails at least one test: the in-place
  key, either summary, Try again, the draft reset, marking a read, gating the
  editor, keeping Edit focusable, and moving focus after Try again.

### Known gap

A read that fails for good, such as a 403 or 404, keeps **Edit** and **Add**
disabled with **Try again** offered, and each try fails the same way. Before
this change, a failed read left **Add** enabled. Review accepted this as a low
gap on 2026-12-14. Reopening the details or reconnecting still reads again.

## Amendment 2026-12-19: Undo cancels an unsent removal on this device

### User outcome and journey

Track D. ADR 0034's amendment says Undo of a removed checklist item "cancels
it locally while it is unsent", and this brief's unit plan lists a local Undo
cancel. Until now, Undo of a removal saved on this device always queued
`checklist-restore`. Remove plus Undo before a sync uploaded both changes: the
child went to the server's Trash and came back, and if the restore then
conflicted, it stayed there.

The journey is unchanged: **task details → item's More actions → Delete →
Undo** in the Undo row. Traced in code on 2026-12-19 at `800188f5`.

### Decision

- **Cancel while unsent.** Undo first asks the replica to cancel the removal it
  queued. The cancel drops the `checklist-remove` and rebuilds the parent and
  child rows from their server rows and the rest of the queue, in one
  IndexedDB transaction. Nothing is uploaded, and the item comes back with its
  version unchanged. Other tabs reread both rows through the replica channel.
- **When it applies.** Only while the removal has no delivery attempt and is
  the newest queued change of the parent and the child, with no later change
  naming the child. The cancel runs under the sync lock and waits up to 10
  seconds for a sync in flight, as Trash's Undo does, then decides from what
  that sync left.
- **Otherwise.** Undo queues `checklist-restore`, exactly as before. That
  covers a removal that may have reached the server, a later change, a sync
  that held the lock too long, and a failed cancel.
- **Same for the user.** Both routes show the same Undo row, copy, focus, and
  result, and neither adds a step. Without a replica, Undo keeps the online
  route unchanged.
- **Data.** No new kind, schema, migration, or MCP capability. The cancel is a
  page's (`page-replica.ts`), so the Background Sync worker is unchanged: at
  `800188f5` it measured 406,437 raw and 116,529 gzip bytes with and without
  this change.

### Verification

- **Command tests** (`task-commands/checklist.test.ts`, the real replica):
  - an unsent removal is cancelled, with nothing queued or uploaded, also for
    an item added on this device;
  - each refusal restores through the queue instead: a delivery attempt, a later
    change of the parent, a later change of the child, a later change naming
    the child, and a failed cancel;
  - Undo waits for another tab's sync that did not send the removal, then
    cancels;
  - a sync that starts before Undo takes the lock and uploads the removal
    leaves Undo to restore after it;
  - another tab shows the rebuilt rows.
- **Panel tests:** Undo goes through the cancel-or-restore command, and both
  results show the same; without a replica, Undo uses the server route. With
  the real checklist, the cancel, the queued restore, and the server route
  keep the same focus and announcement: Undo announces nothing of its own, the
  polite region keeps "Deleted Pack.", and focus leaves with the Undo button.
  The 2026-12-20 amendment below replaces that focus and announcement.
- **Worker:** the metafile check keeps `page-replica.ts` and the checklist
  commands out of the worker.
- **Playwright** (Chromium and WebKit at 1280 and 375 px): offline, a remove
  and Undo uploads neither change, while a removal kept uploads
  `checklist-remove`. Back online with uploads refused, Undo of a removal
  already sent queues `checklist-restore`, and both upload after it.
- **Revert checks.** Reverting each part fails at least one test: trying the
  cancel at all (five command tests and the journey), the delivery-attempt
  check, the later-change checks for the rows and for naming the child, the
  sync lock, rebuilding a row only the queue holds, the peer notice, and the
  panel's use of the command.

## Amendment 2026-12-20: focus and announcement after checklist Undo

### User outcome and frequency

Keyboard and screen-reader users who delete a checklist item and choose
**Undo** keep their place: focus lands on the restored item, and the restore is
announced. This applies to every Undo of a checklist delete in task details, on
Planner and Tasks, on desktop and mobile. It succeeds when the next Tab
continues from the restored item and the polite status reads "Restored
“<title>”.".

### Existing journey and regression surface

The journey is unchanged: **task details → item's More actions → Delete →
Undo**. Traced on 2026-12-20 in `TaskChecklist`, the details panel, the
checklist stories, and the panel test that pinned the baseline, at `fcb8fb66`
(#926's head, on main `ede717fc`).

Baseline, the same on all three Undo routes (the cancel on this device, the
queued restore, and the server route):

- Delete announces "Deleted <title>." and focuses the first enabled control of
  the row that took the item's place, else **Add a task**.
- Undo's button leaves with its row, and focus falls to the page body. In
  Chromium it falls earlier: the panel marks the checklist pending while Undo
  saves, which disables the focused Undo button. The polite region keeps
  "Deleted <title>.", and nothing announces the restore.
- On the server route the panel reads each item's task details again after a
  change, so the restored task card first renders as a read-only loading card
  and is replaced once its details arrive.

Adjacent surface that must not change: Delete's focus, the composer's focus
after adding, Upgrade's focus, drag announcements, Undo's offline state and
reason (`undoNeedsConnection`), and the separate reminder and repeat Undo
controls.

### Current pattern evidence

Accepted Uredan research already covers this exact interaction, revalidated in
code on 2026-12-20:

- Planner's Trash Undo announces "Restored <title> from Trash." and focuses
  the restored task's first enabled control ("Undo returns focus to the
  restored task", [offline catalog and Trash](./offline-catalog-and-trash-ux.md)).
- A successful Undo returns focus through the existing task lifecycle
  ([action notifications](./action-notifications-ux.md)).
- Undo may focus the restored control only while the same task details remain
  open, and late callbacks never take focus
  ([Linear integration](./linear-integration-ux.md)).
- The checklist contract ([task checklists](./task-checklists-ux.md)) requires
  announced changes and exact focus; WCAG 2.2 success criteria 2.4.3 (Focus
  Order) and 4.1.3 (Status Messages) ask for the same.

This is focus return within an accepted pattern, not a new workflow, so a new
product survey would not change the decision.

### Options and rejected alternatives

1. **Chosen:** the checklist focuses the restored row's first enabled control,
   the same target Delete uses, and announces the restore politely. It needs no
   new control and serves every caller.
2. Focus **Add a task** or the place where the Undo row was: rejected, because
   it loses the item the user acted on.
3. Focus the row's list item (`tabIndex=-1`): it would survive a card being
   replaced, but Delete focuses controls, and a non-interactive focus target
   is a pattern Uredan does not use. Rejected.
4. Move focus from the details panel: rejected, because the checklist owns its
   focus and announcements for Delete, Add, and Upgrade, and the panel would
   have to reach into its DOM.
5. A notification or an assertive announcement: rejected. The change is
   user-initiated, and the polite region already exists.

### Decision

- **Success.** When `onUndo` resolves and the checklist is no longer pending,
  the item that came back is announced as "Restored “<title>”.", and its row's
  first enabled control takes focus: **Complete** on a loaded task card, else
  the reorder handle, the same rule as Delete. The restored item is the one
  whose ID was not shown when Undo was chosen, preferring the Undo row's title.
  If the row has no enabled control, **Add a task** takes focus.
- **A card replaced while its details load.** Focus stays with the restored
  row: when its focused control is replaced, as when the server route's loading
  card gives way to the loaded card, focus returns to the row's first enabled
  control. This hold ends as soon as focus moves out of the row or a pointer is
  pressed anywhere, so it never takes focus back from a deliberate move.
- **Failure.** When `onUndo` rejects, the Undo row and the error stay, the
  error's alert is read, nothing is announced as restored, and focus returns to
  **Undo** once it is enabled, or to **Add a task** if the row has gone.
- **No stolen focus.** Focus moves only when it was lost or is still on Undo.
  Focus the user took to another control while Undo saved, such as **Copy** or
  a control outside the checklist, stays there; the restore is still announced.
  An Undo saved on this device can wait up to 10 seconds for a sync in flight,
  so this case is realistic.
- **Step delta: zero.** No new control, copy besides the announcement,
  primitive, prop, data, schema, or MCP capability. `onUndo`'s documentation now
  says to resolve once the item is back in `items`, which the panel already
  does on every route.

### State, responsive, accessibility, and data contract

- **Keyboard and screen readers:** Enter or Space on Undo lands on the
  restored item, and Tab continues from there. The polite region announces the
  restore; a failure is read by the existing alert.
- **Touch and pointer:** the same result. Any pointer press ends the hold, so a
  tap elsewhere is never overridden.
- **Desktop and 375 px:** no layout change. **Reduced motion:** no motion added.
- **Pending and loading:** focus waits for the checklist to stop being pending,
  because disabled controls cannot take focus.
- **Offline:** Undo's disabled state and its reason are unchanged. An Undo that
  saves on this device behaves the same as online.
- **Read-only:** Undo is unavailable, as before. **Destructive and rollback:**
  Undo is the rollback; when it fails, it stays available.
- **Data:** unchanged. The server's result, or the replica's, remains the
  authority for what came back.

### Verification

- **Storybook** (Chromium, with the accessibility checks): the round-trip
  stories mark the checklist pending while Undo saves, as the panel does.
  - `UndoRestoresFocus`: Undo by keyboard focuses "Reorder Share the notes",
    the polite region reads "Restored “Share the notes”.", and Undo is gone.
  - `UndoKeepsFocusWhileDetailsLoad`: focus lands on the loading card's reorder
    handle, then on the loaded card's **Complete**.
  - `UndoFailureKeepsFocus`: the alert shows the error, focus returns to Undo,
    and the polite region still reads "Deleted Share the notes.".
  - `UndoKeepsFocusMovedAway`: during a 600 ms save, focus moved to **Copy**,
    and in a second round to a control outside the checklist, stays there after
    the restore.
  - `UndoHoldEndsWhenFocusMoves`: after the restore, focus moves to another
    card and completes it. Its control disables while that saves and focus
    drops to the page, and it is not pulled back to the restored row.
  - `UndoWaitsForPendingToClear`: Undo resolves while the checklist is still
    pending; focus waits for the controls and lands on the restored item.
- **Panel tests** with the real checklist: the cancel, the queued restore, and
  the server route each end on "Complete: Pack" in Pack's row and announce
  "Restored “Pack”."; the server route first focuses the loading card's
  "Reorder Pack". A failing Undo keeps Undo, its focus, and the error.
- **Revert checks:** without the Undo focus, the success and failure stories
  fail; without the hold, the details-load story and the server-route panel
  test fail. Each guard has a story that fails without it: the moved-away
  check (also its earlier, checklist-only form), the hold's release, and the
  wait for the checklist to stop being pending.
- **Playwright:** the offline checklist journey, which runs Undo by pointer on
  the cancel and queued-restore routes and then presses Escape, still passes
  in Chromium and WebKit at 1280 and 375 px. It does not assert focus.
- **Not covered:** a manual pass with a screen reader.
