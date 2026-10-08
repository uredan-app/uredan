# MCP epic 34 implementation and release evidence

Reviewed: 2026-10-08. Tracks [epic #34](https://github.com/uredan-app/uredan/issues/34).

Latest application source: [PR #657](https://github.com/uredan-app/uredan/pull/657),
merge `f081c7fe51b9cae6ff5b69b94d934a957f34cb87`. Exact-base/tree required CI,
root gates, 48-migration checks and the protected production release pass.
Both canonical production aliases are READY at that merge. The complete
[browser matrix](https://github.com/uredan-app/uredan/actions/runs/37728058474)
passes all 534 active cases with 1,234 intentional profile/input skips and zero
failures or retries across all eight profiles. Fresh isolated OAuth,
Inspector/Codex/Claude/generic-host
smokes and protected-cohort acceptance remain open; WorkOS/Neon dashboard
access and the reviewed Staging access change require human action.

## Implemented contract

The source implementation covers the original epic across application, database,
MCP, OAuth, security, and Settings layers. The epic remains open for the external
release criteria recorded below. This review does not enable public MCP access.

Later accepted decisions supersede several original issue details:

- ADR 0012 and ADR 0006 use isolated PostgreSQL rate limits rather than Upstash,
  omit task IDs and content from audit records, and require a durable started
  event before application execution.
- ADR 0012's OAuth amendments advertise standard `openid` and `offline_access`
  scopes. Tool authority comes from signed, allowlisted Uredan permissions,
  active provider authorization, an owner-scoped local grant, and canonical
  entitlements. Standard OAuth scopes never confer mutation authority.
- ADR 0014 and the accepted task journeys provide ordinary Trash with Undo and
  separately confirmed permanent deletion. The original tools remain compatible.
- The accepted August 13 text-capacity brief in
  [task details research](research/task-details-and-braindump-ux.md#2026-08-13-task-text-capacity-and-details-header-follow-up)
  establishes 360-character titles and 4,000-character notes for browser and MCP.
- The accepted August 7 [capture-order brief](research/exclusive-braindump-placement-ux.md#narrow-follow-up-terminal-placement-and-capture-order)
  places new tasks first in their destination through browser and MCP. The
  original append wording predates that shared behavior.
- Later capabilities use the versioned manifest and TaskApplication facade;
  the original registry and use cases remain a frozen compatibility surface.
- Production remains limited to the protected owner cohort under ADR 0012.
  Calendar approval and successful tool reads do not satisfy the broader host,
  per-client consent, provider-policy, or public-release gates.

## Child issue evidence

| Issue | Implementation and evidence                                                                                                                                                                                                                     | Remaining acceptance                                                                                                                                       |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #35   | Accepted ADR 0012; typed registry and versioned manifest; generated registrations; PR template and repository guidance; `mcp-check` failure fixtures; both executable MCP checks pass.                                                          | None for the architecture slice.                                                                                                                           |
| #36   | Server-only application ports and public entrypoints; canonical schemas and errors; shared owner, timezone, rollover, entitlement, and ordering policy; browser/MCP PostgreSQL conformance.                                                     | None for the application slice under later accepted contracts.                                                                                             |
| #37   | Transactional owner locks, exact unions, revision/change records and tombstones; stale/foreign anchors and concurrency/rollback coverage; accessible Trash/Undo and permanent-delete confirmation; Storybook and browser regressions.           | None for the ordering/deletion slice under ADR 0014.                                                                                                       |
| #39   | Stable SDK 1.29.0 and mcp-handler 1.1.0; stateless JSON; generated schemas/annotations and validated structured outputs; eight-tool PostgreSQL lifecycle; generic SDK client; Inspector 2.9.0 loopback HTTP smoke.                              | Production host OAuth acceptance remains in #40/#43.                                                                                                       |
| #40   | Guarded Neon-to-WorkOS completion, standard-scope metadata, signed-permission checks, exact resource/issuer/client/owner binding, local/provider revocation, isolated configuration, failure-path tests.                                        | Fresh isolated nonproduction and protected-production OAuth flows, current signed permission readback, refresh/revocation/reconnect and environment proof. |
| #41   | Origin/size checks, pre-verification guard, persisted owner/client/category limits, canonical mutation limit, content-free audit and telemetry; token/provider/store failures; real PostgreSQL grant revocation and storage-outage conformance. | Provider release/readback remains in #40/#43.                                                                                                              |
| #42   | Endpoint-first Settings, copy feedback/fallback, client guidance, connection dates/permissions, independent revocation, read-only/unavailable/feature-off states; accepted responsive/accessibility research and tests.                         | Fresh working setup evidence for each documented host under the approved rollout policy.                                                                   |
| #43   | Shared protocol/database suites, public readiness audit, environment contracts, rollout/kill switch, operational alerts and rollout documentation.                                                                                              | Full external host matrix and explicit production release acceptance remain open.                                                                          |

## Changes delivered in this review

- [PR #633](https://github.com/uredan-app/uredan/pull/633) makes explicit GET,
  DELETE, and OPTIONS share POST's MCP availability gate. Disabled returns
  no-store 404; incomplete configuration returns no-store 503; enabled retains
  405 with `Allow: POST`. Merge: `5d87b1809910888b3a8b664b8062159d7de4f952`.
- [PR #635](https://github.com/uredan-app/uredan/pull/635) dispatches generated
  tool calls through the SDK's public request-handler API to the existing
  audited, rate-limited canonical callbacks. Invalid known-tool arguments now
  return bounded `INVALID_INPUT` instead of SDK validation text. Schemas,
  permissions, application contracts, and output validation remain unchanged.
  The required database CI lane includes the new production-adapter conformance.
  Merge: `ee69087cccf96cf0ff1355180096f55144e51401`.
- [PR #636](https://github.com/uredan-app/uredan/pull/636) records implementation,
  accepted amendments, and the remaining external acceptance gates.
  Merge: `172d5c0bdf7e4d8aaa0976b12d356465c6047660`.
- [PR #637](https://github.com/uredan-app/uredan/pull/637) aligns create-tool help
  with the accepted prepend behavior and verifies browser/MCP capture order.
  Merge: `013e2b570bebcb92f61b08a468d88fa59e6c4fa4`.
- [PR #638](https://github.com/uredan-app/uredan/pull/638) preserves mirrored
  appearance preferences in every offline-shell phase and repairs stale date
  popover and scheduled-card browser assertions. A stabilized offline fixture
  fails with the original component and passes with the fix.
  Merge: `5c15b72ac68271f1459517993c2b95f3dd00ffc1`.
- [PR #639](https://github.com/uredan-app/uredan/pull/639) repairs compact
  Braindump and date-move fixtures around the existing selected-day journey.
  Merge: `0e41785c164c179fbbd84f48820a825b520a3e78`.
- [PR #641](https://github.com/uredan-app/uredan/pull/641) makes the root browser
  command build with matching loopback URLs and mock adapters, serialize workers
  and avoid Preview migrations. It also repairs List/cached-shell assertions
  and revalidates the four stale Planner visual references.
  Merge: `203cb958aecb3c10435dd1a24688c5d0400af361`.
- [PR #642](https://github.com/uredan-app/uredan/pull/642) recovers retained empty
  legacy namespaces without quarantining valid current replica data. Failed
  cleanup and older cancellation markers are covered alongside genuine
  populated-source conflict rejection.
  Merge: `a534065d8050c9cd35f0f5d56ef461c4fc52be9e`.

- [PR #643](https://github.com/uredan-app/uredan/pull/643) preserves keyboard
  drag geometry, keyboard quick-link reachability, and property-popup anchors;
  focused fixtures retain the accepted pointer, accessibility and focus checks.
  Merge: `6e0478b9ba447e723ed161f950c7725ef0bf81c0`.
- [PR #644](https://github.com/uredan-app/uredan/pull/644) passes the selected
  loopback web origin to exact metadata assertions as well as product builds.
  Merge: `22841c3f50dcfd32b16bc27957c85ee92791eb29`.
- [PR #645](https://github.com/uredan-app/uredan/pull/645) waits for observed
  Planner navigation, Braindump visibility, weekly controls and keyboard focus
  before the existing assertions and actions.
  Merge: `c89a7c66884c5234586637521ec9d16d8b22fa2b`.
- [PR #646](https://github.com/uredan-app/uredan/pull/646) gives a repeated logical
  notification a fresh presentation ID after dismissal and silently replays
  active notifications created before Toaster mounts. Stale dismissal callbacks
  cannot remove the replacement; dismiss-all explicitly marks retained messages.
  Merge: `388f8c7006f82e3947c5feefb80573c105ff527d`.

- [PR #647](https://github.com/uredan-app/uredan/pull/647) observes pointer
  activation and settled card/rail geometry, awaits quick-link and Quick Add
  interaction state, and adds one reviewed Linux Planner rendering reference
  without changing image thresholds or behavioral assertions.
  Merge: `4e376df5b2407cb4dd8753e3682582b7e665762c`.

## Verification on October 7

The merged PRs above are ancestors of fetched `origin/main`.
[PR #646 required CI](https://github.com/uredan-app/uredan/actions/runs/37252394869)
and its [protected release](https://github.com/uredan-app/uredan/actions/runs/37252993647)
passed. Read-only Vercel deployment metadata reports Production READY for that
exact merge SHA. Merge, deployment and authenticated host acceptance are separate
receipts.

Fresh Node 22 root `pnpm check`, matching app/web production builds, and the
secret-free public MCP readiness audit passed. The earlier completed
[Full CI run](https://github.com/uredan-app/uredan/actions/runs/37248137771)
recorded 517 passed, nine failed, four flaky and 1,230 intentional profile/input
skips. It predates PRs #644–#646. The remaining fixture and platform-reference
follow-up is recorded in [browser regressions](research/mcp-release-regression-checks.md).
Focused repetitions do not satisfy the complete browser gate.

[PR #647 required CI](https://github.com/uredan-app/uredan/actions/runs/37680307913)
and its [protected release](https://github.com/uredan-app/uredan/actions/runs/37681303915)
passed; Vercel reports Production READY for merge SHA
`4e376df5b2407cb4dd8753e3682582b7e665762c`. The complete macOS matrix on its
source head recorded 528 passed, two failed and 1,230 intentional skips with
retries disabled. All fixtures changed by #647 passed. The two remaining cases
are focused-card shortcut sequencing and intermittent WebKit offline-notice
publication; their traced follow-up is in the regression review above.

The traced notification/interaction follow-up passes eight notification unit
tests, all 519 Storybook interaction/accessibility tests, root `pnpm check`,
Storybook and all package builds. The original failing browser workflows pass
30 repetitions without retries. These checks do not replace a complete matrix.
The renewed Linux [Full CI run](https://github.com/uredan-app/uredan/actions/runs/37680352018)
was cancelled after its browser dependency installation stalled on the runner's
Azure Ubuntu APT mirror for over 35 minutes. No browser tests began in that run.

Fresh loopback-only PostgreSQL conformance passed against an empty cluster:
all 48 migrations applied and reran idempotently, 30 application tests
(including 11 MCP cases), 183 database capability tests and 21 migration
integration tests passed. The test server was stopped afterward. No production
database or identity was copied.

Installed host preparation was read without invoking an agent: Codex CLI
0.160.1 exposes MCP OAuth login with automatic/CIMD/DCR registration; Claude Code
2.1.292 exposes native MCP login. These version/help checks do not prove a fresh
connection or the same tool smoke in those hosts. The acceptance Preview was
subsequently refreshed as recorded below; host validation remains pending.

WorkOS and Neon dashboard access currently await the business account's passkey.
The role and Staging configuration observations below are from October 4–5;
they have not been refreshed through that sign-in barrier. The reviewed Staging
permission/configuration change still awaits its separate security confirmation.
No production or preview OAuth configuration was changed in this follow-up.

## Completed validation follow-up on October 7

[PR #648](https://github.com/uredan-app/uredan/pull/648) merged as
`6355489eec41317eff049d1dd39326efd1653027` after
[required CI](https://github.com/uredan-app/uredan/actions/runs/37685556260) passed.
Its [protected release](https://github.com/uredan-app/uredan/actions/runs/37686967009)
passed, and read-only Vercel metadata confirms Production READY for that exact
merge SHA. Its missing-notification guard preserves active logical/native-ID
dismissal; the shortcut fixture awaits existing source-day focus restoration;
Drawer accessibility coverage now includes settled-open and fully closed states.

The complete macOS matrix on its committed source head
`eb5056033c09800db3051842ccdfcf9104c89130` passed **530 tests**, with **1,230
intentional profile/input skips**, **zero retries**, and a 13.7-minute duration.
The earlier 528-pass/two-failure run remains historical diagnostic evidence.
Root checks, all builds, 519 Storybook tests and the full disposable PostgreSQL
conformance described above also passed. These receipts do not prove OAuth or
native-host acceptance.

[PR #649](https://github.com/uredan-app/uredan/pull/649) merged as
`05edb73d2f23ab855647329eac6eaab1bf994564` after all
[required CI lanes](https://github.com/uredan-app/uredan/actions/runs/37686683587)
passed. It provides the narrow Ubuntu mirror follow-up. Its [new Linux full matrix](https://github.com/uredan-app/uredan/actions/runs/37686605134)
completed browser dependency installation in 89 seconds, then recorded **526
passed, one failed, three flaky and 1,230 intentional skips**. The failed case
is the Chromium 375 px date-picker visual reference; the first-attempt failures
are scheduled pointer placement, sign-in theme transition and upper-card pointer
insertion. Its traces remain diagnostic evidence; the Linux gate remains open.
A subsequent protected release
failed closed because #649's successful CI receipt records its former stacked
base rather than the eventual `main` merge base. The tested file trees match,
but the release contract requires both base and tree. A fresh CI-verified repair
PR adds CI on base-ref edits and preserves the release guard. Actual retargeting
also exposed a stale event merge SHA: CI now resolves the current PR merge ref,
checks its two parents against the requested head and current base, and pins that
commit across every validation lane and the provenance recorder. Metadata-only
edits use a separate concurrency group and skip validation. A new recorder
regression fails with the former event-SHA implementation and passes with the
explicit checked-out SHA; all 39 release safeguard tests pass.

[PR #650](https://github.com/uredan-app/uredan/pull/650) merged as
`44f50c82235cce81ee69272da490cded1aa88809` after its actual main-retarget
[CI run](https://github.com/uredan-app/uredan/actions/runs/37692536873) passed all
lanes. Its receipt records base `05edb73d2f23ab855647329eac6eaab1bf994564` and
tree `f8f6f348ef6f3c585652ee16f10062285b452d99`, matching the actual merge.
The subsequent [protected release](https://github.com/uredan-app/uredan/actions/runs/37693792601)
passed its provenance guard, migration, verification and promotion. Read-only
Vercel alias metadata confirms both app and website Production READY at that
exact merge. The redundant queued manual release was cancelled. This repairs
the #649 release gap without a provenance override or weaker guard.

[PR #651](https://github.com/uredan-app/uredan/pull/651) merged as
`dbe60b5dfa73a851e228e9d1a8cf3ded56939413` after
[required CI](https://github.com/uredan-app/uredan/actions/runs/37694464309) passed.
Its receipt records base `44f50c82235cce81ee69272da490cded1aa88809` and tree
`50fe88d36f759db2cefa3ab586fdfd054fc11cda`, matching the actual merge and the
committed source head used for the complete matrices. The change waits for
observed pointer/theme layout and refreshes only the inspected Chromium 375 px
date-picker reference. It passes root checks, all four macOS visual reference
cases and 60 focused original pointer/theme repetitions, with 20 intentional
input/profile skips and zero retries. The subsequent
[complete Linux matrix](https://github.com/uredan-app/uredan/actions/runs/37694473137)
records **526 passed, two failed, two flaky and 1,230 intentional skips** in
38.8 minutes. The earlier repairs pass; task-details reference and label-lifecycle
failures, plus filtered-keyboard and checkout-focus retries, are traced in the
[regression review](research/mcp-release-regression-checks.md#follow-up-linux-task-details-and-action-recovery).
The complete Linux gate remains open.

The subsequent [focused Linux diagnostic](https://github.com/uredan-app/uredan/actions/runs/37701931090)
passes the affected interactions and app visual frames, but exposes a clipped
website wordmark. The brand font token omitted the bundled `Figtree Variable`
family, selecting a system fallback. The follow-up aligns the browser font
stack while retaining master geometry and adds real font-loading/SVG-bounds
checks. The new regression fails before the repair, then passes all four macOS
mobile/desktop browser references; all 519 Storybook checks and the four visual
cases pass. Linux diagnostics and full-matrix verification remain open.

The [corrected-font Linux diagnostic](https://github.com/uredan-app/uredan/actions/runs/37703941643)
passes all repeated font-loading and SVG-bounds checks. It confirms the former
fallback reaches x=243.4 beyond the x=226 viewport; the bundled face reaches
x=209. Three identical corrected website frames exceed the existing macOS
pixel budget around typography. Add a reviewed Linux reference for that
Chromium 375 px frame while preserving the threshold and complete matrix.
The first required CI attempt also exposes one existing Markdown link story
failure among 519 cases. Its final saved-link assertion remains intact while
the original sequence is repeated; focused passes do not replace required CI.

The next focused Linux run passes all corrected visual/font cases and reveals
one archive/view-picker sequencing failure in the mobile label fixture.
Observe the second archive's completion before selecting Archived items;
retain Undo, active-filter and pointer Restore assertions. The unchanged
Markdown story passes five Linux repetitions and all 519 Storybook cases in
fresh required CI [37705011895](https://github.com/uredan-app/uredan/actions/runs/37705011895),
which also passes quality/unit, PostgreSQL/migrations and eight browser smoke
cases. The final archive fixture then passes
[required CI 37706749343](https://github.com/uredan-app/uredan/actions/runs/37706749343)
and [Linux diagnostics 37706744040](https://github.com/uredan-app/uredan/actions/runs/37706744040):
42 original regression/visual cases and twenty additional Chromium label-lifecycle
repetitions, with 18 intentional skips and zero retries.

[PR #652](https://github.com/uredan-app/uredan/pull/652) merged as
`ee183957677fb015ea99f171fd9bf4e29ff4d970`. Its successful CI receipt records
base `dbe60b5dfa73a851e228e9d1a8cf3ded56939413` and tree
`47ae227900c5d0503789dbda93b308c7afd71be1`, matching the actual merge and
committed source head. Settings and Planner now wait for the connected pending
action to become enabled before restoring focus, with bounded work and a
before/after unit regression. Brand tokens load the already bundled variable
Figtree family, preserving wordmark geometry. Existing interaction assertions
and reviewed platform references remain in the complete matrix.

The [protected #652 release](https://github.com/uredan-app/uredan/actions/runs/37708137855)
passes exact-merge provenance, hosted environment contracts, locked migrations,
verification and promotion. Read-only Vercel alias metadata reports app
`uredan-92uefiyrg-uredan.vercel.app` and website
`uredan-cscri30ay-uredan.vercel.app` Production READY at that exact merge.
Live public-website inspection confirms both wordmarks fit inside their SVG
bounds, with all six glyphs using the bundled Figtree Semibold face. This is a
deployment and font receipt. The secret-free public MCP readiness audit passes
for the exact `/mcp` resource and two standard scopes; fresh protected
OAuth/host acceptance remains open.

[Full CI run 37707993819](https://github.com/uredan-app/uredan/actions/runs/37707993819)
was cancelled at the 45-minute job limit on the verified #652 merge. Browser
installation took 64 seconds and matching product builds took 2 minutes 13
seconds. The incomplete log records two Timeline pointer cases passing only on
retry; it has no final matrix summary, and timeout skipped artifact upload.
The complete gate remains open; the focused checks above are separate receipts.

[PR #654](https://github.com/uredan-app/uredan/pull/654) isolates the complete
manual browser matrix by engine, with all four profiles and one worker per
runner. The collection comparison confirms an exact union of all 1,768 cases.
Its [required CI](https://github.com/uredan-app/uredan/actions/runs/37712897138)
passes quality/unit, PostgreSQL/migrations, all 519 Storybook cases and nine
browser smoke cases. The recorded base/tree match its verified merge
`64e579c1e67a30a1b9a5eb73c2f6ee954a65e70a`. The two engine jobs in
[Full CI 37712906522](https://github.com/uredan-app/uredan/actions/runs/37712906522)
finished within both isolated job budgets and preserved both reports. Chromium
records 328 passed, two flaky and 554 intentional skips. WebKit records 203
passed, one failed and 680 intentional skips. The failure is initial Back focus
after mobile contextual capture, repeated on both attempts. The two Chromium
retries concern exact Timeline slot activation. This is a complete failed
receipt, not a passing browser gate.

[Linux Timeline diagnostic 37712585908](https://github.com/uredan-app/uredan/actions/runs/37712585908)
reproduces 18 failed and 22 passed attempts without retries. Saved traces show
an earlier active slot retained after the scripted pointer stops, including
repeated identical coordinates in the reordered fixture. The
[fixture follow-up](research/mcp-release-regression-checks.md#follow-up-observed-exact-timeline-drop-target)
retains the exact drop target, time, announcement and persistence assertions;
its focused and complete acceptance remain separate from external OAuth gates.

[PR #655](https://github.com/uredan-app/uredan/pull/655) merged as
`f2b3ab6c0131a2daa52ad2e0b0d54221bcf33bfa`, after successful exact-base/tree
[required CI](https://github.com/uredan-app/uredan/actions/runs/37714118807).
The original two Timeline cases then pass forty
[Linux repetitions](https://github.com/uredan-app/uredan/actions/runs/37713933893)
with zero retries. The remaining Braindump 12:30 fixture uses the same earlier
measurement pattern and requires its own verification. A fresh
[complete matrix](https://github.com/uredan-app/uredan/actions/runs/37714980579)
finished on the actual #655 merge: 532 passed, one failed, one flaky and 1,234
intentional skips. Its failure is the remaining Braindump drop fixture; one
mobile Views case passes on retry. The
[task-details focus follow-up](research/task-details-and-braindump-ux.md#2026-10-08-task-details-opening-focus-follow-up)
records the existing Close/Back contract and the scoped popup repair.

[PR #656](https://github.com/uredan-app/uredan/pull/656) merged as
`8c7aea04cb8126e56dd65e9fca60ebebfc2478b4`, after successful exact-base/tree
[required CI](https://github.com/uredan-app/uredan/actions/runs/37716963682):
quality/unit, 519 Storybook cases and nine browser smoke cases. Fifty
[Linux repetitions](https://github.com/uredan-app/uredan/actions/runs/37716713613)
pass with thirty intentional skips and zero retries for contextual capture and
the Braindump drop. Its
[protected release](https://github.com/uredan-app/uredan/actions/runs/37717685743)
passes locked migration verification and promotion. App
`uredan-qahv3t5rq-uredan.vercel.app` and website
`uredan-lb885r5ab-uredan.vercel.app` Production aliases are READY at that exact
merge. The secret-free public MCP audit passes separately.

The [complete #656 matrix](https://github.com/uredan-app/uredan/actions/runs/37717127302)
finishes on the matching source tree with 532 passed, one failed, one flaky
and 1,234 intentional skips. Chromium passes all 330 cases without retries.
WebKit loses title focus after Tab or Escape in the existing inline-editing
journey. The [single-focus follow-up](research/task-details-and-braindump-ux.md#follow-up-retain-editing-focus-after-opening)
removes the retained application focus callback so the shared popup owns opening
focus. Its local adjacent journeys pass 33 cases with three intentional skips
and zero retries. Eighty
[Linux repetitions](https://github.com/uredan-app/uredan/actions/runs/37727630603)
pass with zero failures, skips or retries. They repeat both original focus cases
ten times in each mobile/desktop Chromium/WebKit reference. Complete browser
acceptance is recorded below; external OAuth remains a separate gate.

The [mobile Views fixture follow-up](research/mcp-release-regression-checks.md#follow-up-mobile-views-entrance)
awaits the existing drawer entrance before native pointer selection. All original
filter, selected-day, accessibility, capture, and focus-return assertions remain.
Twenty original Linux attempts and twenty synchronized local attempts pass with
zero retries; the original Linux repetition does not reproduce its preceding
full-run failure. The synchronized
[Linux repetition](https://github.com/uredan-app/uredan/actions/runs/37727327131)
also passes all twenty attempts without failures or retries. This fixture changes
no product behavior or permission.

[PR #657](https://github.com/uredan-app/uredan/pull/657) merged as
`f081c7fe51b9cae6ff5b69b94d934a957f34cb87`. Its
[required CI](https://github.com/uredan-app/uredan/actions/runs/37727964798)
passes quality/unit and nine browser smoke cases. The receipt records base
`8c7aea04cb8126e56dd65e9fca60ebebfc2478b4` and tree
`adcd9fc5c227a824737058503b63e75fae4a0a0e`, matching both the fetched candidate
and actual merge. PostgreSQL integration is intentionally skipped for this
app-controller/test/docs-only change; local checks validate all 48 expand-only
migrations. Shared UI stories are unchanged from #656's 519-case passing receipt.

Its [protected release](https://github.com/uredan-app/uredan/actions/runs/37729250240)
passes provenance, environment contracts, locked migration verification and
promotion. Production aliases `uredan-9bp8v3enp-uredan.vercel.app` (app) and
`uredan-80830pjc0-uredan.vercel.app` (website) are READY at that exact merge.
The public MCP audit passes with two standard scopes; this remains separate
from fresh OAuth, signed-owner permission and host acceptance.

The [complete eight-profile matrix](https://github.com/uredan-app/uredan/actions/runs/37728058474)
finishes successfully on source `b0d92566094491f7f6139279a1bb20ec5c139e8f`,
whose full tree matches that actual merge. Chromium records 330 passed and 554
intentional skips in 19.4 minutes; WebKit records 204 passed and 680 intentional
skips in 24.9 minutes. Both reports contain zero failures, flaky outcomes,
retries or infrastructure errors. Their exact union is all 1,768 collected cases
in all eight original profiles: 534 passed and 1,234 intentional skips. This
completes the fresh Linux browser gate without reducing assertion, visual,
profile or retry policy. Earlier failed/cancelled runs remain diagnostic history.
The evidence-only follow-up changes no runtime or test source, so it does not
require a duplicate matrix. OAuth, provider isolation and native-host acceptance
remain open.

Two complete macOS repeats on #651's source tree record 519 passed/11 failed
and 520 passed/ten failed, respectively, with 1,230 intentional skips and zero
retries. Every failed trace has zero network events and fails during browser
context creation or the first page load. Reinstalling identical pinned browser
builds did not resolve the startup failures; all eleven original failed cases
passed a separate cold-cache rerun. These results do not replace the complete
530-pass macOS receipt on #648 or satisfy the fresh complete gate.

The #651 automatic release completed preparation and skipped promotion because
only tests and documentation changed. Its application source is unchanged from
the successful #650 release above. A prepare-only workflow does not prove a
new production promotion.

The earlier acceptance source in draft
[PR #640](https://github.com/uredan-app/uredan/pull/640) contains merged `main`
through #655. Vercel reports that deployment READY at
`93f3fa32f9f179fc42dbf910b2814df006e6d578`; an authenticated Vercel CLI request
reaches the application and receives `/mcp` 404 with the feature disabled.
Refresh the draft through #657 and verify its exact deployed source before any
provider configuration.
Read-only environment metadata lists no branch-specific Preview overrides;
that does not establish inherited database or identity isolation. [Neon Auth
branching](https://neon.com/docs/auth/branching-authentication) can copy users and
sessions, so verify provenance and use a fresh
isolated validation owner before any host tool read. No deployment-protection
or provider access setting changed. WorkOS/Neon
passkey sign-in (the browser tool additionally reports a locked Mac on October 8),
the separately reviewed Staging permission/configuration action,
and fresh OAuth/host acceptance remain open. Keep the draft branch through
validation and teardown.

## Verification on October 4–5

All eight preceding PRs passed required CI and their committed heads were verified as
ancestors of fetched `origin/main`. [PR #635 CI](https://github.com/uredan-app/uredan/actions/runs/37237553757)
passed quality/unit, PostgreSQL/migration, and browser/product lanes. The browser
lane runs the repository smoke suite, not the full eight-project browser matrix.
[The protected release containing PR #642](https://github.com/uredan-app/uredan/actions/runs/37244173272)
also passed; that workflow result does not replace host acceptance.

- Node 22: `pnpm check` passed, including formatting, lint, typecheck, unit tests,
  architecture, environment, MCP, plugin, and recovery contracts. The MCP
  package has 101 passing tests, including the generic SDK HTTP client.
- `pnpm db:check` passed. All 48 checked-in migrations applied to a new local,
  test-scoped PostgreSQL database; all 30 application database tests passed,
  including 11 MCP cases. No production database or identity was copied.
- `pnpm build:products` and `pnpm storybook:build` passed. Storybook's 511
  browser interaction/accessibility checks passed.
- Targeted Planner checks at 1280 px and 375 px covered keyboard reordering,
  mutation rollback, completion, Trash/Undo, and read-only states: 14 passed on
  their first attempt, one mobile keyboard reorder passed on retry, and one
  input-mode-inapplicable case skipped. This is not the full browser matrix.
- Inspector 2.9.0 connected over real loopback Streamable HTTP to the production
  MCP adapter with signed synthetic mock OAuth and disposable PostgreSQL. It
  completed initialization, discovery, and all eight original task tools,
  including cleanup. Its temporary fixture was removed after the smoke.
  CLI usage was checked against the
  [official Inspector guide](https://github.com/modelcontextprotocol/inspector/blob/main/clients/cli/README.md).
- The secret-free public production audit passed with the exact `/mcp` resource
  and two standard OAuth scopes. An existing connected client successfully
  called `preferences_get`; that is a protected read, not fresh OAuth,
  refresh/revocation, account-control, or multi-host acceptance evidence.
- Expansion to the full browser matrix exposed baseline failures beyond the
  ordinary CI smoke lane. The first three reproduced against clean `main` and
  were resolved in PR #638. The next compact List test attempted to hover a
  hidden Braindump card; opening the existing compact Braindump first passes
  that case on mobile/desktop Chromium and WebKit without changing product
  behavior. The date-move case also needed to select Tomorrow before asserting
  its card, then open Braindump after removing it from the plan. Both corrected
  cases pass all four reference profiles with retries disabled. The completed
  local matrix recorded 505 passed, 16 failed, nine flaky and 1,230 intentional
  input/profile skips. The earlier optional [Full CI run](https://github.com/uredan-app/uredan/actions/runs/37241358970)
  ended cancelled. A passing full matrix remains a separate open gate.
- The next focused regression pass fixes keyboard source geometry in WebKit
  and explicit keyboard reachability of the existing quick-links footer.
  Settled Select scans, engine-specific clipboard reads, observed pointer
  activation, the exact dense-drag insertion gap and a morning Calendar fixture
  preserve the existing contracts. Research and verification are recorded in
  [browser regressions](research/mcp-release-regression-checks.md) and the
  [keyboard UX brief](research/planner-keyboard-accessibility-ux.md#2026-10-05-keyboard-drag-geometry-follow-up).
  A later WebKit Save trace also exposed sibling collapse moving a property
  popup's anchor by 32 px. Keeping that card's direct action row revealed while
  a popup is open repairs the cause, including ancestor rows for a nested
  editor. Both shared regressions fail with the previous corresponding CSS;
  all 45 TaskCard stories pass with the fix. The decision and
  regression plan are in the
  [compact-card UX brief](research/compact-task-card-controls-ux.md#2026-10-05-property-popup-anchor-stability).
- Read-only Vercel metadata confirms all eight configured MCP/WorkOS variables
  target Production only, with none in Preview. Their secret values were not
  exported. No provider role, production flag, cohort, or permission changed.
- The existing Uredan WorkOS project has distinct Production and Staging
  environments. Staging's default Member role has no MCP permissions; DCR and
  CIMD are disabled, and its MCP resource and external sign-in URI are unset.
  Production's default Member role contains eight canonical permissions:
  `tasks:read`, `tasks:write`, `tasks:delete`, `preferences:read`,
  `preferences:write`, `calendar:read`, `calendar:write`, and `work-sources:read`.
  The documented ninth permission, `external-drafts:write`, is absent. This
  role readback neither proves a fresh token's signed claims nor authorizes
  widening the production role.

## Isolated OAuth acceptance preparation

Use the existing WorkOS Staging environment with a disposable nonproduction
Neon branch and a dedicated validation owner. Keep its preview branch active
through the matrix so preview cleanup cannot retire the test database midway.
Before enabling a test deployment, record and verify its exact HTTPS `/mcp`
resource and same-origin `/auth/mcp` completion URI. The resource, issuer,
credentials, owner, and grants must be distinct from Production.

The pending provider setup is concrete: [draft PR #640](https://github.com/uredan-app/uredan/pull/640)
retains the disposable acceptance Preview and its reviewed
[setup and teardown plan](https://github.com/uredan-app/uredan/blob/150057c851eb96c2b64c2fd45847530388db146e/docs/mcp-staging-acceptance-plan.md). Enable Staging CIMD and DCR, set those
two exact URIs, provision a Staging-only introspection client and API credential,
and configure the reviewed canonical owner permissions. Supply credentials
directly to branch-scoped Preview variables; never copy Production secrets.
Keep outbound-provider capabilities disabled during task-tool acceptance. The
current eight-versus-nine role discrepancy requires a separate permission
decision before claiming the documented full-capability production gate.

Then run fresh consent, signed permission readback, task lifecycle, refresh,
revocation/reconnect, wrong-resource/environment rejection, and outage cases
through Inspector, Codex, Claude, and the generic OAuth client. Record exact
host versions and application SHA. Broader hosts run in Staging; protected
Production remains limited to its accepted ChatGPT/Codex owner cohort.

## External release gate

Keep #34, #40, #42, #43, and host-validation issue #475 open until their actual
external criteria pass. For each approved host, record its exact build,
nonproduction/protected-production environment, reviewed application SHA,
metadata and OAuth negotiation, fresh consent, signed permission projection,
refresh, revocation/reconnect, authoritative task results, failure paths,
owner/account controls, and content-free evidence. Inspector/SDK mock smokes
and a working existing connection cannot replace that matrix.

Do not widen the production cohort, enable other client providers, publish to a
marketplace, or change WorkOS role permissions from this implementation review.
Broader enablement follows the accepted ADR 0012 and ADR 0027 gates. Rollback
uses `UREDAN_MCP_ENABLED=false`; all explicit `/mcp` methods and Settings then
become unavailable together. Additive grants/audits remain for a forward fix.
