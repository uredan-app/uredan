# Planner quick links sidebar UX impact

Status: implementation brief

Reviewed: 2026-08-30

Related decisions: [ADR 0019](../adr/0019-exclusive-braindump-placement.md),
[ADR 0038](../adr/0038-read-only-github-work-sources.md), and
[ADR 0040](../adr/0040-bounded-provider-integration-platform.md).

## User outcome and frequency

On desktop, an owner can keep a short personal set of Planner shortcuts for
frequent smart views, one-property filters, and configured work sources. A
shortcut either narrows the tasks already projected in Planner or opens the
existing Braindump/Available work rail at the requested source. Using a shortcut
may be daily; configuring or dismissing the rail is occasional.

Success means one activation can show only a chosen List, high-priority work,
or another supported view without navigating to Tasks; source shortcuts reveal
the canonical work rail rather than duplicating it. The owner can dismiss the
complete quick-links rail and later restore it in **Settings -> Appearance**.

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
inspected. No pre-change development server was needed; the committed visual
baseline plus current code and tests establish the affected geometry and
interaction state.

The standard Planner entry remains zero extra steps. Opening a configured view
or source changes from navigating or opening the work rail and choosing its tab
to one shortcut activation. Adding or removing a shortcut is **hover/focus the
rail -> Add quick link -> choose item**. Adjacent regressions include the
continuous horizontal rail, sticky Braindump geometry, day/Backlog totals,
task-card actions, drag/reorder indices, work-source loading and errors,
desktop keyboard focus, Settings restoration, mobile navigation, 375 px layout,
and device-local preference failure.

## Current pattern evidence

- [Todoist Favorites](https://www.todoist.com/help/todoist/features/add-a-project-label-or-filter-to-favorites-in-todoist-zezDfvSK),
  reviewed 2026-08-30, lets a user place projects, labels, and filters in a
  personal sidebar section and remove them again. The useful evidence is the
  mixed shortcut taxonomy and reversible curation, not Todoist's navigation or
  branding.
- [Linear Custom Views](https://linear.app/docs/custom-views) and
  [Linear Favorites](https://linear.app/docs/favorites), reviewed 2026-08-30,
  let filtered views become sidebar shortcuts, expose add/remove actions, and
  keep filtering contextual to the current issue surface. The useful evidence
  is separating a durable shortcut definition from the currently applied
  filter.
- Uredan's accepted Tasks sidebar already groups smart views, saved views,
  Lists, and labels, while the Planner work rail already owns source switching.
  The new rail reuses those terms and source actions without moving management
  out of Tasks or cloning provider panels.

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
5. Add one narrow desktop quick-links rail before the existing work rail, use
   an anchored grouped popover for configuration, and keep Settings only as the
   recovery toggle. Selected because it preserves Planner context, source
   authority, and mobile navigation.

## Recommended integration and before/after steps

At 768 px and wider, show a narrow **Quick links** sidebar before the scrollable
Planner/work-rail surface. It contains only the owner's selected items. The
default selection is **All tasks**, **Today**, **Important**, and
**Braindump**, so the surface is understandable without configuration. Task
shortcuts use pressed/selected semantics; **All tasks** clears a filter, and
activating the selected filter again also returns to all tasks. Source
shortcuts expand the canonical work rail and select that source.

Place `+` after the last configured item. It remains visually hidden at
fine-pointer rest and appears when the sidebar is hovered or contains keyboard
focus; it always remains in the tab order and gains a visible focus ring. Its
anchored popover groups toggleable options under **Smart views**, **Filters**
(priorities and current Lists), and **Sources**. Toggling an item updates the
device-local shortcut list immediately without changing the current task or
source unless the active shortcut itself is removed. Escape/outside dismissal
closes the popover and returns focus to `+`.

Keep **Dismiss quick links** at the bottom of the sidebar. Dismissal clears any
active presentation filter, removes the rail and its gutter, and returns the
space to Planner. **Settings -> Appearance -> Planner quick links on this
device** restores or hides it without changing the configured items.

| Journey                             | Before | After | Delta |
| ----------------------------------- | -----: | ----: | ----: |
| Open Planner with no shortcut       |      0 |     0 |     0 |
| Apply a frequent List/priority view |      2 |     1 |    -1 |
| Open a configured work source       |      2 |     1 |    -1 |
| Add or remove a shortcut            |    n/a |     2 |   n/a |
| Recover the dismissed rail          |    n/a |     2 |   n/a |

## State, responsive, accessibility, and data contract

- **Desktop:** the quick-links rail is a fixed-width sibling of the Planner
  scroller. The existing Braindump rail remains sticky inside the continuous
  horizontal work surface. Dismissal removes the full quick-links width and
  gutter. The rail is also available while Planner's right-side Timeline panel
  is open, but not in the full-day Plan surface where cards are arranged by
  time rather than filtered.
- **Mobile/touch:** no quick-links rail or extra navigation item renders below
  768 px. Existing mobile Planner, Braindump, Tasks, swipes, and safe-area
  behavior remain unchanged. Settings describes the preference as desktop and
  device-local.
- **Keyboard/focus:** every configured item is a named button with pressed state
  for task filters. `+` is reachable while visually quiet, the popover follows
  Base UI roving/focus-return behavior, Escape cancels without mutation, and
  dismissal has a complete accessible name.
- **Loading/empty/error:** shortcut definitions remain usable while Planner
  ranges load. A filter can legitimately leave a column empty; its composer
  and loading/error state remain mounted. Work-source shortcuts keep the
  existing loading, empty, stale, retry, read-only, and pagination states.
- **Disabled/read-only:** filtering and source viewing remain available in
  read-only Planner. Filtered task reordering and cross-destination drag are
  disabled because partial-list indices are ambiguous; named task property and
  placement controls keep their existing authority.
- **Rollback/destructive:** curation and visibility are presentation-only and
  apply immediately. Storage failure keeps a safe in-memory session value and
  the last durable value for the next load. Dismissal is reversible and is not
  a destructive confirmation.
- **Reduced motion:** the rail uses no entrance animation. The add popover and
  hover reveal use existing reduced-motion-safe primitives.
- **Data contract:** quick-link IDs and visibility are versioned device-local
  preferences. Filters operate only over owner-scoped tasks already loaded in
  the Planner range. No task, List, placement, source, ownership, entitlement,
  browser route, application capability, or MCP contract changes.

## Verification plan

- Unit-test preference parsing, invalid/duplicate IDs, visibility, smart-view,
  priority, and List matching.
- Component-test default items, grouped configuration, toggle behavior, hover
  and focus reveal, active-filter clearing, source callbacks, dismissal, and
  focus return.
- In desktop browser coverage, add a List shortcut, apply it, verify unrelated
  cards and filtered drag targets are absent/disabled, clear it, open
  Braindump/Available work from a source shortcut, dismiss the rail, and verify
  the Planner reclaims its width.
- In Settings browser coverage, restore the dismissed rail and verify the
  configured items remain. At 375 px assert the Planner and Settings do not add
  a fourth navigation item, rail, or horizontal overflow.
- Inspect updated desktop and 375 px screenshots, then run format,
  architecture, environment, MCP, recovery, lint, typecheck, focused tests,
  Storybook, app build, and focused Playwright coverage.
