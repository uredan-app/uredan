# Sync queue recovery

Date: 2026-10-09. Decision: implement the user's requested optional queue review
inside the existing sync controls, extending ADR 0010.

## Journey and evidence

Production Planner currently preserves queued work when `/api/sync` returns 500,
but its error notice only offers Retry. The existing header Sync activity
popover displays aggregate counts; the existing Review dialog displays settled
conflicts. Neither explains which still-queued change failed. The observed
completed-history failure demonstrates why a deterministic bad change can hold
up later unrelated tasks. Existing replica, route, notification, dialog and
sync-status stories/tests were traced before implementation. Production access
was available for the incident investigation; recovery verification uses
synthetic local data and deterministic server failures.

Current primary product evidence, revalidated on 2026-10-09:

- [Linear's offline/sync guidance](https://linear.app/docs/get-the-app#real-time-sync-and-offline)
  places waiting counts near the workspace and retains changes across restarts.
  This supports a contextual entrypoint and a durable queue, not another destination.
- [Todoist's offline guidance](https://www.todoist.com/help/todoist/features/use-todoist-while-offline-4rbaZw)
  asks users to preserve unsynced data before clearing local state. This supports
  retaining an attempted change when removing it from active synchronization.

The accepted [sync activity brief](./sync-activity-ux.md) supplies the exact
header location and reserved responsive footprint. The existing conflict Review
dialog supplies optional recovery, focus trapping and focus return. Brand,
logo, tokens and primitives are confirmed unchanged: Stone surfaces, Figtree,
semantic error styling with a text label, existing Base UI Dialog/Popover/Button.

## Outcome, options and step delta

This is rare, explicit recovery. Healthy capture, completion, moving and normal
background sync gain zero steps. Error notice -> Review -> Retry or Remove from
queue replaces repeated blind Retry. The same review is available from the
existing Sync activity popover while queued or retained work exists.

Chosen: group queued changes by task, list their attempted actions, mark only a
server-identified failing mutation, and allow **Remove from queue**. Removal
sets aside all currently reviewed queued changes for that task to preserve
create/edit dependencies. The attempt remains in **Set aside**, with **Restore
to queue**. Explain beforehand that removal does not undo changes already saved
to the server. It checks the synced version first, then restores that version in
the Planner. Unrelated queued tasks continue syncing.

Rejected: automatically skipping failures (silent loss), deleting tasks or
clearing storage (wrong authority), removing one dependent mutation (orphaned
edits), a permanent deletion command (unnecessary loss), a new Settings page,
navigation item or automatic modal (additional routine friction). Unknown
network/pull failures must say that no individual change was identified.

## States and authority

- Desktop/mobile: existing bounded popover and scrollable dialog; wrap titles
  and attempted notes, keep buttons touch-sized and stacked on narrow screens.
  Suspend the persistent sync notice while Review is open so it cannot cover
  queued rows or recovery controls; reinstate it on close if a problem remains.
- Keyboard/touch: ordinary button activation, Dialog focus trap, Escape/close,
  return to the opener. After removal focus the result announcement inside the
  open dialog; no disappearing-dialog focus jump. No drag interaction required.
- Loading: disable decisions and dismissal while checking/saving, announce the
  result. Automatic sync may update the list; stale reviewed IDs fail closed.
- Empty: explain when no changes are queued. Keep retained attempts visible.
- Offline/error: inspection remains available; Retry/removal require a
  connection. Failed canonical pull leaves queued intent intact. Server failure
  detail is an optional validated mutation ID from the authenticated request,
  never raw exceptions. Generic failures never blame a guessed row.
- Read-only: review/removal remain available; restoration cannot upload a task
  mutation until writable access returns. Storage/session failure fails closed.
- Coordination: live queue decisions use the same Web Lock as upload. Browsers
  without coordination can inspect/retry but cannot remove/restore. Before
  removal a mutation-free canonical pull handles already-committed prefixes and
  lost acknowledgements. Transactions validate owner/session and exact reviewed
  task queue, retain immutable IDs/sequence, and rebase the optimistic view.
  Removal refuses task creation/placement/deletion groups that another queued
  task uses as an ordering anchor, rather than leaving dependent work stranded.
- Rollback: removal and restoration are atomic local operations. Retained work
  survives reload, is included in sign-out protection, and stays owner/session
  partitioned. No database migration, destructive task command, new entitlement,
  provider operation or server capability is added.
- Reduced motion uses existing primitives. No new animation or visual theme.
- MCP: device-local pending intent is browser presentation/transport state under
  ADRs 0010/0012; it grants no canonical task mutation. Canonical retry still
  passes through existing authenticated owner-scoped sync/application authority.

## Whole-journey verification

Cover authenticated error detail/validation/redaction, exact failure highlight,
generic errors, dependent create/edit groups, committed prefixes, failed pulls,
stale queues, owner/session fencing, Web Lock serialization, retained reload,
restore with original IDs, sign-out protection and unaffected tasks. Verify
notice/header -> Review -> remove -> later sync -> restore, keyboard focus,
narrow scrolling and read-only/offline controls. Run shared SyncStatus story
interaction/accessibility checks, focused replica/route/dialog tests, relevant
browser tests and root repository gates. PR links this brief and reports evidence.
