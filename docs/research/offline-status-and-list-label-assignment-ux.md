# Offline status and List label assignment UX impact

Status: design gate for the 2026-11-08 amendments, accepted 2026-11-28, to
[ADR 0032](../adr/0032-task-status-workflows.md) and
[ADR 0026](../adr/0026-list-scoped-task-labels.md)

Reviewed: 2026-11-08

Backlog items: LF-13 and LF-14.

## User outcome and frequency

An owner can set a task's Status, and add or remove its List labels, without a
connection. That includes a task created offline. Quick Add with List labels
finishes as soon as the task is saved on the device. Both are frequent in Lists
that use Status or List labels: several times a day during triage.

Success has three parts:

- the Status picker and the List-label group are never disabled only because
  the device is offline;
- Quick Add never waits on the network;
- a concurrent change elsewhere never silently replaces the owner's choice.

## Existing journey and regression surface

Traced in code on 2026-11-08. The app was not run for this design; mock auth
does not exercise `/api/sync` (LF-40).

- **Status.** The compact property row and task details share one anchored
  Status picker (ADR 0032). It saves a discrete choice immediately and returns
  focus to its trigger. Offline it is disabled. Planner and Tasks both throw
  "Connect to the internet to change status." if reached, and the Planner
  context menu disables Status.
- **List labels.** The searchable Labels picker shows **Global labels**, then
  the current List's labels (ADR 0026). Offline the List group is disabled and
  creating a List label is blocked.
- **Quick Add with List labels.** The task is created locally. Then the client
  waits for the create acknowledgement, reads the server version, sends the
  List-label request, and syncs again. Offline the List labels are dropped or
  the capture fails. Route Quick Add filters List labels out.

Adjacent journeys that must not regress:

- Complete and Reopen, with recurrence and reminder cancellation;
- automatic Status assignment;
- global label assignment, including bulk Add label;
- moving a task between Lists, with dormant assignments;
- Quick Add focus and draft retention;
- conflict Review;
- read-only entitlement.

## Current pattern evidence

The interactions are the accepted ones in
[Task statuses UX](./task-statuses-ux.md) and
[List-scoped labels UX](./list-scoped-labels-ux.md). The offline treatment is
the accepted pattern in [offline sync UX](./offline-sync-ux.md) and
[offline Quick Add UX](./offline-quick-add-ux.md). Revalidated on 2026-11-08:
Todoist and Linear complete property edits locally and reconcile later (see
[offline catalog and Trash UX](./offline-catalog-and-trash-ux.md#current-pattern-evidence)).
Neither documents how a concurrent workflow-definition change is reconciled.
Uredan's explicit conflict rule follows ADR 0032's existing ban on silently
remapping workflow meaning. No new workflow is introduced, so further research
would not change the decision.

## Options and rejected alternatives

- **Selected:** enable the existing pickers offline through `set-status` and
  `set-list-labels`, with conflicts in Review.
- **Rejected: map a status to a same-named definition** when the catalog
  changed. It silently changes workflow meaning, which ADR 0032 forbids.
- **Rejected: conflict on any catalog version change.** Renaming "Doing" to "In
  progress" on another device would send every offline assignment to Review for
  a purely cosmetic change. ADR 0032 decision S1 records it as the alternative.
- **Rejected: widen `set-labels` to List labels.** It breaks the global-only
  contract and fails older servers.
- **Rejected: keep the Quick Add acknowledgement wait** and show progress. It
  still blocks offline and adds a round trip online.

## Recommended integration and before/after steps

| Journey                           | Before (offline)                                  | After                                    | Step delta                |
| --------------------------------- | ------------------------------------------------- | ---------------------------------------- | ------------------------- |
| Set Status                        | Picker disabled                                   | Status action, choose; the picker closes | from unavailable to 2     |
| Set Status on a task made offline | No picker                                         | Same two steps, from the cached catalog  | from unavailable to 2     |
| Add or remove a List label        | List group disabled                               | Labels action, checkbox                  | from unavailable to 2     |
| Create a List label inline        | Blocked                                           | Same inline form with **Only in _List_** | from unavailable, 0 extra |
| Quick Add with List labels        | Labels dropped or the capture fails; online waits | One Enter; done                          | 0, and no wait online     |

Online step counts are unchanged.

## State, responsive, accessibility, and data contract

- **Offline.** The pickers work once the server has advertised the mutation
  kind. They read the cached `status-catalog` and List-label catalog. A scope
  with Status disabled shows no Status, as today.
- **Before advertisement.** The current online behavior and disabled offline
  state remain.
- **Picker state (2026-12-12).** Each Status picker asks the same question the
  Status command does before it opens, so it says a choice needs a connection
  offline only when every choice would: before `set-status` is advertised, before
  the workflow for the task's List is cached, or while only the server can say
  which Status the task shows (after a queued List move or completion change,
  for a Status its workflow no longer has, or for an open task holding a
  Complete Status). A choice that depends on the Status chosen, reopening a
  recurring occurrence, still reports that it needs a connection when chosen.
  This applies to every Status entry point: the Planner and Tasks cards'
  pickers, their More actions and context menus, task details, and checklist
  tasks in details and in the cards' checklists. A menu acting on a selection
  needs a connection if any selected task does, since a bulk choice runs the
  Status command for each task. Online nothing changes.
- **The offline reason (2026-12-12).** A picker that needs a connection keeps
  its trigger available instead of disabling it, which hid the "Connect to the
  internet to change status." note inside the popover and gave the trigger no
  reason. As with the checklist's Undo (#824), the trigger is described by that
  reason through `aria-describedby`, and opening it shows the workflow with its
  choices disabled and the same note, on touch and keyboard alike. A read-only,
  loading, or pending picker is still disabled and gives no connection reason.
  Menus' Status submenus stay disabled offline, as their other unavailable
  entries are. Rejected: a tooltip on the disabled trigger, which a disabled
  button cannot be focused to read and touch cannot show; Base UI's
  `focusableWhenDisabled`, which 1.8.0 offers on `Button` but not on
  `PopoverTrigger`, and which, through a `Button` render, would still keep the
  disabled trigger from opening, so the workflow and its note stay hidden; and
  visible text on the card, which the card has no room for and which would
  repeat the offline banner. The note inside the popover is the popover's
  description (`PopoverDescription`), so opening it announces the reason
  (2026-12-12, after #846's review). Regression: the `TaskStatusPicker` Offline, OfflineField, and
  ReadOnlyOffline stories' interaction tests.
  Rejected: enabling the picker whenever `set-status` is advertised, which
  offers choices that then fail; and disabling single options, which the
  picker has no state for and which would hide the workflow's choices.
  Regression: the
  `statusChoiceNeedsConnection` cases, which also check the command agrees;
  both pages' "Status picker offline" characterization cases, which cover the
  Tasks menus and both pages' card checklists; the real Planner card's picker,
  More actions, and context menu (`planner-task-item-status.test.tsx`); the
  `useCachedStatusWorkflows` cases; and the task details and checklist task
  picker tests.
- **A capture's picker (2026-12-12).** The server attaches a task's Status
  options, so a task captured on this device showed no Status control until
  its create synced, although its choices were already queued like any other.
  While `set-status` is advertised, a capture's Status controls now take their
  options from the cached workflow for its List, with the Status the server
  will show: the open or Complete default where the workflow assigns by
  default, the Status it chose, or **Add status**. This applies to every
  Status entry point, and the card shows the same Status. A capture whose List
  has Statuses off or no cached workflow yet still shows no control, as
  before; one whose shown Status only the server can say keeps its row's
  Status and says a choice needs a connection offline. Online, a capture gets
  its control at once instead of after the next sync. Before `set-status` is
  advertised nothing changes. Rejected: writing the options into the capture's
  replica row, which would outlive a workflow edit or List move made before
  the create syncs; and keeping the control hidden until sync, which leaves a
  queued-capable choice unreachable for as long as the device is offline.
  A selection's Status submenu offers what every selected task's controls
  show, captures included, and choosing from it resolves each task the same
  way. It checks every selected task before changing any: when one has no
  such Status, or its choice needs a connection, nothing changes and the page
  says so ("That status is not available for every selected task, so nothing
  was changed."). Before, a selection containing a capture had no Status
  submenu; with the submenu, checking task by task would have changed the
  tasks before the first that could not take it. In live mode the check also
  applies the recurring rules from each task's own fields, as the command and
  the server do: a Complete status for an open recurring occurrence refuses
  the selection ("Recurring tasks are completed with their Complete action,
  so nothing was changed."), and reopening a completed occurrence offline
  needs a connection. A refusal no connection changes wins over one needing
  a connection. Mock mode leaves recurring tasks to its command, as before. A
  failed request, or a refusal only the server can make, still stops the
  selection at that task.
  Regression: the `statusPickerTask` and `selectionStatusChanges` cases; both
  pages' capture characterization cases (picker, choice queued, and on Tasks
  its More actions and context menus) and bulk cases (a selection of
  captures, a capture with a synced task, and a selection one task refuses,
  which changes nothing; an open recurring task chosen a Complete status, and
  on the Planner a completed one reopened offline, each changing nothing); the real Planner card's capture cases; and the task
  details and checklist task capture cases.
- **Completion coupling.** Choosing a Complete status completes the card at
  once, with the existing completion treatment. Reduced motion suppresses the
  celebration as today. Choosing a non-complete status on a completed task
  reopens it.
- **Conflict.** The card shows the server's Status or labels after the pull.
  Review shows the attempted value with a reason:
  - "Status changed on another device";
  - "This status no longer exists";
  - "This status now means something else", for a category change;
  - "The task moved to another List".

  Renames and colour changes never create Review items.

  Review offers Retry only where Retry can rebuild the change on this device
  (2026-12-13). Retry rebuilds a Status change against the cached workflow and
  the queued changes, so Review plans it the same way. Two reasons withhold
  Retry for now and say when it returns:
  - "Another change to this task is still waiting to sync. Retry is available
    once it has." After a queued List move or completion change only the
    server can say which Status the task shows, including for a recurring
    occurrence Retry would reopen. A `set-status` conflict does not hold that
    change, so it syncs and Retry appears. When that change waits for a
    create this review also lists, such as a List move into a List whose
    create conflicted, the reason names the create instead (2026-12-13):
    "Another change to this task is waiting for the new List “Errands”,
    which also needs review here. Retry is available once both have
    synced." Regression: the dialog case naming the List create, which also
    keeps the general wording once that conflict is not in the review.
  - "This device is still catching up with this task's statuses. Retry is
    available once it has." The server's workflow allows the change, but the
    cached one does not yet, or the replica cannot answer for it yet.

  Rejected: offering Retry from the server's workflow alone, which then failed
  with the generic error, or, for a reopen after a queued List move, sent a
  guessed Status that conflicted once more.

- **List-label choices (2026-12-13).** While `set-list-labels` is advertised
  and the label cache is served, adding or removing a List label is saved on
  this device and syncs, online as offline. This covers the Labels picker on
  the Planner and Tasks cards and the details label editor on both pages. The
  card shows the change at once, as it does for a global label.
  - **What a change replaces.** A change replaces the task's labels from its
    List. It starts from that List's labels on the device's copy of the task, so
    a second change made before the first syncs expects the first one's result,
    and both apply.
  - **Refusals.** A choice the server would refuse is refused before anything
    is saved, in the server's own words: "The task belongs to another List.",
    "A label was removed from the List.", or "Restore the archived label before
    assigning it.".
  - **Before the switch.** Before advertisement, and while the kind is
    advertised but the label cache is not served yet, the online request runs
    exactly as before. Offline, the change then needs a connection ("Connect
    to the internet to change List labels.").
  - **Offline pickers (2026-12-13).** The Labels pickers on the Planner and
    Tasks cards, including both pages' card menus (2026-12-13: the Tasks
    context menu and More actions follow it too), and in task details
    disable a List's labels only when the command would need a
    connection (`listLabelsNeedConnection`). Before advertisement that is
    whenever the device is offline, as before. While the kind is advertised,
    it is offline until the label cache is served, and for a task the replica
    does not hold. Each page learns whether the cache is served with
    `useLabelCacheServed`, which reads again whenever a sync starts or ends
    and reads nothing before both the label cache and `set-list-labels` are
    advertised.
    - **Offline reason.** When only the List's labels are unavailable, the
      trigger stays available for the global labels, as it already did. It is
      now described by the reason through `aria-describedby`, as #846 did for
      Status. The note inside the popover is the popover's description
      (`PopoverDescription`), so opening it announces the reason. A
      read-only, loading, or fully offline picker stays disabled and gives no
      List reason.
    - **Unchanged.** The creation composers (both Quick Add panels and the
      Tasks view composer) create through capture, so their List labels follow
      the capture command instead (see "Quick Add and Duplicate"). Checklist
      tasks, which the replica does not hold, keep the online request.

    Rejected:
    - enabling the List's labels whenever the kind is advertised, which offers
      choices that fail until the cache is served;
    - visible text on the card, which repeats the offline banner.

    Regression:
    - the `listLabelsNeedConnection` cases, which check that the command
      agrees in every state;
    - `useLabelCacheServed`'s cases;
    - the `TaskLabelPicker` ListLabelsOfflinePopover, ListLabelsOfflineKeyboard,
      ListLabelsOfflineNarrow, ListLabelsOfflineField, and
      ListLabelsOfflineTriggerStates stories, whose a11y checks pass;
    - the `TaskInspector` "List labels offline" cases: the details editor
      follows the page's check, and without it the connection decides;
    - both pages' picker cases for the card and the details editor: cached,
      cache missing, and not advertised;
    - the Tasks cases for More actions, and for the context menu, which
      needs a connection if any selected task does: cached, cache missing,
      and not advertised.

  - **Quick Add and Duplicate (2026-12-13).** While `set-list-labels` is
    advertised and the label cache is served, a capture saves its List labels
    with the task itself. Planner and Tasks Quick Add, and the Tasks view
    composer, queue the create, its List, its global labels, and its List
    labels in one write. The card shows every label at once, and the server
    applies them in that order. Duplicate does the same for the source's List
    labels.
    - **The composers offline.** The creation composers disable a List's
      labels only while a capture could not save them: offline, unless the
      kind is queueable and the label cache is served
      (`captureListLabelsNeedConnection`). Online nothing changes. A composer
      then offers a List's labels offline exactly when its submit would queue
      them, so an enabled label never fails for want of a connection.
    - **Refusal.** A List label the server would refuse, because the cache
      holds it archived or in another List, refuses the whole capture. Nothing
      is saved, the composer keeps the draft, and the page says why in the
      command's words, such as "Restore the archived label before assigning
      it.". Duplicate never fails for this. Unless the cache holds each of the
      source's List labels, unarchived, in the copy's List, they keep the
      request after the copy's create, which reports a label it cannot copy.
    - **A List left out (2026-12-13).** A List whose version the device does
      not know cannot be assigned, so the capture leaves it out, and its List
      labels, which need it, go with it. They were dropped silently before,
      online too. Now the follow-up names them with the List: "Call the
      printer was created, but its List and List labels still need to be
      applied." Its Retry applies the List, then the List labels, to the same
      task. They are queued while the kind is queueable and the label cache is
      served, and otherwise sent with the request once the server has the
      task. Once the List is applied, a further Retry repeats only the List
      labels. A refused label keeps the follow-up, and the panel announces
      that the details still could not be applied, as for any detail. The
      composers offer only Lists with a known version, so this guards a path
      the pages do not take today. Nothing else changes: the same follow-up,
      Retry button, focus, and announcement.
    - **The Planner's Retry reads the List again (2026-12-13).** The Planner
      loads its Lists once per mount, and its Retry read only those, so a
      version that arrived later could never finish the List. Retry now reads
      the newer of those Lists and the replica's catalog, which another page
      or tab may have refreshed, as Tasks reads its catalog. An older replica
      catalog never replaces a version the page loaded.
    - **Tasks' Retry reads the List again too (2026-12-13).** Tasks Quick Add,
      the view composer, and Duplicate read the page's Lists as they were at
      capture, and the catalog only when those did not know the version. A
      List edit on the page updates its Lists but not the catalog, so Retry
      could send the catalog's older version. Retry now reads the newer of
      the page's Lists, as they are then, and the replica's catalog, as the
      Planner does. Both pages read their Lists through a ref, since Retry
      runs after later renders.
    - **Unchanged.** Before advertisement and while the label cache is not
      served, a capture applies its List labels with the request after the
      create is acknowledged, as before. Route Quick Add still offers only
      global labels.

    Rejected:
    - queuing the List labels in a write of their own after the create, which
      could leave the task without the labels the owner chose if that write
      failed;
    - sending a refused capture label through the request instead, which the
      server refuses too.

    Regression:
    - the replica cases against a scripted `/api/sync`: the server applies
      create, List, labels, then List labels; a refusal saves nothing; with
      the kind only, the cache only, or neither, and without the List, the
      request after the create remains; Duplicate queues its List labels, and
      keeps the request for an archived one;
    - a List left out: the capture reports its List labels with it, and its
      retry queues them after the List (replica case), or sends the request
      while the kind is not queueable (unit case); a retry after the List
      repeats only the labels; the Tasks follow-up names both and its Retry
      applies the List, then the List labels; the Planner follow-up names
      both and keeps the labels waiting while the List is unknown, then a
      catalog refresh lets its Retry apply the List and the List labels; a
      Planner capture keeps the version it loaded over an older replica
      catalog; the Planner's Retry uses the page's Lists that arrived after
      the capture; a Tasks Retry uses a List edit's version over an older
      catalog, and a newer catalog's over the edit's;
    - both pages' Quick Add cases: queued without the request, refused with
      the reason and nothing created, and the request kept without the cache;
    - the Tasks offline Duplicate case, with no "needs a connection" note;
    - both pages' composer cases: the Planner's Quick Add, and the Tasks
      Quick Add and view composer, keep a List's labels offline once cached,
      disable them with the kind only or before advertisement, and an offline
      capture queues its List label with its create;
    - the existing Quick Add and Duplicate characterization cases, unchanged.

  - **The online request's base.** The online request sends no previous
    labels, which revises the earlier definition of the online base as the
    labels the page last had confirmed. The request already carries the task's
    version, which the server checks against the whole task, so a base would
    add nothing, and the request body stays as it is.

  Rejected:
  - sending that base anyway, for the reason above;
  - basing a queued change on the page's last server-confirmed labels, which
    conflicts whenever a second change is queued behind an unsynced first one;
  - a separate offline List-label control, which would duplicate the picker.

  Regression:
  - the `assignTaskListLabels` cases;
  - `planner-replica-list-label-command.test.ts`, where a scripted server
    applies `assign_v2`'s base check: two chained offline changes both apply,
    and a change made on the server in between conflicts;
  - the `assign_v2` case pinning the server's messages to the command's;
  - both pages' "List labels while the server advertises set-list-labels"
    characterization cases, which include the kind advertised without the
    cache, online and offline;
  - the existing online List-label cases, which run unchanged.

- **Moving between Lists.** The old List's labels disappear from the card at
  once and reappear on return, from local presentation data, before any pull.
  The old List's Status leaves the card at once too, offline as online, and the
  Status the task shows in the new List arrives with the next sync (2026-12-12).
  The server keeps one selection per task and effective workflow, so that Status
  depends on the target's workflow, its Statuses setting, and any selection the
  task kept there. A move between Lists that inherit the global workflow keeps
  the same Status, and a move into a List with its own workflow shows that
  workflow's earlier selection, else its default when it assigns one, else none.
  The replica cannot know which before sync. Until that move syncs, a Status
  choice for the task takes the online path, and needs a connection offline, so
  no choice is skipped or sent against a guess. Rejected: keeping the old Status
  until sync, which the online move already clears and which is wrong whenever
  the target shows another workflow or has Statuses off; and computing the
  target's Status on the card, which needs that List's cached workflow and the
  task's earlier selection there, which the replica does not hold. Regression:
  both pages' "clears the old List's status after an offline move"
  characterization cases, `planner-replica-list-move-status.test.ts`, and
  `sync-list-move-status.integration.test.ts`.
- **Completing or reopening offline.** Completing or reopening a task from its
  checkbox works offline as today, and the card keeps its Status until the next
  sync brings the one the server shows (2026-12-12). The server keeps each
  Status the owner chose and the task's last non-Complete choice: a completed
  task shows the Complete Status it was given, else the Complete default, and a
  reopened one shows its last non-Complete choice. The replica holds neither, so
  until the completion change syncs, a Status choice for that task takes the
  online path, and needs a connection offline, like a choice after an offline
  List move. A task captured offline is the exception: every Status it shows
  came from a choice the replica queued, so its choices still save offline.
  Rejected: deriving the Status per case, which misses stored choices the
  replica cannot see, such as a non-default Complete Status chosen before a
  reopen, or a default that a workflow assigning nothing never stored; and
  keeping the choice local until sync, which would show a Status the server may
  not. Cost: changing a Status right after completing a task offline needs a
  connection until that completion syncs. Regression: the `chooseTaskStatus`
  queued-completion, queued-reopen and capture cases, each with automatic
  assignment on and off.
- **Workflow edits.** After a workflow edit, in Settings on this device or on
  another, the cards and pickers show the new Status names, defaults, and
  options with the next sync, as online (2026-12-12). Before, the offline
  replica kept the old ones until the task itself changed, and once Status
  choices save offline, choosing the Status a stale card showed would have been
  skipped as unchanged and lost. No control or step changes. Rejected: treating
  every task as unknown after a workflow edit, which would make offline Status
  choices need a connection after any rename. Regression:
  `sync-status-workflow-refresh.integration.test.ts`.
- **Error and rollback.** A local write failure rolls back only the Status and
  completion fields, or only the List-label partition. ADR 0032's field-scoped
  failure reopens an actionable error, as today.
- **Read-only.** Entitlement read-only disables both pickers as today. Status
  stays visible.
- **Keyboard, touch, focus.** Picker keyboard navigation, grouping by progress
  category, focus return, and 44 px touch targets are unchanged. Offline adds no
  control.
- **Narrow viewport.** The anchored picker's 375 px behavior is unchanged.
- **Data.** The server checks the task's current List, catalog identity,
  definition, category, label scope, and expected base under the owner lock.
  Settings catalog editing stays online.

## Verification plan

- **Unit:** `set-status` and `set-list-labels` materialization; completion
  coupling; label partitioning by scope; restoring dormant labels locally; the
  Quick Add multi-mutation write.
- **Server integration:** each conflict rule in both amendments; rename and
  colour changes applying cleanly; a category change, removal, scope disable,
  and inheritance switch conflicting; a List move conflicting a List-label
  assignment; read-only rejection; `statuses.assign_v4` and
  `list_labels.assign_v2` browser and MCP contract parity.
- **Playwright, one worker, live mode:** offline, set Status on an existing task
  and on a task captured offline, assign a List label, and Quick Add with a List
  label; reload and reconnect, then check server state. Repeat at 375 px touch
  and in WebKit.
- **Two tabs:** rename a status in one tab while the other assigns it offline,
  which must apply; change its category, which must conflict.
- **Regression:** Status picker and labels picker Storybook interactions, Quick
  Add, Complete/Reopen with recurrence, bulk labels, and the conflict Review
  suites.
