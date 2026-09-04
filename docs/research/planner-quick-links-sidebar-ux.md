# Planner quick links sidebar UX impact

Status: implementation brief

Reviewed: 2026-08-31

Related decisions: [ADR 0019](../adr/0019-exclusive-braindump-placement.md),
[ADR 0038](../adr/0038-read-only-github-work-sources.md), and
[ADR 0040](../adr/0040-bounded-provider-integration-platform.md).

## User outcome and frequency

An owner can keep a short personal set of Planner shortcuts for
frequent smart views, one-property filters, and configured work sources. A
shortcut either narrows the tasks already projected in Planner or opens the
existing Braindump/Available work rail at the requested source. Using a shortcut
may be daily; configuring or dismissing the rail is occasional.

Success means one activation can show only a chosen List, high-priority work,
or another supported view without navigating to Tasks; source shortcuts reveal
the canonical work rail rather than duplicating it. The owner can keep that
frequent navigation at the physical left edge on desktop without sacrificing a
day-column width, reach the same views from the mobile Planner header, order
the shortcuts directly, add restrained visual grouping, configure how
each task view treats empty days, dismiss the complete quick-links rail, and
later restore it in **Settings -> Appearance**.

## Existing journey and regression surface

The current desktop Planner begins with the optional 320 px Braindump work rail
and then the continuous horizontal sequence of weekly Backlogs and day columns.
The work rail already switches between Braindump and configured Available work
sources. Tasks owns the complete library navigation, smart views, structured
filters, saved views, and management. Mobile exposes Braindump, Planner, and
Tasks as separate destinations and cannot afford another simultaneous rail.

The 2026-08-30 review traced `PlannerClient`, `BraindumpPanel`,
`WorkSourceTabs`, the Tasks smart-view/filter definitions, Settings device-local
preferences, shared Sidebar/Popover primitives, and Planner/Settings browser
coverage. The current committed 1280 px and 375 px Playwright screenshots were
inspected. The supplied live Microsoft Edge capture of `app.uredan.com/planner`
was also inspected after PR #585 reached production. It confirms that the
208 px labelled card rail and 12 px inward gutter push the first Planner column
too far from the physical edge. Its permanent heading repeats context already
carried by the rail's accessible name. No additional pre-change development
server was needed; the live capture, committed visual baseline, current code,
and tests establish the affected geometry and interaction state.

A second supplied production capture on 2026-08-30 confirms the compact rail
and item behavior are present, but also exposes an outer-shell regression. The
task-list Planner still inherits 12 px of desktop top padding, 16 px of right
and bottom padding, a 12 px gap between the quick-links rail and the horizontal
Planner scroller, and 8 px of scroller bottom padding. Those insets make the
rail stop short of the available top and bottom edges and make the continuous
Planner surface appear clipped before the right and bottom viewport edges.
This is presentation-only evidence from the supplied live capture; no account
data was inspected. The accepted Uredan viewport-height shell and this brief's
existing physical-edge decision already define the correction, so additional
external-product research would not change it.

A third supplied production capture on 2026-08-30 confirms that the compact
rail now reaches the viewport edges and its item options work, while exposing
two narrow usability gaps. Icon-only controls rely on native hover titles, so
they do not provide the same intentional label on keyboard focus. The **Today**
shortcut with **Display empty days** off also keeps future columns alive when
they contain planned-repeat projections or Calendar events. The requested view
is a date scope, not merely a task-property filter: in this mode the expected
result is exactly the saved-local Today column, even when other dates contain
recoverable or non-task content.

A fourth supplied production capture on 2026-08-30 confirms that removing the
outer Planner insets overcorrected the work surface. The quick-links rail and
horizontal scroller now reach the intended edges, but the expanded Braindump
panel has no breathing room inside that scroller and Backlog/day columns begin
at its top edge. A local 1280 x 800 measurement reproduced the separate page
scrollbar: the authenticated header occupies 48 px plus its 1 px divider while
the desktop Planner canvas subtracts only 48 px, making the document exactly
801 px tall in an 800 px viewport. This is a geometry correction to the same
accepted edge-rail pattern; it adds no workflow and additional external-product
research would not change the placement decision.

The standard Planner entry remains zero extra steps. Opening a configured view
or source changes from navigating or opening the work rail and choosing its tab
to one shortcut activation. Adding or removing a shortcut is **hover/focus the
rail -> Add quick link -> choose item**. Reordering becomes direct drag and
drop, with **Move up/Move down** in the item options as the keyboard/no-drag
path. Per-item configuration is **right-click or Shift+F10 -> choose option**.
Adjacent regressions include the
continuous horizontal rail, sticky Braindump geometry, day/Backlog totals,
task-card actions, drag/reorder indices, work-source loading and errors,
desktop keyboard focus, Settings restoration, mobile navigation, 375 px layout,
and device-local preference failure.

On 2026-08-31 the owner requested that the complete sidebar configuration
follow the signed-in account across devices. This changes persistence and
recovery, not the rail's placement or interaction: adding, ordering,
configuring, dismissing, and restoring shortcuts keep the same controls and
step counts. The existing owner-profile preference boundary and the
account-synced weekly-review presentation precedent provide the exact Uredan
pattern, so another external-product review would not change the insertion
point or hierarchy.

Later on 2026-08-31 the owner approved a mobile Views bottom sheet using the
same account shortcuts, then explicitly placed its trigger in the authenticated
top navigation and removed the outlined treatment. The accepted mobile flow is
**top navigation Views icon -> quick-link sheet -> activate**, with **Manage**
switching the same sheet into reorder/options mode. This adds no destination,
does not relocate Quick Add, and keeps the existing one-selected-day Planner.

On 2026-09-01 the owner refined that mobile flow: the bottom surface must use a
gesture-aware Drawer so it can be swiped down to close, the Views trigger must
remain available while Braindump is selected because the same task filter
applies there, and the week controls must align at the right of their available
mobile header space beside Views. A new untouched Planner or Braindump composer
inherits the active writable filter property: a List filter preselects that
List, and a priority filter or Important preselects that priority. Existing
drafts are never overwritten, and smart date/lifecycle views do not invent due
dates or completed state.

On 2026-09-04 the owner requested that Planner task cards remain draggable while
a sidebar or mobile Views filter is applied. This does not add a control, step,
or destination: it restores the ordinary card-lift, insertion-gap, keyboard
Space/arrow, and drop path on the already-filtered visible stack. Placement
writes canonical unfiltered indices so hidden neighbors keep their relative
order. Column sort menus stay disabled while a partial list is showing because
those commands still rewrite a complete day order.

## Current pattern evidence

- [Todoist Favorites](https://www.todoist.com/help/todoist/features/add-a-project-label-or-filter-to-favorites-in-todoist-zezDfvSK),
  reviewed 2026-08-30, lets a user place projects, labels, and filters in a
  personal sidebar section and remove them again. The useful evidence is the
  mixed shortcut taxonomy and reversible curation, not Todoist's navigation or
  branding.
- [Linear Custom Views](https://linear.app/docs/custom-views) and
  [Linear Favorites](https://linear.app/docs/favorites), reviewed 2026-08-30,
  let filtered views become sidebar shortcuts, expose add/remove actions, keep
  filtering contextual to the current issue surface, and drag personal
  favorites into an owner-chosen order or folder. The useful evidence is
  separating a durable shortcut definition from the currently applied filter
  and treating order as part of personal shortcut configuration.
- Todoist's current Favorites guidance says mixed project, label, and filter
  shortcuts follow the order of their underlying source collections. That
  coupling is rejected here: Uredan quick links mix smart views, properties,
  Lists, and sources, so their order must belong to this owner-scoped setup
  rather than mutating canonical List or Tasks navigation order.
- Uredan's accepted Tasks sidebar already groups smart views, saved views,
  Lists, and labels, while the Planner work rail already owns source switching.
  The Tasks List hierarchy and Status settings already provide direct pointer
  reorder plus named Move up/down alternatives. Task context menus already use
  right-click and Shift+F10 for secondary options. The compact rail reuses
  those accepted interactions without moving management out of Tasks or
  cloning provider panels.
- [shadcn/ui Tooltip](https://ui.shadcn.com/docs/components/base/tooltip),
  reviewed 2026-08-30, documents the Base UI provider/trigger/content pattern
  and presents tooltips on both pointer hover and keyboard focus. Uredan's
  existing shared Tooltip primitive already implements this pattern, so the
  rail can reuse it without introducing another component or interaction.
- [Todoist mobile navigation customization](https://www.todoist.com/help/todoist/features/customize-the-todoist-navigation-bar-L4qpkI0xj)
  and [mobile filters](https://www.todoist.com/help/articles/introduction-to-filters-V98wIH),
  reviewed 2026-08-31, separate frequent activation from the complete filter
  library and offer visible reorder management. Uredan reuses that separation
  but keeps its accepted three destinations fixed and puts contextual Planner
  views in a sheet rather than replacing a navigation tab.
- [Todoist iOS context menus](https://www.todoist.com/help/todoist/features/use-context-menus-with-todoist-for-ios-6S6s4vqE),
  reviewed 2026-08-31, records that long-press menus may conflict with drag.
  Uredan therefore uses visible mobile disclosure and drag-handle controls
  rather than requiring a long-press-only configuration path.
- [shadcn/ui Drawer](https://ui.shadcn.com/docs/components/base/drawer) and
  [Base UI Drawer](https://base-ui.com/react/components/drawer), reviewed
  2026-09-01, establish the repository-compatible Base UI drawer as the
  gesture-aware extension of Dialog. It supplies swipe dismissal, focus
  trapping, Escape/outside dismissal, controlled state, a swipe handle, and
  reduced-motion-aware state attributes without reintroducing Vaul or Radix.
- Uredan's accepted Planner card drag already lifts a card, opens a matching
  insertion gap, announces keyboard pickup/target/drop, and persists through
  the canonical reorder lists. [Todoist](https://www.todoist.com/help/articles/introduction-to-filters-V98wIH)
  and [Linear custom views](https://linear.app/docs/custom-views), revalidated
  2026-09-04, keep direct item movement inside a filtered result rather than
  forcing a named Move menu. That evidence supports restoring the same Planner
  card gesture on the visible filtered stack; it does not justify enabling
  column sort while hidden tasks remain in the day.

## Options and rejected alternatives

1. Put Planner shortcuts in the authenticated header. Rejected because a
   growing personal collection would crowd global navigation and mobile.
2. Navigate every shortcut to Tasks. Rejected because the requested outcome is
   to retain the Planner's day and Backlog context while narrowing its cards.
3. Duplicate Braindump or provider content inside the shortcut rail. Rejected
   because ADRs 0019, 0038, and 0040 require the canonical work rail and
   provider-neutral Available work surface.
4. Open a modal or full management page from `+`. Rejected because selecting a
   reversible shortcut is a bounded contextual edit.
5. Keep the 208 px labelled Sidebar card and merely reduce padding. Rejected
   because the heading, labels, rounded outer card, page inset, and gutter still
   spend a substantial day-column width on familiar shortcuts.
6. Use a 48 px icon-only rail flush with the physical left content edge, keep
   the grouped add popover, expose per-item options through the existing
   context-menu interaction, and let the icons reorder directly. Selected
   because it preserves Planner context and source authority while returning
   most of the width to planning.
7. Restore padding on the outer main or horizontal scroller. Rejected because
   it would again shorten or inset the quick-links rail and move the scroller
   away from the physical right and bottom edges.
8. Keep the rail/scroller shell flush, inset only their inner work content by
   12 px vertically, add the same horizontal inset while the Braindump/work
   panel is expanded, and account for the authenticated-header divider in the
   fixed desktop canvas height. Selected because it restores panel and column
   breathing room without recreating the reported outer gutter.
9. Keep quick links device-local and copy them manually on every device.
   Rejected because it makes a personal navigation setup diverge from the
   signed-in owner and makes Dismiss/restore state surprising after switching
   devices.
10. Store one owner-scoped quick-links snapshot containing visibility, ordered
    items, dividers, and per-view empty-day behavior. Use the current device
    snapshot only to initialize an account that has no saved value, cache the
    latest confirmed value locally for offline viewing, and refresh on focus.
    Selected because it synchronizes the complete configuration atomically
    without adding another control or management surface.
11. Add a permanent mobile sidebar, horizontal icon rail, or fourth bottom
    navigation destination. Rejected because it compresses the one-day Planner,
    relies on unlabeled icons without hover, or destabilizes the accepted
    Braindump/Planner/Tasks navigation.
12. Put one borderless, named Views icon in the Planner top-navigation action
    area and open a labelled bottom sheet. Keep activation in the first sheet,
    switch to a full-height management mode for reorder/options, and surface an
    active-view chip below the day strip. Selected because the frequent action
    stays one tap away, management is thumb-reachable and explicit, and the
    global destination model remains unchanged.
13. Keep a positioned Dialog Sheet and hand-roll touch tracking for dismissal.
    Rejected because Base UI already provides a Drawer with gesture, focus,
    portal, overscroll, and cancellation semantics that match the installed
    shadcn preset.
14. Replace the mobile Sheet with a shared Base UI Drawer, keep Views in the
    header for both Planner and Braindump, right-align the mobile week controls,
    and prefill only writable List/priority filter properties in untouched
    contextual composers. Selected because it corrects discoverability,
    alignment, gesture dismissal, and filter continuity without adding a
    destination or changing canonical task creation.
15. Keep filtered Planner cards read-only for drag because partial-list indices
    looked ambiguous. Rejected once visible cards already resolve to canonical
    unfiltered indices: disabling the existing lift/drop path added a named Move
    detour without protecting order. Selected instead: enable the current card
    drag, insertion slots, DropZones, and keyboard move while a filter is
    applied, write canonical positions, and leave day/Backlog/Braindump sort
    menus disabled on a partial list.

## Recommended integration and before/after steps

At 768 px and wider, show a 48 px quick-links edge rail before the scrollable
Planner/work-rail surface. Remove the visible **Quick links** heading, outer
rounding, left border, and page inset; retain a quiet right divider so the rail
is structural rather than a floating card. It contains only the owner's
selected items. Every visible control is a 32 px icon-only button with a
complete accessible name and a right-side shared Tooltip on hover or keyboard
focus. The default selection is
**All tasks**, **Today**, **Important**, and **Braindump**, so the surface is
understandable without configuration. Task shortcuts expose their selected/current
semantics; **All tasks** clears a property filter, and activating the selected
filter again also returns to all tasks. Source shortcuts expand the canonical
work rail and select that source.

The complete configured icon row is the fine-pointer drag surface. Persist the
new order immediately on a valid drop; cancelled or invalid drops do not write.
Space/arrow keyboard reorder uses the sortable interaction, and each item's
context menu also exposes **Move up** and **Move down** so keyboard and no-drag
users never depend on direct manipulation. Announce pickup, target position,
drop, cancellation, and named moves. A dragged item's divider and view options
move with it.

Right-clicking an icon or pressing Shift+F10 opens its compact Base UI context
menu. Task-view shortcuts expose a **Planner** section with **Display empty
days**. It defaults on to preserve the current continuous rail; when off, hide
only loaded desktop day columns with no matching task, planned-repeat
projection, visible calendar event, or loading/error recovery. Source links do
not show this inapplicable option. Every item exposes **Add divider above**, a
presentation-only checkbox that renders one short Stone divider immediately
above that icon, plus Move up/down and Remove. Escape closes the menu and
returns focus to the same icon.

**Today** is the one date-scoped exception. With **Display empty days** off,
render exactly the saved-local Today column and suppress weekly Backlogs and
every non-Today column regardless of matching tasks, planned repeats, Calendar
events, loading, or error state. Keep the Today column itself mounted when it
is empty or recovering so capture and recovery remain available. With
**Display empty days** on, retain the existing continuous date rail.

Place the icon-only `+` after the last configured item. It remains visually hidden at
fine-pointer rest and appears when the sidebar is hovered or contains keyboard
focus; it always remains in the tab order and gains a visible focus ring. Its
anchored popover groups toggleable options under **Smart views**, **Filters**
(priorities and current Lists), and **Sources**. Toggling an item saves the
owner-scoped shortcut list without changing the current task or source unless
the active shortcut itself is removed. Online changes confirm through the
owner preference capability before the rail changes. While one save is
pending, configuration, reorder, and visibility controls are disabled rather
than accepting a second ambiguous snapshot. A failed save leaves the last
confirmed configuration in place and uses the existing nonblocking error
feedback. Escape/outside dismissal closes the popover and returns focus to
`+`.

Keep an icon-only **Dismiss quick links** control at the bottom of the rail.
Dismissal clears any active presentation filter and removes only the edge rail;
the task-list Planner remains edge to edge without introducing a page inset.
**Settings -> Appearance -> Desktop quick-links rail** restores or hides it without changing
configured items, order, dividers, or view options. This visibility setting is
desktop-only; the mobile Views action remains available.

Below 768 px, put a quiet borderless **Views** icon button in the authenticated
Planner top-navigation action area in both the Planner and Braindump mobile
destinations. It opens a labelled bottom Drawer with a visible swipe handle and the
configured shortcuts first and a secondary **More views** section, so applying a
view or opening a source remains one tap after opening the Drawer. **Manage**
reuses the Drawer at full height with visible drag handles, expandable item
options, Remove, and Add controls. Do not require long press for options. Task
options label empty-day behavior as desktop-only because mobile continues to
render exactly one selected day. Swipe down, Escape, outside press, activation,
and Done close the Drawer and return focus to the top-nav trigger. After
activating a task view, show a dismissible active-view chip in either mobile
destination so Braindump never has a hidden filter state. Activating **Today**
also selects the saved-local Today date; Calendar events or repeat projections
on other dates never add mobile columns. Source activation switches to the
existing Braindump/Available work destination.
Align the three mobile range controls to the right edge of their available
header region immediately before the Views/action cluster; desktop centering
does not change.

When a contextual Planner or Braindump composer has no saved or user-edited
draft, project the active filter into its initial writable properties. A
`list:<id>` filter preselects that current List, `priority:<value>` preselects
that priority, and **Important** preselects High. The default is visible in the
ordinary property controls and remains editable before submission. Preserve an
existing title or metadata draft exactly, and do not derive task state from
Today, Upcoming, Overdue, Completed, All tasks, or source shortcuts. Canonical
browser/task application creation remains authoritative.

Keep the accepted three-item bottom navigation unchanged.

Inside the edge-to-edge horizontal scroller, keep 12 px of top and bottom
breathing room around the complete work layout. While Braindump or another work
source is expanded, also inset that panel 12 px from the scroller's leading
edge and retain the existing 12 px panel-to-Planner gap. When the work rail is
collapsed, do not add a replacement left or right page gutter: the first
Backlog/day column keeps only the vertical inset. The desktop Planner canvas
subtracts both the authenticated header's 48 px content block and its 1 px
divider so the document itself has no idle vertical scroll range.

| Journey                               | Before | After | Delta |
| ------------------------------------- | -----: | ----: | ----: |
| Open Planner with no shortcut         |      0 |     0 |     0 |
| Apply a frequent List/priority view   |      2 |     1 |    -1 |
| Open a configured work source         |      2 |     1 |    -1 |
| Add or remove a shortcut              |    n/a |     2 |   n/a |
| Reorder a shortcut                    |    n/a |     1 |   n/a |
| Change one shortcut option            |    n/a |     2 |   n/a |
| Recover the dismissed rail            |    n/a |     2 |   n/a |
| Reuse configuration on another device |    n/a |     0 |   n/a |
| Apply a mobile Planner view           |    n/a |     2 |   n/a |
| Manage mobile quick links             |    n/a |     2 |   n/a |
| Drag a card while a filter is on      |      2 |     1 |    -1 |

## State, responsive, accessibility, and data contract

- **Desktop:** the quick-links rail is a 48 px fixed-width sibling of the
  Planner scroller and reaches the physical left content edge. The existing
  Braindump rail remains sticky inside the continuous horizontal work surface.
  The rail and scroller share the same top and bottom edges, fill the remaining
  authenticated shell height, and leave no outer desktop page padding or gap
  between them. The scroller reaches the physical right and bottom content
  edges. Its inner work layout keeps a 12 px vertical inset; the expanded
  Braindump/work panel also keeps a 12 px leading inset and its 12 px gap before
  Backlog/day columns. Collapsing the work panel removes that horizontal inset
  rather than leaving an empty page gutter. Dismissal removes the full
  quick-links width without changing these inner-content rules. The fixed
  desktop canvas includes the authenticated-header divider in its height
  calculation, so sparse content does not create document-level vertical
  scrolling. Platform safe-area insets still protect interactive content.
  The rail is also available while Planner's right-side Timeline panel is open,
  but not in the full-day Plan surface where cards are arranged by time rather
  than filtered.
- **Mobile/touch:** no quick-links rail or fourth navigation item renders below
  768 px. A borderless, named top-nav Views control remains present in Planner
  and Braindump and opens a safe-area-aware bottom Drawer with 44 px or larger
  activation targets and a swipe handle. Swipe down closes it; the first state
  exposes configured and additional views; full-height Manage exposes visible drag
  handles, disclosure controls, removal, and Add. Mobile remains a one-day
  Planner, **Today** selects only Today, and the active-view chip makes hidden
  filter state visible and reversible in both mobile destinations. The mobile
  range controls are right-aligned before the action cluster. Dismissing the
  desktop rail does not remove mobile Views.
- **Keyboard/focus:** every configured icon is a named button with current
  state for task filters and an instruction describing activation, reorder,
  and options. `+` is reachable while visually quiet, sortable keyboard
  movement and context-menu alternatives preserve a complete no-pointer path,
  each icon exposes its label in the shared right-side Tooltip on focus and
  hover, popovers/menus return focus, Escape cancels without mutation, and
  dismissal has a complete accessible name.
  The mobile trigger exposes expanded/controls state, Drawer focus is trapped,
  swipe, Escape, outside press, or activation dismissal returns focus to the
  trigger, and Manage provides the sortable keyboard interaction plus visible
  disclosure controls. Swipe dismissal ignores the drag handles while a quick
  link is being reordered.
- **Loading/empty/error:** shortcut definitions remain usable while Planner
  ranges load. With **Display empty days** on, a filter can legitimately leave a
  column empty and its composer remains mounted. Turning it off removes only
  successfully loaded empty desktop days; loading/error recovery columns stay
  mounted for property filters. The Today exception keeps its own column
  mounted but suppresses every non-Today date and Backlog regardless of
  planned-repeat, Calendar, loading, or error content. Work-source shortcuts
  keep the existing loading, empty, stale, retry, read-only, and pagination
  states.
- **Disabled/read-only:** filtering and source viewing remain available in
  read-only Planner. Read-only, pending placement, and incomplete range loading
  still disable drag. An applied sidebar or Views filter no longer disables
  card lift, insertion gaps, DropZones, or keyboard move: visible cards use
  canonical unfiltered indices, dropping onto a filtered day appends after
  hidden tasks in that column, and hidden neighbors keep their relative order.
  Named Move/property controls remain complete. Day, Backlog, and Braindump
  sort menus stay disabled while a filter is showing a partial list.
- **Loading/sync:** server-rendered Planner and Settings begin with the saved
  owner snapshot, avoiding a default-rail flash. A previously device-local
  snapshot initializes the account only while the owner has no server value;
  concurrent initialization returns the already-authoritative value. Focus or
  visibility recovery refetches the owner snapshot. Offline restore uses the
  latest owner-partitioned confirmed cache for viewing and does not offer
  configuration writes that could falsely claim cross-device persistence.
- **Rollback/destructive:** curation and visibility are presentation-only.
  Online edits are confirmation-first; failure keeps the last confirmed value
  and offers nonblocking retry guidance. Dismissal is reversible and is not a
  destructive confirmation.
- **Capture inheritance:** only a completely untouched contextual draft receives
  an active List/priority default. Existing saved drafts and explicit metadata
  remain unchanged. Creation failure preserves the submitted inherited value;
  success resets to a new untouched draft and reapplies the still-active filter.
  Invalid or removed Lists fall back to no inherited List.
- **Reduced motion:** the rail uses no entrance animation. The add popover and
  hover reveal use existing reduced-motion-safe primitives. Drawer motion uses
  the shared Base UI reduced-motion treatment; swipe dismissal remains direct.
- **Data contract:** one versioned owner-profile snapshot stores quick-link
  items, order, `dividerAbove`, `displayEmptyDays`, and visibility. It is
  bounded to 32 unique known or List shortcuts and is read/written through
  `@uredan/application` using existing preference scopes. The capability is a
  recorded ADR 0012 presentation exemption because it changes only which
  existing browser views are shown; no task or external-source command is
  added. The additive nullable profile field allows the deployed application
  to coexist during rollout and distinguishes an unconfigured account for
  one-time migration. The existing v2/v1 device parsers remain only for safe
  migration and owner-partitioned confirmed cache. Filters still operate only
  over owner-scoped tasks already loaded in Planner.

## Verification plan

- Unit-test v1 migration, v2 preference parsing, invalid/duplicate items,
  option defaults, serialization, smart-view, priority, and List matching.
- Unit-test visible-card canonical indices, filtered same-day insertion that
  preserves hidden neighbors, and filtered drops onto a day whose visible list
  is empty.
- Unit-test the account snapshot schema, owner-scoped repository read/write,
  first-writer initialization, application scope/exemption mapping, browser
  route validation, confirmation-first client writes, failed-save preservation,
  owner-partitioned cache migration, and focus refresh.
- Component-test default items, grouped configuration, toggle behavior, hover
  and focus reveal, active-filter clearing, source callbacks, dismissal, and
  focus return.
- In desktop browser coverage, assert the 48 px flush edge geometry, absent
  heading/visible labels, shared rail/scroller top and bottom edges, zero gap
  between them, a scroller that reaches the right and bottom content edges,
  no document-level vertical overflow, a 12 px top/bottom content inset, and a
  12 px leading inset around the expanded Braindump/work panel that disappears
  when the panel is collapsed,
  named hover/focus tooltips, small `+`/Dismiss controls, add a
  List shortcut, reorder it by pointer drag and verify persistence, use the
  context menu to add a divider and turn off empty days, verify only genuinely
  empty successful desktop days disappear, verify unrelated cards stay hidden
  while filtered drag targets remain enabled, drag a matching card to another
  day and confirm hidden tasks keep their unfiltered order, then clear the
  filter and open Braindump/Available work from a source shortcut.
- Seed future Calendar content and a planned-repeat projection, apply **Today**
  with empty days off, and assert that only the saved-local Today date item
  remains with no weekly Backlog. Keep separate coverage proving property
  filters still preserve Calendar, repeat, loading, and error columns.
- In Settings browser coverage, restore the dismissed rail and verify the
  configured items remain. Simulate a second device with the same owner,
  confirm it loads the ordered items/options/visibility, change that snapshot,
  refocus the first device, and confirm it refreshes without changing the
  active task filter unexpectedly. At 375 px assert the Planner and Settings do
  not add a fourth navigation item, rail, or horizontal overflow. Verify the
  ghost top-nav Views trigger in Planner and Braindump, right-aligned mobile
  range controls, labelled Drawer, swipe/keyboard dismissal, filter activation
  and chip in both destinations, strict Today selection, focus return,
  full-height Manage mode, visible drag handles, per-item desktop-only
  empty-day copy, add/remove, and persistence. Apply a List filter and assert
  untouched Planner and Braindump composers preselect it; repeat for priority
  and Important, then verify an existing draft is preserved and the submitted
  task retains the inherited property.
- Inspect updated desktop and 375 px screenshots, then run format,
  architecture, environment, MCP, recovery, lint, typecheck, focused tests,
  Storybook, app build, and focused Playwright coverage.
