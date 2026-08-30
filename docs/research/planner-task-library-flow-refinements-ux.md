# Planner and task-library flow refinements UX impact

Reviewed: 2026-08-20

Decision: [ADR 0036](../adr/0036-planner-and-task-library-flow-refinements.md)

## User outcome, frequency, and insertion points

A person can read the same Braindump count on desktop and mobile, save a
committed mobile time without an extra unfocus tap, keep the current Planner
date through refresh and browser history, and scan task lists without calendar
status rows moving their work. They can sort any Planner destination, enter a
duration in ordinary shorthand, split one estimated task, correct completed
Plan order, arrange an unfiltered List, recognize Lists and labels by optional
icons, and see planned dates outside Planner.

Time, duration, date navigation, and list scanning are frequent; destination
sorting, custom identity, splitting, and manual library organization are
occasional. Existing insertion points remain authoritative: Braindump toggle,
native time field, Planner date selector and history, Sort menu, duration
popover, task details, Plan rail, selected List result, List/label management,
task-card metadata, and the local replica. No top-level destination, standard
flow modal, duplicate command, or recurring step is added.

The largest standard-flow step delta is zero. Scheduled time becomes
**choose time -> saved** instead of **choose time -> unfocus -> saved**. Split
is an occasional explicit sequence: **task details -> Split task -> review two
durations -> Split**. List icon upload remains inside the existing List editor.

## Existing journey and regression surface

The current desktop shell omits the mobile Braindump count. Task details saves
its raw scheduled-time input only on blur or Tab. Planner accepts a server
`start` date but does not encode the selected day, and every date change is
local state. Calendar loading/error copy is mounted in flow before task cards
and timeline content. Day sorting exists, but Backlog and Braindump do not
expose it and option rows have no leading icons.

Duration uses separate Hours and Minutes inputs with 15-minute as the smallest
quick choice. Task details already includes the same duration control and the
duration AI button already swaps its Sparkles glyph for a progress spinner;
both are retained rather than duplicated. Task cards receive parent checklist
counts but no linked-task duration total. The current timeline already uses the
error/red semantic token for its current-time line and keeps that behavior.

Plan filters completed tasks out of its left task rail. Tasks result cards have
canonical organization order but no direct card reordering, and their timing
row omits planned date because Planner normally supplies the date as column
context. The mobile day selector uses space-between for unselected summaries
and a different centred composition for the selected day. Mobile application
navigation places words beside icons.

Planner's drag source retains an in-place ghost and insertion slots expand to a
fixed 80 px. List identity is restricted to curated Lucide icons, while labels
have color only. The local replica stores task-assigned label names but not the
label catalog, so a slow or offline refresh can leave previously known
List-specific choices unavailable.

The repository code, accepted ADRs and guides, shared Storybook stories, and
deterministic desktop/mobile tests were inspected on 2026-08-19. A local
authenticated product was not available before implementation, so baseline
interaction evidence is code- and test-backed; the verification plan includes
the running mock product at desktop and 375 px.

The brand guide, logo assets, Figtree typography, Stone token family, Lucide
icon policy, and radius rules were revalidated and need no change. The shared
UI guidance is extended for the new bounded icon, duration, metadata, and drag
states; existing tokens and primitives cover every added surface.

## Current product evidence

- [Sunsama planned and actual times](https://help.sunsama.com/docs/usage-guides/tasks/planned-and-actual-times/),
  reviewed 2026-08-19, keeps estimated time directly editable on a task and
  shows cumulative time at the task/day boundary. Uredan keeps one explicit
  parent estimate and shows a checklist total only when it communicates a real
  mismatch.
- [Sunsama task creation](https://help.sunsama.com/docs/usage-guides/tasks/creating-tasks/),
  reviewed 2026-08-19, accepts concise planned-time directives and gives
  individual subtasks their own estimates. Uredan adopts permissive compact
  duration entry without turning the title field into another directive parser.
- [Reclaim Tasks](https://help.reclaim.ai/en/articles/12304458-carve-out-time-for-work-with-tasks),
  reviewed 2026-08-19, asks for total duration and an explicit Split choice for
  larger work. Uredan's split creates two canonical tasks rather than multiple
  hidden calendar sessions and asks for both resulting estimates before commit.
- [Todoist task duplication](https://www.todoist.com/help/articles/introduction-to-tasks-080OAXric),
  reviewed 2026-08-19, places a copied task directly below its source while
  excluding some lifecycle metadata. Uredan uses that adjacent predictability
  but makes duration redistribution explicit and transactional.
- [Sunsama task sorting](https://help.sunsama.com/docs/usage-guides/tasks/task-management/),
  reviewed 2026-08-19, exposes one-shot sort commands while preserving manual
  adjustment. Uredan extends its existing one-shot Sort menu to Backlog and
  Braindump rather than adding a hidden persistent auto-sort mode.

Accepted Uredan research for
[offline sync](./offline-sync-ux.md),
[task details and Braindump](./task-details-and-braindump-ux.md),
[Tasks direct manipulation](./tasks-direct-manipulation-and-bulk-placement-ux.md),
[task checklists](./task-checklists-ux.md), and
[day timeline](./day-timeline-ux.md) was revalidated. Its ownership, replica,
focus, keyboard, touch, and rollback constraints remain in force except where
ADR 0036 explicitly changes source-ghost, custom-icon, or ordering behavior.

## Options and rejected alternatives

1. Keep scheduled time blur-only and add helper copy. Rejected because native
   mobile pickers already emit a committed change; another tap is needless.
   Save a valid committed change immediately and retain blur as typed-input
   fallback.
2. Push every selected date into browser history. Rejected because a week of
   arrow navigation would make Back replay each day. Push the first dated entry
   and replace later dates in that entry.
3. Remove all calendar status semantics. Rejected because errors and loading
   still need assistive announcement. Keep an `aria-live` status outside layout
   and use the existing overlay notification for actionable failure.
4. Create separate sort implementations for each destination. Rejected because
   it risks different completion and conflict behavior. Reuse the existing
   one-shot comparator and exact atomic Planner reorder after ensuring the
   destination is complete.
5. Add another AI-duration button. Rejected because the existing duration
   trigger already uses the shared Sparkles/progress component. Preserve it and
   cover its pending state.
6. Use a pair of numeric duration fields. Rejected because switching units and
   fields makes short estimates slower. Use one parser with examples, strict
   bounds, quick choices, and an explicit error.
7. Split immediately at half duration. Rejected because the requested new and
   remaining allocations are task-specific. An anchored review surface proposes
   arithmetic while leaving both values editable and offers the original
   allocation as fallback.
8. Compose split from create, update, label, and checklist requests in the
   browser. Rejected because a network failure could leave a partial copy or
   silently lose estimated time. Use one owner-scoped idempotent transaction.
9. Let a List-view order action call only organization reorder. Rejected because
   tasks on the same day would keep a contradictory Planner order. The selected atomic
   capability updates organization order plus same-day relative order without
   changing placement.
10. Enable drag under search, filters, saved views, or incomplete pagination.
    Rejected because hidden rows make the intended canonical order ambiguous.
    Restrict it to the complete active result for one selected List and retain
    named keyboard commands.
11. Make uploaded icons public or allow SVG. Rejected because task organization
    is private, public immutable URLs leak identity metadata, and active SVG is
    an unnecessary parsing surface. Use authenticated private raster content
    with bounded dimensions and bytes plus the curated fallback.
12. Replace label names with icons or allow arbitrary icon strings. Rejected
    because names remain the semantic identity and arbitrary glyphs weaken
    consistency. Add only a bounded optional Lucide preset.
13. Queue List-label mutations offline immediately. Rejected because the
    accepted scoped-label contract lacks conflict semantics for offline catalog
    changes. Cache the last confirmed catalog for fast/offline selection and
    keep canonical catalog mutation online-only.
14. Keep the source ghost and guess an 80 px drop gap. Rejected by the supplied
    direct-manipulation requirement. Collapse the source slot and size the
    insertion gap from the lifted card's measured block size.

## Responsive, input, state, and accessibility contract

- **Desktop/fine pointer:** desktop Braindump shows the count without changing
  its hit target. List-result Move up/down actions are available only for the
  complete unfiltered active List. Planner card lift frees the source slot and the target gap matches
  the measured card, including expanded metadata and narrow wrapping.
- **Mobile/touch:** nav items keep at least 44 px targets with the word under
  the glyph. Every day summary is centred. Native time commits on selection.
  Sort, split, duration, planned-date, List, and label controls use existing
  anchored responsive surfaces and never depend on hover or right-click.
- **Keyboard/focus:** all icon controls keep concise accessible names and focus
  rings. Sort option icons are decorative because visible names remain.
  Duration Enter submits a valid value; Escape cancels. Split traps no focus
  beyond the existing popover, returns focus to its trigger, and exposes both
  fields and validation. List ordering retains named Move up/down commands.
  Drag pickup, position, drop, and cancel announcements remain authoritative.
- **Loading/slow connection:** cached List/label metadata renders first with a
  quiet stale/offline state, then swaps atomically to confirmed remote data.
  Calendar loading is announced but consumes zero list height. Split and icon
  upload show disabled pending actions without replacing the underlying task or
  List editor.
- **Empty:** zero Braindump count has no badge. Empty destinations still accept
  Planner drops and can be sorted as a no-op. Zero/equal checklist duration
  totals add no card metadata. A task without an estimate explains that an
  estimate is required before split. Unplanned non-Planner cards expose their
  existing Plan control rather than a misleading date value.
- **Error/rollback:** invalid duration text preserves input and shows one field
  error. Late time saves cannot overwrite a newer revision. Date Back/Forward
  never creates a new history entry. Sort, List reorder, and split use one
  authoritative response and restore exact prior state on conflict. Failed
  custom image validation leaves the old icon intact. Failed catalog refresh
  retains the last confirmed cache and reports no destructive loss.
- **Disabled/read-only/offline:** read-only retains dates, durations, icons,
  counts, labels, and sort names but exposes no mutation. Planner's durable
  placement semantics remain available only when its replica/range is complete.
  List reorder, split, custom-icon mutation, and scoped-label catalog mutation
  require online canonical authority. Cached entitlement never enables writes.
- **Destructive:** replacing/removing a custom icon changes only the owned icon
  record. Split never deletes the source; ordinary Trash remains separate.
- **Reduced motion:** card lift/drop uses direct position feedback and measured
  geometry without ornamental animation. Existing reduced-motion transitions
  remain disabled. Progress spinners retain their accessible busy state.

## Whole-journey verification plan

- Unit-test duration parsing/formatting, native-time commit deduplication,
  bounded date-history transitions, all sort destinations/options, checklist
  duration aggregation, private icon validation, catalog cache ownership, and
  same-day relative-order merging.
- Repository/integration-test split idempotency, version conflict, exact field
  copy/reset behavior, label/checklist copying, adjacency, rollback, and owner
  isolation; test List reorder across same/different days without placement
  changes; test label/List icon migrations and strict legacy outputs.
- Storybook-test desktop Braindump badge, vertical mobile app pills, centred day
  summaries, duration input with five-minute option and AI pending state,
  planned-date/checklist-duration card metadata, icon variants/fallbacks,
  measured drag gap, narrow layout, focus, disabled, loading, error, and reduced
  motion.
- Browser-test 375 px immediate scheduled-time persistence without blur,
  refresh/direct Planner date restoration, one Back step to the initial date,
  no calendar-status layout shift, mobile navigation/day alignment, and split.
- Browser-test desktop Braindump/Backlog/day sorting, completed Plan reorder,
  source-free drag with short and wrapped cards, List-result menu and keyboard
  reorder, same-day Planner order, planned-date editing outside Planner, custom
  List upload/remove, and label icon create/edit.
- Start offline and under throttled connectivity after one successful catalog
  load; prove global and List-specific labels render from the owner-bound cache,
  then reconcile without task-order or focus changes.
- Re-run existing details, task-property, Planner drag/keyboard, context menu,
  replica/offline, Tasks pagination/filtering, checklist, timeline, read-only,
  account deletion, formatting, architecture, MCP registry, migration chain,
  lint, typecheck, unit/integration, Storybook, build, and focused Playwright
  gates.

## Extension: the scrolled desktop day owns the restorable date

Reviewed: 2026-08-20. Narrow extension of the ADR 0036 date decision above; no
new destination, command, standard-flow step, or capability.

### User outcome and existing journey

ADR 0036 restores the Planner day from the `date` query parameter, but only the
mobile day strip, week navigation, and range recycling moved that value.
Desktop day-to-day reading is horizontal scrolling inside one 28-day rail, so a
person could scroll three weeks ahead, refresh, and land on the week they
started from. Two implementation defects made the accepted behavior unreachable
in the browser at all: the history writes replayed Next's private router state
(`__NA`, `__PRIVATE_NEXTJS_INTERNALS_TREE`, `_N`), which makes the patched
`pushState`/`replaceState` treat the call as an internal router write and drop
both the custom marker and the requested URL, so no `date` ever reached the
address bar and every day change spent a history entry; and the mock/preview
shell derived Today from the same request value as the visible range, so a
dated URL redefined Today on refresh.

Scrolling is the most frequent desktop Planner action, so its insertion point is
the existing rail. No new control appears.

### Decision

The desktop rail's leading day is the selected day. The scroll handler already
resolved that day for the Timeline panel; it now resolves it whenever the rail
settles on a wider viewport, which keeps the Timeline panel, the day the URL
carries, and the day a refresh restores in one state. History writes drop Next's
private router keys before adding the Planner marker, so the first day change
pushes exactly one entry and later ones replace it, and Back still returns to the
day the visit started on. A dated URL aligns that exact day at the standard 12 px
leading inset on entry and after Back or Forward, instead of aligning its week.
`start` is preserved so a preview link keeps pinning mock Today, and mock Today
is read from `start` while the visible range follows `date`.

### Rejected alternatives

1. Keep the URL synchronized only from explicit navigation. Rejected because
   desktop navigation is mostly scrolling, so refresh would keep discarding the
   position ADR 0036 promised to restore.
2. Track a separate scroll-only URL value beside the selected day. Rejected
   because refresh would then restore a day the pre-refresh session never had
   selected, and the Timeline panel would disagree with the rail.
3. Debounce the history write until scrolling settles. Rejected after testing:
   a deferred write can land after task details push their own entry, which
   turns the details Back step into a day change and moves the rail.
4. Push every scrolled day. Rejected for the reason ADR 0036 already gives for
   arrow navigation: Back must not replay a rail sweep.
5. Realign the rail on every history entry. Rejected because closing task
   details pops one entry with the same day, and that must not move the rail.

### Responsive, input, and state contract

- **Desktop/fine pointer:** wheel, trackpad, drag-pan, and week jumps resolve
  the same leading day. Alignment keeps the 12 px inset and the task-presence
  entry anchor for an undated visit.
- **Mobile/touch:** unchanged. The day strip, swipes, and Backlog toggle remain
  the only day changes, and no realignment runs under 768 px.
- **Keyboard/focus:** no control, name, or focus order changes; restoring a day
  moves scroll position only, never focus.
- **Task details:** while details own the current entry, the Planner writes no
  day into it; closing them keeps the exact rail position.
- **Drag, recycling, and programmatic alignment:** an in-flight drag, a locked
  recycle, and entry alignment never rewrite the day.
- **Loading, empty, error, read-only, offline:** the day is presentation state,
  so every entitlement and replica state behaves as before and no mutation,
  rollback, or destructive path is added.
- **Reduced motion:** alignment stays a direct scroll assignment.

### Verification

- Unit-test that the history update keeps its marker beside preserved caller
  state, drops Next's private keys, pushes once and then replaces, and that mock
  Today stays pinned while a selected day moves the range.
- Browser-test at 1280 px that scrolling the rail writes the leading day, that a
  second scrolled day adds no history entry, that refresh restores that day at
  the leading inset, and that Back returns to the entry day and anchor.
- Browser-test at 375 px that day selection writes one entry, survives refresh,
  and returns to Today in one Back step.
- Re-run the Planner Playwright suite, including the desktop task-details
  horizontal-position, timeline date-follow, week-navigation anchor, and
  task-URL Back gates.

## Completed Timeline correction amendment

### User outcome and frequency

An owner can correct a completed task whose recorded Timeline position or
estimate is inaccurate without reopening it, losing completion state, or
leaving Plan. This is an occasional correction at the existing completed block.
Success means moving the block changes its fixed start and completion end
together, while resizing keeps its start and changes its duration and completion
end together.

### Existing journey and regression surface

Plan already includes completed canonical cards in its reorderable left rail,
and the Timeline already renders a muted completed history block derived from
completion time and planned duration. The block currently opens details but
suppresses pointer, touch, keyboard movement, and resize. The amended journey is
still **open Plan -> manipulate the completed block -> saved**; the standard-flow
step delta is zero. Adjacent regression surfaces are active fixed and automatic
blocks, completed rail order, completion/reopen, task details, current-time and
due markers, calendar-event lanes, offline replay, version-conflict rollback,
read-only access, narrow Plan, focus, and reduced motion.

### Current pattern evidence

The existing Uredan Timeline is the exact accepted pattern: active blocks
already snap pointer/touch movement and keyboard arrows to the saved planning
increment, and the bottom handle already supports pointer/touch and keyboard
duration changes. The Sunsama planned/actual-time evidence reviewed above still
supports correcting time directly at the task/day boundary, while Uredan keeps
its narrower model of one planned duration and one completion instant. This is
a bounded extension of an accepted interaction, so inspecting another external
workflow would not change the insertion point or control hierarchy.

### Options and rejected alternatives

1. Require Reopen, edit, and Complete again. Rejected because it changes task
   lifecycle, may trigger recurrence or completion feedback, and records the
   correction as a new completion action.
2. Edit only the visible block in client state. Rejected because refresh,
   another client, weekly review, and MCP would retain contradictory history.
3. Send separate start, duration, and completion writes. Rejected because a
   partial failure can leave the block internally inconsistent.
4. Reuse direct block manipulation and persist one atomic completed-timing
   correction. Selected because it adds no surface or step and keeps server,
   browser, MCP, and replica semantics aligned.

### Recommended integration and before/after steps

Keep the completed block's muted surface, visible **Completed** label, details
activation, and lane behavior. Enable the existing block drag and Up/Down or
Shift+Up/Down commands. Enable its bottom resize handle with the existing
pointer/touch and keyboard contract. Movement preserves duration and changes the
completion end; resize preserves start and changes the completion end. Snap to
the saved increment and constrain the complete interval to the same local day.
Do not show reset-to-automatic: completed history has no automatic active
placement, and reopening is the existing lifecycle path back to ordinary
planning.

### State, responsive, accessibility, and data contract

- Desktop, mobile Plan, pointer, and touch use the same direct manipulation and
  movement threshold as active blocks. The completed surface remains visible
  during preview; reduced motion adds no animation.
- The block and resize handle expose the existing arrow-key instructions,
  focus rings, and increment/hour shortcuts. Enter or Space still opens details
  without also moving the task. Pointer movement suppresses accidental details
  activation exactly as it does for active blocks.
- Read-only or pending blocks remain inspectable but non-mutable. Loading and
  empty states do not change. A failed or conflicted correction restores the
  prior start, duration, completion end, rail order, and focus; no destructive
  confirmation applies.
- The owner-scoped, versioned application capability accepts task ID, expected
  version, local start, and duration. Server authority verifies that the task
  is completed on a planned day, resolves the completion end in the saved IANA
  timezone, and atomically updates `planned_start_minutes`, `planned_minutes`,
  `completed_at`, version, revision, and change log. The interval may end at
  local midnight but cannot cross into another day. Browser and MCP adapters
  call the same capability, and the semantic offline outbox replays it with
  field-aware conflict detection. No schema migration, actual-time field,
  timer, due-time change, List change, or calendar-event mutation is introduced.

### Verification plan

- Unit-test completed arrangement before correction, corrected fixed starts,
  midnight bounds, pointer/keyboard movement, duration resize, details
  activation suppression, read-only/pending state, and active-block regression.
- Repository/application-test owner isolation, completion/planned-day guards,
  expected-version conflict, timezone and DST conversion, one atomic revision,
  idempotent MCP/browser output, and unchanged due/List/order data.
- Replica-test optimistic projection, offline replay, conflict rollback, and
  reconciliation of the authoritative completion instant.
- Storybook-test the completed block's muted identity, move shortcuts, resize
  handle, details action, narrow viewport, read-only state, and reduced motion.
- Browser-test the full desktop and 375 px Plan correction journey, then reopen
  the task and confirm the corrected fixed start and duration remain ordinary
  active planning metadata.

## 2026-08-30 follow-up: completed Timeline sync timezone repair

### User outcome and frequency

An owner who moves or resizes a completed Timeline block sees it remain at the
chosen local wall-clock time after local-first synchronization. This repairs the
existing occasional correction journey; entry, completion, cancellation, focus
return, and the standard-flow step count do not change.

### Existing journey and regression surface

The completed Timeline correction already sends local start minutes and duration
through the same owner-scoped capability for direct browser writes and offline
replay. Direct writes resolve the completion instant with the saved profile
timezone, while replay currently constructs that capability with its UTC
fallback. Reconciliation can therefore move a summer Zagreb correction two
hours later. The regression surface is completed move/resize replay, DST and
midnight bounds, direct-write parity, conflict rollback, and active Timeline
placement; layout, controls, responsive behavior, and task lifecycle are
unchanged.

### Current pattern evidence and decision

The accepted completed-correction amendment above remains the exact interaction
and data-authority pattern, so additional external workflow research would not
change the insertion point. Trusting the client-projected completion timestamp
was rejected because the saved server profile is authoritative. Persisting UTC
wall-clock minutes was rejected because Timeline positions are saved-local. The
sync adapter will instead provide the saved profile timezone to the same
canonical application capability already used by direct writes.

### State, accessibility, and verification

Pointer, touch, keyboard, narrow viewport, focus, reduced motion, loading,
read-only, pending, error, rollback, and destructive behavior have no delta.
The existing optimistic block remains in place while pending, and authoritative
reconciliation must preserve that position. Focused coverage will prove that a
completed correction replayed for `Europe/Zagreb` resolves the expected UTC
instant without a two-hour visual shift, while UTC, ownership, versioning,
same-local-day bounds, browser/MCP parity, and active-task Timeline behavior
remain unchanged.

## 2026-08-20 follow-up: direct List-card reordering

### User outcome and frequency

A person occasionally arranging one active List can drag its task cards into a
useful manual order. If two reordered cards already belong to the same planned
day, Planner shows the same relative order; the operation never changes either
card's day. Success means the complete unfiltered List persists the visible
order, same-day Planner order follows it, and cross-day cards retain their exact
placements. The existing Tasks -> List entry point and card stack remain the
only surface, with a zero-step delta for ordinary viewing and editing.

### Existing journey and regression surface

The accepted `tasks.reorder_in_list` capability already writes exact List order
and mirrors same-day sort slots. Tasks currently exposes only context-menu and
mobile-menu Move up/down actions, and their browser neighbor resolver wrongly
skips every card on another planned day. There is no pointer drag on the List
card stack. The regression surface is List active/completed grouping, complete
versus paginated results, Default versus computed sorting, search and filters,
card controls and details activation, selection mode, read-only/offline state,
touch scrolling, focus and announcements, optimistic conflict recovery, and
Planner placement/order.

### Current pattern evidence

[ADR 0036](../adr/0036-planner-and-task-library-flow-refinements.md) and this
brief's 2026-08-19 product review already accept the exact interaction: one
complete unfiltered List may be manually reordered while hidden or computed
views remain non-draggable, and the atomic capability mirrors same-day relative
order without moving tasks between days. The established Planner pattern
defines card-surface pointer activation, while the accepted List ordering path
keeps named Move up/down alternatives. Those sources
were revalidated against the current code and tests on 2026-08-20; another
external product review would not change this already accepted insertion point
or data boundary.

### Options and rejected alternatives

1. Keep menu commands only. Rejected because the requested direct card
   arrangement remains undiscoverable and unnecessarily serial.
2. Enable drag in every Task view. Rejected because filtered, sorted, saved,
   smart, labelled, Trash, and incomplete cursor projections do not expose one
   unambiguous canonical order.
3. Enable card-surface drag only for the complete active, non-trashed result of
   one unfiltered active List using Default sort, while keeping named Move
   up/down actions on every viewport. Selected because it reuses the accepted
   direct-manipulation model and existing atomic capability without widening
   persistence semantics.

### Recommended integration and before/after steps

Before, pointer ordering requires opening each card menu and choosing Move up
or Move down; after, it is drag card -> drop at the intended active-lane
position. The menu path remains unchanged and becomes capable of crossing a
planned-day boundary in the List order. A stationary card click still opens
details. Interactive controls do not initiate drag. Shift+F10 and the mobile
ellipsis expose the named keyboard, touch, and no-pointer commands.

### State, responsive, accessibility, and data contract

- Desktop/fine pointer uses the full non-interactive card surface with a short
  movement threshold and no persistent grip. Active cards may reorder only
  when the complete canonical List result is loaded.
- Touch does not expose card drag. It retains the visible ellipsis and named
  Move up/down commands, preserving vertical scroll and 44 px targets.
- Keyboard uses Shift+F10 and the named Move up/down commands; pointer drag
  announces pickup, position, drop, and cancellation. Both paths call the same
  reorder callback.
- Loading, incomplete pagination, search, filters, non-default sort, saved or
  computed views, selection mode, pending mutation, read-only, archived List,
  and offline authority disable drag. Empty and one-card lanes are no-ops.
- A failed or conflicting reorder leaves the previous visible order intact and
  reports that nothing moved. The server remains authoritative and exact task
  versions/idempotency are unchanged.
- Reordering stays within the active or completed lane. It writes organization
  order only, except that existing sort-key slots are reassigned among tasks
  already sharing a planned day. It never changes placement, completion, List,
  due, label, priority, ownership, or entitlement data, and needs no capability
  schema or MCP change.

### Verification plan

- Unit-test neighbor resolution across different planned days while preserving
  completion lanes, plus the existing same-day sort-slot mirror.
- Browser-test desktop pointer and keyboard reordering in a complete unfiltered
  List, including cross-day card order and same-day relative order.
- Verify 375 px named Move up/down access, card-control click behavior, and no
  horizontal overflow.
- Prove search, filters, non-default sort, selection, read-only/offline, and
  incomplete results do not expose a draggable card contract.
- Re-run the focused Tasks unit/browser tests and repository formatting,
  architecture, MCP, lint, typecheck, and relevant build gates.

## 2026-08-25 follow-up: uploaded List image consistency

### User outcome and frequency

A person who uploaded a private PNG, JPEG, or WebP image for a List sees that
image anywhere Uredan identifies the List. This affects frequent task scanning
and assignment in Planner, Braindump, Tasks, and Plan, plus occasional
checklist and Status-settings use. Success means the uploaded image overrides
the curated List glyph in task-card List controls, List choices, Timeline
metadata, planned-repeat previews, nested checklist cards, and the Status-set
selector. The curated glyph remains the immediate fallback when the private
image cannot load, and the generic List glyph remains the fallback when neither
custom identity is configured.

### Existing journey and regression surface

ADR 0036 already requires the private raster image to override the curated
glyph. Navigation, task details, Quick Add, and several Tasks surfaces pass the
version-keyed private image URL into the shared `TaskListIcon`, but Planner card
List pickers, the Tasks desktop Braindump projection, Timeline metadata,
planned-repeat projections, checklist cards, and the Status-set selector pass
only the curated glyph and color. The standard journey remains **scan List
identity -> optionally open the existing control -> choose a List**, with a
step-count delta of zero and no new focus transition.

The regression surface is assigned and unassigned Lists, the uploaded-image,
curated-glyph, generic-glyph, and failed-image states; active, completed,
read-only, loading-child, and future-repeat task projections; desktop and 375 px
card wrapping; Timeline metadata; List assignment menus; Status settings;
private authenticated image reads; keyboard focus; touch targets; and reduced
motion.

### Current pattern evidence

The shared `TaskListIcon` already owns the exact accepted behavior: it renders
the private image at the existing icon size, marks it decorative because the
visible or accessible List name supplies meaning, and swaps to the configured
Lucide glyph after an image error. Existing navigation, Quick Add, task details,
and Tasks List selectors already supply `customIconUrl`. The product UI guide
also states that a private raster image overrides the curated glyph and falls
back without leaving a gap. This is an implementation consistency correction
to an accepted pattern, so additional external-product research would not
change the insertion point or hierarchy. The brand guide, Figtree typography,
Stone tokens, icon sizes, and radius policy were revalidated and need no
change.

### Options and rejected alternatives

1. Keep renderer-specific `img` elements. Rejected because it would duplicate
   authenticated-image failure handling and allow icon geometry to drift.
2. Replace the curated glyph in stored List metadata. Rejected because the
   glyph is the required fallback for a failed or unavailable private image.
3. Pass the existing version-keyed `customIconUrl` through every List identity
   projection and keep `TaskListIcon` as the renderer. Selected because it
   restores the accepted override without adding a control, request for Lists
   without images, or data mutation.

### Recommended integration and before/after steps

Extend each affected List option or task projection with the existing nullable
`customIconUrl`, and pass it to `TaskListIcon` wherever an actual List is being
identified. Server-rendered Status settings derive the URL only when the List
read reports `hasCustomIcon`; existing Planner and Tasks catalogs continue to
reuse their owner-bound, version-keyed URLs. Do not derive an image URL for a
List without an image. Before and after, assignment remains open -> choose and
task scanning remains passive; the step-count delta is zero.

### State, responsive, accessibility, and data contract

- Desktop, mobile, pointer, touch, keyboard, focus order, List names, control
  sizes, wrapping, and reduced-motion behavior do not change. Images remain
  decorative and never replace the visible or accessible List name.
- A missing URL renders the curated glyph immediately. A failed authenticated
  image request falls back in place to that glyph without a gap, retry control,
  layout shift beyond the existing icon box, or false error state.
- Loading, empty, disabled, read-only, completed, offline, optimistic rollback,
  and destructive behavior do not change. Cached metadata may keep its last
  confirmed version-keyed URL under the existing replica contract.
- No schema, ownership, entitlement, mutation, browser capability, or MCP
  contract changes. The existing authenticated private-image route remains the
  only byte source.

### Verification plan

- Extend shared Storybook coverage so task-card and Timeline List metadata
  render an uploaded image while retaining the existing glyph fallback.
- Add focused projection coverage for Planner, desktop Braindump, planned
  repeats, checklist cards, and Status settings so every real List option
  carries its nullable custom-image URL.
- Re-run the existing custom-icon, Planner, Tasks, checklist, Timeline, and
  Status coverage plus formatting, architecture, MCP, lint, typecheck, shared
  UI tests, Storybook, and the relevant app build.

## 2026-08-25 follow-up: completed Plan order and Task-view cards

### User outcome and frequency

A person can correct a finished day's sequence from Plan without reopening
tasks, and they can drag cards in Tasks List and All results without moving
work to another day. Both are occasional corrections. Success means completed
Plan cards stay in the reorderable rail, their Timeline blocks follow the new
order while keeping each estimate, and a Task-view drop only rewrites same-day
Planner sort slots plus List organization order.

### Existing journey and regression surface

ADR 0036 already keeps completed cards in the Plan rail and corrects Timeline
history by direct block move/resize. Chronological snap still rewrites
completed scheduled cards back into time order, so a rail drop does not stick
and cannot fix inaccurate times. Tasks List drag already exists; All and other
complete unfiltered Default-sort results still have no card-surface reorder
even when two cards already share a planned day.

The journeys remain **open Plan -> drag completed cards or blocks** and
**open Tasks -> drag cards**. Step-count delta is zero. Adjacent regressions
are active scheduled snap, completed disclosure in day columns, List
active/completed lanes, All pagination and filters, replica replay, and
keyboard Move up/down.

### Current pattern evidence

The 2026-08-20 completed Timeline amendment and List-card follow-up in this
brief remain the exact accepted patterns. Sunsama's planned/actual-time
guidance still supports correcting time at the task/day boundary. Additional
external research would not change the insertion points.

### Options and rejected alternatives

1. Keep chronological snap for completed rail cards and require Timeline-only
   correction. Rejected because the requested Plan reorder cannot persist.
2. Persist rail order without updating completion instants. Rejected because
   the user outcome is correcting times and durations, not a second hidden
   order.
3. Enable drag in search, filters, saved views, and incomplete pages. Rejected
   because hidden rows make canonical order ambiguous, matching ADR 0036.
4. Skip chronological snap for completed cards, restack their Timeline
   intervals in the new rail order, and allow card drag on a complete
   unfiltered List or All result while preserving planned days. Selected.

### Recommended integration and before/after steps

Active scheduled cards still snap to chronological order. Completed cards keep
the user's rail order. After a day's completed relative order changes, each
completed task keeps its duration and receives the next stacked start from the
earliest existing completed start, with completion end equal to start plus
duration on the same local day. Timeline drag and resize remain available.

List views keep `tasks.reorder_in_list`. All, with Default sort and a complete
unfiltered result, drags cards in the visible stack and writes same-day
Planner slots without changing `planned_date`. Named Move up/down remain.

### State, responsive, accessibility, and data contract

Desktop and 375 px Plan keep existing drag, keyboard, focus, and muted
completed identity. Touch Plan uses the same block and rail handles as active
work. Read-only, pending, offline replica, and conflict rollback restore both
order and timing. Task-view drag stays desktop/fine-pointer; 375 px keeps named
commands. No new capability, schema, or MCP contract.

### Verification plan

- Unit-test completed chronological skip, restacked timing, same-day All/List
  slot mirroring, and unchanged dates.
- Browser-test completed Plan rail reorder plus Timeline follow-through, and
  Tasks List/All card drag that keeps planned days.
