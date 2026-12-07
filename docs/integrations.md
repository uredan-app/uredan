# Provider integration implementation contract

Status: implementation and conformance guide

The product and interaction decision is
[ADR 0040](./adr/0040-bounded-provider-integration-platform.md). The complete
journey and regression gate is
[Provider-neutral integrations platform UX](./research/integrations-ux.md).
This guide describes how a provider implementation proves that decision in
code and in a pull request.

## Runtime manifests

### Accepted Linear implementation boundary

Task provenance has additive browser/MCP v2 contracts:
`tasks.integration_sources.list_v2` and `tasks.integration_sources.detach_v2`
at `/api/task-system/tasks/[taskId]/external-source/v2`. The original Gmail v1
schemas, routes and tools keep their existing semantics; GitHub retains its
legacy authority. The v2 read includes retained Gmail sources and minimal
Linear issue/project title, identifier, workspace and source availability.
It returns only exact local link IDs and bounded account labels, with no
credentials, provider payloads or Gmail draft fields on Linear sources.

A Linear backlink requires a current healthy authorized observation matching
workspace/resource UUID, selected scope, grant and scope versions, retention,
resource lifecycle and the stored workspace URL key. Another independently
authorized account can keep the same resource available. Permission loss,
stale or expired authority and disconnect retain the minimal local source but
return an unavailable state and no active backlink. Reads remain available
with read-only entitlement and independent of discovery rollout; they make no
provider request. Completion and Trash preserve links. Versioned detach is
local, writable, owner-scoped and idempotent; it changes neither task content
nor Linear work. Its receipt cannot be replayed through the Gmail-only v1
operation. UI composition, capture and retention cleanup remain follow-up work.
When the MCP transport is enabled, these two retained-source tools register
independently of GitHub/Linear discovery flags. Turning discovery off does not
hide local provenance or cleanup; disabled discovery tools remain unregistered.

[ADR 0052](./adr/0052-linear-work-sources-and-reviewed-issue-creation.md) and
[Linear UX impact](./research/linear-integration-ux.md) accept selected Linear
issues/sub-issues and projects in contextual Available work, atomic one-task
capture, and separately permissioned reviewed issue publication. Implementation
is tracked in [#660](https://github.com/uredan-app/uredan/issues/660).

Linear is not registered or enabled. The inert `linearProviderManifestV1` and
strict v1 issue/project projection and selected-scope schemas are exported for
conformance work. They do not widen GitHub v1/v2, generic source-reader v1, or
Gmail draft capabilities. The candidate is deliberately absent from the runtime
registry and its immutable history; registration pins its exact verified hash.
Additive generic source-link contracts may precede runtime registration;
registration requires deterministic provider conformance and browser/MCP parity.
Hosted read/create enablement requires the separate live evidence gates. Keep
GitHub transition authority and Gmail-owned draft contracts unchanged.

The additive `external_issue_reviews.prepare_v1` capability now shares
`POST /api/task-system/tasks/[taskId]/external-issue-review` and the MCP
`external_issue_review_prepare_v1` tool. It requires `tasks:read` plus the
separate `external-issue-reviews:read` client permission and writable access.
Active/completed owned tasks may prepare; Trash, permanent deletion and an
active Linear source reject. Preparation reads only the exact selected team
and optional compatible project through fixed metadata operations under a
connection lease and current grant/scope/owner/cohort/manifest fences. It does
not implicitly export notes or other task properties.

The response includes the complete edited title/description, authenticated
`/planner?task=<UUID>` backlink, exact destination/account context and a
Backlog/Triage candidate explicitly marked unverified. It discloses missing
create consent, possible issue visibility/notifications and
`publicationAuthorized: false`. A ten-minute opaque AES-GCM handle binds IDs,
revisions, policy/catalog/content/review digests and exact expiry to its owner;
reviewed text is returned only to the caller and is not stored in the handle,
database or telemetry. Preparation/cancel makes no publishing request. Internal
review validation re-reads current authority and metadata and requires renewed
review after edits, task/source changes, consent escalation, scope/grant/policy
or destination changes. The handle cannot authorize publication by itself.
The capability stays unavailable without exact runtime registration and the
independent creation gate. MCP exposes it only under the global creation policy
and checks the protected owner when called. No live verdict, issue mutation,
publication receipt/recovery, inline editor or deployment enablement is claimed
by this preparation contract; those remain LIN-08/LIN-09/LIN-10/LIN-12 work.

Linear resources use workspace and resource UUID identity independent of
connections, team identifiers, and URL slugs. Read OAuth is user-actor account
authority; selected teams/projects are Uredan restrictions. `issues:create` is a
separate just-in-time grant and also permits provider attachments, which the
Uredan adapter excludes. Do not claim narrow provider authority from a Uredan
endpoint allowlist or substitute broad `write`/`admin` permission.

Projects capture as one linked planning task, without child import or implicit
List creation. Provider dates, status, priority, and estimates are informational;
points never become minutes and broad timeframes never become exact local dates.
Migration `0054_linear_issue_publications` adds unused publication-operation
storage and an owner-scoped persistence port. Before provider I/O, the future
publisher must validate the principal, writable entitlement, unchanged review,
exact policy/catalog and the accepted live conformance verdict. Stored digests,
a supplied recovery UUID and a repository dispatch claim confer no such
authority; no transport, runtime adapter or enabled Create callback uses this
port yet.

The port freezes exact task/version, account/subject/workspace/viewer,
grant/scope, selected team/project and review/content/request/policy/catalog/
conformance digests. It repeats owned non-Trash task, exact healthy account,
targeted grant, selected-scope, review expiry and active-source checks under the
existing owner lock order. An identical operation replay returns its existing
state; a different key/account cannot bypass one task's pending hold. Its
two-minute dispatch lease never becomes permission for another provider call.
An optional protocol-supplied exact recovery identity is reserved without
assuming Linear accepts caller IDs. Only the sole claimant, before attempting or
spawning provider I/O and while its lease is live, may record an irrevocable
request-not-sent outcome. Unknown/expired attempts cannot use that transition,
and the original operation key never becomes a new dispatch. Provider rejection
classification is reserved storage for the later certified adapter, with no
current repository/transport path to assert it.

Exact acknowledgement cannot change issue identity, destination, identifier or
validated URL. An uncertain operation may accept its exact late result after
connection removal; no credential or connection cascade erases it. Local-link
completion requires the existing owned active issue link and raw canonical
resource identity/digest, without another active Linear source on the task.
Replaying completion never restores a detached link. This port records link
proof only; the future canonical source writer must create that link and
prevent inbound capture races under the shared application boundary.

Receipts contain no reviewed title/description, credential or raw provider
response. Minimal IDs, digests, state, timestamps and acknowledged source URLs
remain until permanent task/account deletion; account cleanup erases them in
the existing owner transaction, and failures roll back. New-table indexes and
constraints are expand-only, compatible with previous binaries and left in
place for a forward fix after rollback. Automatic migration/release policy
still applies. Browser/MCP publication/recovery contracts, actual dispatch,
certified exact-result recovery and outbound-created discovery exclusion
remain LIN-08/LIN-10 work.

Publication creates a real issue after an exact version-bound editable review.
Unknown outcomes retain a durable no-redispatch state until exact recovery;
`LIN-08` must prove targeted permission and duplicate safety before live use.
The ADR fixes retention and cleanup bounds, independent kill switches, and
local-only disconnect/deletion consequences.

`linear-work-provider.ts` supplies seven fixed metadata-only GraphQL reads:
accessible team catalog, selected-team project catalog, issue/project pages,
exact UUID issue/project refetch, and private issue-destination context.
Every response reconfirms the same
viewer/workspace UUID; its current provider-confirmed workspace URL key
validates links after a rename. Each issue and project must satisfy the
server-selected teams and optional project restrictions. A multi-team project
returns once, with only selected accessible team context. Issue relationships
use exact assignee/creator IDs; project membership queries only the current
viewer, rather than collecting a workspace's people. Unknown state categories
remain informational and cannot become active work.

Read sessions bound each response to 512 KiB, each request to ten seconds,
each reported query complexity to 7,500, and each session to two minutes,
250 requests and 7,500 projected resources. Explicit page sizes are 50 issues,
10 projects, 50 teams and 20 catalog projects; nested project teams are bounded
to 100 selected teams and membership to one exact viewer. HTTP 200 with any
GraphQL error, malformed/null fields, oversize pages or incomplete nested
pagination fails the read. Request, endpoint and complexity quota headers use
provider reset times in epoch milliseconds, with a one-to-900-second backoff;
`RATELIMITED` errors also stop future requests in that session.

Private continuation handles bind the operation, exact scope and refinements
to one server session and one use. They cannot be serialized, cloned or reused
as browser/MCP cursor authority. Durable client pagination remains separate
implementation work; the internal complete-refresh coordinator is described
below. Page completion
does not imply resource absence or deletion, and an incremental read never
replaces a complete snapshot. The adapter alone does not write observations,
create a Uredan task, expose credentials or authorize Linear publication.

The internal issue-destination read is a LIN-09 preparation prerequisite, not
an authenticated capability or enabled create journey. It reads only the exact
selected team's IDs/names, revision time, Triage setting/state and at most 100
complete workflow states. The shared `linearIssueDestinationContextV1Schema`
returns an unverified documented API-default candidate and a canonical catalog
digest, with `liveVerified: false` and `publicationAuthorized: false`.
The digest includes exact workspace/viewer/team context, selected project and
standalone restrictions and complete workflow metadata, but excludes fetch time
and provider order. Incomplete/archived/foreign/duplicate metadata, absent
Backlog/Triage and ambiguous first Backlog positions fail closed. The helper
does not use a UI default/template, retain raw states, alter observations or
tasks, expose an endpoint/tool, or dispatch a mutation. The eventual review
still requires browser/MCP parity and LIN-08's live permission/default/recovery
verdict; public schema availability alone cannot satisfy those gates.

The initial storage migration `0048_keen_aqueduct` creates only
`linear_connection_scopes`, `linear_source_metadata`, and
`linear_work_observations`, plus their constraints and retention index. It does
not alter deployed tables or provider checks. Generic source resources remain
canonical identity authority; Linear metadata references the exact owner and
provider, while observations require matching connection and resource workspace
fences. The eventual writer must verify the provider subject, full raw canonical
identity and digest, fresh grant/scope versions, and the strict projection before
writing. JSON database bounds and key allowlists supplement that application
validation; they do not replace it.

Scope selection includes issues without projects explicitly, deduplicates team
IDs, and bounds the combined selected-resource count. Issue/project status,
relationships, exact dates/timeframes and safe canonical links have separate
kind-aware validation. Connection teardown cascades transient observations while
allowing linked minimal source metadata to remain. Retention maintenance and the
generic source writer/read/detach capabilities follow in later implementation
slices; the inert tables alone do not grant capture or publication authority.

The inert `createLinearObservationRepository` stores a complete bounded refresh
under the exact owner, connection, provider subject, workspace/viewer, grant,
scope and unexpired discovery-claim fences. It rechecks pause, permission,
backoff and account deletion under the same owner locks used by authorization
and scope changes. The persistence boundary independently validates the frozen
v1 metadata allowlist, selected-team/project membership and authoritative
workspace URL key; application/database contract fixtures guard against drift.

Canonical resources use the database-verified owner/provider/workspace/kind/UUID
digest, with raw identity collision checks. Independent accounts share that
resource but retain separate observations. Titles, identifiers and links may
change without changing identity; a response older than any retained confirmed
provider update fails atomically. Metadata and observations commit with the
database confirmation clock, exactly seven days of observation retention,
monotonic versions and one released lease. Lease expiry during persistence
rolls back all batches. A complete omission only marks an observation stale;
it never tombstones a resource or modifies a task/source link, including Trash.

The writer is consumed by the internal refresh adapter below. Versioned stored browsing is described below; generic link capture and retention cleanup remain
separate implementation work. It creates no task, source link or provider issue
and does not register or enable Linear.

Provider-confirmed workspace name and URL-key changes commit with the complete
snapshot while retaining the same workspace/resource UUIDs, selection version
and grant revision. A URL-key change between pages aborts that refresh; a new
refresh can accept the verified presentation change. Caller-supplied URLs never
establish a new workspace identity.

`createLinearObservationService` is an internal complete-refresh adapter with no
public route, MCP tool or job caller yet. It requires both the owner rollout and
the exact v1 manifest in the provider registry. While Linear is absent from that
registry, even valid development flags cannot authorize observation. Synthetic
conformance fixtures inject their own exact registry; they never change the
runtime registry or its immutable history.

The adapter claims one connection fetch lease before credential access,
coalesces concurrent coordinators and honors persisted backoff. Every page
rechecks owner deletion, registry/kill switch, workspace/viewer/subject,
scope/grant, pause and connection health before using the fixed GraphQL adapter.
Issue and project pages share the existing request/resource/session budgets;
provider continuations stay inside that one read session. Only both completed
collections call the transactional writer. Partial HTTP 200 errors, incomplete
pagination, duplicate/out-of-scope resources and changed fences retain the
preceding snapshot. A complete final response with exhausted quota can confirm
metadata while retaining its bounded reset deadline for the next refresh.

Provider errors write only fenced machine health/retry state. Transient backoff
increases to a quiet fifteen-minute circuit after three failures; a later
successful probe resets it. Permission or identity failure requires reconnect.
Scope/grant/claim changes cannot be overwritten by an older failure report.
Owner sweeps run at most 25 independently owned accounts sequentially and
isolate one account's failure. No content, token or provider cursor appears in
their status results or telemetry.

The additive `work_sources.available.list_v3` capability exposes authenticated
`GET /api/work-sources/available/v3` and MCP `work_items_available_v3` with the
same owner principal and `work-sources:read` permission. A required provider
selects GitHub's unchanged v2 row/filter semantics or Linear's issue/project
projection. Linear includes selected workspace/team/project, provider status,
account relationships, parent display context, source dates and `estimatePoints`.
No source property silently becomes a local task property.

Stored reads make no provider request and create no task or link. The exact
manifest and owner rollout still fence every Linear read, so the runtime's
unregistered Linear provider remains unavailable. Default results are active,
unlinked selected work; explicit filters cover state, archived items, relationship,
workspace/team/project, unprojected issues, top-level/sub-issues, updated date and
literal search. Exact resources appear once across independently authorized
accounts. Latest provider metadata controls state refinements, rather than an
older account's former active state. Active links in Trash remain linked.

Linear pages use a ten-minute purpose-separated HMAC cursor over normalized
filters, owner, account/scope/grant and confirmed snapshot digests, plus a local
keyset. They never expose a provider continuation. A refresh or changed authority
requires reload. Facets expose at most 25 accounts/workspaces and 100 observed
selected teams/projects with explicit truncation flags. Bounded literal `facetQuery` searches observed
choice names, including choices beyond the initial hundred; they are not a complete
workspace catalog. The database reads one consistent snapshot and bounds page
metadata to eight MiB before returning projections.

Paused, degraded, stale and expired current-scope metadata can remain readable
until maintenance, with a stale state, no active URL and no capture handle.
Removed scope, obsolete grant, revoked/disconnected accounts, tombstones and an
owner-deletion fence exclude discovery. Fresh rows carry an owner-bound ten-minute
signed handle over the local resource/account and grant/scope/observation versions.
The future capture capability must revalidate all authority and writable access;
these display fields or handles alone create nothing. Signing uses the identity
keyring with distinct cursor/capture purposes and accepts retained rotation keys.
GitHub's old cursor and capture authority remain on the legacy transition path.

Linear selection changes use the exact owner/connection, grant revision and
scope version. A successful edit increments that version transactionally,
marks preceding observations stale and invalidates older discovery claims.
Concurrent edits, a replaced grant, account deletion or another owner fail
without a partial update. No task, retained source identity or grant scope is
changed by selection. Provider catalogs must verify every selected team/project
before the administration coordinator calls this writer; the repository alone
cannot authorize a caller-supplied selection.

Migration `0050_damp_ulik` adds a nullable boolean `paused` to the connection
scope. A missing value means unpaused, allowing earlier binaries to keep
writing compatible rows without a backfill or required-column rewrite. Pause
is independent of transient connection health, so a late health update cannot
resume provider access. Stop remains available after permission loss; resume
and selection require valid grant authority. The server token coordinator
rejects paused scope before claiming refresh and binds its workspace/viewer
and grant revision to authenticated credential identity.

Protected resource administration adds `GET/PUT` on
`/api/integrations/linear/accounts/[accountId]/scope`, `PUT` on its `/pause`
child and `GET` on `/catalog`. Their four versioned schemas record the accepted
account-administration exemption; they do not expose work discovery or expand
publication authority. JSON mutations are capped at 64 KiB and ten seconds.
Path account IDs and server-validated owners cannot be overridden by the body.
Reads and writes use separate owner budgets and no-store responses.

Catalog choices return at most 100 searched teams and 100 searched projects;
`teamHasMore` and `projectHasMore` mean narrow the search. Only private provider
continuations are used internally. Persisted selections are hydrated separately
by exact IDs, with at most 100 teams and 500 projects. Missing choices never
silently remove a selection. Catalogs are resource labels and IDs only; they
exclude issue content, credentials and provider cursors. Project choice pages
use creation order to avoid movement caused by unrelated project edits.

A save refetches every selected team and each team's explicitly selected
projects before the owner-scoped transactional writer checks the reviewed grant
and scope versions. A project admitted through another selected team cannot
authorize it for the requested team. Every provider page and the final response
recheck scope, pause, grant, rollout and owner-deletion fences. Catalog reads
share the durable discovery lease and quota backoff with observation workers;
a partial failure does not change choices. Stopping remains available while
read-only or rollout-disabled; resume and selection require writable access.
These controls do not enable work capture, publication or the runtime registry.

Rolling deployment is safe because preceding binaries neither read nor write
these new tables. Rollback stops new provider work and leaves additive storage
for a forward fix. Do not drop the tables as an application rollback, run a
production preparer, backfill unrelated sources, or modify the migration ledger
after this migration is released. Database release still uses the serialized
automatic migration policy and advisory lock.

The protected Linear account coordinator exposes:

- `POST /api/integrations/linear/connect`;
- `GET /api/integrations/linear/callback`;
- `GET /api/integrations/linear/accounts`;
- `POST /api/integrations/linear/accounts/[accountId]/reconnect`;
- `POST /api/integrations/linear/accounts/[accountId]/issue-permission`; and
- `DELETE /api/integrations/linear/accounts/[accountId]`.

These routes derive the owner/session from validated authentication and use
same-origin mutation, owner rate budgets, bounded schemas, no-store responses
and content-free route telemetry. Their explicit ADR 0052 account-administration
exemptions do not widen the separate work capabilities. OAuth confirmation and
the exact user/workspace context commit atomically; raw immutable identity
cannot change on reconnect, and a duplicate callback returns its exact receipt.
The ten-minute handoff expiry is rechecked during finalization. New accounts
start with no selected teams, and no observation or issue is created by setup.

Credential rotation uses the additive `0049_green_major_mapleleaf` migration's
durable connection lease and encrypted-grant digest. Uncertain refresh keeps
the original replay deadline. Transient backoff and permission health changes
are claim/digest/revision fenced so an old worker cannot invalidate a newer
credential. Disconnect purges credentials and transient state before attempting
revocation; account deletion also purges owned OAuth and source records before
Neon identity removal. Neither action changes Linear issues or projects.

Hosted setup stays off pending live consent, refresh replay and revocation
overlap verification. In particular, an unretained duplicate or wrong-account
consent is not automatically revoked until LIN-08 proves that doing so cannot
invalidate another retained workspace grant. No unretained token is stored.
Read-source and publication conformance and the Settings UI remain separate
gates; these routes alone do not register Linear or enable work capture.

Settings composes Linear once in Task and work sources beside GitHub. The
provider group distinguishes owned accounts, read availability and independently
granted/available issue creation. New empty read accounts open an inline
Resources editor. Existing selected resources survive reconnect and consent;
there is no automatic resubmission or Planner setup step. Scope edits preserve
selected IDs through searches and stale saves, and their explicit Reload action
discards unsaved edits. Read-only owners can inspect available catalogs; resume,
consent and Save require writable access. Stop/disconnect remain available for
owned accounts when gates are off, including navigation to cleanup when other
integration groups are disabled. Settings reports account-load failure rather
than silently presenting an empty account list.

The browser resource-choice adapter accepts only bounded choice/account DTOs;
credentials and provider cursors cannot enter the client. Native POST forms
perform OAuth handoff. Pause and scope mutations carry the reviewed grant/scope
versions; cancellation does not send a mutation. Publication permission remains
separate and off pending the live safety gate. Shared picker stories and
synthetic HTTP browser tests verify responsive, keyboard, touch, read-only and
failure behavior without granting real provider authority.

Scheduled read reconciliation runs through the separate trusted internal
`linear.reconciliation.run_v1` capability. The one-minute scheduler selects at
most four due connections from the explicit server-configured owner cohort.
Initial, changed-grant/scope and hourly complete reads replace only that
account's observations. Five-minute incremental reads use the last committed
lease-start watermark with a two-minute overlap; omitted unchanged resources
stay available. Projections, watermark and linked-source rotation commit
together after the existing grant, scope, owner-deletion and lease fences pass.
A failed page or partial GraphQL result preserves the previous snapshot and
watermark.

Each pass also checks up to ten rotating exact linked issue/project UUIDs,
including links on completed and trashed tasks. A validated unavailable or
out-of-scope exact resource makes only that account's observation stale; another
account's valid observation remains independent. Complete absence never proves
provider deletion. Provider closure, archive, renaming, movement or access loss
updates source context and capture availability while retaining all canonical
Uredan task fields and links. No webhook, provider mutation or task import runs.
Browser and MCP source reads consume these same committed observations.

The job requires the exact registered manifest, both read gates, valid provider
configuration and a nonempty explicit cohort even locally. It remains inert in
the default runtime registry. Its ADR 0052 internal-operations exemption grants
no browser or MCP scheduling authority. Aggregate freshness and backlog signals,
capacity limits and recovery are documented in the
[deployment runbook](./deployment.md#linear-scheduled-read-reconciliation).
Synthetic adapter/database evidence does not certify live provider schema,
permissions, hosted scheduling or outbound issue creation.

Scheduled retention runs through the trusted internal `linear.retention.run_v1`
application capability. The authenticated `/api/cron/purge-linear-retention`
route is checked every five minutes, with no caller-supplied owner or batch
parameters. Healthy idle cleanup may wait for the next ten-minute repair slot.
Each database run claims at most four owners and removes at most 100 expired
OAuth transactions, 100 expired unlinked observations and 100 expired unlinked
metadata records per owner. A durable queue rotates unfinished or busy owners;
two-minute leases allow recovery after interrupted runs. Each owner's deletions
commit together, independently of other owners.

The ten-minute OAuth deadline and seven-day unlinked-content deadline remain
unchanged. Observation and metadata purge waits another eleven minutes to
protect outstanding capture authority. Active source links protect retained
provenance even when their task is completed or in Trash. Canonical tasks,
resource identities, source links, capture receipts and credentials are not
retention targets. Cleanup remains available with provider gates off and keys
absent, and performs no provider requests. Its ADR 0052 internal-operations
exemption grants no browser, MCP or external-provider authority. The
[deployment runbook](./deployment.md#linear-scheduled-retention) defines bounded
telemetry, backlog alerts, capacity validation and recovery; local tests do not
certify hosted execution or enable the connector.

### Implemented registry

Provider manifests are server-only application contracts under
`packages/application/src/integrations`. They are deliberately separate from
`capability-manifest.json`: a provider manifest describes what an external
system supports, while the application capability manifest proves browser/MCP
parity for an authenticated Uredan use case.

The production registry currently contains exact v1 manifests for three
accepted, implemented providers:

- Google Calendar under ADR 0027; and
- GitHub read-only work sources under ADR 0038; and
- Gmail alpha current-message capture and reviewed drafts under ADRs 0048 and 0050.

[ADR 0043](./adr/0043-read-only-azure-devops-work-sources.md) accepts the
Azure DevOps Services work-source contract, but it does not register or enable
Azure DevOps. The provider must remain absent from the production registry
until its exact manifest, deterministic adapter, endpoint and field allowlists,
browser/MCP application capabilities, provider setup, and default-off rollout
have passed provider-specific conformance. Documentation acceptance alone must
not widen a provider enum, database check, feature flag, Settings response, or
Available work schema.

[ADR 0048](./adr/0048-gmail-explicit-message-capture-and-reviewed-draft-handoff.md)
and [ADR 0050](./adr/0050-alpha-gmail-apps-script-capture-and-source-links.md)
accept Gmail current-message capture and separately enabled reviewed draft
creation. Gmail now has an exact registered v1 manifest, validated Apps Script
transport contract, metadata and endpoint allowlists, provider-neutral source
persistence and receipts, and browser/MCP source and draft capabilities. The
runtime remains default-off and cohort-protected; registration is not Google
review, hosted enablement, Marketplace publication, or live production proof.
Initial `capture_link` requires the validated staged-web backlink in the same
atomic commit; a missing or unsafe link creates no task and never falls back to
unlinked capture. **Source link unavailable** is a later retained-source state
after client, account, disconnect, consent, or access loss. The accepted
provider-presentation exemption applies only to the current-message trigger; it
does not let browser or MCP input supply trusted Gmail identifiers, content, or
URLs, and it does not exempt draft preparation from browser/MCP parity.

The accepted Gmail base scopes are `openid`, `gmail.addons.execute`,
`gmail.addons.current.message.metadata`, and `userinfo.email`. Message body,
thread, and mailbox read scopes are excluded from the persistent connection.
The Apps Script host separately holds temporary
`gmail.addons.current.message.readonly` authority for the exact active message.
Draft creation requests the restricted `gmail.compose` permission just in time
and the adapter may expose only `users.drafts.create`; Google describes that
provider grant as managing drafts and sending email, so endpoint allowlisting
must never be presented as narrower consent. Capture and draft rollout gates
remain independent.
Repository, Google review, isolated-host, protected release, cohort, and live
evidence are executed and recorded separately under the
[Gmail provider review and rollout evidence](./gmail-provider-rollout.md)
runbook.

[ADR 0049](./adr/0049-slack-message-capture-and-reviewed-posting.md) accepts
Slack as Uredan's first messaging provider, with the complete interaction and
privacy gate in
[Slack messaging integration UX](./research/slack-integration-ux.md). It does
not register or enable Slack. No provider ID, manifest, credential, schema,
route, capability, Settings response, shortcut, event subscription, permission,
or feature flag may be added merely because the documentation is accepted.
Slack remains absent from the production registry until an exact manifest,
shared workspace-install and per-Slack-user/Uredan-owner authorization model,
raw-request verifier, selected-message projector, exact-source/permalink policy,
browser/provider/MCP application capability, deterministic conformance, and
default-off staged rollout have passed review.

Slack implementations must not store one workspace bot token in each owner's
connection or treat an installer as authority for every workspace member. The
initial capture grant is exactly `commands` and carries no message-history or
write scope. `app_mentions:read`, `chat:write`, and `lists:write` belong to
separate capabilities and rollout gates. Reviewed posting does not authorize
`chat:write.public` or impersonation, and Slack Lists remain unimplemented
until their separate accepted decision.

The source tree now contains the inert Slack installation foundation under
`packages/application/src/integrations/slack` and an unregistered Slack v1
manifest. It has no production caller, route, credential, schema, Settings
response, or feature-flag reader, and Slack stays omitted from the production
registry and manifest-history ledger. The foundation fixes:

- the `v0` HMAC-SHA256 request verifier over the untouched raw body with a
  five-minute replay window, constant-time comparison, a 64 KiB body bound,
  and at most one previous signing secret during rotation;
- installation identity as app plus optional Enterprise plus workspace, where
  an organization-wide install, a Grid workspace install, and a plain workspace
  install are three distinct keys;
- capability-level bot scopes: `commands` always, and `app_mentions:read`,
  `chat:write`, or `lists:write` only when that named gate is enabled. A grant
  without `commands` or with any history, read, search, profile,
  `chat:write.public`, or `chat:write.customize` scope is rejected rather than
  stored, and additive scopes that remain after a capability is turned off are
  reported for Settings disclosure;
- install and upgrade through `oauth.v2.access` with an empty user scope, so the
  installer never receives a Uredan-held user token. The authorizing Slack user,
  the bot user, and every other workspace member remain distinct;
- individual binding through Sign in with Slack requesting only `openid`. The
  one-use user token reads immutable user, workspace, and Enterprise IDs from
  `openid.connect.userInfo` and is never retained; name, email, and avatar
  claims are discarded;
- invocation resolution that authorizes only an exact installation-and-user
  binding. An unbound member gets `authorization_required`, a Slack Connect
  member of another workspace is `external_user`, and a binding already held by
  another owner is reported as `bound_elsewhere` without revealing that owner;
- reinstall, upgrade, bot replacement, and token-rotation merges that keep the
  same installation key and fail closed on a different workspace or bot;
- Web API error mapping to the narrowest provable scope: installation, binding,
  source, or transient. Source access loss never changes installation health or
  claims deletion; and
- idempotent uninstall and `tokens_revoked` handling that purges credentials and
  revokes dependent bindings without deleting Uredan tasks or Slack objects.
  One owner's disconnect revokes the shared bot token only when no other
  binding depends on it, and an unconfirmed `auth.revoke` stays unconfirmed.

Every contract error carries a static code only, and provider credentials are
wrapped so string, JSON, and inspection output is redacted.

The default-off Settings connection builds on that foundation. It adds three
additive tables: a shared `slack_installations` row, owner-scoped
`slack_user_bindings`, and session-bound `slack_oauth_transactions`. The
installation row is the one deliberate record without an owner column, because
ADR 0049 forbids copying a workspace bot credential into each owner's
connection. Browser routes reach it only through an owner-predicated binding
join. Only a signed provider event and the callback that just proved the
installation resolve it by keyed hash. Expired handshakes are deleted in
bounded hourly batches by `/api/cron/purge-slack-oauth-transactions`. The Settings routes use ADR 0049's
account-administration exemption: `slack.accounts.read_v1`, `authorize_v1`,
`reconnect_v1`, `callback_v1`, and `disconnect_v1`. Message capture, mentions,
and posting are not exempt and are not implemented. Slack stays outside the
production provider registry until capture ships with browser/MCP parity.

The source tree contains an unregistered Azure DevOps v1 manifest plus pure
request, response-projection, identity, URL, pagination, rate-limit, and
Microsoft Entra OAuth transport contracts. Its only production caller is the
default-off Settings account-administration coordinator; it cannot discover
Available work, capture/link tasks, poll in the background, or serve MCP. The
transport fixes the organization-only v2 authority, code-only PKCE request,
Azure DevOps resource `/.default` scope, server-side token exchange, exact
granted-permission verification, forced-consent repair for a partial prior
grant, tenant-specific signing keys, and tenant-bound ID-token verification.
Retryable provider failures stay distinct from reconnect-required grants. The
provider remains omitted from the production registry and immutable
manifest-history ledger until runtime and browser/MCP conformance ship.

The database package contains an additive connection anchor and durable OAuth
transaction boundary. `integration_connections` resolves its
provider through the owner-scoped `integration_provider_subjects` row rather
than widening the deployed GitHub connection table. It retains only versioned
identity hashes, a bounded display label, the exact confirmed permission names,
an encrypted credential envelope, expiry, and manifest-aligned health state.
The envelope retains only the tokens plus minimal issuer/object/profile IDs
needed to revalidate refreshed grants and rotate HMAC keys; unused tenant,
subject, and display-name ID-token claims are discarded after callback.
`integration_connection_discovery_claims` adds one short-lived, owner- and
connection-scoped token lease for Azure provider work. A claimant installs or
reclaims the row while holding the same owner and connection locks used by
grant persistence; a concurrent follower observes the live expiry and makes no
token or provider request. Grant refresh preserves only the exact active claim,
while reconnect replaces the grant and clears an older claim. Every lease
decision locks the claim row before reading a fresh database
`clock_timestamp()`; caller timestamps cannot keep an expired worker alive.
`integration_oauth_transactions` stores only hashed state/session bindings and
an encrypted PKCE/nonce payload that is valid for at most 15 minutes and then
eligible for bounded cleanup. Creation holds the owner lock, deletes that
owner's expired Azure transactions, and enforces at most 20 retained
transactions per owner, so abandoned Connect attempts cannot grow without
bound even without a scheduler. Consumption is one-time, and successful
connection confirmation plus the terminal callback result commit in one
database transaction. Duplicate callbacks return the retained terminal result;
wrong-account or stale reconnects cannot mutate the connection.

The isolated connection repository currently accepts only the exact Azure
DevOps issuer shape and `vso.profile`, `vso.work`, and `vso.code` bundle. A
second inert Azure-only repository persists selectable organization, project,
and repository graphs without registering or calling the provider.
`integration_source_resources` is a content-free canonical exact-identity and
lifecycle anchor. Its owner-scoped v1 digest is both the bounded unique key and
an exact database CHECK over the retained raw tuple; the long raw identity
values are deliberately not B-tree keys. `integration_resource_observations`
keeps each connection's bounded label, selection, availability, health, and
monotonic version separate. Its composite owner/connection/subject FK cascades
on local connection purge. This first observation shape is explicitly fixed to
`azure_devops`. A provider-bound resource FK prevents it from grafting a
canonical identity from another provider, while the Azure-only writer verifies
the exact connection subject/provider and every read repeats both provider
predicates. The parent uniqueness/FK path also carries provider and requires
the complete hierarchy to be observed through that same connection. Two
accounts can therefore observe one canonical resource without merging their
presentation or health.
`integration_resource_discovery_omissions` retains a current-revision,
direction-scoped reason when repository enumeration fails beneath an otherwise
available organization or project. It is an observation child, not connection
health and not a fabricated repository row, so a first-time Repos permission
failure remains distinguishable from a verified empty repository list while
Boards stays usable.

Resource confirmation locks and verifies the exact Azure connection,
provider-subject anchor, current grant revision, and live discovery token
before writing. The complete resource snapshot, replacement omission set,
Healthy connection transition, and exact claim deletion commit atomically, so
an expired or replaced worker cannot publish resources or health. Exact
replay creates no row and advances no version; older or same-time conflicting
confirmation, a stale reconnect revision, digest collision, cross-owner
reference, cross-provider graft, wrong hierarchy, unavailable or tombstoned
selection, and stale selection CAS fail closed with static errors. Deselecting
a parent also deselects its retained descendants atomically. New selection
rechecks the enabled Boards/Repos directions, the full healthy selected
ancestor chain, the current grant revision, and current-revision repository
omissions inside the same owner-locked transaction; deselection bypasses those
availability gates so cleanup remains possible after reconnect or disablement.
A later healthy confirmation may advance freshness without churning the
selection CAS version when no semantic observation field changed. Enumeration
stops before an eleventh project page for one organization, and the
500-resource connection limit is enforced during accumulation and again before
a write can partially commit.

The authenticated Settings adapter owns these account-administration routes:

- `POST /api/integrations/azure-devops/connect`;
- `GET /api/integrations/azure-devops/callback`;
- `GET /api/integrations/azure-devops/accounts`;
- `DELETE /api/integrations/azure-devops/accounts/[accountId]`;
- `POST /api/integrations/azure-devops/accounts/[accountId]/reconnect`;
- `POST /api/integrations/azure-devops/accounts/[accountId]/refresh`; and
- `PATCH /api/integrations/azure-devops/accounts/[accountId]/resources/[resourceId]`.

The routes derive owner and session identity from validated authentication,
enforce same-origin mutation, owner rollout, entitlement, rate-limit, bounded
input, and no-store response contracts, and call one server-only coordinator.
After consuming a fresh callback transaction, the coordinator rechecks the
session's writable entitlement and records an error without exchanging the
authorization code if access became read-only; Disconnect remains available
for local cleanup.
This Settings surface uses ADR 0043's account-administration exemption and adds
no MCP tool. Reconnect confirmation uses a monotonic grant revision and
compare-and-swap; stale overlapping reconnects and resource writes fail closed.
New and refreshed grants are persisted as Degraded/Syncing before discovery;
only a complete resource confirmation makes the connection Healthy. A
provider-requested future retry time is persisted and blocks an immediate
manual retry. Resource-scoped unavailable or permission failures remain on the
smallest resource instead of degrading every connection, and a complete
discovery marks omitted resources unavailable rather than leaving stale scope
healthy. Repository-subtree omission scopes retain permission loss separately
from provider disappearance. Callback, reconnect discovery, and manual refresh
all acquire the same database-backed per-connection discovery claim before
token refresh or provider work and renew it during bounded enumeration. A
concurrent manual follower returns HTTP 202 with `coalesced: true` and makes no
outbound request. Success atomically releases the exact claim with the snapshot;
failure health and cleanup are token-, expiry-, and refreshed-grant-revision
fenced, so an expired worker cannot overwrite its successor. Persisted account
labels come only from the provider adapter's validated Azure profile response;
the broader Entra ID-token display name is not retained.

Disconnect is deliberately local-authoritative: it purges the encrypted grant
and connection-scoped resource observations, returns remote revocation as
unconfirmed, and never claims Microsoft tenant consent was removed. The Entra
flow has no token-specific revocation endpoint. Provider disablement still
retains this cleanup path, while every authorization callback rechecks its
owner's rollout membership before consuming the durable transaction.

An additional inert Azure-only item repository now accepts one complete
zero-or-more replacement set for one selected project and Boards work-item kind,
or one selected repository and Repos pull-request kind. The canonical sorted
set has an owner/connection/scope-bound digest and a monotonic generation. An
exact later replay may advance confirmation without generation churn; an older
complete set is ignored, while a different set at the same confirmation instant
fails closed. An empty confirmed set is meaningful and marks every prior
observation in that exact collection stale rather than silently leaving it
available.

Items reuse `integration_source_resources` as their connection-independent
canonical exact identity. The same exact item observed through two connections
therefore has one canonical owner-scoped identity and two complete,
connection-scoped observations. Each observation retains only the normalized
work-source projection: item kind and number, bounded title and type, bounded
provider-state label plus one of the reviewed normalized categories, lifecycle,
owner relationship, validated backlink, revision/projection digest, provider
timestamps, last confirmation, and capture availability. An item omitted from
a newer complete set is retained as stale and made unavailable for capture; it
does not tombstone the canonical identity or mutate any task.

Replacement locks and verifies the exact Azure connection subject and current
grant revision, then requires the complete organization-to-project or
organization-to-project-to-repository chain to belong to that connection,
remain selected and available, carry the same confirmed grant revision, and
still match the observation versions captured before the provider fetch. A
deselect/reselect or resource refresh therefore invalidates an in-flight or
retained set until a new complete replacement confirms against the new scope
versions. Read projections independently derive effective staleness and capture
eligibility from the live connection, full scope chain, canonical item
lifecycle, and retention deadline; stored capture flags are not authorization.

Boards revision and provider `ChangedDate` cannot regress. A later
same-revision presentation refresh may update renamed scope labels, a resolved
backlink, or reviewed state-catalog context under a fresh scope fence; different
semantics at the same confirmation instant still fail closed. Confirmation
timestamps more than five minutes ahead of the trusted server clock are
rejected. Every confirmed observation records a retention marker exactly seven
days after its last confirmation, and expired rows read as stale and
capture-disabled. This slice does not schedule or perform retention cleanup.

An inert `AzureDevOpsReadPortV1` and app-server implementation now constrain
Azure reads to thirteen typed operations: profile and account discovery,
resource-area resolution, project and repository discovery, work-item type and
state catalogs, category-aware WIQL, work-item batch/detail/revisions, and
pull-request page/detail reads. The request compiler owns the exact hosts,
resource-area-relative paths, HTTP methods, API versions, query keys, and WIQL
body. Callers cannot provide an arbitrary URL, method, body, query, or WIQL
fragment. A validated Resource Areas response becomes a
`provider-instance-attested` resolved-service handle bound to its organization
and Core, Git, or WIT area; a data operation cannot accept a service base
recreated by a caller or attested by another provider instance. The provider
snapshots its access token at construction, validates it before first use, and
snapshots each operation input before any asynchronous work, so later caller
mutation cannot change request authority. The token is never an operation
argument or result.
While Azure remains inert, the architecture check rejects every non-test
importer of the app-server provider module.

Responses are read through a bounded streaming JSON decoder and immediately
reduced to the strict adapter projections; redirects, unexpected content types,
invalid JSON or UTF-8, over-limit bodies, invalid or non-advancing numeric
project cursors, non-progress reporting watermarks, and service-area crossing
fail closed, and every rejected response stream is
explicitly cancelled. Work-item batches emit only the lowercase provider wire
values `$expand: "none"` and `errorPolicy: "fail"`. Reporting requests fix
`includeLatestOnly=true`; the page projector rejects duplicate item identities
instead of treating a highest historical revision within one page as current.
HTTP and provider rate signals become bounded scheduling metadata. The optional
observer receives only the operation, static outcome, duration bucket, HTTP
status class, and rate state—never request URLs, headers, tokens, cursors,
identifiers, titles, response bodies, or thrown causes. WIQL deliberately asks
for 7,501 rows; receiving that sentinel produces the static `limit_exceeded`
error, so the retained 7,500-item maximum cannot silently truncate a supposedly
complete snapshot.

Work-item responses must also return `System.TeamProject` equal to the current
selected-project label. That field is used only to reject moved or mismatched
work items and is discarded from the retained projection.

Azure remains unregistered. The default-off Settings account-administration
coordinator and the scheduled work-sync orchestrator are the provider's only
production callers. Settings makes the bounded profile/resource calls needed
for explicit Connect or Refresh. Scheduled sync (AZDO-04/05) uses the same
connection discovery lease, token refresh and identity checks, then replaces
each selected project's active Boards set and each selected repository's
active pull-request set through the fenced item repository. The
`work_sources.available.list_v4` browser route and MCP tool read those stored
projections only. AZDO-06 adds the Azure DevOps tab in the existing Planner and
Tasks Available work rail, explicit capture through
`work_sources.items.create_task_v3` (Add, Add to... and a valid desktop drop),
retained provenance in task details through `tasks.integration_sources.list_v3`,
and local unlink with Undo through `tasks.integration_sources.detach_v3`. Capture
commits task, placement, generic source link, bounded provenance snapshot and
receipt in one owner transaction from an observation confirmed within 30
minutes; Azure DevOps is never contacted or changed. Migration 0056 adds only
`azure_devops_task_capture_receipts` and `azure_devops_task_source_snapshots`.
Provider payload retention and write-back remain excluded. This work does not alter
GitHub or Calendar storage, widen the GitHub v1 browser/MCP DTO, or activate
product behavior. Durable policy scopes, source-link cutover, provider-neutral
application capabilities, browser/MCP adapters, runtime gates, and rollout
remain separate accepted implementation slices.

The deliberately simple per-item writes are not yet bulk writes, so the
scheduled worker adopts a smaller end-to-end limit: at most 500 active items
per project or repository and 2,000 items per connection run. A scope above
its limit fails closed as `limit_exceeded` and keeps its previous complete
set; it is never persisted as a silently capped set. The aggregate run quota
stops after the current scope, and later runs process the least recently
confirmed scopes first so no selected scope starves. The repository still
validates at most 7,500 items, matching the WIQL completeness sentinel.

Migration 0038 creates only the two new tables, their owner-scoped foreign keys,
checks, and indexes. It alters or backfills no deployed row. Rollback stops any
future caller and promotes a compatible application while leaving the additive
tables for a forward fix; it never down-migrates or routes Azure credentials
through the GitHub or Calendar repositories.

Migration 0039 adds only `integration_source_resources` and
`integration_resource_observations` plus their owner-scoped constraints and
indexes. It does not alter, backfill, reference, or widen the live GitHub
`external_work_items` or `task_external_work_links` authorities. Rollback keeps
the inert additive tables in place and disables any future caller; item
observation and Azure task capture remain blocked on the separately gated ADR
0042 source-link transition.

Migration 0040 adds only `integration_item_collections` and
`integration_item_observations` plus their owner-, connection-, provider-,
scope-, and canonical-identity constraints and indexes. It neither changes the
legacy GitHub item/link tables nor makes Azure discovery or capture reachable.
Rollback disables any future item writer and keeps the additive tables for a
forward fix; it does not delete retained observations or down-migrate shared
data.

Migration 0042 adds only `integration_connection_discovery_claims` and
`integration_resource_discovery_omissions` plus their owner-scoped foreign
keys, checks, and indexes. It alters or backfills no deployed row. Rollback
disables Azure Connect/Refresh and promotes a compatible application while
leaving both additive tables in place; a forward fix may reclaim expired claim
rows or replace omission projections, but must not down-migrate shared data or
publish a resource snapshot without the exact live claim.

Before a second provider receives a resource writer, the connection foundation
needs its separately reviewed online preparer for a provider-bearing subject
key and the observation table needs the matching full subject-provider FK.
That cutover must expand the Azure-only observation CHECK explicitly; a generic
writer must not rely only on caller input for this last connection-to-provider
edge.

Manifest history is append-only per provider. A registered provider begins at
manifest version 1, and every later version is registered together with every
contiguous earlier version. Registry construction fails closed for a duplicate
exact version, a provider whose first registered version is not v1, or a gap in
its history. These failures use static, content-free error messages and stable
reason codes.

`schemaVersion` versions the shared manifest document shape and is currently
fixed at 1. `manifestVersion` versions one provider's immutable contract. A
change to either meaning requires the corresponding new version. Adopting a
new `schemaVersion` also requires registering a new `manifestVersion`; an
existing registered document is never edited in place.

The registry freezes every parsed historical manifest and exposes them in
canonical provider-then-version order regardless of registration input order.
Consumers must use `getExact(provider, manifestVersion)`: there is no latest,
fallback, or implicit-upgrade lookup. Registering v2 therefore does not remove
v1, rewrite a v1 policy or persisted reference, or claim that an adapter can
execute v2. Moving owner-scoped state to a later manifest is a separate,
explicit application operation with its own compatibility, permission,
confirmation, persistence, rollout, and rollback evidence.

`packages/application/src/integrations/provider-manifest-history.json` pins
every production manifest version with `sha256-canonical-json-v1`. That
fingerprint recursively sorts object keys, preserves array order, serializes
the result as JSON, hashes its UTF-8 bytes with SHA-256, and records the raw
lowercase 64-character hexadecimal digest. The application test requires the
live registry to match that ledger exactly. The architecture gate compares the
ledger at the trusted pull-request base SHA with the current ledger per
provider: an existing provider's entries must remain an unchanged prefix, so
only a new contiguous version or a new provider can be appended. A removed
provider, shortened history, edited historical digest, malformed or missing
base ledger, or coordinated edit of an old manifest and its digest fails
closed. The only missing-ledger exception is pinned to the exact `main` commit
that precedes the ledger's initial introduction.

A roadmap entry does not belong in the production registry. Register a new
provider only after its provider-specific ADR accepts current permissions,
identity, retention, provider review, UX, rollout, and rollback evidence and an
adapter has passed conformance.

For Azure DevOps, the adapter is limited to Entra-backed Azure DevOps Services
and the exact `vso.profile`, `vso.work`, and `vso.code` consent bundle accepted
by ADR 0043. Because `vso.code` grants repository-source access in addition to
the pull-request metadata Uredan needs, the adapter must enforce the accepted
endpoint and field allowlists on every request and response. That application
boundary reduces retained and processed data; it does not reduce the token's
provider-side authority and must never be presented as doing so. Personal
access tokens, legacy Azure DevOps OAuth, Azure DevOps Server, MSA-only
fallback, source/diff/commit access, write scopes, and provider mutation remain
unsupported.

Each manifest declares:

- an exact provider and manifest version, surface, independent platform and
  provider gates, and prospective disable behavior;
- immutable issuer/tenant/subject account identity, zero-to-many independent
  connections or an ADR-backed exception, and connection-independent resource
  identity;
- selectable resources, canonical URL policy, item types, field authority, and
  each explicitly supported or unsupported direction;
- minimum and just-in-time escalated scopes, read-only or provider-write access,
  explicit activation, confirmation, and stop-future-work behavior;
- webhook verification, delivery identity, polling, cursor, refetch, retry,
  replay, ordering, rate-limit, and outbound idempotency behavior;
- source lifecycle and disconnect semantics; and
- connection/resource health, local-task availability, retention, redaction,
  and content-free observability.

`assertIntegrationProviderPolicy` accepts only the exact manifest version. An
enabled capability must name a declared item type and supported direction and
must possess every declared permission. Selected-field synchronization must
name one or more fields explicitly authorized for that direction. Unsupported
directions therefore cannot become active Settings policy.

## Provider policy planning

`packages/application/src/integrations/provider-policy.ts` is the pure,
server-only planning contract that a later owner-scoped Settings capability
will call. It does not persist a policy, start OAuth, enable a provider, or
change browser or MCP behavior. It keeps three facts separate:

- policy intent is the explicit set of capability, resource type, direction,
  and selected-field choices the owner is asking for;
- confirmed intent is the last committed capability selection, bound to one
  application-owned owner/connection/resource policy scope and a
  persistence-owned optimistic concurrency version; and
- granted scopes are the current authoritative permission snapshot for one
  independently authorized account. They are trusted, owner/connection-scoped
  application input and never browser or MCP input.

The capability matrix expands every registered capability and resource type
across all five directions. Each entry is permission `satisfied`,
`permission_required`, or `unsupported`, with exact minimum, escalated,
required, and missing scopes, confirmation behavior, disable behavior, and
field authority. This is permission evaluation, not a claim that runtime
gates, connection health, or provider acknowledgement are satisfied. Unknown
capabilities, resource types, or selected fields are reported as content-free
unavailable-policy reason codes; they are never echoed into errors or
represented as active policy.

Safe defaults require explicit capability/resource targets. They compile only
supported `observe` and `capture_link` directions for those targets. Manifests
must classify both safe directions as read-only provider access and cannot
assign escalated permission to either one. An outbound-only target is rejected
instead of silently discarded. An empty target set is fully off. The
constructor never selects
`prepare_externally`, `publish_after_review`, or
`keep_selected_fields_in_sync`, so it cannot imply an external mutation or
request an outbound permission.

Named policy presets are deterministic shorthand for the same explicit intent:

| Preset                         | Exact required selections                                                                 |
| ------------------------------ | ----------------------------------------------------------------------------------------- |
| `off`                          | None                                                                                      |
| `link_only`                    | `capture_link`                                                                            |
| `bring_into_uredan`            | `observe` and `capture_link`                                                              |
| `keep_selected_fields_in_sync` | `observe`, `capture_link`, and `keep_selected_fields_in_sync` with named, nonempty fields |

Each active-preset target names one resource type and the exact capability ID
for every required direction, allowing a provider to split observation,
capture, and synchronization across capabilities. Compilation always emits the
complete mapping in deterministic manifest-first order. It never selects
`prepare_externally` or `publish_after_review`, filters unsupported selections,
or persists a second preset model. The strict planner must accept the complete
intent; otherwise it returns content-free blocked issues and no weaker subset
can become active. `off` is a prospective empty policy, not an unlink,
disconnect, permission revocation, data deletion, or compensating action.

The transition planner and authorization settlement are deterministic and do
not mutate state:

| Outcome                                               | Candidate                                | Required behavior                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ready`                                               | Exact canonical intent                   | Permissions and every newly enabled `preview_and_confirm` direction have exact transition-bound evidence. The caller may attempt an optimistic commit against the reported confirmed version. Turning a direction off is prospective and does not revoke provider grants or mutate either side.                    |
| `permission_required`                                 | None                                     | Request only the reported missing scopes. Preserve confirmed intent. The permission-satisfied subset contains only directions whose grants still exist, so a missing outbound grant does not stop independently permitted inbound work.                                                                            |
| `confirmation_required`                               | None                                     | Preview and confirm every reported newly enabled direction before a candidate can exist. A pre-granted provider scope never bypasses this state.                                                                                                                                                                   |
| `blocked`                                             | None                                     | Return stable reason codes and selection indexes for manifest mismatch, unknown capability, unsupported resource or direction, invalid selected fields, duplicate direction, undeclared grant, or mismatched confirmation. Also return the safe permission-satisfied confirmed subset; do not start authorization. |
| authorization granted                                 | Ready-to-commit or confirmation-required | Re-read confirmed intent, verify the exact scope and transition binding, reject a changed optimistic version or intent digest, verify the complete grant, and re-plan. Provider acknowledgement does not itself persist policy or satisfy an outstanding preview.                                                  |
| authorization cancelled, failed, incomplete, or raced | None                                     | Return the exact re-read confirmed intent unchanged plus its current permission-satisfied subset. No partial intent becomes active.                                                                                                                                                                                |

### Adapter active-policy boundary

`materializeIntegrationProviderActivePolicy` is the sole bridge from stored
confirmed intent and the current authoritative permission snapshot to policy a
provider adapter may execute. The materializer validates the exact immutable
manifest version, rejects malformed or unsupported confirmed selections and
undeclared grants with typed, content-free errors, and canonicalizes selections
in manifest-first order. It then returns exactly one of four outcomes:

| Outcome       | Adapter policy | Meaning                                                                                                                                |
| ------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `off`         | None           | The confirmed intent is explicitly empty.                                                                                              |
| `unavailable` | None           | Confirmed selections exist, but none currently has every declared minimum and escalated permission.                                    |
| `active`      | Opaque object  | Every confirmed selection is supported and currently permitted.                                                                        |
| `degraded`    | Opaque object  | At least one confirmed selection remains permitted; only that canonical subset is exposed, and blocked canonical indexes are reported. |

The active object is deeply frozen, bound to the exact manifest content, and
registered in a process-local weak registry. Provider adapters must require the
exact issued object through `isTrustedIntegrationProviderActivePolicy`; a
clone, serialized reconstruction, forged structural match, or object checked
against altered manifest content is not trusted. The object intentionally does
not carry provider credentials or granted scopes.

Permission loss never rewrites confirmed intent. For example, loss of an
outbound grant can produce `degraded` with an independently permitted inbound
selection still active, while loss of every required grant produces
`unavailable`. Restoring the authoritative grants can materialize the original
confirmed selections again without a policy mutation. The blocked indexes are
diagnostic positions in canonical manifest-first order and do not echo provider
or user content. Runtime flags, connection health, provider acknowledgement,
and idempotent command delivery remain separate gates; materialization alone
does not enable or call any provider.

`packages/application/src/integrations/provider-policy-state.ts` defines the
server-only confirmed-state compare-and-swap reducer contract. A new trusted
policy scope starts at version zero with an explicit empty (`off`) intent. Only
a planner `ready` result or authorization `ready_to_commit` settlement can
enter the commit path. It must be the exact, opaque in-process object issued by
those planners for the same immutable manifest; clones, serialized objects,
same-version altered manifests, and structurally similar input are not trusted
commit evidence. Issuance records only that ephemeral provenance in a
process-local weak registry; it performs no product-state or provider write.
The reducer canonicalizes intent in manifest-first order and then behaves as
follows:

- a semantically identical candidate is `already_confirmed`, including an
  exact retry after another caller committed that same candidate, and does not
  advance the version;
- a different candidate commits only when the opaque scope, expected version,
  and canonical expected intent still match, then advances the version exactly
  once;
- a different candidate evaluated after an authoritative state advance, a
  stale ABA attempt, cross-scope request, or confirmed-state manifest mismatch
  returns a content-free reason code, the last confirmed policy, and no partial
  candidate; and
- rollback is a newly planned forward change containing the earlier explicit
  intent. It never decrements or reuses a confirmed version.

The confirmed shape contains only the opaque policy scope, monotonic version,
provider and manifest version, and explicit capability selections. It never
contains a preset ID, provider grants, authorization context, confirmation
receipts, tokens, provider payloads, task content, or account display data.
Current permission-satisfied intent remains a projection of the last confirmed
intent and current grants; permission loss cannot rewrite confirmed state.
Every state result is deeply frozen and malformed input fails with a static,
content-free code.

This reducer does not resolve a scope for an owner and does not perform an
atomic database write. Two calls evaluated over the same stale snapshot may
each plan a commit; the durable repository CAS must select the sole winner.
Durable owner/connection/resource scope binding and repository CAS must land
together once the provider-neutral connection/resource anchor is accepted;
provider-specific nullable or unenforced polymorphic foreign keys are not an
acceptable shortcut.

The deterministic conformance fixtures include a test-only reference policy
store around that reducer. One store owns one exact provider manifest, and one
opaque policy-scope ID is permanently bound to one owner, one connection, and
either the connection as a whole or one selected connection resource. Both the
scope ID and the full anchor are unique; reads and commits require the exact
anchor, while a missing scope and a wrong owner, connection, or resource return
the same content-free result. The fixture performs one synchronous
read/reducer/write step, stores only the resulting confirmed policy, and counts
only reducer outcomes. It never stores provider grants, authorization state,
confirmation receipts, task or provider content, or rejected commit input.

The fixture deliberately has no removal operation. Deleting and then reusing a
scope ID would let an old planner-issued version-zero commit become valid again.
A future durable repository must retain a tombstone or another permanent
non-reuse proof before disconnect or account deletion may retire a scope. This
reference store proves deterministic adapter expectations only: it does not
resolve a trusted production anchor, persist state, prove database concurrency,
or authorize browser or MCP behavior.

The permission plan's frozen authorization context is server-held state. It
binds one opaque policy scope, transition, provider/manifest version, confirmed
version and digest, canonical requested-intent digest, confirmation receipts,
pre-authorization grant snapshot, and missing-scope delta. It must never be
accepted from browser or MCP input. Authorization results repeat the exact
transition and policy-scope binding, preventing a grant for one account from
settling another account's plan.

`trustedConfirmationReceipts` is likewise application-only input. A receipt is
issued and persisted by the future server-side preview/reconciliation
capability, then verified before this planner receives its opaque receipt ID,
preview revision and digest, exact selection, policy scope, transition, and
confirmed version. Browser, MCP, OAuth state, and provider callback input must
never construct or submit a trusted receipt. The pure planner checks the exact
binding; the application capability remains responsible for issuance and
verification authority.

Scope and capability ordering follows the immutable manifest rather than input
order. Confirmed intent never stores a connection's provider grants. Existing
extra declared grants are not treated as enabled capabilities or silently
revoked. Unsupported, permission-blocked, and unconfirmed directions cannot be
committed. Every returned plan is deeply frozen. Malformed programmer input
throws a typed error with a static, content-free message and allowlisted code.

Durable persistence per owner/connection/resource, Settings exposure for named
presets, policy preview and reconciliation UI, versioned browser/MCP
application capabilities, offline behavior, and provider-specific permission
handoff remain later implementation slices. Those user-visible slices must
complete the UX-safe feature gate and browser/MCP parity before release.

## Provider implementation sequence

1. Complete the UX-safe feature gate and accept the provider ADR. Record the
   before/after step count, insertion point, responsive and focus behavior,
   permissions, external identity, retention, review/distribution, kill switch,
   and whole-journey verification.
2. Add and test one exact provider manifest without widening an existing DTO,
   database check, feature flag, or UI merely because a provider ID now exists.
3. Add a deterministic adapter behind provider-neutral application ports. The
   adapter parses bounded provider input and emits provider-neutral commands or
   projections; it never imports database repositories, browser transport, MCP,
   React, or UI code.
4. Add independently authorized connections and connection-resource
   observations with stable issuer/tenant/subject and canonical resource
   identity. Reconnect and duplicate callbacks must be idempotent. One account
   failure or disconnect must not affect another.
5. Add each authenticated read or mutation as a versioned
   `@uredan/application` capability, then compose both browser and MCP adapters
   or record one narrowly accepted account-administration/provider-presentation
   exemption.
6. Use expand-only migrations and rolling-deploy-compatible readers/writers.
   Do not widen a provider constraint until every scheduler, cleanup job,
   repository, adapter, and rollback version can distinguish providers safely.
7. Reuse Settings -> Integrations, Calendar projections, contextual Available
   work, canonical task capture, task details, and shared UI primitives. Add
   Storybook interaction and accessibility coverage for every new shared
   export.
8. Pass the deterministic conformance, architecture, MCP, migration, privacy,
   responsive, accessibility, and regression gates before enabling a mock or
   real provider cohort.
9. Roll out with independent default-off platform and provider gates. Verify an
   isolated staging account, exact deployed SHA, provider acknowledgement,
   content-free telemetry, cleanup, and kill-switch rollback before broader
   availability.

## External-source compatibility release

Plural task-source links use a compatibility release before any second link can
be written. That release is deliberately not a user-visible launch:

1. Add provider-subject, provider-instance, canonical resource-identity, link
   lifecycle, relationship-mode, and direction-policy fields through an
   expand-only migration. New identity-reference and canonical fields remain
   nullable wherever the previously deployed writer can still create a row;
   the reference constraint follows in a later online hardening migration.
2. Interpret existing nullable GitHub rows as the exact `github.com` provider
   instance without migration-time data changes, and preserve the existing
   GitHub constraints during the rolling-deploy window.
3. Dual-write the new fields from the current GitHub adapter and lazily repair a
   legacy nullable identity when the same exact account or item is confirmed
   again. Keep fresh Add OAuth payloads readable by the preceding strict parser.
   Reconnect intent uses a fail-closed marker in the opaque `state` value that
   the preceding parser rejects, so a reconnect routed to an old binary asks the
   owner to retry instead of executing the old upsert behavior. On the current
   binary the reconnect target must still exist inside the persistence
   transaction, and an ambiguous predecessor transaction whose target is gone
   is likewise rejected with a restart instead of recreating an account.
4. Make every reader, refresh, retention, cleanup, and Available work anti-join
   consider only active links. Keep a deterministic compatibility origin for
   existing Planner and offline schema v1: `created_from` first, then creation
   time, then link ID.
5. Keep `work_sources.available.list`,
   `work_sources.items.create_task`, and `tasks.external_source.unlink`
   unchanged. The legacy unlink path physically removes exactly one active link
   as it does today; if a future row contains several, it fails without
   mutation instead of selecting one arbitrarily.
6. Leave plural attach, exact-link detach/relink, task-details collection UI,
   planner protocol v2, and every new provider behind later versioned
   browser/MCP capabilities and a default-off platform flag.

The phased cutover is accepted in
[ADR 0042](./adr/0042-online-plural-source-link-transition.md). The current
phase-two expand release added the nullable, no-default digest column and
advanced the manually invoked, read-only audit to `digest_inventory`. The
compatibility runtime then keeps the public v1 browser, MCP, and offline
contracts unchanged while:

- every retained GitHub task-link writer persists the provider-confirmed raw
  identity and owner-scoped v1 digest in the same transaction;
- GitHub refresh repairs nullable legacy identity and digest fields only for an
  item present in that exact confirmed provider response, with raw identity
  remaining authoritative on every digest comparison. Open discovery is
  supplemented by at most 100 exact retained-link fetches per healthy
  installation so unambiguous closed and merged links can converge too. A
  nullable internal attempt timestamp rotates provider-deleted or inaccessible
  candidates behind unattempted and older candidates on later refreshes, so
  one unavailable batch cannot permanently starve the repair inventory;
- Available work excludes and deduplicates exact identities before cursor
  pagination while retaining the legacy item-reference path; and
- disconnect, account deletion, retention, and maintenance preserve any item
  with a non-null link reference and never infer or repair identity during
  cleanup. Maintenance drains at most 500 eligible items per transaction; and
- refresh and disconnect transactions use an owner-scoped compatibility gate
  while retaining the deployed provider/observation-before-item row-lock order.
  Item, link, and task-owner contention fails closed and rolls back instead of
  waiting into a mixed-version deadlock.

The deployed legacy repository-node unique key remains stable for a retained
row even when GitHub reports a container move; current repository display
metadata changes while the canonical immutable item identity remains the
authority. Multiple physical rows for one exact identity are never
auto-consolidated by this runtime and remain explicit inventory blockers.
Retained identity lookups and observation writes use bounded 250-row batches;
the migration adds no existing-table index or other unreviewed online DDL.
The nullable `identity_repair_attempted_at` marker is rolling-deploy safe:
preceding binaries ignore it, rollback leaves it in place, and a forward fix
may clear or advance it without changing source or task authority.

The audit verifies the exact transition-critical shape and reports only
aggregate blocker counts, including missing, invalid, mismatched, and colliding
digests, link chronology, partial state/identity branches, the repair-attempt
column shape, and canonical GitHub values that disagree with their retained
legacy identity. It does not mutate production data or run automatically
during release. Run it explicitly with
`pnpm --filter @uredan/db db:audit-source-link-transition` against the direct
unpooled database URL. Missing digests remain expected until each retained item
is provider-confirmed and a live inventory proves the repair complete; runtime
compatibility alone therefore does not complete phase two or make the plural
capability available.

The phase-three preparer is separately available as
`pnpm --filter @uredan/db db:prepare-source-link-transition`. It takes the same
migration advisory lock, reruns `digest_inventory` on that session, preflights
all five reviewed names before mutation, creates or recovers only the three
exact concurrent indexes, adds both exact checks as `NOT VALID`, validates each
check in its own observable step, and verifies the complete prepared shape. It
adopts only exact valid objects, removes only an exact invalid interrupted
index, retains both legacy unique constraints and `item_id NOT NULL`, and emits
only aggregate/static output. The command is intentionally absent from the
automatic production release. Shipping it does not authorize a production run:
a separately recorded live clean inventory and a gated manual operation are
required first. The metadata cutover and every plural browser/MCP mutation
remain unavailable.

Once multiple or detached links exist, rollback means disabling future plural
writes and promoting a compatibility-aware reader. It never means reverting to
a binary that ignores link state, dropping additive columns, or deleting audit
rows. The later online cutover must make `item_id` nullable and replace the
legacy one-link-per-task and one-task-per-item constraints before tombstones or
plural writes can be enabled. A later hardening migration may make canonical
fields non-null only after every retained writer dual-writes and a repair
inventory proves there are no null or colliding identities.

## Exact source-link lifecycle planning

`packages/application/src/integrations/source-link-lifecycle.ts` is the pure,
server-only transition contract for the later plural-link application
capabilities. It accepts a trusted owner-scoped snapshot without an owner ID,
principal, credential, provider payload, task content, or transport state. An
exact identity consists only of provider, provider instance or tenant,
resource type, and immutable provider resource ID. Titles, URLs, dates,
display labels, and fuzzy similarity never participate in identity.

The planner models attach, exact detach, atomic relink, source tombstone, and
source restore without persisting or publishing anything. Distinct exact
identities may target one task, while one exact identity may have at most one
active task link. With current expected versions, a same-task attach or relink
converges without a write only when its relationship mode and direction-policy
version also match the active link. A provenance mismatch, competing task,
reused link ID, missing resource, tombstoned source, or stale exact version
returns a content-free blocked outcome with no candidate transition. Relink is
one indivisible detach-and-attach plan, never an intermediate state that a
caller may commit separately.

Link detach and external-resource tombstone remain independent. Detach keeps
the resource and provenance history; source deletion keeps the task link and
never completes, trashes, edits, or unlinks the Uredan task. Restoring a source
does not restore a relationship the owner explicitly detached. Successful
changes advance monotonically so detach-and-restore cannot accept a command
prepared against an earlier active version. Ordinary detach accepts only the
owner-unlinked reason; the relinked reason is reserved for the atomic relink
transition. Repeating a tombstone converges only when its bounded reason code
also matches; a different current reason produces an exact-versioned resource
update while retaining the original tombstone time.

Canonical ordering keeps the existing compatibility projection deterministic:
`created_from` before `attached`, then creation time and link ID. Input order
does not change the planned result. Malformed input throws only a typed static
error, domain conflicts use allowlisted reason codes without task or provider
content, and every returned object is a deep-frozen copy rather than a mutable
caller reference. Link detach and resource tombstone reasons are closed code
sets rather than caller-provided text. Task and link IDs are UUIDs, and every
version is bounded to the current PostgreSQL integer storage contract.

This contract does not add a database writer, route, MCP tool, Settings or task
UI, offline projection, provider permission, feature flag, or live plural-link
behavior. The existing singular create and unlink capabilities remain
unchanged. Enabling persistence still requires a separately accepted online
constraint transition described above. Reachable list, attach, detach, and
relink use cases then require one owner-scoped application capability with
versioned browser and MCP parity before release. This state planner deliberately
does not claim durable request replay: mutation receipts and idempotency-key
binding remain part of that future persistence capability.

## Required conformance scenarios

Every provider fixture covers applicable exact counts and stable outcomes for:

- zero, one, and several accounts/resources; duplicate and wrong-account
  callbacks; and one-account permission loss, pause, reconnect, or disconnect;
- one exact resource observed through two grants without duplicate canonical
  records, while both observations remain independently recoverable;
- duplicate, delayed, malformed, missing, and out-of-order events; replay;
  provider outage; rate limiting; cursor/watch expiry; and authoritative
  refetch;
- minimum permission, just-in-time escalation, partial grant, downgrade,
  revocation, and a provider with only partial feature support;
- source create/update/close/reopen/transfer/delete/archive behavior that the
  manifest actually supports, and honest unsupported behavior for the rest;
- idempotent capture and outbound commands, exact-version conflicts, retry with
  the same key, and provider acknowledgement before success;
- stale/degraded state, provider and capability kill switches, failed remote
  revocation, local cleanup, retention, and account deletion across every
  connection; and
- owner isolation and logs/analytics that contain no tokens, webhook secrets or
  bodies, task notes, message bodies, payment details, provider content, or raw
  exceptions.

## Pull request evidence template

Copy this checklist into every provider or materially changed capability pull
request and replace each placeholder with exact evidence.

```markdown
## Provider contract

- Provider manifest/version:
- Accepted ADR and UX brief:
- Supported directions and item/resource types:
- Explicitly unsupported directions:
- Source-owned fields / Uredan-owned fields:
- Minimum scopes / JIT escalated scopes:
- Identity tuple and multiple-account behavior:
- Retention, health, webhook/poll/retry, disconnect, and kill-switch behavior:

## Application and data

- Shared application capability IDs:
- Browser entrypoints:
- MCP tools and least-privilege scopes, or accepted exemptions:
- Expand-only migration and rolling-deploy compatibility:
- Owner, entitlement, exact-version, idempotency, and safe-error evidence:

## UX and regression

- Before/after standard-flow steps and insertion point:
- Loading, empty, error, disabled, read-only, offline, stale, rollback, and destructive states:
- Desktop, 375 px, 200% zoom, keyboard, touch, focus, screen reader, high contrast, and reduced motion:
- Existing Planner, Tasks, Calendar, Available work, details, Trash/restore, and account-deletion regressions:

## Validation and rollout

- Focused unit/integration/conformance tests:
- `pnpm format:check`:
- `pnpm check:architecture`:
- `pnpm mcp:check`:
- `pnpm lint` / `pnpm typecheck` / relevant tests and builds:
- Mock or isolated staging proof:
- Exact deployed SHA, provider acknowledgement, and content-free telemetry:
- Platform/provider flags, cohort, rollback, and cleanup proof:
- Known limitations or blocked provider review:
```

Green local tests, a provider manifest, or a preview do not prove provider app
approval, production OAuth, production data access, deployment, or live
behavior. Report each state separately.
