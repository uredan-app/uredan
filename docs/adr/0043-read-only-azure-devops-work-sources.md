# ADR 0043: Read-only Azure DevOps work sources

- Status: Accepted
- Date: 2026-08-24
- Extends:
  [ADR 0012](./0012-mcp-first-application-access.md),
  [ADR 0038](./0038-read-only-github-work-sources.md), and
  [ADR 0040](./0040-bounded-provider-integration-platform.md)
- UX impact:
  [Azure DevOps work sources UX](../research/azure-devops-work-sources-ux.md)

## Context

Owners who plan Azure Boards work items or Azure Repos pull requests currently
have to copy them into Uredan. Copying loses exact source identity and makes
reviewing current work a separate workflow. Automatic import, an Azure-specific
destination, broad repository mirroring, or write-back would conflict with
Uredan's quiet personal-planner model and with the provider-neutral boundary
accepted by ADR 0040.

Azure DevOps also has provider-specific constraints that cannot be inherited
from GitHub by analogy:

- Microsoft recommends Microsoft Entra ID OAuth for new Azure DevOps Services
  integrations. Legacy Azure DevOps OAuth no longer accepts new registrations
  and is scheduled for full deprecation in 2026. OAuth is not available for
  Azure DevOps Server.
- Microsoft Entra applications do not yet natively support Microsoft-account
  (MSA) users for the Azure DevOps resource. Supporting those users through the
  deprecated OAuth path would create a short-lived second security model.
- Azure Boards exposes an appropriately read-only `vso.work` scope, but Azure
  Repos exposes no pull-request-metadata-only scope. The minimum `vso.code`
  scope can read source code, commits, branches, search results, and other
  version-control artifacts even though Uredan needs only repository and pull
  request metadata.
- Azure DevOps organization URLs have current and legacy forms and an
  administrator may change the primary form. Names and URLs therefore cannot
  be canonical resource identity.
- Service-hook HTTP requests use configurable channel credentials rather than
  a provider signature. Delivery can be retried, restricted, disabled, or lost
  during probation, so a hook cannot be correctness authority.

The decision below is based on Microsoft's current
[Entra OAuth guidance](https://learn.microsoft.com/en-us/azure/devops/integrate/get-started/authentication/entra-oauth?view=azure-devops),
[authentication and scope reference](https://learn.microsoft.com/en-us/azure/devops/integrate/get-started/authentication/oauth?view=azure-devops),
[multitenant issuer validation](https://learn.microsoft.com/en-us/entra/identity-platform/access-tokens#validate-the-issuer),
[REST API references](https://learn.microsoft.com/en-us/rest/api/azure/devops/?view=azure-devops-rest-7.1),
[organization URL guidance](https://learn.microsoft.com/en-us/azure/devops/extend/develop/work-with-urls?view=azure-devops),
[rate-limit contract](https://learn.microsoft.com/en-us/azure/devops/integrate/concepts/rate-limits?view=azure-devops),
and
[service-hook delivery guidance](https://learn.microsoft.com/en-us/azure/devops/service-hooks/troubleshoot?view=azure-devops),
reviewed on 2026-08-24.

## Decision

Accept Azure DevOps Services as a bounded, read-only work-source provider.
Selected Azure Boards work items and Azure Repos pull requests may appear in
the existing provider-neutral **Available work** surface and may explicitly
create one linked Uredan task. Azure DevOps remains authoritative for the
external item; Uredan remains authoritative for the task lifecycle.

This ADR accepts a provider contract, not an implementation. It does not add a
provider registry entry, OAuth application, credential, database record,
route, MCP capability, UI, feature flag, or production access.

### Product and interaction boundary

- Connection administration lives in authenticated **Settings ->
  Integrations**. Azure DevOps adds no top-level destination, onboarding step,
  Planner-header action, permanent lane, provider inbox, or recurring planning
  step.
- One independently authorized connection represents one Entra identity in one
  tenant. An owner may connect zero, one, or many such accounts. Repeated
  accounts remain independently recoverable and removable.
- Setup is **Connect -> Microsoft consent -> choose one or more organizations
  and the bounded projects or repositories that Uredan may observe -> done**.
  One connection may observe multiple organizations available to that exact
  Entra identity. When exactly one safe resource is accessible it may be
  selected by default; an ambiguous organization, project, or repository is
  never guessed. Later resource changes remain inline in Settings.
- Boards observation is limited to explicitly selected projects. Repos
  observation is limited further to explicitly selected repositories. Selecting
  a project for Boards does not silently select all of its repositories.
- After one usable resource exists, Azure items reuse **Available work** in
  Planner and Tasks. Provider, organization, project, repository where
  applicable, work item or pull request kind, number, lifecycle, and owner
  relationship remain visible in text without a provider color treatment.
- The default result contains active unlinked items in the configured scope.
  Assignment, creation, authorship, and review request are visible filters and
  relationship labels, not undocumented inclusion rules. Azure Boards state
  categories `Proposed`, `InProgress`, and `Resolved` are active; `Completed`
  and `Removed` are not available for new capture. Active Azure Repos pull
  requests include draft state. A linked item remains readable when its
  provider lifecycle later changes.
- **Add**, **Add to...**, and a completed valid desktop drag retain ADR 0038's
  atomic capture behavior and labelled keyboard/touch alternative. Nothing
  becomes a task merely because it is assigned, authored, mentioned, updated,
  or requested for review. Ordinary task capture, planning, completion,
  navigation, and offline work gain zero required steps.

### Authentication and permission boundary

Use Microsoft Entra ID delegated OAuth authorization-code flow for the Azure
DevOps resource ID `499b84ac-1321-427f-aa17-267ca6975798`. Use PKCE, exact
environment-specific redirect URIs, owner/session-bound state and nonce,
verified issuer and audience, encrypted refresh material, short-lived access
tokens, and separate production and nonproduction app registrations. Treat an
Azure DevOps access token as opaque; do not decode it as a data interface.

The exact accepted application permission bundle is:

| Purpose                                                                                  | Required delegated permission                                                                                                                                    |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entra sign-in and durable delegated access                                               | Standard `openid`, `profile`, and `offline_access`; the Azure DevOps resource `/.default` token request; no Microsoft Graph permission and no `email` permission |
| Azure identity, accessible organizations, and top-level project discovery                | `vso.profile`                                                                                                                                                    |
| Selected Azure Boards project observation and explicit Uredan capture                    | `vso.work`                                                                                                                                                       |
| Selected Azure Repos repository and pull-request observation and explicit Uredan capture | `vso.code`                                                                                                                                                       |

Configure exactly `vso.profile`, `vso.work`, and `vso.code` on the Azure DevOps
Entra application and request the Azure DevOps resource's
[`/.default` scope](https://learn.microsoft.com/en-us/entra/identity-platform/scopes-oidc#the-default-scope).
That request receives every Azure DevOps permission configured on the app
registration. Therefore a connection receives this one fixed bundle even when
the owner selects only Boards or only Repos. Resource selection, endpoint
allowlisting, and runtime kill switches narrow what Uredan calls and retains;
they do not narrow the issued token. The consent surface must make that residual
access explicit. A future security spike may evaluate separate fixed Entra app
registrations for narrower outcome bundles, but this ADR neither assumes nor
implements dynamic Azure DevOps consent.

The callback must require the token response's scope metadata to confirm that
exact Azure DevOps bundle before retaining a grant. A missing permission starts
a fresh owner-bound authorization transaction with `prompt=consent`; it never
creates a partially authorized connection. An unexpected Azure permission,
including a write or manage permission, fails closed as an app-configuration
error. The Azure resource token response cannot reveal permissions registered
for another API, so the Entra registration itself still requires an independent
environment audit proving that it contains no Microsoft Graph or other API
permission. Refresh may carry forward only the exact bundle already confirmed
at connection time, and must revalidate it whenever Entra returns updated scope
metadata.

For multitenant ID-token validation, an unverified GUID `tid` may select only
the corresponding fixed-host tenant-specific Microsoft signing-key endpoint.
It grants no authority. Signature, algorithm, audience, exact tenant issuer,
verified `tid`, nonce, lifetime, and stable identity claims must all validate
before the identity is used. This avoids trusting a tenant-independent signing
key outside the issuer scope Microsoft assigns to it.

Never request a PAT, legacy Azure DevOps OAuth grant, client credential,
service principal, managed identity, `user_impersonation`, Microsoft Graph,
`vso.work_write`, `vso.work_full`, `vso.code_write`, `vso.code_manage`,
`vso.code_full`, `vso.code_status`, or a service-hook management permission.
Azure DevOps Server and MSA-only accounts are unsupported in this version and
receive an honest explanation rather than a fallback secret field.

`vso.profile`, `vso.work`, and especially `vso.code` authorize more provider
data than Uredan retains. The consent surface must say that every connection's
fixed grant can read repository source and metadata even when only Boards is
selected, while Uredan's adapter is restricted to the endpoint and field
allowlists below. Repos remains independently kill-switchable at runtime, but
turning it off does not shrink an already issued token. Endpoint allowlisting,
fixed Microsoft hosts, response projection before persistence, content-free
logs, and deterministic tests are security controls, not claims that the
provider token itself is narrowly scoped.

### Stable identity

Connection identity is the verified Entra issuer plus tenant ID and object ID
from the Entra sign-in contract. It is correlated with, but never replaced by,
the Azure DevOps profile UUID returned by `profiles/me`. Azure DevOps access
token claims, email address, display name, organization name, project name,
repository name, and URL are never identity.

Canonical provider identity is connection-independent:

- an organization is its Azure DevOps `accountId` GUID;
- a project is `(organization accountId, project GUID)`;
- a repository is `(organization accountId, repository GUID)`;
- a Boards item is `(organization accountId, work item ID)` because Azure
  documents the numeric work item ID as unique across projects in one
  organization or project collection; and
- a Repos pull request is `(organization accountId, pull-request artifact ID)`;
  the artifact embeds the project, repository, and numeric pull-request IDs,
  which remain retained location metadata.

The same exact resource observed through two connections renders once and
retains two connection observations. A renamed organization, project,
repository, or changed primary URL updates presentation only. Source links are
validated against an owner-scoped observation and the resolved organization
resource area; neither supported URL form is parsed into authority.

### Retained projection and privacy boundary

Persist only:

- opaque Uredan owner, connection, selection, and link identities;
- the canonical provider identities above and bounded organization, project,
  and repository display names;
- work item ID, type, bounded title, provider state, normalized state category,
  authenticated-owner relationship, revision, watermark or changed time, and a
  validated provider URL;
- pull-request artifact ID, project and repository GUIDs, numeric pull-request
  ID, bounded title, active/completed/abandoned status, draft state,
  authenticated-owner author/reviewer relationship, creation and optional
  closed time, last-confirmed time, and a validated provider URL;
- exact granted permission names, selected resource IDs, bounded polling
  cursors, last confirmed time, stale/health state, and static content-free
  failure metadata; and
- for a linked task, the bounded provenance snapshot required to keep its
  source understandable after a disconnect.

Do not persist or render work item descriptions, acceptance criteria,
discussion, comments, relations, attachments, tags, area or iteration paths,
history, arbitrary custom fields, identities other than the owner's bounded
relationship, email addresses, avatars, or raw payloads. Do not persist or
render repository source, files, blobs, trees, commits, changes, diffs, branch
names, pull-request descriptions, threads, votes, policies, builds, pipelines,
reviewer lists, or raw payloads. Provider responses are projected into the
allowlisted model before storage, cache, retry records, logs, analytics, or MCP
output.

### REST endpoint allowlist

The adapter may call only the following Azure DevOps REST operations with
server-owned parameters and bounded pagination. Every data call uses the exact
stable `api-version=7.1` query. The only preview-version exception is the fixed
global Resource Areas lookup described below.

| Purpose                      | Allowed operation                                                                                                                                                                                                                                                                             |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Current Azure DevOps profile | `GET https://app.vssps.visualstudio.com/_apis/profile/profiles/me?details=false&withAttributes=false&api-version=7.1`                                                                                                                                                                         |
| Accessible organizations     | `GET https://app.vssps.visualstudio.com/_apis/accounts?memberId={profile-uuid}&api-version=7.1`                                                                                                                                                                                               |
| Exact service bases          | `GET https://dev.azure.com/_apis/resourceAreas/{fixed-id}?hostId={organization-guid}&api-version=5.0-preview.1`, where `{fixed-id}` is only Core `79134c72-4a58-4b42-976c-04e7115f32bf`, Git `4e080c62-fa21-4fbc-8fef-2a10a2b38049`, or WIT `5264459e-e5e0-4bd8-b118-0985e68a4ec5`            |
| Accessible projects          | `GET {resolved-core-base}/_apis/projects?api-version=7.1`                                                                                                                                                                                                                                     |
| Selected repository metadata | `GET {resolved-git-base}/{project-guid}/_apis/git/repositories?includeLinks=false&includeAllUrls=false&includeHidden=false&api-version=7.1`                                                                                                                                                   |
| Boards work-item types       | `GET {resolved-wit-base}/{project-guid}/_apis/wit/workitemtypes?api-version=7.1`, retaining only bounded type name/reference name and discarding field/form payloads                                                                                                                          |
| Boards lifecycle mapping     | `GET {resolved-wit-base}/{project-guid}/_apis/wit/workitemtypes/{encoded-reference-name}/states?api-version=7.1`                                                                                                                                                                              |
| Boards discovery             | `POST {resolved-wit-base}/{project-guid}/_apis/wit/wiql?$top=7501&api-version=7.1` with one generated flat query; the 7,501st row is a completeness sentinel and produces static `limit_exceeded` rather than a partial snapshot                                                              |
| Boards projection/refetch    | `POST {resolved-wit-base}/{project-guid}/_apis/wit/workitemsbatch?api-version=7.1` or `GET {resolved-wit-base}/{project-guid}/_apis/wit/workitems/{id}?api-version=7.1` with the exact field list; the batch body fixes the lowercase wire values `$expand: "none"` and `errorPolicy: "fail"` |
| Boards reconciliation        | `GET {resolved-wit-base}/{project-guid}/_apis/wit/reporting/workitemrevisions?api-version=7.1` with exact field/type filters, `includeIdentityRef=true`, `includeLatestOnly=true`, `$expand=none`, a maximum 200-row page, and its continuation watermark                                     |
| Repos discovery/refetch      | `GET {resolved-git-base}/{project-guid}/_apis/git/repositories/{repository-guid}/pullrequests?api-version=7.1` and the exact pull-request get operation, with bounded `$top`/`$skip`, links excluded, and fixed status/relationship criteria                                                  |

The Resource Areas `locationUrl` is the complete organization/service base.
The adapter validates its HTTPS host against the fixed Azure DevOps host policy
and seals it with the organization and resource-area identity as a
`provider-instance-attested` handle. Later data operations accept only a handle
created by that same provider instance; they never accept a caller-recreated
base, append an organization name, or parse the URL into identity.

The inert provider snapshots its token at construction, validates it before
first use, and snapshots each operation input before request compilation or
asynchronous work. Caller mutation therefore cannot change a compiled request,
resolved-service authority, or credential. Until a runtime activation slice is
reviewed, an architecture rule rejects every non-test importer of the provider
module; no runtime caller exists.

The response projector may inspect only these keys and exact nested fields:

- profile `id` and bounded `displayName`;
- account `accountId`, bounded `accountName`, and transient `accountStatus`;
- project `id`, bounded `name`, and transient `state`;
- repository `id`, bounded `name`, `project.id`, bounded `project.name`, and
  transient `isDisabled`, `isInMaintenance`, and validated `webUrl` input;
- work-item type `name` and `referenceName`, and state `name` and `category`;
- work-item top-level `id`, `rev`, and only the exact `fields` named below,
  including transient `System.TeamProject` solely to require the current
  selected-project label before discarding it;
- reporting `values`, `continuationToken`, `isLastBatch`, and `nextLink`, with
  each value projected through that same work-item field allowlist; and
- pull-request `artifactId`, `pullRequestId`, `title`, `status`, `isDraft`,
  `creationDate`, `closedDate`, `createdBy.id`, `reviewers[].id`,
  `repository.id`, `repository.project.id`, and validated link input.

The exact work-item fields are `System.Id`, `System.Rev`, `System.Title`,
`System.WorkItemType`, `System.State`, `System.TeamProject`,
`System.ChangedDate`, `System.AssignedTo`, and `System.CreatedBy`.
`System.TeamProject` must equal the current selected-project label and is then
discarded, so a moved or mismatched item cannot be projected under the wrong
project identity.

Every other response key is discarded before cache, persistence, retry state,
logging, analytics, or MCP projection; a wrong type, missing required key,
oversized allowed value, or malformed nested object fails closed with a static
error. The provider adapter rejects every other Azure DevOps path, method,
host, resource area, redirect, preview version, query field, and expansion. It
explicitly cancels a rejected response stream rather than leaving it readable.
It never calls source, blob, tree, item, commit, change, diff, branch, thread,
vote, policy, build, pipeline, search, work-item comment, attachment, history,
update, create, or delete operations. A provider API version change, response
field addition, or endpoint addition requires an allowlist review and adapter
conformance update before use.

### Polling, service-hook hints, and rate limits

Bounded polling and authoritative refetch are correctness authority. Boards
discovery enumerates each selected project's work-item types, projects only
their names/reference names, retrieves the state-category map for each type,
then generates a fixed category-aware WIQL query and hydrates exact fields.
Project-scoped reporting-revision continuation watermarks and periodic bounded
full reconciliation remain authoritative. Uredan rebuilds every page request
at stable API version 7.1 from the opaque continuation token and never follows
the provider's `nextLink`. Reporting fixes `includeLatestOnly=true`, structurally
validates every returned row, and rejects duplicate immutable work-item IDs. It
does not infer current state by choosing the highest revision visible in one
page, because that page-local maximum could still be historical. Repos exposes
no accepted last-updated cursor: discovery re-enumerates every active pull
request in each selected repository, scans bounded overlapping pages of
recently closed or abandoned items, hashes the allowlisted projection, and
periodically refetches linked exact identities.
Cursors are connection/resource scoped, idempotent, and recoverable; cursor
loss restarts a bounded reconciliation rather than skipping data or creating
duplicates.

Core project-list continuation headers are a separate canonical nonnegative
int32 cursor. Each next value must be greater than the prior value; malformed,
noncanonical, equal, or regressing project cursors fail closed.

Honor Azure DevOps `Retry-After` even when a delayed request returns HTTP 200,
observe `X-RateLimit-*` headers, serialize expensive work per connection,
smooth bursts, use capped exponential backoff with jitter, and surface stale
last-confirmed data instead of retry storms. The documented global threshold
of 200 TSTUs in a sliding five-minute window is an upper provider limit, not a
Uredan polling target.

The first provider release is polling-only. It requests no service-hook
management permission and requires no project administrator setup. A later
review may add optional hints only when Azure and tenant policy permit a secure
subscription without broadening the accepted read permissions or adding a
required setup step. Such a subscription must:

- use HTTPS and a separately generated high-entropy credential bound to one
  Uredan connection and one Azure subscription;
- declare ADR 0040 verification mode `channel_token`, not `signed`, and verify
  the channel credential before parsing resource identity;
- send that credential only as a Basic-auth password over HTTPS with a fixed,
  nonsecret username, never in a URL or custom header;
- request `None`, or the smallest supported `Minimal`, resource details and
  never place a secret in a logged query string or arbitrary custom header;
- accept only allowlisted work-item and pull-request change event types for the
  selected project/repository;
- derive a stable delivery identity from the validated subscription and Azure
  event ID, deduplicate it, discard the body, and enqueue an exact authoritative
  refetch; and
- rotate or remove the subscription credential on reconnect, disconnect, or
  compromise.

Azure permits service-hook subscription administrators to view configured
credentials or headers, and can lose new events while a failing subscription
is on probation. Channel credentials therefore authenticate only the delivery
channel; they do not make payload fields trusted and never replace polling.

### Authority, capture, and source lifecycle

Task creation, exact source association, deterministic placement properties,
and order are one owner-scoped server transaction. Concurrent capture returns
the existing active linked task. A source link survives task completion,
movement, and recoverable Trash. Explicit unlink or permanent deletion releases
the external identity; duplicate and recurrence do not copy the link.

Azure lifecycle and relationship state are informational. Completing,
removing, abandoning, reactivating, reassigning, or updating an Azure item never
completes, deletes, reprioritizes, moves, or rewrites the Uredan task. Uredan
task changes never update Azure Boards or Repos. This ADR authorizes no
`publish_after_review`, selected-field synchronization, automatic import,
provider comment, branch, pull-request creation, review, or repository action.

### Reviewed, unsaved Boards handoff

Azure Boards has no provider draft object that Uredan can create read-only. A
later, separately gated `prepare_externally` capability may therefore prepare
one Uredan-held, unsaved handoff without requesting `vso.work_write`:

- the owner explicitly chooses and reviews the connected account,
  organization, project, work item type, bounded title, and Uredan backlink;
- notes, attachments, labels, dates, assignments, and hidden fields are not
  included;
- confirmation opens the provider's validated new-work-item form with only
  those reviewed values prefilled; Save remains an Azure action performed by
  the owner, and cancelling or closing the provider tab has no Uredan effect;
- Uredan records at most that the handoff was prepared or opened. It does not
  claim that an Azure item exists, invent an external ID, or poll by title. An
  exact item may be linked only after later authoritative observation or an
  owner-confirmed canonical source URL; and
- Repos pull-request preparation is not accepted because a meaningful pull
  request requires source/target repository state and a separately reviewed
  write boundary.

This handoff is not part of the initial read-only adapter. It remains default
off and must complete the UX-safe feature gate, URL/privacy review, browser/MCP
capability registration, and staged verification before exposure.

### Application and MCP boundary

Azure discovery and explicit task creation extend the server-only,
provider-neutral work-source application slice. Browser routes and MCP tools
call the same owner-scoped use cases and return the same canonical Azure
projection, pagination, duplicate, stale, permission, and error semantics.
Existing `work-sources:read` grants do not gain Azure access implicitly;
provider availability and the owner's confirmed Azure connection remain
additional server checks. Task creation also requires task-write authority.

If Azure requires a material schema change to the existing work-source v1
contract, add a versioned application capability and MCP tool instead of
silently changing GitHub semantics. The future reviewed handoff uses one
provider-neutral application capability with matching browser/MCP schemas, a
new least-privilege prepare grant plus required task-read authority, an exact
target/content preview, and no provider-write claim. OAuth handoff, callback,
resource selection, reconnect, and disconnect may use ADR 0012's recorded
account-administration exemption.

No transport input accepts an owner ID, tenant or organization identity as
authority, access/refresh token, channel credential, arbitrary WIQL, arbitrary
REST path or fields, raw provider payload, unvalidated URL, work item title as
identity, or unsupported destination properties.

### Health, retention, disconnect, and observability

Health is connection and resource scoped. A missing `vso.code` permission or
failed repository may degrade Repos while Boards remains usable, and the
inverse applies to `vso.work`. Map only states Azure can prove into the ADR 0040
core: `healthy`, `degraded`, `reauthorization_required`, and `revoked`, plus
supported `connecting`, `syncing`, `stale`, `paused`, `permission_required`,
and `disconnected`. Provider rate limiting, cursor recovery, and transient
failure keep last-confirmed rows readable but disabled for new capture when
freshness is insufficient.

Unlinked observations expire seven days after their last authoritative
confirmation. Optional future service-hook delivery identities expire after 30
days. Linked tasks retain only the bounded provenance snapshot while the link
exists; unlink, permanent task deletion, or account deletion applies the
existing source-retention contract. Credentials, exact grants, selected
resources, cursors, and health remain connection-scoped.

Disconnect first stops refresh and new capture, attempts any supported remote
grant or subscription cleanup, then purges local credentials and connection
configuration. Remote Entra consent revocation is best effort and an uncertain
remote result never blocks verified local secret cleanup. Explain the result
honestly and provide a validated Microsoft account/enterprise-app access path
when manual revocation may remain. Local cleanup failure preserves the
confirmed connection and focuses Retry; it never claims disconnection.
Existing linked tasks keep bounded stale provenance and cannot mutate Azure.

Logs and metrics may contain provider/capability names, static outcome codes,
count and latency buckets, rate-limit state, retry class, and coarse health.
They exclude tokens, channel credentials, consent responses, tenant/account/
project/repository/item identifiers, names, titles, URLs, WIQL, provider
payloads, task notes, handoff content, raw errors, and HTTP bodies.

### Rollout and rollback

Use `UREDAN_WORK_SOURCES_ENABLED` plus independent default-off
`UREDAN_AZURE_DEVOPS_ENABLED`, `UREDAN_AZURE_DEVOPS_BOARDS_ENABLED`,
`UREDAN_AZURE_DEVOPS_REPOS_ENABLED`, and
`UREDAN_AZURE_DEVOPS_PREPARE_ENABLED` gates. Initial access is restricted by
`UREDAN_AZURE_DEVOPS_ROLLOUT_OWNER_IDS` to the smallest owner allowlist. A
provider kill switch stops new authorization, discovery, refresh, and capture.
Capability switches stop only Boards, Repos, or future prepare work, preserve
unaffected directions, and retain Settings cleanup and bounded last-confirmed
provenance.

Rollout order is:

1. land this ADR, the UX impact brief, and product/brand guidance without a
   provider registration or permission change;
2. add an inert manifest and deterministic adapter conformance tests for the
   exact identity, permissions, endpoint/field allowlists, pagination, polling,
   rate limits, partial permission loss, malformed responses, duplicates,
   retention, disconnect, and kill switches;
3. add additive connection/observation storage and provider-neutral
   browser/MCP use cases while every Azure gate remains off;
4. verify separate production and nonproduction Entra applications, exact
   consent, credential isolation, privacy-safe telemetry, and staged
   authenticated Boards/Repos behavior; and
5. enable Boards and Repos runtime behavior independently for a bounded cohort,
   with Repos calls last, while disclosing that every connection already has
   the fixed `vso.code` grant.

Rollback disables the affected gates and promotes a compatible application.
It never broadens permission, reverses production migrations, destroys linked
task provenance, or substitutes a PAT. Additive records remain for a forward
fix and Settings cleanup stays reachable.

## Rejected alternatives

- **PAT entry or Azure DevOps Server support:** rejected because a long-lived
  user secret and a second provider/auth model are inappropriate for a hosted
  user-facing integration.
- **Deprecated Azure DevOps OAuth for MSA compatibility:** rejected because new
  registrations are unavailable and the path is being retired.
- **Pretend per-outcome token scopes:** rejected because Azure DevOps Entra
  guidance uses the resource `/.default` request for every permission configured
  on the app registration. Boards/Repos selection narrows runtime behavior, not
  the fixed token grant.
- **Automatic import or assignment-only capture:** rejected because provider
  relationship does not prove planning intent.
- **Repository mirroring under `vso.code`:** rejected because the product needs
  pull-request metadata, not code, commits, branches, diffs, or search.
- **Service hooks as correctness authority:** rejected because Azure delivery
  is channel-authenticated rather than signed and can duplicate, reorder,
  delay, disable, or lose events.
- **Direct work-item creation with `vso.work_write`:** rejected because the
  initial provider is read-only; the reviewed unsaved handoff preserves owner
  control without claiming a remote mutation.
- **Provider names or URLs as identity:** rejected because both can change and
  two supported URL forms can address the same organization.

## Consequences

- Owners gain one explicit, provider-neutral path from selected Azure Boards
  and Repos work to a canonical Uredan task without turning Uredan into an Azure
  DevOps client.
- Azure Boards uses read-only work-item APIs, but the fixed Entra bundle still
  carries `vso.code` and its irreducible source-read risk for every connection.
  Clear consent, a strict endpoint/field allowlist, independent runtime gating,
  and staged rollout are mandatory residual-risk controls.
- Multi-tenant Entra identity, organization/project/repository GUIDs, and
  connection-independent observations avoid duplicate resources without
  coupling identity to a mutable URL or one credential.
- Polling, reconciliation, rate-limit handling, and bounded retention add
  operational cost, but keep correctness independent from optional service
  hooks.
- The unsaved Boards handoff leaves Save and cancellation in Azure and does not
  convert read access into hidden write-back.
- This decision does not complete provider registration, OAuth setup, adapter
  conformance, resource/observation storage, browser/MCP capabilities, UI,
  marketplace/admin review, staging, production rollout, or live verification.
