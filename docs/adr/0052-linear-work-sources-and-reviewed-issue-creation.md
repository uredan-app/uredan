# ADR 0052: Linear work sources and reviewed issue creation

- Status: Accepted
- Date: 2026-10-09
- Extends: [ADR 0012](./0012-mcp-first-application-access.md),
  [ADR 0038](./0038-read-only-github-work-sources.md),
  [ADR 0040](./0040-bounded-provider-integration-platform.md), and
  [ADR 0050](./0050-alpha-gmail-apps-script-capture-and-source-links.md)
- UX impact: [Linear integration UX](../research/linear-integration-ux.md)
- Implementation: [Linear feature #660](https://github.com/uredan-app/uredan/issues/660)
- Product direction: the owner explicitly requested implementation of #660,
  including reviewed issue creation, and a merged PR for each implementation
  subissue. Acceptance records that direction; it does not certify a connector
  or authorize enabling an unverified deployment.

## Context

Owners currently copy Linear work into Uredan. GitHub already offers explicit
selection and placement through Available work. Linear adds team-owned issues,
independent sub-issues, and multi-team projects, plus an outbound request to
create an issue from an existing Uredan task. A second work provider requires
versioned resource contracts and the accepted generic source-link authority;
GitHub-specific kinds, repository fields, and Gmail draft semantics cannot
silently become a Linear contract.

Linear's documented `issueCreate` publishes a real issue. Saved drafts in its
UI do not establish an equivalent public API. Remote creation and local source
linking cannot share a database transaction, so an ambiguous result must not
cause a second publication.

## Decision

Accept independently gated Linear observation/capture and reviewed issue
creation. Connections remain in **Settings → Integrations → Task and work
sources**. Selected work appears in the existing contextual Available work
surface. There is no additional destination or automatic import.

### Work and interaction boundary

- A Linear task is an issue. An issue or selected sub-issue captures as one
  canonical Uredan task. Parent context does not import a tree or change local
  checklist relationships.
- A project is a distinct selectable work item. Capture creates one linked
  planning task from its name, never a Uredan project, List, or child import.
- The Linear source uses **All / Issues / Projects**, bounded search and
  workspace, team, project, status, relationship, and sub-issue refinements.
  Default results are active, unlinked work in explicitly selected scope;
  assignment is an optional refinement. Project relationships use verified
  lead/member context rather than an issue assignee.
- Selected teams are required. Optional project restrictions are explicit and
  include a separate choice for issues without a project. Initial selection
  does not silently omit those issues. Multi-team projects appear once when
  any selected, authorized team admits them.
- **Add**, **Add to…**, and desktop drag reuse deterministic, writable host
  destinations. A drag creates nothing until a valid drop. Ambiguous, derived,
  read-only, Trash, Files, Archived, Completed, Upcoming, and Overdue views are
  not drop destinations. Keyboard and touch use Add and Add to….
- Provider status, priority, due metadata and project timeframes are source
  context. Points never become planned minutes; approximate timeframes never
  become exact due dates. No implicit local property synchronization occurs.
- Task details offer a secondary **Create Linear issue** action with an inline,
  editable review of the exact account, workspace, team, title, description,
  and optional project. Notes enter the description only by explicit selection.
  Attachments, checklists, recurrence, and other task properties are not exported.
- Owned active and completed tasks may prepare an issue. Trash, permanently
  deleted tasks and read-only entitlements cannot prepare or publish. An active
  Linear source blocks additional creation; use the retained source action.
  Preparation uses a separate client permission and does not grant publication.
- Confirmation publishes one real issue, with copy explaining its visibility
  and possible Linear notifications. Preparation and cancel have no remote
  effect. Success exposes **Open in Linear**. Unlink is local and never deletes
  the created issue. An uncertain result is **Checking creation**, with no blind
  retry or misleading failed/created assertion.

### Authorization and identity

Use individual OAuth with `actor=user`, `read`, PKCE S256, and single-use,
owner-bound state. Resolve workspace and user UUIDs from the authenticated
provider response. Independent connections retain separate credentials,
selected scope, grant revision, health, and recovery. The same exact
owner/workspace/user authorization reconnects deterministically; another
account cannot inherit its authority.

Linear `read` is account-wide provider authority. Team/project selection is a
Uredan-enforced restriction, not a narrower provider grant. Issue creation
requests `issues:create` just in time, separately from observation; the scope
also permits attachments, which Uredan's endpoint allowlist does not expose.
Never request broad `write`, `admin`, comment, agent, or time-schedule scopes.
An escalation must verify the same workspace and user and cannot replace an
unrelated read connection. Creation denial does not erase local tasks or
silently broaden consent.

Canonical resource identity is the owner-scoped tuple
`linear / workspace UUID / issue|project / resource UUID`, independent of
connection, slug, team, identifier, or display title. Reconfirm human identifiers
and canonical HTTPS `linear.app` resource links from exact provider reads. Team
moves and URL changes update presentation; they do not create a new identity.
No title, URL slug, or approximate match can attach or reconcile a source.

### Application and persistence boundary

Browser and MCP call the same owner-scoped, entitlement-enforced application
capabilities for discovery, capture, provenance, preparation, confirmation, and
result recovery. OAuth and connection administration use ADR 0012's accepted
account-administration exemption. Version the changed Available work and source
collection contracts. Keep existing GitHub v1/v2 and Gmail draft behavior intact.
`external_drafts.create_v1` cannot publish a Linear issue.

Linear uses an explicitly accepted generic source-link writer. GitHub remains
on its existing transition path. A task has at most one active Linear source in
this release; automatic many-source consolidation, merging tasks, and implicit
attachment to an already linked task are excluded. Capture commits task, link,
destination order, and receipt atomically. The exact identity's existing task
wins across connections, retries, and concurrent Add/drop requests.

Publication binds a short-lived review to the exact task version, owner,
connection/grant/scope revisions, destination, and reviewed content digest.
Commit a durable operation and single-flight dispatch fence before provider
I/O. Record the returned exact issue UUID and acknowledgement before finishing
local linking. Crash or lost acknowledgement recovery must use a conformance-
proven exact creation identity, or retain a no-redispatch hold until an exact
result is resolved. Never infer success or absence from title/search matches.
`LIN-08` is a release gate: live targeted-scope, creation identity, permission
loss, duplicate dispatch, timeout, and local-link recovery evidence is required
before general publication availability. The bounded synthetic production
validation amendment below specifies which evidence may follow a default-off
deployment and precede cohort expansion; an untested identity never receives
authority from an existing connection.

### Observation, privacy, and lifecycle

Use bounded GraphQL operations, fixed selection sets and variables. Retain only
IDs, validated links, names/titles, container context, state/type, source dates,
priority/estimate context, and relationships needed for refinements. Do not
request issue descriptions, comments, history, documents, attachments,
customer data, source code, or raw payload retention for observation.

Polling, exact retained-link refetch, and periodic complete reconciliation are
authority. Incremental reads use overlap and cannot declare absence; GraphQL
partial errors, truncated pages, rate limits, and inaccessible scopes cannot
mark a resource deleted. Optional verified webhook hints may schedule the same
reads without adding `admin` consent and are not required for launch.

Linear owns its resources and workflows. Uredan owns local title, notes,
placement, minutes, completion, Status, Trash, and deletion. Source closure,
archive, deletion, or access loss changes availability/provenance only.

The initial retention bounds are:

- Unlinked observations expire seven days after their last complete
  confirmation; expired rows are readable as stale and cannot capture. Bounded
  maintenance purges expired unlinked projections.
- Linked minimal identity, source name/link, kind, and acknowledgement survive
  disconnect until explicit detach or permanent task/account deletion.
  Provider observations and account/scope display projections are purged within
  24 hours of disconnect. Retained links disclose their disconnected state.
- OAuth state and editable review handles expire after ten minutes. Expired
  handles and reviewed title/description content are removed within 24 hours.
  Publication content is removed within 24 hours of a terminal outcome.
- Minimal publication operation IDs, digests, state, timestamps, and exact
  provider receipt survive while needed for recovery and until permanent
  task/account deletion. An uncertain receipt does not expire into permission
  to redispatch. Transient provider content is not required for recovery.
- Disconnect stops future work immediately, attempts grant revocation, and
  removes local credentials. Failed remote revocation is reported and never
  blocks local secret cleanup. Account deletion retains the existing billing-
  cancellation gate, then removes all owner-scoped Linear state locally.
  Neither operation deletes external issues/projects.

Authenticated scheduled retention is a narrowly exempt internal operation under
ADR 0012. It discovers bounded stored owner work and performs explicit
owner-scoped cleanup through the application boundary; it cannot grant user,
provider, discovery or publication authority.

Authenticated scheduled reconciliation is a separate internal-operations
exemption under ADR 0012. It uses an explicit owner cohort, connection-scoped
leases, overlap watermarks and periodic complete reads through the application
boundary. It may update only bounded owned source projections and health under
the existing exact manifest/read rollout policy; it cannot capture tasks or
publish, and does not grant a browser/MCP caller scheduled-operation authority.

Use bounded machine-only telemetry. No titles, descriptions, tokens, raw URLs,
GraphQL payloads, or provider error messages enter operational records.

### Rollout and rollback

Independent observation and creation gates default off, with an owner cohort
and prospective kill switches. Registration requires the exact versioned
manifest, endpoint/field policy, deterministic mock/conformance evidence,
browser/MCP parity, safe migrations, and complete UX verification. Deployment
with both Linear gates off may precede the remaining isolated identity tests.
General availability additionally requires isolated live OAuth/permission/resource
conformance, exact deployed SHA, receipt/recovery and cleanup evidence. Synthetic
production validation follows the bounded amendment below.

Rollback stops new provider reads or publication as appropriate. Local task
reads and edits remain available under normal entitlements; Settings cleanup,
retained source information, and durable unknown-result recovery remain
reachable. Additive storage remains for a forward fix.

## Consequences

- Linear fits the accepted work-selection journey with zero extra required
  steps in ordinary planning or task completion.
- Linear-specific equivalents must complete the guarantees tracked in shared
  issues #212, #214, #216, #217, #219, and #220; those open issues are not blanket
  blockers or an excuse to omit policy, identity, source indicators, exact
  deduplication, health, and conformance. The UX brief maps each guarantee to
  the implementation subissues.
- Project capture is intentionally a single planning task. Issue creation is
  publication and requires a separate capability/version and stronger recovery
  evidence than Uredan-held preparation.
- Generic source storage must expand safely; existing GitHub and Gmail
  authorities, public schemas, offline compatibility, and cleanup must be
  verified across the rolling deployment.
- Live permission and duplicate-safety evidence remains outstanding at ADR
  acceptance. Implementation and deterministic tests may proceed behind inert
  gates, while production enablement and certification remain blocked by those
  concrete evidence requirements.

## Conformance evidence, 2026-10-10

The [dated isolated live record](../research/linear-live-conformance-2026-10-10.md)
proves targeted creation and reserved-UUID recovery for ordinary intake,
including real application/database and separate-process crash recovery through
a temporary test protocol. Same-key duplicate attempts return provider errors;
they do not establish an idempotent-success or safe-redispatch contract. Retain
the durable no-redispatch hold. Description Markdown normalization does not
change reviewed outbound content binding or exact immutable-resource recovery.

This is partial conformance, not connector certification or deployed enablement.
It does not widen fields/scopes, change inert review/destination v1 contracts,
install a publication driver or close LIN-08. The record names the remaining
fixture, permission, identity, side-effect and hosted rollout evidence.

The later [project/intake follow-up](../research/linear-destination-conformance-2026-10-10.md)
verifies compatible-project creation, Triage routing and explicit Todo under the
targeted grant. It also observes ordinary omitted-status creation entering the
configured Todo default rather than the documented Backlog candidate, both with
and without a project. Retain the no-ship verdict: an enabled version must bind
and disclose the verified current default, reject ambiguity/change and preserve
inert v1 semantics. Do not force an undisclosed explicit status to hide this
mismatch. Conservative empty selected-team project metadata cannot establish
an authoritative retained-source out-of-scope state. The record separates
workflow effects and bounded subscriber/Inbox evidence from broader notification,
independent-identity and hosted conformance.

An additive internal configured-default context v2 reads the exact
`defaultIssueState` and binds it with complete workflow/Triage metadata. It
resolves configured Todo in the observed ordinary-intake fixture without
rewriting v1. Its live-verification/publication-authority fields remain false;
metadata resolution is not connector certification, an enabled browser/MCP
review or an installed mutation protocol. The
[v2 impact and verification brief](../research/linear-integration-ux.md#configured-default-context-v2-ux-impact-2026-10-10)
records the bounded read and remaining consumers.

## Production validation amendment, 2026-10-11

The owner explicitly directed continuing without a second isolated workspace
and test user, and testing those cases after production deployment. Accept that
sequence. Their missing authenticated sessions no longer block implementation,
pull requests, protected merges, or deployment with the read/create gates off.
Record those cases as **deferred**, never passed or waived. The
[production validation plan](../research/linear-production-validation-2026-10-11.md)
assigns the remaining evidence to implementation and staged rollout.

After the required deterministic, database, browser/MCP and UX checks pass,
reviewed manifests and a fully gated production driver may ship disabled. An
exact-SHA deployment may then admit only explicitly identified synthetic Uredan
owners to a validation cohort, using a separate production OAuth app and
production-only keys. Existing private development credentials and grants are
not copied to production. The current isolated targeted-scope, caller-UUID,
duplicate rejection and crash/response-loss evidence is an entry prerequisite
for synthetic creation; it is not full connector certification. The enabled
review must consume the new configured-default version and the durable
no-redispatch/exact-result recovery contract must be installed and tested first.

Read and create remain independently controlled. Enable read first for the
identified synthetic owner; enable create only for the bounded reviewed-issue
smoke after the installed version's publication checks pass. These tests use
labeled synthetic tasks/issues, exact selected scope and one individually
consenting Linear identity at a time. They do not authorize customer workspace
access, extra members, broad scopes, automatic import or lifecycle coupling.

Complete the second-user/workspace isolation, overlap, reconnect and permission
blast-radius tests on that deployed version before expanding beyond the
synthetic validation cohort. New identities still require identified sessions
and individual consent when those tests run; a promise of future access is not
an authenticated grant. No second identity is required to finish and deploy
the implementation disabled or to validate the first identified synthetic
identity. Preserve each pending verdict in LIN-08/LIN-12, the exact release SHA,
cohort/gate state and rollback evidence. General availability and epic closure
still require both requested directions and the complete remaining evidence.

### Final live validation sequencing clarification, 2026-10-11

The owner clarified that all remaining live testing should happen after the
implementation work. Continue code, review, required automated checks, protected
merges and default-off deployment without waiting for production test-account
selection, OAuth setup approval or the second Linear identity. Those setup steps
belong to the final live-validation phase. This does not waive required PR checks
or turn an untested provider combination into a passing verdict.

A validation owner means an ordinary authenticated Uredan account explicitly
named in the rollout allowlist and used for labeled test tasks. It is not a new
account type and does not require creating another account for ordinary
read/create smoke. An existing suitable account can be used; account-deletion
tests require a disposable account. Select the actual account and individually
consenting Linear identity when the final phase begins. Separate production
OAuth credentials and independent production keyrings remain required then.

Record merged implementation and outstanding live certification separately in
LIN-02/LIN-03/LIN-08/LIN-11/LIN-12. Leave unfinished acceptance criteria open;
neither moving the tests later nor completing a code audit closes the epic or
authorizes broader availability. The
[implementation-readiness audit](../research/linear-production-validation-2026-10-11.md#implementation-readiness-audit-2026-10-11)
maps the current merged code and existing checks to the final-phase requirements.

## Disabled manifest registration, 2026-10-11

Register the existing reviewed Linear v1 manifest and append canonical SHA-256
`031ca367863cfa9e28f4049a4b786d6513bce2dc670929324760a4499d2fdbb5` to immutable
history under the accepted production-validation sequence. The manifest content
is unchanged; historical GitHub/Gmail/Calendar entries remain exact. Runtime
observation/capture still requires both read flags, valid environment-specific
configuration, the protected owner cohort and per-account authority. Flags stay
default-off and no production cohort is enabled by registration.

The outbound declaration is a capability contract, not an installed driver or
live certificate. Inert review v1, the separate default-aware metadata and the
unavailable production publication protocol retain their current semantics.
Even all flags plus a registered manifest cannot publish through that protocol.
The [registration impact brief](../research/linear-integration-ux.md#disabled-manifest-registration-ux-impact-2026-10-11)
specifies boundary/rollout checks; deferred independent-identity and hosted
conformance remain required before wider availability.

## Configured-default review v2, 2026-10-11

Task details now consumes the separately versioned
`external_issue_reviews.prepare_v2` browser/MCP contract. It binds the exact
configured team default or Triage and compatible project metadata to new digest
and encrypted-handle namespaces. The shared owner/task/grant/scope/content and
expiry checks preserve the complete frozen v1 contract. Preparation and its
metadata still report no publication authority or live certification; the
Create control remains unavailable pending installation of the separate gated
dispatcher/resolver. No field, scope, rollout or ordinary planning step expands.
The [review v2 impact brief](../research/linear-integration-ux.md#configured-default-browser-and-mcp-review-v2-impact-2026-10-11)
records the complete preparation and regression verification.

## Installed minimal publication v2, 2026-10-11

Install a separately versioned `external_issues.publish_v2` browser/MCP contract
for the configured-default review v2. It shares the existing durable receipt,
single-dispatch and read/pending/recovery semantics without translating a v2
binding into frozen v1 authority. The fixed dispatcher exports the reserved UUID,
team, optional project, edited title and reviewed description/backlink only.
Fresh current principal, owner/write/deletion, selected destination, immutable
identity, grant/scope/policy, exact review/default and targeted scope checks gate
the sole mutation. Its recognized reserved-UUID resolver requires current read
authority and retains uncertainty for absence, loss or tuple mismatch; locally
acknowledged linking remains independent of prospective provider gates.
The installed protocol uses the dated bounded targeted-scope/default/exact
recovery evidence under the accepted production-validation amendment. This is
implementation readiness for the identified synthetic cohort, not complete live
certification or wider enablement. Both gates remain default-off; the inline UI
still needs its confirm/result composition and hosted checks. Independent-user
and workspace tests remain deferred until after deployment and before broader
availability or epic completion. No field, scope, persistent schema, ordinary
planning step or provider lifecycle authority expands. The
[publication v2 impact brief](../research/linear-integration-ux.md#installed-reviewed-publication-v2-ux-impact-2026-10-11)
records the contract and complete verification plan.

## Inline confirmation and retained result, 2026-10-11

Task details composes the installed v2 publication contract into the existing
editable review. Configured-default presentation does not change preparation's
literal false certification and publication-authority flags. Create requires
the current complete review and targeted consent, freezes the exact export and
reserves a fresh operation UUID before one browser request. It never retries a
possibly sent operation. Close review after sending preserves the result and
does not offer Undo for a real provider issue.

A minimal owner/task-scoped operation UUID retained in session storage keeps a
known hold across navigation and reload without retaining exported content,
review handles or credentials. Null pending discovery, failed exact reads and
unmarked transport errors retain Checking creation. Only a canonical correlated
preflight rejection proves that this invocation was not dispatched; releasing
that reservation rechecks pending state before a new review. This proof never
means absence or permits replaying a possibly sent UUID. Acknowledged recovery
uses the existing exact operation and local-link capabilities. Successful linking
refreshes provenance and preserves canonical task lifecycle; keyboard focus
returns to Task details when the user has stayed in the review.

The installed dispatcher requires an active task. Task details therefore hides
new creation for completed tasks, while the frozen preparation capability may
still prepare their content. Completed, Trash and read-only task states retain
their exact operation read according to its separate authority.

The [confirmation impact brief](../research/linear-integration-ux.md#reviewed-linear-confirmation-and-retained-result-ux-impact-2026-10-11)
records browser, shared-component, transport and retained-result verification.
Both production gates remain default-off. Identified synthetic production smoke
and the deferred independent-user/workspace matrix remain required before wider
availability or epic completion. No ordinary planning step, scope, migration,
provider field or lifecycle authority expands.
