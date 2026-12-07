# GitHub issues and pull requests UX impact

Status: proposed implementation plan

Reviewed: 2026-08-16

Product decision: this is a new product-contract expansion and requires a new
accepted ADR before feature implementation.

Related decisions: [ADR 0010](../adr/0010-offline-first-task-sync.md),
[ADR 0012](../adr/0012-mcp-first-application-access.md), and
[ADR 0027](../adr/0027-read-only-calendar-integrations.md).

## GitHub Add-to planning picker impact

Reviewed: 2026-08-25

Related decisions: [ADR 0038](../adr/0038-read-only-github-work-sources.md)
and [ADR 0040](../adr/0040-bounded-provider-integration-platform.md).

### User outcome and frequency

While reviewing GitHub work, an owner can place an item on Today, Tomorrow, in
one week, this week's Backlog, next week's Backlog, Braindump, or any date from
the calendar before Uredan creates the linked task. The primary **Add** remains
the frequent one-step path to the host's current deterministic destination;
**Add to...** remains the optional two-step path when a different placement is
needed.

Success means the picker uses the same planning vocabulary and calendar as an
ordinary task card, avoids a long list of individual dates, and creates exactly
one linked task in the selected canonical placement.

### Existing journey and regression surface

The current **Add to...** dropdown renders every host-provided destination as a
flat menu. In Planner that produces a long sequence of visible date labels plus
Braindump and the current Backlog, with no custom calendar or next-week Backlog.
Tasks adds deterministic smart views and Lists but likewise lacks the standard
planning picker. The standard flow is **Add** once; the alternate flow is
**Add to... -> destination**. Both step counts remain unchanged.

The regression surface is direct Add, Tasks-view and List destinations,
Braindump placement, day and Backlog placement, custom-date focus and calendar
collision behavior, keyboard and touch operation, item busy/error rollback,
read-only and stale rows, narrow overflow, drag placement, and browser/MCP use
of the same canonical create-task capability.

### Current pattern evidence

`TaskDayPicker` already combines short planning options with the shared
Base UI/shadcn Calendar, date-only selection, viewport-bounded scrolling,
keyboard and touch input, Escape dismissal, focus return, saving state, and an
inline selection error. Planner and Tasks task cards already use this component
for planned dates. The existing GitHub research and ADR 0038 already accept a
labelled inline **Add to...** path and deterministic day or Backlog placement.
This is the exact accepted local pattern, so further external-product research
would not change the insertion point or interaction model.

### Options and rejected alternatives

1. Keep adding individual date rows to the dropdown. Rejected because the menu
   grows with the visible range and still cannot represent an arbitrary date.
2. Open Task details after creating in Braindump. Rejected because it creates
   first, adds interruption, and weakens atomic placement.
3. Add a separate date modal. Rejected because routine reversible planning is
   already served by the anchored shared picker.
4. Reuse `TaskDayPicker`, prepend any valid non-planning Tasks destinations,
   and map its day or Backlog selection into the existing Available-work
   destination union. Selected because it preserves context and authority while
   replacing the long flat date list.

### Recommended integration and before/after steps

Keep the compact ghost **Add to...** trigger before the primary **Add** button.
Open the shared picker with any valid current Tasks view or List destinations,
then the short planning choices **Braindump**, **Today**, **Tomorrow**, **In one
week**, **This week's backlog**, and **Next week's backlog**, followed by the
shared calendar labelled **Choose a planned date**. Do not enumerate every
visible Planner date.

Selecting a named destination or calendar day immediately submits the existing
atomic source-item create-task capability. On success, close the picker, remove
the item, and retain the host's existing announcement. Escape closes without a
mutation and returns focus to **Add to...**. Direct Add and desktop drag keep
their current destinations and step counts.

### State, responsive, accessibility, and data contract

- Desktop, 375 px, keyboard, and touch reuse the shared popover's bounded
  geometry, 44 px coarse-pointer targets, calendar labels, focus management,
  and reduced-motion behavior. No long-press or drag-only action is added.
- Read-only, stale, or busy items disable the trigger. Loading and empty states
  have no item action. A failed create keeps the row and panel-level error so
  the owner can retry; no destructive behavior is introduced.
- Named days and custom calendar choices remain local date-only `YYYY-MM-DD`
  values. Backlog choices remain Monday `backlogWeekStart` values. Braindump
  remains unplanned. Drag remains limited to rendered valid drop targets.
- The owner-scoped create-task route, idempotency, task/source association,
  entitlement, provider read-only authority, browser capability, MCP tool, and
  destination schemas are unchanged. This is presentation and client mapping
  over already-valid destinations.

### Verification plan

- Extend the Available work interaction story to open **Add to...**, choose
  Tomorrow and next week's Backlog, reopen it, choose a custom calendar date,
  and assert exact destination callbacks plus focus return on Escape.
- Cover retained current-view/List choices, Braindump, disabled read-only and
  stale rows, failed creation preservation, and the unchanged direct Add order.
- Verify Planner without a `date` still directly adds to Today, an explicit URL
  date remains the direct destination, and Tasks retains its deterministic
  current-view default.
- Inspect desktop and 375 px renderings for popover fit and scrolling, then run
  shared UI/Storybook accessibility, focused browser coverage, format,
  architecture, MCP, lint, typecheck, tests, and relevant builds.

## Work-source row rhythm and flat sectioning impact

Reviewed: 2026-08-25

Related decisions: [ADR 0038](../adr/0038-read-only-github-work-sources.md)
and [ADR 0040](../adr/0040-bounded-provider-integration-platform.md).

### User outcome and frequency

An owner should scan the desktop Braindump composer and the first visible
planning composer as one aligned capture row. The source switch remains quiet
supporting context rather than a visually dominant navigation bar, and the
Braindump content reads as one flat panel without horizontal rules separating
the source row or Completed disclosure.

This affects every Planner or Tasks visit with the work rail expanded. Success
means **Add a thought** and the adjacent **Add a task** begin on the same
horizontal line, source controls keep their compact visual size inside a calm
44 px row, and removing the two separators does not change any action or state.

### Existing journey and regression surface

The unified source header replaced Braindump's previous 44 px compact heading
with a source row whose 28 px tab and 32 px action define the row height. The
unchanged 10 px content inset therefore places **Add a thought** about 12 px
above the adjacent Backlog or day composer. The selected source also uses an
inset border that gives this contextual switch more contrast than surrounding
soft controls, while horizontal borders split the source row from content and
Completed from the same Braindump stack.

Entry, submission, source switching, sorting, filtering, completion-history
disclosure, collapse, focus return, and the standard-flow step count do not
change. The regression surface is desktop composer alignment, 375 px touch
targets, many-source wrapping, selected/focus distinction, contextual action
centering, Braindump scrolling, completed loading/error/empty states, and the
shared Planner and Tasks hosts.

### Current pattern evidence

The accepted Braindump composer-alignment guidance already established a 44 px
identity row beside the 44 px planning-column heading geometry. `WorkSourceTabs`
already keeps each source visual at 28 px and coarse-pointer targets at 44 px;
adding row padding restores the accepted rhythm without enlarging the pill.
Uredan's design guidance prefers whitespace and alignment before decoration,
soft neutral surfaces for supporting controls, and a flat Completed disclosure
without a separator border. These are exact local patterns, so external-product
research would not change the insertion point or hierarchy.

### Options and rejected alternatives

1. Add top margin only to the Braindump composer. Rejected because GitHub Search
   would retain different source-row geometry and the padding would belong to
   content rather than the shared header.
2. Increase the source pills themselves to 44 px. Rejected because it would make
   the controls visually dominant and discard the accepted 28 px compact tier.
3. Keep both borders but reduce their contrast. Rejected because whitespace and
   the panel edge already provide complete grouping, so the rules remain
   unnecessary decoration.
4. Give the source list 8 px vertical padding, center contextual actions in the
   resulting 44 px row, use a soft selected surface without an inset border,
   and remove the source/content and Completed separators. Selected because it
   restores alignment while preserving every control, target, and interaction.

### Recommended integration and before/after steps

Keep each source pill's visual height at 28 px. Add 8 px above and below the
source list so the single-line row is 44 px, and vertically center Sort, Filter,
and Collapse in that row. Many sources continue to wrap; each added line keeps
the same padding rhythm without horizontal scrolling.

Use the existing soft secondary surface for the selected source and a quiet
secondary hover surface for inactive sources. Remove the selected pill's inset
border; focus remains visibly represented by the shared focus ring. Remove the
horizontal border beneath the unified source row and the border above the
Braindump Completed disclosure. Keep the existing content inset, disclosure
spacing, composer, task cards, panel edge, and responsive outer surface.

Before and after, capture remains one focus plus one Enter submission, source
switching and collapse remain one activation, and Completed remains one
disclosure activation. The step-count delta is zero.

### State, responsive, accessibility, and data contract

- Desktop uses a 44 px single-line source row so the Braindump and adjacent
  capture controls align. At 375 px, source visuals remain 28 px inside at
  least 44 px targets, wrap without overflow, and retain the flat mobile panel.
- Selected state remains structural through tab semantics, expanded source
  text, and the soft surface; keyboard focus retains the contrast-reviewed ring
  and does not depend on the removed inset border or any provider color.
- Loading, empty, error, disabled, read-only, offline, stale, busy, pagination,
  rollback, destructive, completed-history, and reduced-motion behavior is
  unchanged. Removing borders does not change scrolling or focus order.
- No task, source, placement, ownership, entitlement, persistence, browser
  route, application capability, provider permission, or MCP contract changes.

### Verification plan

- Extend Work source stories to assert a 44 px source-list row, 28 px visuals,
  soft selected styling, no separator border, wrapping, keyboard selection,
  focus visibility, 375 px targets, dark mode, and reduced motion.
- Extend the Braindump story to assert the unified row and Completed disclosure
  have no horizontal rule while sort, collapse, completed loading/error/empty,
  and focus behavior remain intact.
- At 1280 px, assert the Braindump source row is 44 px and **Add a thought** is
  aligned within 1 px of the first visible **Add a task** composer. At 375 px,
  verify touch targets, wrapping, flat sectioning, and no horizontal overflow.
- Run focused shared UI and Planner layout coverage, Storybook accessibility,
  formatting, architecture, MCP, lint, typecheck, tests, and the app build.

## Contextual source tabs impact

Reviewed: 2026-08-25

Related decisions: [ADR 0038](../adr/0038-read-only-github-work-sources.md)
and [ADR 0040](../adr/0040-bounded-provider-integration-platform.md).

### User outcome and frequency

An owner can switch the existing Planner or Tasks work rail directly between
Uredan's Braindump and each configured external work source. Braindump remains
the first and default source. A connected GitHub account adds a GitHub source
tab; later registered providers may add another tab without creating a new app
destination, a second rail, or a recurring triage step.

Braindump capture remains frequent. Reviewing GitHub work is contextual and may
happen during daily planning. Success means the source choices are visible at
the top of the existing rail, GitHub results render above the desktop ambient
mask, and choosing Issues or Pull requests is one direct action rather than an
open-and-choose select interaction.

### Existing journey and regression surface

The production Planner was reviewed in Microsoft Edge at desktop width on
2026-08-25. Braindump is a 320 px left rail and its **Available work** action is
at the bottom after the task stack. Activating it changes the accessible tree to
the expected GitHub panel, but the Planner's desktop ambient-mask pseudo-element
paints above that panel because the GitHub section does not use the shared
side-panel surface contract. The panel therefore reads as blank even while its
search, filters, result rows, Add actions, and links remain mounted. The same
journey works on mobile, where the ambient mask is absent.

The implementation was traced through `BraindumpPanel`, `SidePanel`,
`AvailableWorkPanel`, the Planner and Tasks hosts, `useAvailableWork`, shared
stories, and the Planner ambient-mask CSS. Before this change, opening GitHub is
one activation on the footer action and returning is one activation on Close.
After this change, selecting GitHub or Braindump is one activation on the
corresponding source tab. Ordinary Braindump capture gains no step. Selecting a
GitHub item kind changes from open select -> choose option to activate the
visible kind tab, reducing that filter by one interaction.

Adjacent regressions are Braindump capture and completed history, Planner and
Tasks rail collapse state, desktop pinning and horizontal scrolling, mobile
Braindump navigation, search and relationship filters, loading and pagination,
Add/Add to.../drag, focus order and return, read-only/offline behavior, exact URL
capture, task provenance, and the provider-neutral capability/MCP contracts.

### Current pattern evidence

The accepted research in this document already establishes one contextual
work-rail footprint, provider-neutral explicit capture, and direct placement.
It rejects a provider destination, permanent second rail, and automatic import.
That evidence was revalidated against current first-party product documentation
on 2026-08-25:

- [Sunsama](https://help.sunsama.com/docs/integrations/linear/) exposes connected
  integrations as icons in an existing side panel; selecting its Linear icon
  opens browsable source work, and a source item can be added directly or
  dragged into the plan. Uredan adopts the visible source switch and keeps its
  stricter read-only task-authority boundary.
- [Morgen](https://www.morgen.so/guides/import-tasks-from-your-external-tools)
  presents connected tools in one task panel, supports per-integration views,
  and keeps source filtering and calendar placement within that panel. Uredan
  adopts the single contextual source footprint, not Morgen's treatment of
  observed provider rows as already-imported tasks.

The provided running-product evidence and current code also show that Uredan's
shared `SidePanel` already owns the correct desktop stacking, responsive
surface, collapse action, focus treatment, and scroll geometry. Reusing it for
GitHub fixes the visual defect without a new panel primitive.

### Options and rejected alternatives

1. Keep **Available work** at the bottom and patch only its z-index. Rejected
   because it fixes visibility but leaves configured sources hidden after the
   task stack and retains a generic provider-agnostic entry instead of the
   requested source model.
2. Add one permanent rail per provider. Rejected because it reduces the visible
   planning destination, conflicts with ADR 0038, and creates an integration
   dashboard beside the Planner.
3. Add provider icons to authenticated top-level navigation. Rejected because
   integrations are contextual capture sources, not app destinations.
4. Keep one existing rail and place an icon tablist above its panel header:
   Braindump first, then configured providers. Use the shared side-panel shell
   for every selected source, and replace GitHub's item-kind select with visible
   **All**, **Issues**, and **Pull requests** tabs. Selected because it makes the
   current choices discoverable, preserves rail width and context, fixes the
   desktop stacking defect structurally, and reduces filtering steps.

### Recommended integration and before/after steps

Render one horizontally bounded **Work sources** tablist as the first content
inside the existing rail surface. The Braindump tab uses Uredan's dedicated
Inbox glyph and accessible name **Braindump**. GitHub uses the approved neutral
GitHub mark and accessible name **GitHub**. The selected source expands to show
its small text label beside the icon; inactive sources remain icon-only with
complete accessible names and tooltips. Icons remain recognition metadata; the
active surface and accessible selected state do not depend on provider color.
Source pills use the 28 px compact visual tier inside a 44 px single-line row
with 8 px vertical padding. At coarse-pointer widths, that compact visual stays
centered inside an effective 44 px target instead of making the pill itself
tall. The selected pill uses the quiet secondary surface without an inset
border, and the unified row remains flat with its content rather than adding a
horizontal separator.
Arrow keys move among tabs and activate the focused source. Pointer and touch
activate the same tab directly.

Braindump retains its heading, composer, task stack, Sort, completed history,
and collapse behavior. GitHub uses the same shared side-panel shell without a
second source-specific heading, description, logo, or introductory helper
sentence; its selected source tab carries that identity, while the collapse
action remains at the end of the source row. Search is the first panel content.
A visible **All / Issues / PRs** tablist replaces only the item-kind select,
using the same Issue
and Pull request glyphs as result rows. The remaining filter visibly reads
**Relationship: All**, **Relationship: Assigned**, and so on instead of exposing
a raw enum value. **All** preserves ADR 0038's default all-unlinked overview.
Result rows, Add, Add to..., drag, and Load more keep their existing authority.
Connection management remains exclusively in Settings and is not duplicated in
the source panel.

GitHub Discussions are accepted by
[ADR 0051](../adr/0051-read-only-github-discussions-work-sources.md). The kind
tablist includes **Discussions** whenever GitHub Available work is shown.
Missing Discussions permission yields an empty list rather than hiding the tab.
The updated journey is recorded in [GitHub Discussions Available work](#github-discussions-available-work).

### State, responsive, accessibility, and data contract

- Desktop keeps one pinned 320 px rail. Every selected source uses the shared
  side-panel stacking contract above the Planner ambient mask and scrolls its
  own bounded content without moving the continuous day rail.
- At 375 px, the same source tablist is the first row of the flat Braindump
  destination. Compact source visuals remain centered inside at least 44 px
  touch targets and the selected source replaces the content in place without
  document overflow or cross-screen drag.
- The tablists use standard tab semantics, roving keyboard focus, visible focus
  rings, selected state beyond color, complete icon names, a selected-source
  text label, and immediate state changes under reduced motion. Switching source
  leaves focus on the selected tab. Collapsing the desktop rail uses its existing
  labelled control in the source row and returns through the authenticated
  Braindump toggle.
- Loading preserves source tabs, header, search and filter geometry. Empty,
  query-empty, error, stale, offline, read-only, busy, pagination, duplicate,
  and rollback behavior stays scoped to GitHub. Switching back to Braindump
  never clears its composer draft or task state.
- No task schema, work-source schema, owner/entitlement rule, provider
  permission, source identity, browser route, application capability, or MCP
  contract changes. The selected kind still submits the existing optional
  `itemKind` filter.

### Verification plan

- Add a shared source-tab story covering active semantics, direct activation,
  arrow-key navigation, accessible icon names, focus, narrow width, dark mode,
  and reduced motion.
- Extend Braindump and Available work stories with the source tablist. Verify
  the GitHub panel uses the shared side-panel surface without a redundant
  provider header or introductory helper text, compact selected source text
  expands without overflow, icon-labelled type tabs call the existing filter
  callback, the relationship value remains contextual and capitalized, no
  Settings link is duplicated, and loading, empty, error, stale, read-only,
  pagination, Add, and Add to... states remain available.
- At 1280 px, switch Braindump -> GitHub -> Braindump in Planner and Tasks;
  assert the selected panel occupies the rail above the ambient mask, the day
  or task result stays visible, the horizontal scroll anchor does not move, and
  rail collapse/reopen remains predictable.
- At 375 px, switch sources with touch and keyboard, assert 44 px targets, no
  horizontal overflow, preserved Braindump draft/content, complete Add/Add to...
  flow, and unchanged bottom navigation.
- Re-run work-source hook and application contracts, Planner/Tasks/Braindump
  regression coverage, shared UI and Storybook accessibility, formatting,
  architecture, MCP, lint, typecheck, tests, and relevant builds.

## Unified source header and contextual Add impact

Reviewed: 2026-08-25

Related decisions: [ADR 0038](../adr/0038-read-only-github-work-sources.md)
and [ADR 0040](../adr/0040-bounded-provider-integration-platform.md).

### User outcome and frequency

An owner can use the work rail without reading a second header that repeats the
selected source. The source row itself identifies the panel, keeps collapse at
the trailing edge, and exposes only the selected source's compact contextual
action. On GitHub rows, direct **Add** places the linked task in the current
deterministic destination: Planner's selected URL day, saved-local Today when
no day is selected in the URL, or the current writable Tasks destination.

Source switching and Braindump capture are frequent; sorting, relationship
filtering, and external-item capture are contextual. Success means the rail has
one header row, direct Add remains one action, and Add's destination is clear
from its accessible name and directional affordance.

### Existing journey and regression surface

The 2026-08-25 desktop and narrow screenshots and the current shared stories
show two stacked Braindump identity rows: source tabs, then a Braindump heading
with Sort and collapse. GitHub already suppresses its second title row, but its
relationship select consumes a full content row. Result actions currently put
a wide direct Add first and an outlined Add to... picker second, while the
client hook sends direct Planner Add to Braindump.

The source switch, sort, filter, direct Add, and Add to... step counts remain
one, one, two, one, and two activations respectively. The regression surface is
source-tab wrapping and roving focus, collapse placement and focus return,
Braindump Sort state, search and type filters, relationship loading/empty
results, default destination and URL state, item busy/error rollback, touch
targets, narrow overflow, drag placement, Tasks contextual capture, and
browser/MCP use of the same canonical create-task capability.

### Current pattern evidence

The accepted contextual-source research above was revalidated against the
current `WorkSourceTabs`, `SidePanel`, `BraindumpPanel`, `AvailableWorkPanel`,
Planner/Tasks hosts, Storybook stories, and screenshots. It already selects one
contextual rail, selected-source identity in the source row, inline controls,
and a labelled no-drag placement alternative. The shared side-panel action
region already places contextual actions before collapse, and existing dropdown
menus already provide labelled keyboard/touch selection with focus return.
This is an exact consolidation of accepted Uredan patterns, so additional
external-product research would not change the insertion point or hierarchy.

### Options and rejected alternatives

1. Keep the Braindump heading row and reduce its height. Rejected because it
   still repeats the selected source and separates contextual actions from the
   source identity they affect.
2. Put all source actions in every header state. Rejected because Braindump Sort
   and GitHub relationship filtering do not apply to one another.
3. Keep a full-width relationship select in content. Rejected because it gives
   a secondary filter the same visual weight as search and item-kind selection.
4. Use one wrapping source header, render the active source action before the
   persistent collapse control, move relationship choices to an anchored icon
   menu, and make direct Add use the host's deterministic current destination.
   Selected because it removes repetition without hiding capabilities or adding
   a new surface.

### Recommended integration and before/after steps

Render `WorkSourceTabs` as the side-panel header even when Braindump is the only
available source. Source buttons wrap within their portion of the row when
future providers exceed one line; the trailing action region remains visible at
the top-right. Braindump shows the existing sort menu as an icon-only control,
without a visible **Sort** label. GitHub shows an icon-only **Filter GitHub work**
menu whose mutually exclusive relationship choices preserve All, Review
requested, Assigned, Authored, and Available. Collapse is always the last
header action on desktop and retains its current accessible name.

Remove the duplicate Braindump heading when source navigation is present; keep
the shared component's ordinary heading fallback when it is used without source
navigation. Search and All/Issues/PRs remain the first GitHub content controls.

For each GitHub item, place the small ghost **Add to...** menu first and the
primary **Add** action at the right edge. Direct Add shows a right chevron and
names its exact destination accessibly, such as **Add ... to Today**. Planner
uses the selected day, which initializes from `date` and otherwise Today; Tasks
uses its current deterministic capture destination and retains Braindump only
when no contextual destination exists. Add to... continues to expose the full
valid destination set and never guesses.

### State, responsive, accessibility, and data contract

- The source list wraps instead of horizontally scrolling. Compact 28 px source
  visuals retain at least 44 px coarse-pointer targets. Contextual actions and
  collapse remain reachable, icon-labelled, tooltip-labelled, focus-visible,
  and last in header order; reduced motion remains immediate.
- The relationship menu reports the active value in its accessible label and
  checked state. Choosing a value closes the menu, returns focus to the trigger,
  and reuses the existing debounced loading, empty, error, retry, pagination,
  and reset-to-All behavior.
- Read-only, stale, offline, and busy states disable both Add paths. A failed
  direct Add leaves the source row, item, chosen destination, and focus context
  available for retry. No destructive behavior is introduced.
- The existing create-task destination union, ownership, entitlement,
  idempotency, source-link authority, browser route, and MCP capability are
  unchanged. Only the already-validated destination chosen by the host changes.

### Verification plan

- Extend shared source-tab stories for a single Braindump source, many-source
  wrapping, contextual action order, persistent collapse, arrow navigation,
  375 px touch targets, dark mode, and reduced motion.
- Extend Braindump and Available work interaction stories to prove the duplicate
  heading and Sort label are absent, the sort menu still works, the relationship
  icon menu exposes checked choices and focus return, and Add to... precedes a
  right-aligned direct Add with the exact destination name.
- Cover Planner default destination for explicit `date` and no-date/Today state,
  plus deterministic Tasks-view Add, read-only/stale/busy disabling, failure
  preservation, direct Add, Add to..., drag, loading, empty, error, and pagination.
- Inspect the complete rail at desktop and 375 px for one header, wrapping,
  action order, no overflow, preserved Braindump draft/content, and unchanged
  Planner or Tasks context. Run shared UI, Storybook accessibility, focused
  browser tests, formatting, architecture, MCP, lint, typecheck, tests, and
  relevant builds.

## GitHub refinement filters and automatic new-source cue impact

Reviewed: 2026-08-25

Related decisions: [ADR 0038](../adr/0038-read-only-github-work-sources.md)
and [ADR 0040](../adr/0040-bounded-provider-integration-platform.md).

### User outcome and frequency

An owner can narrow GitHub work by Organization, Repository, Status, Updated
date, and the existing Relationship choice without giving each secondary filter
a permanent row. When Uredan has fetched newly available GitHub items that this
device has not shown, the inactive GitHub source carries one quiet blue dot.
After the owner selects GitHub, each newly rendered item carries its own quiet
blue dot for that continuous source visit, so the owner can identify exactly
which rows caused the source cue. The source cue disappears automatically after
a successful GitHub item list is rendered; there is no mark-read command or
provider mutation.

Filtering is contextual during planning. Source awareness is ambient and must
not add a recurring review step. Success means one existing header action owns
all secondary filters, the first unfiltered page remains the overview, and the
cue helps an owner notice new work without becoming a notification center.

### Existing journey and regression surface

The current shared GitHub panel already loads every active unlinked Issue and
Pull request, exposes visible kind tabs and Search, and puts Relationship in an
icon menu in the unified source row. The application contract already accepts
repository container and lifecycle filters, retains organization/repository and
provider update time in the owner-scoped projection, and uses one opaque cursor
ordered by update time. The browser currently submits only item kind,
relationship, query, and cursor.

The filter step remains open filter -> choose value. The new-source and new-row
step delta is zero: the owner continues to select GitHub normally, the source
cue clears only after results render, and the rendered rows identify the new
items without another action. Adjacent regressions are source-tab wrapping and
roving focus, loading/error/empty behavior, active-filter indication,
organization and repository dependency, cursor reset and Load more consistency,
exact-URL capture, Add/Add to.../drag, owner isolation, narrow overflow, and
browser/MCP schema parity.

### Current pattern evidence

ADR 0038 and the accepted research in this document already require explicit
organization/repository, lifecycle, relationship, and provider-update-time
filtering in the same contextual Available work journey. The current
`WorkSourceTabs`, `AvailableWorkPanel`, dropdown-menu primitives, owner-scoped
projection, and local presentation-preference patterns were revalidated on
2026-08-25. This is a narrow completion of that exact accepted pattern, so new
external-product research would not change its insertion point or authority.

### Options and rejected alternatives

1. Add four full-width selects above results. Rejected because it consumes most
   of the narrow rail before any work item and repeats the hierarchy already
   owned by the header filter action.
2. Use free-text organization and repository inputs. Rejected because it makes
   owners guess exact provider metadata and produces avoidable empty states.
3. Persist account-level unread rows and expose a mark-read action. Rejected
   because it adds a new user-data workflow, mutation capability, cross-client
   contract, and inbox semantics for a quiet source cue.
4. Store provider timestamps or content in local storage. Rejected because a
   timestamp can miss newly discovered older work and provider content is not
   required for presentation state.
5. Extend the existing filter menu with named Organization, Repository, Status,
   Updated, and Relationship groups, return bounded owner-scoped source facets,
   retain a bounded device-local set of opaque Uredan item IDs, and snapshot
   newly rendered IDs into ephemeral per-visit presentation state before
   acknowledging them. Selected because it keeps one compact control, preserves
   exact filters and cursor semantics, identifies the exact new rows without a
   second persistent read model, avoids provider data at rest in browser
   preferences, and does not widen provider authority.

### Recommended integration and before/after steps

Keep Search and the visible All/Issues/PRs tabs as the first content controls.
The filter icon in the selected GitHub source row opens named choices for:

- **Relationship:** All relationships, Review requested, Assigned, Authored,
  and Available;
- **Organization:** All organizations plus owner-scoped organizations returned
  by the available projection;
- **Repository:** All repositories plus repositories available for the selected
  Organization;
- **Status:** Active, Open, Draft, Closed, and Merged; and
- **Updated:** Any time, Past 24 hours, Past 7 days, and Past 30 days.

Changing any filter resets pagination. Load more submits the exact same filter
set and cursor. Choosing a different Organization clears a Repository that no
longer belongs to it. The trigger reports the number of active secondary
filters accessibly and uses the existing selected/active treatment rather than
a provider color.

When a successful unfiltered first page contains an item ID absent from the
device ledger, mark the inactive source tab with one small blue dot and include
**new items** in its accessible name. Selecting GitHub does not clear the cue
during loading, error, or an empty failed response. Once a successful list of
items renders, add those rendered opaque IDs to the per-owner, per-provider
ledger and clear the cue for that page automatically. Bound and version the
ledger, fail closed without breaking discovery when browser storage is
unavailable, and never store titles, repositories, URLs, provider identities,
or payloads. The cue describes newly seen source items on this device; it is not
GitHub read/unread state and is intentionally not synchronized across clients.

Before merging the successfully rendered IDs into that ledger, snapshot the IDs
that were previously absent and show one blue dot on each corresponding row.
Keep those row markers through search, filter changes, refresh, and Load more
during the same continuous GitHub visit; newly rendered unseen items join the
snapshot. Switching to another source ends the visit and clears only the
ephemeral row markers. Returning to GitHub does not mark those already-seen rows
again. Loading or error results neither acknowledge IDs nor clear an existing
visit snapshot, while owner/device identity changes clear the snapshot. This is
automatic recognition state, not a provider read receipt or durable Uredan
workflow state.

### State, responsive, accessibility, and data contract

- The filter menu remains keyboard, pointer, and touch operable, returns focus
  to its trigger, exposes checked states and group names, and fits/flips within
  the 320 px rail and 375 px viewport without document overflow.
- Filtered loading retains current selections. Empty text distinguishes a
  filtered result from a globally empty source. Error and retry preserve the
  exact filter set; stale/read-only rows remain readable under existing rules.
- Organization and repository facets are owner-scoped, content-minimal
  projection metadata. The application and MCP discovery schema gain the same
  optional organization and updated-after inputs and filter-facet output; no
  GitHub permission, source identity, task mutation, or connection contract
  changes.
- The blue dot uses visual position plus an accessible **new items** name, is
  never the sole selected-state cue, carries no count, and does not announce
  globally. A marked row prefixes its source link's accessible name with **New
  item:** while leaving the visible title unchanged, so row identity is not
  color-only. Storage failure leaves the cue conservative and never blocks
  work.
- No destructive behavior, new top-level destination, recurring Planner step,
  provider write-back, or schema migration is introduced.

### Verification plan

- Extend application schema and browser-route tests for organization,
  repository, lifecycle, updated-after, unknown-parameter rejection, and facet
  output. Verify MCP generation/checks continue to expose the same versioned
  discovery capability.
- Extend repository integration coverage for organization, repository, each
  lifecycle state, updated-after boundaries, owner isolation, facet
  deduplication, exact-identity ranking, and cursor consistency.
- Extend hook tests for validated facets, filter query construction, dependent
  repository reset, bounded seen-state parsing/writes, storage failure, and
  automatic cue clearing only after a successful rendered list. Cover the
  difference between already-seen and newly rendered IDs and the ephemeral
  visit snapshot lifecycle.
- Extend Available work and Work source stories for every filter group, active
  trigger state, focus return, inaccessible/empty facet choices, inactive new
  dot plus accessible name, exact per-row new dots, selected-source clearing,
  375 px touch/overflow, dark mode, and reduced motion.
- Inspect Planner at desktop and 375 px with no seen ledger, an existing ledger,
  loading, error, empty, and new-item refresh. Re-run focused application,
  database, hook, shared UI, Storybook accessibility, architecture, MCP, lint,
  typecheck, tests, and relevant builds.

## Exact source-identity compatibility impact

Reviewed: 2026-08-24

Related decisions: [ADR 0038](../adr/0038-read-only-github-work-sources.md),
[ADR 0040](../adr/0040-bounded-provider-integration-platform.md), and
[ADR 0042](../adr/0042-online-plural-source-link-transition.md).

### Outcome, frequency, and insertion point

An owner who can see the same immutable GitHub issue or pull request through
more than one retained observation must see it once in **Available work**. Once
that exact source is linked, every duplicate observation must disappear, and a
concurrent Add must resolve to the authoritative existing task instead of
creating another one. Provider refresh may repair legacy source identity only
for items whose exact identity GitHub confirmed in that refresh.

The insertion points remain the existing contextual Available work panel,
direct Add/Add to.../drag capability, linked-task provenance, Settings refresh,
disconnect, and cleanup paths. This compatibility release adds zero controls,
routes, prompts, modals, focus transitions, or standard-flow steps. Ordinary
task capture and every non-GitHub journey remain unchanged.

### Current journey evidence and selected option

The current panel, its shared Storybook states, the Planner and Tasks hosts,
the client pagination/capture hook, and the browser/MCP application projection
were revalidated in code. They expose only one representative item ID and the
existing bounded source summary; raw canonical identity and its digest are not
browser data. A separate authenticated local account containing deliberately
duplicated provider observations was not available, so a running-product pass
would not exercise this server-only condition. The existing Default, Empty,
Loading, Error, Stale, and ReadOnlyNarrow stories remain the visual baseline.

The accepted Sunsama, Akiflow, Morgen, and Linear evidence in this document was
revalidated for the exact pattern: sources remain distinct until explicit
capture, already-imported work is hidden, and one durable provider identity is
the deduplication boundary. The selected option performs exact raw-identity
deduplication and exclusion on the server before cursor pagination, retains the
legacy item path during transition, and treats the digest only as a bounded
index surrogate whose equality is checked against the raw tuple. Client-only
deduplication, title/URL matching, automatic import, and digest-only identity
authority remain rejected.

### Responsive, input, and state behavior

Desktop, narrow viewport, 200% zoom, touch, keyboard, focus, loading, empty,
error, stale, offline, read-only, disabled, reduced-motion, rollback, and
destructive presentation remain unchanged because the rendered component and
public schemas do not change. Deduplication happens before the first page and
each subsequent cursor page, so a page cannot appear empty merely because its
physical rows were duplicates. A failed identity check creates no task, link,
receipt, projection update, or repair; the existing source row and initiating
focus remain available with the existing content-free error. Disconnect and
account deletion remain usable and retain stale task provenance without
repairing identity from stored data.

### Whole-journey regression plan

- Prove exact duplicate observations render once before page limiting and do
  not repeat or skip across stable cursor pages, including equal timestamps,
  filters, owner isolation, legacy-null canonical rows, state-null active links,
  detached history, and disagreeing raw-versus-legacy identities.
- Prove direct Add, Add to..., drag, Quick Add exact-URL capture, browser, and
  MCP all keep their v1 inputs and projections while the transactional writer
  dual-writes complete raw identity and digest, replays receipts, and returns
  the existing task for an exact concurrent association.
- Prove provider refresh repairs only identities present in that exact
  confirmed response, increments the linked task revision once, and rolls back
  every item, observation, link, and revision change on mismatch or collision.
- Prove refresh, disconnect, account deletion, retention, and maintenance never
  infer identity from title or URL, never mutate detached history, and never
  delete an external item with any retained non-null link reference.
- Prove webhook refreshes remain sequential per owner but independent across
  owners, a failed connection does not starve that owner's later connections,
  account deletion disconnects sequentially, and local disconnect commits
  before best-effort provider revocation.
- Prove a deployed-version observation writer and compatibility refresh retain
  provider/observation-before-item lock ordering, with bounded fail-closed
  contention and a clean retry instead of a mixed-version deadlock.
- Re-run the existing Available work shared stories, Planner and Tasks hosts,
  linked-source details/unlink, ordinary Quick Add, Calendar provenance,
  offline projection, read-only entitlement, architecture, MCP parity,
  PostgreSQL migration, and desktop/mobile regression suites.

## GitHub Connect CSP correction impact

Reviewed: 2026-08-21

### User outcome and frequency

The occasional Settings setup journey must let an eligible signed-in owner
submit **Connect GitHub**, follow Uredan's server-generated authorization
redirect to GitHub, and return to the same Integrations section. The production
journey currently stops after the submit because the application Content
Security Policy permits the Google authorization destination but not GitHub's
exact authorization origin.

### Insertion point and step delta

The insertion point remains the existing **Connect GitHub** form on canonical
`/settings/integrations`. The expected sequence remains Connect, GitHub-owned
authorization, then return to Uredan, so the correction adds zero controls,
prompts, modals, or standard-flow steps and changes no copy, layout, focus
order, or provider authority.

### Current pattern evidence and options

The running production product was revalidated in Microsoft Edge at the
installed-app setup return. Its console reported that the form submission to
Uredan's GitHub connect route violated `form-action`; the route's redirect
destination was absent from the exact allowlist. Google Calendar already uses
the accepted pattern: submit to a same-origin route and allow only the exact
provider authorization origin needed by the redirect.

After that redirect correction was released, the same production journey was
revalidated through GitHub authorization. GitHub returned to the exact Uredan
callback, the owner/session-bound transaction validated, and Uredan returned a
generic connection error before saving an account. The callback must therefore
retain its content-free public failure while recording only an allowlisted
internal completion stage and provider failure class. OAuth codes, tokens,
state, cookies, user identity, installation identity, and provider response
content remain excluded from logs.

The subsequent preserved production Network trace showed GitHub returning the
OAuth authorization-server issuer (`iss`) with the code and state. Uredan's
callback rejected that standards-based parameter before dispatching completion.
The selected correction accepts exactly one issuer with the exact GitHub OAuth
value while still rejecting a missing, duplicated, unexpected, or different
issuer. This adds no user-visible step and keeps callback data out of telemetry.

After the issuer correction, production completed token exchange, identity
lookup, and credential persistence but repository discovery failed while
signing an installation request. GitHub downloads App private keys in PKCS#1
form, while the original signer accepted only PKCS#8. The selected correction
parses the provider-generated RSA key and normalizes it to PKCS#8 only in memory
before signing. It neither changes the secret at rest nor logs key material.

With signing corrected, a bounded production replay reached every installed
repository and isolated one valid issue actor whose GitHub App login used the
standard `[bot]` suffix. Repository and installation owners retain their
stricter login grammar; only issue, pull-request, assignee, and reviewer actors
accept the exact optional suffix. Other punctuation and control characters
remain rejected, and actor identities are still used only for relationship
classification.

After the provider response became valid, the released production refresh
reached installation persistence but rolled back while refreshing linked-task
projections. The correlated projection query interpolated Drizzle table aliases
as standalone relation names, so PostgreSQL rejected the nonexistent
`snapshot_item` relation even when the owner had no linked GitHub tasks. The
selected correction references the actual owner-scoped projection tables in
those subqueries. It changes no user step or authority boundary and retains the
transactional rollback behavior for genuine persistence failures.

The repaired production journey then confirmed the staged owner account as
healthy across two GitHub App installations and five granted repositories. The
mobile Braindump opened Available work, loaded its first 25 unlinked items, and
showed no provider error. After that proof, the production owner-cohort variable
was removed. With the global platform and GitHub gates still enabled, absence of
that optional cohort makes the existing Settings and Available work journey
available to every authenticated owner; each owner must still authorize GitHub
and choose repository access in GitHub's installation UI.

Broad `https:` form submission, wildcard form targets, client-side navigation,
and a second GitHub setup action are rejected. The selected correction adds
only `https://github.com` to the existing `form-action` allowlist and retains
the server-owned POST, PKCE, owner/session-bound state, and exact callback.

### Responsive, input, and state impact

Desktop, narrow viewport, touch, keyboard, focus, loading, empty, error,
disabled, read-only, rollback, and destructive behavior remain unchanged
because no rendered component or interaction contract changes. The submit
keeps its native keyboard and touch behavior. Provider-off and read-only states
still disable the action, and authorization cancellation or failure still
returns through the existing scoped Settings outcome. Reduced motion and
offline presentation do not apply to the external browser navigation itself.

### Adjacent regression surface

Preserve the Google Calendar OAuth destination, deny arbitrary form targets,
keep the GitHub form relative and POST-only, and do not widen script, connect,
frame, image, or navigation policy. Existing account, installation,
disconnect, feature-gate, entitlement, callback, and MCP contracts remain
unchanged.

### Whole-journey verification

- Assert the generated application CSP allows `'self'`, the exact Google
  authorization origin, and the exact GitHub authorization origin while still
  rejecting wildcard and scheme-wide form targets.
- Assert the Settings GitHub connect action remains a relative same-origin
  POST and the authorization route still returns its server-generated GitHub
  redirect under the existing security checks.
- Assert token exchange failures are parsed into bounded internal classes and
  completion telemetry contains only the event, stage, and allowlisted reason;
  provider payloads and OAuth material must never be logged.
- Assert the callback accepts exactly one GitHub OAuth issuer and rejects a
  missing, duplicated, unexpected, or non-GitHub issuer before completion.
- Assert installation-token signing accepts GitHub's generated PKCS#1 App key
  without retaining or logging normalized key material.
- Assert provider normalization accepts bounded GitHub App actor logins ending
  in `[bot]` without widening repository-owner or installation-owner grammar.
- Run installation and item replacement against disposable PostgreSQL and
  prove the owner projection refresh persists a healthy installation and makes
  its unlinked work available without referencing synthetic alias relations.
- In the released production application, submit **Connect GitHub**, confirm
  GitHub authorization loads, return through the exact callback, and verify the
  connected identity and granted repository count without exposing private
  work content.
- Recheck Google Calendar authorization entry and the provider-off/read-only
  disabled states as adjacent regressions.

## User outcome and frequency

A signed-in Uredan owner who works in GitHub can review every active, unlinked
issue or pull request in the repositories they connected, then create one
linked Uredan task with a direct **Add** action or by dragging the source item
to a valid Planner or Tasks destination. GitHub remains authoritative for the
issue or pull request. Uredan remains authoritative for the resulting task,
including its title, notes, List, Labels, planned date, scheduled time,
estimate, due date, recurrence, reminder, completion, and Trash lifecycle.

Connection and repository-access management is occasional. Reviewing available
work and adding or placing an item may happen during daily capture and
planning. Reading the source identity and current GitHub state may happen on
every Planner or Tasks visit after a linked task exists.

Success means the owner can:

- connect one or more GitHub identities through a least-privilege GitHub App;
- use only repositories made available to that app installation;
- review all active issues and pull requests that do not have a current Uredan
  task association, with optional source, repository, type, state, and
  relationship filters;
- click **Add** to create one linked task in Braindump, or drag the item to a
  valid Planner or Tasks destination to create and place it atomically;
- use a labelled non-drag **Add to...** alternative on keyboard and touch, or
  recognize an exact pasted GitHub URL in Quick Add;
- open the exact source in GitHub and see its last-confirmed type, repository,
  number, relationship, and lifecycle state;
- keep planning, editing, completing, moving, duplicating, recurring, and
  deleting the Uredan task without changing GitHub; and
- disconnect GitHub without deleting Uredan tasks or leaving credentials in
  Uredan.

The feature does not make Uredan an issue tracker, code-review client, general
GitHub browser, notification inbox, or automation engine.

## Existing journey and regression surface

### Current Uredan journey

Authenticated Settings already owns the canonical **Integrations** route after
Notifications and before Subscription. Google Calendar establishes the
accepted pattern: one provider heading, independently manageable accounts,
provider-owned authorization, scoped failure and cleanup, and no top-level
application destination.

The authenticated shell already owns one non-modal Quick Add surface. The
ordinary flow is open Quick Add, enter a title, optionally add details, and add
the task to Braindump. Exact title drafts, optional properties, attachments,
idempotency, offline durability, Escape behavior, and focus return already have
one owner-and-session-bound contract. Existing title suggestions never change a
draft until the user explicitly accepts a result.

Planner already supports pointer, touch-hold, and keyboard movement among
Braindump, visible day columns, and Weekly Backlog. Tasks already derives a
deterministic composer configuration for a view only when one new task can be
made to satisfy that view without guessing. Today inherits planned today, All
inherits no property, Important inherits high priority, and List or compatible
filter views inherit their exact deterministic properties. Upcoming, Overdue,
Completed, Files, Archived items, Trash, and ambiguous filters are not writable
destinations.

Tasks created from Google Calendar already demonstrate direct one-action task
creation and durable external-source provenance without synchronizing task
edits back to the provider. Calendar events are intentionally excluded from
drag handling today. GitHub must extend the provider-neutral presentation and
reuse the direct-create contract while adding a separately specified
source-item drag contract without changing stable Calendar behavior.

The running authenticated product was not launched because this planning pass
did not have an authenticated local integration environment. The current
journey was traced through the product and brand guides, accepted ADRs,
Settings, Quick Add, Planner drag, Tasks composer-configuration, shared
task-origin components and stories, and existing desktop/mobile end-to-end
coverage. Live competitor accounts were not used; current first-party product
and platform documentation supplied the external evidence below.

### Before and after steps

The ordinary non-GitHub task flow gains zero controls, prompts, modals, or
required steps. The GitHub action is present only after at least one usable
GitHub connection exists.

| Journey                     | Before                                                 | Proposed after                                                                          | Step delta                                                      |
| --------------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Ordinary Quick Add          | Open, enter title, Add task                            | Unchanged                                                                               | 0                                                               |
| Browse available work       | Open GitHub and inspect repositories                   | Open Available work and scan every active unlinked item                                 | One in-product overview                                         |
| Add available item          | Copy from GitHub, open Quick Add, paste/edit, Add task | Click Add; create one linked Braindump task                                             | One direct action replaces copying                              |
| Place available item        | Create task, then move it                              | Drag to Braindump, a Planner day/Backlog, or a deterministic Tasks destination and drop | Creation and placement become one atomic gesture                |
| Keyboard or touch placement | Create task, then use Plan or properties               | Open Add to..., choose one valid destination                                            | One labelled non-drag path                                      |
| Exact GitHub URL            | Paste URL as ordinary title text, edit, Add task       | Paste URL, explicitly accept suggestion, Add task                                       | +1 explicit acceptance; ignoring it preserves the old text path |
| Connect GitHub              | Not available                                          | Settings, Integrations, Connect GitHub, GitHub-owned authorization/installation, return | New occasional setup path                                       |
| Read linked source          | Manually retain a URL in task content                  | Use visible GitHub provenance and validated source link                                 | 0 task-mutation steps                                           |
| Complete linked work        | Complete Uredan task manually                          | Unchanged; GitHub state is informational                                                | 0                                                               |

### Adjacent regression surface

The plan must preserve:

- ordinary title-only Quick Add, smart directives, attachments, draft restore,
  offline queueing, and submit focus;
- Planner and Tasks drag collision, insertion, ordering, cancellation,
  auto-scroll, keyboard announcements, touch scrolling, and optimistic
  rollback;
- Braindump, task details, task selection, context menus, duplicate,
  recurrence, checklist conversion, Trash, restore, and permanent deletion;
- Google Calendar connection, event projection, event-to-task creation, task
  provenance, provider URL validation, and cleanup;
- Settings route order, desktop sidebar, narrow selector, callback return,
  account deletion, sign-out, read-only entitlement, and feature-off redirects;
- browser/offline replica owner and session fences;
- application/browser/MCP capability parity and stable existing contracts;
- 375 px, 200% zoom, touch targets, keyboard order, Escape unwinding, focus
  return, reduced motion, light/dark themes, and safe-area behavior; and
- logs, analytics, runtime events, and notifications remaining free of task and
  provider content.

## Current pattern evidence

Reviewed from current official documentation on 2026-08-16:

- [Sunsama's GitHub integration](https://help.sunsama.com/docs/integrations/github/)
  uses a GitHub App, lets the user control organization and repository access,
  requests read-only Issues and Pull Requests access without source-code
  access, supports pulling issues and pull requests into the task list, and
  recognizes a pasted GitHub issue URL. Its documented
  [Linear source panel](https://help.sunsama.com/docs/integrations/linear/) lets
  users hide already imported items and drag an issue into the task list or
  calendar. Uredan adopts an unlinked-by-default overview, explicit task
  creation, repository-scoped access, direct placement, and exact-URL
  recognition, but not provider write-back or activity-based daily review.
- [Akiflow's GitHub integration](https://product.akiflow.com/help/articles/5162538-github)
  imports configured repository work by assignee, Issue/Pull Request kind, and
  optional label selection. Its unified Inbox is discoverable, but automatic
  task import is rejected because Uredan must keep external items distinct
  until the owner explicitly creates a task.
- [Morgen's task integrations](https://www.morgen.so/guides/import-tasks-from-your-external-tools)
  provide one cross-provider task list, per-integration views, source filters,
  and calendar drag placement. Uredan adopts the provider-neutral overview and
  direct placement, but does not treat every discovered source item as an
  existing task.
- [Linear's GitHub integration](https://linear.app/docs/github-integration)
  links issues and pull requests, supports status automation, and can provide
  bidirectional issue synchronization and code review. It demonstrates the
  value of durable source identity and lifecycle state, but its write-back,
  code access, review UI, comments, and workflow automation exceed Uredan's
  day-planning outcome and are rejected for this version.
- GitHub documents that a
  [GitHub App can be limited to selected repositories and separate Issues and
  Pull requests permissions](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/differences-between-github-apps-and-oauth-apps),
  while an OAuth App's broad `repo` scope grants much wider repository access.
  This supports a GitHub App with no Contents permission.
- GitHub recommends selecting the minimum app permissions and explains that
  permissions determine both API access and available webhook events in
  [Choosing permissions for a GitHub App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app).
- GitHub's current
  [review-request endpoints](https://docs.github.com/en/rest/pulls/review-requests)
  and [issue and pull-request search filters](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/filtering-and-searching-issues-and-pull-requests)
  expose requested-review and assigned-work semantics without requiring code or
  review-comment ingestion.
- GitHub's
  [webhook guidance](https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks)
  requires a secret, HTTPS, fast acknowledgement, event/action validation, and
  `X-GitHub-Delivery` handling. GitHub does not automatically redeliver failed
  deliveries, so webhook hints cannot be the correctness authority.
- GitHub recommends expiring user-to-server tokens. Current
  [refresh-token guidance](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens)
  documents eight-hour access tokens and rotating refresh tokens. Uredan should
  enable expiration and encrypt both token types with isolated environment
  keys.

These products and platform mechanisms are evidence, not requirements. Uredan
retains its own information hierarchy, neutral visual language, account model,
task authority, privacy boundary, and application/MCP architecture.

## Options and rejected alternatives

1. **Add a GitHub top-level destination or permanent Planner lane.** Rejected
   because raw issues and pull requests are capture sources, not scheduled
   Uredan work. A new destination would compete with Planner, Braindump, and
   Tasks and add a mode to ordinary planning.
2. **Automatically create tasks for assigned issues and review requests.**
   Rejected because assignment does not establish when or whether the user
   intends to plan the work. It would create clutter, duplicate lifecycle
   authority, and mutate the task system in the background.
3. **Synchronize title, labels, assignees, comments, state, completion, or due
   dates in both directions.** Rejected because the two systems use different
   meanings, requires write permissions, makes conflicts unavoidable, and
   could change team-visible GitHub data from a personal planner.
4. **Render pull-request diffs, files, checks, comments, approvals, or merge
   controls.** Rejected because it requires code and broader repository access
   and turns Uredan into a review client.
5. **Support only pasted URLs.** Rejected as the sole entry because it helps
   while already viewing GitHub but does not let a user review assigned work or
   review requests during planning.
6. **Make Quick Add the only integration browser.** Rejected because the owner
   cannot maintain an overview of every unlinked item or drag a source item to
   a visible destination from a nested picker. It also duplicates discovery if
   an Available work overview exists.
7. **Add a permanent second source rail beside Braindump.** Rejected because it
   would make the already dense Planner and Tasks layouts carry two work rails
   and reduce the visible destination area even while sources are closed.
8. **Use a provider-neutral Available work panel in the existing work-rail
   footprint, with direct Add, drag placement, a labelled Add to... alternative,
   and exact-URL recognition.** Selected because source and destination remain
   visible together on desktop, ordinary Braindump and task creation remain
   unchanged, and no background import or top-level destination is added.

## Recommended integration and before/after steps

### Product boundary

A GitHub item and a Uredan task remain distinct canonical records. A GitHub
item:

- is never created as a task automatically or by background synchronization;
- can produce at most one linked Uredan task while that association remains;
- supplies a bounded default title and read-only source metadata only after an
  explicit Add, Add to..., accepted URL suggestion, or completed drop;
- supplies no task property itself; only the explicit Uredan destination may
  assign a List, Label, priority, planned date, Weekly Backlog week, or exact
  order during atomic creation;
- never assigns an estimate, due date, recurrence, reminder, completion state,
  or fixed Timeline start unless a later destination contract explicitly
  supports that property;
- never changes because its Uredan task changes;
- never completes, reopens, closes, labels, assigns, comments on, reviews, or
  merges anything in GitHub;
- never exposes its body, comments, reviews, diff, files, commits, checks,
  deployment data, other participants, or raw API payload to Uredan; and
- remains outside Planner, Braindump, Tasks search results, saved-view
  criteria, notifications, Timeline, and task history until a Uredan task is
  explicitly created.

The linked task remains an ordinary canonical task. Its GitHub relationship is
read-only provenance, not organization, placement, deadline, progress, or
completion truth.

### Settings and connection management

Add **GitHub** as a second provider group on canonical
`/settings/integrations`, after Google Calendar. Use one provider-approved mark
beside the visible provider name and the copy:

> Turn issues and pull requests into tasks. Uredan cannot change GitHub.

Do not add a top-level navigation destination, onboarding step, permanent
second Planner rail, provider color family, profile avatar, organization logo,
or account-wide GitHub mode. The ordinary Settings shell, Stone surfaces,
Figtree type, Lucide action icons, focus treatment, and 44 px touch targets
remain authoritative.

One Uredan owner may connect multiple GitHub identities, such as work and
personal accounts. Each account section uses the verified GitHub login as text
and exposes:

- connection state and last-confirmed update;
- available GitHub App installations and their account or organization name;
- the number of repositories currently granted to the installation;
- **Install GitHub App** when no repository installation is available;
- **Manage repository access** as a validated GitHub-owned external action;
- conditional **Reconnect**; and
- **Disconnect account**.

Installation and repository selection remain GitHub-owned. Uredan does not add
a duplicate repository-selection form. Available work includes every active
Issue and open or draft Pull Request in the repositories granted to the app,
subject to explicit pagination; assignment, requested-review, authorship, item
kind, repository, and provider are filters rather than hidden inclusion rules.
A pending organization-owner approval stays scoped to that installation and
does not block other accounts or local task work.

The preferred setup is one GitHub-owned handoff that authorizes the identity
and installs or selects the app where the user has permission. When an
organization requires owner approval, Uredan returns to the same account
section with a quiet pending state and a **Manage request on GitHub** action.
No polling screen or Uredan setup wizard blocks Settings.

Disconnect uses one confirmation because it immediately interrupts an external
integration. It names the GitHub login, states that GitHub data will stop
updating, and explains that existing Uredan tasks remain. Uredan revokes and
purges that user's local credentials and provider cache. It must not uninstall
a GitHub App installation because the installation may be organization-owned
or used by another Uredan owner. When remote authorization revocation cannot be
confirmed, Uredan still removes local credentials and provides a validated
GitHub settings link for manual review.

### Available work overview and rail

After at least one usable work-source connection exists, expose one
provider-neutral **Available work** action in the authenticated Planner and
Tasks context. It is not app navigation and is absent when the platform gate is
off or no source is connected. It opens the same non-modal source panel from
either surface.

On desktop, Available work occupies the existing optional work-rail footprint
rather than adding another permanent column beside Braindump. Switching the
rail from Braindump to Available work is explicit and reversible; closing it
returns the exact prior rail state and focus. Planner day columns or Weekly
Backlog, and Tasks local navigation and results, remain visible and interactive
while the source panel is open so a source row can be dragged to them.

Available work contains every active item in configured provider scope whose
exact owner/provider/resource identity has no current task association. The
default is **All unlinked**, not only work assigned to the owner. The panel has:

- one search field matching bounded title, source container name, and item
  number;
- provider, account, repository or project, item-kind, lifecycle-state, and
  relationship filters shown only when applicable;
- a recent-first unified result list with visible provider, item kind,
  repository or project and number, current state, and owner relationship;
- an explicit **Load more** action with stable cursor ordering;
- one direct **Add** action and one labelled **Add to...** non-drag action per
  item; and
- one **Manage connections** link to Settings for recovery or access changes.

Resolved provider history is not part of the default availability set: version
one excludes closed Issues and closed or merged Pull Requests. A future
explicit history filter may reveal them, but an unbounded provider archive must
not be loaded merely because it is unlinked. Search remains restricted to the
provider scope granted by its connection and never becomes an arbitrary GitHub
query language.

Clicking **Add** is one direct action, like Calendar event conversion. It
atomically creates the linked task with the bounded provider title and no List,
Label, priority, due date, fixed start, or execution placement, so the task
enters Braindump. While pending, the source row stays in place with its actions
disabled. Success removes it from Available work and announces **Added to
Braindump** with a **View task** action. Failure leaves the row, focus, and
destination unchanged.

**Add to...** is the keyboard, touch, and no-drag equivalent. It lists only
currently valid destinations and submits the same atomic mutation as a drop.
It never offers a destination that would need an invented past/future date,
completion state, incompatible List/Label combination, or ambiguous saved-view
filter.

### Direct drag creation and destination semantics

Desktop fine-pointer drag begins only from non-interactive source-row space
after the existing movement threshold. The source item remains an external
record during pickup and hover; no task, link, optimistic replica row, or
provider mutation exists until drop. A drag overlay preserves the source title
and provenance, while only valid visible destinations expose the existing
quiet insertion or destination treatment.

Dropping calls one application capability that creates the task, source link,
destination properties, and exact destination order atomically:

| Drop destination                      | Created task semantics                                                                            |
| ------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Braindump                             | No execution placement; insert at the exact Braindump position                                    |
| Planner day                           | Set that local date as `plannedDate`; insert at the exact day position                            |
| Weekly Backlog                        | Set the visible `backlogWeekStart`; insert at the exact Backlog position                          |
| Today smart view                      | Use the existing deterministic composer rule: `plannedDate` is today                              |
| All smart view                        | No inherited property; create an ordinary active Braindump task                                   |
| Important smart view                  | Set priority to High                                                                              |
| Active List                           | Assign that exact List                                                                            |
| Label, saved view, or filtered result | Allow only when the existing task-view composer configuration derives one compatible property set |

Upcoming, Overdue, Completed, Files, Archived items, Trash, and any ambiguous or
read-only filtered view are not drop targets. Their navigation and result
surfaces never activate during the drag. The contract does not manufacture a
future or past due date, mark a new task complete, broaden a filter, or silently
fall back to Braindump after the user targeted an invalid view.

Dropping over the active Tasks result pane uses the selected view's same
deterministic configuration. Dropping on a visible valid local-navigation row
uses that row's configuration without navigating first. Escape cancels without
mutation. A failed drop removes the optimistic insertion treatment and keeps
the source row available. If another tab, device, or MCP client linked the item
first, the server returns the existing task identity; the row leaves Available
work and the client offers **View task** rather than creating a duplicate.

Pointer drag is an additional convenience, never the only creation or
placement path. Existing task pointer, touch-hold, and keyboard reordering keep
their current semantics. Source rows do not join task selection, context menus,
or reorder handling, and task rows never become draggable back into Available
work.

### Exact URL recognition

When the complete trimmed Quick Add title is exactly a supported GitHub issue
or pull-request URL and the owner has access through a connected installation,
show one anchored source suggestion using the same result component. Do not
fetch or transform mixed prose, Markdown links, unsupported GitHub paths,
fragments, enterprise hosts, or URLs while offline.

The URL remains ordinary title text until the user explicitly accepts the
suggestion. Acceptance replaces the still-unedited URL with the default title
and adds the source summary. Escape closes the suggestion before Quick Add;
ignoring it and submitting retains the existing plain-text behavior. This
matches the explicit-acceptance contract of current smart title directives.

### Linked task presentation and lifecycle

Generalize the shared task-origin presentation to a provider-neutral union
while keeping Google Calendar output stable. A GitHub-linked task shows one
quiet source row on task cards and in task details:

- GitHub mark or Lucide Git pull-request/issue recognition icon;
- visible `owner/repository#number` text;
- **Issue**, **Pull request**, **Review requested**, or **Author** text as
  applicable;
- the last-confirmed `Open`, `Draft`, `Closed`, or `Merged` state; and
- an external-link action only for a validated canonical GitHub URL.

The GitHub state never changes the task's completion state, status workflow,
priority, planned date, due state, or styling. A closed issue or merged pull
request uses quiet metadata; the existing **Complete** control remains the only
task-completion action. Do not add a second Complete prompt, automatic
completion, success notification, or completion sound.

Task details offer **Remove GitHub link** beside the source metadata. Removal
is a direct, reversible Uredan-only mutation with Undo; it never changes
GitHub. Disconnecting the provider keeps the durable task and its owner-created
source snapshot, marks provider state unavailable, and removes live refresh.

The association remains attached through Complete, Move, List assignment,
Checklist child placement, Archive projections, and recoverable Trash. A
linked item therefore remains **Already added** while its task is in Trash; the
Available work lookup points to the existing task rather than creating a second
task. Restore preserves the association. Permanent task deletion or confirmed
Remove GitHub link makes the item eligible for a new task.

Duplicate never copies the GitHub association. A recurring task's future
occurrences do not inherit it. Grouping linked tasks as checklist children
keeps each association on its source child and gives the new parent no source.
Copy as Markdown, plain-text copy, imports, and CSV exports retain their current
content contracts and do not add provider metadata in this version.

## State, responsive, accessibility, and data contract

### Responsive and input behavior

- Desktop uses the existing Settings content width and swaps the optional work
  rail between Braindump and Available work without adding a fourth Tasks
  column or a second Planner rail. The visible Planner or Tasks surface remains
  a drop destination.
- Below 768 px and at 375 px, Available work opens as a full-width secondary
  in-shell surface with a labelled Back action that restores the exact Planner
  or Tasks context and focus. Cross-screen touch drag does not apply; **Add**
  and **Add to...** provide the complete flow without a gesture-only action.
- Long logins, organization names, repository names, numbers, and task titles
  wrap or truncate with their complete accessible name. No provider content
  controls page width.
- Touch controls retain at least 44 x 44 px effective targets. Desktop compact
  controls retain the accepted 32 px visual tier.
- Opening Available work focuses its heading, with the search field next in
  tab order. Escape cancels an active source drag first, closes an open filter
  or **Add to...** menu next, then closes the panel and returns focus to its
  exact invoker. Exact-URL suggestion and Quick Add keep their existing nested
  Escape order.
- Results use one semantic list with provider or relationship grouping only
  when the owner selects it. Every row
  exposes type, repository, number, state, and relationship without relying on
  color, provider icon, or hover.
- Source drag uses the existing pickup, destination, drop, and cancellation
  announcements. The **Add to...** menu names the same valid destinations for
  keyboard and touch. Successful creation moves focus to the next available
  source row, or to the empty state when no row remains.
- Reduced motion makes panel, status, insertion, and source-summary transitions
  immediate. No source event creates confetti, sound, or decorative motion.
- Provider-owned authorization and installation are the only external
  navigation interruptions. Disconnect is the only confirmation dialog.

### State matrix

| State                         | Required behavior                                                                                                                                        |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading accounts              | Preserve provider geometry; keep confirmed accounts visible and label only the refreshing section                                                        |
| Loading available work        | Preserve panel dimensions and filters; show stable row skeletons only in the result region                                                               |
| Empty                         | Say that every active item in the configured sources is already linked or no active item is available; retain filters and Settings recovery              |
| Search with no match          | Keep the query and say no matching available work was found; do not broaden provider scope or filters                                                    |
| Provider error                | Keep last-confirmed rows readable but stale; disable Add and drag for unverified items and offer scoped Retry or Manage connections                      |
| Rate limited                  | Retain cached results as stale where available, show a bounded retry time, and avoid repeated provider requests                                          |
| Permission lost               | Mark only the affected account, installation, or item unavailable; keep Uredan tasks usable                                                              |
| Organization approval pending | Show pending text and Manage request on GitHub; do not poll aggressively or block other accounts                                                         |
| Active source drag            | Keep the source row present; activate only valid visible destinations; Escape cancels without mutation                                                   |
| Invalid drop target           | Show no insertion treatment, announce that the view cannot accept a new task, and never fall back to another destination                                 |
| Pending Add or drop           | Disable that source row only; keep unrelated rows and task interactions available; do not remove the source until authoritative success                  |
| Offline                       | Keep last-confirmed available work readable but disable Add, Add to..., and source drag; linked task provenance remains readable                         |
| Read-only entitlement         | Keep linked tasks, source links, Disconnect, and Available work readable; disable Connect, Reconnect, Add, Add to..., drag, and Remove link consistently |
| Provider kill switch          | Keep Settings cleanup and last-confirmed task provenance visible; disable authorization, discovery, Add, drag, and refresh                               |
| Duplicate association         | Do not create a second task; remove the now-linked row and offer the authoritative existing task                                                         |
| Create rollback               | Create task, association, placement, and order atomically; failure creates none, removes insertion feedback, and preserves the source row and focus      |
| Remove-link rollback          | Keep the confirmed link until the local transaction succeeds; Undo restores the exact link and Available work eligibility                                |
| Disconnect local failure      | Keep the account confirmed, leave the dialog open, and focus Retry                                                                                       |
| Disconnect remote uncertainty | Purge local credentials, explain manual GitHub access review, and never claim GitHub confirmed revocation                                                |
| Account deletion              | Cancel billing first, block new provider callbacks, purge GitHub credentials and projections, revoke MCP, then delete the Neon identity                  |

### Data ownership and normalized projection

The server constructs every owner from the validated Neon session or MCP
principal. No route, tool, webhook, provider callback, or client payload accepts
an owner ID. Every database query carries an explicit owner predicate even when
row-level policies also exist.

The provider-neutral work-item projection stores only:

- Uredan opaque item ID;
- owner, provider kind, connection and observation linkage;
- immutable provider repository and item identity;
- Issue or Pull request kind;
- bounded repository owner/name and item number;
- bounded title;
- Open, Draft, Closed, or Merged lifecycle state;
- Assigned, Review requested, or Author relationship to the connected user;
- validated canonical source URL;
- provider update time, last-confirmed time, and stale state; and
- synchronization version and content-free failure class.

Do not ingest or persist issue bodies, pull-request bodies, comments, review
comments, reviews, diffs, files, commits, branch names, checks, deployments,
labels, milestones, projects, reactions, locations, other assignees, other
reviewers, avatars, email addresses, raw provider payloads, or repository
contents. Transient boundary parsing must discard excluded fields immediately.

Repository and item node IDs are provider identity; repository name, item
number, title, URL, and timestamps are not identity. An exact item observed
through more than one installation or GitHub identity renders once per Uredan
owner, with separate source observations so removing one access path does not
erase another confirmed path.

Unlinked discovery projections expire within seven days after last
confirmation. Linked item state remains while its task association exists and
then follows the same seven-day cleanup window. Content-free webhook delivery
deduplication records expire after 30 days. Disconnect purges credentials,
connection observations, and otherwise-unreferenced projections; an explicitly
linked task retains only its Uredan-owned bounded provenance snapshot and stale
or disconnected state.

### URL and content safety

Provider strings are untrusted plain text. Normalize Unicode, remove control
characters, enforce UTF-8 byte limits, and render through React text nodes.
Never render provider Markdown or HTML.

An accepted source URL must be HTTPS with no username, password, custom port,
query-derived redirect, or unsupported hostname. Version one accepts only
canonical `github.com/{owner}/{repository}/issues/{positive-number}` and
`github.com/{owner}/{repository}/pull/{positive-number}` paths. Normalize or
discard fragments. Validate repository and item identity against the
owner-scoped provider observation before rendering or opening the link.

GitHub Enterprise Cloud custom domains and GitHub Enterprise Server are later
provider decisions because custom callback/API hosts, app registration,
version support, SSRF protection, and trust configuration need independent
review.

## Application, persistence, and MCP plan

### Provider-neutral application boundary

Create a server-only `work-sources` slice in `@uredan/application`. Browser
routes and MCP tools construct trusted principals and call the same use cases.
Transport code must not import the database repository or reproduce ownership,
entitlement, item identity, link uniqueness, task creation, or unlink logic.

Proposed version-one capabilities are:

| Capability ID                    | Browser entry                                            | MCP tool                      | Scope                                 |
| -------------------------------- | -------------------------------------------------------- | ----------------------------- | ------------------------------------- |
| `work_sources.available.list`    | `GET /api/work-sources/available`                        | `work_items_available`        | `work-sources:read`                   |
| `work_sources.items.create_task` | `POST /api/work-sources/items/[itemId]/task`             | `work_item_create_task`       | `work-sources:read` and `tasks:write` |
| `tasks.external_source.unlink`   | `DELETE /api/task-system/tasks/[taskId]/external-source` | `task_external_source_unlink` | `tasks:write`                         |

Available-list input accepts only bounded query, provider, account, source
container, item kind, lifecycle state, relationship, page size, and opaque
cursor values. The application capability itself guarantees active and
unlinked semantics; clients cannot request linked records and filter them
locally.

Create-task input accepts the Uredan item ID, one versioned destination union,
an optional ordinary validated task draft for the explicit Quick Add path, and
an idempotency key. Destination variants cover Braindump with insertion,
Planner date with insertion, Weekly Backlog with insertion, and a deterministic
Tasks-view configuration derived and revalidated by the application layer. A
client may not submit arbitrary inherited smart-view properties as authority.
Unlink accepts the owned task ID, resource version, and idempotency key. No
contract accepts raw credentials, provider access tokens, provider login as
authority, repository URL as authority, provider sort keys, or owner ID.

Successful reads and writes return authoritative versioned schemas with stable
errors such as `INVALID_INPUT`, `NOT_FOUND`, `READ_ONLY`, `CONFLICT`,
`PROVIDER_UNAVAILABLE`, and `RATE_LIMITED`. Foreign and missing connections,
items, repositories, and tasks are indistinguishable.

Register every capability and versioned schema in the application manifest.
GitHub connection, authorization callback, installation management, reconnect,
and disconnect are account-administration capabilities and may use the ADR 0012
browser-only exemption with an explicit reason. Discovery and task linking are
user-data/workflow capabilities and require browser/MCP parity in the same
change. Existing MCP grants receive no `work-sources:read` access implicitly.

### Additive persistence

Do not repurpose the current Calendar-specific `tasks.origin_event_id` or
silently widen a deployed contract. Add provider-neutral work-source tables and
join their projection into task responses:

- `work_source_connections`: owner, provider, environment-keyed provider
  subject hash, encrypted user credential envelope, display login, state,
  token expiry, and last confirmation;
- `github_installation_observations`: connection, installation identity,
  account/organization display name, repository-access summary, state, and
  last confirmation;
- `external_work_items`: owner-scoped canonical provider repository/item
  identity and the privacy-minimal projection;
- `external_work_item_observations`: connection/installation-specific access,
  freshness, sync cursor or query fingerprint, and failure state;
- `task_external_work_links`: owner, task, item, bounded durable provenance
  snapshot, link state, version, and timestamps; and
- `github_webhook_deliveries`: environment-keyed delivery UUID HMAC,
  event/action allowlist value, outcome, and retention timestamp.

Use unique constraints for provider subject per environment, exact canonical
item per owner/provider/repository/item identity, observation per access path,
and one current task link per item. Trash keeps the current link; confirmed
unlink or permanent deletion releases it. Every mutation that changes task
visibility or provenance emits the canonical owner change needed by browser
replicas without using a provider update as a conflicting user edit.

The migration is expand-only, reviewed SQL. Existing application versions must
continue to read and write tasks while the new tables are unused. No migration
contains seed data, production identifiers, token material, or provider
content. Rollback disables application paths and leaves additive records for a
forward fix.

## GitHub provider, authorization, and synchronization

### GitHub App permissions and credentials

Use separate production and nonproduction GitHub Apps with exact callback,
setup, and webhook URLs. Preview and development use synthetic repositories and
test identities; production tokens, installations, private titles, and
projections never enter Preview.

Request:

- mandatory repository metadata read access;
- Issues: read;
- Pull requests: read; and
- Discussions: read only when ADR 0051's independent Discussions capability is
  enabled.

Do not request Contents, Actions, Checks, Commit statuses, Deployments,
Members, Administration, Workflows, Secrets, Codespaces, Pages, Webhooks write,
Issues write, Pull requests write, or Discussions write. Discussions read is
an additive later permission; it must not be required for Issue or Pull Request
observation.

Use Authorization Code with PKCE, signed owner/session-bound state, exact HTTPS
callback validation, and expiring GitHub App user access tokens. Encrypt access
and rotating refresh tokens with a dedicated environment-isolated keyring.
Keep the GitHub App private key and webhook secret in production-only secret
configuration. Mint installation access tokens just in time and never persist
them.

One GitHub user identity may bind to only one Uredan owner within an
environment so revoking that user's grant cannot affect a second Uredan
account. A GitHub App installation may legitimately serve multiple Uredan
owners in the same organization and must not be unique to one owner. Every
provider read uses the intersection of the user's access, the app's permissions,
the installation's repository grant, and the local owner connection.

### Discovery and item synchronization

Discovery is an online, owner-initiated, paginated read. Fetch every open Issue
and open or draft Pull Request in repositories granted to the installation,
then remove items with a current owner-scoped Uredan link before returning the
page. Assignment, review request, authorship, repository, and kind narrow the
view only when the owner explicitly selects those filters. Persist or refresh
only the minimal result projection.

Bound each request and page, but do not silently cap total availability or use
GitHub Search's result ceiling as the definition of “all.” The provider adapter
must enumerate granted repositories, use complete repository-level pagination,
and issue an opaque composite cursor that can resume every partition with
stable recent-first merge ordering. Reject repeated, expired, cross-filter, or
malformed cursors. Repository access removal immediately removes its unlinked
items while leaving linked task provenance intact.

Subscribe only to the GitHub App events needed to detect access and linked-item
changes:

- `github_app_authorization`;
- `installation` and `installation_repositories`;
- `issues`;
- `pull_request`;
- `discussion`; and
- `pull_request_review` when needed to refresh review-request relationship.

Verify the webhook signature against the raw request bytes before parsing.
Validate `X-GitHub-Event`, action, hook/app identity, installation identity,
repository identity, and `X-GitHub-Delivery`; deduplicate an environment-keyed
HMAC of the delivery UUID and acknowledge within GitHub's required window.
Treat the payload only as a content-free change hint. Enqueue an authoritative
provider refetch rather than copying the webhook's title, body, users, or state
into Uredan.

Webhooks are not correctness authority. A scheduled reconciler refreshes
linked items, recent discovery projections, installation access, and expiring
user grants within bounded, owner-fair claims. Use conditional requests where
supported, respect primary and secondary GitHub rate limits, honor retry
headers, apply bounded exponential backoff with jitter, and open a scoped
circuit after repeated transient failures. Healthy accounts and local task work
continue when another GitHub account or installation fails.

Revocation, repository removal, `404`, `401`, and organization-policy failure
must distinguish confirmed access loss from transient failure internally while
returning privacy-safe user states. Absence during a transient failure never
deletes a projection. Confirmed repository removal immediately stops refresh
and makes only the affected sources unavailable.

### Privacy-safe operations

Logs, analytics, audit events, traces, and notifications must exclude GitHub
tokens, authorization headers, OAuth codes, webhook bodies, raw provider
responses, provider user/repository/item IDs, logins, organization and
repository names, issue or pull-request titles, URLs, branches, comments, code,
task IDs, task content, and network addresses.

Content-free audit records may include a Uredan request ID, opaque connection
handle, provider kind, allowlisted operation, allowlisted result or reason,
timestamp, duration, rate-limit class, and whether a projection was stale.
Webhook diagnostics may include only an internal delivery handle derived from
the UUID HMAC, allowlisted event/action, signature result, processing outcome,
and duration.

Provider strings and errors are never interpolated into public failures.
Provider response size, request count, redirects, timeouts, pagination, and
JSON depth are bounded. All outbound hosts are fixed GitHub API or OAuth hosts;
Uredan never fetches a user-supplied API URL.

## Rollout, rollback, and implementation sequence

### Feature gates

Use independent default-off gates:

- `UREDAN_WORK_SOURCES_ENABLED` for the provider-neutral application and UI;
- `UREDAN_GITHUB_ENABLED` for GitHub authorization, discovery, webhooks, and
  synchronization; and
- `UREDAN_GITHUB_ROLLOUT_OWNER_IDS` for the smallest initial owner allowlist.

Before any connection exists, the platform gate may hide GitHub and reject
work-source routes and MCP tools. Once connections exist, disabling the GitHub
provider must retain Settings, stale provenance, and Disconnect while stopping
new authorization, discovery, and refresh. Do not make cleanup unreachable.

### Ordered implementation slices

1. **Decision and design gate**
   - Accept a new ADR covering product scope, read-only authority, GitHub App
     permissions, connection/installations, data retention, browser/MCP
     parity, lifecycle, rollout, and rollback.
   - Update the product UI guide and generalize the brand guide's external
     integration identity beyond Google Calendar without adding provider color
     or a new token family.
   - Keep this brief linked from the ADR and implementation pull requests.
2. **Provider-neutral foundation, flags off**
   - Add versioned schemas, ports, application service, manifest entries, mock
     provider, additive migration, repositories, owner predicates, and
     content-free audit boundaries.
   - Generalize task-origin serialization and shared presentation while
     preserving existing Google Calendar schemas and behavior.
   - Prove task/link atomicity, uniqueness, Trash, restore, unlink/Undo,
     duplicate, recurrence, checklist grouping, sync, and account deletion.
3. **Deterministic product UI, mock provider**
   - Add the GitHub provider group to Integrations.
   - Add the provider-neutral Available work overview, desktop work-rail swap,
     narrow in-shell surface, direct **Add**, **Add to...**, exact-URL
     suggestion, and linked task provenance.
   - Reuse the canonical Planner placement and Tasks composer-configuration
     contracts for valid destinations; add atomic source drag creation without
     changing task reordering or Calendar event behavior.
   - Cover loading, empty, filtering, drag pickup/hover/drop/cancel, invalid
     destinations, exact insertion, error, offline, read-only, stale,
     permission, duplicate, rollback, provider-off, keyboard, touch, and
     reduced-motion states before live OAuth.
4. **Isolated GitHub App adapter**
   - Add PKCE authorization, setup return, account/installations projection,
     token refresh, JIT installation token, provider schemas, bounded discovery,
     canonical URL policy, signed webhook intake, scheduled reconciliation,
     rate-limit handling, circuit breaker, reconnect, disconnect, and cleanup.
   - Validate consumer and organization accounts, selected repositories,
     organization approval, access changes, private repositories, duplicate
     observations, authorization revocation, and account deletion.
5. **MCP and interoperability**
   - Add `work-sources:read` to the isolated WorkOS resource, tool generation,
     consent copy, registry parity, JSON Schema conversion tests, and generic
     client coverage.
   - Existing grants remain unchanged until the user authorizes the new scope.
6. **Production readiness and allowlisted rollout**
   - Configure a production-owned verified GitHub App, exact domains, privacy
     and support metadata, keyrings, webhook secret, private key, kill switch,
     cron capacity, rate-limit telemetry, and alerts.
   - Run a real-account smoke for public and private repositories, work and
     personal identities, organization installation, all-unlinked coverage,
     relationship filters, direct Add, Planner and Tasks-view drop placement,
     invalid destinations, URL recognition, stale state, unlink, disconnect,
     revocation, and account deletion.
   - Enable only the smallest owner allowlist through the protected production
     release, observe bounded health, then remove the allowlist through a later
     reviewed release.

Rollback disables the GitHub provider gate, stops provider work, marks retained
linked sources stale, and leaves Settings cleanup available. If no connections
or linked sources remain, the platform gate may then hide work sources. The
previous compatible application can be promoted without reversing additive
migrations. Provider permissions are never increased during rollback.

## Verification plan

### Contract and security verification

- Unit-test provider response normalization, UTF-8 limits, state and
  relationship mapping, exact GitHub URL validation, redirect rejection,
  cursor bounds, rate-limit parsing, retry timing, and secret exclusion.
- Verify PKCE, state, nonce where applicable, exact callback/setup return,
  environment isolation, token encryption/rotation, JIT installation tokens,
  provider-subject uniqueness, and shared-installation behavior.
- Verify raw-body webhook HMAC, constant-time signature comparison, delivery
  deduplication, event/action/app/installation/repository allowlists, fast
  acknowledgement, authoritative refetch, replay, out-of-order hints, and
  failed-delivery reconciliation.
- Fuzz provider strings, JSON depth, pagination, redirects, URLs, Unicode,
  control characters, long repository/title values, and malformed errors.

### Application and database verification

- Run the complete migration chain against disposable PostgreSQL and review the
  generated expand-only SQL and forward-fix notes.
- Prove explicit owner predicates and cross-owner isolation for connections,
  installations, items, observations, links, discovery cursors, webhook
  delivery records, and cleanup.
- Prove exact-item deduplication across multiple connections/installations,
  one current task association, available-list anti-join, atomic
  create/link/destination/order, idempotent retries, duplicate detection,
  provider failure rollback, and resource-version conflicts.
- Prove every supported drop destination produces the same task properties and
  exact order as its existing native composer or move path. Prove unsupported
  and ambiguous views cannot be submitted by a forged browser or MCP payload.
- Prove Complete, Reopen, Move, reorder, List/Label/status changes, Trash,
  restore, permanent delete, unlink/Undo, Duplicate, recurrence materialization,
  checklist grouping, sign-out, read-only entitlement, provider disconnect, and
  account deletion preserve the decisions in this brief.
- Prove provider status refresh changes only source metadata and does not
  overwrite a newer task edit, create completion feedback, or mutate GitHub.

### Browser, shared UI, and accessibility verification

- Add shared task-origin stories for Google Calendar plus GitHub Issue, review
  request, authored pull request, Open, Draft, Closed, Merged, stale,
  disconnected, invalid URL, long repository, dark mode, keyboard focus,
  reduced motion, and narrow width.
- Add shared Available work stories and interaction coverage for desktop rail,
  375 px in-shell surface, all-unlinked default, provider/repository/type/state
  filters, search, pagination, multiple accounts, direct Add, Add to..., valid
  and invalid drop targets, pending, duplicate, rollback, stale, offline,
  read-only, long content, dark mode, 200% zoom, and reduced motion.
- Add focused Quick Add coverage for exact-URL suggestion, explicit acceptance,
  mixed-text non-match, source draft editing/removal,
  attachment/smart-directive coexistence, restore, duplicate, rollback,
  offline, and read-only states; do not add a second full source browser there.
- Verify Settings connection, installation, pending approval, reconnect,
  provider-off, rate-limited, disconnect confirmation, local failure, remote
  uncertainty, long labels, focus recovery, and cleanup at desktop and 375 px.
- Exercise keyboard-only and screen-reader paths, 200% zoom, 44 px touch
  targets, high contrast, reduced motion, light/dark themes, safe areas, and no
  horizontal overflow.
- Exercise pointer drag from Available work to Braindump, visible Planner days,
  Weekly Backlog, Today, All, Important, active Lists, and deterministic saved
  or filtered views. Assert exact insertion feedback and persisted order,
  auto-scroll, Escape cancellation, invalid-view exclusion, destination
  unmount, concurrent-link conflict, and failure rollback.
- Exercise **Add to...** with keyboard and touch for the same destinations and
  prove it returns the same application result without requiring drag.
- Re-run the unchanged ordinary Quick Add journey and compare its controls,
  action count, focus, Escape, draft persistence, offline behavior, and errors
  with the recorded baseline.
- Re-run Planner, Braindump, Tasks, task details, Google Calendar provenance,
  task selection/context menu, copy, Duplicate, recurrence, checklist, Trash,
  restore, mobile navigation, and Settings route regression coverage.

### Browser/MCP parity and release verification

- Test canonical application schemas and stable errors through both browser
  routes and MCP tools; run `pnpm mcp:check` and JSON Schema conversion for all
  registered work-source tools.
- Verify browser and MCP list the same owner-scoped items under the same bounds,
  create the same task/link atomically, and apply the same read-only,
  idempotency, conflict, provider-failure, and unlink rules.
- Verify a token without `work-sources:read` cannot discover items, a token
  without `tasks:write` cannot create or unlink, existing grants do not expand,
  and connection administration remains browser-only.
- Run `pnpm format:check`, `pnpm check:architecture`, `pnpm mcp:check`,
  `pnpm lint`, `pnpm typecheck`, `pnpm db:check`, relevant unit/integration and
  Storybook interaction/accessibility tests, `pnpm storybook:build`, app build,
  and focused desktop/mobile Playwright coverage.
- Before enablement, verify exact-commit CI, additive production migration,
  protected release provenance, production GitHub App configuration, webhook
  delivery, scheduled reconciliation, kill switch, privacy-safe runtime logs,
  and authenticated public/private repository smoke. A merge, green CI, HTTP
  200, or enabled flag alone is not complete production evidence.

## GitHub Discussions Available work

Reviewed: 2026-09-06

Related decisions: [ADR 0038](../adr/0038-read-only-github-work-sources.md),
[ADR 0040](../adr/0040-bounded-provider-integration-platform.md), and
[ADR 0051](../adr/0051-read-only-github-discussions-work-sources.md).

External pattern evidence, revalidated 2026-09-06 from GitHub's Discussions
product and GraphQL API documentation and from the already-accepted Uredan
Available work kind tabs: GitHub treats Discussions as a first-class repository
object with `/discussions/{number}` URLs, Open/Closed state, and author
identity; Sunsama and Linear keep external discussions or comments out of a
separate inbox and capture them only into the current task list. Additional
live competitor walkthroughs would not change the insertion point: Uredan
already owns a kind tablist for GitHub work.

### User outcome and frequency

An owner reviewing GitHub Discussions should Add, Add to..., or drag one
unlinked Discussion into the current Planner or Tasks destination the same way
as an Issue or Pull Request. This is an occasional capture from the existing
GitHub source tab, not a daily ritual.

### Existing journey and regression surface

The standard GitHub Available work flow is: open the GitHub source tab, search
or filter, then Add / Add to... / drag. Adjacent surfaces: Braindump composer,
Quick Add exact-URL suggestion, task-origin chip, Settings GitHub connection,
Issue/PR kind tabs, and MCP `work_items_available` v1/v2.

### Options and rejected alternatives

1. Fourth kind tab in the current GitHub panel (chosen). Zero extra destinations
   or steps except choosing the Discussions tab when GitHub Available work is
   already open.
2. Separate GitHub Discussions source tab next to GitHub: duplicates connection
   identity and rejected by ADR 0038/0051.
3. Independent default-off Discussions environment flag: rejected after the
   GitHub work-source contract shipped; Discussions follow the GitHub provider
   gate, and missing permission already yields an empty list.
4. Fold Discussions into Issues: false identity and URL contract.

### Recommended integration and before/after steps

Before and after GitHub Available work is shown: All / Issues / PRs /
Discussions. Capture, filters, focus, and collapse stay on the selected tab.
v1 MCP lists remain Issue/PR only; v2 lists may return `discussion`.

### State, responsive, accessibility, and data contract

- Desktop 320 px rail and 375 px mobile keep the shared side-panel contract.
  Four kind tabs stay one compact row with icons, truncated labels, and 44 px
  coarse-pointer targets.
- Keyboard: existing tablist semantics; switching kind leaves focus on the
  selected tab.
- Loading, empty, error, stale, offline, read-only, pagination, Add, Add to...,
  drag, and rollback stay scoped to GitHub. Missing Discussions permission or a
  repository with Discussions disabled yields an empty Discussions list without
  failing Issues/PRs.
- Relationship Assigned/Review requested never match Discussions. Lifecycle is
  open or closed. Canonical URL is `/discussions/{n}` only.
- GraphQL observation requests id, number, title, url, updatedAt, closed, and
  author login only.

### Verification plan

- Story: Discussions tab appears with GitHub Available work; All/Issues/PRs remain; icon
  names, focus, 320 px, 375 px, dark, reduced motion.
- Provider tests: GraphQL list/get, URL canonicalization, 403/disabled skip,
  bodies excluded, webhook `discussion` hints.
- Application/MCP: v1 omits discussions; v2 filters `itemKind=discussion`;
  create-task/unlink unchanged ids.
- Planner/Tasks: Add, Add to..., Quick Add discussion URL, origin chip
  "Discussion", Braindump round-trip.

## Decision required before implementation

Accept or revise the following as one ADR-backed product decision:

1. GitHub is a read-only work source for explicit task creation, not a synced
   issue tracker or code-review client.
2. Settings owns connection and installation management. A provider-neutral
   Available work panel owns the all-unlinked overview, direct Add, and drag or
   Add to... placement; Quick Add retains exact-URL recognition only. No
   top-level destination or raw Planner projection is added.
3. Version one includes every open Issue and open or draft Pull Request in the
   repositories granted to the GitHub App. ADR 0051 adds open Discussions as a
   third GitHub kind whenever GitHub Available work is shown. Assignment,
   review request, authorship, repository, kind, and provider are explicit
   filters, not hidden inclusion rules; closed and merged history is excluded
   by default.
4. GitHub App repository access is GitHub-owned; Uredan adds no duplicate
   repository selector and ingests only the privacy-minimal projection needed
   to list and link available work.
5. Linked GitHub state is informational. Uredan completion never writes to
   GitHub, and GitHub closure or merge never completes a Uredan task.
6. One source association remains through recoverable Trash; unlink or
   permanent deletion releases the item for another task. Duplicate and future
   recurrence occurrences never copy the association.
7. Click Add creates a connected Braindump task. A completed desktop drop or
   Add to... selection atomically creates the task, link, deterministic
   destination properties, and exact order. Invalid or ambiguous smart views
   never guess or silently fall back.
8. Browser and MCP discovery/linking ship together under a new explicit
   `work-sources:read` scope, while OAuth and installation administration use
   the accepted account-administration exemption.

No feature code, live GitHub App, migration, production configuration, or
rollout should begin until this boundary is accepted. ADR 0038 accepted the
Issue/PR boundary. ADR 0051 accepted Discussions as a third GitHub kind that
follows the GitHub provider gate.

## Background GitHub refresh impact

Reviewed December 7, 2026. ADR 0038 and ADR 0051 already establish content-free
webhook hints and scheduled authoritative refetch for the existing GitHub
connections and Available work panel. This change uses that same pattern.
There is no new interaction to compare with other products.

GitHub users can browse and explicitly capture available items as before. The
existing Settings refresh stays immediate. Background issue, pull request, and
discussion updates may wait for the next eligible scheduled run, which runs
every five minutes and has a per-run capacity and retry backoff. Installation
changes and authorization revocation still get an immediate attempt. If the
attempt cannot run, the scheduled job picks up the work.

A full connection scan for each accepted delivery makes provider and database
load grow with delivery count. Applying event payloads directly would change
the read authority and requires handling incomplete and out-of-order events.
Persist a pending hint per connection and let the existing job coalesce
ordinary changes into a full authoritative refetch. Keep the low-latency
path for access changes.

The step count for browsing, Add, Add to, manual refresh, and disconnect is
unchanged. No control, layout, focus, cancellation, or reduced-motion behavior
changes for desktop keyboard or mobile touch. Existing loading, empty, error,
disabled, stale, read-only, and disconnect states use their current browser and
MCP paths. A background failure follows the current retry and stale-connection
behavior. Task edits and explicit capture still use the server authority. The
mock journey can verify controls and capture locally. Live GitHub delivery
timing requires an installed, authorized GitHub App.

Verify signed ordinary and urgent deliveries, duplicate and concurrent hints,
retry and abandoned claims, item freshness, installation and owner isolation,
and linked-task version and sync behavior. Exercise existing Available work
and MCP contract coverage. Compare SQL row writes on an identical replay, an
unchanged provider snapshot with a newer confirmation, and a real item change.

### Idle background reconciliation impact

Reviewed December 7, 2026 against the existing Settings and Available work
controllers, the available-work API and MCP contract tests, and the connection
claim and webhook tests. [ADR 0038](../adr/0038-read-only-github-work-sources.md)
and [ADR 0051](../adr/0051-read-only-github-discussions-work-sources.md) cover
the exact signed-hint and authoritative refetch pattern. The provider remains
the source of record. This background change introduces zero interaction steps.

For an owner browsing or capturing GitHub work, the usual background path is
still the next eligible five-minute tick. Settings Refresh remains immediate.
An accepted ordinary delivery that newly queues work advances the private
wakeup after commit. Installation and revocation keep their immediate attempt.
Known eligible work, retry dates and abandoned claims keep their existing
cadence. If a signal is missed, a newly eligible account can wait until the
next ten-minute repair slot, plus scheduler delay. Existing backoff, capacity
and access rules still apply. The linked task continues to use its last
confirmed source until the next successful provider read.

Keeping unconditional five-minute polling would preserve the idle database
load. Polling every ten minutes without a signal would delay ordinary updates.
Adding a separate queue consumer would introduce another delivery and recovery
path for the same persisted hints. Reuse the production private Blob deadline
gate with the current tick, existing Postgres claims and aligned repair.

Available work still opens and closes at its current locations and uses the
current focus return, keyboard, touch and desktop drag behavior. Loading,
empty, stale, error, disabled, read-only and reduced-motion behavior are
inherited from the same UI and application paths. The scheduler has no user
input, focus, cancellation, optimistic update, confirmation or destructive
step. Capture and disconnect keep their existing server authority. The
operational rollback resumes direct polling with the same stored hints.

Verify the signed delivery, commit-before-signal, duplicate and concurrent
hint handling, urgent fallback, retry and lease timing, bounded recovery and
missed-signal cases. Re-run Settings, Available work, browser/MCP contracts
and the existing desktop/narrow browser checks. Local mock auth can cover
owner interactions and synthetic provider timing. Hosted timing depends on
valid GitHub App traffic. Production observation uses aggregate telemetry and
Neon's control plane during a naturally quiet interval.
