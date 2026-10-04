# MCP release browser regression follow-up

Reviewed 2026-10-05 for #34/#43. This follow-up changes test infrastructure and
fixtures; the production journeys, controls, capabilities, and visual system
remain as accepted on `main`.

## Evidence and decision

The complete eight-project browser run reaches cases outside ordinary CI smoke.
Its stale fixtures include the following independently traced problems:

- The root `test:e2e` command did not build products even though the contributor
  guide promises a fresh production build. Runtime loopback URLs could differ
  from compiled public URLs; Calendar privacy links then pointed at the public
  fallback. A root runner now builds with the same loopback origins used by
  Playwright, selects mock adapters, serializes workers, and excludes the Vercel
  Preview migration path. Development-server mode retains its separate path.
- List ordering submitted two captures without observing completion, then
  assumed an insertion order. Mock task-library captures share an organization
  sort key, so their UUID tie-breaker can produce either visible order. Wait
  for each captured task and empty composer, then move the first visible card
  down and assert the exact swap. Canonical browser/MCP capture-order acceptance
  remains separately covered by the database suite added in PR #637.
- Cached route panels can retain more than one Tasks shell. Alpha persistence
  should inspect the visible ready shell, not require uniqueness among hidden
  cached panels. This retains the
  [accepted navigation journey](instant-navigation-ux.md).
- The four Planner reference images were last updated on August 16. They
  predate accepted compact metadata/actions, the current mobile planning strip,
  and quiet sync/navigation controls. Revalidate against
  [compact task controls](compact-task-card-controls-ux.md),
  [Planner polish](planner-task-library-polish-ux.md), and
  [quiet sync](instant-task-settings-and-quiet-sync-ux.md).
  Fix the browser clock at noon for the time-adaptive identity, then refresh
  only those four images. Other visual references stay unchanged. No product
  markup, token, font, radius, icon, or interaction changes are part of this
  reference refresh.

The least disruptive option is to repair the tests around existing journeys.
Reverting accepted product behavior to stale assertions, loosening screenshot
thresholds, removing cases, or changing shared defaults would obscure the
regression gate and was rejected.

## Journey and verification

Standard flow step delta is zero. Existing responsive, keyboard/touch, focus,
loading, empty, error, disabled/read-only, rollback, destructive, and reduced
motion behavior is unaffected; its current coverage remains required. No new
shared UI export or Storybook story is introduced.

Verify root runner build/URL consistency, mock adapters, migration-path
exclusion, invalid-port rejection, and build failure propagation with isolated
child-process fixtures. Run the corrected List, alpha persistence, Calendar
privacy-link cases, and all five visual surfaces on mobile/desktop Chromium and
WebKit without retries or snapshot updates. Inspect the refreshed images at
375 and 1280 px. Run root quality gates, required CI, and the full browser matrix
separately. These focused checks do not turn an incomplete or failing full
matrix into release approval, and they do not replace fresh host OAuth evidence.
