# Available work Add to accessible-name correction (2026-11-03)

## User outcome and frequency

People using speech input or a screen reader can identify the existing **Add
to…** action by its visible label and the work item's title. This occasional
alternative-destination action remains in each GitHub or Linear Available work
row in Planner and Tasks.

## Existing journey and regression surface

The shared AvailableWorkPanel renders TaskDayPicker with visible **Add to…**
text but the accessible name `Add <item title> to another destination`. The
updated axe checker flags the missing contiguous visible label in the real
Planner desktop, Tasks desktop, and 375 px touch panel tests. The current
journey is row -> Add to… -> choose destination -> canonical capture. Adjacent
regressions are direct Add, filters and nested Escape, row-removal focus,
read-only/offline states, uncertain capture recovery, and desktop drag.

## Current pattern evidence

ADR 0052 and this document's accepted Add/Add to… research still describe the
same row action, shared picker, and explicit capture authority. Existing code,
stories, and native host tests revalidate that insertion point; no new workflow
or competitor comparison is needed. [WCAG Label in Name](https://www.w3.org/WAI/WCAG22/Understanding/label-in-name.html),
reviewed 2026-11-03, requires the visible wording in the accessible name and
permits punctuation differences. Current Stone surfaces, Figtree, Base UI,
tokens, icons, radii, and logo assets remain suitable.

## Options and rejected alternatives

Keep the visible label at the start of the contextual accessible name: `Add to
another destination for <item title>`. Reject removing item context, which
would leave repeated controls indistinguishable; changing visible copy or
placement, which adds unnecessary visual churn; and suppressing the axe rule,
which leaves speech activation inconsistent with the visible control.

## Recommended integration and before/after steps

Correct only TaskDayPicker's accessible trigger label in the shared panel and
update existing interaction selectors to that name. Row -> picker ->
destination -> capture is unchanged, with zero additional steps. Entry,
cancellation, Escape, focus return, and destination selection retain their
current shared implementation.

## State, responsive, accessibility, and data contract

Desktop, 375 px, keyboard, pointer, and touch keep the same control, hit target,
focus ring, and wrapping. Reduced motion and light/dark styling are unchanged.
Loading, empty, error, disabled/read-only, unknown-result, rollback, and
destructive behavior keep their existing gates; the label remains contextual
where the control is rendered. No data, ownership, provider permissions,
capability contract, or MCP semantics change. This is a presentation correction
under the accepted application boundary.

## Verification plan

Reproduce the three axe failures in the real isolated Planner/Tasks hosts, then
rerun those complete desktop/touch journeys with the corrected label. Preserve
the existing filters, keyboard Escape/focus, capture, overflow, and screenshot
assertions. Run the shared panel stories, host unit tests, root gates, relevant
builds, and the complete protected PR browser suite. Visual hierarchy and
layout are unchanged, so the existing journey screenshots establish layout
regressions without introducing a new visual baseline.

# Reviewed Linear confirmation and retained result UX impact (2026-10-11)

## User outcome and frequency

An owner occasionally creates one real Linear issue from an active Uredan task
after reviewing its exact account, workspace, team, optional project, edited
title and selected description. A successful publication attaches its source;
an uncertain result stays recoverable without a duplicate confirmation. Notes
remain private unless deliberately included. Production remains default-off;
the independent-identity matrix follows the accepted postdeployment sequence.

## Existing journey and regression surface

The existing Task Details secondary action opens an inline editor, obtains
bounded selected destination choices and prepares a configured-default v2
review. Cancel returns focus to the initiating control. Exact receipt reads,
Checking creation, Finish linking and retained-source Open already exist. The
installed v2 publisher now shares browser/MCP authority, durable intent, one
fixed mutation, acknowledgement-before-link and exact recovery. The current
editor still disables Create and knows an operation only after a server read.

Revalidate the accepted Linear/Gmail pattern, shared stories, action/client
tests, real route/application/PostgreSQL publisher coverage and the native
Task Details desktop, WebKit and 375 px touch journey from PR #719. Adjacent
regressions are ordinary task editing/completion, source opening/Unlink,
Add/Add to.../drag, notes privacy, Trash, read-only/offline, owner switching,
account consent/reload, stale destination/default, loading and focus return.
The prior rendered baseline is evidence for the insertion point, not a fresh
certificate for the enabled confirmation.

## Current pattern evidence

ADR 0052, this research's original competitor comparison and the product UI
guide already accept the exact inline editable review and durable uncertain
result pattern. PR #719 verified its current cancellation/focus, permission,
responsive and source regressions. PR #720 verifies the installed fixed
publisher using real durable storage and synthetic provider responses. Linear's
dated targeted-scope/default/exact-result evidence remains bounded to the
identified synthetic workspace and does not certify a second live identity.
Additional external workflow research would not change this same insertion
point. Stone paired light/dark surfaces, Figtree, Base UI, current icons,
spacing, radii, tokens and logo assets remain appropriate.

## Options and rejected alternatives

Choose the existing inline review and receipt with an explicit confirm action.
Reject a new modal, destination, wizard, automatic publication, private-notes
export, optimistic source link, blind retry or provider Undo. Reject changing
the literal metadata liveVerified/publicationAuthorized flags to enable a UI:
configured-default display and publisher readiness are separate presentation
inputs, and the server repeats all current authority checks. Reject retaining
reviewed content or grants in browser storage. Retain only a minimal owner/task
scoped operation UUID before the sole request instead.

## Recommended integration and before/after steps

Keep entry -> edit/select -> Review issue -> explicit Create. Standard Planner,
task capture, editing and completion gain zero steps. Show the exact configured
status as Linear's current default; Linear selects that status, rather than a
hidden client override. Confirm exports only the exact reviewed title and
description/backlink. Permission consent remains a separate explicit handoff.

Reserve and persist one operation UUID synchronously before transport. Freeze
fields, destination/permission controls and repeated confirmation while sending.
Cancel/Escape before sending closes without external effect. After sending,
Close review/Escape preserves the named result and does not abort or undo the
provider request. Closing Task Details or navigation retains the same identity
for a later exact status check. Successful linking reloads current provenance;
Open uses the current source projection, never an unverified receipt URL.

## State, responsive, accessibility, and data contract

- Desktop and 375 px use the existing inline shared surface, wrapping controls
  and 44 px touch targets. Keyboard/combobox Escape behavior and focus rings
  remain complete; reduced motion adds no animation. Close returns focus to the
  existing task action or details fallback. Background status changes never
  take focus.
- Loading, empty/partial choices, errors, permission denial, expired/stale task,
  default, grant or catalog preserve edited fields. Read-only, offline, Trash,
  completed and existing-source states block new confirmation; retained receipts
  still render and refresh under their separate current authority.
- Unknown response, abort, malformed/partial/mismatched result, unmarked error,
  5xx or unavailable exact read keeps Checking creation and prevents another
  publish. Null pending/404/absence never proves noncreation. A known UUID cannot
  be overwritten by a late read or another operation; the server single-pending
  task lease also fences other tabs.
- Only an exact terminal receipt or the canonical v2 error proof that this
  single named request was not dispatched releases its local reservation. Such
  a no-send response preserves fields and refreshes server pending state before
  a fresh review, discovering any other tab's durable winner. UUIDs are never
  resent after ambiguity. Browser storage failure prevents dispatch.
- Storage contains no title, description, notes, handle, token or issue URL.
  Server-validated owner/task/entitlement/deletion/account/workspace/viewer,
  selected destination and grant/catalog/policy fences remain authoritative.
  Local task title, notes, planning and completion remain independent; source
  attachment may advance the canonical task revision. No remote deletion,
  attachment or lifecycle coupling is added.
- Rollback disables new read/create gates; exact retained receipt/local linking
  behavior remains available according to current authority. Neither accepted
  design nor synthetic fixtures assert deployed provider conformance.

## Verification plan

First extend the shared review and colocated interactive/a11y stories for
configured-default versus legacy verified mode, prepared/permission/stale,
publishing frozen fields, Close/Escape, narrow/touch and reduced motion. Then
compose the product action with strict publish/result/error correlation,
synchronous duplicate prevention, owner/task persistence, late-result fencing,
close/reload/navigation recovery and explicit notes privacy. Cover pre-send
canonical denial separately from ambiguous transport errors.

Exercise complete review-confirm-link-source and lost-response-check/local-link
journeys on desktop Chromium/WebKit and 375 px touch, keyboard, dark/light,
200% zoom, reduced motion and accessibility. Inspect rendered screenshots.
Retain the existing ordinary task edit/close, capture/drag/Unlink regressions.
Run root formatting, lint/types, architecture/environment/MCP/recovery, relevant
unit and database coverage, Storybook interactions/a11y, builds and protected
exact tested-merge CI. Hosted identified-cohort smoke and the independent live
identity matrix remain explicitly pending before wider enablement/epic closure.

## Local verification evidence

The final native run passes all 151 cases with one worker and no retries across
desktop Chromium, desktop WebKit and 375 px Chromium touch. It exercises both
Planner and Tasks hosts, exact confirm/link/source, closing during dispatch,
lost response and reload, null discovery and failed exact read, offline holds,
acknowledged local recovery, canonical no-send with fresh review/UUID, keyboard
focus, dark reduced motion and desktop 200% CSS scale. Inspected success and
retained-result screenshots preserve the existing paired surfaces, readable
wrapping, focus ring and scrolling source section. This is browser-emulated
touch/CSS scale evidence, not physical-device verification.

All 617 shared Storybook interaction/accessibility cases pass, including all 25
review cases. An earlier full run exposed one transient unchanged Markdown link
story; its isolated eight cases and the final complete run pass. Actual local
PostgreSQL coverage passes all 173 app cases against the 55-migration synthetic
database, including the installed publisher's 33 cases. The synthetic native
host still emits its known offline-session activation warning when deliberately
offline; it does not supply a real activated production replica session. No
live Linear issue or credential was created or changed for these UI checks.
Protected CI, hosted synthetic smoke and independent identity evidence remain
separate from these local results.

# Linear integration UX impact

## Configured-default browser and MCP review v2 impact (2026-10-11)

**Outcome and existing journey.** The occasional task-details issue review must
show the selected team's configured default, or Triage when enabled. Revalidate
the accepted inline review, its shared stories and task action tests, the v2
metadata resolver, and the dated live default evidence. This is the same
Linear/Gmail review pattern already investigated here; no new workflow or
competitor comparison is needed. The Stone/Figtree/Base UI guidance, assets and
tokens remain appropriate. Ordinary planning, task editing, capture and
completion gain zero steps.

**Decision and alternatives.** Add `external_issue_reviews.prepare_v2`, a distinct
browser endpoint and MCP tool, with domain-separated handles and digests. Reuse
the common owner/task/grant/scope/catalog/content checks while preserving every
v1 input, output and digest. The task action consumes v2 and displays its exact
default name. Reject rewriting v1, guessing Backlog/Todo, forcing a hidden state,
or treating a resolved default as publishing authority. Both metadata evidence
flags and review publication authority remain false. Installing the separately
gated publication driver is the next implementation step.

**States and data contract.** Entry, edited fields, explicit notes selection,
prepare/reprepare, cancel, focus return and permission handoff remain unchanged.
Desktop, 375 px, touch, keyboard, zoom and reduced motion retain the existing
shared component. Loading, empty destinations, errors, expired/stale handles,
offline and read-only behavior preserve edits and fail closed. Missing,
incomplete or changed defaults reject preparation or invalidate the review.
The same server checks task version, retained Linear source, owner, independent
account, workspace/viewer, selected team/project, policy and grant revisions.
Preparation retains no title/description and makes no provider mutation. Cancel
has no external effect; rollback restores v1 consumers while keeping v2 inert.

**Verification plan.** Preserve the v1 suite; verify v2 configured Todo/Triage,
default/catalog/content and identity changes, cross-version and cross-owner
handle rejection, expiry/key rotation, browser/MCP parity and least scopes.
Verify the browser client mirror and actual task action consume v2 without an
enabled Create control. Exercise the full existing review/cancel/permission
journey on desktop and touch, including 375 px and keyboard. Run the relevant
root, architecture, MCP, database and build gates. Live second-user/workspace
tests retain the accepted postdeployment sequence and are not claimed here.

Status: accepted design for implementation under
[ADR 0052](../adr/0052-linear-work-sources-and-reviewed-issue-creation.md).
Reviewed 2026-10-09 for [feature #660](https://github.com/uredan-app/uredan/issues/660)
and [LIN-01 #661](https://github.com/uredan-app/uredan/issues/661).
This brief separates accepted Uredan behavior, public provider facts, observed
local behavior, and outstanding live conformance. It is not release evidence.

The bounded read adapter was checked on 2026-10-09 against Linear's
[GraphQL error handling](https://linear.app/developers/graphql),
[cursor pagination](https://linear.app/developers/pagination),
[filtering](https://linear.app/developers/filtering), and
[quota/reset contract](https://linear.app/developers/rate-limiting). All six
fixed operations validate against the official `linear/linear` SDK schema at
commit `7d2bc4279f1887cf763c59f9a173d9c590620023` (2026-10-07). This verifies
public query shape, not private-team visibility or live provider conformance.
It retains the accepted metadata-only projection, explicit selected scope,
optional assignment refinement and zero additional ordinary planning steps.

## User outcome and frequency

A single Uredan owner connects their own Linear accounts, browses selected work,
and deliberately places one issue, sub-issue, or project in their personal plan.
They may separately create one Linear issue from an existing task after editing
and reviewing its destination and content. Setup is occasional; selection may
be daily; publication is an optional secondary action. Success is an exact
retained link and a canonical task at the chosen destination, or one acknowledged
published issue linked to the existing task.

Ordinary capture, planning, and completion add **zero required steps**. Linear
does not add an integration inbox, navigation destination, recurring planning
step, automatic import, provider completion prompt, or general synchronization.

## Existing journey and regression surface

The baseline was traced through `planner-client.tsx`, `tasks-client.tsx`,
`use-available-work.ts`, task detail and Settings composition, application
work-source schemas/provider adapters, capability manifests, generic source-link
and Gmail preparation contracts. Shared `available-work-panel.tsx` and
`work-source-tabs.tsx`, their colocated stories, hook tests, application tests,
and existing browser fixture coverage cover deterministic Add, Add to…, provenance,
focus, pagination, drag validation, and rollback.

The accepted patterns in
[GitHub work-source research](./github-work-sources-ux.md),
[integration setup research](./integrations-setup-flow-ux.md), and
[platform research](./integrations-ux.md) still apply to contextual selection,
placement, setup, and cleanup. Linear adds a distinct project row and real
publication; those differences require this separate brief.

### Running-product evidence and limitations

On 2026-10-09, `pnpm dev:app` ran Next 16.3.0 with Node 22.18.0 and explicit
mock auth/billing at `http://localhost:3000`. Inspection covered desktop and a
375 × 812 viewport:

| Journey                 | Observed behavior                                                                                                                                                  | Limitation / required later proof                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Planner                 | Day columns on desktop; mobile selects one planning list. A mobile Braindump button replaces the day content with the existing source tablist.                     | Mock mode exposes only Braindump, not provider work.                                                                                                       |
| Tasks → Today           | Existing composer, filters, task cards, desktop rail, and compact mobile task-view selector/bottom navigation remain at their current insertion points.            | Synthetic demo dates use a fixed mock day; this inspection is not timezone acceptance evidence.                                                            |
| Task details            | One activation opens details. Desktop Close receives initial focus; Escape closes and restores the originating “View details” control. At 375 px details use Back. | No Linear source or outbound action exists yet. Creation/review focus must be verified after implementation.                                               |
| Settings → Integrations | The direct URL redirected to Profile because all provider gates are unavailable in mock mode.                                                                      | Connected account, consent, scope selection, and recovery were traced in code/stories, not a live signed-in provider UI.                                   |
| Offline replica         | Next dev navigation sometimes produced the documented “Offline capture needs attention” / closed BroadcastChannel quarantine state.                                | No capture persistence claim is made from this session. Use clean storage and the single-worker production e2e harness for authoritative regression tests. |

The temporary mobile viewport was reset. No provider credentials, live Linear
resources, or production user data were used. Keyboard closure/focus was
observed; mobile touch-equivalent controls were activated. 200% zoom, actual
touch-device behavior, screen reader, reduced motion, high contrast, provider
consent, and publication are explicit implementation verification work.

### Current cost and proposed cost

| Action                              | Before                                          | After                                                                                                                 |
| ----------------------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Ordinary task capture/plan/complete | Existing action at the current control          | Same actions; +0 required steps                                                                                       |
| First Linear setup                  | Unsupported                                     | Settings Connect → provider consent → at most one inline bounded scope choice if ambiguous → done                     |
| Additional account                  | Unsupported                                     | Same path; independently identified account/workspace                                                                 |
| Select work                         | Manual title/link copying                       | Source tab/refinement → one Add action or valid desktop drag                                                          |
| Choose a different destination      | Manual copying/placement                        | Existing Add to… picker → destination                                                                                 |
| Create Linear issue from task       | Copy content into Linear and return with a link | Task-details action → inline editable review → explicit confirm; permission consent only when first enabling creation |
| Recover uncertain publication       | Manual duplicate checking                       | Durable “Checking creation” state and exact-result recovery; no second publish action                                 |

Adjacent regressions include Braindump input and ordering, selected Planner
day/backlog, deterministic Tasks destinations, Calendar overlays, source tabs,
task details autosave and closing, quick capture, offline replica and planner
v1 compatibility, Gmail draft preparation, GitHub v1/v2 discovery/capture,
Trash/restore, account deletion, entitlements, and every provider kill switch.

## Current pattern evidence

The following primary documentation was opened/revalidated on 2026-10-09.
Authenticated competitor and Linear workspace UIs were unavailable for this
research; documentation is pattern evidence, not an executed API test.

| Evidence                                                                                                                                                                                                                   | Provider/product fact                                                                                                                                                                   | Accepted Uredan consequence                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Linear concepts](https://linear.app/docs/conceptual-model)                                                                                                                                                                | Issues are individual work; teams own workflows; projects group issues; workspaces contain these resources.                                                                             | “Task” maps to issue. Preserve workspace/team context without importing Linear's navigation.                                                                                                  |
| [Issues](https://linear.app/docs/creating-issues), [parent/sub-issues](https://linear.app/docs/parent-and-sub-issues)                                                                                                      | Issues require team/title/status; sub-issues have parent relationships. The UI supports saved drafts.                                                                                   | Capture only the selected issue. Public draft mutation support remains unproved; call the editable preparation a Uredan-held review.                                                          |
| [Projects](https://linear.app/docs/projects)                                                                                                                                                                               | Projects can span teams and have their own status, lead/members, and dates expressed as exact days or broader timeframes.                                                               | Distinct Projects rows; one-task capture; no implicit List or child import. A timeframe is context, never a fabricated exact due date.                                                        |
| [Sunsama Linear guide](https://help.sunsama.com/docs/integrations/linear/)                                                                                                                                                 | Independent accounts/workspaces, a contextual panel, filtering, explicit drag or Add to day, and linked task details. It also offers status automation prompts.                         | Reuse deliberate selection and source recognition; reject additional completion/import prompts and lifecycle coupling.                                                                        |
| [Akiflow Linear guide](https://product.akiflow.com/en/help/articles/1028587-linear)                                                                                                                                        | Team/project/status/assignee refinements and independently imported sub-issues; automatic import and optional completion synchronization.                                               | Reuse scope/refinement concepts and independent sub-issue selection. Reject automatic import and completion synchronization.                                                                  |
| [GraphQL](https://linear.app/developers/graphql), [pagination](https://linear.app/developers/pagination), [filtering](https://linear.app/developers/filtering), [rate limits](https://linear.app/developers/rate-limiting) | Cursor pagination, typed queries/mutations, budget limits; HTTP 200 can include partial errors. `issueCreate` is a real issue mutation.                                                 | Fixed bounded metadata queries, explicit Load more, independent partial-error handling, no delete inference from incomplete pages, and publication receipts.                                  |
| [OAuth](https://linear.app/developers/oauth-2-0-authentication)                                                                                                                                                            | User actor, read, targeted `issues:create`, PKCE, expiring access tokens/rotating refresh tokens, and revocation are documented. Read is account-wide; create also permits attachments. | Start with read + PKCE S256; separate JIT create consent. Selected scopes and endpoint allowlists restrict Uredan, not the underlying grant. Serial refresh must preserve replacement tokens. |
| [Prefilled issue form](https://linear.app/developers/create-issues-using-linear-new)                                                                                                                                       | A URL opens a prefilled native issue form.                                                                                                                                              | Credible lower-permission option, but not an acknowledged in-app creation/link flow. Any future handoff must say “Open issue form in Linear”.                                                 |

The former due-date and issue-estimate documentation URLs returned unavailable
responses. Exact due/estimate schema and semantics therefore remain conformance
checks rather than inferred fields. The accepted safety rule is unchanged:
source points never become minutes and dates remain context unless the owner
explicitly applies a supported value.

## Options and rejected alternatives

| Option                                                                   | Cost / recoverability                                                               | Decision                             |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- | ------------------------------------ |
| Existing contextual panel, explicit Add/drop, inline task-details review | Keeps location/context; local capture is atomic; publication needs durable recovery | Chosen                               |
| New Linear destination or integration inbox                              | Additional navigation and duplicate task management                                 | Rejected                             |
| Automatic import/full tree or project mirroring                          | Unrequested local tasks, ambiguous mapping, difficult rollback                      | Rejected                             |
| Two-way title/due/priority/completion sync                               | Competing authorities and a recurring conflict surface                              | Excluded from v1                     |
| Provider completion/import prompts                                       | Interrupts an established common action                                             | Rejected                             |
| Prefilled Linear form handoff                                            | Less provider authority; no exact acknowledgement/link receipt                      | Does not satisfy the requested flow  |
| Native provider draft creation                                           | Potentially useful if a supported targeted API exists                               | Unproved; not used for this contract |

## Accepted integration and mapping

Linear appears once in the Task and work sources catalog when the registered
rollout admits the owner. Copy describes read-only discovery and separately
enabled reviewed issue creation honestly. Settings shows independent accounts,
workspace identity, granted capabilities, selected scope, health, reconnect,
disconnect, and creation permission. Use the existing low-step setup pattern;
no mandatory nickname, account-switcher wizard, or repeated Planner prompt.

The existing source rail gets a neutral Linear tab. Its panel uses All / Issues
/ Projects and bounded search, Load more, workspace/team/project/status and
relationship refinements. Sub-issues are included by default, with a refinement
to exclude them. Active excludes completed, canceled, or archived source work;
status labels remain provider-owned, with normalized type used for eligibility.
Unknown status/category is readable but capture-disabled until reconfirmed.

Selected teams fence all observation and capture. Optional per-team project
restrictions expose an explicit “issues without a project” option, initially
included. Changing selected scope invalidates stale observations and reviews.
An authorized multi-team project is shown once by resource UUID. Optional
relationships mean issue assignee/creator or verified project lead/member;
never fabricate project assignment. When a provider field cannot be verified,
omit that refinement rather than claim a value.

Rows identify kind, title, source identifier if confirmed, workspace and team
or project context, text status, optional source date/priority/estimate context,
and a validated Open in Linear link. A project row says that Add creates one
planning task. Provider context is not copied into Uredan List, minutes, due,
priority, or completion. Local title begins with the source title/name and may
then be edited independently.

Planner Add uses the selected day. Tasks Add uses its deterministic composer
destination; Braindump applies only when explicitly chosen or supplied by the
host. Add to… uses the existing destination picker. Desktop drops are admitted
only on rendered writable Braindump, day, weekly backlog, or deterministic
Tasks targets. Drop never falls back silently and drag start never creates.
The application rechecks owner, entitlement, selected scope, fresh observation,
resource identity, destination validity/order, and exact deduplication.

Task details contain a secondary Create Linear issue action, available only
when no active Linear source or unresolved publication exists. Review remains
inside the existing details surface. It exposes exact account/workspace/team,
optional selected project, title and editable description. Task notes are
included only by explicit opt-in. The creation status follows the verified
team intake/default policy; do not call Backlog/Triage an unsent draft. All
exported content and destination are visible before confirm. Changing task
version, account, grant, scope, or destination invalidates the confirmation
handle and requires a fresh review.

## State, responsive, accessibility, and data contract

Brand guidance was confirmed against
[brand guidelines](../design/brand-guidelines.md) and
[UI guidelines](../design/product-ui-guidelines.md): Stone paired light/dark
surfaces, Figtree, current icon family/radius, Base UI and existing tokens/logo
remain unchanged. Provider recognition uses restrained monochrome treatment.
Shared panel/refinement/source-review primitives belong in `@uredan/ui`, with
colocated stories, interaction and accessibility coverage before composition.

| State / input                                | Required behavior                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop                                      | Existing contextual rail and details; no new lane/navigation. Keyboard alternatives accompany every drag action.                                                                                                                                                                                                              |
| 375 px / touch                               | In-place mobile work-source surface, current Back behavior, full-width readable rows/review, 44 px effective action targets. Add/Add to… carry placement; no mobile drag claim.                                                                                                                                               |
| 200% zoom                                    | Reflow without horizontal document overflow, clipped review content, or unreachable actions; avoid fixed-height review/picker traps.                                                                                                                                                                                          |
| Keyboard / focus                             | Tablist arrow behavior, visible focus and clear names; Escape closes current picker/review or cancels drag before closing details. Cancellation returns to its trigger; details closure returns to the originating task. Capture success focuses the next stable row/source control and announces destination with View task. |
| Screen reader / high contrast                | Text kind/status/capability labels, labeled controls, useful live announcements, no color-only health or drag validity.                                                                                                                                                                                                       |
| Reduced motion                               | No mandatory animated transitions; existing reduced-motion tokens apply. No new motion primitive is needed.                                                                                                                                                                                                                   |
| Loading / pagination                         | Preserve geometry and previous results during bounded refresh; disable only the mutating row. Explicit Load more, no endless scroll or whole-page blocking.                                                                                                                                                                   |
| Empty                                        | Distinguish no selected scope, no available work, and no matches. Link setup problems to existing Settings rather than repeat consent in the panel.                                                                                                                                                                           |
| Partial error / rate limit                   | One account/scope failure preserves healthy results. Show bounded status/retry timing; do not expose raw errors or treat incomplete reads as deletion.                                                                                                                                                                        |
| Disabled / read-only                         | Readable rows and provenance; explain why Add/publication is unavailable. Server rejects mutations independently of controls. Expired entitlement never grants external write.                                                                                                                                                |
| Offline / stale / revoked                    | Preserve approved last-confirmed provenance and local task access. Disable fresh capture/publication; reconnect applies only to the affected account. No offline queue that later publishes without a current review.                                                                                                         |
| Capture failure / rollback                   | Roll back optimism; row remains available, destination/order unchanged. Retry returns the exact existing task if the previous atomic commit succeeded.                                                                                                                                                                        |
| Review cancel / validation failure           | Cancel has no remote effect. Preserve editable content on recoverable failure; identify field errors and focus the first invalid control. No autosave to Linear.                                                                                                                                                              |
| Task/destination/grant changed               | Reject old review; preserve editor content and require renewed exact review. Do not silently publish a substituted destination.                                                                                                                                                                                               |
| Publication pending / unknown                | Disable repeated confirm; “Checking creation” is durable across reload. Reconcile only exact operation/resource identity; no blind retry or title matching.                                                                                                                                                                   |
| Publication acknowledged / local link failed | Preserve exact receipt and recover the local link without repeating issueCreate. Success includes Open in Linear, not a destructive Undo.                                                                                                                                                                                     |
| Detach / disconnect / task deletion          | Explain local-only detach and external issue persistence. Disconnect removes authority and projections; credentials stop immediately. Existing destructive confirmation applies where irreversible deletion is requested.                                                                                                     |

### Retention and authority

ADR 0052 fixes seven-day unlinked observation expiry, ten-minute OAuth/review
expiry, bounded cleanup within 24 hours for expired review content and
disconnected projections, immediate local credential removal, and retained
minimal source/operation identity until detach or permanent task/account
deletion. Unknown receipts never expire into permission to publish again.
These are accepted Uredan bounds, not provider promises.

Canonical identity uses owner + Linear + workspace UUID + resource kind + UUID.
Connections remain independent. Exact source deduplication works across accounts
with access to the same resource. Generic source-link authority is extended
explicitly for Linear; GitHub stays on its accepted transition path and Gmail
draft contracts remain unchanged. This release does not consolidate multiple
tasks or implicitly add multiple Linear sources to one task.

Observation excludes descriptions, comments, history, documents, attachments,
customers, source code and raw retained payloads. Outbound title/description is
explicitly reviewed and bounded, then removed under the content TTL. Machine
telemetry contains only allowlisted status/counter/version values. Completion,
Trash/restore and local task edits never mutate the source; disconnect/account
deletion never deletes Linear resources.

### Precise shared dependencies and Linear equivalents

The shared roadmap issues were revalidated open on 2026-10-09. Linear must
implement these specific guarantees locally through the existing generic
application boundary; the whole universal platform is not a prerequisite.

| Shared issue                                                                  | Required guarantee / implementation owner                                                                                                       |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| [#212](https://github.com/uredan-app/uredan/issues/212) direction policy      | LIN-02 exact manifest separates observe/capture/prepare/publish; LIN-03 and LIN-08 enforce read/JIT scopes and independent gates.               |
| [#214](https://github.com/uredan-app/uredan/issues/214) source identity       | LIN-02 additive generic source-link writer/reader, workspace/resource UUID identity and rolling compatibility; LIN-07 atomic capture.           |
| [#216](https://github.com/uredan-app/uredan/issues/216) task indicators       | LIN-06/LIN-07 retained Linear source indicator/detail, text state, source-return link and accessible focus.                                     |
| [#217](https://github.com/uredan-app/uredan/issues/217) duplicates/merge      | LIN-07 exact deduplication; LIN-08/LIN-10 single-flight receipt recovery. Automatic task merge is excluded, so no consolidation UI is required. |
| [#219](https://github.com/uredan-app/uredan/issues/219) health/recovery       | LIN-03 credential refresh; LIN-04 independent recovery; LIN-11 reconciliation/retention/disconnect/account deletion.                            |
| [#220](https://github.com/uredan-app/uredan/issues/220) manifests/conformance | LIN-02 inert exact manifest; LIN-05 deterministic bounded read adapter; LIN-08 publication proof; LIN-12 staging/rollback certification.        |

### Resource-choice implementation refinement (2026-10-09)

The accepted Settings pattern remains applicable: one account setup opens
inline team selection, optional per-team project restriction and the explicit
issues-without-projects choice. The resource catalog is bounded to the first
100 teams or projects per search; a text indication asks the owner to narrow
search when more exist. Exact saved selections remain visible separately even
when outside search results. An unavailable saved resource stays selected and
is labeled unavailable until the owner explicitly removes it. Save rechecks
provider accessibility and the reviewed scope/grant version; a failed save
preserves local edits and offers reload without automatic replacement.

This refines the existing inline choice pattern rather than adding a setup
wizard or client cursor. The alternatives were an unbounded full workspace
picker and raw provider pagination; both introduce unnecessary load or trust
boundaries. Ordinary Planner step delta remains zero. Keyboard and touch use
labeled checkboxes and search, with visible loading, empty, search-limit and
unavailable text; the Save action announces failure/success and retains focus.
Pause is independent of transient health. Stop and disconnect remain usable
for read-only or rollout-disabled accounts; resume requires writable access.

Boundary tests cover owner/path overrides, query and JSON bounds, stale review,
per-team accessibility, missing saved choices, quota leases and scope/pause/
reconnect/kill/deletion changes during pagination. The Settings composition and
rendered responsive/focus evidence are recorded below.

### Settings composition evidence (2026-10-09)

Linear now appears once beside GitHub in the existing Task and work sources
group. Each workspace/user has its own inline Resources editor, pause/resume,
reconnect and disconnect controls. Connect is a native same-origin POST and
asks only for read permission. Creation availability and granted permission are
separate text states; its consent control appears only under the independent
creation gate. Returning to an account with selected resources preserves them
without opening another scope choice. New empty read accounts open the inline
choice; Cancel/Done closes it with no scope mutation and returns focus.

Search and checked rows preserve exact saved selections. Optional project
restrictions and issues without a project stay beside each selected team.
Changing a checkbox retains its DOM focus; removing an unavailable row falls
back to the search control. Escape closes the inline editor. Save uses the
reviewed grant/scope versions; failures and changed account metadata keep local
edits, and discarding them requires the explicitly named Reload action.
Readable catalogs can still be viewed with read-only entitlement when provider
access remains available; Save and consent stay disabled. Paused or unavailable
accounts show stored selection metadata without fetching provider choices.
Stop/disconnect remain possible while read-only or rollout-disabled. Unknown
remote revocation is stated without implying Linear work was deleted.

The brand guide, logo, Stone paired surfaces, Figtree, Base UI and token/radius
policies were revalidated and require no change. The shared
`IntegrationResourceSelection` primitive has eight colocated interactive/a11y
stories before composition. The complete Storybook suite passed 528 checks.
Focused Settings tests cover account states, response validation, preserved
edits, scope/grant changes, readonly choices and cancellation. Real Chromium
and WebKit UI tests cover 375/768/1280/1440 px views, keyboard focus, touch
alternatives, accessible names, independent account failure, pause, disconnect
cancellation and local cleanup. One 640 CSS-pixel desktop reference checks
reflow corresponding to 200 percent zoom. Desktop and 375 px screenshots were
inspected; no document overflow was found. Browser tests use synthetic HTTP
fixtures and keep provider read/create gates off. They prove presentation,
not live consent, provider conformance or production availability.

Ordinary Planner/Tasks entry, planning and completion keep zero additional
steps. Existing Calendar setup/focus/recovery tests are the neighboring journey
regression gate. The combined Linear and Calendar Settings run passed 22 browser
checks, with 42 existing viewport-specific skips and no failures. Live OAuth,
workspace grants and rollout certification remain LIN-03/LIN-08/LIN-12 work.

## Verification plan

### Available work composition refinement (2026-10-09)

This frequent, optional journey extends the existing Planner/Tasks source rail:
select a configured source, find a row, then Add or Add to. Braindump, ordinary
task capture and planning retain their steps; the standard-flow step delta is
zero. Linear projects add one planning task, while issue rows retain their own
project/parent context. No project tree, List, setup control, destination or
recurring prompt is introduced.

The current `AvailableWorkPanel`, `WorkSourceTabs`, GitHub hook, Planner/Tasks
composition and stories were traced before UI implementation. The built
Default story was inspected at 1280 px and 375 px through the in-app browser.
Its filter menu opens from the rail header, focuses its first refinement and
returns focus to the trigger on Escape. Add to opens the existing destination
picker; Escape returns focus to that row's trigger. Mobile keeps the same
controls in place with the existing larger touch targets. Storybook uses
synthetic rows and proves presentation only; no authenticated live Linear
workspace is available. Existing Planner/Tasks and Braindump e2e suites supply
the host journey baseline; GitHub panel interactions and hook tests cover its
source refinements. A dedicated GitHub Available work host e2e suite was not
found, so provider-switch and host capture/drag regression coverage must be
added during composition.

The [Linear issue](https://linear.app/docs/creating-issues) and
[project](https://linear.app/docs/projects) contracts were revalidated today:
issues belong to one team, while projects may span teams and use broader date
timeframes. [Sunsama's contextual Add/drag pattern](https://help.sunsama.com/docs/integrations/linear/)
and [Akiflow's project/status/sub-issue refinements](https://product.akiflow.com/en/help/articles/1028587-linear)
still support the accepted insertion point. Their automatic import and status
synchronization remain outside this Uredan contract. Authenticated competitor
UIs were not inspected; these are official help sources. The original research
and ADR 0052 already accept the same pattern, so no additional workflow or ADR
decision is needed.

Choose explicit provider-discriminated row and refinement presentation inside
the shared panel. Keep the SidePanel, source tabs, search, kind tabs,
TaskDayPicker, row actions and load-more controls. Separate provider panels
would duplicate focus/recovery behavior; pretending Linear has a GitHub
repository or PR lifecycle would misstate its data. Brand tokens, Figtree,
Stone surfaces, radii and Lucide remain unchanged. Public reusable UI and its
stories precede Planner/Tasks composition.

Linear gets All / Issues / Projects and optional workspace, account, team,
project, normalized status, relationship, sub-issue, archived and updated
refinements in the existing anchored filter popup. Project selection describes
source work in that project; a project resource remains a distinct row. An
explicit Issues without a project refinement preserves standalone work.
Bounded team/project choices expose facet-name search when the first page is
limited, without losing the selected value. Filters, pagination, seen/new-ID
ledgers and pending requests stay owner/provider-scoped across source switches.
Changing filters starts a fresh cursor; switching a source preserves its own
query and does not acknowledge the other source's rows.

Kind changes preserve compatible refinements and clear only incompatible ones:
Projects clears issue project-membership/sub-issue filters, assignment and
issue-only status categories; Issues clears project-only relationships and
status categories. The chosen kind limits the corresponding choice controls,
and Projects disables issue project-membership/sub-issue controls. This avoids
an invalid server query without requiring a separate reset step or silently
displaying a filter the selected resource kind cannot satisfy. Search, account,
workspace, team, archive and update refinements remain intact.

The first rendered keyboard/a11y probe rejected an input inside a Menu: menu
typeahead intercepted facet-search typing, and its required-child semantics
exclude a searchbox. Linear therefore uses the existing nonmodal Popover with
a labelled filter form and existing Select controls, at the same header
trigger. Search receives initial keyboard focus; Tab visits each refinement,
Escape closes the current Select before the popup, and closing the popup
returns focus to its trigger. A menu with suppressed keyboard events or
overridden roles would conceal the mismatch. GitHub retains its established
menu because it contains only menu commands. This changes no standard-flow
step or destination. Keyboard typing, selected values, limited choices and
open-popup accessibility must pass before host composition.

Loading and empty/no-match states stay inside the panel. Read-only/offline,
stale/unknown status and missing capture authority disable Add/Add to/drag but
retain approved readable context. A missing validated backlink renders text,
never a fabricated link. Permission/provider errors remain scoped to that
source; failed Add preserves the row and reports its own error without hiding
other results. Loading more preserves loaded rows. Exact already-linked
results announce the existing task, without claiming creation, movement or
Trash restoration. New captures alone insert a canonical task into host state.
After a removed focused row, focus moves to its next available row or panel
search; rejected capture keeps focus. Source switching stays on the chosen tab.
Escape first closes a filter/picker, then follows the host rail behavior.

Desktop drag remains an explicit alternative to identical keyboard/touch
Add/Add to. Buttons/links do not initiate drag, and no task exists at drag start.
Only a rendered writable deterministic target submits capture; outside,
canceled, ambiguous and read-only targets create nothing. New source UI adds
no animation; existing transitions respect reduced motion. Local unlink/Undo
and task deletion retain their separate source-detail contract and never
publish a provider mutation.

Verification before host composition covers shared light/dark/narrow,
loading/empty/error/read-only/stale/unknown/disabled/mixed-kind stories,
keyboard focus, picker cancellation, filters, accessible source text and a11y.
Hook tests cover strict DTOs/backlinks, independent filter/cursor/seen state,
abort/stale-response races, row failures and committed-result retry. Planner
and Tasks e2e then cover both providers at desktop and 375 px, keyboard/touch,
200% zoom, source switches, project one-task capture, valid/canceled/invalid
drag, announcements and focus. Repeat GitHub Issues/PRs/Discussions and
Braindump capture to establish unchanged steps and placement. Live provider
conformance and runtime registration remain LIN-08/LIN-12 gates.

Client composition keeps the Linear v3 reader and v2 capture transport separate
from the frozen GitHub reader. The browser validates only bounded display and
wire fields, exact approved source links and response agreement; owner, scope,
entitlement, identity and placement authority stay in the shared server use
case. Queries retain one update-time reference across pages. Aborted or late
responses cannot populate a different owner/provider/filter state. Capture
stores the exact submitted handle, destination and receipt key until its result
is known: an uncertain response retries that immutable request, without
minting a new key or changing its destination. An inline retry explains that
original destination. Only a confirmed created result inserts a task into host
state; already-linked results announce the existing task without moving or
restoring it. Client validation errors retain safe copy and never expose raw
provider bodies, signed handles or connection credentials.

Shared presentation validation (2026-10-09): `pnpm check`, `pnpm build`, and
`pnpm storybook:test` pass, including 555 stories in 78 files. Focused panel and
Select interaction/a11y coverage passes 41 cases; the filter helper also has
colocated loading, disabled and narrow stories. Checks cover mixed kinds,
unknown/stale authority, pending-row isolation, retained selections outside
facet results, keyboard search/Select dismissal, Add to cancellation, and focus
after both direct Add and portaled-picker removal. The built synthetic story
was inspected through the in-app browser at 1280 px and 375 px: the filter
popup has no horizontal overflow and all ten refinement controls measure
44 px at 375 px. Actual `prefers-reduced-motion: reduce` inspection confirms
a zero-duration popup transition. Escape closes a Select first, then the
filter popup and returns focus to its trigger. Preview viewport/media overrides
were reset afterward. This certifies shared presentation only; configured
Planner/Tasks composition, rendered drag targets and live provider conformance
remain pending.

Client state validation (2026-10-09): 66 focused adapter, hook and existing
GitHub tests pass. Coverage includes Strict Mode cleanup, owner/filter changes
during initial reads and pagination, retained source recognition while queries
load or fail, independent bounded seen-ID storage, concurrent row captures,
original-intent retry after network/5xx/invalid acknowledgement failures, and
known linked results after host refresh failure. Confirmed 4xx rejection leaves
the row recoverable with safe access/reload/backoff copy; an uncertain result
locks a new capture until the original request is explicitly retried. The
browser stores no handles or source content in its seen ledger. This verifies
the client state foundation; visible retry controls, host composition and
rendered drag remain the next implementation steps.

Host composition preserves a configured source's recognition tab while its
query loads or fails; switching tabs does not reset either provider's query,
cursor or seen ledger. An ambiguous Tasks view has no direct Add destination:
disable only that action with an explanation, while the existing Add to picker
still permits an explicit valid destination. Do not substitute Braindump.

An in-flight or uncertain capture displays the original destination even when
the selected Planner day or Tasks view changes. An uncertain row replaces its
Add action with Retry capture, disables a new Add to/drag, and replays only the
retained request. If filtering or connection changes remove that row, a compact
status within the same panel retains its approved title, original destination
and retry control. This is failure recovery, not a second capture command or a
new destination; ordinary capture remains one action with zero extra required
steps. Pending/checking controls remain disabled; read-only disables retry;
provider-off hides unavailable source controls. Success removes the row/status
and returns keyboard focus to the next result or search. Safe errors retain
context without exposing handles or raw bodies. These states require shared
light/dark/narrow, keyboard/focus and accessibility stories before host code.

Running host baseline rechecked on 2026-10-09 using the production-build mock
app: desktop Tasks exposes its contextual Braindump/source rail; at 375 px that
rail and its toggle are hidden. The existing bottom Braindump link opens
`/planner?view=braindump`, where the same Work sources tabs are visible in
place. Linear reuses that mobile path and the desktop Tasks rail. A separate
mobile Tasks drawer, new toolbar command or navigation destination would
duplicate the established source entry point and is rejected. Mock inspection
verifies layout/navigation only; the provider is disabled and no live Linear
account, consent, observation or publication was exercised. The temporary
375 px viewport override was reset after inspection.

Host composition implementation (2026-10-09): Planner and Tasks use the shared
Linear panel with independent provider query/paging/seen state and a separate
server-derived read-eligibility flag. Presentation requires both protected
owner rollout and the exact registered Linear manifest; it does not inherit
GitHub availability or enable provider registration. Planner Add keeps the
selected day. Tasks Add uses only its deterministic current destination; an
ambiguous view retains the explicit Add to picker without a Braindump fallback.
Known existing links do not fetch, move, reinsert or restore a task. Confirmed
created results load the canonical task, and a task already in Trash is not
reinserted. The last pending result can keep an unavailable source visible;
when that status resolves and the source falls back to Braindump, owned keyboard
focus returns to its source tab without stealing focus from another control.

Nineteen deterministic DOM tests exercise the actual Planner/Tasks hosts,
source hooks, HTTP parsers, shared tabs/panel and replica initialization with
synthetic responses. They cover independent filters/cursors/seen IDs, real
canonical task insertion, existing links, one-task project capture, Trash,
uncertain original-intent replay after source loss, fallback focus, read-only,
safe browse retry, disabled rollout and explicit ambiguous-view placement.
The fixture advances the debounce clock while yielding native event-loop turns
for streams and IndexedDB; its geometry uses the existing unvirtualized
fallback. These tests establish composition and transport wiring, not rendered
viewport geometry or live provider conformance. Rendered drag targets, View
task, task-detail provenance/Undo, outbound creation, maintenance and live
certification remain separate implementation work. Linear remains unregistered
and default-off.

Host validation (2026-10-09): `pnpm check` passes, including 1,800 app tests
with 59 skipped cases. All three production
builds, the 52-migration/schema check and all 566 Storybook tests in 78 files
pass. Built recovery stories were inspected at 375 px (no horizontal overflow;
44 px retry/source/type/filter buttons) and 1280 px, in light/dark appearance
and actual reduced-motion media. The original destination remains explicit
when the current default changes; another row remains usable. Keyboard Enter
opens explicit placement and Escape closes its picker and restores the trigger.
Temporary viewport/media/cache overrides were reset. These are synthetic
shared-component stories, not a configured live-provider host.

Production mock Playwright regressions pass eight capture/task-detail cases
across Chromium and WebKit at 375/1280 px, plus three desktop rail-state/mobile
navigation cases. Four instant-navigation cases are development-only and were
intentionally skipped in production; three navigation cross-product cases
were skipped by their existing viewport/reference guards. No tests or timeouts
were weakened to obtain this evidence. Production mock mode keeps Linear off;
the configured host path is covered by the nineteen composed DOM cases above.

### Rendered Linear drag refinement (2026-10-09)

This slice extends the accepted ADR 0052/0038 explicit-placement pattern after
host composition; it adds no destination or required step. Add/Add to remain
the complete keyboard/touch path. A desktop fine-pointer drag is one optional
gesture and uses the same signed-handle capture capability only after a valid
drop. The standard capture/completion journey stays at +0 required steps.
Brand, tokens, Figtree, icons and radius policy remain applicable; the existing
source tabs and restrained destination treatment carry the interaction.

Revalidated code evidence: the existing GitHub rows use the browser's native
drag activation, and the host listens for its provider item type. Planner's
virtual placeholders also expose `data-task-group` despite having no rendered
content. The left-rail group wraps whichever source panel is active, so its
group ID alone cannot distinguish a Braindump destination from a source row.
Tasks exposes group sections even in nonconstructible views. A Linear adapter
must therefore admit an explicit rendered target rather than reuse those group
IDs as sufficient placement evidence. The original host remains covered by
the production mock and shared-component regressions recorded above; Linear
remains unavailable in mock mode, and live-provider inspection is still gated.

Choose an owner/host-scoped native drag session with an opaque item ID and an
ephemeral session token. The transfer payload is presentation data, never a
capture handle, owner ID, URL or server authority. A source press on a control,
link, editable or no-drag region cannot activate it. Touch/narrow, offline,
read-only, stale, pending and uncertain captures remain nondraggable. Source,
owner, eligibility or query changes cancel the session; Escape, outside drop,
drag end and window loss clear it. No task, link or optimistic task exists at
pickup or hover. The leading Planner date follows rail scrolling and does not
invalidate a drag: every hover/drop resolves the actual rendered target afresh,
independently of the current Add default. Planner mode and source-query changes
still invalidate the session. Native CI exposed this distinction when scrolling
to an existing task changed the leading day and canceled an otherwise valid
before-row drop; the regression exercises an explicit rail scroll during drag.

Only rendered writable Planner day/backlog groups and deterministic writable
Tasks groups accept placement. Unrendered placeholders, hidden/collapsed
content, source-panel rows, completed groups, ambiguous/derived views and
foreign/stale row anchors reject. Row insertion uses the actual rendered task
identity and canonical group membership, rather than a displayed row index,
where the existing planning destination accepts an anchor. The frozen v2
Today/Tasks/Important/List destinations do not accept row anchors: those drops
name the current view and use its canonical default order, never fabricate a
before-row result or silently widen the wire contract. The server still
validates final placement, ownership and anchors.

Braindump remains reachable while the source panel is open: during an active
eligible drag, its existing source tab shows its name and an explicit drop
cue. Dropping there names Braindump as the destination while retaining the
selected Linear source. This adds no command, surface or navigation step.
Reject an invisible Braindump group fallback, switching/unmounting the source
on hover, and a permanent new destination zone. Other source tabs retain their
selection/navigation semantics. Shared tab stories must cover eligibility,
hover, disabled state, unchanged selected source, keyboard behavior, narrow
geometry and reduced motion before host composition.

Pickup, named valid destination, drop and cancellation use the existing live
announcement. Rejected/canceled drops leave source rows available; successful
capture follows the canonical result/retry/focus contract above. Invalidation
does not take focus from another control. Destination indicators use existing
neutral surfaces and no new motion; loading/empty/error/unknown/read-only
behavior remains the capture contract, and no destructive/provider action is
introduced.

Rendered screenshot inspection also confirms that opaque column/card children
can cover a parent's inset shadow. The active destination therefore uses a
pointer-transparent neutral border above that surface; Planner's exact row
anchor additionally shows its before-row line. This is transient presentation,
does not cover controls with a hit target and adds no motion or flow step.

Verification will cover native drag session admission/cancel/replay, source
and owner changes, valid day/backlog/Braindump/Tasks placement and exact
anchors, placeholders/source-panel/hidden/completed/ambiguous/read-only
rejection, no writes before drop, per-row pending isolation and original-intent
recovery. Shared browser interactions and rendered inspection verify tab
semantics and noninteractive row activation; composed-host tests verify the
same placement inputs as Add/Add to. Rendered configured-host geometry and
live conformance must be reported separately from DOM fixtures.

Completed evidence for this refinement: 72 session/destination/Planner helper
cases and 35 composed-host cases pass; the broader focused host/GitHub/drag
regression run passes 164 cases. The isolated real-host browser fixture passes
39 cases across Chromium/WebKit desktop and Chromium touch: valid empty
day, materialized weekly backlog, explicit Braindump, Today/Tasks/Important/List,
actual Planner row anchor, Tasks default order, project-one-task capture,
Escape/outside cancellation, read-only and original-intent retry after source
filtering. After visual inspection exposed a covered inset shadow, the final
neutral border refinement passes eight additional two-engine light/dark,
reduced-motion capture/cue cases; screenshots confirm its rendered visibility.
Production mock capture/details smoke passes eight cases at 375/1280 px in
Chromium/WebKit. The fixture preserves the 48 px shell geometry while using
test-only shell/navigation surroundings and synthetic intercepted responses;
it establishes native presentation behavior, not live OAuth, account, provider
or server-persistence conformance.

Root gates pass with 1,874 app tests (59 opt-in integration skips), all 572
Storybook cases in 78 files pass, all three builds and the subsequent final app
build pass, and the 52-migration check passes. CI now runs the isolated Chromium
desktop/touch suite when browser work is affected; test-fixture/spec edits also
trigger it. Vite/Tailwind test-only dependencies reuse versions already present
in the lockfile. The provider is still unregistered/default-off, and existing
source authority, canonical capture transactions, frozen browser/MCP contracts,
rollout and outbound-conformance gates are unchanged. View task/provenance,
detach Undo, outbound-created exclusion and remaining whole-journey/live
certification are separate unfinished work.

### Observation persistence evidence (2026-10-09)

The inert persistence port confirms a whole bounded observation refresh under
the reviewed owner/account/workspace/viewer, grant/scope and fetch lease. Its
coordinator must call it only after a complete read. Missing rows become stale
and retain their source identity; no missing row becomes a deletion, task or imported project
child. Concurrent accounts share exact resources and cannot regress newer
confirmed metadata. This adds zero Planner/Tasks/Settings steps and no UI.

Disposable PostgreSQL fixtures exercise overlapping accounts, resource kinds,
renames and team moves, private/unselected context, stale grant/scope/claims,
permission/backoff/account-deletion fences, transaction rollback across batches,
lease expiry during writes, versions, omission and retained links in Trash.
Application/database fixtures compare normalized metadata and reject private
fields, unsafe URLs, invalid dates and incompatible resource semantics. These
are deterministic boundary checks; UUID continuity on a real Linear team move,
provider consent and production registration remain live conformance gates.

### Confirmed capture and View task refinement (2026-10-09)

This narrow LIN-07 extension lets an owner inspect the exact task returned by
Add, Add to, drop or an original-intent receipt check. It is optional after
capture and adds zero standard planning steps. Existing host code removes a
confirmed row and announces creation or an existing association, but offers
no direct way to open a task outside the visible day/view. A failed canonical
read cannot turn a confirmed capture into another capture attempt.

Revalidated evidence is the accepted local action-notification pattern in
`NotificationToaster` (including its keyboard, narrow, dismissal and Undo
stories), existing task-details close/Back focus behavior, and the original
Linear research's exact-task/deduplication decision. Brand/UI guidance already
supplies neutral Stone surfaces, Figtree and 44 px narrow controls. No new
public primitive or provider workflow is needed; another product comparison
would not change this insertion point. Prior production mock inspection and
the isolated host fixture establish the local journey; configured live Linear
access remains unavailable and synthetic responses do not certify it.

Choose the existing action notification with **View task** for the most recent
confirmed capture. Reject automatically opening details (interrupts repeated
capture), retaining successful source rows (duplicates task navigation), and
moving or restoring an already linked task (changes the server's result).
New capture loads and merges only the canonical task. Existing-link feedback
states that placement is unchanged; activating View task reads that exact task
without applying a destination. A known trashed task offers **View Trash** in
the existing Trash route and is never inserted or restored automatically.

The action is available by keyboard, pointer and touch. Opening details gives
its existing Close/Back control focus. Opening successfully dismisses its
notification so it cannot cover the details footer; closing returns to the
current source tab or the collapsed rail's existing Braindump control. A successful read releases notification focus before opening
details, allowing Sonner's prior-focus restoration to finish before the dialog
applies initial focus. Failed reads keep action focus for recovery. Feedback never steals focus after
capture. Source/filter switching does not invalidate a confirmed task ID;
owner changes, disablement and unmount invalidate callbacks and dismiss owned
notifications. Concurrent results retain every canonical merge but the most
recent result owns feedback. Repeated activation while its read is pending
starts only one read; stale owner/read responses cannot open or merge a task.

Loading retains the action with explanatory text. A failed or mismatched read
shows bounded recovery text and allows another read of the exact confirmed
task, never another POST/capture. Read-only permits viewing; offline failure
uses the same read recovery. Empty/unconfigured source lists do not imply the
task disappeared. No new optimistic mutation, destructive action, rollback,
provider write, wire contract or permission is introduced. Existing shared
notification styles and reduced-motion behavior remain authoritative. Composed
host verification exposed a Tasks metadata callback that changed on every
render and restarted live detail-section reads. Stabilize that callback so
each section settles; retain its canonical state updates and verify ordinary
task details as well as the new action.

Verification covers new/existing/trashed outcomes, exact-task identity,
concurrent and late responses, owner/disable/unmount guards, read failure and
retry without capture, duplicate activation, source switching, callback focus
return, both actual hosts, keyboard details closure and 375 px touch. Browser
fixtures retain explicit API allowlists; provider/MCP capture, GitHub/Gmail,
ordinary details and local lifecycle regression gates remain required.

Local verification passes 14 feedback-hook, 31 capture-hook and 43 actual-host
DOM cases, plus 55 isolated real-host browser cases across Chromium/WebKit
desktop and Chromium 375 px touch. Keyboard opening/Close focus/Escape return,
source switching, read recovery, existing and trashed associations, and the
existing native drag journey are covered. Desktop/mobile screenshots were
inspected after successful-opening notification dismissal. Sixteen reused
notification/details Storybook interaction/accessibility cases and eight
production mock capture/details/accessibility regressions pass. Root checks
pass with 1,896 app tests and 59 service-dependent skips; all three builds, the
final app rebuild, and the 52-migration/schema check pass. This verifies local
composition, not provider consent, a configured live workspace or enablement.

### Retained Linear source read refinement (2026-10-09)

This LIN-07 refinement lets an owner inspect the retained issue/project source
of a canonical task in existing task details. It adds zero standard planning,
capture or completion steps. Source title, kind, identifier, workspace,
independently authorized account labels, relationship and capture/confirmation
times remain context; none changes task Status, duration, due date or content.

Revalidated pattern evidence is the accepted GitHub/Gmail task-details source
section and TaskOriginLink stories, including safe/unavailable links, narrow
width and keyboard focus. ADR 0052, provider-neutral UI guidance and the original
Linear research already accept exact source identity and local task ownership.
The existing v2 source route/MCP reader supports bounded retained Linear and
Gmail metadata independently of capture rollout. This is the exact established
source-return pattern; another external workflow comparison would not change
its insertion point. Brand/UI guidance confirms Stone light/dark surfaces,
Figtree, existing neutral Layers glyph and 44 px narrow link targets. Local
product and synthetic details evidence remains available; configured live
Linear access remains unavailable.

Choose one lazy exact-task v2 read in live task details and a separate shared
Linear source-link primitive. Preserve legacy GitHub/Gmail rendering. Reject
widening frozen TaskDTO v1 origin or the offline replica, loading source data
for every task card, and adding another destination. Retained provenance stays
readable when capture is disabled or an account is disconnected; only current,
connected, available server projections expose an active validated source URL.
A project stays one planning task, with a project source kind and no imported
children. A changed local task title does not replace the retained source title.

Source loading never blocks task editing and takes no focus. Empty results
continue to add no provider section. The composed read-failure journey also
revalidates pointer activation of View task in WebKit: finish the existing
notification focus handoff before mounting details, including browsers that do
not focus a clicked button. This keeps Close/Back initial focus authoritative.
Loading/error/retry occupy the existing secondary source area; errors are
bounded and retry performs only GET. Exact
task/owner changes abort and invalidate old reads before they can display data.
Read-only and trashed tasks may read provenance and open an available source;
this read slice has no mutation or destructive action. Offline retains any
already loaded text while disabling its external link; a never-loaded source
requires going online rather than inventing an empty or available state. No
new offline persistence or account cache is introduced.

Keyboard and touch open the explicit source link in a separate tab. Closing
existing details retains its established task/capture focus return. Source
text wraps at 375 px and 200% zoom; connection/availability use text rather than
color. Reduced motion requires no extra behavior because this primitive does
not animate. Unavailable metadata states Source link unavailable and explains
recovery through existing Integrations; it never substitutes a guessed URL.
There is no optimistic task mutation, rollback, provider write, grant upgrade
or automatic relink. Unlink/Undo remains a separate subsequent composition of
the existing v2 local detach capability and accepted source confirmation/Undo
pattern; this reader does not dispatch it.

Verify shared link variants and accessibility before composing the feature:
issue/project, created-from/attached, multiple/no account labels, connected,
disconnected/unavailable, unsafe URL, narrow/dark/reduced-motion and keyboard.
Then verify strict v2 mixed-provider parsing, exact task identity, bounded
failure/retry, loading/empty/offline/read-only/Trash, owner/task/unmount and late
responses, both actual hosts, retained sources after completion/movement,
Chromium/WebKit desktop and 375 px touch, legacy GitHub/Gmail source behavior,
ordinary editing, browser/MCP read parity and relevant root gates. Synthetic
projection evidence does not certify provider consent or runtime registration.

Implementation verification (2026-10-09): the shared source display passed its
initial ten interaction/accessibility stories before composition, with an
eleventh covering disconnected-and-offline recovery copy afterward. All 583
Storybook cases pass. The focused reader, browser/MCP output parity, actual
Planner/Tasks, task-inspector and feedback suite passes 126 cases. Sixty-five
isolated real-host Chromium/WebKit desktop and Chromium 375 px touch journeys
pass with zero retries/skips, including issue/project provenance, exact source
read retry, capture-disabled/read-only context and actual Trash details without
restore. Desktop, real dark-token and mobile screenshots were inspected.

The composed journey exposed a WebKit pointer notification focus handoff, now
completed before details mount. Fixtures now supply the real server-page owner
prop and honor unscheduled/Trash reads and the dark token attribute. An existing
wrong-account reconnect prototype story now waits for its scheduled focus
restoration rather than asserting before the animation frame. Eight production
mock capture/details/accessibility regressions pass; both Linear gates remain
off. Root checks pass (1,945 app tests, 59 conditional integration skips), all
three builds pass, and the 52-migration/schema check passes. Database adapters
and versioned source-read/MCP semantics are unchanged. Unlink with Undo,
outbound-created exclusion, configured-host certification and live provider
conformance remain required; this slice does not register or enable Linear.

### Local detach transport refinement (2026-10-09)

**Outcome and frequency.** LIN-07 needs a trustworthy browser adapter for the
existing v2 local source detach before its occasional task-detail Unlink/Undo
journey is composed. This slice has no visible control, focus transition,
planning step or navigation change. It never changes the Linear issue/project.

**Revalidated evidence.** The retained-source detail refinement above and the
accepted [ADR 0052](../adr/0052-linear-work-sources-and-reviewed-issue-creation.md)
remain the exact pattern. Current `TaskInspector` confirms source removal;
`planner-client.tsx` and `tasks-client.tsx` hold the existing GitHub/Gmail
5-second Undo notification and delay dispatch for 5.5 seconds. Those handlers
remove only the association and reconcile after commit. Their legacy DELETE
adapter has no versioned result validation. The existing generic v2 route,
application/MCP schemas and database transaction already enforce trusted owner,
writable entitlement, exact link/task/version, request digest and receipt.
An identical committed intent returns its original result; another intent cannot
reuse that receipt. New account access or provider capture eligibility is not
needed for a local detach. The database increments the canonical task version,
so later UI composition must reconcile through the existing task update path.
Brand, logo, Figtree, Stone tokens, Base UI, source display and notification
primitives stay applicable. No additional competitor research changes this
narrow extension of the accepted source-confirmation/Undo pattern. The preceding
real-host desktop/mobile inspection covers source reading; this transport-only
slice does not claim that the unfinished visible Unlink journey has been run.

**Options and decision.** Reusing the legacy endpoint would bypass Linear's
accepted generic source authority. A raw DELETE with any successful status would
allow wrong-task, wrong-link or malformed acknowledgements. Re-fetching only the
source after a lost response is insufficient: a still-present link does not prove
that an in-flight DELETE cannot commit later. Use only the existing v2 endpoint
with its exact strict input/output contract. Copy and freeze the reviewed intent
before dispatch. Retry, when offered by the later controller, replays that same
task/link/version/idempotency key rather than manufacturing another mutation.
No transport retry or provider request happens automatically.

**State and data contract.** Validate UUIDs, positive 32-bit link version and
allowed keys before network I/O; never send an owner or provider field. One
uncached same-origin DELETE has a bounded deadline and bounded JSON response.
Accept only the route's final 200 acknowledgement with exact task/link identity
and `detached: true`. A malformed, redirected, incomplete, oversized, wrong
identity, lost or timed-out response is unknown, even if the server may have
committed. Error messages expose only bounded local copy, status and a bounded
numeric rate-limit hint, never response content or the request. Distinguish a
known rejection of this attempt from unknown outcome; a rejection on a later
replay cannot prove that an earlier unknown attempt failed. Preserve that
uncertainty in the eventual operation controller until an exact acknowledgement
or authoritative reconciliation settles it. Aborting a dispatched request is
not Undo. Keep that cancellation API out of this mutation adapter; Undo belongs
before dispatch in the later controller. Read-only/offline/Trash controls,
optimistic source-only rollback, navigation lifetime and focus return must be
verified in that subsequent UI composition, with no restoration of old task
notes or whole-task snapshots.

**Verification.** Compare the browser schemas with the public application/MCP
schemas for valid and invalid input/output; verify exact URL/method/body,
unchanged intent replay, no request before validation, no automatic retry,
strict final status/content/identity, bounded streaming/UTF-8/deadline failures
and safe errors. Retain existing source-read and legacy unlink tests. Run root
format/lint/typecheck/unit/architecture/environment/MCP/recovery checks, relevant
builds and CI before merging. No migration, registry, environment, dependency,
deployment enablement or public capability change is required. Existing
responsive/keyboard/touch/reduced-motion behavior has zero delta in this slice;
visible confirmation/Undo whole-journey evidence remains required for LIN-07.

Completed transport evidence: 117 focused cases cover the new detach adapter
(77 cases), retained-source reader contract and legacy unlink timer. Full root
checks pass with 2,022 app tests and 59 conditional integration skips; all three
builds and the 52-migration/schema check pass. No feature UI uses the adapter yet,
so these checks do not claim confirmation/Undo or live-provider certification.

### Local Linear Unlink and Undo composition (2026-10-09)

**Outcome, frequency and baseline.** An owner occasionally removes a retained
Linear association while keeping the canonical task and provider resource.
The existing task-details source area is the insertion point. GitHub/Gmail
already use **Unlink → Unlink task**, followed by five-second Undo, with a
5.5-second delayed local DELETE. Keep linked/Escape returns to Unlink; removal
focuses the task completion control when the source trigger disappears.
Accepted source/notification research and ADR 0052 cover this exact pattern.
The preceding desktop/WebKit/375 px source-detail verification remains the
baseline; the existing source confirmation, notification interaction/a11y
stories and current host handlers were revalidated on 2026-10-09. No additional
external workflow research changes this narrow extension. Ordinary planning,
capture, editing and completion gain zero steps. The occasional new Linear
unlink uses the same two actions after opening details, with optional Undo.

**Options and decision.** Reuse the existing source-area Button, alertdialog and
notification rather than adding a menu destination or integration-management
step. Immediate detach followed by a new server relink is rejected: Undo must
cancel undispatched work, not create unsupported relinking authority. A timer
inside the reader would lose recovery when details close. Use a bounded,
transient browser coordinator keyed by owner/task/link for the original immutable
intent and operation phase. It contains no task snapshot, title/notes, tokens,
provider body or persistent replica state. In-app route changes preserve the
queued intent and Undo; another matching reader can apply its source-only
overlay. Notification copy need not retain a private task title. Observed owner
changes cancel undispatched work and prevent older feedback from appearing to
the new owner. A full document reload loses undispatched JavaScript work, as
with existing Undo; a new exact source read is authoritative and never dispatches
an automatic replacement unlink. No new account flow or navigation block is
introduced.

**States, authority and rollback.** Enable Unlink only for a freshly checked
source in an online writable active-task detail. Capture rollout and account
availability do not gate this local operation: a disconnected source can still
be removed. Read-only, offline, loading/error and Trash states keep text and
provide no mutation. Confirm removes only source presentation and offers Undo
before the timer dispatches. Closing details or changing ordinary routes does
not undo the confirmed intent. A known offline transition before dispatch
cancels queued work and restores the source with bounded explanatory feedback;
once dispatched, network loss is unknown and never claims successful Undo.
Current server owner, entitlement, exact link version and idempotency receipt
remain authoritative. New-owner callbacks, disposed readers and late requests
cannot paint old source data or move focus.

The coordinator single-flights one original intent per link. A known initial
rejection restores only source presentation and reloads current source authority;
a changed link/version needs fresh review. Unknown result keeps a bounded
**Unlink result not confirmed** state and an explicit original-intent retry,
with Open/Unlink disabled while unsettled. Later rejection cannot clear earlier
uncertainty. Retry replays the identical task/link/version/key and never issues
provider requests or auto-retries. An authoritative read showing that exact
association absent settles local source removal; a still-present link alone
cannot prove an in-flight mutation failed. A different newer link is not hidden
or mutated by the old intent. Known commit requests canonical task-version and
host/panel revalidation using the existing owner-scoped task path. Failure of
that follow-up read never re-dispatches a confirmed DELETE. Source rollback and
Undo never restore an old title, notes, placement or whole-task snapshot.

The current capture hook suppresses captured row IDs for the lifetime of its
owner scope, including after a query retry. Retain each suppressed row's exact
task/link result instead. Confirmed detach releases only matching task/link
suppression and requests an authoritative browse refresh; it never exposes a
different newer association or clears another pending capture. Queued Undo and
unknown/failed detach do not release the source row. Cover this regression with
hook and composed-host tests before claiming that unlink makes work available.

**Responsive and focus contract.** Use paired Stone tokens, Figtree, existing
icons/radii and Base UI; no brand or public primitive change is needed. Unlink,
Keep linked, confirm, Undo and retry have 44 px narrow targets and wrapped copy.
Keyboard/touch use the same actions. Keep linked and nested Escape return to
the source trigger without closing task details. Confirm returns to the existing
completion control after the removed trigger; Undo can focus the restored Unlink
only while the same owner/task details remain open. Background completion,
retry/reconciliation and late callbacks never take focus. Source error states
remain secondary to editable task fields. Existing reduced-motion dialog/toast
behavior applies without introducing animation.

**Whole-journey verification.** Cover delayed dispatch, pre-dispatch Undo,
single-flight/independent links, close/reopen and same-owner route lifetime,
owner changes, offline/read-only/Trash and disconnected/capture-disabled states.
Test known rejection, lost/malformed acknowledgements, exact-intent retry,
authoritative absence, late reads, task-version reconciliation and notes edited
during pending source work. Exercise actual Planner/Tasks with Chromium and
WebKit, keyboard/pointer, 375 px touch, nested Escape and focus return; inspect
narrow light/dark/reduced-motion layouts and accessibility. Re-run ordinary
capture/details and legacy source unlink regression coverage plus relevant root
checks/builds. The existing versioned browser/MCP detach remains unchanged;
no schema, capability, dependency, environment or deployment enablement is part
of this composition. LIN-07 cannot close until this journey and its remaining
outbound/lifecycle criteria are verified.

### Local Unlink verification (2026-10-09)

The composed source action uses the existing confirmation and notification.
Undo restores only the exact source and returns focus after the toaster's
synchronous prior-focus handler; another queued source does not receive that
focus. Source text and actions stay secondary to editable task fields. Both
hosts retain the original request across ordinary details/route lifetimes,
revalidate canonical data and release only the matching captured-row ledger
entry after confirmed detach. A failed follow-up read never repeats DELETE.

Verification includes 31 coordinator, 17 local-reader interaction and 47 actual
Planner/Tasks DOM cases, plus the existing strict detach and source-read
contracts. All 100 Chromium/WebKit desktop journeys and all three 375 px touch
journeys pass, including nested Escape/Keep linked focus, Undo and edited notes,
same-owner host replacement, unknown original-intent replay, rejection,
disconnect/capture disabled, offline cancellation, read-only and Trash. Axe
checks cover the confirmation; dark/reduced-motion/narrow screenshots were
inspected. A Planner notes update after removal uses the reconciled task
version. The mobile Tasks source rail remains hidden: its retained-source action
is reached through the existing mobile task-details control, with no added
navigation step.

The isolated native harness uses synthetic HTTP responses and canonical route
props, and its offline replica has no production authentication binding.
Reconnect storage warnings from that synthetic setup are not live replica
certification. Root checks pass with 2,085 app cases and 59 conditional
integration skips; all three builds pass. The reused shared primitive
Storybook gate passes 583 cases from its unchanged cached inputs. These checks
do not certify Linear OAuth, targeted outbound permission or a live workspace,
and do not satisfy the separate outbound-created/lifecycle and rollout gates.

### Remaining implementation verification

The additive Available work v3 read contract keeps one provider per request.
GitHub retains its v2 row and refinement semantics; Linear rows carry workspace,
team, optional project and parent context, normalized provider status, verified
account relationships, source dates and explicitly named estimate points.
Workspace/team/project/status/relationship/sub-issue filters and bounded search
reuse the existing panel refinements. Projects remain one planning item. The
default is active unlinked work, including Triage and Backlog; completed,
canceled, archived and unknown states require an explicit broader refinement.

Linear pagination reads stored complete snapshots rather than making a provider
request on each Load more. Its ten-minute signed cursor binds the owner, exact
refinements and current account/scope/grant snapshot. Changed authority or a
refresh requires an explicit reload; no mixed snapshot is silently appended.
Independent accounts deduplicate exact resources. Current-scope stale, paused,
degraded or expired metadata remains readable until maintenance removes it,
with no capture handle or active source link. Removed scope, revoked authority,
disconnected accounts and tombstoned resources cannot authorize discovery.
Fresh rows receive a ten-minute, owner-bound, purpose-separated signed capture
handle over local resource/account and observation/grant/scope versions. Titles,
URLs, filter IDs and displayed context cannot substitute for capture authority.

This API slice adds zero entry/selection/confirmation/focus steps and no shared
UI or animation. LIN-06 will compose it into the existing responsive, keyboard
and touch panel; its loading, empty, stale, account recovery, read-only and
reload states must follow the accepted baseline. Read-only owners can browse;
task capture remains a separate writable capability. Bounded owner-scoped
facets include explicit truncation indicators so unavailable search choices are
not presented as a complete workspace catalog. Literal facet search can retrieve
observed choices outside the initial hundred without fetching a provider catalog. Rollback removes only the new
callers and leaves old GitHub contracts and retained sources intact.

Verification covers browser/MCP contract parity, strict provider-specific
filters, owner isolation, signed-cursor/handle tampering, expiry and rotation,
current scope/grant/permission/pause/deletion fences, exact cross-account
deduplication, linked items including Trash, stable keyset paging, points and
project timeframe preservation, and bounded facet output. Provider polling and
live conformance remain separate work; synthetic reads cannot enable Linear.

The capture implementation extends the same Add/Add to/valid-drop journey with
no additional confirmation or navigation. A new versioned browser/MCP capture
contract accepts an owner-bound signed observation handle and a canonical
destination, rather than source title, URL or provider payload. GitHub retains
its existing writer and public contracts. Linear issues and projects use the
generic source authority and one task each. Source points, status, priority and
dates remain context; ordinary capture starts with canonical local defaults.
Explicit Quick Add fields may use the already accepted task draft controls.
Unsupported property combinations reject rather than silently changing intent.

Capture first checks the exact resource through the bounded read adapter under
the reviewed account/workspace/viewer, scope/grant and fetch lease. It rechecks
authority before provider I/O and again inside the commit. A complete single
resource confirmation updates only that exact observation; it cannot mark the
rest of a snapshot absent. The transaction takes the existing connection locks
before the task-owner lock and commits fresh minimal source metadata, task,
organization/placement/anchors, link, task revision/change record and capture
receipt together. An additive dedicated receipt keeps only the request digest
and local resource/task/link result; it does not widen Gmail detach receipts or
retain draft/provider content. Owner-scoped foreign keys and exact resource
uniqueness remain database-enforced. No migration runs against shared data
outside the serialized release policy.

The existing task for an exact resource wins across accounts and concurrent
requests, including completion and Trash. It is neither moved nor restored by
another Add. A successful replay of the same committed request returns that
original local result without another provider request or task mutation, even
after source access changes; a changed request cannot reuse its receipt key.
An expired or invalid handle without a matching committed receipt rejects.
New capture still needs current writable entitlement, rollout, registration,
owner/account/scope/grant/observation versions and accessible selected metadata.
Missing/private/changed/partial provider responses cannot create a fallback
task. Canceled or invalid desktop drops never call this capability. Keyboard
and touch invoke the identical use case through Add/Add to.

The panel preserves the row and its focus after rejection and rolls back
optimistic presentation. Successful new capture removes the row and announces
the requested destination; deduplication announces the existing task without
claiming a move. Task details and the retained-source v2 collection carry the
source-return and unavailable state. Local detach, Undo and permanent deletion
never mutate Linear; unavailable or already claimed associations must not be
implicitly reassigned. LIN-06/LIN-07 rendered verification covers desktop and
375 px, touch/keyboard alternatives, drag cancel/invalid targets, loading,
read-only, independent row pending/error, focus after removal and reload.
Transaction and browser/MCP fixtures additionally cover owner/foreign-anchor,
entitlement/scope/grant/lease/deletion changes, rollback, concurrent exact
deduplication, receipt replay, notes/minutes/date defaults, points/timeframes,
task lifecycle and unchanged GitHub/Gmail paths. Rollback disables new capture
callers while preserving canonical tasks and retained source information.

The inert LIN-07 database writer now implements that atomic capture boundary.
It requires a fresh exact provider projection, a current discovery lease and a
server assertion for owner entitlement and rollout. The versioned browser/MCP
capture use case now calls it after bounded exact refetch. Minimal receipts use
existing owned-link/resource foreign keys and a
task foreign key, with explicit owner and exact-association checks in the writer
and receipt reader. It creates only a new task or returns the existing owned
association, including Trash. The expand-only receipt migration adds no
constraints or indexes to existing tables. Deterministic PostgreSQL fixtures
exercise both resource kinds, canonical drafts and anchored placement,
cross-account concurrency, exact retry, account purge, owner/task deletion,
changed authority and expiry during insertion. The rendered panel/drag journey
remains pending and is not certified by these internal tests.

The additive `work_sources.items.create_task_v2` accepts GitHub's existing local
item authority or a Linear signed capture handle, while preserving frozen
GitHub v1/v2 and Gmail contracts. Browser and MCP call the same owner-scoped
application mutation; raw source IDs/URLs, incompatible destination fields,
foreign owners/anchors, missing scopes and read-only access reject. Each
capture checks current authority before and after the exact provider metadata
read, and the writer repeats it at commit. A missing/private or partial provider
response creates no fallback task. Failure releases only its own discovery
claim; provider-wide permission/rate failures retain bounded health/backoff.
Committed receipt replay needs neither provider access nor handle/key/rollout
authority, while still requiring writable entitlement. A new request for an
already linked resource returns the existing task, including Trash, without a
move or restore. Output names the requested destination as intent.

Capture deadlines are minted from PostgreSQL's clock and enforced there again
before final commit; bounded verifier clock skew never extends that deadline.
Deterministic real browser/MCP PostgreSQL fixtures cover both resource kinds,
defaults versus source points/dates/priority, explicit Quick Add, source-detail
parity, exact retries, changed requests, disconnect, Trash, foreign anchors,
scopes, authority changes before/after refetch, partial/missing responses,
discovery coalescing and read-only entitlement. The runtime registry remains
unregistered and both rollout gates remain off. These fixtures establish
adapter/database behavior, not live Linear conformance or rendered drag/drop.

Adapter validation (2026-10-09): `pnpm check`, `pnpm db:check` and `pnpm build`
pass. Sequential disposable PostgreSQL runs pass 138 database cases across
capture/resolution/browse/source/GitHub/Gmail suites and 25 real adapter cases
across capture/browse/observation. CI runs the new database resolution and
browser/MCP capture suites explicitly. No live provider credentials or customer
workspace data are used.

The internal refresh adapter now joins the bounded issue/project read session
to that transaction. Synthetic provider-to-PostgreSQL cases cover complete
commit, partial GraphQL errors preserving the prior snapshot, independent
coordinator coalescing, workspace renames preserving resource and scope identity,
and healthy confirmation with a persisted quota reset.
Service fixtures cover owner/account isolation, registry/rollout/pause/scope/
grant/deletion changes during pagination, safe failure state, bounded backoff
and lease deadlines. The runtime registry still excludes Linear, and no public
route, MCP tool or job invokes the adapter. There is no new user-facing step;
rendered discovery/capture and reviewed publication remain the next journey implementation.

The retained-source API extends the already accepted task-detail provenance
pattern through additive browser/MCP v2 reads and detach. It adds no entry,
navigation, confirmation, animation, focus transition or planning step. UI
composition remains LIN-06/LIN-07. A lost source keeps its local title and kind
and reports unavailable without an active backlink; an independently valid
account can preserve availability. Read-only owners may read provenance, while
detach retains the canonical writable gate. Keyboard, touch and viewport
behavior remain with the existing task detail until that UI composition ships.
API and disposable database checks cover owner isolation, exact identity,
stale/expired/changed scope and grants, unavailable links, local detach/replay,
completion/Trash and unchanged Gmail v1/GitHub authority. Rollback removes the
additive v2 callers and leaves retained links intact.

Each child PR reports its focused evidence and relevant root gates. Register
new/versioned browser and MCP contracts together; run `pnpm mcp:check` on every
capability or package-boundary change. Persistence changes need reviewed
expand-only migrations, rolling-deployment fixtures and disposable database
integration tests. No manual production migration or deployment enablement is
part of acceptance.

1. **Contract and identity:** reject forged principals, cross-owner/account,
   workspace/resource kinds, unsafe URLs, unknown fields, stale scopes/reviews,
   missing entitlements, and silent v1 contract widening. Prove same UUID across
   rename/team move and multiple authorized accounts with exact deduplication.
2. **Connection and reads:** prove owner-bound PKCE state consumption, exact
   subject/workspace reconnect, refresh rotation/races/lost response, revoked
   permission, bounded fields/pages/budgets, partial errors, disabled/private
   team/project access and authoritative reconciliation.
3. **Inbound whole journey:** setup → selected issue/sub-issue/project → Add,
   Add to…, valid drag → task at exact destination/order → reload → source link.
   Test concurrent/repeated capture, invalid/canceled drop, status/date/points
   mapping, search/refinements/Load more, and project one-task meaning.
4. **Outbound whole journey:** existing task → permission when needed → review
   exact destination/content → cancel or confirm → acknowledged exact issue →
   retained source. Test task-version change, account mismatch, denied targeted
   scope, duplicate confirmations, timeout before/after dispatch, process crash,
   receipt-write failure, local-link failure, and reload recovery. An isolated
   live OAuth `issues:create` grant must prove the chosen publication identity
   and recovery protocol before creation is enabled.
5. **Presentation:** colocated Storybook interaction/a11y checks and rendered
   desktop/light/dark, 375 px, 200% zoom, keyboard, touch alternatives, screen
   reader labels, high contrast and reduced-motion evidence. Verify closing,
   focus return, source-switch and row-removal announcements at each state.
6. **Lifecycle/regressions:** complete/edit/move/Trash/restore/unlink/disconnect,
   permission loss, owner deletion, retention, read/create kill switches and
   unknown receipt recovery. Repeat existing Planner/Tasks/Braindump capture,
   Calendar constraints, GitHub v1/v2, Gmail capture/draft, source reads and
   offline protocol fixtures with one e2e worker and clean mock storage.
7. **Certification:** LIN-12 records exact deployed SHA, isolated account,
   provider acknowledgement, permission/identity/schema evidence, content-free
   telemetry, cleanup, and independent rollback. Deterministic mocks or green CI
   do not replace provider conformance or production enablement evidence.

### Linear account-deletion cleanup UX impact (2026-10-09)

**Outcome and frequency.** An owner who explicitly deletes their Uredan account
can complete that infrequent destructive action after capturing a Linear issue
or project, including a source they subsequently unlinked. Linear objects are
never deleted. This is a narrow repair of the account-cleanup contract accepted
in ADR 0052, not a new workflow or provider release.

**Existing journey and evidence.** Settings already presents Delete account,
the existing confirmation and pending/error state. The authenticated account
DELETE validates the owner/session, cancels renewable billing, obtains the
owner deletion fence, and invokes Linear cleanup before removing the Neon
identity. The cleanup transaction removes connections and resources, but an
active or detached task source has a restrictive resource foreign key and can
prevent that cleanup. Existing credential tests purge only an uncaptured
account; capture tests remove the profile directly and do not exercise this
pre-identity cleanup. Revalidate the exact accepted account-deletion pattern
in ADR 0052 and the existing Settings/route implementation; another product's
deletion UI would not change this database ordering. Local mock account DELETE
returns immediately without this database path, so a rendered mock journey
cannot prove the repair. Use an isolated, synthetic PostgreSQL database instead.

**Options and decision.** Delete this owner's Linear source links before its
Linear resources, under the existing transaction and owner advisory lock.
Minimal capture receipts cascade with the links. Reject deleting canonical
tasks early: it bypasses the existing identity-deletion sequence and could
erase unrelated planning data if later cleanup fails. Reject weakening the
restrictive resource foreign key: ordinary retention or disconnect must not
silently remove links and their recovery evidence. Do not apply this account
purge to ordinary connection disconnect or observation expiry.

**Steps, states and data authority.** Keep Settings → Delete my account → Delete permanently and the same
cancellation, completion and focus behavior; the step-count delta is zero.
Existing pending/disabled/error and destructive confirmation states apply.
The client clears its replica before DELETE and retains its existing failure
recovery message and online restoration path; this fix adds no client rollback.
Read-only entitlement does not prevent explicit account administration. Local
purge failure still stops identity deletion, clears the deletion claim through
the existing route, and exposes the existing bounded error. The transaction
must roll back removed credentials, observations, links and receipts together.
Successful local cleanup can proceed after unconfirmed remote revocation,
including disabled rollout or unavailable credential keys. A retry is
idempotent. Keep canonical task fields, another owner's Linear state, and this
owner's other provider state intact until their own cleanup stage. Server
ownership, billing cancellation and identity deletion remain authoritative.

**Design and input modes.** The brand guide, UI guide, logo, tokens, Base UI
primitives and shared stories remain applicable. No surface, layout, animation,
keyboard/touch control, focus transition or viewport behavior changes; desktop,
375 px, reduced motion and offline presentation retain the existing Settings
contract. There is no source-level Undo for explicit account deletion.

**Whole-journey verification plan.** Reproduce the restrictive-FK failure with
real issue/project capture and minimal receipts. Prove cleanup for active and
detached links, owner/provider isolation, canonical task preservation and repeat
purge. Inject a resource-delete failure and prove the whole transaction rolls
back. Re-run account route and Linear service tests for billing/fence ordering,
lost keys, default-off cleanup, local failure before identity deletion and
best-effort remote revocation. Run relevant repository gates and actual PR CI.
Scheduled retention/reconciliation and live-provider certification remain
separate LIN-11/LIN-12 requirements.

**Focused verification evidence.** Six real PostgreSQL capture cases reproduced
the restrictive resource-FK failure before the ordering change. After the fix,
89 capture/credential/source cases pass, including issue/project cleanup in
active, detached, Trash and disconnected states. Canonical tasks, change
records, organization and Trash entries remain identical; another owner's
Linear resource/link and this owner's Gmail resource/link survive. Repeated
purge succeeds. A provider-resource delete trigger injects a known database
failure after link deletion; credentials, observations, metadata, source links
and minimal capture receipts roll back to the original records. Thirty-one
account-route, Linear-service and disabled-billing checks pass, including local
purge before best-effort revoke with both Linear gates off and no remote work
after a failed local purge. These synthetic checks do not certify live OAuth,
provider deletion/revocation or scheduled retention.

The complete seven-file Linear PostgreSQL suite passes all 162 cases. Full root
checks pass with 2,086 app tests and 59 conditional integration skips, all three
builds pass (two reused unchanged build inputs), and the 52-migration/schema
check passes. No schema, public capability, shared UI or environment change is
required for this cleanup ordering repair.

### Expired unlinked Linear data UX impact (2026-10-09)

**Outcome and frequency.** Maintenance removes expired unlinked provider
observations after the accepted seven-day retention period. Owners continue to
plan with their canonical tasks and retained sources. This is an internal,
eventual cleanup of ADR 0052's existing expiry contract, not a new entry step,
provider permission or rollout. The first slice is an inert database port;
scheduled invocation and reconciliation require separate implementation.

**Existing journey and current pattern evidence.** Available work already
renders expired observations as stale and cannot issue a capture handle for
them. Its existing loading, retry, empty and refinements states apply when
cleanup removes those unlinked rows. The owner/task source reader validates
minimal metadata and infers connection state from retained observation
authority. Removing linked observations would incorrectly label a still
connected source disconnected; leave those observations and minimal metadata
intact, including completed tasks and Trash. Ordinary disconnect already
cascades connection-scoped observations while keeping local links and minimal
capture receipts. Revalidate these exact accepted Uredan states, ADR 0052 and
the Linear browse/source PostgreSQL tests; another product's expiry interface
would not change this internal cleanup decision. The local mock product does
not execute stored provider retention, so rendered mocks cannot prove expiry.

**Options and decision.** Purge only this owner's expired, unlinked per-account
observations in bounded batches. Separately remove expired minimal source
metadata only when there are no observations at all and no active source link
for the resource. Checking every remaining observation prevents metadata's
cascading FK from bypassing the batch bound or erasing a fresh account's data.
Reject resource deletion: it can remove capture recovery evidence through
cascades or violate a detached source's restrictive FK. Keep immutable resource
identity, all active/detached links and minimal capture receipts; no task,
publication state or provider resource is changed. Reject global/unbounded
deletes and freshness assumptions based on one account alone.

Ten-minute capture handles and read cursors can straddle the seven-day expiry.
Keep an eleven-minute purge grace after observation expiry (and after the same
seven-day metadata age) so deleting and recreating an observation cannot reuse
its version while a pre-expiry authority handle is still live. The existing
seven-day stale/capture fence is immediate; this grace delays only eventual
physical removal. A fresh confirmation before cleanup renews the existing
version. A fresh confirmation after cleanup retains the same immutable resource
identity but cannot revive an expired handle.

**Steps, states, authority and rollback.** The step-count delta is zero: browse,
refine, Add/Add to/drag and task details retain their existing controls and
focus. A removed unlinked row can reappear only after a fresh complete provider
confirmation; it does not automatically capture or relink a task. Metadata
expiry after local unlink does not erase the canonical task or an earlier
capture receipt. A fresh observation through another account preserves shared
metadata. Use explicit validated owner predicates, the database clock and the
existing owner lock order (31, then 19); skip a busy or deleting owner. Recheck
expiry and associations in deletion predicates and commit both batches
transactionally. A database failure rolls the cleanup back. Cleanup needs no
provider credential and can run with capture/create gates off; it never expires
an uncertain operation into new publication authority.

**Design and input modes.** Brand/UI guidance, tokens, logos and existing shared
primitives/stories remain applicable. No responsive layout, keyboard/touch
action, focus transition or motion changes. Existing empty, loading, error,
read-only, offline and 375 px presentation applies; the inert port has no new
client-facing state or destructive control. Retained source information remains
readable and disabled according to the existing availability contract.

**Whole-journey verification plan.** Real PostgreSQL tests cover issue/project
expiry and authority grace, fresh observations, cross-owner/provider isolation, independent account
freshness, active/completed/Trash protection, unlink/disconnect receipt
preservation, bounded multi-call cleanup, busy/deletion skips, refresh versus
cleanup and transactional rollback. Re-read browser/MCP backing repositories
to prove expired unlinked rows disappear without a canonical task mutation and
linked provenance remains readable. Verify capture replay after rich metadata
removal. Run package-boundary/MCP, schema, root checks and actual PR CI before
merge. This does not certify scheduled freshness, provider lifecycle changes,
live OAuth or outbound recovery.

**Focused retention verification (2026-10-09).** All 180 cases in the seven-file
Linear PostgreSQL suite pass, including 18 new retention cases. They prove
issue/project stale-to-empty reads and stable identity after fresh confirmation;
one- and ten-minute grace, eleven-minute purge, renewed observation versions
and rejection of the old binding; fresh shared-account preservation; batch
limits without metadata-cascade overreach; active/completed/Trash provenance;
owner/provider isolation; both busy owner locks; deletion-fence expiry;
transactional rollback after metadata-delete failure; malformed owner/batch
rejection; and original receipt replay after unlink, with or without account
disconnect, after rich metadata removal. Canonical task rows and detached source
state remain unchanged. These checks covered the original inert port before
the scheduled invocation described below.

### Scheduled Linear retention UX impact (2026-10-09)

**User outcome and frequency.** Expired OAuth secrets and unused provider
projections are removed without an owner action, including while Linear is
unregistered, disabled or its credential keys are unavailable. This implements
ADR 0052 retention; it does not authorize provider polling or publication.
Ordinary setup, browsing, capture, planning and completion retain a zero-step
delta. Public OAuth expiry and the accepted source-retention research above
remain applicable; a second product comparison would not change this internal
maintenance pattern.

**Existing journey and regression surface.** Trace the accepted ten-minute,
single-use OAuth handoff and callback/result replay, the owner-locked
observation/capture writer, seven-day freshness fence plus eleven-minute
physical-purge grace, retained links/receipts, account-deletion fence and
existing authenticated Vercel Cron pattern. Valid handoffs, credential refresh,
shared-account observations, active/completed/Trash sources, unlink receipt
replay, canonical task edits and account cleanup must remain intact. No layout
or input interaction is added; mock UI cannot prove database retention.

**Options and decision.** A global oldest-owner list can repeatedly select busy
owners and starve others. A hash/time rotation has no durable progress or
recoverable claim. Use an additive owner-scoped maintenance queue: bounded due
owner discovery, oldest-attempt-first claims, expiring per-owner leases,
compare-and-set completion and independent owner transactions. Busy/deleting
owners rotate behind other queued work; a crashed worker becomes claimable
after its lease. Queue ownership cascades on identity deletion and explicit
Linear account-data purge clears it. No provider authority or task lifecycle
state is stored in the queue.

**Contract and states.** The internal route validates CRON_SECRET before
constructing a dedicated trusted operation principal. Browser/MCP user
principals and client owner/limit input cannot invoke retention. Four owner
claims per run, 100 rows per content category per owner, finite SQL timeouts,
SKIP LOCKED and the existing owner lock order bound work. OAuth, observation
and metadata deletion share one owner transaction, repeat owner/expiry/link
predicates and use the database clock. Queue claims are committed before work;
completion is fenced by exact token/lease. A failure preserves rows and rotates
or expires the lease; another owner still proceeds. Empty work reports zero;
partial failure and an overdue queue produce an unhealthy aggregate response.
Only counts, bounded backlog age and health enter responses/telemetry; no
identity, URL, secret, title, error payload or provider content is emitted.

The five-minute schedule drains at most 400 rows per category per run (115,200
per category per day across four owners), subject to actual demand and retry.
This is capacity, not an unconditional SLA: backlog age and clipped queue
counts must be visible, and the runbook requires intervention before the
24-hour expiry-content bound is missed. Cleanup remains available with read or
create kill switches off and never constructs an OAuth or GraphQL adapter.

**Responsive/accessibility/data behavior.** Desktop, narrow viewport, keyboard,
touch, focus, loading, read-only and reduced-motion controls are unchanged
because no UI or user-triggered step is introduced. Stale rows continue to use
the accepted existing empty/unavailable states after canonical refresh. The
server owns deletion; no client optimism, provider mutation or destructive
confirmation applies. Valid callback replay remains available until expiry;
expired callback material cannot regain authority. Minimal resource/link/task
and capture-receipt identity survives projection cleanup. Expand-only storage
supports rollback by disabling the schedule while retaining compatible data.

**Whole-journey verification.** Use synthetic disposable PostgreSQL for valid,
pending/consumed/terminal OAuth rows, owner/provider isolation, active callback
and refresh/capture fences, bounded pagination, leases/concurrent ticks,
oldest-attempt fairness, backlog reporting, deletion cascade and rollback.
Exercise route → trusted application capability → repository with invalid and
valid job authentication, no owner override, lost keys/default-off flags,
per-owner failure isolation and redacted telemetry. Run all Linear PostgreSQL
regressions, complete migration/schema gates, application/route tests and
relevant root checks/builds. Deployed scheduled execution and provider
reconciliation remain separate LIN-11/LIN-12 evidence.

**Scheduled-retention verification (2026-10-09).** All 208 Linear PostgreSQL
cases in eight files pass, including 28 new OAuth/queue cases and added
scheduled-discovery assertions for grace and active/completed/Trash provenance.
Four route → application → PostgreSQL cases pass with keys absent and flags
off: successful multi-category cleanup without provider I/O, rejected job
authentication, metadata-failure rollback across all owner categories while a
second owner succeeds, and busy-owner rotation/retry. Fourteen application
cases verify separate trusted authority, fixed bounds, per-owner failure
isolation, lease-completion failure and unhealthy/malformed backlog behavior.
Thirty-seven route/telemetry/alert-policy cases pass, including numeric-only
redaction and overdue/partial-failure responses. The complete 53-migration
expand-only chain applies to the isolated synthetic PostgreSQL database, and
the schema/migration gate passes. Root checks and all three product/Storybook
builds pass; actual hosted scheduling, alert delivery, capacity and provider
conformance remain unverified.

### Scheduled Linear reconciliation UX impact (2026-10-09)

**Outcome and frequency.** Keep selected source context current without an owner
step and without changing canonical tasks. Reuse the accepted Settings,
Available work and retained-source states. Normal planning, capture, completion,
keyboard/touch interaction and focus retain a zero-step delta. Provider closure,
archive, move or access loss changes source availability, never local task
properties. No new UI primitive, logo, token, story variant or navigation is
needed; the existing brand and product UI guides remain applicable.

**Journey and current evidence.** The bounded read adapter already includes
archived resources, filtered `updatedAt` reads, exact UUID reads, fixed metadata
selections and private single-use pagination. The observation coordinator owns
connection leases, revision checks and persisted provider backoff. Stored
browser/MCP readers and retained source details consume the same observations;
at the pre-implementation review there was no scheduled observation caller. The accepted Linear research and
ADR 0052 cover the exact source-state pattern, so a new competitor comparison
would not change this extension. Linear's official GraphQL, pagination,
filtering and rate-limit guidance were revalidated on 2026-10-09: recent filtered
reads are preferable to blanket per-item polling; partial errors and incomplete
pages cannot establish absence. Optional webhooks remain excluded from this
slice and cannot replace authoritative reads.

**Options and decision.** Reject refreshing every selected resource on every
browser read, an integration inbox, recurring Planner prompts and webhook-only
freshness. Use one authenticated internal scheduled application capability,
connection-scoped durable scheduling/watermarks and the existing discovery
lease. Claim at most four connections per tick from an explicit bounded owner
cohort; rotate attempted connections, skip active claims and honor persisted
backoff. Incremental reads overlap the last successful database-clock start by
two minutes. First use, changed grant/scope and hourly reconciliation use complete
selected-scope reads. A complete refresh may make omissions stale but cannot
prove deletion. Incremental omission changes nothing. A bounded rotating exact
read set checks retained links, including completed/Trash tasks; null or proven
out-of-scope results make only that connection's observation unavailable.
Other authorized accounts retain their independent source authority.

**State and data contract.** Persist watermarks, complete-reconciliation time,
linked-read position and the five-minute due time only with a fully validated
observation transaction and current owner/connection/claim/grant/scope fences.
Partial GraphQL results, failed pages, rate limits, replaced authority or late
leases cannot advance progress or regress retained projections. A failed owner
or connection does not stop another. All requests and writes recheck default-off
rollout and exact manifest registration. Disable/disconnect/deletion stops new
provider work; retention and local source/task reads remain independent. No
provider mutation, description/comment/body retention or task write is added.
Numeric aggregate route telemetry never includes identities, cursors, titles,
URLs, credentials or raw provider errors.

**Responsive/accessibility and recovery.** Desktop/375 px, keyboard, touch,
focus and reduced-motion controls retain existing behavior because no control
or geometry changes. Background refresh does not move focus or replace current
input. Existing loading, stale, empty, error, read-only, offline and disconnected
copy remains truthful after canonical reads. No client optimism or destructive
confirmation applies. A failure retains the old watermark and source identity;
a later bounded run retries. Rolling deployment uses an additive connection
state table; rollback stops the schedule, preserves compatible observations and
leaves the additive table for a forward fix. A configured cadence is not proof
of a deployed freshness objective; measure queue capacity and provider budgets
before enablement.

**Verification.** Test the full authenticated route → trusted application job →
real PostgreSQL → synthetic fixed GraphQL responses → browser/MCP-backed source
reads. Cover first/full/incremental refresh, overlap and omission semantics,
complete omission, provider timestamp regression, scope/grant/lease replacement,
paused/deleted owners, concurrent ticks, persisted backoff, one-account failure,
linked exact-read rotation/null/out-of-scope results, shared accounts and intact
canonical task rows. Re-run existing capture, source/details/Unlink and all Linear
PostgreSQL regressions, safe migration/schema and package/MCP/root gates, builds
and required exact-head PR CI. Actual live OAuth, hosted schedule/capacity,
permission loss and outbound creation certification remain LIN-08/LIN-12 gates.

**Implemented local verification.** All 226 Linear PostgreSQL cases and all 86
app PostgreSQL cases pass against an isolated synthetic database, including 18
new scheduling/progress cases and 23 real scheduled-route cases through the
fixed GraphQL adapter. The route cases verify shared available-item reads,
complete/incremental omission, exact linked closure/cancel/archive/scope/access
changes, unchanged active/completed/Trash task rows, later-page and partial-result
rollback, changed grants/scopes/rollout and default-off/auth/cohort boundaries.
The final successful exact read persists its quota reset and suppresses new
requests until recovery. Workspace context changes fail the whole refresh,
while a proven out-of-scope exact item becomes stale only for its account.
Valid empty resource selections perform no provider or progress work. Concurrent queue selection, exact link rotation, owner
deletion and owned cleanup
are covered. Seventeen application cases and 36 focused telemetry/alert-policy
cases pass. Root checks pass (2,107 app tests and 86 conditional PostgreSQL skips,
with those integrations run separately), all three builds pass, and all 54
expand-only migrations apply with schema parity. The existing ledger entries
and schema objects remain unchanged. Actual hosted scheduling, alert delivery,
representative capacity and live provider/outbound conformance remain unverified.

### Linear issue destination context UX impact (2026-10-09)

**Outcome and insertion.** LIN-09 needs exact team and intake context before
an owner can review a real issue. Add a bounded, private provider read for that
context as the first preparation prerequisite. It introduces no public route,
MCP tool, enabled create control or publishing call. Existing planning, source
browsing, capture and task details retain their current steps and focus.

**Evidence and options.** Revalidate the accepted inline review pattern in
ADR 0052 and the Gmail/Linear sections of the UI guide. The official
[GraphQL guide](https://linear.app/developers/graphql) describes the first
Backlog workflow state, or Triage when enabled, when `stateId` is omitted.
Linear's [published SDK schema](https://github.com/linear/linear/blob/7d2bc4279f1887cf763c59f9a173d9c590620023/packages/sdk/src/schema.graphql),
reviewed on 2026-10-09 at blob
`d8934579de8d31152bd189c4612b14b9e103bf94`, exposes team workflow states,
positions, update times and Triage metadata, and separately exposes a UI
default state. These establish a candidate read shape, not targeted-grant or
live default conformance. Reject a hard-coded Todo state, inference from an
observed issue, or reuse of the UI default. Read the exact selected team and
resolve a documented API-default candidate from complete validated metadata.
The future review must consume the LIN-08 live verdict before presenting an
enabled create action; this helper cannot certify or enable publication.

**Authority and states.** Reuse the existing fixed-operation adapter, exact
workspace/viewer checks, before-request fence, quotas, deadlines and sanitized
errors. Reject an unselected or empty effective team selection before I/O.
Reject a missing/archived team, incomplete/duplicate workflow states, foreign
team identities, missing Triage/Backlog, ambiguous first Backlog position and
partial GraphQL results. Return bounded names/IDs and a canonical digest bound
to the workspace/viewer/team, current selected team restrictions and complete
workflow metadata; do not retain raw responses, descriptions or provider
continuations. A repeated unchanged read has the same digest, while a changed
destination invalidates the eventual review. No task, grant or policy mutation
occurs. Caller UUID availability in the public schema is still not proof of
safe duplicate dispatch or exact recovery under `issues:create`.

**Responsive, input and rollback contract.** No UI composition occurs in this
slice. Existing 375 px, 200% zoom, keyboard/touch, loading, empty, error,
disabled, offline, read-only and reduced-motion behavior remains applicable;
the helper adds no focus transition or destructive action. Brand guidance,
logos, tokens and shared primitives remain unchanged. Rollback removes only
an unused internal read; Linear stays unregistered and default-off.

**Verification plan.** Exercise fixed synthetic HTTP reads for ordinary and
Triage destinations, changed UI defaults, complete metadata and ambiguity,
selected-scope and identity rejection, quotas, partial errors, deadline/fence
failures and stable/changed digests. Re-run existing observation/capture
contracts and the relevant root gates. Actual grant/default/notification and
publication recovery scenarios remain LIN-08 evidence, with browser/MCP review
and rendered whole-journey coverage delivered in the later composition.

**Implementation evidence.** All seven fixed operations validate against that
exact published schema. Fourteen application digest cases and 106 focused
provider/observation/capture cases pass; full root checks pass with 2,135 app
tests and 86 conditional PostgreSQL skips. All three builds and the 54-migration
schema check pass. The new destination read is private and unused by public
transports; review-handle, browser/MCP and UI implementation remains outstanding.
No live provider request or publication certification is claimed.

A reproduced conflicting Triage relation now rejects the destination. Matching
references to the same Triage state remain valid, including equivalent timestamp
spellings. The final root checks and all three builds pass after this refinement.

### Reviewed Linear issue preparation UX impact (2026-10-09)

**Outcome, insertion and frequency.** Extend the accepted secondary task-details
Create Linear issue journey with its shared browser/MCP preparation boundary.
This is an occasional explicit export, with no extra ordinary planning or
completion step. The inline editor starts from the local title; description is
explicit edited input, never an implicit notes, attachment, checklist or source
export. Preparation and cancellation create no external issue.

**Journey and evidence.** Revalidated ADR 0052, the Linear and Gmail inline
review guidance, current Gmail review component and its preview application,
owner-scoped active task reads, Linear selected-scope/credential/lease adapters
and the new destination context. Linear's official GraphQL and individual OAuth
guides were rechecked on 2026-10-09. They distinguish real issue creation from
preparation and document Backlog/Triage defaults; live targeted-scope, default
and duplicate-safety certification remains outstanding. The accepted research
covers this exact contextual review, so another competitor comparison would
not change its placement. This server/transport slice adds no task-detail
control yet; rendered editor verification remains part of LIN-09 composition.

**Options and decision.** Reject reusing Gmail draft creation, a new destination,
provider-held drafts, automatic notes export and broad task-write permission as
publication permission. Add a versioned provider-neutral issue-review capability
and separate client preparation scope. Read the exact chosen selected team and
optional compatible project; return the complete title, description and
server-generated authenticated task backlink for review. The default remains
explicitly an unverified documented candidate. A ten-minute opaque encrypted
handle carries only authority IDs, revisions and digests, never reviewed text.
There is no server review-content retention or cancel cleanup requirement.
Publication needs its separate later capability, live verdict and durable
single-dispatch operation; a preparation handle alone cannot publish.

**State and authority contract.** Active and completed owned tasks are eligible;
Trash, permanent deletion, read-only entitlement and an existing active Linear
source reject preparation. A read-only Linear grant may prepare under the
separate creation rollout policy, but the result explicitly requires create
consent. Escalation changes the grant and invalidates the old review. Bind owner,
task/version, account/subject/workspace/viewer, grant/scope/policy revisions,
selected destination catalog, compatible project metadata and canonical exported
content. Re-read authority around provider requests and before issuing a handle.
Editing, expiry, task/source/destination/account/scope/grant/policy changes
require renewed review. Missing/archived/incompatible projects, empty/unselected
teams, partial reads and identity mismatches fail closed. Default-off/exact
manifest gates prevent database/provider work. No provider mutation is exposed.

**Responsive, accessibility and recovery.** Existing inline-review decisions
remain: 375 px/zoom, keyboard/touch, focus return on cancel, stable input through
loading, permission/network errors and stale reviews, and no motion beyond
existing reduced-motion behavior. Transport errors do not rewrite edited text.
This slice changes no editor geometry or shared primitive; existing Stone,
Figtree, tokens and provider-neutral branding are confirmed. MCP Settings may
display the separate preparation permission as text using its existing grant
list. Offline preparation is unavailable; local task editing remains available
under existing rules. No optimistic task mutation, destructive action or remote
Undo applies. Rollback disables new preparation and preserves local tasks and
sources; old handles expire without creating a redispatch permission.

**Verification plan.** Exercise browser/MCP → same trusted application → exact
owner/task/connection/grant/scope → bounded synthetic provider reads → canonical
review/opaque handle. Cover active/completed/Trash/read-only, foreign task/account,
existing Linear link, absent prepare scope, notes omission, canonical content,
project restrictions and cross-team compatibility, mid-read policy/authority
replacement, expiry/tamper/key rotation and stale task/content/catalog handles.
Ensure no mutation operation, reviewed content retention or raw telemetry.
Run focused route/application/MCP/adapter tests, architecture/manifest/root gates
and builds. The later inline composition must run the full desktop/375 px,
keyboard/touch edit/cancel/confirm/recovery journey before LIN-09 is complete.

**Implementation evidence.** Root formatting, lint, typecheck, architecture,
environment, MCP, plugin and recovery gates pass. The complete local app suite
passes 2,185 cases with 103 conditional PostgreSQL skips; application passes 454
and MCP passes 114. The separate enabled disposable-PostgreSQL run executes all
103 app integration cases successfully, including 17 new review cases. App,
website and Storybook builds pass, and all 54 checked-in expand-only migrations
match the schema. No database schema, dependency or environment contract changes
are introduced. This verifies deterministic preparation, not live permissions,
the uncomposed inline editor or issue publication/recovery.

### Inline issue-review composition UX impact (2026-10-09)

**Outcome and frequency.** Complete the task-details preparation journey for
occasional explicit issue creation. Ordinary capture/planning/completion retains
zero additional steps. The existing secondary source-action area opens one
inline editable account/workspace/team/project/title/description review. It
does not add navigation or an ordinary-flow modal.

**Observed baseline and applicable evidence.** Re-ran Next 16.3.0/Node 22 mock
Planner on 2026-10-09: one task activation opens details, desktop initially
focuses Close, Escape returns to the originating task, and 375 × 812 details
initially focus Back. Mock mode has no connected Linear controls. Revalidated
the exact accepted Linear/Gmail contextual-review pattern against current
Gmail action/review code, task inspector, account/scope/catalog adapters, task
source reader, shared Select/Dialog stories and the published Linear
[issue](https://linear.app/docs/creating-issues) and
[project](https://linear.app/docs/projects) guides. Another competitor study
would not change this accepted insertion point. Live Linear/OAuth UI remains
unavailable; deterministic browser fixtures and the actual shared preparation
boundary provide implementation evidence, not live certification.

**Options and decision.** Reject a separate screen, another modal, provider form
URLs carrying content, automatic notes export and enabled creation backed only
by a read connection. Build a provider-neutral shared review primitive and its
interaction/a11y stories before task-inspector composition. Existing authenticated
account administration supplies choices; only selected accessible teams and
compatible permitted projects enter the review. Explicit project search handles
bounded catalogs without silently implying completeness. The existing versioned
browser/MCP preparation capability remains the review authority.

**Flow and authority.** Action → edit destination/content → Review issue → exact
server export. Start from the saved task title and an empty description. An
explicit Include task notes action copies current notes into the editable
description once; future note changes do not update it. Show account, workspace,
team, optional project, server backlink, status candidate and possible visibility/
notification consequence. Editing, changed task version, expiry, changed account
or destination access clears the prepared review while retaining text. Cancel
aborts pending reads/preparation, clears in-memory review state and returns focus
to the initiating action. Closing task details uses its existing close/focus path.

**Permission and recovery.** Read access may prepare under the independent
creation rollout, but cannot enable Create. Targeted permission opens the exact
account's existing authorization POST in a separate tab, sending no task content;
returning/reloading access preserves edits and requires renewed review. Paused,
unavailable or empty destinations offer existing Settings recovery. Offline,
read-only, Trash and retained Linear links prevent preparation. Loading, partial
errors and retry never rewrite title/description or implicitly choose a different
account/team/project. Unknown source eligibility fails closed. Late responses
after edits/cancel/task change cannot restore an old review. Server validation
and the later durable publisher remain authoritative; a browser handle or button
cannot grant publication. Current unverified preparation shows creation disabled
with honest copy until LIN-08/LIN-10 supply the certified publishing boundary.

**Responsive/accessibility/rollback.** Preserve Stone paired surfaces, Figtree,
brand assets, existing tokens, radii/icons and Base UI. Controls wrap at 375 px
and 200% zoom, use touch-sized targets, visible labels/focus and keyboard Select
behavior. Escape first dismisses a Select, then cancels the inline review; textarea
Enter remains text input. Loading/status/error changes are bounded announcements;
background reads do not steal focus. Reduced motion uses existing static controls.
No task optimism, destructive operation, provider Undo or persisted client draft
is introduced. Disabling/removing the action leaves local tasks and retained source
controls available. Text lives only in the mounted review and explicit response.

**Verification plan.** Shared Storybook interaction/a11y states precede composition:
editing, prepared/unverified, loading, empty, error, disabled/read-only/offline,
stale, permission-required, keyboard cancel/focus and 375 px/reduced motion. Exercise
the real inspector/controller in isolated desktop/touch browser fixtures through
open → account/team/project → edit → explicit notes → prepare → inspect → cancel,
plus stale task, expiry, malformed/mismatched response, delayed response, scope/
account switch, search and denied permission recovery. Inspect rendered desktop
and mobile screenshots. Keep Gmail/source unlink, local autosave/complete and
ordinary close/focus regression checks. Application/browser/MCP/PostgreSQL parity
coverage from PR #701 remains required; no live issue creation is inferred.

**Implementation evidence.** The inline action reuses the existing canonical
source read for eligibility, so empty/Gmail-only sources allow discovery and
retained Linear or unknown sources fail closed. Accounts, selected scope and
bounded project choices use existing account administration; only the exact
edited export enters `external_issue_reviews.prepare_v1`. Client mirrors match
the public application schemas and correlate every task/version/destination/
field before rendering. Review text stays in the mounted editor. Edits, expiry,
authority changes and cancellation abort or ignore late results; errors,
incremental-consent return and deliberate access reload preserve edited text.
Cancel restores focus during the closing commit so the surrounding Base UI
dialog cannot take it; if the initiating action disappears or becomes disabled,
the task-details Close/Back action receives focus.

Local verification passes: 114 focused controller/transport/source/Gmail/inspector
checks; all 602 Storybook interaction/accessibility checks, including 19 new
review states; and all 63 isolated Linear browser journeys with retries disabled.
The ten new desktop/touch journeys use the real Planner/Tasks inspector and
controller, verify the exact export without task/provider mutation, source-error
recovery, permitted project selection/search, consent in a separate tab, nested
Select/inline/detail Escape and focus return. Desktop and 375 px dark screenshots
were inspected; shared review and browser recovery journeys also exercise light
appearance. Reduced motion is emulated in the actual browser. This verifies
narrow reflow and keyboard/touch behavior, not physical
device or browser-zoom certification. Final root checks pass with 2,233 app cases
and 103 conditional PostgreSQL skips, plus 454 application and 114 MCP cases;
app, website and Storybook builds pass, and all 54 migrations match the schema.
The unchanged shared preparation/PostgreSQL boundary retains the tests from
PR #701; CI must execute the separate database run for this head.

The prepared v1 response still reports an unverified API-default candidate and
no publication authority. The app never supplies an enabled Create callback.
Synthetic verified-ready/stale/permission stories exercise the generic primitive
only; they do not establish Linear conformance or enable a deployed connector.
LIN-08 certification, LIN-10 durable publication/link/recovery and the remaining
LIN-09 certified confirmation path stay open. No schema, dependency, environment
contract, runtime-registry or deployment-enable change is introduced.

### Durable Linear publication storage UX impact (2026-10-09)

**Outcome, insertion and frequency.** Supply LIN-10's durable operation fence
for the accepted occasional task-details confirmation. A future publisher must
commit this fence before provider I/O, retain an uncertain result without
redispatch, and recover local linking from an exact acknowledgement. This
storage foundation remains unused by transports; it adds zero ordinary-flow
steps and no enabled confirmation or provider mutation.

**Existing journey and current evidence.** Revalidated ADR 0052, the accepted
Checking creation / acknowledged-link recovery research above, the merged
inline review and its 63 desktop/touch journeys, and Gmail's separate draft
receipt implementation. Linear's official [GraphQL guide](https://linear.app/developers/graphql)
and [OAuth guide](https://linear.app/developers/oauth-2-0-authentication) were
rechecked on 2026-10-09. A documented mutation, HTTP success, schema caller-ID
field or stored digest is not live targeted-permission or duplicate-safety
proof. LIN-08 remains the gate for the eventual dispatcher and exact-result
resolver. The accepted research already covers this exact recovery pattern;
no new competitor workflow would change the storage decision. A new rendered
product run cannot exercise an inert repository; the unchanged inspector's
recent CI and stories provide baseline evidence, not publication certification.

**Options and decision.** Reject reusing Gmail draft v1, ephemeral client-only
receipts, expiring uncertain operations into retry permission, and title-based
recovery. Add separate expand-only Linear publication storage and an owner-
scoped repository. Freeze exact task/version, account/subject/workspace/viewer,
grant/scope revisions, team/project, policy/catalog/review/content/request and
conformance digests. The conformance digest is only a binding field: the future
application must validate the actual accepted live verdict before dispatch.
An optional exact recovery issue UUID is recorded only when the certified
protocol supplies it; this layer never invents or transmits one to Linear.

**State and authority contract.** Database-clock review expiry, selected scope,
healthy exact account, targeted grant, current owned active/completed task and
absence of an active Linear source are repeated under existing owner locks.
One pending operation per task prevents different keys/accounts from bypassing
the hold. Duplicate identical intent returns the existing operation without a
second dispatch claim. A dispatch lease never becomes permission to redispatch,
including after expiry/crash. Only the sole claimant that has proved no
provider attempt or spawned I/O, while its lease is live, may record irrevocable
request-not-sent. An unknown/expired attempt cannot assert noncreation; even a
known noncreation replay never recycles its operation key. The future dispatcher
must serialize its before-request cancellation with I/O. Exact acknowledgement
is immutable and can replace
an uncertain hold; acknowledgement replay cannot substitute issue identity or
destination. Local-link completion requires the existing exact owned issue
source/link. Disconnect or permission/policy loss must not erase uncertain or
acknowledged evidence; permanent task/account deletion removes it. Store no
reviewed title/description, credentials, raw responses or telemetry content.

**Responsive, accessibility and rollback.** No UI, input, focus, layout, motion,
loading/error copy, offline queue or destructive affordance changes in this
storage slice. Existing desktop/375 px/zoom, keyboard/touch, light/dark,
read-only/offline and reduced-motion contracts remain applicable to the later
browser/MCP publisher. Brand guidance, logo assets, tokens and shared
primitives remain confirmed. The future application repeats principal,
entitlement, review, policy and certified-operation checks immediately before
provider I/O; a repository claim alone never grants application/provider
authority. Prospective rollback disables new publication and preserves unknown
and acknowledged evidence for local recovery. The additive table remains for
a forward fix; no shared/production manual migration or destructive down
migration applies.

**Verification plan.** Use disposable PostgreSQL to prove exact replay and
changed-intent conflict; concurrent same/different operation keys and accounts;
foreign/missing/Trash/stale task, account/grant/scope/team/project/review rejection;
active-source exclusion; expired-lease no-redispatch; immutable exact result;
late acknowledgement after uncertainty/disconnect; exact local-link proof;
owner/provider isolation; task/account deletion and whole-transaction rollback.
Verify the complete expand-only migration chain/schema, repository boundaries,
MCP registry, architecture and root gates. Later transport and runtime changes
must deliver one shared versioned browser/MCP publication/recovery capability
and complete the certified confirm/recovery journey before LIN-10 can close.

**Local implementation evidence.** All 47 publication-receipt PostgreSQL cases
pass against an owned disposable PostgreSQL 17 database. The full enabled DB
suite passes 663 cases; its 13 conditional migration-runner skips are covered
by a separate enabled run with all 21 runner cases passing. All 103 app
PostgreSQL integration cases pass. Root format, architecture, environment,
MCP, recovery, lint, typecheck and test gates pass, including 2,233 app,
454 application and 114 MCP cases. All 55 expand-only migrations match the
schema, and app, website and Storybook builds pass. CI includes the new receipt
file in its explicit PostgreSQL job. This verifies inert persistence and
cleanup; it does not certify dispatch, source creation, transport recovery or
live Linear behavior.

The first PR CI run exposed an existing Project Required story race: its
selected value enabled Review issue before the animated Base UI popup and
focus trap closed. The story now awaits a hidden option and restored
project-trigger focus before the unchanged accessibility scan. No production
component, animation or accessibility rule changes; the settled selection and
focus assertions cover the actual interaction boundary.
All 19 focused issue-review stories and the complete 602-story interaction/
accessibility suite pass locally after this synchronization fix; root checks
pass again. The failed first CI attempt is retained as diagnostic evidence and
cannot serve as merge validation for the final head.

Final-commit PostgreSQL CI twice failed before checkout/tests because hosted
runners hit Docker Hub's anonymous pull limit. The service now uses Docker's
[official ECR mirror](https://www.docker.com/blog/news-from-aws-reinvent-docker-official-images-on-amazon-ecr-public/),
pinned to the same `sha256:b0f9560a2de083e2cc7382e75f808c7381a32852a7ec49117deedb300e552b24`
index validated locally and in the first receipt CI run. Both registry
manifests are byte-for-byte identical, including the Linux amd64 manifest.
This changes only the test-image download location and pins its tested content;
database semantics, production infrastructure and release gates stay the same.
Those infrastructure failures are retained as diagnostics, not test evidence.
The mirrored image pulls and starts a healthy disposable PostgreSQL 17.11
container locally, which is removed after verification. The recovery contract
recognizes only the existing image and its official mirror, validates optional
SHA-256 pins, and still rejects a mismatched PostgreSQL major; seven focused
cases cover accepted pins, malformed pins, lookalike registries and mismatch.
The architecture check still requires exactly one uncached PostgreSQL lane.
Root gates pass after both guard updates, including all 245 script cases.

### Acknowledged issue linking and capture exclusion UX impact (2026-10-09)

**Outcome and existing journey.** Finish the local part of the accepted occasional
task-details publication: attach an exactly acknowledged issue to the original
task, including after account disconnect or a local edit. The durable receipt
already freezes the task and provider identity. Its current completion method
only verifies a separately created link; the new writer commits generic identity,
minimal source metadata, one link, task sync change and receipt completion in one
transaction. No provider request or public publication entrypoint is introduced.
The later publisher still requires LIN-08's live conformance verdict.

**Pattern evidence and options.** Revalidated ADR 0052's exact acknowledgement,
generic source authority and no-redispatch recovery, the publication brief above,
and the existing Add/Add to/drop writer and retained-source reader. These are
the same accepted interaction, so another competitor workflow would not alter
the decision. Reject linking through inbound capture (it creates another task),
best-effort separate writes, title-based recovery and restoring a detached link.
Use the existing generic source tables and owner locks. If the issue was already
observed, retain its latest source metadata; otherwise the acknowledged issue
identifier and validated URL supply minimal provenance without retaining the
reviewed title or notes. Do not invent a workflow state or observation.

**Steps and states.** Standard flow step delta is zero. Existing source-return,
unlink/Undo, completion, move, Trash and deletion behavior remains applicable.
An acknowledged result links to its original task after local edits and in Trash
without changing its fields, placement, completion or Trash status. Permanent
deletion and an active account-deletion fence reject local recovery. Another
active Linear source or a source claimed by another task leaves the operation
pending for conflict recovery; it never merges, moves or reassigns a task.
Linked receipt replay does not recreate a detached association. Pending exact
publication identities are excluded from Available work and rejected both before
provider refetch and under the capture transaction lock. Committed capture
receipt replay remains authoritative. Terminal noncreation releases that hold;
after completed publication, ordinary active-link exclusion applies, so explicit
unlink can make the issue available again. Pagination snapshots include this
eligibility change and require reload rather than silently skipping rows.

**Responsive, access and rollback.** Brand guide, UI guide, logos and tokens are
confirmed; no primitive, layout, input, focus or motion changes apply to this
server slice. Existing desktop/375 px, keyboard/touch, reduced-motion, loading,
empty, independent row error, offline and read-only behavior carries the accepted
capture result. A running mock UI cannot dispatch or produce a provider
acknowledgement, so repository and browser/MCP PostgreSQL fixtures exercise these
new states; prior rendered inspector/panel evidence is baseline only. The future
application enforces principal, entitlement and review authority. Rollback stops
new publication callers and preserves acknowledged receipts and generic links
for a forward fix. No migration or manual shared-database operation is needed.

**Verification plan.** Disposable PostgreSQL covers exact new/existing identity,
metadata preservation, concurrent recovery, task edits/completion/Trash,
disconnect, deletion fences, source conflicts, owner isolation, transaction
rollback, task sync revisions and detached replay. Discovery, signed-resource
resolution and actual browser/MCP capture tests cover pending identity exclusion,
cross-account holds, snapshot invalidation, terminal release and unchanged
GitHub/Gmail behavior. Required root boundary/quality gates and the fresh PR CI
must pass; synthetic acknowledgements never certify live publication.

**Local verification.** All 63 publication PostgreSQL cases pass, including 16
new local-link/hold cases; the five affected repository suites pass all 185
cases. The complete enabled database suite passes 679 cases, with 13 conditional
migration-runner cases skipped (no migration changed). All 108 app PostgreSQL
cases pass, including five new actual browser/MCP publication-hold and refetch
race cases. Root format, architecture, environment, MCP parity, recovery, lint,
typecheck, database/schema checks and unit tests pass; app, web and Storybook
builds pass. The disposable database applies all 55 checked-in migrations and
is removed after verification. No live provider, physical-device or deployed
publication claim follows from these fixtures.
The final capture suite additionally passes all 25 cases after adding browser
and MCP delayed-handle tests: a completed publication returns its original
task/link from Trash without moving, restoring or duplicating it. The initial
108-case app PostgreSQL run precedes these two tests; fresh PR CI must exercise
all 110 cases on the final commit.

### Publication coordinator and transport UX impact (2026-10-10)

**Outcome, frequency and existing journey.** Extend the accepted occasional
inline task-details review with a shared server coordinator for explicit
publication, operation reads and recovery. The existing v1 review remains
preparation-only and its unverified default remains unchanged. This change
adds versioned browser/MCP contracts and the separate **Publish reviewed external
issues** client permission; it does not enable the Create button or live
Linear mutations. LIN-08's accepted live protocol and LIN-09's certified review
remain required for their later composition. Standard planning/capture steps
and the accepted review/confirm step count have a delta of zero.

**Current evidence and options.** Revalidated ADR 0052, the exact review binding,
Gmail's reviewed handoff boundary, generic acknowledged source writer and
publication receipt/hold briefs above against their current implementations.
These accepted patterns cover this extension; another competitor workflow would
not change the insertion point. Reject transport-owned persistence, publishing
through Gmail's draft API, silent scope upgrades, expiring a dispatch into retry,
and title/search recovery. Choose one application coordinator and minimal
content-free durable records. A trusted provider protocol port must supply an
accepted live conformance verdict before a new dispatch; the production runtime
has no certified protocol today, and configuration flags cannot supply one.

**Authority and states.** New publication needs an explicit operation UUID,
exact current review handle/content/destination confirmation, current writable
owner authority and the independent client publish permission. Commit its
immutable operation before I/O and repeat review, policy, entitlement, protocol
and database task/account/grant checks immediately before the sole create call.
A changed preflight that has sent no request can record irrevocable noncreation
only within the live dispatch lease. Once a create call might have begun, any
exception, invalid result or unrecorded acknowledgement retains **Checking
creation**. Replays never create again, even after expiry. Exact acknowledgement
is committed before local linking. Local-link failures retain an acknowledged
operation; explicit recovery links the original task without a provider mutation
or fresh review, including after disconnect or local edit/Trash. Permanent
removal/deletion fences still reject. A linked replay never restores an unlinked
source. Unknown-result recovery can only query a live-certified exact reserved
identity; null, inaccessible, changed or partial results never prove absence or
authorize redispatch. Read-only owners can read retained operation state; writes
and recovery require current entitlement. No offline publication queue exists.

**Responsive, access and rollback.** Confirm the brand/UI guides, logo assets,
tokens and existing inspector, source and MCP-consent primitives. No new panel,
modal, layout, gesture, focus transition, animation or destructive control is
added. Existing desktop/375 px/zoom, keyboard/touch, reduced-motion, loading,
empty, error and source-return behavior remains applicable; a single explicit
client-permission label uses the existing accessible connected-client permission list. Running
mock UI cannot generate provider acknowledgements, so authenticated transport
fixtures and disposable PostgreSQL must establish these server states. Prior
rendered review/panel evidence is baseline, not certification of publication.
Rollback disables new dispatch while preserving operation reads and local
acknowledged recovery. Existing unknown holds survive rollback/disconnect; no
schema change or manual shared-database migration is needed.

**Verification plan.** Test actual browser and MCP adapters against the same
coordinator for least scopes, principal/owner isolation, same-origin/bounded
input/output, limiter/audit behavior, exact confirmation and stable replay;
concurrent identical/different operations; preflight authority changes; single
attempt, timeout/invalid/partial result holds; durable acknowledgement before
atomic linking; local-link recovery after edits/Trash/disconnect; expired/revoked
read-only reads and no blind retry; empty production conformance gate even with
flags enabled. PostgreSQL covers the new immediate pre-I/O authority check and
owned task/operation lookup. Existing capture/hold tests, MCP registry,
architecture, root quality gates and fresh final-head CI remain required.

The full authenticated PostgreSQL run exposed a discovery regression: the MCP
SDK serializes output schemas, while Linear UUID/scope and review-description
normalization used opaque Zod transforms. They now use Zod's type-preserving
`overwrite`, retaining identical lowercase UUID, ordered scope and line-ending
behavior with representable JSON schemas. Actual `tools/list` covers the three
publication tools plus preparation, including flags configured and Linear still
absent from the runtime registry. The failed pre-fix run remains diagnostic
only; final CI and the repaired enabled PostgreSQL suite must pass.

**Local verification.** Root format, architecture, environment, MCP, recovery,
lint, typecheck, database/schema and unit gates pass. Unit suites pass 2,249 app,
500 application and 128 MCP cases. The separately enabled, serialized disposable
PostgreSQL runs pass all 119 authenticated app cases and 697 database cases,
including 81 publication-repository cases; 13 migration-runner cases remain
conditionally skipped locally and are separately enabled in CI. All 55
checked-in migrations apply and match the schema. Actual configured `tools/list`
now serializes all four preparation/publication/recovery contracts. App, web and
Storybook builds pass (unchanged web/Storybook artifacts reuse the task cache).
Ordinary production smoke passes six checks with four conditional skips before
the schema-normalization repair; final-head CI must rerun its applicable browser
checks. These are synthetic provider/transport fixtures and local artifacts,
not live creation, physical-device or deployed-cohort evidence. LIN-08's verdict,
a certified production driver/resolver and LIN-09's enabled confirmation remain
open.

## Configured panel host verification UX impact (2026-10-10)

**Outcome, frequency and insertion.** Finish LIN-06's remaining rendered-host
acceptance: selecting work across independently connected accounts must preserve
the current Planner/Tasks rail, filter context and focus. This verifies the
already accepted journey; ordinary planning and capture have zero added steps.

**Existing journey and evidence.** Revalidated ADR 0052 and the panel/host briefs
above against `AvailableWorkPanel`, `LinearWorkFilters`, Planner, Tasks and the
isolated actual-host browser fixture. Shared stories already cover narrow
controls and nested Select/Popover Escape. Current native browser journeys cover
capture, return to the source tab, pending receipt recovery and retained source
actions, but do not exercise multiple-account facet isolation and the entire
configured panel at a 200% zoom-equivalent viewport. These exact accepted
patterns require no new competitor workflow or design decision. Stone/Figtree,
Base UI, tokens, logo assets and the existing shared primitives remain applicable.

**Options and decision.** Extend the actual-host synthetic browser verification,
with independent accounts/workspaces and an unavailable account. Reject relying
only on shared-component stories or forcing a mobile Tasks source rail: Tasks
already hides that desktop rail below its breakpoint, while Planner switches
sources in place. Assert that distinction and keep the existing mobile task
details journey complete. No production capability, navigation, source lane or
setup control is added by these test fixtures.

**State and input contract.** Verify desktop keyboard filtering, nested Escape
and focus return, workspace-scoped account choices, healthy work beside an
unavailable account, per-provider query preservation, and focus after a captured
row disappears. At 375 px use touch, 44 px controls, no native drag and no page
overflow. At 640×400 inspect the responsive layout produced by 200% zoom of a
1280×800 viewport; this is reflow evidence rather than a claim about physical
browser zoom or physical-device testing. Dark/reduced-motion checks reuse the
same flow. Existing loading/empty/error/read-only/offline/pending/rollback and
destructive source actions remain covered by the earlier suites; this change
adds no new state or mutation. The intercepted browse responses verify rendered
client behavior; real browser/MCP/database authority and live provider
conformance retain their separate evidence and gates.

**Whole-journey verification plan.** In Chromium/WebKit desktop and Chromium
touch, open the real host, switch into Linear, scope workspace/account facets,
retain filters across source switching, capture one issue and verify the
original destination/focus without duplicate requests. Check source-tab/filter/
row geometry, nested keyboard cancellation, accessibility and screenshots. At
mobile/zoom widths confirm the existing Tasks rail visibility and task details.
Run the complete isolated native/touch/review regression suite, root quality
gates, relevant builds and final-head CI. LIN-08 and LIN-12 still own live
OAuth, outbound creation, hosted cohort and physical-device claims.

The first full browser run passed all nine new panel cases but one existing
WebKit unlink-dialog contrast scan measured intermediate entrance colors. The
dialog uses an opacity transition; the failure reported blended `#8a8783`
text against white, while the settled screenshot uses the established darker
text. That existing scan now explicitly waits for computed opacity `1` before
running every accessibility rule. It keeps motion enabled and changes no
production colors, transition or interaction. The failed run remains diagnostic;
the final complete suite must pass after this timing correction.

The next complete run passed 126 cases, including the corrected contrast
scan, but one WebKit navigation timed out before the panel was rendered. The
shared fixture mount now waits for DOM content followed by its existing
visible-source and font-readiness assertions, rather than the whole-document
load event. This retains explicit product readiness and changes no production
navigation. The final suite must pass with these fixture corrections; neither
diagnostic run is counted as a successful complete verification.

That WebKit timeout repeated before any HTTP request reached the fixture,
despite the DOM-readiness change. The multi-account projections now enter the
existing single API interceptor through an explicit fixture option instead of
adding two overlapping page interceptors. Default fixture responses and exact
confirmed-capture exclusion retain their behavior. This is a fixture isolation
change, not proof of a production navigation defect; the corrected WebKit
sequence and complete suite still need successful evidence.

The navigation stall also repeated with the single interceptor after the long
native suite; all four panel cases pass when run independently. The panel cases
therefore use a separate WebKit project with the same desktop device and a
fresh browser process. Every panel/native/review/touch assertion still runs,
with one worker and zero retries. This records a local runner-isolation
limitation rather than certifying a production navigation or provider defect.

## Candidate issue transport UX impact (2026-10-10)

### User outcome and frequency

The requested outcome remains one reviewed Linear issue from an existing task,
with an exact retained source and safe recovery after an unknown result. This
slice implements the fixed provider transport needed for LIN-08 investigation;
it does not install a publication protocol or enable the action.

### Existing journey and regression surface

The inline task-details editor, v1 preparation, shared publication coordinator
and durable receipt/link writer are already merged. Production currently uses
an unavailable protocol regardless of configuration. That remains the runtime
boundary. Ordinary planning and review keep a zero-step delta; no browser,
MCP, Settings, focus, responsive or offline contract changes.

### Current pattern evidence

Revalidated [Linear OAuth](https://linear.app/developers/oauth-2-0-authentication)
and [GraphQL](https://linear.app/developers/graphql) on 2026-10-10. The official
[SDK schema](https://github.com/linear/linear/blob/7d2bc4279f1887cf763c59f9a173d9c590620023/packages/sdk/src/schema.graphql)
still has Git blob `d8934579de8d31152bd189c4612b14b9e103bf94` and exposes candidate
`issueCreate` input fields `id`, `title`, `description`, `teamId` and `projectId`.
Its `id` documentation specifies UUID v4. Public schema presence does not prove
targeted-grant permission, provider defaults or same-key behavior. The accepted
ADR 0052 review/recovery pattern applies unchanged; another product workflow
comparison would not change this private transport decision. The available
connector does not supply the isolated Uredan-owned OAuth test context. No live
create, grant, default or recovery verdict is available.

### Options and integration decision

Build a small uninstalled candidate with one fixed create mutation and exact
UUID read. Reject a runtime adapter authorized by flags, client scopes or a
conformance digest, a configurable GraphQL transport, additional issue fields,
provider attachments and any mutation retry. Keep existing application
principal, review, receipt and independent certification gates authoritative.
Brand, logo, Stone/Figtree tokens and Base UI guidance need no change; this
server-only slice introduces no shared UI primitive or story.

### State, accessibility and data contract

Require bounded validated input, exact account/workspace/team/project identity,
an individual user creator, provider `success: true`, an exact reserved UUID and
canonical correlated issue URL. Return only bounded acknowledgement/default
state metadata. A null or inaccessible exact read never proves noncreation.
Partial errors, malformed acknowledgements, transport loss and timeout remain
unknown to the shared coordinator. Consume the instance's sole create attempt
before asynchronous work; this supplements the durable dispatch fence and
never replaces it. Repeat a trusted authority check before each request;
enforce time, size, request and provider rate-hint bounds without retry.
Errors retain only machine codes, never payloads, credentials or fetch causes.
Responsive, keyboard, touch and reduced-motion behavior is unchanged because
the candidate has no product consumer. Rollback leaves it uninstalled and keeps
all existing receipts/source links intact.

### Verification plan

Verify fixed endpoint/operation/field policy, exact successful acknowledgement,
read-only grant rejection for create, authority-change and concurrent-call
fences, partial/null/substituted identities, malformed URLs, body/time/request
limits, rate hints, sanitized errors and no retry after any attempted result.
Validate both operations against the revalidated public schema. Run relevant
root quality, architecture, environment, MCP, recovery, schema, unit and build
gates. Live targeted grant/default/UUID lookup and same-key/response-loss proof,
certified protocol installation, enabled confirmation and hosted release remain
LIN-08/LIN-09/LIN-10/LIN-12 work, with separate evidence.

Local implementation evidence: all 63 focused transport cases and 2,312 app
unit cases pass; 119 PostgreSQL cases are conditionally skipped in that unit
run. The full root suite passes, with seven unchanged package suites reusing
their cache. Root format, architecture, environment, MCP, recovery, lint,
typecheck and schema gates pass. All three builds pass, with unchanged web and
Storybook artifacts reused. Both fixed operations and their input variables
validate against the revalidated public schema snapshot. No live provider
request or certified protocol is established by this evidence.

## Pending publication recovery UX impact (2026-10-10)

**User outcome and frequency.** An owner reopening a task after an interrupted
issue creation can read its durable receipt and explicitly check the exact
result or finish acknowledged local linking. This is occasional recovery in
existing task details, including completed and trashed tasks.

**Existing journey and regression surface.** The application already stores an
uncertain/acknowledged receipt and offers exact-operation read/recovery, but a
reloaded client has no operation ID. The database has an owner/task-scoped
pending lookup. Add an additive pending-read capability, then compose a shared
result presentation in task details. Existing inline preparation, local task
edits, source Unlink/Undo and ordinary capture must retain their current behavior.
The real Planner/Tasks hosts pass all ten current review cases on desktop and
375 px touch Chromium before this change. Hosted live OAuth remains unavailable.

**Current pattern evidence.** ADR 0052 and the accepted review/recovery research
above already require Checking creation and prohibit blind retries. Linear's
[GraphQL guidance](https://linear.app/developers/graphql), rechecked 2026-10-10,
requires checking partial errors even with HTTP 200 and documents real issue
creation. The accepted exact recovery pattern applies unchanged; another
competitor workflow would not change its insertion point. Confirm the existing
Stone surfaces, Figtree, Base UI, logo, icons and radius tokens without changes.

**Options and recommended integration.** Use a quiet inline result next to the
existing issue review and retained source area. Reject a new recovery page,
modal, automatic remote polling, browser-stored authority and redispatch.
Standard planning gains zero steps; recovery is one explicit action. A fresh
pending read is local-only and uses tasks:read in browser and MCP. Null means
no pending local record, never proof that an external issue was not created.
Keep the existing exact-operation contract unchanged.

**State, responsive, accessibility and data contract.** Read before allowing
preparation. No receipt adds no persistent surface. Unknown receipts retain
Checking creation and prevent preparation; acknowledged receipts offer Finish
linking; read-only receipts offer only Refresh status. Offline retains known
text with actions disabled. Errors preserve the last known receipt and offer a
bounded explicit retry. If a held pending record disappears, read its known
operation ID to learn the authoritative terminal result instead of clearing the
hold. Linked results refresh the retained source projection; only that existing
projection may expose a currently available source link. No acknowledgement URL
alone grants access. Local edits, Trash and disconnect never erase the receipt.
Permanent task/owner deletion remains the server's authority. Switching task or
owner aborts reads and fences late results. Aborting recovery is never described
as provider cancellation. No optimistic publication rollback or remote Undo
exists. Keyboard and touch use the same inline buttons, with 44 px targets,
wrapping at 375 px and visible focus; background reads never move focus. No
animation makes reduced-motion behavior identical. Recovery never restores an
older task snapshot or changes local task properties.
An explicit retry that clears an initial read error returns focus to the
existing preparation trigger or task-details close control; background reads
never steal focus. Receipt actions retain focus through loading and terminal
results using Base UI's focusable disabled behavior.

**Verification plan.** Cover least-scope owner/task lookup, current-principal
checks around storage, malformed storage/input/output, null and all pending
states, provider-off/read-only/disconnect independence, no provider I/O, matching
browser/MCP schemas and actual tools/list serialization. Cover shared result
stories and accessibility, reload discovery, unknown-to-acknowledged-to-linked
recovery, null/error preservation, owner/task switches, offline/read-only/Trash
states, no duplicate create, source refresh and unchanged ordinary task editing
in real Planner/Tasks hosts on desktop, WebKit and 375 px touch. Live creation
and protocol installation remain separately gated by LIN-08.

## Terminal credential loss UX impact (2026-10-10)

**User outcome and frequency.** An individually connected account with a
confirmed unusable grant, mismatched refreshed scopes, or an exhausted local
refresh replay window keeps an accurate Reconnect state. Recovery is occasional
and remains in Settings → Integrations → Linear → the affected account.

**Existing journey and regression surface.** The credential repository marks
permission loss but retains the encrypted token and grant revision. A discovery
worker already holding that revision can subsequently restore healthy status.
The existing access service checks refresh authority before decryption; OAuth
reconnect uses retained subject/workspace identity rather than the old secret.
The account row, selected scope, linked task provenance and durable publication
receipts therefore need to survive credential erasure. Ordinary planning,
capture, local task editing, retained-source reading, independent accounts and
acknowledged local-link recovery must keep their current behavior.

**Current pattern evidence.** Revalidate the account-scoped recovery and retained
provenance decisions above against ADR 0052 and the Linear section of the UI
guide. The Stone/Figtree/Base UI brand and existing account actions remain
appropriate; no primitive, visual token or Storybook export changes. Linear's
[current OAuth documentation](https://linear.app/developers/oauth-2-0-authentication),
reviewed 2026-10-10, describes rotating refresh tokens and a bounded response-loss
replay grace. Uredan retains its existing conservative 25-minute deadline; no
failure starts a fresh clock. This extends the accepted recovery pattern, so a
second competitor workflow would not change the insertion point. No isolated
Uredan-owned OAuth application/workspace is available for live grant conformance.

**Options and recommended integration.** Keep the account's existing Reconnect
action and atomically overwrite all four encrypted-envelope fields with an
explicit non-secret erasure marker, clear token expiries, advance the grant
revision and remove that connection's refresh/discovery claims. The marker fits
the existing required-column constraints and cannot name a configured Linear
key: real key versions use deterministic `sha256-` IDs. Retaining ciphertext
after definitive loss leaves unnecessary authority material; deleting the
account would discard the existing reconnect context; nullable-column/constraint
changes are unnecessary. No provider revoke call is added because its cross-grant
blast radius is not live-certified. Transient/rate failures retain their token,
grant revision and original replay deadline.

**Before/after steps and states.** Standard-flow step delta is zero. Entry,
confirmation, cancellation, focus return, desktop/mobile layout, keyboard,
touch and reduced motion use the unchanged Settings and task-detail controls.
No new control or animation requires browser layout inspection. Existing loading,
empty, disabled, read-only and permission-required presentations apply. Terminal
loss prevents new provider work until explicit same-identity reconnect;
entitlements still govern local mutations. Wrong owner/provider, replaced grant,
expired worker and owner-deletion fences cannot erase a newer credential. All
local erasure/fencing changes roll back together on storage failure. This is
local credential cleanup, not task deletion or a claim of remote revocation.
Previously acknowledged/unknown publication receipts, linked tasks, Unlink and
Trash remain independent of provider-token availability.

**Verification plan.** First reproduce the stale healthy-state overwrite in
real disposable PostgreSQL. Cover invalid_grant and scope_mismatch erasure,
replay exhaustion without deadline extension, old refresh/discovery workers,
owner/provider/account isolation, rollback and same-identity reconnect. Prove
transient and rate failures preserve replay material, and rerun publication
and source-retention recovery contracts. Run root quality/boundary/schema/unit
gates, enabled serialized app/database integrations and relevant builds. CI
must validate the exact merged parents/tree. Live OAuth and release conformance
remain LIN-08/LIN-12 gates; this fix does not register or enable Linear.

Local verification: the pre-fix PostgreSQL test reproduced the stale healthy
overwrite. All 111 focused credential/publication cases pass. The enabled
serialized database suite passes 521 integration and 193 unit cases; 13
conditional migration-runner cases remain for CI. All 119 real application
PostgreSQL cases pass. Root quality/boundary/environment/MCP/plugin/recovery and
schema gates pass; full unit checks pass 2,312 app cases (119 conditional
PostgreSQL skips), with seven unchanged package suites cached. All three builds
pass, with unchanged web/Storybook builds reused. Disposable PostgreSQL is
removed after testing. Synthetic evidence does not establish live OAuth or
provider publication certification.

## Isolated OAuth application setup impact (2026-10-10)

**Outcome and frequency.** A maintainer can prepare one environment-specific
OAuth application configuration for the isolated LIN-03/LIN-08/LIN-12 live
tests. This is occasional development setup, with zero additional steps in
ordinary planning, connection consent, capture or issue review.

**Existing journey and access.** The runtime already uses an exact callback,
individual-user PKCE and initial read consent. Live verification still lacks a
Uredan-owned test application and synthetic workspace. The available browser
reaches Linear's login screen; it has no authenticated session for application
administration. No local Linear OAuth credentials are configured. Existing
third-party connector access cannot establish Uredan's declared grant behavior.
There is no product UI or shared primitive change; the Stone/Figtree/Base UI
guidance, stories, runtime gates and existing account journey stay applicable.

**Current evidence and options.** Linear's official
[OAuth application manifest](https://linear.app/developers/oauth-app-manifests)
and [OAuth](https://linear.app/developers/oauth-2-0-authentication) documentation,
reviewed 2026-10-10, support a JSON configuration and prefilled setup page.
Application names cannot include the provider name. Prefer a reproducible
minimal configuration over manual field copying. Reject automatic registration,
client-credentials/app actors, shared production callbacks and webhook setup.
The accepted OAuth administration pattern is unchanged, so a second product
comparison would not change the insertion point.

**Contract and states.** A local helper accepts an explicit development/preview
environment and exact app origin, emits one exact callback and only the
authorization-code grant, and defaults to private distribution. Public
distribution must be selected explicitly for multiple isolated workspaces;
it is installability, not directory approval or a permission grant. Production
origins, noncanonical origins, hosted HTTP, extra options and secret inputs are
rejected. The selected hostname still needs independent nonproduction checks.
The helper sends no network requests, creates no credentials and cannot change
runtime availability. It produces JSON or a setup URL for manual review.
Output-file conflicts fail without overwriting. Validation errors retain no
input values. Cancellation before manual registration has no provider effect.
Keyboard, touch, focus, loading, read-only and responsive product states are
unchanged because no application control is added. Maintainers complete login
and sensitive administration in Linear's own UI; generated artifacts contain
only public configuration, never tokens or client secrets.

**Verification plan.** Verify exact callback isolation, default-private and
explicit-public configuration, authorization-code-only output, rejection of
production/credential-bearing/noncanonical origins and unsupported arguments,
and non-overwriting CLI behavior. Validate representative development and
preview output against Linear's current published JSON Schema and record its
digest. Run root gates and CI before merge. Schema validation is setup evidence,
not live consent, targeted-field/default, UUID-recovery, revocation or rollout
conformance; those criteria remain open.

Schema setup evidence: development/private and preview/private/public output
validate with JSON Schema draft 2020-12 and URI format checks against the
published Linear schema retrieved 2026-10-10 (SHA-256
`dd2e8c1314eb17653cb96e7d21f46d263eaece2956c76bd8c1215338d922871a`).
The provider's authenticated creation form and live consent remain inaccessible
until a maintainer signs in. No app, credential, grant or source was created.

Local verification passes all 47 setup cases within the 292 script tests, root
format/lint/type/unit/architecture/environment/MCP/plugin/recovery gates and
the 55-migration schema check. The full app unit suite passes 2,330 cases with
123 conditional PostgreSQL skips; unchanged package suites reuse Turbo cache.
All three builds pass, with unchanged web/Storybook builds cached. No new
rendered-browser, PostgreSQL, authenticated setup-form or live-provider
conformance is claimed for this local configuration helper.

## Live OAuth application homepage correction (2026-10-10)

**Outcome and existing journey.** A maintainer can submit the generated private
development app without manually repairing its developer homepage. This extends
the occasional setup journey above; ordinary planning, Settings consent,
capture and reviewed publication gain zero steps. Brand, tokens, shared
components and the accepted ADR 0052 account journey remain applicable.

**Current evidence.** After the maintainer authenticated and explicitly confirmed
the Uredan workspace as isolated synthetic test data, the live creation form
rejected `http://localhost:3000` in its Developer URL field with “Must be a valid
URL”. The same form accepted `https://uredan.com` as the homepage and retained
`http://localhost:3000/api/integrations/linear/callback` as its only callback.
The resulting Uredan Development detail page confirms private availability and
that exact callback. Client-credentials and webhooks were off. Application
creation is now verified; read/create consent, refresh, revocation and provider
resource conformance are still unverified. The earlier inaccessible-form
statements above describe evidence before this authenticated session.

**Options and recommendation.** Use Uredan's public HTTPS homepage for
`oauth.client_uri`, independently of the environment-specific callback origin.
Reject a fabricated HTTPS localhost homepage, weakening callback isolation, or
another operator override for this fixed public metadata. The accepted setup
pattern is unchanged; a second product comparison would not alter this narrow
live-validation correction. Public homepage metadata grants no production
callback or data access.

**States and inputs.** Entry, manual review, cancellation, keyboard, touch,
focus, responsive and reduced-motion behavior stay in Linear's existing form.
The helper remains offline, secret-free and non-overwriting, with unchanged
validation/error behavior and private distribution by default. No Uredan
loading, empty, disabled, read-only, rollback or destructive state changes.
The generated configuration creates no credential or grant by itself; both
runtime gates stay off. The separately approved private app's generated client
credentials are retained only in ignored local configuration with mode 0600.

**Verification plan.** Regress the failed HTTP-localhost setup case by asserting
the public HTTPS homepage and exact HTTP-localhost callback separately. Cover
development and preview origins, preserve all production-origin and secret
rejections, rerun the setup suite and root quality gates, and revalidate the
generated manifest against the published provider schema. Treat the live
application detail page as setup evidence only, not consent or rollout evidence.

Local validation passes all 48 setup cases within 293 script cases, root
format/lint/type/unit/architecture/environment/MCP/plugin/recovery gates, the
55-migration safety check and all three builds. Eight unchanged package test
suites and two unchanged product builds reuse Turbo cache. Development/preview
private/public manifests pass draft 2020-12 plus URI validation against the
published schema digest recorded above. No fresh PostgreSQL or rendered Uredan
journey is claimed for this public-metadata correction.

## Reserved workflow category compatibility impact (2026-10-10)

**Outcome and existing journey.** A selected team's destination metadata can be
read when its complete workflow catalog includes Linear's reserved Duplicate
status. This repairs occasional issue preparation inside existing task details;
ordinary planning, source capture and local task completion gain zero steps.
ADR 0052, the Linear UI guide and Stone/Figtree/Base UI guidance stay applicable.
No new control, component, token or navigation is needed.

**Live evidence and access.** In the explicitly confirmed synthetic workspace,
the maintainer-authorized user/PKCE flow returned exactly `read`, a rotating
refresh token and validated workspace/viewer UUIDs. Team enumeration, four
issue projections, exact issue refetch and empty project catalog/projection
reads pass through the actual provider adapter. A real refresh followed by
simulated response loss recovers the same replacement access/refresh tokens
on replay, preserving identity and exact scope. These are provider-adapter
observations, not deployed Uredan authentication or full connector certification.
The grant is encrypted in owner-only local files; no source is mutated.

Destination lookup fails despite a complete, valid Backlog catalog because the
provider returns the additional `duplicate` category. Linear's current official
[issue-status documentation](https://linear.app/docs/configuring-workflows),
reviewed 2026-10-10, confirms this reserved system-managed status. Existing
read-only work projections already preserve bounded unfamiliar source types.
The exact accepted preparation pattern is unchanged, so another competitor
comparison would not affect this compatibility repair.

**Options and recommendation.** Accept bounded canonical provider category
tokens in the internal complete catalog, include every state in its authority
digest, and continue selecting only the exact documented Backlog or Triage
candidate. Reject filtering unknown states out of the catalog, which would
weaken digest binding, or guessing an unknown default. Adding only Duplicate
to a closed catalog enum would reproduce this failure on a future unrelated
category. Candidate output remains version 1 with `liveVerified: false` and
`publicationAuthorized: false`; no public browser/MCP schema or issue writer
authority changes.

**States and inputs.** Keep fixed read selection sets, selected team/project
fences, exact identities, complete-page checks, bounded metadata and rejection
of partial/error/foreign/archived/ambiguous metadata. Unknown-only catalogs and
an unknown selected Triage default remain unavailable. Entry, cancel, focus,
keyboard, touch, 375 px, reduced motion, loading, read-only, offline and rollback
use the existing preparation states; no rendered-layout change applies.
Catalog compatibility never grants permission, publication, external editing,
local task-lifecycle changes or destructive behavior. Both runtime gates stay
off pending the remaining live conformance.

**Verification plan.** First reproduce the live Duplicate failure with
synthetic provider and application fixtures. Verify a lower-position unrelated
category cannot replace Backlog, all category changes alter the complete digest,
and output remains unverified/unavailable for publication. Preserve existing
unknown-default, ambiguity, partial-error and identity-fence tests. Repeat the
specific live destination read after the fix, then run affected unit tests,
root gates, relevant builds and exact-merge CI. Retain only bounded verdicts,
machine categories and counts; never credentials, workspace identifiers or
raw provider payloads.

**Verified outcome.** The four added mixed-category cases first reproduce the
catalog rejection in the provider/application suites. After the fix, the same
live selected-team destination read passes, resolves Backlog and produces a
valid complete-catalog digest, while keeping live verification and publication
authority false. Malformed category tokens, an unknown-only catalog and an
unknown Triage default remain rejected. All root quality, architecture,
environment, MCP, plugin and recovery checks pass: 2,339 app and 522 application
unit cases, with 123 conditional app PostgreSQL cases skipped locally. Five
unchanged package test suites reuse cache. The 55-migration safety/schema check
and all three builds pass; unchanged web/Storybook builds reuse cache. No new
rendered UI, hosted-authentication, PostgreSQL execution or physical-device
evidence is claimed by this catalog repair.

A separate read-only introspection of the deployed public schema on
2026-10-10 finds `issueCreate`, all ten researched candidate input fields and
no mutation name matching an issue draft. Its fixed query SHA-256 is
`8ee63ab846c26df3732fdda2739dffcb5e7d3960b2467e721581e9bef2179e96`.
This establishes schema presence only, not targeted-field permission,
duplicate safety or support for unsent native drafts. The exact
`read,issues:create` user/PKCE consent is prepared separately for action-time
maintainer approval in the same isolated workspace. No create grant or provider
resource mutation has occurred, and runtime registration/enablement remains off.

## Targeted creation and exact recovery evidence (2026-10-10)

The maintainer subsequently approved the exact `read,issues:create` grant and
synthetic field, duplicate-dispatch and response-loss tests in the isolated
workspace. The [dated live conformance record](./linear-live-conformance-2026-10-10.md)
supersedes the preceding pending-consent observation: targeted creation, five
optional fields, caller UUID, duplicate rejection and exact response-loss
recovery now have actual provider evidence. The real application coordinators
and disposable PostgreSQL also verify one concurrent dispatch, acknowledgement
before linking, recovery with creation disabled, abrupt-process-exit recovery,
and non-dispatch after task/grant revision changes. Cancellation and same-user,
same-workspace grant overlap/revocation have bounded live evidence.

This investigation changes no product steps, controls, focus, layout, mobile,
keyboard, touch, read-only or rollback behavior. Optional field permission does
not add property synchronization or export controls. Linear normalizes plain
backlinks in descriptions, so reviewed outbound content and exact resource
recovery remain distinct checks. Duplicate errors do not authorize redispatch.
Preparation stays in Uredan; confirmation publishes a real issue rather than a
native unsent draft. The record explicitly separates provider, application,
database and authentication boundaries, fixture corrections, side effects and
remaining gates. Compatible-project/Triage/default fixtures, further permission
and independent-identity cases, notifications and hosted/physical-device rollout
proof were outstanding at that checkpoint. Inert v1 semantics and all runtime
gates stay intact.

## Project and changed-default live evidence (2026-10-10)

The maintainer approved the disposable project and intake team. The
[dated destination follow-up](./linear-destination-conformance-2026-10-10.md)
verifies project assignment, Triage routing and explicit Todo under the exact
targeted grant. With Triage off and UI default Todo, two real omitted-status
creates instead enter Todo, with and without a project. This contradicts the
documented Backlog candidate. The existing destination/review v1 remains inert;
the new enabled version must bind and disclose the actual verified default,
reject ambiguity/change and avoid an invisible explicit-status override.

Five issues were created, with UUIDs held before I/O and no redispatch after
failed assertions. Triage was restored on the disposable team, Todo retained,
and the original team unchanged. Exact subscriber reads, bounded Inbox
checkpoints and the Triage configuration side effect are recorded with their
limits. An excluded project's empty filtered team metadata remains a conservative
invalid response, not proof of an authoritative out-of-scope retained source.

This provider investigation adds no product step, control, focus transition,
layout, keyboard, mobile, touch, rollback or destructive behavior. The accepted
task-details review pattern and brand/UI guidance remain applicable. Its
enablement verification must cover actual current default metadata, a changed
destination before dispatch, project compatibility, browser/MCP parity and the
existing durable unknown-result hold. Independent workspace/user tests await
the maintainer's identified session; remaining permission, lifecycle and hosted
rollout evidence stays open. No connector certification is inferred.

## Configured-default context v2 UX impact (2026-10-10)

**Outcome, frequency and baseline.** Future occasional issue preparation in task
details must disclose the actual selected team's default. The accepted inline
review, Available work and Settings journeys remain the baseline; the current
browser/MCP review stays unavailable and version 1 stays frozen. The live native
composer and five provider fixtures in the dated follow-up establish the exact
metadata mismatch. This is a narrow extension of the accepted Linear/Gmail
preparation research, not a new workflow; another competitor comparison would
not change the choice. Stone/Figtree/Base UI guidance, tokens and assets remain
appropriate. No running Uredan layout is changed by this internal read context.

**Options and decision.** Add a separate internal v2 resolver and fixed read
that bind the configured `defaultIssueState` alongside complete workflow and
Triage metadata. Choose exact Triage when enabled, otherwise the exact configured
state. Reject guessing first Backlog, rewriting inert v1, dropping unknown
catalog states or forcing an undisclosed status in the create call. The context
remains `liveVerified: false` and `publicationAuthorized: false`; a later enabled
review/driver must separately consume certified evidence and versioned adapters.

**Steps and states.** Standard planning/capture/review step delta is zero. No
entry, completion, cancel, focus-return, keyboard, touch, 375 px, zoom, reduced
motion, loading, read-only, offline, optimistic rollback or destructive UI
behavior changes. No new primitive or Storybook export is needed. Missing,
unknown, archived, conflicting, foreign or incomplete default/workflow metadata
fails closed. Selected-team/project and owner/workspace/viewer fences, bounded
requests, complete pages, before-request authority and rate-limit behavior remain.
Digest binding includes the configured pointer even when Triage wins, every
catalog state and selected restrictions. A metadata read grants no mutation
authority and a new context cannot authorize an old review handle.

**Verification plan.** Reproduce Todo-versus-Backlog in the separate v2 unit and
provider fixtures; preserve v1's exact output/query. Exercise Triage, missing and
foreign pointers, conflicting relation/catalog metadata, unknown defaults,
unrelated reserved categories, digest changes/stability, partial errors, incomplete
pages, scope rejection, before-request and rate-limit fences. Repeat only the
real fixture metadata reads with the new adapter; no additional issue is needed.
Validate the added fixed query against the pinned official schema, run relevant
root/package gates and builds, and retain runtime/transport/default-off limits
in the PR. Public enabled review and full hosted journeys remain separate gates.

**Verified outcome.** The separate v2 resolver and fixed provider read now pass
the configured-default/Triage, identity, complete-catalog, scope, digest,
partial-error and request-authority cases. Focused destination/review regressions
pass (92 application and 81 provider tests). Actual metadata-only reads of the
approved fixture resolve Triage when on, configured Todo when off and Triage
after restoration; v1 continues to report its documented Backlog candidate in
the off case. No additional issue was created. All eight fixed reads validate
against official SDK schema commit `7d2bc4279f1887cf763c59f9a173d9c590620023`,
verified Git blob `d8934579de8d31152bd189c4612b14b9e103bf94`. These metadata
checks do not authorize an enabled review or an installed driver. Production
review still uses v1; v2 has no runtime consumer.

## Identity conformance follow-up (2026-10-11)

The [dated live record](./linear-identity-conformance-2026-10-11.md) verifies one
issue's exact UUID identity through a reversible team move and one project identity
through two selected team paths. Mutable identifiers/URLs and team eligibility
remain projections; the fixture associations were restored without creating an
additional issue. Current official Linear issue/project guidance was revalidated.
This extends the accepted identity pattern with provider evidence, with zero
Uredan journey steps, UI states or capability changes. Existing capture and
source-link deduplication tests remain separate from these provider-only reads.
Independent identities/workspaces and the complete hosted journeys still gate
registration and enabled publication.

## Production validation sequence amendment (2026-10-11)

The owner directed continuing without the second isolated workspace/user and
testing those cases after production deployment. The
[accepted amendment](../adr/0052-linear-work-sources-and-reviewed-issue-creation.md#production-validation-amendment-2026-10-11)
and [validation plan](./linear-production-validation-2026-10-11.md) supersede that
predeployment identity prerequisite. Continue implementation, protected merges
and default-off deployment; then validate only identified synthetic owners on
the exact deployed version before cohort expansion. Existing live evidence is
retained with its limits and independent-identity cases remain deferred.

The plan records zero standard-flow step/layout/control changes and confirms
the accepted brand, responsive, keyboard/touch, focus, disabled/read-only,
rollback and whole-journey contracts. A separately versioned enabled review,
installed exact publication/recovery driver and relevant implementation checks
are still required; the amendment does not turn the inert v1 into an enabled
contract or claim full certification.

## Disabled manifest registration UX impact (2026-10-11)

**Outcome and baseline.** Complete LIN-02's immutable manifest registration so
the implemented read/capture adapters can be deployed for later identified
synthetic-cohort verification. This is a narrow extension of the accepted
Settings/Available-work/source-details journey and the production-validation
amendment. Existing running-product, Storybook and host-test evidence remains
applicable: this change composes no UI or new public capability. Brand, tokens,
assets, Stone/Figtree and Base UI guidance remain appropriate.

**Decision and alternatives.** Append the exact existing Linear v1 manifest's
canonical fingerprint to immutable history and register that version. Reject
enabling rollout flags, copying development grants, mutating existing history,
claiming a live certificate, or installing the unverified v1 publisher through
registration. Read/capture still require the existing platform/provider gates,
valid environment-specific keys/OAuth configuration and protected owner cohort.
The enabled default-aware review and production dispatcher remain separate work.

**Journey and states.** Standard planning, capture and completion step delta is
zero. No new control, destination, modal, keyboard/touch behavior, focus change,
loading/empty/error, 375 px, reduced-motion, read-only/offline or destructive
behavior is added. With flags off, presentation and provider work stay disabled.
Only an explicitly configured synthetic cohort can later use the existing
controls. Wrong/missing cohort, invalid configuration or modified manifest stays
unavailable. Source cleanup and acknowledged local recovery keep their existing
contracts. Rollback disables provider reads and creation; additive storage and
immutable history remain for a forward fix.

**Verification plan.** Run manifest history/append-only and policy-scope tests,
actual default-registry presentation and discovery checks with valid, absent,
wrong-owner and disabled gates, and prove publication stays unavailable even
with all flags set. Re-run relevant root/MCP/architecture/environment/schema
gates, builds and required CI browser/database lanes. Preserve GitHub/Gmail
fingerprints and frozen Linear v1 review. This registration does not pass the
deferred independent-identity tests or authorize general availability.

**Verified outcome.** The canonical v1 manifest is registered and pinned without
changing its content or earlier provider fingerprints. Actual default-registry
discovery/presentation/observation cases enforce the configured owner and read
gates. All 123 serialized authenticated app PostgreSQL cases pass, including
browser/MCP publication remaining unavailable with every flag set and no durable
operation created. The initial unit run exposed an old empty-default-registry
test assumption; an explicit empty registry preserves that rejection and a new
actual-registry case checks owner isolation. The successful full root run passes
2,357 app cases; relevant application/MCP tests, schema/root checks and builds
also pass. The disposable database was removed. These are synthetic transport
and storage checks, not a hosted Linear or independent-identity certificate.

# Installed reviewed publication v2 UX impact (2026-10-11)

## User outcome and frequency

An owner occasionally turns one active Uredan task into one real Linear issue
after reviewing the exact destination, edited title and explicitly included
description. This increment installs the server publisher and exact-result
recovery for that accepted journey. The browser editor remains preparation-only
until its separately verified confirm/result composition ships.

## Existing journey and regression surface

The existing Task Details secondary action opens the inline editable review;
account/team/project selection, optional notes, Review issue, expiry, permission
handoff and Cancel already preserve the original task and focus. Review v2 binds
the actual configured team default or Triage context. Existing publication
receipts expose Checking creation, Finish linking and retained-source Open.
Read/pending/local recovery remain usable with provider gates off. Frozen review
and publication v1 must never acquire v2 publication authority.

## Current pattern evidence

Revalidated ADR 0052, the original research below, the exact Linear/Gmail review
pattern in the product UI guide, current shared review stories, browser/MCP
routes, database receipt tests and the native Task Details journey verified in
PR #719 (desktop, WebKit and 375 px touch). Brand, logo, Stone light/dark tokens,
Figtree, Base UI and existing primitives remain applicable. Linear's current
[OAuth documentation](https://linear.app/developers/oauth-2-0-authentication)
still distinguishes individual user consent and targeted `issues:create`
(including attachment authority); the fixed adapter creates no attachment.
Its [GraphQL guide](https://linear.app/developers/graphql) and the dated live
targeted-scope/default/recovery records support real issue publication, rather
than an unsent provider draft. This exact accepted pattern needs no new surface
or additional competitor workflow research.

## Options and rejected alternatives

Choose a separately versioned publish request sharing the existing durable
single-dispatch coordinator and receipt storage. Reject enabling the frozen
Backlog-based v1 protocol, translating a v2 handle into v1 authority, client
supplied results, retrying ambiguous creates, a new integration destination,
attachment mutations, broader write/admin scopes and implicit task sync.

## Recommended integration and before/after steps

The new browser route and matching MCP tool accept the exact v2 review and
explicit visibility/notification confirmation. Reserve one UUID before durable
intent, repeat current principal/owner/write/deletion/grant/scope/catalog/policy
checks, then permit one fixed provider mutation. Persist acknowledgement before
atomic local linking. Standard Planner/capture/edit/completion step delta is zero;
this backend increment adds no UI step, focus transition, modal or shared export.
Both provider gates remain off in the protected production deployment. Only an
identified synthetic cohort may later exercise publication under the accepted
postdeployment validation plan; missing independent identities are not certified.

## State, responsive, accessibility, and data contract

Preparation and cancel have no external effect. Stale review, missing targeted
permission, read-only/expired entitlement, deleted/finished/linked task, replaced
grant, excluded account/resource or rollout stop block new dispatch. Once any
provider attempt is possible, network/error/timeout/partial response retains
Checking creation; absence never means noncreation. Exact read recovery uses only
the reserved issue and a current individually authorized reader in the original
immutable workspace/viewer. Unsupported protocol fingerprints and changed or
inaccessible tuples retain the hold. Local acknowledged linking bypasses new
provider gates/disconnect while retaining owner/write/deletion authority.
Replay never issues a new create. No public response or telemetry exposes
credentials, reviewed descriptions, dispatch tokens or private receipt digests.
Desktop, narrow/touch, keyboard/focus, reduced motion, loading/empty/offline/error,
permission, disabled and cancellation presentation retain the existing review
and result contract; no visual/layout change is made in this increment. There is
no destructive action, remote Undo or optimistic task mutation.

## Verification plan

Cover v1/v2 digest and handle separation; strict browser URI/input/output,
same-origin/limiting and MCP scope/audit parity; real fixed transport authority
checks and exact identity validation; durable concurrent dispatch, response loss,
acknowledgement-before-link, local/remote recovery under each kill switch,
changed review/default/grant/task/project, wrong owner/viewer/workspace,
read-only/deletion and unavailable exact reads. Use disposable PostgreSQL and
synthetic authenticated adapters for the full route/application/provider/receipt
flow; deterministic provider responses are not hosted or second-identity live
evidence. Run the relevant root, package boundary, MCP, database and build gates.
Subsequent UI confirm work must verify the full desktop/375 px keyboard/touch
journey and shared stories before composition. The existing postdeployment plan
retains hosted and independent-identity checks before broader rollout.

# Exact project selected-scope loss UX impact (2026-10-11)

**Outcome and existing journey.** A linked project that loses its last selected
team becomes unavailable for that account without degrading other resources or
changing its Uredan task. The exact live read in the accepted identity research
returned a complete empty filtered team connection in the
[dated identity follow-up](./linear-identity-conformance-2026-10-11.md). The current adapter rejects
that projection as invalid, so scheduled reconciliation degrades the whole
connection. Trace the fixed exact query, strict response/identity parsing,
connection-scoped stale observations, retained-source projection and existing
unavailable-source stories/native flows before changing this classification.
This extends the accepted source-loss pattern, not a new workflow. Brand/UI
guidance, Stone/Figtree/Base UI, tokens, assets and shared primitives remain
appropriate; no component, control, destination or standard planning step changes.

**Options and decision.** Keep partial, malformed, foreign or ambiguous metadata
as a conservative failed refresh. For an exact project UUID read with validated
viewer/workspace, project URL/kind and complete nested team/member responses,
classify an empty selected-team join as this account's out-of-scope resource.
Do not broaden the query to unselected teams, fabricate a team, delete the
resource, infer provider deletion or alter any publication recovery proof.
The current fixed query and operation/field allowlist remain exact. List/catalog
rows without a selected team remain invalid; only the named exact read supplies
the narrow scope-loss evidence. The same adapter serves browser/MCP observation
and scheduled reconciliation.

**States and regression surface.** Available work excludes the stale observation;
retained Task details keeps minimal provenance and its existing Source link
unavailable presentation until a currently authorized account confirms access.
An independently authorized account may still supply that access. Incomplete
pagination, wrong viewer/workspace/UUID/URL, GraphQL errors and malformed content
do not become authoritative absence or scope loss. Completion, cancellation,
archive, rename/move and project membership updates alter source context only;
task title, notes, placement, priority, due and completion remain canonical.
Offline/read-only/Trash, keyboard/touch/375 px/focus, loading/error and reduced
motion retain the existing source component states; no new interaction needs a
shared primitive or story. Rollback returns to conservative connection degradation
and preserves identities/tasks/links. No destructive action or remote mutation
is introduced.

**Whole-journey verification.** Exercise strict exact-read scope classification
and all adversarial partial/identity/URL cases, plus list/catalog rejection. Use
the scheduled route/application/fixed-provider/PostgreSQL path to prove only
this account's observation becomes stale, other resources remain healthy, source
Open becomes unavailable without task/link mutation, and a later exact valid
project read restores availability. Cover provider completion/cancellation,
archive and mutable identifiers/URLs with fixed UUIDs and independent local
task states. Run root/MCP/boundary/schema checks, affected unit/database suites,
builds and protected exact-merge CI. Existing unavailable-source native flows
provide presentation regression coverage. Hosted independent-access and lifecycle
evidence remains deferred to the staged production cohort.

**Focused local evidence.** All 42 provider cases and 26 actual scheduled
route/application/provider/PostgreSQL cases pass. Thirteen new provider cases
cover the exact positive classification and malformed/partial/foreign metadata,
UUID/URL substitution, GraphQL errors and continued list/catalog rejection.
Three new PostgreSQL cases prove scope loss and later restoration for active,
completed and Trash tasks: the named source loses only its active backlink,
the connection/other issue remain healthy, canonical task rows and the exact
link remain unchanged. These synthetic responses reproduce the dated live
empty-join shape; they do not add live identity, hosted or deletion evidence.
