# Instant task settings and quiet sync UX impact

Status: implementation brief

Reviewed: 2026-08-09

Decisions:
[ADR 0010](../adr/0010-offline-first-task-sync.md),
[ADR 0011](../adr/0011-appearance-modes-and-ambient-themes.md),
[ADR 0017](../adr/0017-expanded-completion-and-inline-task-properties.md),
[ADR 0021](../adr/0021-compact-task-label-actions-and-color-cues.md), and
[ADR 0024](../adr/0024-task-attachments-and-private-files.md)

## User outcome and frequency

A signed-in user sees every reversible task setting take effect at the point of
interaction while persistence continues in the background. This includes the
frequent compact label action and the less frequent attachment add/remove path
in task details. Normal replica polling and successful outbox delivery remain
invisible. Task-card and native text selection are clearly distinguishable in
both light and dark mode.

The insertion points do not change: task properties remain on the card or in
task details, attachments remain in the existing details section, sync recovery
remains in the notification layer, and selection remains on the task-card
surface. Success adds no destination, modal, confirmation, or normal-flow step.

## Existing journey and regression surface

The current card label path is **open Labels -> toggle checkbox**. The parent
applies an optimistic task projection, but the shared popover then disables its
complete fieldset until the server promise settles. Task-details label changes
can also wait for canonical-task preparation before their optimistic projection.
The current existing-task attachment path is **choose or paste -> wait for the
upload -> see the attachment**; removal similarly waits before removing the row.
Healthy replica synchronization publishes `Syncing N changes` and
`Checking for planner changes` notifications after a short delay. Selected task
cards and the global text-selection highlight use the general subtle accent
surface, which is too close to adjacent surfaces in both paired modes.

The standard label path has two actions, attachment capture adds only the native
paste/file-selection action, and desktop modifier selection adds no task edit.
Those step counts remain unchanged. Escape still closes the label picker and
returns focus, task details remains dismissible during background work, and a
normal task click still opens details.

Adjacent regressions are label rollback and rapid multi-label edits, task-card
metadata, first-image preview choice, private attachment links, upload/removal
failure, read-only/offline controls, task-details focus, sync conflict/retry
visibility, modifier selection, keyboard focus, completed-card emphasis,
375 px layout, and reduced motion.

The current code, unit tests, Storybook stories, and mock-auth Playwright
journeys are available. A disposable authenticated Blob/Neon environment is not
configured in this worktree, so private upload persistence is verified through
client and route tests while desktop/mobile interaction uses mock fixtures.

## Current pattern evidence

This is a correction to exact accepted Uredan patterns rather than a materially
new workflow, so another competitor review would not change the insertion
point:

- [Offline sync UX](./offline-sync-ux.md) says ordinary successful
  synchronization is invisible and task commands complete locally without
  waiting for the network.
- [Labels and saved views UX](./labels-saved-views-ux.md) keeps the anchored
  multi-select open on failure and requires isolated optimistic rollback.
- [Task attachments and Files UX](./task-attachments-and-files-ux.md) keeps
  attachment capture inline, limits pending treatment to the affected item, and
  retains retryable failures.
- [Desktop task context menu and multi-selection UX](./task-context-menu-multi-select-ux.md)
  requires a semantic surface plus a non-color-only border/ring for selection.
- `docs/design/product-ui-guidelines.md`, reviewed 2026-08-09, explicitly
  requires discrete label assignment to update the task projection, checkbox,
  count, and card action immediately before background synchronization.

## Options and rejected alternatives

1. Keep globally disabling a card or picker while one property saves. Rejected
   because it exposes network latency and blocks unrelated reversible changes.
2. Show every healthy poll or outbox delivery in a notification. Rejected
   because synchronization is infrastructure and repeated transient notices
   compete with task work.
3. Hide all sync state. Rejected because offline durability, failures,
   conflicts, and unsafe storage still require truthful recovery UI.
4. Use a theme or ambient gradient as selection. Rejected because appearance
   themes cannot own semantic selection and color alone is insufficient.
5. Apply local item state immediately, serialize versioned persistence in the
   background, roll back only the latest failed optimistic item, keep degraded
   sync notices, and add paired semantic selection tokens. Chosen because it
   preserves every existing surface and server boundary.

## Recommended integration and before/after steps

- Label before: open -> choose -> wait with picker disabled. After: open ->
  choose -> checkbox/count/card update in the same interaction; persistence is
  serialized in the background and the picker stays usable.
- Attachment add before: choose/paste -> wait -> row appears. After:
  choose/paste -> a local pending row appears immediately -> the server result
  replaces it; only failed rows disappear with an inline recovery message.
- Attachment remove before: activate Remove -> wait -> row disappears. After:
  activate Remove -> row disappears immediately -> a failed delete restores it
  at its prior position with an inline error.
- Sync before: ordinary polling can show `Checking` or `Syncing`. After: idle
  and healthy syncing publish nothing; offline, error, conflict, and
  unsafe-storage states retain their current recovery actions.
- Selection remains the same modifier/right-click action, but the card uses a
  dedicated paired surface and high-contrast border plus its existing ring.

The normal-flow step delta is zero.

## State, responsive, accessibility, and data contract

- **Loading/empty:** existing task and attachment shells remain stable. A local
  pending attachment counts as visible content, so the empty message does not
  flash during upload.
- **Pending:** label checkboxes and unrelated card controls remain usable.
  Attachment progress is named on the affected row; Add files and unrelated
  removal controls remain available.
- **Error/rollback:** a failed label restores only that optimistic assignment
  when it is still the newest label revision and leaves the picker open. A
  failed upload removes only its pending row. A failed attachment removal
  restores only that row. Errors stay inline; normal sync success stays silent.
- **Offline/read-only:** assigned metadata and retained attachments remain
  visible. Label and attachment mutations remain unavailable; no optimistic
  state claims a mutation that the accepted boundary prohibits.
- **Keyboard/focus/touch:** checkbox, file input, and remove semantics retain
  their current controls and 44 px effective targets. Background completion
  does not move focus. Escape and outside press keep their existing focus return.
- **Responsive:** pending rows reuse the existing details grid and wrap at
  375 px without horizontal overflow. Task selection remains desktop-only;
  mobile card appearance is unchanged unless details selects that card.
- **Reduced motion:** no new motion is introduced. Existing progress glyphs do
  not animate under reduced motion.
- **Selection contrast:** a dedicated light/dark semantic highlight and border
  are visually distinct from the adjacent card surface, while the surface tint,
  border/ring, `aria-pressed`, and selected count keep task selection from
  depending on color alone. Native text selection uses the stronger paired
  highlight with a contrasting foreground.
- **Destructive:** permanent attachment removal remains the existing direct
  destructive action. Optimistic disappearance does not weaken owner checks or
  server authority.
- **Data/MCP:** browser presentation changes no capability schema. Server
  responses remain authoritative; attachment content stays private, and label
  and attachment browser adapters continue calling the same owner-scoped
  application capabilities and MCP-parity contracts.

## Verification plan

- Unit-test that healthy syncing returns no notification while offline,
  conflict, error, and unsafe-storage recovery remain visible.
- Storybook-test that a pending label promise does not disable the picker or a
  second checkbox and that failed assignment remains inline.
- Unit-test optimistic attachment projection, authoritative replacement,
  isolated failed-add removal, and failed-remove restoration.
- Storybook-test selected TaskCard tokens in paired light/dark scopes and assert
  the dedicated selection surface/border are applied together with the
  non-color-only ring and `aria-pressed` state.
- Re-run Planner and Tasks label assignment, task-details attachment and field
  paths, modifier selection, ordinary details entry, read-only/offline states,
  desktop and 375 px layouts, keyboard focus, and reduced motion.
- Run format, architecture, MCP registry, lint, typecheck, focused unit and
  Storybook interaction/accessibility coverage, the app build, and relevant
  Playwright journeys before merge.
