# MCP release browser regression follow-up

## Follow-up: Linux task-details and action recovery

Reviewed 2026-10-08 after [Full CI run 37694473137](https://github.com/uredan-app/uredan/actions/runs/37694473137)
on #651's head `d6930ff3be4e433121fce96f5cec1ded9b0c8884` completed with 526
passed, two failed, two flaky and 1,230 intentional profile/input skips in
38.8 minutes. Browser installation completed in 79 seconds. The earlier
date-picker, pointer-insertion, scheduled-pointer and streamed-theme repairs
passed; this complete run remains a failed release receipt.

Both Linux task-details attempts are byte-identical (SHA-256
`6b4fbd8cc8562e75edc535d88a5d1cb1d8cb77b01db5c524a489209d03936504`). The stored
August 16 reference predates the current Assignment section and accepted
assistant-copy action in [task handoff research](task-integration-work-sessions-ux.md)
and [task details](task-details-and-braindump-ux.md). A fresh macOS capture shows
the same controls and layout (SHA-256
`8cf3bc88432708367853ca248df4dec3855e2e18a3f13811bfba477a5b72002e`). At the
installed comparator's unchanged 0.3 threshold, Linux differs from the old
reference by 3,435 pixels and macOS by 869. Linux versus the current macOS
capture differs by 3,099 pixels, above the unchanged 1% budget of 3,045;
inspection of that diff places the remaining differences around glyphs.
Refresh the stale Chromium 375 px macOS task-details reference and add one
explicit Linux reference for the same frame, following the existing Planner
platform reference pattern. Keep all other references and thresholds.

The label-lifecycle timeout occurs when archive/filter notifications cover the
mobile Restore button. Preserve archive Undo and active-filter assertions;
use the existing notification close controls in Archived items before Restore.
Dismiss archive Undo first, then any remaining unavailable-filter notification,
and require both to leave the DOM. Route/Undo changes can remove or replace a
warning while a pointer action awaits stability. Retry Close only while the
notice remains and also accept its own completed dismissal. Initial cleanup
attempts incorrectly required the transient warning to remain and were
discarded. A later repeat exposed two matching live warning instances; close
one at a time and still require every matching notice to leave the DOM. This
fixture cleanup does not claim to repair duplicate notification publication.
Keep actual pointer Restore and the empty-archive result.

The filtered keyboard trace accepts a late Monday announcement as completion
of its first arrow, then sends another arrow as Tuesday arrives. Await observed
pickup and stable source geometry, send one right arrow, and await the exact
Tuesday destination before dropping. Keep the persisted task and success
announcement assertions.

The checkout focus trace exposes a production boundary: the existing one-frame
focus callback can run while its pending button remains disabled. Extract the
shared Settings/Planner helper, retry only while that connected control remains
disabled, and bound the work to sixty frames. A regression fails with the former
helper (one failed, four passed) and all five tests pass with the repair; removal,
enabled controls and permanently disabled controls are covered. The existing
[action feedback journey](action-notifications-ux.md) retains its notification,
pending state and original focus destination. Hold the checkout response until
the pending button is observed before testing its failure/focus recovery.
This adds no user step, control, permission or application capability.

With diagnostic screenshot attachment removed, all four macOS visual reference
cases pass. The label lifecycle passes each mobile/desktop Chromium/WebKit
reference. The final label cleanup passes twenty Chromium repetitions; keyboard
placement and delayed checkout recovery each pass ten Chromium repetitions.
All repetitions use zero retries. Root `pnpm check`, five focus unit tests and
fresh product builds pass. These focused receipts remain separate from the
next complete Linux matrix and fresh external-host acceptance.

The subsequent [Linux diagnostic run](https://github.com/uredan-app/uredan/actions/runs/37701931090)
passes the affected interactions and current app visual frames in three
repetitions, but all three Chromium 375 px website frames fail at 4,709 pixels.
Inspection exposes a cropped final wordmark glyph. Both product layouts import
Fontsource's variable Figtree face, registered as `Figtree Variable`; the brand
token requests only `Figtree` and therefore renders a system fallback. An
isolated Chromium font readback confirms the macOS fallback is `.SF NS`; selecting
the bundled family instead renders Figtree Semibold. The browser brand token's
TypeScript, CSS and JSON forms now put `Figtree Variable` first, consistent with
the existing interface font stack and [brand typography](../design/brand-guidelines.md#typography).
Logo geometry, font size, weight and tracking stay unchanged. Static editable
masters retain their installed-desktop Figtree family.

A new browser regression fails against the former token and checks each website
wordmark's loaded primary family and complete bounds inside its SVG viewport.
It passes on mobile/desktop Chromium and WebKit after the repair. The Lockup
Storybook story checks the same font and geometry contract; all 519 Storybook
interaction/accessibility checks pass. All four macOS visual cases pass, and
their website references are refreshed to the inspected corrected wordmark.
Temporary capture instrumentation is removed. Linux font measurement and the
next complete matrix remain separate validation receipts; no clipped logo is
accepted as a platform reference.

The [corrected-font Linux diagnostic](https://github.com/uredan-app/uredan/actions/runs/37703941643)
records 39 passed, three failed and 18 intentional input/profile skips, with
zero retries. All twelve font/geometry repetitions pass, as do the affected
interaction cases and app visual frames. Independent font measurement identifies
the former Linux fallback as DejaVu Sans: its wordmark reaches x=243.40625 beyond
the unchanged x=226 viewport edge. The bundled variable face reaches x=209;
its corrected macOS counterpart reaches x=208.640625. The actual website now
shows the complete wordmark. All three remaining Chromium 375 px website actuals
are byte-identical (SHA-256
`d3bfa06ef2c165bc5b947d56d8b480d0761fe63c1ffc55a90b6b9608e3c1566c`).
The installed comparator reports 4,477 pixels against the corrected macOS frame,
above the unchanged 1.2% budget of 3,654. Inspection shows matching page content
and component placement; differences are around glyphs and the text-driven
width of the header action. Preserve the corrected macOS frame and add one
explicit Linux website reference for this same Chromium viewport, following
the existing platform reference pattern. The cropped former logo is excluded.

The first required CI attempt on the corrected-font source records 518 passing
Storybook cases and one failed pre-existing Markdown editor Link Control case;
the new Lockup check passes. Its final saved-Markdown assertion receives plain
text rather than the submitted link. The unchanged story passes five isolated
macOS runs; that does not establish the Linux failure's cause. Preserve this
failed receipt and repeat the original Linux story before deciding whether
additional fixture synchronization is needed. The editor's initial write
suppression and the formatting story's existing frame synchronization are
diagnostic leads, not a confirmed cause.

The [next Linux diagnostic](https://github.com/uredan-app/uredan/actions/runs/37705008986)
passes every font and visual frame, including the corrected website reference,
and records 41 passed, one failed and 18 intentional skips with zero retries.
The new mobile label failure precedes Restore: its second archive action is
followed immediately by opening the view picker, and the final snapshot remains
on All tasks after clicking Archived items. The first archive already waits
for its observed All tasks heading and archive Undo description. Apply that
same confirmation to the second archive and also observe the mobile picker’s
All value before selecting Archived items. Preserve first-archive Undo,
unbroadened-filter evidence and the actual pointer Restore. This orders the
fixture's actions; it does not claim to repair concurrent product navigation.
The stronger confirmation exposes a closing first-archive notice alongside
the second archive's live notice in Chromium desktop repeats. Observe removal
of the completed Undo notice before publishing the second archive; keep a
strict, unique confirmation rather than accepting the stale closing element.
With completed Undo removal and second-archive confirmation observed, all
twenty original label-lifecycle repetitions pass across mobile/desktop Chromium
and WebKit on macOS, with zero retries and fresh product builds. The additional
Linux repetitions and fresh required CI were the next validation gate.

All five unchanged Linux Link Control story runs pass. Fresh required CI run
[37705011895](https://github.com/uredan-app/uredan/actions/runs/37705011895) on
`980297d75ff4b6a07bbdcbf658b708c25f547b6e` passes all 519 Storybook cases,
eight browser smoke cases, quality/unit and PostgreSQL/migration lanes. Its
recorded base `dbe60b5dfa73a851e228e9d1a8cf3ded56939413` and tree
`c9769ad45256bea1513e1cba6b1c792220147f9e` match the fetched PR merge.
The prior Markdown failure remains recorded; no editor code or saved-link
assertion was changed.

The final archive fixture at `333b2d55b50ab44aa19f633886c28d3703514813`
passes [required CI 37706749343](https://github.com/uredan-app/uredan/actions/runs/37706749343):
quality/unit, PostgreSQL/migrations, all 519 Storybook cases and eight browser
smoke cases. Its recorded base `dbe60b5dfa73a851e228e9d1a8cf3ded56939413`
and tree `47ae227900c5d0503789dbda93b308c7afd71be1` match the fetched
synthetic merge and the actual [PR #652 merge](https://github.com/uredan-app/uredan/pull/652),
`ee183957677fb015ea99f171fd9bf4e29ff4d970`. The
[final Linux diagnostic](https://github.com/uredan-app/uredan/actions/runs/37706744040)
passes 42 original regression/visual cases with 18 intentional skips, then twenty
additional mobile/desktop Chromium label-lifecycle repetitions. All use zero
retries. These focused receipts do not replace the unchanged complete
eight-profile matrix or fresh OAuth/native-host acceptance.

The subsequent [protected release](https://github.com/uredan-app/uredan/actions/runs/37708137855)
passes provenance, hosted contracts, migration, verification and promotion.
Actual app and website Production aliases are READY at the verified merge.
Public `uredan.com` browser inspection reports all six glyphs of both wordmarks
using the custom `Figtree-SemiBold` face; their rendered text bounds fit inside
the corresponding SVG bounds. The complete browser matrix and fresh host
authorization remain separate gates.

[Full CI run 37707993819](https://github.com/uredan-app/uredan/actions/runs/37707993819)
was cancelled at the unchanged 45-minute job limit on
`ee183957677fb015ea99f171fd9bf4e29ff4d970`. Browser installation took 64 seconds
and matching product builds took 2 minutes 13 seconds. The browser matrix began
at 00:33:01 UTC and was interrupted at 01:14:21 UTC. The partial log reports two
Chromium desktop Timeline pointer failures followed by passing retries; the
pinned reporter's `×` and `±` markers mean retry pending and flaky, respectively.
There is no final matrix summary and timeout skipped artifact upload. The
complete browser gate remains open.

## Follow-up: complete matrix isolation and Timeline diagnostics

Reviewed 2026-10-08 against the cancelled run above. The two failed assertions
require the exact 11:30 and 13:00 Timeline drop slots to become active before
release. Both original cases pass ten repetitions each on local Chromium with
zero retries; this does not reproduce the Linux failure. An isolated Linux
[diagnostic 37712585908](https://github.com/uredan-app/uredan/actions/runs/37712585908)
retains both original fixtures, zero retries and traces. It records 22 passed
and 18 failed attempts: ten failures in the reordered 11:30 placement and eight
in the 13:00 chronological-order setup.

The complete manual workflow assigns Chromium and WebKit to two isolated
runners, each retaining all four viewport profiles and one worker. The existing
single-retry policy, assertions, screenshots, 45-minute per-job budget and
intentional profile skips stay unchanged. This preserves the complete test
collection while allowing each engine to finish inside its own budget. The
Playwright list comparison confirms 1,768 collected cases: 884 per engine, with
no overlap or omissions across all eight profiles. It adds
one dependency setup and matching product build rather than raising the timeout
or weakening coverage; no spending reduction is claimed. `fail-fast: false`
preserves both engine results, and unique report artifacts upload after either
success or failure. A full receipt requires both engine jobs to finish.

This is test and workflow work with no product behavior, capability, design,
permission or journey change. The accepted Timeline and pointer journeys remain
the regression authority. Verify that the two engine collections form a
disjoint, exact union of the complete collection, then run required root gates,
focused pointer diagnostics and a fresh complete Linux matrix on the merged
candidate.

## Follow-up: observed exact Timeline drop target

The Linux traces above show the reordered fixture repeatedly sending the same
`(1000, 442)` pointer coordinates for the 11:30 slot while 10:15 remains active.
The chronological-order fixture sends one final `(1000, 586)` move for 13:00
while 12:45 remains active. Both retain a real dragging source. The installed
`@dnd-kit/dom` 0.5.0 pointer sensor schedules movement; the collision observer in
`@dnd-kit/abstract` 0.5.0 suppresses publication when the current coordinates
match its previous coordinates. A destination can therefore retain an earlier
highlight after a scripted movement burst stops. The local passing repeats do
not reproduce this timing.

Reuse one fixture helper: observe drag activation, await the destination's
stable geometry, and alternate one pixel left/right of its current center while
awaiting the exact slot's `data-drop-target=true`. Both points remain inside the
same slot; only native pointer input changes. Keep the existing assertion
budget and every exact time, announcement, chronological order, saved property,
keyboard, accessibility and final-placement assertion. No SDK state, DOM marker,
product code or screenshot threshold is changed.

This is a fixture synchronization change with zero product-flow step delta.
It revalidates the accepted [Timeline journey](day-timeline-ux.md), including
explicit scheduling, flexible task placement and chronological list order.
Repeat both original Chromium desktop cases on Linux and macOS with zero
retries, run root checks, and retain the complete matrix as a separate gate.

The [after-fix Linux diagnostic](https://github.com/uredan-app/uredan/actions/runs/37713933893)
records forty passed attempts with zero retries. The same helper shipped in
[PR #655](https://github.com/uredan-app/uredan/pull/655), whose required CI and
actual merge tree were verified separately. The preceding
[complete split matrix](https://github.com/uredan-app/uredan/actions/runs/37712906522)
finishes with 531 passed, one failed, two flaky and 1,234 intentional skips;
both engine reports are retained. This is a failed complete receipt.

One Chromium retry concerns a third original fixture: dropping the Braindump
thought at 12:30. Its saved trace and status retain 12:20 after the final
scripted move to the intended 12:30 slot. It measures the target before pickup
and sends one movement burst. Reuse the same observed-activation/current-geometry helper for that
fixture, preserving its exact 12:30 announcement, saved start, scheduled block,
and removal from Braindump. This adds no product change or retry allowance.
The repeated mobile WebKit initial-focus failure is a separate product repair
with its [task-details UX brief](task-details-and-braindump-ux.md#2026-10-08-task-details-opening-focus-follow-up).

## Follow-up: mobile Views entrance

The [complete #655 matrix](https://github.com/uredan-app/uredan/actions/runs/37714980579)
records 532 passed, one failed, one flaky and 1,234 intentional skips. Its
remaining failure is the Braindump drop repaired in #656. The Chromium mobile
retry is the existing one-day navigation journey: after selecting Tuesday,
reopening Views and clicking Today leaves Tuesday visible and Important active.
The original case passes twenty local Chromium/WebKit mobile repetitions with
zero retries; these local passes do not reproduce the Linux timing.

The saved Linux trace clicks Today at `(275.25, 752.17)` shortly after reopening
Views, while the settled screenshot places that control near the top of the
drawer. Playwright reports the element stable before the entrance transition
has finished. The popup's starting-style marker is already absent at input;
that marker alone does not establish settled geometry. This supports an
entrance-timing fixture diagnosis, rather than a claim that the Today filter's
application logic is defective.

For this original fixture, observe the opening drawer, wait for its
starting-style marker to clear, then await its active native animations before
clicking a view. Keep native pointer activation, the complete axe scan, exact
selected-day visibility, applied filters, contextual capture, focus return,
drawer management, and mobile navigation assertions. Observe Today dismissal
and trigger focus before continuing. This changes test ordering only: no
product behavior, standard-flow step, capability, shared primitive, token,
permission, or assertion budget changes. The accepted mobile quick-links and
one-day navigation journeys remain the regression authority.

The [original Linux repetition](https://github.com/uredan-app/uredan/actions/runs/37717897525)
passes all twenty attempts with zero retries; it does not reproduce the earlier
full-run timing. The synchronized case also passes twenty local mobile
Chromium/WebKit attempts with zero retries. The
[after-change Linux run](https://github.com/uredan-app/uredan/actions/runs/37727327131)
also passes all twenty attempts with zero failures and zero retries. The combined
root and migration checks pass. Preserve these distinct receipts and the original
failed trace. The [complete eight-profile matrix](https://github.com/uredan-app/uredan/actions/runs/37728058474)
then passes 534 cases with 1,234 intentional skips and zero failures or retries
on the matching merged source tree. External OAuth/host acceptance remains a
separate gate.

## Follow-up: macOS browser process failures

Reviewed 2026-10-08 on committed source head
`d6930ff3be4e433121fce96f5cec1ded9b0c8884`, whose tree matches merged #651.
The first complete repeat recorded 519 passed, 11 failed and 1,230 intentional
profile/input skips with zero retries in 22.1 minutes. Every failed trace has
zero network events: the cases failed during browser context creation or the
first page load before application assertions. WebKit's logs report an internal
preconnect failure; matching macOS crash reports record a WebKitNetworking
`EXC_GUARD` in `NetworkConnectionToWebProcess::didReceiveInvalidMessage`.
These observations identify browser process failures, not an application
assertion regression or a proven underlying engine defect.

The failed matrix was preserved and the same pinned browser builds reinstalled
into a task-owned cache: Chromium revision 1234 and WebKit revision 2336. The original
and fresh executable checksums match. All eleven original failed cases pass in
a cold-cache rerun with zero retries in 29.7 seconds. This does not satisfy the
complete matrix. The fresh-cache whole-root repeat records 520 passed, ten
failed and 1,230 intentional skips, with zero retries in 22.3 minutes. All ten
failed traces again have zero network events. Reinstallation did not resolve
the host startup failures; preserve both complete failed receipts without
changing browser versions, launch arguments, assertions or retry policy.
The earlier complete 530-pass macOS receipt on #648 remains separate historical
evidence. A source diff from that tested head to merged #651 confirms unchanged
application/package source; subsequent changes affect release infrastructure,
browser fixtures, one visual reference and these evidence documents.

## Follow-up: completed Linux matrix diagnostics

Reviewed 2026-10-07 after [Full CI run 37686605134](https://github.com/uredan-app/uredan/actions/runs/37686605134)
recorded 526 passed, one failed, three flaky and 1,230 intentional profile/input
skips. Browser installation completed in 89 seconds; the tests completed in
39.3 minutes. The Linux release gate remains open.

The Chromium 375 px date-picker actual images from both attempts are identical
(SHA-256 `d314c50189265664953d0081d944d82286ff44b10f8297ad4243c67f73e7b401`).
The stored reference predates accepted Planner header, date-label, calendar-error
and compact task-control changes. A fresh macOS render shows the same current
layout as Linux. Using the installed Playwright comparator and the existing
overlay threshold of 0.3, Linux differs from the old reference at 4,942 pixels,
macOS at 2,028 pixels, and Linux differs from the current macOS render at 2,974
pixels, below the unchanged 1% budget of 3,045 pixels. Refresh only the stale
Chromium 375 px date-picker reference to the inspected current macOS render
(SHA-256 `0173df54ef295fdb87b4fc43de6ec65f3ed0456f6a1b59741a261c948d780e8c`).
Retain every other reference and all thresholds. This comparison is diagnostic
evidence; a fresh Linux run must still verify the complete gate.

The upper-card pointer fixture measured its destination before pickup. Its
failed trace places the pointer at y=250 while the settled card begins below
the calendar notice. Await the fixture's calendar outcome, observed drag
activation and stable geometry, then measure its upper-quarter point once and
hold that point as the gap opens. A temporary collision probe showed that
remeasuring during expansion moved the pointer into the frozen card's lower
half and changed the insertion index; that fixture approach was discarded.
Keep the dragged-height and final-order assertions. The scheduled-pointer trace
requested 11:30 but activated the 11:20 slot after the layout shifted. Await
stable target geometry and use its current center before requiring 11:30's
target, announcement and persisted task start.

The sign-in theme fixture sees streamed content before React removes its hidden
staging tree; its CSS locator temporarily resolves two canvases. Await one
canvas after the visible heading, then retain every color, elevation, metadata,
overflow and accessibility assertion. No product behavior changes in this slice.

With the temporary instrumentation removed, fresh product builds and root
`pnpm check` pass. The original pointer/theme cases pass ten repetitions on each
applicable desktop engine: 60 passed, 20 intentional profile skips, zero retries.
All four macOS visual reference cases pass, including the refreshed date-picker
image. Both complete matrices remain separate verification gates.

## Follow-up: notification subscription and shortcut focus

Reviewed 2026-10-07 after the complete macOS matrix recorded 528 passed, two
failed and 1,230 intentional profile/input skips without retries. All fixtures
from PR #647 passed. A focused shortcut sequence must await the move's observed
source-day Plan-button focus restoration before focusing another task and
sending Duplicate. Keep clipboard, completion, destination, duplication and
read-only assertions.

The WebKit offline trace is a publication failure: `navigator.onLine` is false,
the offline event fires, Planner publishes the exact notice and Sonner retains
it, but the mounted toaster sometimes never renders it. Eight instrumented
repetitions produced four failures. Sonner 2.0.7 broadcasts dismissal of unknown
IDs and recreates even an empty toast array; its subscription depends on that
array. Planner's idle-state dismissal can therefore reopen the subscription
while a sibling publishes the offline state. Skip a dismissal when the logical
ID has no active presentation and the raw ID is absent from Sonner's active
store. Keep dismissal for active logical IDs and native unkeyed IDs, caller
feedback, explicit durations and cold-start replay. This changes no journey
step or message. Remove diagnostic instrumentation before verification, then
run notification coverage, Storybook, repeated original browser cases and the
complete browser gate.

The unknown-ID regression fails with the previous adapter (one failed, seven
passed). With the guard and instrumentation removed, the original offline and
reconnect case passed ten repetitions on each desktop engine, and the focused
shortcut case passed ten Chromium repetitions. WebKit's inapplicable focused
shortcut profile remains explicitly skipped. These 30 passes used no retries;
they are separate from the next full-matrix receipt.

The complete Storybook run passed all fourteen notification stories but exposed
an exit-state `aria-hidden-focus` failure in the existing Drawer story. Its play
function ends when focus returns, before requiring the closing popup and focus
guards to leave the DOM. Keep that focus assertion and await popup removal
before the automatic scan. Add a separate settled-open Drawer story so the
accessibility gate covers both open and closed states. No accessibility rule,
Drawer behavior or animation is changed. A fresh pre-guard Storybook baseline
passed; this is not a claimed baseline reproduction of the intermittent failure.

With both Drawer states covered, all 519 Storybook interaction/accessibility tests
passed. Root `pnpm check`, the updated Storybook build and all package builds
passed on Node 22. The subsequent complete macOS run on committed head
`eb5056033c09800db3051842ccdfcf9104c89130` passed 530 tests with 1,230
intentional skips and zero retries in 13.7 minutes. The Linux matrix and fresh
external-host acceptance remain separate gates.

## Follow-up: Ubuntu browser dependency installation

Full CI run 37680352018 never began tests: APT retried the Azure Ubuntu mirror,
used the runner's HTTPS fallback for release indexes, then stalled again on the
Azure package index until cancellation more than 35 minutes later. The runner's
[official mirror configuration](https://github.com/actions/runner-images/blob/main/images/ubuntu/scripts/build/configure-apt-sources.sh)
lists Ubuntu HTTPS fallbacks. Remove only the failing Azure entry from that
runner mirror list before browser installation. Bound HTTP/HTTPS connection and
data stalls to 30 seconds with three package-download retries, using the
[documented APT transport](https://manpages.ubuntu.com/manpages/noble/man1/apt-transport-http.1.html)
and [retry options](https://manpages.ubuntu.com/manpages/noble/man5/apt.conf.5.html).
Keep certificate/signature verification, browser engines, the complete matrix,
one worker, test retry policy and the 45-minute job budget unchanged. Verify the
next hosted installation and matrix; a shell syntax check alone is insufficient.

## Follow-up: pointer activation and rail alignment

Reviewed 2026-10-07 against Full CI run 37248137771 and the installed drag
adapter/navigation controller. Pointer fixtures must observe activation before
measuring timeline destinations, because dragging changes surrounding card
geometry. The lower-half insertion fixture remeasures the same card as its gap
opens, retaining the exact gap, dragged-card height and final order assertions.
Quick-link pointer sorting waits for the SDK's existing `aria-grabbed` state and
the exact destination announcement before release, then checks persisted order.

Rail alignment holds recycling through two or three animation frames after
layout/navigation. Observe committed layout and stable geometry across that
frame boundary before a fixture sets scrollLeft directly. Retain exact recycled
dates, leading-day keyboard focus, one-Back URL and 10–14 px inset assertions.
Missing geometry during a cached-route transition must retry the inset assertion.
Quick Add starts from its unique, ready, non-editable header trigger after the
property popup closes. Filtered keyboard movement waits for pickup before its
first arrow. Draft values and every target/order assertion remain required.

These fixture repairs reuse the accepted navigation, keyboard, pointer and
planning journeys below and introduce no product step, control, token,
permission or capability change. Repeat affected Chromium/WebKit desktop cases
without retries, then run root gates and both complete release matrices.

The insertion target's enabled marker is already present before pickup. Wait
for the source's `data-task-dragging=true` and stable destination geometry across
three animation frames before moving into the card. A temporary geometry probe
showed that the adapter can measure the collapsed layout after the scripted
pointer stops; its collision observer ignores updates at unchanged coordinates.
The settled probe passed ten WebKit repetitions. With instrumentation removed,
the real gap, height and final-order fixture passed ten repetitions on each
desktop engine without retries. Root `pnpm check` and matching product builds
also passed. The complete macOS/Linux matrices remain separate open gates.

The Linux Chromium 375 px Planner screenshot and its retry are byte-identical
(SHA-256 `2b18edb55ea035b094dbb0768575297512d41021b704287c25b4f1e7a1fb4e1f`).
Visual inspection of the actual image and pixel diff confirms matching layout,
cards, controls and content, with differences concentrated around glyphs.
[Playwright documents platform-specific rendering references](https://playwright.dev/docs/test-snapshots).
Keep one explicit Linux reference for that failing frame, taken unchanged from
run 37248137771. Keep the macOS reference, all other images, the 1% pixel budget
and 0.2 color threshold. Verify the new reference in the next complete Linux
run; importing the reviewed image alone is not a passing release gate.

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
