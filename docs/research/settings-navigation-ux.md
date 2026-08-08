# Settings navigation and planning increment UX impact

Status: implementation brief

Reviewed: 2026-08-09

Decisions:
[ADR 0011](../adr/0011-appearance-modes-and-ambient-themes.md),
[ADR 0013](../adr/0013-personal-task-system-and-navigation.md), and
[ADR 0022](../adr/0022-day-timeline-planning.md)

## User outcome and frequency

A signed-in user can recognize the Settings page as part of the authenticated
application, jump directly to a named settings section, and choose a one-hour
planning increment. Settings entry remains occasional; section navigation is
most useful when the page grows or an account integration links to a specific
area. Saving a preference remains an explicit, reversible action in the
existing control.

The entry point remains the account control in authenticated navigation. The
success condition is reaching and changing the intended setting without first
returning to Planner, losing global New task access, or scanning every card.

## Existing journey and regression surface

The current Settings route replaces authenticated navigation with a Back to
planner link and places all content in one column. Profile combines identity,
time zone, working hours, planning increment, and sign-out. Appearance,
Notifications, Subscription, optional AI access, and Delete account follow as
separate surfaces. Changing the planning increment is **open Settings -> find
Profile -> choose increment -> Save increment**.

The revised page keeps that four-action preference path and the same route. It
adds direct in-page anchors for Profile, Planning, Appearance, Notifications,
Subscription, optional AI access, and Account. Adjacent regression surfaces are
authenticated Planner/Tasks navigation, global Quick Add, mobile bottom
navigation, alpha-notice focus, preference pending/error states, MCP resume
focus, sign-out recovery, delete confirmation, ambient themes, safe areas, and
375 px overflow.

The current product, code, mock-auth Playwright journeys, and Storybook are
available. Live account persistence is not required to inspect this
presentation change; owner-scoped route and application tests cover the new
increment value.

## Current pattern evidence

This is a narrow reorganization of existing controls, not a materially new
workflow, so another competitor review would not change the insertion point:

- The current Uredan Tasks destination uses a persistent local navigation
  sidebar on desktop and a compact labelled selector below the desktop
  breakpoint. Settings can reuse that accepted responsive mental model without
  becoming a new top-level destination.
- The current authenticated Planner and Tasks headers use the mark, Planner and
  Tasks links, global New task access, and an account control. Settings should
  preserve that shell and mark the account control as current.
- The official shadcn Sidebar source was revalidated through the current CLI on
  2026-08-09. Its `Sidebar`, `SidebarContent`, `SidebarGroup`, `SidebarMenu`,
  `SidebarMenuItem`, and `SidebarMenuButton` composition matches the requested
  desktop section index. Uredan keeps the Base UI implementation and its own
  semantic tokens rather than importing Radix or overwriting established
  primitives.
- ADR 0022 already owns the planning-increment preference and five-minute
  default. Adding 60 minutes extends its bounded options without changing
  snapping, persistence authority, or the Timeline entry flow.

## Options and rejected alternatives

1. Keep the one-column page and add only a larger heading. Rejected because it
   does not provide the requested section navigation or reduce scanning.
2. Create separate Settings routes or tabs for each section. Rejected because
   it adds navigation and loading boundaries, complicates deep links and save
   recovery, and turns occasional settings into a multi-page workflow.
3. Use a permanent application-wide sidebar. Rejected because ADR 0013 keeps
   primary navigation in the authenticated header and explicitly avoids a
   permanent Planner sidebar.
4. Keep one `/settings` document, split Profile and Planning, add a sticky
   shadcn section sidebar on wide screens, and use a compact section selector
   on narrower screens. Chosen because it adds no route or save step, retains
   browser anchor behavior, and follows existing Uredan responsive patterns.

## Recommended integration and before/after steps

- Before entry: account control -> Settings page with Back to planner. After:
  account control -> Settings within the authenticated navbar.
- Before section access: scroll and scan cards. After: choose a named sidebar
  link or compact section selector -> the existing section receives the scroll
  position.
- Before planning increment: choose 5, 10, 15, or 30 minutes -> Save. After:
  choose 5, 10, 15, 30 minutes, or 1 hour -> Save.

The standard planning-increment step delta is zero. The sidebar does not add a
top-level destination, modal, confirmation, or recurring Planner step.

## State, responsive, accessibility, and data contract

- **Desktop:** at wide widths, a 15rem sticky section sidebar and one flexible
  content column share the existing bounded page width. The authenticated
  header remains sticky above both.
- **Mobile/tablet:** the sidebar is replaced by one labelled section selector;
  the fixed Braindump, Planner, Tasks navigation retains its order and safe-area
  clearance. New task remains above that navigation rather than overlapping it.
- **Keyboard/focus/touch:** sidebar entries are ordinary links with visible
  shared focus rings and at least 44 px touch height. The compact selector uses
  the Base UI-backed shadcn Select. Choosing a section scrolls without moving
  focus into the content. Native anchors remain available when scripts fail.
- **Loading/empty:** the loading shell preserves navbar, sidebar, and content
  geometry. Optional AI access is omitted from both the navigation and content
  when unavailable by configuration; other sections are never empty.
- **Pending/disabled/read-only:** preference controls retain their existing
  pending and read-only behavior. Section navigation stays available while a
  request is pending so error recovery is not trapped.
- **Error/rollback:** existing inline preference errors, appearance rollback,
  notification recovery, billing errors, MCP retry, sign-out warning, and
  delete confirmation remain inside their owning sections.
- **Reduced motion:** section jumps are immediate and add no animation. Existing
  appearance and loading motion policies remain unchanged.
- **Destructive:** account deletion remains the only irreversible setting and
  keeps its named confirmation. Sign-out keeps its offline-capture warning.
- **Data/MCP:** 60 minutes is added to the shared owner-scoped planning
  increment schema used by browser and MCP adapters. PostgreSQL remains
  authoritative, and the browser never accepts an owner ID.

## Verification plan

- Unit-test the shared planning-increment schema and browser route with 60
  minutes while retaining rejection of unsupported values.
- Storybook-test the shared shadcn sidebar composition, active state, and
  keyboard focus at wide and narrow widths.
- Playwright-test the authenticated navbar, desktop sidebar, compact selector,
  mobile navigation, anchor access, 1-hour save, safe-area clearance, no
  horizontal overflow, and Settings accessibility.
- Re-run appearance, notification, AI access, sign-out, delete, Planner
  Timeline, and Quick Add regression coverage as applicable.
- Run format, architecture, MCP registry, lint, typecheck, focused unit and
  Storybook interaction/accessibility checks, the app build, and focused
  desktop/mobile Playwright journeys before merge.
