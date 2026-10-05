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

## Follow-up: settled interactions and full-CI isolation

The renewed full run uses alternate loopback ports. Its comparison canonical
URL assertion still defaults to port 3001 while the production build correctly
uses the selected web port. The root runner must pass that same web origin as
the metadata expectation, overriding a stale inherited expectation just as it
already overrides build origins. Keep the exact canonical-link assertion;
cover both child processes in the runner receipt and verify all four comparison
reference profiles on alternate ports. This changes test setup only, with no
product journey, schema or capability change.

Reviewed 2026-10-05. The completed local matrix and a focused reproduction
expose additional fixture boundaries. A temporary browser probe waited for
Select popup transitions and then scanned the unchanged product: the website
theme picker and mobile WebKit timezone picker both passed the full WCAG axe
scan. The original assertions scanned during entrance or exit opacity
transitions. Wait for those bounded popup transitions before accessibility
analysis, including removal of the starting-style marker and computed opacity
of 1 before awaiting active animations. Repeated website scans exposed the
window before an entrance transition starts; waiting only for the currently
active animation list missed that window. Retain scans of both opened website controls so closed-menu
success cannot hide an open-menu regression. No axe rule or contrast threshold
is removed.

WebKit does not accept Playwright's Chromium clipboard permissions. Keep the
complete task-detail workflow on both engines; grant/read the native clipboard
only in Chromium, where the existing dedicated clipboard matrix verifies exact
export content. Both engines retain Copy activation and its success feedback.

The optional Full CI workflow previously overrode the one-worker contract with
two workers and development Strict Mode. Run the same root production-build
runner used locally with one worker and fresh matching loopback origins. This
matches the documented test isolation; the ordinary smoke lane remains
separate. Do not treat retries or focused reruns as a passing full matrix.

These are extensions of the accepted theme, Profile, checklist, keyboard, and
continuous-rail journeys cited above and in
[theme preferences](theme-preferences-ux.md) and
[keyboard accessibility](planner-keyboard-accessibility-ux.md). They introduce
no production step, control, capability, token, or shared component. Preserve
keyboard/pointer movement, focus, rollback and rail anchoring assertions while
waiting for observed interaction state rather than elapsed time.

The dense pointer performance fixture must keep its target inside the visible
rail, away from horizontal auto-pan. Collapse the ordinary Braindump rail
before measuring the 120-task day and aim at the adjacent day centre. The
observed active target is its accepted terminal insertion gap, not the enclosing
day. Assert that exact gap's drop-target marker and retain the 1,000 ms Long
Tasks threshold. Pointer auto-pan
remains covered separately. Checklist pointer movement waits for its observed
dragging marker, measures the current target after activation and waits for the
existing destination announcement before dropping. Reveal the child card before
addressing each unset desktop property, rather than relying on an ancestor's
hover or the prior popup's pointer position. Confirm label selection before
closing that editor. The checklist focus assertion
now exercises keyboard expansion/collapse explicitly; Safari pointer activation
does not promise native button focus. Keyboard geometry and recycled-rail fixes
are production changes with their separate
[UX brief](planner-keyboard-accessibility-ux.md#2026-10-05-keyboard-drag-geometry-follow-up).

The dense Calendar link/z-order fixture must also fix its browser clock at
09:00 on its planned day. A late-night run placed the first automatic task at
22:55 and left the second task past midnight without a resize control; that is
valid product placement, not a missing control. Keep the 44 px link targets,
exact pointer hit testing and task-control overlap checks under the intended
morning fixture.

A later WebKit checklist trace identified a product defect rather than another
fixture race: sibling unset controls collapse when focus and the pointer enter
a portalled property editor, moving its anchor during Save. The shared card
repair and before/after Storybook regression are specified in
[compact task controls](compact-task-card-controls-ux.md#2026-10-05-property-popup-anchor-stability).
Keep the existing duration Save and resulting child/inspector value assertions.
The full Storybook run also exposed an immediate visibility assertion while
the existing Task progress popup was entering. Reuse the story's established
bounded `waitFor` for that reopened popup, keeping its visibility and focus
assertions intact.

## Follow-up: settled navigation fixtures

Reviewed 2026-10-05 against production-build traces. The renewed matrix reveals
three fixture boundaries in already accepted journeys. The Tasks-to-Planner
Braindump test enters the real current Monday and opens the existing weekly
review modal, hiding the header it measures; mark the current server UTC week reviewed
for that one fixture. Dedicated review coverage still
exercises the modal. Quick Add closes and returns focus on the next frame;
wait for removal and the existing New task focus before pressing Q again.

The keyboard Backlog move publishes status before its existing focus restoration
finishes. Scrolling the destination during that restoration is undone by focus
return to Today's Plan button. Wait for the observed focus return, align
Return to Today, then use the ordinary next-week control and retain exact Backlog expansion, task and duration
assertions.

These changes add no product step, component, visual token, data capability or
permission. They revalidate the existing navigation, keyboard and weekly-review
patterns above. Run each affected browser profile with retries disabled,
repeated desktop references, then the complete release matrix. The separate
List and offline-notification traces show a shared deferred-dismissal race;
retain those existing journey assertions while repairing the shared primitive.
Initial WebKit page-load failures with empty request traces remain a separate
runner concern until reproduced independently; do not weaken product assertions
or silently accept those failures.
