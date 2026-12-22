# Uredan MCP

Status: protected ChatGPT/Codex owner-cohort validation; public client release blocked

See [epic #34 implementation and release evidence](./mcp-epic-34-status.md) for
validated implementation slices and outstanding external acceptance.

Uredan exposes provider-neutral AI access through a stateless Streamable HTTP MCP
server at the exact environment-specific `POST /mcp` URL. The bounded
transport boundary converts adapter-level SSE response framing to one plain
JSON response or response batch. The initial release is tools-only and uses
the same `@uredan/application` use cases as authenticated browser routes. It does
not expose an SSE endpoint, resources, prompts, sampling, or experimental MCP
tasks.

The feature is disabled unless `UREDAN_MCP_ENABLED=true` and the complete
environment-specific OAuth configuration passes validation. The Settings
“AI access” section and `/mcp` use the same gate.

## Tools and scopes

| Tool                                    | Scope                                  | Behavior                                                     |
| --------------------------------------- | -------------------------------------- | ------------------------------------------------------------ |
| `tasks_list`                            | `tasks:read`                           | Braindump and 1–31 local days, bounded opaque paging         |
| `tasks_get`                             | `tasks:read`                           | One owned task; foreign and missing both mean not found      |
| `tasks_create`                          | `tasks:write`                          | Create first in a date, Weekly Backlog, or Braindump         |
| `tasks_update`                          | `tasks:write`                          | Title, notes, planned minutes, or priority                   |
| `tasks_set_completed`                   | `tasks:write`                          | Set an explicit completion boolean                           |
| `tasks_move`                            | `tasks:write`                          | Semantic placement with an optional owned anchor             |
| `tasks_reorder`                         | `tasks:write`                          | Reorder in the current list with an owned anchor             |
| `tasks_delete`                          | `tasks:delete`                         | Permanently delete one task                                  |
| `calendar_events_list`                  | `calendar:read`                        | Selected read-only events for 1-28 local days                |
| `calendar_events_list_v2`               | `calendar:read`                        | Events with Busy/Free and Planner disposition                |
| `calendar_event_set_planner_visibility` | `calendar:write`                       | Dismiss or restore one event in Planner                      |
| `calendar_event_create_task`            | `tasks:write`                          | Explicitly create one populated Uredan task                  |
| `work_items_available`                  | `work-sources:read`                    | Active unlinked GitHub issues and pull requests              |
| `work_items_available_v3`               | `work-sources:read`                    | Provider-specific GitHub/Linear stored browsing              |
| `work_items_available_v4`               | `work-sources:read`                    | GitHub/Linear plus Azure DevOps Boards/Repos stored browsing |
| `work_items_available_v2`               | `work-sources:read`                    | Refined Available work; may include Discussions              |
| `work_item_create_task`                 | `work-sources:read` + `tasks:write`    | Explicit atomic task creation and source link                |
| `work_item_create_task_v2`              | `work-sources:read` + `tasks:write`    | GitHub capture or signed-handle Linear issue/project capture |
| `work_item_create_task_v3`              | `work-sources:read` + `tasks:write`    | v2 capture plus fresh Azure DevOps work item/PR capture      |
| `task_integration_sources_list_v2`      | `tasks:read`                           | Retained Gmail and Linear issue/project provenance           |
| `task_integration_sources_list_v3`      | `tasks:read`                           | Gmail, Linear and Azure DevOps task provenance               |
| `task_integration_source_detach_v2`     | `tasks:write`                          | Exact local Gmail or Linear source detach                    |
| `task_integration_source_detach_v3`     | `tasks:write`                          | Local Gmail/Linear/Azure DevOps unlink                       |
| `task_external_source_unlink`           | `tasks:write`                          | Remove only the Uredan task/source association               |
| `external_draft_preview_v1`             | `tasks:read` + `external-drafts:write` | Bind reviewed fields to an exact task and account            |
| `external_draft_create_v1`              | `external-drafts:write` + `tasks:read` | Create one confirmed provider-owned draft                    |
| `preferences_get`                       | `preferences:read`                     | Saved timezone, color mode, and visual theme                 |
| `preferences_update`                    | `preferences:write`                    | Strict partial update of those preferences                   |

`external_issue_review_prepare_v2` shares the task-details browser's configured-default
review. It resolves the selected team's exact default or Triage, binds a distinct
v2 content/catalog digest and owner-bound expiring handle, and makes no publishing
call. It requires `external-issue-reviews:read` and `tasks:read`; creation retains
its separate capability and authority. Metadata and prepared-review evidence
flags remain false, and production rollout stays default-off. The original
`external_issue_review_prepare_v1` remains available under its frozen schema and
documented-default projection.

`external_issue_review_prepare_v1` shares the browser's versioned issue-review
application and requires `tasks:read` plus `external-issue-reviews:read`.
It is exposed only while Linear's creation policy is configured; exact provider
registration and the protected owner cohort remain server checks. It prepares
an expiring exact-content review from explicit input, without provider mutation,
automatic notes export or publication authority. Active/completed tasks may
prepare; Trash, read-only entitlement and an active Linear source reject.
The result contains the complete export/backlink, exact account/team/project,
unverified documented default candidate and create-permission state. Its
opaque owner-bound handle contains only IDs, revisions and digests, expires in
ten minutes, and becomes invalid after task/content/authority/catalog changes.
It cannot be used through Gmail `external_draft_create_v1`; issue publication
requires its separate versioned capability and durable duplicate-safe recovery.
Linear's exact manifest is registered behind default-off gates and its protected
owner cohort. Existing role grants are not expanded: the new client permission
requires separately reviewed assignment/consent before a live client can use it.

Task dates and Weekly Backlog keys are explicit `YYYY-MM-DD` values; backlog
keys must be Mondays. Tools never accept an owner ID, timezone override, raw
position/sort key, numeric position, or revision. Reads use the saved timezone
and may perform the same idempotent automatic rollover as the browser.

Authenticated owners receive unlimited free alpha access through the shared
application access policy (ADR 0053). Ownership, scopes, validation, and
offline-session expiry remain enforced.
`tasks_delete` is permanently destructive and requires its separate scope.
Calendar tools are registered only while the Calendar platform gate is enabled.
They return the same privacy-minimal, owner-scoped projections as the browser
and never expose provider identifiers, attendees, descriptions, or credentials.
Dismiss changes only Uredan Planner visibility. Task creation is explicit and
creates a distinct Uredan task; it never changes the provider event.
Discovery and capture work-source tools are registered only while the work-source platform gate is
enabled. GitHub items are read-only projections; task creation is explicit,
idempotent, owner-scoped, and requires both source-read and task-write grants.
The additive `work_items_available_v3` requires a provider and preserves GitHub
v2 semantics. Linear uses distinct issue/project context, points, bounded owner
facets and signed local pagination/capture handles. Reads create no task/link
and make no provider request; stale metadata has no active link or capture handle.
Exact runtime registration and the owner rollout fence Linear separately, so
valid flags alone cannot enable this unregistered provider. Browser and MCP can
exchange its cursor, while changed filters/authority require reload.
Pending Linear publication identities are excluded across accounts, and a change
to publication holds or active source links invalidates the pagination snapshot.
Capture also rejects a pending exact publication before refetch and again at
commit; completed capture receipt replay remains authoritative. A completed
publication's active source link governs exclusion, so explicit local unlink
can make its issue available again without restoring that link on receipt replay.
The additive `work_items_available_v4` shares the browser's
`GET /api/work-sources/available/v4` use case. GitHub and Linear inputs and
rows keep their v3 semantics; `provider: "azure_devops"` returns active,
unlinked Boards work items and Repos pull requests from selected projects and
repositories. Filters accept only opaque Uredan connection, organization,
project and repository IDs plus item kind, work-item type, active state
category, Draft, relationship, update time and literal title/number search.
No owner, tenant, organization name, URL, WIQL, REST path or provider ID is
accepted. Reads make no provider request and create no task or link. Rows
confirmed more than 30 minutes ago, or held by a connection that is not
currently healthy, stay readable but `stale`. Pages are fenced by an
owner-bound, ten-minute signed cursor over the query and an owner-scoped
snapshot of connections, collections and active Azure links, so a changed
filter, refreshed collection or new link requires reload instead of silently
skipping or repeating rows. Boards and Repos kill switches remove their item
kind from results and facets.
`work_item_create_task_v3` shares `POST /api/work-sources/items/v3/task`. GitHub
and Linear inputs keep their v2 semantics; `provider: "azure_devops"` takes the
opaque `itemId` from v4 browsing and commits only from an observation confirmed
within 30 minutes under the current scope, health and kill-switch fences, so it
makes no provider request. `task_integration_sources_list_v3` and
`task_integration_source_detach_v3` add Azure DevOps provenance and local unlink;
the v2 tools still refuse Azure DevOps links.

The additive `work_item_create_task_v2` shares the browser's
`POST /api/work-sources/items/v2/task` use case. Its `provider` selects GitHub's
existing local item ID or Linear's opaque `captureHandle` from v3 browsing;
caller-supplied source metadata and raw Linear provider IDs reject. Linear
performs one bounded exact metadata refetch under current account, scope and
grant authority, then atomically commits the canonical task, source link,
placement and minimal receipt. Points and source dates/priority are context.
Only explicit Quick Add drafts can supply destination properties; ordinary
capture may override title, notes and planned minutes without importing them.
An exact existing association returns `already_linked`, including Trash,
without moving/restoring the task. `requestedDestination` records request intent
and does not assert an existing task's placement. Retry the identical original
payload and idempotency key to recover a committed result without provider I/O;
changed intent requires a new key. A committed replay remains entitlement- and
owner-scoped even after handle expiry, disconnect or the Linear kill switch.
New capture requires current rollout and exact registry authority. The runtime
registry includes the exact reviewed Linear manifest behind the independent
read/create gates and identified synthetic cohort; wider rollout still requires
the complete conformance evidence.
Unlinking removes only Uredan's association and never changes either record's
content. The provider kill switch also fails task creation closed.
The additive retained-source v2 tools register whenever the MCP transport is
enabled, independently of discovery. They read minimal Gmail/Linear provenance
or detach one exact local link with version and idempotency checks. An
unavailable Linear source has no active backlink; task completion, Trash and
disconnect retain local provenance. They neither fetch nor mutate a provider.
External-draft tools are registered only while the separately gated provider
draft capability is available. Preview and creation call the same owner-scoped
application service as Task details, require an exact task version and Gmail
connection grant, and never expose a send operation. Creation additionally
requires the unchanged preview digest, explicit confirmation, and a fresh
idempotency key. Current-message capture is not an MCP tool because its
temporary provider authority exists only inside a validated Gmail add-on.

The additive `external_issue_pending_read_v1` tool discovers an owned task's
pending receipt with only `tasks:read`, including read-only, Trash and disconnected
accounts. It performs no provider I/O. A null local receipt is not proof of
remote noncreation. Browser task details use the same capability at
`GET /api/task-system/tasks/[taskId]/external-issues/pending`; a known hold that
disappears is resolved with the exact operation read.

The separate `external_issue_publish_v1`, `external_issue_operation_read_v1`
and `external_issue_recover_v1` tools use the same versioned coordinator as the
browser. Publication requires `external-issues:write`, `tasks:read`,
`tasks:write` and `external-issue-reviews:read`; recovery requires the first
three, and retained operation reads require only `tasks:read`. Existing client
role grants do not gain the publish permission automatically. Its exact edited
fields, effect and review digests must be explicitly confirmed. Durable replay
returns the current operation and never repeats creation. Unknown/partial
results say `checking_creation`; exact acknowledged results can finish local
linking without provider access or a fresh review. A linked receipt does not
restore a subsequently unlinked association. Operation reads remain available
under read-only entitlement, and local acknowledged recovery survives dispatch
rollback/disconnect when the owner is writable. The production runtime installs
the separately versioned `external_issue_publish_v2` dispatcher and reserved-UUID
resolver behind the existing read/create gates and protected synthetic owner
cohort. V1 publication remains unavailable and never accepts v2 authority.
The v2 request binds the exact configured-default review v2, explicit effect,
edited content and new request-digest namespace, while sharing the unchanged
content-free receipt and read/recovery contracts above. Its minimal mutation
sends only one reserved issue UUID, title, reviewed description/backlink, team
and optional project. Every dispatch repeats current principal, entitlement,
deletion, account/grant/scope/policy/review/default and provider identity checks.
Exact remote recovery requires a recognized installed protocol fingerprint and
current individually authorized read access to the original immutable identity;
null, inaccessible or changed results retain the no-redispatch hold. Local
acknowledged linking survives disconnect and both provider gates being off.
Flags, review handles and fingerprints are never publication authority alone.
The browser editor confirms the same exact v2 request and uses the shared pending,
read and recovery capabilities for its retained result. It reserves a minimal
owner/task-scoped operation UUID before its single request and never retries a
possibly sent UUID. A strict correlated browser preflight rejection proves only
that one invocation was not dispatched; null pending discovery and generic
errors do not clear a known hold. Both gates stay off in production outside the separately recorded
synthetic validation cohort. Deferred independent-identity and hosted evidence
remain gates before wider availability under the accepted validation plan.

### Versioned personal task tools

The original tools above remain stable for existing clients. The richer
personal task system uses versioned core tools instead of silently changing
their schemas:

- `tasks_list_v2`, `tasks_get_v2`, `tasks_create_v2`, `tasks_update_v2`,
  `tasks_set_completion_v2`, `tasks_move_v2`, `tasks_reorder_v2`, and
  `tasks_delete_v2`;
- `tasks_query`, `tasks_assign_organization`,
  `tasks_reorder_organization`, `tasks_set_due`, `tasks_clear_due`,
  `tasks_trash`, and `tasks_restore`;
- `lists_list`, `lists_create`, `lists_update`, `lists_archive`,
  `lists_restore`, `lists_reorder`, and `lists_remove`;
- `tasks_recurrence_*`, `tasks_reminder_*`, `tasks_checklist_*`,
  `labels_*`, `saved_views_*`, and `imports_*` tools declared in
  `packages/application/src/capability-manifest.json`.

The versioned mutation contracts require idempotency keys and authoritative
resource versions where applicable. Browser `/api/task-system/*` adapters and
these MCP tools call the same task application capabilities. The previous
legacy browser mutation URLs return `410 Gone`.

The MCP task runtime supplies the same advanced persistence and transactional
mutation-receipt ports as the browser adapter, including Status catalogs,
Status assignment, and integration work sessions. Work-session receipt
fingerprints and replay reads retain the verified MCP client identity;
display names and provider slugs never authorize a session update.

An expected repository error reaches each versioned task tool as a typed
result:

- a task, List, or other owned item that is missing, or belongs to another
  owner, is `NOT_FOUND`;
- a stale version, or any other repository conflict, is `CONFLICT`.

Some advanced ports pass these errors through by class, and the browser routes
map that class to their own status and body. MCP's task runtime maps them in
`apps/app/src/lib/mcp-repository-errors.ts`, so browser answers and sync
outcomes are unchanged. Any other failure stays `INTERNAL`. An error's message
is always its code's fixed message, never the underlying exception text.

Reminder configuration and state are portable capabilities. Web Push delivery
is a browser channel rather than an MCP transport: Production uses the
scheduled delivery mode, while Preview exposes an isolated authorized manual
smoke because Vercel does not invoke Preview Cron Jobs. MCP reminder mutations
continue to call the same owner-scoped application capabilities and never gain
access to Web Push credentials.

### Account data export

`account_export_v1` returns the owner's portable export document
(`format: "uredan.account-export"`, `schemaVersion: 1`) described in
[account-data-export.md](./account-data-export.md). It requires both
`tasks:read` and `preferences:read`, takes no input, and is read-only and
idempotent. Browser `GET /api/account/export` and this tool call the same
`account.export_v1` application capability and share one owner-scoped
`account-export` rate-limit budget (five exports per hour), in addition to the
ordinary MCP read budget.

Export is registered with browser/MCP parity rather than as an
account-administration exemption. ADR 0012 reserves exemptions for
presentation, sign-in, billing, account administration, and internal
operations; the export is a read of owner user data that the two existing read
scopes already expose piecemeal, so the parity default applies and no new
WorkOS permission is needed. The one addition beyond those scopes is the bounded
subscription status (plan, provider status, period end, and cancellation flag),
which carries no payment identifiers.

### Contract ownership and retirement

The original `tasks_*` tools, preference tools, browser adapters, strict schemas, and
`capability-registry.json` remain a frozen compatibility surface. New or materially changed
task behavior belongs in `capability-manifest.json` behind a versioned capability and tool;
`pnpm mcp:check` verifies an independent canonical fingerprint of every original registry
entry and the exact legacy-service method set, so registry drift or a new method added only to
the original service is rejected. Internal implementations may converge on shared use cases,
but that does not retire the original adapters or exports.

No original contract is currently deprecated. A later retirement requires a separate
accepted migration decision, successor parity, first-party and known-client migration, at
least 180 days of published support, then 90 consecutive days of privacy-safe zero use, a
staged reversible disablement, and explicit owner approval. See
[`application-capability-lifecycle.md`](./application-capability-lifecycle.md) for the exact
inventory and evidence gates.

## Client setup

The canonical URL is the `UREDAN_MCP_RESOURCE_URL` shown in authenticated
Settings. Begin setup in the external client and complete the standards-based
OAuth flow in the browser; never create or paste a personal access token. Use
dynamic discovery with the standard `openid` and `offline_access` scopes, or
the documented preconfigured client ID when a host requires one. A client ID is
public configuration; a client secret is not. Uredan tool authority still comes
only from signed WorkOS permissions.

Google approved Uredan's read-only Calendar data-access review on August 31, 2026. Production MCP setup nevertheless remains limited to the approved owner cohort and the
approved ChatGPT/Codex account with account-wide model improvement disabled.
That external approval did not satisfy MCP's separate consent, durable-lineage,
provider-policy, host-conformance, or public-release gates. The other host
instructions below remain nonproduction/future interoperability guidance, not
current approval.

- Codex: install the plugin for its shared skills and merge
  `plugins/uredan-codex/codex-mcp.toml.example` into `~/.codex/config.toml`. The
  native MCP entry owns the canonical URL, public OAuth client ID, fixed
  callback port, and standard `openid` plus `offline_access` OAuth scopes;
  then run `codex mcp login uredan` and complete browser authorization with
  PKCE. Protected-resource discovery supplies the exact resource once. Do not
  also set `oauth_resource` in current Codex builds because that duplicates the
  resource parameter and WorkOS rejects the request.
- ChatGPT: add and test the plugin or MCP connection in a supported account and
  workspace. Use its User-Defined OAuth Client option with the exact callback
  shown for that app, then complete browser authorization.
- Claude: add a custom connector using the same URL and its documented OAuth
  client ID, select Connect, and review the requested scopes. Claude Code uses
  the host-specific native MCP configuration generated with the package.
- Cursor: install the package at user scope when available, or use the
  secret-free Add to Cursor link for the same remote HTTP endpoint. The
  Cursor-specific adapter supplies only the public OAuth client configuration
  that the portable schema cannot express. The link is an MCP-only fallback and
  does not install packaged skills. Complete browser authorization without
  adding a project-specific credential.
- Generic client: discover protected-resource metadata from the server,
  negotiate Streamable HTTP, request the exact resource indicator and needed
  scopes, and use Authorization Code with PKCE S256.

Client product labels and availability can change. These instructions describe
the interoperable server contract; Uredan does not branch server behavior by
client.

Every registered tool advertises the standard `openid` OAuth requirement
through the OpenAI-compatible `_meta.securitySchemes` descriptor mirror and
separately records its exact Uredan permission in resource-server metadata. A
missing valid token returns a privacy-safe `_meta["mcp/www_authenticate"]`
challenge with the exact protected-resource metadata URL and standard scope. A
permission denial is a bounded tool-domain error, not a reconnect challenge for
a custom OAuth scope WorkOS cannot grant. These descriptors do not grant
authority: the resource server still verifies the signed token, exact resource,
active provider authorization, owner-scoped local grant, signed permission,
and canonical entitlement before invoking the application use case.

The repository also contains a shared portable package at `plugins/uredan` with
thin host distribution adapters. Its `work-on-task` workflow can display
ChatGPT, Codex, Claude, or Cursor only when the host execution context explicitly
identifies that active host; otherwise it records **External client**. Display
identity never replaces the signed OAuth client ID used for mutation ownership.
When external assistant handoffs are available, **Copy for assistant** prepares
the exact task ID, bounded user-visible Markdown, and saved attachments as
absolute Markdown links to the owner-authenticated Uredan content route, for
manual review and submission in any of these clients. Those links carry no
credentials and resolve only for a request that already holds the owner's
Uredan session. Optional device-local prefix and suffix text may wrap that
prompt. A successful copy does not mean the host opened or work began; only a
server-confirmed work-session start establishes that state. Under the current
Google-derived-data transfer pause, this action, **Open in Codex**, and their
Settings controls remain absent after Google approval and their side-effect
helpers fail closed.
The package is prepared for local host testing but does not enable the endpoint
or prove a public release. Follow
[`plugin-marketplaces.md`](./plugin-marketplaces.md) for package validation,
vendor submission, later updates, and the additional release blockers.

## Authorization and security

Neon Auth remains the Uredan login authority. WorkOS Standalone Connect handles
third-party OAuth. The server validates token signature, exact issuer and
resource audience, expiry, client identity, signed permissions, and
provider-active state.
After JWT verification, the server parses the Standalone Connect subject as the
Uredan owner ID supplied from the validated Neon session during completion. It
resolves the corresponding WorkOS user by that external ID, then requires one
unambiguous active authorization for the signed client ID. An exact-resource
record is preferred; one resource-less record is accepted only after exact JWT
audience verification, while a different-resource record never matches. For a
standard OAuth grant, allowlisted Uredan capabilities come only from the signed
`permissions` or `urn:uredan:permissions` claim. When both exist, Uredan uses
their intersection. Missing, empty, unknown, or disagreeing permissions fail
closed. An existing provider grant with explicit Uredan capability scopes
remains compatible and is an additional upper bound. Standard OAuth scopes
such as `openid`, `profile`, `email`, and `offline_access` never become Uredan
capabilities. A namespaced owner claim, when present, must agree with the signed
subject and provider mapping. A valid owner-scoped local grant is still required
before constructing an application principal.

Protected-resource metadata advertises `openid` and `offline_access`, matching
the WorkOS standard-scope contract. `offline_access` lets compatible clients
receive and store a refresh token. Neither scope becomes a Uredan capability or
application permission.

`calendar:read`, `calendar:write`, `work-sources:read`,
`external-drafts:write`, and every task or preference permission must be
assigned through the isolated WorkOS role and permission policy and projected
into the signed MCP token. Creating a task requires `tasks:write`.
`work_item_create_task` requires both
`work-sources:read` and `tasks:write`; source listing never confers task-write
authority. Both reviewed-draft tools require `tasks:read` and
`external-drafts:write`; neither grant authorizes provider connection changes
or Gmail sending.

Signed role permission is technical authorization, not by itself proof that an
owner consented to share Google-derived data with that exact client or that the
client's provider plan prohibits generalized-model training. A task created
from Calendar also exposes its copied title and planned-duration minutes through
ordinary task reads, independently of Calendar permissions. During Google
review, Production therefore requires a protected owner cohort. OAuth
completion, bearer use, and Settings reject non-cohort owners. The approved
ChatGPT/Codex validation account must have account-wide model improvement off,
and the owner must explicitly accept all nine role-derived permissions because
WorkOS dynamic clients cannot select a smaller custom-permission subset.

This is not a general host allowlist: client labels are untrusted display text.
Claude, Cursor, generic hosts, public setup, and marketplace publication remain
unapproved. The separate **Copy for assistant** and **Open in Codex** local exports
are restored under ADR 0033's 2026-10-03 amendment. Broader release still requires the consent,
durable-lineage, provider-policy, and production-readback gates in ADR 0027;
changing a WorkOS role alone is insufficient.

Native clients may omit `Origin`; a present origin must exactly match the app
origin. Only an Authorization-header bearer token is accepted. Production and
nonproduction resources, clients, grants, and secrets are isolated.

Rate limits default to 120 reads, 60 writes, and 10 deletes per owner/client
per minute, plus a pre-authentication source limit. Auditing is content-free
and never records task IDs/content, arguments/results, credentials, OAuth
codes, provider payloads, network addresses, or raw exceptions.

Standalone Connect completion failures emit the `mcp_auth_completion_failed`
runtime event with only a validated Vercel request ID, elapsed milliseconds, a
bounded provider-operation token, a valid HTTP status, an endpoint-specific
allowlisted WorkOS error code, and a validated WorkOS request ID when available.
The event never includes the owner, email, external authorization ID, exception
message, provider response body, redirect, OAuth code, or credential. Unknown
codes, identifiers, and malformed provider bodies are discarded.

Bearer verification failures emit the `mcp_auth_verification_failed` runtime
event with only a validated Vercel request ID, elapsed milliseconds, an
allowlisted verification reason, an allowlisted provider-operation token, and a
valid provider HTTP status when available. The event never includes the token,
claims, owner, client, grant, provider response, exception message, network
address, or request body. The public response remains the same generic OAuth
invalid-token challenge.

## Development

Local and CI tests use the deterministic mock OAuth adapter. Production may
not use mock mode. Relevant commands are:

```sh
pnpm mcp:check
pnpm mcp:audit:public -- --resource-url https://app.uredan.com/mcp
pnpm --filter @uredan/application test
pnpm --filter @uredan/mcp test
pnpm --filter @uredan/app test
```

`pnpm mcp:check` validates registry parity, stable tool schema versions,
generated registration boundaries, forbidden transport-to-repository imports,
and client/server package isolation.

Known tools dispatch through Uredan's audited, rate-limited callback before
canonical argument validation. Invalid arguments return a bounded
`INVALID_INPUT` tool-domain result; SDK exception text does not become a tool
response. Discovery still advertises the unchanged canonical schemas. Unknown
tools and unsupported experimental MCP task requests are protocol failures.
The generic SDK Streamable HTTP client tests exercise initialization, discovery,
structured output, and audited invalid arguments through the real pinned handler.

Every production-registered tool input and output must also convert to JSON
Schema. Same-type canonicalization in a published schema must use a
schema-preserving refinement or overwrite rather than a type-changing transform;
the MCP tool tests enforce this for stable, task, and calendar registrations.

### Disposable PostgreSQL transport conformance

The application database lane runs
[`lib/mcp-postgres.integration.test.ts`](../apps/app/src/lib/mcp-postgres.integration.test.ts)
through the production `/mcp` adapter and the real pinned protocol handler.
It uses signed mock OAuth tokens and signed browser test sessions with synthetic
owners, while grants, category limits, audit events, task repositories, ordering,
rollover, and deletion use the disposable PostgreSQL database. Run it with the
same guarded test database and complete migrations used by the existing
application integration suite:

```sh
UREDAN_RUN_DB_INTEGRATION=1 pnpm --filter @uredan/app test:db
```

The suite negotiates stateless JSON, discovers original registry mappings and
annotations, validates successful structured outputs and text fallbacks,
exercises all eight original task tools alongside browser routes, checks opaque
pagination and saved-local rollover, rejects foreign/missing IDs equivalently,
maps the advanced tools' expected repository errors to `NOT_FOUND` and
`CONFLICT` while an unexpected failure stays a content-free `INTERNAL`,
and verifies read-only writes, deletion permission, immediate local grant
revocation, owner/client/category limits, content-free audit storage, storage
outages, and the kill switch. Browser and MCP changes must be visible to each
other through the same persisted state.

These are deterministic protocol/application proofs. They do not complete a
WorkOS browser OAuth flow, inspect live signed provider permissions, validate
external host account controls, or prove Inspector/Codex/Claude interoperability
against an isolated provider environment or protected production. Those remain
separate #40, #42, and #43 release gates.

### Public readiness audit

The three OAuth discovery routes and the unsupported methods on `/mcp` use the
same runtime rollout configuration as MCP POST. They can respond before loading
the MCP application runtime. Discovery responses use `no-store` so each request
checks the current rollout configuration and canonical URL. The authorization
server document is fetched from the configured WorkOS origin.

`pnpm mcp:audit:public -- --resource-url <exact-https-mcp-url>` is a secret-free,
fail-closed check for the public part of an MCP rollout. It requires the exact
`/mcp` resource, protected-resource metadata with no-store caching and the
canonical standard OAuth scopes, one HTTPS authorization-server origin, same-origin
OAuth endpoints, PKCE S256, dynamic registration and Client ID Metadata
Document support, authorization-code and refresh grants, public-client token
authentication, authorization-server coverage of every advertised resource
scope, and a no-store `invalid_token` bearer challenge that links back to the
exact metadata document.

The audit sends no credential and never attempts consent or a tool call. It is
the strict generic dynamic-client lane, not a validator for preconfigured host
clients. A green result is necessary before generic CIMD/DCR interoperability
can be claimed, but it does not prove WorkOS credentials, grant persistence,
owner isolation, authenticated tools, database-backed rate limits, the audit
sink, telemetry alerts, client interoperability, or protected production smoke.
Those remain separate #43 gates. The 2026-08-25 production snapshot failed
because Uredan advertised custom capability scopes that WorkOS dynamic clients
could not request. The 2026-08-29 correction aligns discovery on standard OAuth
scopes; its audit result remains a separate post-deployment gate.

## Rollout and rollback

The production controller checks MCP on the canonical app before recording
release success. It expects `GET /mcp` to return 405 with `Allow: POST`, then
runs the public audit above, including the anonymous `initialize` request.
A persistent failure during promotion restores both previous deployments.
The audit uses no user credentials. Verify authenticated discovery and a
read such as `preferences_get` separately after release.

An intentional shutdown with `UREDAN_MCP_ENABLED=false` returns a no-store
404 with `X-Uredan-MCP-Disabled: true` on the method check. The release
controller then requires a no-store 404 on initialization as well. A missing
flag or an unmarked 404 fails the gate. The standalone public audit still
requires an enabled endpoint.

### Production configuration

The production WorkOS environment uses `https://app.uredan.com/mcp` as its
default resource indicator and `https://app.uredan.com/auth/mcp` as its
external sign-in URI. Its AuthKit issuer origin is
`https://comfortable-music-86.authkit.app`. Dynamic Client Registration and
Client ID Metadata Document discovery are both enabled so standards-based MCP
clients can negotiate OAuth without a Uredan-specific registration path.
Separately registered public or confidential host clients may be used when a
host requires a fixed callback or policy. They use the same resource, standard
OAuth scopes, and signed permission contract and do not alter server behavior.
Public client IDs and callbacks may appear in host packages;
confidential secrets remain only in the host's secret store.

The isolated WorkOS environment must assign the nine Uredan permissions to the
applicable AuthKit owner role and include them in the signed access token's
`permissions` claim. An environment using a JWT template may instead project
the same server-managed values to `urn:uredan:permissions`. Do not configure a
client-supplied permission claim or put permissions in host files. The resource
server recognizes only the canonical allowlist and intersects both signed
claims when both are present.

The `uredan-app` Vercel project keeps `WORKOS_API_KEY`,
`WORKOS_AUTHKIT_DOMAIN`, `UREDAN_MCP_AUTH_MODE`, `UREDAN_MCP_RESOURCE_URL`,
`UREDAN_MCP_ENABLED`, and the sensitive `UREDAN_MCP_ROLLOUT_OWNER_IDS` cohort
scoped to Production. The dedicated MCP cohort remains required after Google
approval and is independent from `UREDAN_GOOGLE_CALENDAR_ROLLOUT_OWNER_IDS`.
Removing the MCP cohort while MCP is on fails configuration closed; removing
the Calendar cohort never expands MCP authority. WorkOS secrets are never
shared with Preview or Development. Environment changes take effect only
through a new protected production release; changing Vercel configuration
alone does not activate the runtime.

As of September 1, 2026, Production may be enabled only for the protected
ChatGPT/Codex owner cohort described above. Keep public marketplace release
blocked until the complete root validation, disposable
database contract suite, protected-resource discovery, OAuth failure paths,
content-free telemetry, provider/rate-limit/audit outage behavior, and the same
smoke suite in MCP Inspector, ChatGPT, Codex, Claude, Cursor, and one generic
client pass in an isolated nonproduction environment and protected production.
The 2026-08-26 OpenAI and 2026-08-25 Claude and Cursor host snapshots, the
historical dynamic-client WorkOS scope mismatch, and the 2026-08-29 signed-
permission correction are recorded in
[`research/mcp-ai-access-ux.md`](./research/mcp-ai-access-ux.md#2026-08-29-standard-oauth-and-signed-permission-compatibility-correction)
and the preceding host snapshots. A host is not ready until its exact configured
client independently passes the authenticated matrix.

Production enablement follows the protected release workflow. Before promotion,
verify the cohort is present and the WorkOS owner role contains exactly the
nine canonical permissions. Rollback sets `UREDAN_MCP_ENABLED=false`, which
disables both the endpoint and Settings onboarding. Removing both cohort
variables also fails Production closed. Additive grant/audit tables remain for
a forward fix. Public MCP Registry and plugin marketplace publication are
separate gated releases.

The 2026-10-03 ADR 0033 amendment restores explicit local task handoffs and their
device-local settings independently of MCP authorization. Earlier handoff-pause
references in this document are historical and superseded only for those
presentation actions; protected MCP cohort and provider-policy gates continue.
