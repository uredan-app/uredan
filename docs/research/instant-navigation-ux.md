# Instant navigation UX impact

Status: implemented and verified

Reviewed: 2026-08-09

## User outcome and frequency

Uredan users should see useful destination UI immediately when they follow an
internal link, while request-time content continues loading in place. This
applies to every public-website route change and to the frequent authenticated
Planner, Braindump, Tasks, and Settings journeys. Success means navigation
starts rendering from a prefetched App Shell on click without adding a control,
route, modal, confirmation, or standard-flow step.

The public website and authenticated product are the two Next.js applications
in scope. Storybook uses Vite and does not participate in Next.js routing.

## Existing journey and regression surface

Both Next.js applications use the App Router and `next/link`. The website is
predominantly static, including its legal, AI, and comparison destinations.
The authenticated app resolves a validated session, owner-scoped task data,
entitlement, timezone, and appearance on the server. Planner and Tasks already
provide route loading UI; public routes rely on their static render. Current
primary navigation is Planner and Tasks on desktop and exactly Planner,
Braindump, and Tasks on mobile, with Account retained in the header. Those
destinations, labels, order, active state, and focus order do not change.

The standard flow is one activation before and after: activate a link, then use
the destination. Today, the destination can wait for its full prefetched or
request-time render. After this change, its static or fallback shell can render
on activation and fresh content streams into that shell. The step-count delta
is zero.

The adjacent regression surface includes authentication redirects, URL-restored
Tasks filters and views, Planner query parameters, browser Back and Forward,
scroll position, dialogs and disclosures preserved by React Activity, late
optimistic failures after leaving Planner, loading and error announcements,
offline routes, public hash links, legal and comparison routes, read-only
entitlement, and safe-area navigation at 375 px.

The current running product could not be inspected before the dependency
upgrade because this isolated worktree initially had no installed Playwright
executable. The existing route code, loading files, desktop/mobile navigation
tests, and accepted navigation research were inspected first. After the
upgrade, the app and website were exercised with mock auth in development and
production modes across the full browser and viewport matrix, including the
375 px and 1280 px navigation references.

## Current pattern evidence

- The [Next.js 16.3 release](https://nextjs.org/blog/next-16-3), reviewed on
  2026-08-05, defines Instant Navigations as an opt-in combination of Cache
  Components and Partial Prefetching. It keeps Server Components and Suspense
  as the primary tools and adds development validation for blocking routes.
- The [instant navigation guide](https://nextjs.org/docs/app/guides/instant-navigation)
  defines an instant navigation as rendering static, cached, or fallback UI on
  click while uncached content streams. It recommends keeping fresh data behind
  Suspense rather than guessing a cache lifetime.
- The [Partial Prefetching adoption guide](https://nextjs.org/docs/app/guides/adopting-partial-prefetching)
  changes ordinary links to prefetch one reusable App Shell per route and
  reserves `prefetch={true}` for intentional URL-data prefetching. Uredan has no
  existing explicit `prefetch={true}` calls to migrate.
- The accepted [flat task list and day swipe UX](./flat-task-list-and-day-swipe-ux.md)
  and [personal task system ADR](../adr/0013-personal-task-system-and-navigation.md)
  already govern Uredan's exact desktop and mobile destinations, focus-visible
  navigation, URL restoration, and touch treatment. Instant rendering changes
  the timing inside that accepted journey, not its information architecture, so
  additional competitor research would not change the decision.

The product UI and brand guides were rechecked. No new visual primitive, token,
logo treatment, typeface, icon, radius, or elevation rule is needed. Existing
route skeletons, semantic surfaces, and focus treatments carry the behavior.

## Options and rejected alternatives

1. **Upgrade Next.js without enabling the new navigation model.** Rejected
   because it leaves the requested user-visible outcome disabled.
2. **Enable the flags only for the static website.** Rejected because the
   authenticated Planner-to-Tasks journey is more frequent and already has
   loading boundaries that can preserve fresh per-user data while rendering an
   immediate shell.
3. **Cache complete authenticated pages to maximize the shell.** Rejected
   because owner-scoped tasks, entitlement, reminders, and session state must
   remain fresh and server-authoritative. No global or cross-user cache is
   introduced for authenticated data.
4. **Enable Cache Components and Partial Prefetching in both Next.js apps, then
   adapt route boundaries without changing data authority.** Chosen. Static
   website content can enter the shell, while authenticated request-time data
   streams through existing or focused loading boundaries.

## Recommended integration and before/after steps

- Before: activate an internal link -> wait for the destination render -> use
  the destination.
- After: activate the same link -> see its App Shell or focused loading UI
  immediately -> fresh dynamic content replaces the fallback -> use the same
  destination.
- Completion and cancellation remain browser navigation semantics. Browser Back
  and Forward remain the recovery path. No new dismissal or focus-return rule is
  introduced.
- Ordinary links keep the Partial Prefetching default. Uredan should add
  `prefetch={true}` only when a reviewed route needs URL-specific data ahead of
  the click and its request cost is justified.

## State, responsive, accessibility, and data contract

| Dimension          | Contract                                                                                                                                                                                                         |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop            | Planner, Tasks, website, and legal navigation retain their current geometry and labels. The destination shell appears without replacing shared chrome.                                                           |
| Mobile/touch       | Exactly Planner, Braindump, and Tasks remain in the bottom navigation. Touch targets, safe areas, selected state, and one-day Planner layout are unchanged.                                                      |
| Keyboard/focus     | Links retain native keyboard activation and visible focus. Streaming content does not steal focus. Browser Back restores the accepted route and local context.                                                   |
| Loading            | Existing Planner and Tasks loading UI stays authoritative for dynamic content. Public static content should render directly from the shell. Fallbacks remain bounded and descriptive.                            |
| Empty/error        | Existing empty and route error states remain in place. A failed stream must not blank shared navigation or discard a recoverable client draft.                                                                   |
| Disabled/read-only | Navigation remains available. Server-side entitlement continues to reject mutations while allowing reads; prefetching never grants access.                                                                       |
| Offline            | Static offline routes remain reachable. Instant navigation does not broaden service-worker caching or cache authenticated API responses.                                                                         |
| Activity/state     | Recently visited routes may remain hidden rather than unmounted. Effects must clean up correctly, dialogs must not remain operable while hidden, and stale notifications must not publish after leaving a route. |
| Reduced motion     | No transition animation is added. Existing reduced-motion and instant alignment behavior is unchanged.                                                                                                           |
| Rollback           | Removing `partialPrefetching` and `cacheComponents` restores the prior router behavior without a schema or data rollback.                                                                                        |
| Destructive        | Not applicable. Navigation changes no task, account, billing, or import record.                                                                                                                                  |
| Data/parity        | Session validation, owner predicates, entitlement, timezone, rollover, and mutation authority remain server-side. Browser and MCP capability contracts are unchanged.                                            |

## Loading placeholder alignment and past-day total addendum

### User outcome and frequency

Frequent Planner and Tasks navigation should hold the same geometry, surface
hierarchy, and appearance while owner-scoped content streams. A user scanning a
past Planner day should not repeatedly see a low-value `0m`, while any positive
unfinished estimate remains visible. Success means the fallback feels like the
destination it will become, works in light and dark appearance, and changes no
navigation or task step.

### Existing journey and regression surface

The standard journey remains one activation followed by use of the destination;
the step-count delta is zero. The current Planner fallback renders four equal
bordered cards even though the loaded desktop journey uses an optional 320 px
Braindump rail and flat 288–320 px day columns. The current Tasks fallback uses
a fixed Stone-50 background, omits the Braindump rail, and reduces the loaded
three-surface desktop hierarchy to a sidebar and six oversized rows. The supplied
production captures confirmed the geometry mismatch and the light fallback
covering a dark canvas.

Adjacent regression surfaces are the authenticated header height and safe area,
desktop Braindump visibility, Tasks local navigation and result header, mobile
flat destinations, reduced motion, route loading announcements, ambient themes,
Planner Backlog totals, current and future empty-day totals, unavailable totals,
and positive remaining time on past days.

### Current pattern evidence

The accepted product UI guide requires loading to preserve layout, uses
near-translucent semantic surfaces for authenticated chrome and Tasks desktop
panes, and keeps Planner day regions flat. The accepted Tasks library research
keeps row skeletons inside the result region. The production captures and the
current `loading.tsx`, Planner, Tasks, `DayColumn`, and Task Library implementations
were revalidated on 2026-08-09. This is an exact extension of accepted Uredan
patterns rather than a new workflow, so competitor research would not change the
decision.

### Options and rejected alternatives

1. Keep the placeholders and only correct the Tasks background. Rejected because
   both routes would still reflow materially when content arrives.
2. Recreate complete controls and task-card anatomy in the fallbacks. Rejected
   because inert loading UI would imply unavailable actions and create brittle
   duplication.
3. Use one generic full-page list skeleton for both routes. Rejected because it
   erases the distinct Planner rail and Tasks library hierarchy.
4. Mirror each route's stable structural regions with quiet semantic skeleton
   blocks, and omit only a zero total on past desktop days. Chosen because it
   preserves information hierarchy without adding controls, focus stops, or
   another shared primitive.

### Recommended integration and before/after steps

- Planner before: route activation -> generic equal cards -> loaded rail. After:
  route activation -> header, optional Braindump, planning strip/day rail
  placeholders -> the same regions receive content.
- Tasks before: route activation -> fixed light two-column list -> loaded
  three-surface desktop library. After: route activation -> semantic header,
  optional Braindump, local navigation, result header, and compact rows -> the
  same hierarchy receives content.
- Past-day scan before: every loaded header shows `0m`. After: a zero past total
  is absent; positive and unavailable past totals remain visible. Backlog,
  current-day, future-day, and every mobile total keep their existing behavior.

### State, responsive, accessibility, and data contract

| Dimension            | Contract                                                                                                                                                                                                               |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop              | Preserve the 64 px authenticated header. Planner shows a 320 px Braindump surface plus flat 288–320 px planning columns. Tasks shows the optional 320 px Braindump beside its 240 px local navigation and result pane. |
| Mobile/touch         | Keep one flat destination below the header, a compact contextual strip or result header, and reserved bottom-navigation clearance. No inert placeholder becomes a touch target.                                        |
| Keyboard/focus       | Fallbacks expose no focusable controls and streaming content does not move focus. The existing route status label remains available to assistive technology.                                                           |
| Loading/error        | Skeletons use semantic `muted`, `background`, `border`, and app-canvas tokens. Error boundaries remain unchanged. Unavailable Planner totals still render `—`.                                                         |
| Empty/read-only      | Empty loaded destinations and entitlement behavior are unchanged. Past-day suppression depends only on a loaded zero total, never on write access.                                                                     |
| Reduced motion       | Every pulse uses the existing `motion-reduce:animate-none` treatment. No new transition is introduced.                                                                                                                 |
| Rollback/destructive | Presentation-only and directly revertible; no task, account, billing, schema, ownership, or destructive behavior changes.                                                                                              |
| Browser/MCP          | Browser presentation only. Application capabilities, MCP schemas, task ownership, and server authority are unchanged.                                                                                                  |

### Verification plan

- Render both route fallbacks directly and assert semantic app canvas use,
  responsive structural regions, compact task rows, route status text, and the
  absence of fixed Stone backgrounds.
- Cover `DayColumn` with loaded current/future zero, past zero, past positive,
  and unavailable totals in component tests and Storybook.
- At 375, 768, 1280, and 1440 px, inspect the streamed Planner and Tasks
  transition in light and dark appearance, including reduced motion and no
  horizontal overflow.
- Re-run focused Planner past-day and instant Planner-to-Tasks browser tests,
  then the formatting, architecture, MCP, lint, typecheck, app unit, Storybook,
  and app build gates.

## Verification evidence

- The shared catalog, both Next.js applications, both Next ESLint integrations,
  and the lockfile resolve to Next.js 16.3.0.
- Both applications build with Cache Components and Partial Prefetching enabled.
  Authenticated request data remains behind focused Suspense boundaries; no
  owner-scoped task or entitlement response gained a global cache.
- Next.js development diagnostics and `@next/playwright`'s `instant()` helper
  pass for Planner -> Tasks at 375 px and 1280 px and for website home -> Compare
  at 1280 px. The compact website test is intentionally not applicable because
  that primary navigation is desktop-only.
- The complete production Playwright matrix passes with 278 tests and 466
  intentional project or form-factor skips. This covers navigation order and
  focus, browser history, offline restore and cache privacy, read-only behavior,
  accessibility, visual baselines, public comparisons, and preference
  persistence under retained route Activity.
- Ten concurrent production runs pass for the preference-reload and delayed
  save-after-navigation paths. Focus targets, radio groups, and server preference
  synchronization are scoped so hidden retained routes cannot affect the active
  route.
- `pnpm check`, `pnpm db:check`, and `pnpm build` pass, including formatting,
  lint, typecheck, 515 app unit tests, architecture, MCP parity, plugin checks,
  migration safety, both Next.js builds, and Storybook build.
