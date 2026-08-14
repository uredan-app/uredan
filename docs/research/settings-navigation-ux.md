# Settings routes and authenticated navigation UX impact

Status: implementation brief

Reviewed: 2026-08-14

Decisions:
[ADR 0011](../adr/0011-appearance-modes-and-ambient-themes.md),
[ADR 0013](../adr/0013-personal-task-system-and-navigation.md),
[ADR 0022](../adr/0022-day-timeline-planning.md), and
[ADR 0025](../adr/0025-unified-local-first-authenticated-shell.md)

## User outcome and frequency

A signed-in user can enter Settings through the existing account control, keep
the same authenticated navigation used by Planner and Tasks, and open one
focused settings page at a time. Settings entry is occasional, while movement
between settings pages becomes more useful as each area expands. Success means
the shared logo, Braindump control, Planner and Tasks links, New task action,
account state, mobile navigation, Settings heading, and responsive Settings
navigation remain stable while only the selected section content changes.

The canonical pages are Profile, Planning, Appearance, Notifications,
Subscription, optional AI access, and Account. `/settings` remains a compatible
entry and redirects to `/settings/profile`; an MCP resume request redirects to
the AI access page.

## Existing journey and regression surface

The first Settings reorganization copied the authenticated header into the
Settings client, omitted the desktop Braindump control, and wrapped the logo in
the obsolete authenticated Alpha flag. It kept all seven cards in one document
and used anchors or a compact selector to scroll between them. That reduced
initial scanning but left the route crowded and made future expansion compete
for one page.

The corrected journey is **account control -> Profile settings -> choose a
Settings page -> use that page's controls**. Opening a named page adds one
navigation action only when the desired page is not Profile; direct links enter
that page without the extra action. Preference save flows keep their current
step count. A 2026-08-14 regression placed the Settings heading, sidebar or
selector, section content, and full-page loading fallback in each route page;
ordinary section navigation therefore replaced the complete Settings subtree.
The shared `/settings` layout now owns the heading and responsive navigation,
while the route child owns only section content and its bounded skeleton.
Adjacent regression surfaces are shared Planner/Tasks navigation,
desktop Braindump state, mobile Braindump/Planner/Tasks order, Quick Add,
alpha-notice focus return, preference pending/error states, MCP resume,
sign-out recovery, delete confirmation, themes, safe areas, and 375 px
overflow.

## Current pattern evidence

- The accepted authenticated shell introduced by ADR 0025 owns persistent
  desktop and mobile primary navigation for Planner and Tasks. Settings needs
  the same identity and navigation, but it does not join the Planner/Tasks
  local-replica projection.
- The current product UI guide requires the authenticated logo to omit the
  Alpha flag and gives Braindump, Planner, and Tasks one compact control tier.
  The explanatory Alpha notice remains separate and dismissible.
- The existing Settings sidebar primitives already use shadcn composition with
  Base UI and Uredan semantic tokens. They can render ordinary route links with
  `aria-current="page"` without introducing a new component system.
- ADR 0013 keeps Braindump, Planner, and Tasks as the exact three mobile
  destinations. Settings remains available from the top account control rather
  than becoming a fourth bottom-navigation item.
- This corrects a recently introduced Uredan workflow and follows explicit
  product direction. Additional competitor research would not change the route
  hierarchy or shared-shell requirement.

## Options and rejected alternatives

1. Keep the single document and repair only the copied navbar. Rejected because
   it preserves the crowding and expansion constraint.
2. Keep one route and hide inactive sections client-side. Rejected because
   pages would not have canonical URLs, route loading boundaries, or native
   link behavior.
3. Add Settings to the primary or mobile product navigation. Rejected because
   it would conflict with ADR 0013 and duplicate the account entry.
4. Extend the shared authenticated shell to Settings, remove the copied header,
   and use canonical `/settings/<section>` routes with one visible section per
   page. Selected because it preserves product navigation while giving every
   settings area independent room to grow.
5. Keep the Settings heading and section navigation inside every section page.
   Rejected after direct inspection because it remounts stable navigation and
   lets the route fallback replace the complete Settings surface. The nested
   `/settings` layout is the least disruptive correction: canonical URLs and
   section data loading remain unchanged while stable local chrome persists.

## Recommended integration and before/after steps

- Before: account control -> `/settings` -> scan or scroll to a card.
- After: account control -> `/settings/profile`; choose a sidebar link or compact
  selector -> a canonical Settings page.
- Desktop Settings navigation uses normal links in the existing shadcn sidebar.
  The active page has visible selected styling and `aria-current="page"`.
- The persistent Settings page heading already names the desktop surface, so
  the sidebar starts directly with its links and does not repeat a `Settings`
  group label.
- Mobile/tablet uses the existing labelled Settings selector. Choosing a value
  performs normal route navigation and leaves the bottom product navigation
  unchanged.
- The shared shell renders the logo without `AlphaIdentity`. On Settings, the
  desktop Braindump control opens the Braindump destination because no
  Braindump panel is mounted there; on Planner and Tasks it retains its existing
  disclosure behavior.
- Existing `/settings` links remain valid through the Profile redirect. Direct
  product links should use `/settings/profile` to avoid an unnecessary hop.

## State, responsive, accessibility, and data contract

- **Desktop:** the shared sticky header remains mounted above a 15rem Settings
  sidebar and one flexible page column. Route changes do not duplicate the
  header or Alpha flag.
- **Mobile/tablet:** the Settings selector remains above the page content. The
  fixed Braindump, Planner, Tasks navigation keeps its order and safe-area
  clearance. Settings is not added to it.
- **Keyboard/focus/touch:** sidebar entries are links with visible focus rings
  and at least 44 px height. The selector uses the Base UI-backed shadcn Select;
  selection navigates to the chosen route. Native browser Back/Forward restores
  the previous Settings page. Route transitions do not force focus into the
  page content.
- **Loading/empty:** the Settings heading and responsive navigation remain
  mounted; only the section content column shows a quiet bounded skeleton.
  Optional AI access is absent from the menu when disabled; a stale direct AI
  access URL returns to Profile.
- **Pending/disabled/read-only:** each page retains the current pending and
  read-only behavior of its controls. Navigation remains available while a
  request is pending.
- **Error/rollback:** existing inline preference errors, appearance rollback,
  notification recovery, billing errors, MCP retry, sign-out warning, and
  delete confirmation stay on their owning page.
- **Reduced motion:** route and menu changes add no animation. Existing theme
  and loading motion policies remain unchanged.
- **Destructive:** account deletion stays only on Account and retains its named
  confirmation. Sign-out keeps its offline-capture warning.
- **Data/MCP:** route separation is presentation-only. Browser and MCP adapters
  retain the same owner-scoped application capabilities, PostgreSQL authority,
  and planning increment schema.

## Verification plan

- Assert `/settings` redirects to Profile and every menu entry changes the URL
  and renders only its owning section.
- Mark the mounted Settings layout before section navigation and assert the same
  instance, page heading, and desktop sidebar remain after the route changes;
  assert the desktop sidebar has no redundant group label.
- Verify direct and Back/Forward navigation for Profile, Planning, Appearance,
  Notifications, Subscription, AI access when enabled, and Account.
- Verify the Settings header is the shared shell, includes the desktop
  Braindump action, and contains no authenticated Alpha flag on Settings,
  Planner, Tasks, or sign-in.
- Verify desktop sidebar, compact selector, mobile navigation, Quick Add,
  safe-area clearance, keyboard use, and no horizontal overflow at 375 px.
- Re-run the one-hour planning save, appearance, notification, MCP resume,
  sign-out, delete, shell/Braindump, and accessibility journeys.
- Run format, architecture, MCP registry, lint, typecheck, relevant unit and
  Storybook checks, product builds, and focused desktop/mobile Playwright before
  merge.
