# Azure DevOps work sources UX impact

Status: accepted product and interaction contract for issue
[#372](https://github.com/uredan-app/uredan/issues/372). No provider is
registered or enabled by this document.

Reviewed: 2026-08-24

Related decisions:

- [ADR 0012: MCP-first application access](../adr/0012-mcp-first-application-access.md)
- [ADR 0038: Read-only GitHub work sources](../adr/0038-read-only-github-work-sources.md)
- [ADR 0040: Bounded provider-neutral integration platform](../adr/0040-bounded-provider-integration-platform.md)
- [GitHub work sources UX](./github-work-sources-ux.md)
- [Provider-neutral integrations UX](./integrations-ux.md)

## Decision summary

Azure DevOps extends the accepted provider-neutral **Available work** journey;
it does not add a destination, inbox, automatic import, issue-tracker view, or
recurring Planner step. A Uredan owner may connect one or more supported
Microsoft Entra organizational identities in **Settings -> Integrations**,
select Azure DevOps organizations and projects for Boards plus repositories for
Repos, inspect active unlinked work items and active pull requests including
drafts,
and explicitly create one linked Uredan task through **Add**, **Add to...**, or
a completed valid desktop drop.

Azure DevOps remains authoritative for the work item or pull request. Uredan
remains authoritative for the resulting task and every Uredan lifecycle and
planning field. Provider state is informational and never completes, reopens,
moves, prioritizes, or deletes a Uredan task.

Version one is limited to Azure DevOps Services and delegated Microsoft Entra
OAuth for organization-backed accounts. It has no personal access token (PAT)
fallback, deprecated Azure DevOps OAuth app, Azure DevOps Server support, or
MSA-only fallback. Microsoft currently documents that Entra apps do not
natively support Microsoft account users for the Azure DevOps resource, so the
product must disclose that limitation before consent and fail without asking a
user to paste a PAT.

The provider reads only a bounded metadata projection. Azure DevOps requires
the broad `vso.code` read permission for repository and pull-request metadata;
there is no narrower pull-request-metadata permission. That grant does not
authorize Uredan product code to read source. A method-and-path endpoint
allowlist, explicit response projection, raw-payload rejection, privacy-safe
telemetry, and conformance tests are therefore release gates rather than
implementation advice.

The existing neutral brand tokens, type, radii, icons, focus treatment, and
Available work hierarchy remain sufficient. This contract adds no provider
color family, Uredan logo variant, design token, animation, or one-off product
primitive. A later UI slice must generalize the public `AvailableWorkPanel`
through `@uredan/ui`, use a provider-approved mark only as subordinate
recognition metadata, and extend its Storybook interaction/accessibility states
before composing Azure in Planner or Tasks.

## Evidence method and access limitations

This review used current repository code, shared component stories, accepted
Uredan research, official Microsoft platform and REST documentation, and
first-party competitor help material. The running Azure journey was not
launched: the source tree now has an inert manifest, strict data adapter, pure
Entra boundary, persistence repositories, and an inert strict read transport,
but no registered provider, runtime construction path, callback route, Entra
application, test tenant, or synthetic Settings fixture. A live Azure path
therefore still does not exist to exercise. The existing Uredan journey was
traced in code, stories, and tests.

No live Sunsama, Akiflow, Morgen, Linear, Microsoft Entra, or Azure DevOps
account was used. Competitor evidence therefore records documented interaction
patterns rather than unverified screen geometry, mobile behavior, or keyboard
support. Microsoft documentation was reviewed as the platform authority, but
tenant consent policy, Conditional Access, organization membership, and
project permissions can still vary. Provider implementation must revalidate
the exact Entra consent and Azure DevOps REST behavior in isolated nonproduction
before rollout.

### AZDO-03 implementation revalidation

The first connection slice was revalidated on 2026-08-24 against Microsoft's
current Entra authorization-code, ID-token, and Azure DevOps resource guidance
plus the existing Google Calendar and GitHub connection code. It establishes
only the server-side trust seam: the organization-only Entra v2 authority,
exact callback-path and HTTPS contract, code-only response, PKCE S256, opaque
state and nonce inputs, the fixed Azure DevOps resource `/.default` request,
server-side code and refresh exchange, and verified tenant-bound issuer,
audience, object, subject, and nonce claims. An unverified GUID tenant claim is
used only to choose that tenant's fixed-host signing-key endpoint; the resulting
signature, exact issuer, and verified tenant must agree before any identity is
accepted. It rejects the consumer tenant and never requests `email`, Microsoft
Graph, PAT, legacy OAuth, client credentials, or a dynamic Azure DevOps scope.

The token response must confirm exactly `vso.profile`, `vso.work`, and
`vso.code` before a grant is accepted. Partial prior `.default` consent fails
closed and can start a new transaction with Entra's forced-consent prompt;
unexpected read, write, manage, or other-resource scopes fail as configuration
errors. This response proves only the permissions on that Azure DevOps token.
The Entra registration still needs separate provider-console and nonproduction
evidence that it contains no Graph, write, or unrelated API permissions; the
access token stays opaque in application code. Refresh keeps the last exact
confirmed bundle when Entra omits unchanged scope metadata and revalidates any
scope metadata that Entra does return. Rate limits, server failures, and
`temporarily_unavailable` remain retryable instead of changing connection
health to reconnect-required.

This slice changes no rendered surface and adds zero steps or focus
transitions. The accepted Settings sequence, 375 px behavior, keyboard/touch
contract, loading and recovery states, and broad-code disclosure remain the
gate for the later persistence and UI slices. The provider remains absent from
the runtime registry, so the new transport cannot be reached by a browser,
worker, or MCP client.

### AZDO-03 resource-persistence revalidation

The first selectable-resource persistence slice revalidated the accepted
connection-independent identity and per-account observation model against the
current connection repository, the Azure account/project/repository projector,
ADR 0042's live GitHub source-link transition, and the provider-neutral policy
planner. It remains infrastructure-only: there is no rendered state, route,
worker, provider call, Settings response, browser capability, MCP tool, or
offline protocol. The standard journey still gains zero steps, focus moves,
touch targets, loading states, dialogs, destinations, or destructive actions.

Canonical `integration_source_resources` rows retain only owner-scoped exact
identity, digest, and inert lifecycle/version state. A database CHECK recomputes
the established v1 digest from the full raw tuple, while the unique key stays
bounded; organization, project, and repository names never enter identity.
Each `integration_resource_observations` row belongs to one exact connection
and provider subject and owns its full label, selection, availability, health,
and confirmation state. The first observation shape is CHECK-constrained to
`azure_devops`. A provider-bound resource foreign key prevents cross-provider
canonical grafts, the Azure-only repository and reads verify the exact
connection subject/provider, and the provider-bearing parent FK keeps parents
within that connection and provider. The same exact resource through two
accounts is therefore one canonical identity with two independently
renameable, selectable, recoverable, and purgeable observations rather than
one merged projection. A second provider writer remains gated on a separately
reviewed online subject-provider key/FK expansion rather than weakening this
boundary.

The repository fences provider confirmation with the connection's exact
subject and grant revision, keeps replay version-stable, rejects out-of-order
or same-time conflicting snapshots, and uses an expected observation version
for selection. A later identical provider confirmation advances freshness but
not that semantic selection version. Selecting a child requires its retained
parent; deselecting a parent atomically deselects its descendants.
Provider-unavailable resources cannot be newly selected, while existing local
selection is retained for a later truthful recovery state. Tombstoned
canonical resources cannot be reselected. These semantics are server-side
preparation for the already accepted inline Settings flow, not a reachable
substitute for its responsive, keyboard, touch, focus, loading, empty, error,
disabled, recovery, and confirmation behavior.

### AZDO-03 Settings server-vertical revalidation

The default-off account-administration server vertical was revalidated on
2026-08-30 against the accepted Settings sequence above, the live Google
Calendar and GitHub account-administration patterns, the existing Entra/read
transports, and the additive connection/resource repositories. Its future user
outcome remains occasional setup and recovery in **Settings -> Integrations**:
connect one work or school account, return to the same provider group, inspect
and select an organization/project/repository hierarchy, refresh or reconnect
one account, and disconnect locally. It adds no top-level destination,
onboarding step, Planner prompt, recurring action, automatic import, or source
mutation.

This slice intentionally stops before production Settings composition. The
normal journey therefore still gains zero visible steps, focus moves, touch
targets, loading states, dialogs, or narrow-viewport layout changes. It does
add the authenticated, owner-scoped HTTP boundary needed by that later
controller. ADR 0043's account-administration exemption applies: no MCP tool is
required for Connect, callback, account/resource readback, reconnect, refresh,
versioned selection, or Disconnect. Azure remains absent from the provider
registry, Available work, capture/link capabilities, workers, and MCP. The
accepted responsive, keyboard, focus, loading, empty, error, disabled,
read-only, rollback, destructive-confirmation, and broad-`vso.code` disclosure
states remain implementation gates for the future controller; this server
vertical alone does not complete the Settings issue.

OAuth authorization is a same-origin POST backed by a one-time durable state,
session HMAC, encrypted PKCE verifier/nonce, and exact callback. Callback
consumption rechecks the owner's rollout cohort so removing the owner or
disabling the provider cannot be bypassed by an in-flight authorization. A
fresh callback also rechecks writable entitlement after consuming its
transaction; read-only access terminalizes that transaction as an error before
any authorization-code exchange, while Disconnect stays available for cleanup.
A partial first grant can restart Connect with the explicit
`repair_permissions` intent, which uses Entra's forced-consent prompt without
pretending an unpersisted account can Reconnect. Duplicate-account completion
returns the existing account without using or persisting the new grant and
without rediscovering or marking the old account healthy. An omitted Entra
display name falls back only to the validated Azure DevOps profile label.
Creation opportunistically removes expired Azure transactions under the owner
lock and caps retained transactions at 20 per owner, so abandoned attempts are
bounded before a separate cleanup scheduler exists.

Discovery persists Degraded/Syncing before its first provider resource call;
only a complete confirmation transitions the connection to Healthy. Callback,
reconnect discovery, and manual refresh first acquire one database-backed,
short-lived claim for the exact connection. The leader renews that claim during
bounded enumeration; a concurrent manual follower returns HTTP 202 as
coalesced without refreshing a token or calling Azure. Grant refresh, failure
health, cleanup, and resource confirmation are fenced by the claim token,
expiry, and current grant revision. The complete resource snapshot, omission
set, Healthy transition, and claim deletion commit atomically, so an expired
worker cannot publish or degrade its successor. A future retry hint on either a successful or failed Azure response
stops the pass, persists the deadline, and makes manual refresh return HTTP 429
with bounded `Retry-After` until the deadline. An unavailable organization is
retained as the smallest degraded resource while unrelated organizations and
the usable connection remain healthy. An unavailable repository area or one
project's repository list omits only the affected repositories from the
complete snapshot. A durable organization/project omission child retains
`permission_required` separately from provider unavailability, including when
no repository observation exists yet. That makes first-connect Repos recovery
different from a verified empty repository list without making Boards
unavailable. The next complete pass atomically replaces or clears omissions;
known omitted repository observations never remain falsely healthy. Connection-wide
token, provider, and rate-limit failures remain connection health.

Selection is server-gated independently from consent. Repository selection
requires Repos; organization and project ancestors require Boards or Repos so
a Repos-only hierarchy remains configurable without enabling Boards. A disabled
direction blocks new selection but not deselection cleanup. Mutations retain
same-origin checks, entitlement enforcement where applicable, owner/resource
predicates, and observation-version CAS. Disconnect remains available for
read-only/disabled cleanup, purges the local encrypted grant and observations,
preserves Uredan tasks, and reports Microsoft remote revocation as unconfirmed.

Whole-journey verification for this slice covers default-off configuration,
owner cohort removal, callback writable-entitlement loss, exact callback and
forced-consent intent, unsupported and duplicate accounts, fallback labels,
encrypted/hashed persistence, complete
organization hierarchy, resource-scoped and connection-scoped failures,
retry deferral, omitted-resource recovery, Boards-only and Repos-only gates,
same-origin/read-only route behavior, no-store/static errors, local disconnect,
database owner/CAS invariants, and architecture/environment contracts. Live
Entra consent, provider-console permission inventory, rendered Settings states,
375 px/touch/keyboard/focus behavior, Storybook accessibility, Available work,
capture, browser/MCP parity, and production rollout remain explicit later
evidence.

### AZDO-04/AZDO-05 item-persistence revalidation

The next inert slice adds complete item-observation persistence without making
Azure discovery reachable. One collection is the complete zero-or-more set for
one connection, selected terminal scope, and item kind: a project owns its
Boards work-item set and a repository owns its Repos pull-request set. The
canonical sorted set receives an exact digest and monotonic generation. Exact
replay does not churn that generation, an older complete set is ignored, and a
different set at the same confirmation instant fails closed. A confirmed empty
set is not “no data”; it stales every previously retained observation in that
exact collection.

Each work item or pull request reuses the owner-scoped canonical identity in
`integration_source_resources`. Separate connections observing the same exact
item retain separate complete observations instead of merging account state.
An observation contains the entire bounded provider-neutral projection from
the adapter, including its provider-state label and normalized category:
`proposed`, `in_progress`, `resolved`, `completed`, or `removed` for Boards;
and `active`, `completed`, or `abandoned` for Repos. It also retains the bounded
type/title, lifecycle, owner relationship, validated backlink,
revision/projection digest, provider timestamps, last confirmation, and capture
availability. No raw response or partial field from another account is used to
invent state.

Replacement is fenced by the exact Azure connection subject and current grant
revision. The complete organization/project or
organization/project/repository chain must be observed by that connection,
selected, available, untombstoned, and confirmed at the same grant revision.
The caller also supplies the terminal, parent, and optional root observation
versions captured before its provider fetch. Any selection, availability, or
resource refresh during that fetch changes a version and makes the stale write
conflict. Read projections recheck those persisted versions plus the live
connection, full selected scope chain, canonical item lifecycle, and retention
deadline, so toggling a scope off and on cannot resurrect unrefreshed content.
An omitted item is marked stale and immediately becomes unavailable for
capture; omission does not tombstone its canonical identity, unlink anything,
or mutate a Uredan task. Boards revisions and provider `ChangedDate` cannot move
backward. A later same-revision presentation refresh may reflect a renamed
scope, resolved backlink, or reviewed state-catalog context under a fresh scope
fence; same-confirmation equivocation still conflicts.

Every confirmed observation records `retention_expires_at` exactly seven days
after `last_confirmed_at`; expired rows project stale and capture-disabled.
Confirmation instants more than five minutes ahead of the trusted server clock
are rejected. The deadline is still only a cleanup marker in this slice: no
scheduler or purge operation consumes it. Migration 0040 adds the collection
and observation tables additively and does not alter the deployed GitHub item
or task-link authorities protected by ADR 0042.

This remains infrastructure-only. It adds no provider call, polling worker,
cursor, route, Settings or Available work UI, browser capability, MCP tool,
task link, task-capture mutation, provider-registry entry, feature-flag reader,
cleanup scheduler, or Azure rollout. Whole-journey verification is therefore
the normalized adapter contract, additive migration chain,
owner/FK/CAS/concurrency PostgreSQL coverage, unchanged GitHub schema and
repository tests, architecture/MCP gates, and ordinary product regression
matrix; live Azure, Settings, browser/MCP, source-link, and capture testing
remain later gates.

Before a polling worker is enabled, persistence must use bounded bulk writes
(or adopt and prove a smaller complete-set limit) and enforce an aggregate
owner/connection quota. The current per-item transaction is suitable for this
inert contract and focused correctness tests, not approval to process the
7,500-item adapter ceiling in one runtime invocation.

### AZDO-02/AZDO-04/AZDO-05 read-transport revalidation

This inert slice adds the application-owned `AzureDevOpsReadPortV1` and a
server-only implementation without registering or constructing it in any
runtime path. Its public surface is closed over exactly thirteen operations:
profile and account discovery, resource-area resolution, project and repository
discovery, work-item type and state catalogs, category-aware active-item WIQL,
work-item batch/detail/revision reads, and pull-request page/detail reads. The
request compiler, rather than a caller, fixes every host, resource-area-relative
path, HTTP method, API version, query key, and request body. A Resource Areas
projection seals the validated organization, area, and service base into a
`provider-instance-attested` handle; later data reads reject a caller-recreated
base or a handle from another provider instance. The access token is snapshotted
once at provider construction and validated before first use, each operation
input is snapshotted before asynchronous work, and neither can be changed
through later caller mutation. The token cannot enter an operation argument or
result. An
architecture rule rejects every non-test importer of the provider module while
this slice remains inert.

The HTTP boundary rejects redirects, cross-resource-area requests, unexpected
content types, malformed JSON or UTF-8, over-limit streamed bodies, invalid or
non-progress cursors, and unprojected status failures. Every rejected response
stream is explicitly cancelled. It discards raw provider bodies and exposes
only the already reviewed bounded adapter projections. Work-item batch bodies
use only the lowercase provider wire values `$expand: "none"` and
`errorPolicy: "fail"`. Reporting fixes `includeLatestOnly=true`, so the page
projector rejects duplicate item identities and never treats a historical
page-local maximum revision as current. Its optional observer is sealed to
operation, static outcome, duration bucket, HTTP class, and bounded rate state,
so telemetry cannot receive source URLs, headers, tokens, cursor values,
identifiers, titles, raw bodies, or error causes. HTTP and provider rate-limit
signals are retained only as bounded backoff metadata.

WIQL asks Azure for 7,501 rows while the accepted complete-set ceiling remains
7,500. Receiving the sentinel fails with the static `limit_exceeded` error;
this prevents a truncated response from being persisted as a complete snapshot.
Project continuation headers are canonical nonnegative int32 values and must
strictly advance; reporting watermarks must not repeat. A caller must invoke
each bounded page explicitly. Pull-request reads likewise expose one bounded page
and a validated next skip, not a claim that the full provider collection was
fetched.

This changes no journey state. There is still no registered provider, runtime
credential loading or token refresh, polling or full-snapshot coordinator,
database caller, Settings or Available work UI, browser/MCP capability, task
link, capture mutation, rollout reader, or live Azure request. Those remain
separate gates with the responsive and whole-journey plan below.

### AZDO-04/AZDO-05 scheduled observation and discovery revalidation

Reviewed: 2026-11-03.

This slice activates the read transport for observation only and exposes the
stored projection through one versioned browser/MCP capability. It changes no
Planner, Tasks, Settings, or Available work panel presentation, so the owner
journey, step count, focus order, responsive layout, and destructive
boundaries above are unchanged. The panel composition, Add, Add to...,
desktop drag, provenance, and unlink remain the AZDO-06 slice.

Journey trace: the existing Settings account and resource selection remain the
only owner actions. A selected project or repository now becomes eligible for
a scheduled refresh within the next two-minute tick once its last complete set
is more than five minutes old. Nothing is captured, linked, reassigned,
completed, or deleted, and no provider write is possible. An owner who never
connects Azure, or whose cohort, provider, Boards, or Repos gate is off, sees
and pays nothing.

Current-pattern evidence is the accepted Uredan precedent rather than a new
workflow: GitHub reconciliation and Linear scheduled reconciliation both keep
polling as correctness authority, serialize work per connection, keep
last-confirmed rows readable but capture-disabled when stale, and expose only
aggregate scheduler telemetry. The Linear v3 Available work contract supplied
the provider-discriminated browse shape, signed owner-bound cursor, and
snapshot fence reused here.

Integration options considered:

- **Reuse Settings refresh as the sync trigger** was rejected because a manual
  refresh would then block on every project and pull-request page and would
  make freshness depend on the owner revisiting Settings.
- **Mark the whole connection Degraded when one scope fails** was rejected
  because it would block unrelated Settings selection and Boards/Repos scopes.
  Scope failures are recorded only in the additive sync-state table; the
  connection changes only for reauthorization, identity mismatch, or a
  provider retry deadline.
- **Extend `list_v3` with an Azure variant** was rejected because it would
  silently widen a published MCP output union. `list_v4` is additive and keeps
  GitHub and Linear inputs and rows byte-for-byte compatible.
- **Persist the first 500 items of an oversized scope** was rejected because a
  silently capped set would stale real items. Oversized scopes fail closed.

Chosen behavior:

- Boards discovery projects only active Proposed, In Progress, and Resolved
  categories through each type's state catalog, so custom process states keep
  their own label. Repos discovery includes Draft and enumerates every active
  pull request in a selected repository with bounded skip pages, deduplicating
  exact artifact identities when a page boundary shifts.
- Relationship is one derived, visible value: Assigned before Created by me for
  work items and Review requested before Authored for pull requests. Filters
  match that visible value; no relationship silently includes or excludes a
  default row.
- `work_sources.available.list_v4` accepts only opaque Uredan connection,
  organization, project, and repository IDs plus bounded kind, type, state,
  relationship, update, and literal search refinements. Kind-incompatible
  refinements reject. The same exact item observed through two connections
  renders once with both account labels.
- A row is stale when its scope set is older than 30 minutes or its connection
  is not currently healthy. Stale rows remain readable for the planned AZDO-06
  disabled-capture state. Omitted items leave the result immediately; retained
  observations disappear after their seven-day retention deadline.
- Pagination is keyset-ordered by provider update time and identity, signed to
  the owner and exact query for ten minutes, and fenced by a snapshot of
  connection grants, collection generations, and active Azure links. Expiry,
  tampering, another owner, changed filters, or a changed snapshot return the
  existing reload state rather than a skipped or repeated row.
- Provider `Retry-After`, including on HTTP 200, stops the run before another
  request and is persisted for both scheduled and manual Settings work.
  Repeated failures back off from five minutes to a one-hour cap with jitter,
  one connection per owner per tick, at most four connections per run.

States not applicable in this slice: there is no new keyboard, touch, focus,
loading, empty, read-only, offline, or rollback UI because no presentation
changed. Read-only entitlement does not stop observation because it is not a
task mutation; capture in AZDO-06 remains server-gated by entitlement.

Verification completed for this slice:

- orchestrator tests for category-aware WIQL, 200-item hydration batches,
  complete pull-request pagination with overlap, oversized scopes, Retry-After
  on success, throttling, reauthorization, outage, permission loss, removed
  resources, fenced write conflicts, aggregate quota, and propagation of
  unclassified failures;
- coordinator tests for exact scope fences and source digests, lease
  coalescing behind Settings refresh, cohort and kill switches, persisted retry
  deadlines honored by manual refresh, and reauthorization/identity recovery;
- PostgreSQL tests for owner isolation, active/kind/type/state/relationship and
  search filters, cross-connection deduplication, snapshot-fenced paging,
  stale projection, omission, and owner-fair due-connection selection;
- application, browser-route, and MCP tests proving one capability, the
  `work-sources:read` scope, provider-discriminated validation, and rejection
  of owner, tenant, WIQL, URL, and cross-provider inputs.

Remaining before rollout: AZDO-06 panel composition and capture, linked-item
refetch for provenance after a source leaves its active set, a retention purge
for expired unlinked observations, optional service-hook hints, bulk item
writes before raising the 500-per-scope limit, and live Entra/Azure
conformance in a real tenant (#380).

### AZDO-06 capture, provenance, and unlink revalidation

Reviewed: 2026-11-03.

This slice adds the owner-visible part of the accepted journey: an **Azure
DevOps** source tab in the existing Available work rail of Planner and Tasks,
explicit capture, retained provenance in task details, and local unlink with
Undo. It adds no destination, inbox, Planner-header action, onboarding step, or
recurring step. The tab appears only when the provider, cohort, and at least
one of Boards or Repos are enabled and the owner has a usable selected scope
(or a capture still awaiting confirmation), exactly like Linear.

Journey and step delta: an owner who already opens Available work selects the
Azure DevOps tab and then uses **Add** (one step, to the current default
destination), **Add to...** (one picker), or a completed desktop drag onto a
valid Planner/Tasks destination. Everything else, including creating, planning,
completing, and trashing tasks, keeps its current step count. Task details
gain a read-only Azure DevOps provenance block with **Unlink** only for linked
tasks.

Current-pattern evidence is the shipped Uredan GitHub and Linear Available work
journeys (ADR 0038 and ADR 0052) rather than a new workflow. The panel, filter
popover, capture status, focus return after removal, drag controller, task
source indicator, unlink dialog, and Undo toast are the same reviewed
components with an Azure DevOps variant; no new interaction primitive is
introduced.

Options considered:

- **A separate Azure DevOps panel or destination** was rejected as a new
  surface for an existing journey.
- **Refetching the item from Azure DevOps at capture time** (the Linear signed
  handle pattern) was rejected for this slice. Capture instead commits only
  from an observation confirmed within the last 30 minutes, under the same
  scope-chain, connection-health, retention, and kill-switch fences as
  Available work, inside the task transaction. This keeps capture available
  while provider throttling only ages rows into the stale, capture-disabled
  state the state matrix already defines, and it makes no provider request.
- **Retaining provenance only on connection-scoped observations** was rejected
  because disconnect cascades them. A bounded per-item snapshot (kind, number,
  title, type, state, organization/project/repository labels, validated URL,
  last confirmation) keeps a linked task understandable after disconnect.
- **A second drag controller** was rejected; the existing native drag
  controller now serves whichever provider rail is active, so drop targets,
  Escape, and announcements are unchanged.

Chosen behavior and states:

- Rows show provider, kind, organization/project/repository, `Type #ID` or
  `Pull request #ID`, state label, Draft, and relationship in text. Stale rows
  say "Last confirmed data" and disable Add, Add to..., and drag.
- **Add**, **Add to...**, and a valid drop call
  `work_sources.items.create_task_v3`. The server locks the canonical item,
  replays a receipt for the same idempotency key, returns `already_linked`
  with the existing task for a concurrent or repeated capture, and otherwise
  commits task, deterministic placement and order, link, provenance snapshot,
  and receipt in one transaction. An omitted title uses the confirmed source
  title.
- A network or 5xx result keeps the row as "capture result unknown" with
  **Retry capture**, which resends the exact original intent. A 409 keeps the
  row with reload guidance. Success removes the row, announces the destination,
  and offers View task through the existing capture feedback.
- Task details read `tasks.integration_sources.list_v3`. An Azure DevOps source
  shows its retained identity and state through completion and recoverable
  Trash. After disconnect it shows Disconnected with no link. Unlink opens the
  existing confirmation, queues
  `tasks.integration_sources.detach_v3` behind the 5.5-second Undo toast
  ("Removed the Azure DevOps link"), and never contacts Azure DevOps. Trash and
  read-only entitlement disable Unlink. Permanent deletion releases the item.
- At 375 px the rail is the existing full-width surface: Add and Add to...
  remain, and pointer drag is never offered to touch or narrow layouts.
  Keyboard order, Escape (drag, then menu, then panel), focus after row
  removal, high contrast, and reduced motion are inherited unchanged. Offline
  disables discovery, capture, source links, and unlink, with the existing
  reasons.

Verification completed for this slice:

- PostgreSQL tests for atomic capture with placement, receipt replay and digest
  conflict, concurrent capture returning one task, stale/omitted/kill-switched
  or foreign items creating no task, provenance through source removal,
  completion, Trash, and disconnect, and release through v3 unlink or permanent
  deletion while v2 refuses Azure links;
- application, browser-route, and MCP tests for one capture/list/detach use
  case each, least-privilege scopes, writable entitlement, and rejection of
  caller-supplied URLs, owner IDs, or capture handles;
- client, hook, and component tests for safe row parsing, exact-intent retry,
  conflict copy, provenance, quiet empty state, read-only and offline states,
  and v3 unlink with Undo;
- Storybook interaction stories for mixed kinds, filters, stale rows with
  Repos off, 375 px read-only, Azure filters, and Azure provenance detail and
  disconnected states, with existing GitHub and Linear stories unchanged.

Remaining before rollout: Playwright journeys against a seeded Azure fixture,
retention purge of expired snapshots and unlinked observations, linked-item
refetch after a source leaves its active set, consolidating the Linear and
Azure DevOps Available work hooks, and live tenant conformance (#380). The
prefilled Boards handoff (#378) remains out of scope.

## User outcome and frequency

A signed-in Uredan owner who works in Azure Boards or Azure Repos can review
active external work already inside an explicitly selected scope, then turn one
exact item into a linked Uredan task without copying its title or losing its
source identity.

Connection, permission, organization, project, and repository administration
is occasional. Reviewing Available work may happen during daily capture or
planning. Opening a source backlink or reading the last-confirmed source state
may happen on any Planner or Tasks visit after a task is linked.

Success means the owner can:

- connect independently authorized, organization-backed Entra identities;
- select only the Azure DevOps organizations and projects whose Boards work may
  be observed, and only the repositories whose pull requests may be observed;
- see active, unlinked work items from selected projects and active, unlinked
  pull requests, including drafts, from selected repositories;
- filter by provider, organization, project, repository, item kind, lifecycle
  category, and the owner's relationship without making one relationship a
  hidden inclusion rule;
- use **Add** for Braindump, **Add to...** for a deterministic destination, or
  desktop drag for the same atomic create-and-place capability;
- use a validated **Open in Azure DevOps** action and see the bounded source
  identity, provider lifecycle, relationship, last confirmation, and stale
  state;
- keep planning, editing, completing, moving, duplicating, recurring, and
  deleting the Uredan task without changing Azure DevOps; and
- disconnect one account or disable one source direction without deleting
  Uredan tasks or affecting another connection.

The feature is not an Azure Boards client, pull-request review client,
notification inbox, repository browser, automatic importer, two-way sync, or
automation builder.

## Existing journey and regression surface

### Current Uredan journey

Authenticated Settings already owns canonical `/settings/integrations`.
Google Calendar and GitHub establish one neutral provider heading, repeated
independently authorized account sections, provider-owned authorization,
scoped recovery, and account-scoped disconnect. Integrations is not top-level
navigation and does not appear in onboarding or ordinary planning.

The current `AvailableWorkPanel` in
`packages/ui/src/components/available-work-panel.tsx` owns search, type and
relationship filters, a bounded item row, **Add**, **Add to...**, Load more,
stale/read-only disabling, error recovery, Manage connections, and optional
desktop drag. Its story covers default, empty, loading, error, stale, close,
and narrow read-only states. The current component and schemas are deliberately
GitHub-specific: `AvailableWorkItem.provider` and
`workSourceProviderSchema` accept only `github`, the row renders a GitHub mark,
and repository metadata assumes GitHub owner/name/number. Azure must not be
forced into those fields or silently widen the shipped v1 contract.

Planner and Tasks already swap Available work into the existing optional
Braindump/work-rail footprint. Opening the panel stores the exact trigger and
focuses its search input; closing restores Braindump and focus to that trigger.
On desktop, source and valid drop destinations stay visible together. At
375 px, the accepted contract uses one full-width secondary in-shell surface
with a labelled Back/Close action and exact focus return. Ordinary Braindump,
Quick Add, Planner, and Tasks remain mounted and gain no required step.

Planner currently offers Braindump, visible days, and the visible week's
Backlog as explicit work-source destinations. Tasks exposes only views whose
canonical composer configuration supplies one unambiguous property set. Today,
All, Important, a List, and compatible exact filters may be destinations;
Upcoming, Overdue, Completed, Files, Archived items, Trash, read-only views,
and ambiguous filters are not. The labelled **Add to...** path and desktop drop
call the same server-authoritative creation operation.

The existing application capability and MCP schema are GitHub-shaped and
versioned. Adding Azure requires a new versioned provider-neutral projection
and matching browser/MCP adapters; it must not mutate the meaning or output
shape of `work_sources.available.list` v1 or the existing MCP tool in place.
Connection, Entra OAuth, consent return, resource selection, reconnect, and
disconnect remain account-administration exemptions under ADR 0012.

### Before and after steps

| Journey                       | Before                                                                    | Azure-enabled after                                                                                         | Standard-flow delta                                |
| ----------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Ordinary capture              | Focus a contextual composer or Quick Add, type, submit                    | Unchanged                                                                                                   | 0                                                  |
| Ordinary planning             | Review and move Uredan tasks                                              | Unchanged                                                                                                   | 0                                                  |
| Browse Azure work             | Open Azure DevOps, navigate organization/project/repository, find an item | Open contextual Available work and select Azure filters if needed                                           | One optional in-product overview                   |
| Create from a work item or PR | Copy title/URL, open Uredan capture, paste/edit, submit                   | Activate **Add**                                                                                            | One direct action replaces copying                 |
| Create and place              | Create a task, then move or set its destination                           | **Add to...** then choose, or desktop drag and drop                                                         | One atomic explicit path replaces create-then-move |
| Keyboard/touch placement      | Create, then use existing fields or Plan menu                             | **Add to...**, choose one valid destination                                                                 | One labelled non-drag path                         |
| Connect                       | Not available                                                             | Settings, Integrations, Connect Azure DevOps, Entra consent, return, choose ambiguous scope if needed, Done | New occasional setup path                          |
| Read source                   | Keep an unvalidated URL in title or notes                                 | Read bounded provenance and activate validated **Open in Azure DevOps**                                     | 0 task-mutation steps                              |
| Complete task                 | Complete manually in Uredan                                               | Unchanged; Azure lifecycle remains informational                                                            | 0                                                  |
| Prepare new Azure work        | Manually open Azure and create an item                                    | Unchanged in this version; a later reviewed prefilled handoff may reduce typing                             | 0 in this version                                  |

The ordinary Uredan standard flow remains the baseline: opening Planner,
capturing, planning, completing, navigating, and working offline gain zero
controls, prompts, modals, focus transitions, or mandatory steps.

### Adjacent regression surface

Implementation must preserve:

- GitHub discovery, exact GitHub schemas and MCP tools, URL validation,
  repository selection, signed-webhook handling, and linked-task lifecycle;
- Google Calendar connection, projections, event-to-task creation, account
  cleanup, and its independent feature gates;
- Available work search, filters, pagination, Add/Add to..., drop semantics,
  disappearing-row focus, error recovery, and Braindump restoration;
- Planner and Tasks drag collision, destination eligibility, atomic ordering,
  touch scrolling, keyboard alternatives, cancellation, and rollback;
- ordinary contextual capture, Quick Add, offline drafts, attachments, task
  details, selection, duplicate, recurrence, checklist conversion, Trash,
  restore, and permanent deletion;
- Settings section order, shared shell, repeated account headings, callback
  return, read-only entitlement, sign-out, account deletion, and feature-off
  redirects;
- owner/session fences in the browser replica and all owner predicates in the
  application and database boundaries;
- stable v1 browser and MCP contracts plus explicit grants that do not gain an
  Azure or `work-sources:read` scope implicitly;
- 375 px, 200% zoom, keyboard-only use, coarse-pointer touch targets, screen
  reader names, high contrast, reduced motion, long organization/project/repo
  names, and safe-area behavior; and
- logs, analytics, notifications, and audit records remaining free of titles,
  notes, email addresses, source content, OAuth material, raw Azure responses,
  URLs containing organization names, and webhook bodies.

## Current pattern evidence

### Uredan and comparable products

The accepted GitHub work-source research remains the exact workflow pattern:
Settings owns connection administration; Available work is contextual;
observation does not create tasks; Add, Add to..., and valid drop are explicit;
and linked provenance never transfers provider lifecycle authority to Uredan.
Azure adds provider-specific identity, permissions, item types, and sync
semantics, not another user journey.

First-party product documentation was revalidated on 2026-08-24:

- [Sunsama's GitHub integration](https://help.sunsama.com/docs/integrations/github/)
  uses Settings, a GitHub App, organization/repository access, an integration
  panel, and URL-based task creation. Uredan keeps scoped setup and contextual
  source discovery, but retains explicit task creation and rejects activity
  review as a required ritual.
- [Akiflow's GitHub integration](https://product.akiflow.com/help/articles/5162538-github)
  connects from Settings, lets users select repositories, and configures
  assignee, Issue/Pull Request, and label import rules. Uredan adopts explicit
  resource and relationship filters but rejects automatic import because
  external assignment is not planning intent.
- [Morgen's task integration guide](https://www.morgen.so/guides/import-tasks-from-your-external-tools)
  shows one source-aware task list, per-integration views, filters, and calendar
  drag. Uredan reuses a provider-neutral source overview and direct placement
  but keeps observed items distinct from canonical tasks.
- [Linear's GitHub integration](https://linear.app/docs/github-integration)
  demonstrates durable linking, status automation, bidirectional issue sync,
  diffs, code review, and notifications. Durable identity is relevant; the
  write-back, code, review, and automation surfaces are explicitly outside
  Uredan's personal-planning boundary.

These products are interaction evidence, not visual or feature requirements.
No competitor pattern overrides Uredan's neutral brand, explicit capture,
owner authority, browser/MCP parity, or local-first task lifecycle.

### Azure DevOps platform evidence

Microsoft documentation reviewed on 2026-08-24 establishes these constraints:

- [Microsoft Entra OAuth for Azure DevOps](https://learn.microsoft.com/en-us/azure/devops/integrate/get-started/authentication/entra-oauth?view=azure-devops)
  is delegated on-behalf-of-user access to Azure DevOps resource ID
  `499b84ac-1321-427f-aa17-267ca6975798`. The same guidance states that Entra
  apps do not yet natively support MSA users for this resource and instructs
  callers to request `/.default` for every Azure DevOps permission configured
  on the app registration. Microsoft identity-platform
  [`.default` semantics](https://learn.microsoft.com/en-us/entra/identity-platform/scopes-oidc#the-default-scope)
  confirm that this is static consent rather than an incremental scope picker,
  and describe detecting a partial prior grant from returned scope metadata
  before restarting authorization with `prompt=consent`.
- Microsoft identity-platform
  [multitenant issuer validation](https://learn.microsoft.com/en-us/entra/identity-platform/access-tokens#validate-the-issuer)
  requires the token issuer, GUID tenant claim, and signing-key issuer scope to
  agree. A tenant-specific metadata/key endpoint makes exact issuer validation
  sufficient and prevents a cross-tenant key from authenticating the token.
- [Azure DevOps OAuth guidance](https://learn.microsoft.com/en-us/azure/devops/integrate/get-started/authentication/oauth?view=azure-devops)
  says new applications should use Entra, legacy Azure DevOps OAuth stopped new
  registrations in April 2025 and is scheduled for full deprecation in 2026,
  and that OAuth applies to Services rather than Server.
- The same scope reference defines `vso.profile`, `vso.work`, and `vso.code`.
  `vso.code` includes source-code and version-control-artifact read access even
  though Uredan needs only repository and pull-request metadata. No write,
  full, manage, status, thread, build, project-management, identity-graph, or
  `user_impersonation` scope is justified.
- [Accounts list](https://learn.microsoft.com/en-us/rest/api/azure/devops/account/accounts/list?view=azure-devops-rest-7.1)
  supplies stable `accountId` values for organizations available to a profile;
  [Profiles get](https://learn.microsoft.com/en-us/rest/api/azure/devops/profile/profiles/get?view=azure-devops-rest-7.1)
  supplies the authenticated Azure DevOps profile UUID; and
  [Projects list](https://learn.microsoft.com/en-us/rest/api/azure/devops/core/projects/list?view=azure-devops-rest-7.1)
  and [Repositories list](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/repositories/list?view=azure-devops-rest-7.1)
  expose project and repository GUIDs.
- [WIQL](https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/wiql/query-by-wiql?view=azure-devops-rest-7.1)
  can query bounded work-item IDs; [batch work-item reads](https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/work-items/get-work-items-batch?view=azure-devops-rest-7.1)
  accept at most 200 IDs and an explicit fields list; and
  [work-item reads](https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/work-items/get-work-item?view=azure-devops-rest-7.1)
  support explicit fields with no relation/link expansion.
- [Reporting work-item revisions](https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/reporting-work-item-revisions/read-reporting-revisions-get?view=azure-devops-rest-7.1)
  exposes a continuation token expressly intended as a synchronization
  watermark plus bounded field and type filters.
- [Work-item types](https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/work-item-types/list?view=azure-devops-rest-7.1)
  enumerate custom and system types, while
  [work-item type states](https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/work-item-type-states/list?view=azure-devops-rest-7.1)
  map each type's process-specific state names to stable Proposed, InProgress,
  Resolved, and Completed categories. A literal `Closed` comparison would be
  wrong for customized processes.
- Microsoft documents that a
  [work-item ID is unique across projects in one organization or project collection](https://learn.microsoft.com/en-us/azure/devops/report/analytics/entity-reference-boards?view=azure-devops)
  and that work-item revisions expose a system-managed watermark. Canonical
  Uredan identity still includes the organization ID so two organizations
  cannot collide.
- [Pull-request list](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-requests/get-pull-requests?view=azure-devops-rest-7.1)
  supports repository, status, creator, reviewer, skip, and top filters. It
  requires `vso.code`; its much larger response must be projected immediately
  rather than stored raw. [Pull-request get](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-requests/get-pull-request?view=azure-devops-rest-7.1)
  exposes the artifact ID that canonically binds project, repository, and
  numeric pull-request identity.
- [Organization URL guidance](https://learn.microsoft.com/en-us/azure/devops/extend/develop/work-with-urls?view=azure-devops)
  says URL forms and service domains can change, warns against parsing/storing
  URLs to construct other URLs, and provides Resource Areas lookup by stable
  organization GUID. URLs are therefore validated presentation, never
  identity.
- [Azure DevOps rate limits](https://learn.microsoft.com/en-us/azure/devops/integrate/concepts/rate-limits?view=azure-devops)
  use a global 200-TSTU sliding five-minute limit. Clients must honor
  `Retry-After` even when the response is HTTP 200 and should monitor the
  `X-RateLimit-*` headers. Microsoft also recommends bounded queries and
  batching in its
  [integration best practices](https://learn.microsoft.com/en-us/azure/devops/integrate/concepts/integration-bestpractices?view=azure-devops).
- Azure [webhook setup](https://learn.microsoft.com/en-us/azure/devops/service-hooks/services/webhooks?view=azure-devops)
  requires project/collection administration, HTTPS, and supports Basic
  authentication plus Minimal or None resource details. Azure does not
  document a provider signature comparable to GitHub's HMAC signature.
- [Service-hook consumer settings](https://learn.microsoft.com/en-us/azure/devops/service-hooks/consumers?view=azure-devops)
  say custom HTTP header values are visible to anyone with subscription access.
  A Uredan bearer token must never be placed there.
- [Service-hook failure behavior](https://learn.microsoft.com/en-us/azure/devops/service-hooks/troubleshoot?view=azure-devops)
  can put subscriptions on probation, lose new events, and eventually disable
  them. Hooks can only be optional authenticated change hints; polling and
  bounded reconciliation remain correctness authority.

## Options and rejected alternatives

1. **Add Azure DevOps as top-level navigation, an integration inbox, or a
   permanent Planner lane.** Rejected because it competes with Planner, Tasks,
   and Braindump and turns source review into a recurring step.
2. **Build a separate Azure-specific work panel and task-creation form.**
   Rejected because the existing Available work surface and canonical task
   destination semantics already own discovery and explicit capture. Separate
   UI would drift in keyboard, touch, focus, and MCP behavior.
3. **Automatically create tasks for assigned work items or requested PR
   reviews.** Rejected because assignment/review is not a personal planning
   decision, and background task creation would produce clutter and duplicate
   lifecycle authority.
4. **Mirror every project or repository object into Uredan.** Rejected because
   it over-retains private data, increases rate-limit cost, and is unnecessary
   for bounded Available work and linked provenance.
5. **Use PATs for simpler setup, MSA fallback, or Azure DevOps Server.**
   Rejected because a pasted long-lived credential has a weaker consent and
   revocation boundary, expands secret handling, and hides the product's
   unsupported identity/platform boundary.
6. **Register a deprecated Azure DevOps OAuth application.** Rejected because
   Microsoft no longer accepts new registrations and directs new applications
   to Entra.
7. **Request one full or write-capable Azure scope.** Rejected because observe
   and capture/link require no provider mutation. Write, manage, full,
   `user_impersonation`, PR threads, and status permissions exceed the outcome.
8. **Treat `vso.code` as permission to ingest branches, commits, diffs, files,
   comments, or source.** Rejected. The provider grant is broader than the
   product contract; an exact allowlist and response projector must narrow
   actual access.
9. **Turn draft pull requests into a code-review surface.** Rejected for v1.
   An active draft remains observable as a bounded lifecycle state because it
   can represent work the owner must plan. Reviewer votes, threads, files,
   diffs, policies, checks, and merge actions would turn Uredan into a review
   client and remain excluded.
10. **Create Azure work items directly from the read-only connection.**
    Rejected. A later `prepare_externally` capability may open a prefilled,
    unsaved Azure form after review without write permission. Direct API
    creation is a distinct outbound mutation requiring `vso.work_write`, exact
    destination/content review, idempotent acknowledgement, and a separate ADR.
11. **Depend on service hooks for correctness or call them signed.** Rejected
    because generic Azure webhooks are HTTPS/Basic-authenticated rather than
    provider-signed, require elevated setup, and can lose events during
    probation.
12. **Reuse the provider-neutral Available work journey with Azure-specific
    identity, scope, projection, and reconciliation contracts.** Selected. It
    adds zero steps to ordinary work, keeps source and destination visible,
    provides labelled keyboard/touch placement, and preserves one browser/MCP
    capability boundary.

## Recommended integration and before/after behavior

### Product and authority boundary

An Azure work item or pull request and a Uredan task are separate canonical
records. Observation never creates a task. One exact external item can have at
most one active linked Uredan task. A successful explicit capture supplies a
bounded default title, durable identity, safe relationship/lifecycle metadata,
and validated backlink; it does not assign an estimate, due date, recurrence,
reminder, Status, completion state, or fixed Timeline start.

The explicit Uredan destination may deterministically apply its existing List,
Label, priority, planned date, Backlog week, or order contract. Provider state
never overwrites those fields. Completing or deleting either side does not
mutate the other. A link survives Uredan completion, movement, and recoverable
Trash. Explicit unlink or permanent task deletion releases the item. Duplicate
and recurrence do not copy the source link.

Available work includes:

- work items whose process state category is Proposed, InProgress, or Resolved
  in an explicitly selected project; and
- pull requests with Azure status Active in an explicitly selected repository,
  retaining `isDraft` as a lifecycle flag rather than an eligibility filter.

Completed/Removed work-item categories and completed/abandoned PRs do not
appear as available. A linked task keeps the last-confirmed lifecycle change
as read-only provenance. Process-specific names such as New, Active, Resolved,
Done, Closed, Removed, or custom values are displayed as bounded text but
eligibility uses the provider's state category. Draft status remains visible
and filterable but grants no code-review or provider-write behavior.

The default result is all active unlinked items in selected scope, paged and
queried on demand. Assigned, created/authored, reviewer, and no direct
relationship are visible filters and row metadata, not hidden inclusion rules.
Azure groups and teams do not become Uredan owners or assignees.

### Supported account and setup boundary

Version one supports:

- Azure DevOps Services only;
- environment-isolated, multi-tenant Microsoft Entra applications;
- delegated authorization-code access with PKCE, exact redirect URIs,
  owner/session-bound state, nonce, issuer/audience/tenant/subject validation,
  encrypted rotating credentials, and server-only token exchange;
- organization-backed Entra identities accepted by the Azure DevOps resource;
  and
- zero, one, or many independent connections for one Uredan owner.

It explicitly does not support Azure DevOps Server, PATs, service principals,
managed identities, device code, deprecated Azure DevOps OAuth, or an MSA-only
account. A failed unsupported-account return preserves Settings, explains
**Azure DevOps currently requires a work or school account for this
connection**, and returns focus to **Connect Azure DevOps**. It never offers a
secret text field.

The setup journey is:

1. Open **Settings -> Integrations** and activate **Connect Azure DevOps**.
2. Read concise text naming Boards/Repos, the selected read-only outcomes, the
   MSA/Services boundary, and the broad `vso.code` disclosure that applies to
   every connection even when only Boards resources are selected.
3. Complete provider-owned Entra account choice, Conditional Access, and
   consent.
4. Return to the same Azure provider group. Resolve the immutable Azure DevOps
   profile and list organizations available to it.
5. If exactly one usable organization/project scope exists, show it as the
   proposed safe default and let the owner confirm. Otherwise choose one or
   more organizations, then projects for Boards and repositories for Repos in
   one bounded inline configuration. One connection may retain multiple
   explicitly selected organizations; nothing is selected merely because it is
   visible.
6. Finish with the confirmed account section focused. Advanced resource
   changes remain inline; there is no nickname, wizard destination, global
   active-account switcher, or Planner prompt.

The owner can select Boards without Repos at the product-policy layer, but the
initial Entra application has one fixed `vso.profile`, `vso.work`, and
`vso.code` delegated bundle requested through the Azure DevOps resource's
`/.default` scope. Every connection therefore carries the disclosed
`vso.code` source-read authority. Boards/Repos resource selection and runtime
kill switches narrow which allowlisted calls Uredan makes and which projected
fields it retains; they do not narrow the provider token. A future security
spike may evaluate separate fixed app registrations, but this version never
claims dynamic or incremental Azure DevOps consent.

### Settings presentation and focus

Use one provider-approved Azure DevOps mark beside the visible **Azure DevOps**
group name. Do not repeat it as an avatar, color account cards blue, or derive
health from provider color. Lead with **Turn Boards work items and active pull
requests into tasks. Uredan cannot change Azure DevOps.**

Each connection section shows a bounded verified display label, selected
organization/project/repository counts, the fixed read-permission disclosure,
separately named Boards and Repos runtime selections, last-confirmed status
when actionable, Reconnect, resource configuration, and **Disconnect
account**. Email is optional mutable display metadata and never required for
identity. A tenant or organization name may disambiguate equal labels without
exposing immutable IDs.

Connect cancellation returns focus to its trigger. Success focuses the new
account heading; an already-connected identity focuses the existing heading
and creates no duplicate. Resource-policy changes return to the exact Boards or
Repos control. A failed or canceled change restores its last-confirmed state
and focus without a new provider consent claim. Reconnect requests the same
fixed bundle, affects only that connection, and returns to its heading. One
account failure never changes another account's controls.

### Available work and task capture

The provider-neutral panel adds an Azure provider filter and Azure row variants
without moving its open/close control. A work-item row shows **Azure DevOps**,
**Work item**, organization/project, `Type #ID`, bounded state name/category,
owner relationship, title, stale state, and validated source action. A PR row
shows **Azure DevOps**, **Pull request**, organization/project/repository,
`PR #ID`, Active plus Draft where applicable, author/reviewer relationship,
title, stale state, and source action. Provider, kind, source container, state,
and relationship remain visible text rather than icon or color alone.

**Add** creates a linked Braindump task. **Add to...** lists only destinations
the existing canonical destination contract can satisfy without guessing.
Desktop drag starts only from non-interactive row space after the existing
movement threshold; no task/link exists until a valid drop. Keyboard and touch
never depend on drag. An invalid destination remains visibly inactive and
never falls back to Braindump.

Pending state disables only the source row. Success removes it, announces the
destination, and focuses the next row, previous row, then panel heading/empty
state in that order. A View task action may focus the created projection.
Failure keeps the row, source state, and focus, with inline Retry.
A concurrent capture returns the already-linked task instead of creating a
duplicate. Closing or Back restores Braindump and the exact Available work
trigger; Escape cancels drag first, then closes nested menus, then the panel.

The existing Quick Add exact-URL suggestion remains GitHub-only in this
version. Azure supports multiple valid organization URL forms and Microsoft
warns against URL-derived identity; Azure URL recognition needs a separate
reviewed resolver rather than broadening title parsing here.

### Prefilled handoff versus direct external creation

Preparing new Azure work is not part of read-only observation. A later
`prepare_externally` slice may let the owner review an exact account,
organization, project, work-item type, title, and Uredan backlink, then open a
validated Azure DevOps new-work-item URL with an unsaved prefilled form. Azure
remains the place where the user reviews and submits. Uredan must not claim
creation or retain a provider item identity until the exact saved item is later
observed authoritatively and explicitly linked.

Direct REST creation is a different `publish_after_review` capability. It is
off by default, requires a later product/permission ADR, just-in-time
`vso.work_write`, exact field authority, server-side idempotency and provider
acknowledgement, deletion/conflict behavior, browser/MCP parity, and staged
rollout. Neither path creates PRs or accesses code review.

## Permission, identity, and data contract

### Delegated permission model

| Outcome                           | Minimum Azure permission | Product behavior                                                                                      | Explicitly absent                                                                                                                                |
| --------------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Resolve profile and organizations | `vso.profile`            | Connect identity, enumerate available organizations and top-level projects                            | Graph membership, identity search, email/profile attributes beyond one bounded display label                                                     |
| Observe Azure Boards              | `vso.work`               | Query selected-project work-item IDs, read exact minimal fields, classify provider state              | `vso.work_write`, `vso.work_full`, comments, history, relations, attachments, queries stored or changed by Uredan                                |
| Observe Azure Repos PR metadata   | `vso.code`               | Enumerate selected repos and active PR metadata, including draft state, through allowlisted endpoints | `vso.code_write`, `vso.code_manage`, `vso.code_full`, `vso.code_status`, `vso.threads_full`, source/files/diffs/commits/branches/policies/builds |

These three permissions form one fixed Entra application bundle requested
through Azure DevOps `/.default`; the table describes why each permission is
present, not dynamic consent. Boards and Repos remain independent confirmed
runtime selections. If an unexpectedly incomplete or downgraded grant still
permits one direction, that direction may remain readable while the connection
is Degraded and Reconnect requests the exact fixed bundle. A broader or
undeclared grant never activates another endpoint or direction. Existing
Uredan MCP grants never gain Azure or work-source scopes implicitly.

### Stable identity model

| Object                    | Canonical identity                                                                                                       | Presentation only                                           |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| Uredan connection         | Uredan owner + environment + Entra issuer + tenant `tid` + object `oid`, validated against one Azure DevOps profile UUID | Display name, email, tenant name                            |
| Azure DevOps organization | Azure `accountId` UUID                                                                                                   | Organization/account name and current primary URL           |
| Project                   | Organization `accountId` + project GUID                                                                                  | Project name, description, visibility                       |
| Repository                | Organization `accountId` + repository GUID                                                                               | Repository and project names, remote URLs                   |
| Work item                 | Organization `accountId` + positive work-item ID                                                                         | Project name, item URL, title, type, state                  |
| Pull request              | Organization `accountId` + pull-request artifact ID                                                                      | Project/repository IDs and names, numeric PR ID, title, URL |
| Observation               | Connection ID + canonical external identity                                                                              | Account/resource labels and confirmation time               |
| Linked source             | Uredan owner + canonical external identity + active link version                                                         | Last-confirmed bounded provenance and validated backlink    |

One canonical item may be observed through two independently authorized
connections and renders once while retaining separate observations. A
connection never borrows missing fields or permissions from another
observation. Titles, URLs, names, timestamps, branch names, and fuzzy
similarity never deduplicate. A changed organization, project, repository, or
profile display name does not change identity.

The Entra issuer, tenant, object, token audience, nonce/state, and Azure profile
mapping are validated server-side before constructing a connection. Raw token
claims are never accepted from browser input. Email is not fetched merely to
name an account and is never used as authority.

Backlinks are resolved from stable IDs and Microsoft Resource Areas, then
validated against the exact allowed HTTPS Azure DevOps hosts and selected
resource identity. Uredan stores the validated bounded display URL only as a
projection and re-resolves it when necessary. It does not parse a pasted URL
to invent identity or concatenate an organization name into an API host.

### Minimal retained projection

The adapter maps provider responses immediately into these bounded fields and
discards the raw response. Strings use strict length, Unicode-control,
bidirectional-control, HTML, and log-redaction validation before persistence or
rendering.

| Source                          | Retained fields                                                                                                                                                                                                                                                                                             | Transient comparison only                                            | Never retained                                                                                                                                                                             |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Connection                      | opaque local ID; encrypted token envelope/version with minimal issuer/object/profile revalidation values; issuer, object and Azure profile identity hashes; confirmed scopes; health; selected resource IDs; cursor/retry metadata                                                                          | tenant, subject, and display-name token claims during validation     | access/refresh token outside encrypted envelope, authorization code, ID token body, unused identity claims, email as identity, raw consent/provider response                               |
| Organization/project/repository | immutable IDs; bounded current names; selected flag; last confirmation; stale/health                                                                                                                                                                                                                        | provider URLs used to resolve validated service locations            | descriptions, avatars, remote URLs, permissions dump, teams, members, repository contents                                                                                                  |
| Work item                       | provider `azure_devops`; kind `work_item`; organization ID/label; project GUID/name; positive item ID; bounded title/type/state name; normalized state category; owner relationship; revision or watermark; provider-updated and last-confirmed times; validated backlink; stale flag                       | assigned/created identity IDs solely to calculate owner relationship | description, repro steps, acceptance criteria, comments, history, relations, links, attachments, tags, iterations, areas, custom fields, identity names/emails/avatars, raw fields/payload |
| Pull request                    | provider `azure_devops`; kind `pull_request`; organization ID/label; artifact ID; project and repository GUID/name; positive PR ID; bounded title; Active lifecycle; draft flag; owner author/reviewer relationship; creation and optional closed time; last-confirmed time; validated backlink; stale flag | creator/reviewer IDs solely to calculate owner relationship          | description, branches, commits, diffs, files, reviewers/votes, comments/threads, policies, statuses, builds, merge options, identities/emails/avatars, raw payload                         |
| Linked task provenance          | canonical external identity; bounded source label/title snapshot; relationship mode; last-confirmed lifecycle/category; validated backlink; health; link version                                                                                                                                            | none                                                                 | OAuth material, source body, task notes in provider telemetry, raw provider data                                                                                                           |

Each confirmed unlinked projection records a retention marker exactly seven
days after confirmation. The inert persistence slice does not yet schedule or
perform expiry cleanup. A later linked task retains its bounded provenance
snapshot through completion, movement, recoverable Trash, and connection loss;
unlink or permanent deletion follows the canonical link lifecycle. A later
disconnect flow purges credentials, selections, cursors, hook configuration,
and otherwise-unreferenced observations while preserving bounded provenance
needed by existing tasks. Account deletion purges all remaining owner data
after remote-access cleanup has been attempted.

### Exact data endpoint allowlist

`vso.code` makes this list a security boundary. Only a provider adapter behind
the server-only application boundary may call these method/path templates. It
must reject redirects to a host outside the resolved Azure resource area,
unexpected content types, response fields outside the strict mapper, and every
unlisted method or path. Every data operation uses exactly stable
`api-version=7.1`; the global Resource Areas lookup is the sole reviewed
preview-version exception.

| Method and route                                                                                                                                                                                                                                                              | Purpose and constraints                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET https://app.vssps.visualstudio.com/_apis/profile/profiles/me?details=false&withAttributes=false&api-version=7.1`                                                                                                                                                         | Resolve one minimal current Azure DevOps profile; no attributes, avatar, or email request                                                                                                                                                                                                                                            |
| `GET https://app.vssps.visualstudio.com/_apis/accounts?memberId={profile-uuid}&api-version=7.1`                                                                                                                                                                               | Enumerate organizations for the verified profile                                                                                                                                                                                                                                                                                     |
| `GET https://dev.azure.com/_apis/resourceAreas/{fixed-id}?hostId={organization-guid}&api-version=5.0-preview.1`, where `{fixed-id}` is Core `79134c72-4a58-4b42-976c-04e7115f32bf`, Git `4e080c62-fa21-4fbc-8fef-2a10a2b38049`, or WIT `5264459e-e5e0-4bd8-b118-0985e68a4ec5` | Resolve each exact service base from stable organization GUID. The returned `locationUrl` already includes the organization; validation seals it with that organization and area as a `provider-instance-attested` handle used by later data reads                                                                                   |
| `GET {resolved-core-base}/_apis/projects?api-version=7.1`                                                                                                                                                                                                                     | Enumerate accessible projects with bounded complete pagination                                                                                                                                                                                                                                                                       |
| `GET {resolved-git-base}/{project-guid}/_apis/git/repositories?includeLinks=false&includeAllUrls=false&includeHidden=false&api-version=7.1`                                                                                                                                   | Enumerate selected-project repositories without source/alternate-link expansion                                                                                                                                                                                                                                                      |
| `GET {resolved-wit-base}/{project-guid}/_apis/wit/workitemtypes?api-version=7.1`                                                                                                                                                                                              | Enumerate every custom/system work-item type, retaining only bounded name/reference name and discarding form/field payloads                                                                                                                                                                                                          |
| `GET {resolved-wit-base}/{project-guid}/_apis/wit/workitemtypes/{encoded-reference-name}/states?api-version=7.1`                                                                                                                                                              | Map each type's process-specific state names to provider categories; discard provider color                                                                                                                                                                                                                                          |
| `POST {resolved-wit-base}/{project-guid}/_apis/wit/wiql?$top=7501&api-version=7.1`                                                                                                                                                                                            | Query only selected projects with one generated, parameter-safe flat WIQL template; the 7,501st row returns static `limit_exceeded`, never a partial complete snapshot                                                                                                                                                               |
| `POST {resolved-wit-base}/{project-guid}/_apis/wit/workitemsbatch?api-version=7.1`                                                                                                                                                                                            | Read at most 200 queried IDs with the exact approved field list and lowercase wire values `$expand: "none"` and `errorPolicy: "fail"`                                                                                                                                                                                                |
| `GET {resolved-wit-base}/{project-guid}/_apis/wit/workitems/{id}?api-version=7.1`                                                                                                                                                                                             | Authoritative refetch for one observed/linked item with the same fields and no relation/link expansion                                                                                                                                                                                                                               |
| `GET {resolved-wit-base}/{project-guid}/_apis/wit/reporting/workitemrevisions?api-version=7.1`                                                                                                                                                                                | Reconcile one selected project with exact fields/types, `includeIdentityRef=true`, `includeLatestOnly=true`, `$expand=none`, a maximum 200-row page, and the provider continuation watermark; structurally validate each row and reject duplicate work-item identities; never infer current state from a page-local revision maximum |
| `GET {resolved-git-base}/{project-guid}/_apis/git/repositories/{repository-guid}/pullrequests?api-version=7.1`                                                                                                                                                                | List Active PRs for one selected repository with bounded `$skip`/`$top`, links excluded, and immediate projection; retain the draft flag                                                                                                                                                                                             |
| `GET {resolved-git-base}/{project-guid}/_apis/git/repositories/{repository-guid}/pullrequests/{pull-request-id}?api-version=7.1`                                                                                                                                              | Authoritative refetch for one observed/linked PR with immediate projection                                                                                                                                                                                                                                                           |

The exact work-item field list is `System.Id`, `System.Rev`, `System.Title`,
`System.WorkItemType`, `System.State`, `System.TeamProject`,
`System.ChangedDate`, `System.AssignedTo`, and `System.CreatedBy`.
`System.TeamProject` must equal the current selected-project label and is then
discarded, so a moved or mismatched item cannot be projected under the wrong
project identity. The reporting endpoint's own continuation token is the
reconciliation watermark. `includeLatestOnly=true`
is part of the fixed request: without it, the highest revision visible inside
one page could still be historical and cannot be projected as current.
Identity-valued fields are compared to the verified profile and discarded.

The response projector may inspect only these exact keys:

- profile `id` and bounded `displayName`;
- account `accountId`, bounded `accountName`, and transient `accountStatus`;
- project `id`, bounded `name`, and transient `state`;
- repository `id`, bounded `name`, `project.id`, bounded `project.name`, and
  transient `isDisabled`, `isInMaintenance`, and validated `webUrl` input;
- work-item type `name` and `referenceName`, and state `name` and `category`;
- work-item top-level `id`, `rev`, and the exact `fields` above;
- reporting `values`, `continuationToken`, `isLastBatch`, and `nextLink`, with
  each value run through the same work-item projector; and
- pull-request `artifactId`, `pullRequestId`, `title`, `status`, `isDraft`,
  `creationDate`, `closedDate`, `createdBy.id`, `reviewers[].id`,
  `repository.id`, `repository.project.id`, and validated link input.

Every other response key is discarded before cache, persistence, retry state,
logging, analytics, or MCP output. Missing required keys, wrong types,
oversized allowed values, malformed nested objects, unsafe URLs, and unexpected
content types fail closed with static errors. Provider additions do not become
implicitly allowed merely because the token can read them.

Source/items, blobs, commits, pushes, refs, diffs, changes,
branches, PR threads/comments/reviewers/votes, policies, statuses, builds,
pipelines, releases, artifacts, work-item comments/history/update bodies/raw
revisions, relations, attachments, search-code, graph identities/groups, audit,
and every provider write/delete route are denied even though the token might
technically authorize some of them. The generic adapter accepts no arbitrary
Azure URL, API version, query, WIQL string, field list, project ID, repo ID, or
organization ID from browser/MCP input as authority.

Optional service-hook subscription methods are not in the initial allowlist.
They may be added only through a separate security-reviewed adapter version
after proof of authorization, subscription ownership, per-subscription secret
handling, cleanup, replay/deduplication, and polling-independent correctness.

## Discovery, reconciliation, health, and recovery

### Initial and scheduled reads

Connection completion resolves profile and organization identity, then lists
only selectable resources. Selection does not mirror content. Opening or
refreshing Available work runs bounded, paginated provider queries for the
chosen source containers and retains only projected pages needed for display,
link conflict detection, and reconciliation.

Boards discovery first enumerates every work-item type in the selected project,
projects only its bounded name/reference name, and fetches that type's
state-name/category map. It then generates WIQL scoped to the selected project
and the names mapped to Proposed, InProgress, or Resolved before fetching exact
fields in batches of at most 200. It never guesses from a literal state string,
and the large work-item-type form/field definition is discarded immediately. A
reporting-revision watermark and changed-time overlap may reduce reads, but a
bounded scheduled full reconciliation remains correctness authority until an
adapter conformance test proves cursor recovery across equal timestamps,
custom processes, deleted/inaccessible items, and expired checkpoints.

Repos discovery pages Active PRs independently for each selected repository,
retains draft state, and compares immutable artifact identity and the bounded
projection digest. Azure exposes no accepted PR last-updated cursor, so
scheduled reconciliation re-enumerates all active PRs, scans bounded
overlapping recently closed/abandoned pages, and refetches linked exact items.
Completion, abandonment, permission loss, repo rename/transfer, and deletion
become last-confirmed lifecycle or health states.

Every provider call honors `Retry-After`, including HTTP 200 responses, and
uses `X-RateLimit-Remaining`, `X-RateLimit-Reset`, `X-RateLimit-Delay`, and
`X-RateLimit-Cost` only as bounded scheduling signals. Backoff is connection
and resource scoped with jitter. A throttled source becomes stale/degraded;
Uredan does not retry in a tight loop, block local work, or claim an empty
result. Queries remain modest, batched, cached where safe, and owner-initiated
refresh is coalesced with background reconciliation.

### Service hooks

The initial release is polling and reconciliation only. That keeps setup to
Entra consent plus resource selection and avoids requiring project
administrator access merely to use Available work.

If hooks are later accepted, `workitem.updated` and
`git.pullrequest.updated` may provide change hints. They must:

- use a public HTTPS endpoint and one high-entropy, per-subscription,
  independently revocable Basic-auth credential;
- never put a shared Uredan bearer token or secret in custom headers, because
  Azure documents that subscription users can view header values;
- request Minimal or None resource details and refetch the exact item through
  the normal allowlisted permission boundary;
- validate the expected organization, subscription, event type, project/repo,
  resource identity, and bounded content type before enqueueing a hint;
- deduplicate a derived content-free delivery identity and tolerate replay,
  duplication, reordering, delay, missing events, probation, and disablement;
- never log request bodies, Basic credentials, organization names, titles, or
  provider errors; and
- remove the subscription best-effort on disconnect while local credential and
  configuration cleanup remains authoritative.

Azure generic webhooks are **authenticated hints**, not signed events and not
provider-state authority. Missing or malicious hints cannot create a task,
change a Uredan field, or expand selected scope.

### Health and kill switches

Health is scoped to connection, permission group, organization, project,
repository, item, and link. Required connection states are Healthy, Degraded,
Reauthorization required, and Revoked; applicable granular states include
Connecting, Syncing, Stale, Paused, Permission required, Needs attention, and
Disconnected. A Boards permission failure does not make Repos fail, and a
single inaccessible project/repo does not mark every account stale.

Use independent default-off platform and provider gates such as
`UREDAN_WORK_SOURCES_ENABLED`, `UREDAN_AZURE_DEVOPS_ENABLED`, and the smallest
owner rollout cohort. Provider disablement stops new Connect, discovery,
refresh, Add, Add to..., and drag. It keeps Settings cleanup, Disconnect, and
last-confirmed linked provenance available. A route that owns credentials must
not disappear before cleanup is possible.

Rollback promotes a compatible previous application, keeps additive records
for a forward fix, stops new provider work, and never widens scopes, reverses a
production migration, deletes a task, or attempts an external mutation.

## State, responsive, accessibility, and destructive behavior

### Responsive and input contract

- At desktop widths, Available work occupies the existing optional work-rail
  footprint while the Planner day rail or Tasks result remains usable. It does
  not add a second rail. Resource configuration uses repeated account sections
  and bounded inline lists.
- At 375 px, Available work is a full-width secondary in-shell surface with a
  visible Back/Close action. Organization, project, repository, title, source,
  state, and actions wrap without document overflow. Account/resource sections
  stack; primary setup actions become full width where needed.
- At 200% zoom, no two-dimensional document scroll is introduced. Long names
  truncate only after their complete accessible name remains available;
  critical state and source identity wrap instead of disappearing.
- Pointer drag is optional, desktop-only direct manipulation. Touch uses
  **Add** and **Add to...** with at least 44 x 44 px effective targets. Touch
  scrolling wins before any drag threshold, and no long-press context menu is
  added.
- Keyboard order follows heading, Close/Back, search, filters, rows and their
  source/Add/Add to... actions, Load more, and Manage connections. Every
  pointer outcome has the labelled Add/Add to... path. Escape unwinds drag,
  nested menu/select, and panel in that order.
- Opening Available work focuses search. Closing returns to the exact trigger.
  Settings handoff, account/resource success, cancellation, permission retry,
  and disconnect use the focus targets specified below; provider callback
  never leaves focus at the document start.
- Provider name, item kind, source container, relationship, lifecycle, stale
  state, and action are visible text and accessible names. Icons and Azure
  color are recognition metadata only. Repeated account/resource groups have
  semantic headings.
- High contrast retains borders, text, and the shared focus ring. Reduced
  motion removes panel movement and row-removal animation; it does not delay
  state changes. Healthy synchronization has no animation, persistent badge,
  sound, or notification.

### State matrix

| State                                                 | Settings behavior                                                                                                        | Available work / linked-task behavior                                                                              | Focus and recovery                                                                              |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Feature off before any connection                     | Azure group absent; direct integration URL redirects to Profile                                                          | No provider filter or trigger                                                                                      | Redirect focuses Profile heading                                                                |
| Provider kill switch with retained data               | Group remains; Connect and affected refresh disabled; Disconnect enabled; plain unavailable copy                         | Last-confirmed provenance remains; new discovery/capture disabled and stale                                        | Focus remains on initiating control; cleanup stays reachable                                    |
| Connecting/callback                                   | Stable account-section placeholder, no page replacement spinner                                                          | Existing tasks unaffected                                                                                          | Cancel/error returns to Connect; success focuses new/existing account heading                   |
| Unsupported MSA/Server/PAT expectation                | Explain Services + work/school account boundary; never show secret input                                                 | No source projection                                                                                               | Focus Connect Azure DevOps; retain Settings context                                             |
| Loading resources                                     | Preserve provider/account geometry; disable only dependent selector                                                      | Existing rows remain if confirmed; first load uses stable panel status                                             | No automatic focus move; status announced once                                                  |
| No organizations/projects/repos                       | Explain what the verified identity can access and link to provider access guidance; Disconnect remains                   | Empty state distinguishes no configured source from no matching work                                               | Next action is Manage connection; no false `Nothing available`                                  |
| Empty available result                                | Confirm selected scope and active-unlinked meaning                                                                       | `Nothing available` with Manage connections; linked items stay with tasks                                          | Panel remains focused and closable                                                              |
| Search/filter empty                                   | Preserve query/filter controls                                                                                           | `No available work matches these filters`                                                                          | Focus stays in the changed control                                                              |
| Refreshing                                            | Quiet account/resource syncing text only if visible                                                                      | Keep last-confirmed rows interactive until they become stale; never replace list with spinner                      | No focus move                                                                                   |
| Rate limited/provider outage                          | Mark smallest scope Degraded/Stale; show last confirmation and Retry when useful                                         | Keep bounded last-confirmed rows readable; stale rows cannot create tasks; local tasks fully usable                | Retry returns to same scope; unrelated accounts remain usable                                   |
| Offline                                               | Connection changes disabled; selected resource/cleanup consequences remain readable from cache                           | Cached linked provenance and local task work remain; discovery/Add/Add to... disabled with reconnect reason        | Close/Back and local task focus remain available                                                |
| Read-only entitlement                                 | Keep connection and Disconnect; pause refresh and new selection mutation                                                 | Last-confirmed provenance readable; task/source creation and unlink disabled consistently                          | Subscription action does not replace cleanup; ordinary reads preserve focus                     |
| Missing Boards permission                             | Connection is Degraded; Boards says Permission required while Repos may stay usable; Reconnect requests the fixed bundle | Boards rows stale/unavailable; Repos rows follow their own runtime state                                           | Reconnect returns to Boards control; denial keeps last-confirmed state                          |
| Missing Repos permission                              | Repos says Permission required while the account and Boards may remain usable; Reconnect repeats broad-code disclosure   | Repos rows stale/unavailable; a durable scoped omission distinguishes first-connect failure from verified empty    | Reconnect returns to Repos control; cancellation does not disable Boards                        |
| Selected resource removed/inaccessible                | Keep row with Removed/Permission required state and edit selection/retry                                                 | Unlinked rows expire; linked provenance says Source unavailable without changing task                              | Focus stays in affected resource; removing a disappearing row uses next/previous/group fallback |
| Item deleted/completed/abandoned                      | Last-confirmed source state or unavailable state at link scope                                                           | Item leaves Available work; linked task remains unchanged and source action is hidden if URL cannot be revalidated | No task focus move; details keeps its Close path                                                |
| Add pending                                           | Disable only exact source row and prevent duplicate gesture                                                              | No task/link claim until authoritative transaction returns                                                         | Focus stays on row action                                                                       |
| Add failure                                           | Keep item and inline retry; no partial task or link                                                                      | Existing task list/order unchanged or exact optimistic change rolled back                                          | Focus Retry/exact action; do not publish duplicate notification                                 |
| Add conflict/already linked                           | Return existing owned link/task without duplicate                                                                        | Item leaves Available work and existing task becomes viewable                                                      | Focus next row, then previous/empty; offer View task                                            |
| Disconnect confirmation                               | Name exact account and selected scope; explain credentials/config removed and tasks preserved                            | Linked tasks keep bounded provenance; other connections unaffected                                                 | Cancel returns to Disconnect trigger                                                            |
| Disconnect local failure                              | Preserve confirmed connection; dialog remains open with inline error                                                     | No projection falsely purged                                                                                       | Focus Retry                                                                                     |
| Disconnect local success, remote revocation uncertain | Purge local credential/config and disclose unconfirmed remote revocation with validated Microsoft access-management path | Unreferenced observations purge; linked provenance stays                                                           | Focus next account, previous, Add another, Connect, then provider heading                       |
| Rollback                                              | Provider disabled but cleanup route retained                                                                             | Additive records/provenance remain readable; no external or task mutation                                          | Existing route and focus order remain stable                                                    |

### Destructive boundaries

The following are separate operations and must never imply one another:

- turn off Boards observation;
- turn off Repos observation;
- deselect one organization, project, or repository;
- unlink one Uredan task source, with Undo;
- move a Uredan task to recoverable Trash;
- permanently delete a Uredan task;
- complete, close, abandon, delete, or move an Azure item outside Uredan;
- disconnect one Entra/Azure DevOps connection;
- revoke provider consent in Microsoft account/tenant administration; and
- delete the Uredan account.

Only Disconnect uses a confirmation in this feature because it interrupts an
external connection and purges credentials/configuration. Resource deselection
and capability off are direct, explain retained linked provenance, and offer a
bounded Undo only when the server can restore the exact confirmed selection
without new consent. Uredan never deletes, closes, reopens, assigns, comments
on, changes, or creates an Azure item in this read-only slice.

## Application and browser/MCP contract

Azure discovery and capture must use new versioned provider-neutral
application capabilities because the existing v1 work-source projection is
GitHub-specific. The new schema names provider, source kind, source container,
provider lifecycle category, relationship, bounded labels, validated backlink,
last confirmation, and stale state without a GitHub repository-shaped union.
Provider-specific fields remain inside a versioned discriminated projection;
transport code never reads provider repositories or recreates identity,
authority, entitlement, destination, idempotency, or unlink logic.

Browser routes and MCP tools call the same owner-scoped use cases. Discovery
requires explicit `work-sources:read`; capture also requires `tasks:write`;
unlink requires `tasks:write`. Existing OAuth clients receive no new scope.
The provider and source item IDs in public input are opaque Uredan handles;
owner, organization, project, repository, token, URL, WIQL, raw provider ID,
or provider payload is never accepted as authority.

The server transaction creates the canonical task, exact source association,
deterministic destination properties, ordering, and idempotency record
atomically. A retry or concurrent adapter returns `already_linked` with the
same task rather than duplicating work. Browser/MCP results expose only the
strict projection and static safe error codes; they never expose Azure error
text, token claims, internal IDs, query strings, or raw responses.

Provider registration remains prohibited until the Azure manifest declares
capabilities, scopes, endpoint allowlist, identity, URL validation, retention,
polling/cursor semantics, unsupported directions, health, disconnect, gates,
and deterministic mocks, and the platform conformance suite proves partial
permission loss, duplicate observations, rate limits, cursor recovery, stale
state, provider deletion, disconnect cleanup, and kill switches.

## Whole-journey verification plan

### Research and provider proof

- Revalidate Entra delegated permissions, `.default` behavior, MSA limitation,
  token issuer/audience/tenant/object claims, Conditional Access return, and
  remote revocation in isolated nonproduction.
- Prove every connection receives exactly the configured `vso.profile`,
  `vso.work`, and `vso.code` bundle; Boards/Repos selection changes only
  allowlisted runtime behavior and never claims to narrow the token. Prove the
  broad code-read grant is disclosed even for a Boards-only selection.
- Capture an automated inventory of every Azure HTTP method/host/path and fail
  the adapter test if it leaves the accepted allowlist or follows an unsafe
  redirect.
- Use synthetic responses containing bodies, code paths, branches, commits,
  comments, identities, emails, avatars, custom fields, malicious Unicode,
  HTML, oversized strings, and unexpected fields; prove the mapper retains
  only the documented projection and logs none of the content.
- Validate Resource Areas resolution and backlink allowlisting across current
  `dev.azure.com` and legacy organization URL forms without using a URL as
  identity.

### Identity, sync, and data tests

- Cover zero, one, and many Entra connections; one identity in multiple
  tenants; duplicate callback; same organization/resource through two
  connections; renamed organization/project/repo; and exact IDs with equal
  titles.
- Cover custom process states in every category, work-item IDs from multiple
  projects in one organization, same numeric ID in two organizations, Active
  and draft PRs, completed/abandoned PRs, repo transfer/rename, deletion, and
  permission removal.
- Cover bounded WIQL, 200-item batches, stable pagination, equal changed times,
  overlap replay, expired/malformed cursor, provider revision/watermark change,
  full reconciliation, stale expiry, and linked-provenance retention.
- Cover `Retry-After` on HTTP 200 and error responses, every rate header,
  timeout, partial organization/project/repo failure, jittered retry,
  coalescing, and one account remaining healthy while another is throttled.
- If hooks are later implemented, separately cover wrong/missing Basic auth,
  wrong subscription/org/project/repo/event, duplicate/reordered/missing
  events, probation, disabled subscription, Minimal/None payload, authoritative
  refetch, secret rotation, and disconnect cleanup. Do not mark initial release
  completion on hook coverage because hooks are initially absent.
- Verify unlinked seven-day expiry, link/Trash retention, unlink/Undo,
  permanent deletion, disconnect with failed remote revocation, local purge
  failure, account deletion, and feature/provider kill switches.

### Application, browser, and MCP tests

- Add a new versioned capability-manifest entry and matching browser/MCP schema
  fixtures without changing existing GitHub v1 snapshots. Run `pnpm mcp:check`
  and contract tests proving identical provider-neutral list/create/unlink
  semantics.
- Prove all queries and mutations derive owner from the validated principal,
  use explicit owner predicates, enforce entitlement/scopes, reject foreign
  opaque handles indistinguishably, and keep provider errors content-free.
- Prove Add/Add to.../drop creates task, link, deterministic properties and
  order atomically; retries and concurrent calls return one task; failed
  transactions expose no partial task/link/order.
- Re-run GitHub list/create/unlink, exact URL suggestion, signed webhook,
  Settings, Planner, Tasks, browser/MCP, and disconnect coverage unchanged.
- Re-run Google Calendar integration and external-source task provenance
  coverage so provider-neutral schema work does not affect event behavior.

### Shared UI, responsive, and accessibility tests

- Generalize `AvailableWorkPanel` through a provider-neutral item contract and
  add Azure work-item/PR stories while preserving every existing GitHub story.
  Cover long organization/project/repository/title text, source-kind and
  relationship filters, provider filtering, loading, empty, filter-empty,
  error, stale, permission-required, read-only, offline, pending, conflict,
  and disappearing-row focus.
- At 1280 x 800 and 1440 x 900, open Available work from Planner and Tasks,
  verify exact search focus, source/destination visibility, valid/invalid drop,
  Add/Add to... parity, Load more, close focus return, and restored Braindump
  rail state.
- At 375 x 812 and 200% zoom, verify the full-width secondary surface, visible
  Back/Close, no horizontal overflow, wrapped identity/state, software
  keyboard, 44 px targets, Add/Add to... without drag, nested-menu Escape, and
  exact trigger focus return.
- At 768 x 1024, verify the breakpoint does not expose an unusable second rail
  or remove the labelled non-drag path.
- Use keyboard only to connect in mock state, select resources, open/close the
  panel, search/filter, activate source, Add, Add to..., Load more, Retry,
  reconnect, and disconnect. Verify logical DOM order, shared focus ring,
  announcements, next/previous fallback, and no focus reset after refresh.
- Use coarse-pointer emulation to prove scroll wins before drag, every action
  is reachable without hover, and no long-press behavior appears. Verify high
  contrast, screen-reader names and headings, light/dark themes, safe areas,
  and reduced motion.

### Whole-journey regression and release

- Exercise ordinary title-only capture, Quick Add, plan/move/reorder, complete,
  task details, selection, duplicate, recurrence, checklist, Trash/restore,
  offline capture, read-only access, and navigation with Azure off, connected,
  stale, permission-lost, and provider-disabled. Their step count remains
  unchanged.
- Exercise Connect -> consent -> resource confirmation -> Available work ->
  Add to Today -> linked task -> edit/complete/move/Trash/restore -> source
  backlink -> unlink/Undo -> disconnect. Verify source and task authority at
  every step.
- Verify one Boards-only runtime selection, one Repos-enabled selection, the
  same item visible through two fixed-bundle connections, partial permission
  loss, and account-scoped cleanup without cross-account focus or health
  changes.
- Run format, architecture, MCP, lint, typecheck, database checks, focused and
  root tests, Storybook build/test/accessibility, app build, and single-worker
  desktop/mobile end-to-end gates. Inspect rendered desktop, 375 px, 200% zoom,
  dark, stale, permission, and disconnect states.
- Release behind default-off platform/provider/cohort gates through an
  immutable staged build. Verify nonproduction Entra consent, exact scopes,
  private project/repo discovery, rate-limit handling, privacy-safe telemetry,
  cleanup, and kill switches before production. Report exact-head CI,
  protected release, migration, promotion, deployment routing, and live smoke
  as separate evidence.

## Implementation gate

This brief authorizes no feature code or Azure provider registration by itself.
An accepted Azure-specific ADR must record the Services/Entra-only boundary,
authority, delegated permissions, broad-code-read mitigation, stable identity,
minimal projection, exact endpoint allowlist, reconciliation, hook exclusion or
later authentication, retention, browser/MCP versioning, rollout, rollback,
and destructive cleanup. After acceptance, the next slice is an inert,
default-off adapter/manifest contract with deterministic mocks—not production
OAuth, provider registration, data persistence, or UI enablement.
