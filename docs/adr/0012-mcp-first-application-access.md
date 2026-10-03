# ADR 0012: MCP-first application access

- Status: Accepted
- Date: 2026-07-29
- Amended: 2026-07-31, 2026-08-23, 2026-08-26, 2026-08-29, 2026-08-30, 2026-09-01, 2026-10-03
- Extends: [ADR 0003](./0003-neon-auth-environment-isolation.md),
  [ADR 0004](./0004-stripe-managed-payments-and-entitlements.md),
  [ADR 0006](./0006-postgres-backed-rate-limits.md),
  [ADR 0010](./0010-offline-first-task-sync.md), and
  [ADR 0011](./0011-appearance-modes-and-ambient-themes.md)

## Context

Uredan needs a provider-neutral way for a user to plan through an AI client
without making the browser UI, an internal HTTP route, or any one AI vendor the
domain boundary. The original MVP excluded AI, so this is an explicit product
expansion. It must preserve the same owner isolation, local-date behavior,
automatic rollover, subscription entitlement, ordering, deletion, and offline
replication semantics as the browser.

The initial MCP roadmap predated Weekly Backlog, the versioned offline replica,
and saved appearance preferences. Treating those newer capabilities as
transport-specific would immediately create drift.

## Decision

Uredan adopts MCP as a primary authenticated application adapter. Domain behavior
lives in a server-only `@uredan/application` package behind an internally trusted
principal. Browser routes derive that principal only from the validated Neon
Auth session. MCP derives it only after the complete OAuth token and local grant
checks succeed. No public input accepts an owner ID.

A typed capability registry is the parity source of truth. Every authenticated
user-data query or command declares:

- a stable capability ID and application use case;
- its browser adapter;
- its MCP tool and required scope, or one narrowly allowed exemption;
- canonical input and output schemas.

Allowed exemptions are presentation, sign-in/authentication, billing, account
administration, and internal operations. Each exemption records its reason.
Repository checks fail when mappings, schemas, package boundaries, or generated
tool registrations drift. Browser and MCP semantics ship in the same change.

### Initial capabilities

MCP v1 exposes tools only:

- `tasks_list`, `tasks_get`, `tasks_create`, `tasks_update`,
  `tasks_set_completed`, `tasks_move`, `tasks_reorder`, and `tasks_delete`;
- `preferences_get` and `preferences_update` for the saved timezone, color
  mode, and visual theme.

Task placement supports Braindump, a date-only local day, and a date-only
Monday `backlogWeekStart`. Inputs never accept a timezone override, raw sort or
position key, numeric list position, revision, or owner ID. Move and reorder
use owned before/after task anchors. Reads trigger the same persisted-timezone
rollover as browser reads. Writes use the same owner lock, transaction,
revision, change record, and tombstone behavior as browser and offline-sync
writes, so connected browser replicas observe MCP changes.

The initial scopes are `tasks:read`, `tasks:write`, `tasks:delete`,
`preferences:read`, and `preferences:write`. Calendar expansion adds
`calendar:read` for external-event projections and `calendar:write` only for
owner-scoped Uredan Planner visibility; it never grants provider writes.
Explicit event-to-task creation requires `tasks:write`. Read-only entitlement preserves
task and preference reads plus preference writes, while the server rejects task
mutations at the exact trial or subscription expiry boundary. Permanent task
deletion always requires `tasks:delete`.

The server is a stateless Streamable HTTP endpoint at `POST /mcp`. It creates a
fresh protocol server per request. `mcp-handler` disables its legacy SSE
endpoint but defaults Streamable HTTP POST responses to SSE framing, so a
bounded transport boundary normalizes the single response or response batch to
plain JSON before it leaves Uredan. `GET` and `DELETE` return
`405 Method Not Allowed`; v1 exposes no SSE transport, resources, prompts,
sampling, or experimental MCP tasks. `mcp-handler` is pinned to stable 1.1.x
and the TypeScript SDK to stable 1.29.x. The protocol adapter is isolated
because this SDK implements MCP through protocol version `2025-11-25`;
adoption of a later stable SDK and specification requires conformance review
rather than a hand-implemented protocol fork.

Successful tools return authoritative structured output validated by canonical
schemas plus compact text fallback. Domain failures use stable machine codes
such as `INVALID_INPUT`, `NOT_FOUND`, `READ_ONLY`, `CONFLICT`, and
`RATE_LIMITED`. Foreign and missing task IDs are indistinguishable. JSON-RPC
errors are reserved for protocol failures.

### OAuth and grants

Neon Auth remains the Uredan login authority. WorkOS Standalone Connect is the
OAuth authorization server for third-party MCP clients. The guarded
`/auth/mcp` completion flow may preserve only a short-lived, signed
`external_auth_id` across Google sign-in. It completes server-side from the
validated Neon session and redirects only to the configured WorkOS AuthKit
origin.

Access tokens are accepted only as an `Authorization: Bearer` credential. The
server verifies signature, exact issuer, exact `/mcp` audience/resource,
expiry, OAuth client ID, scopes, active provider state, the signed namespaced
`urn:uredan:owner_id` claim, and a matching active local grant before constructing
the principal. Root and endpoint-specific protected-resource metadata plus an
authorization-metadata compatibility proxy support standards-based discovery,
CIMD with DCR fallback, preconfigured OAuth clients, PKCE S256, and
refresh-token revocation.

Dynamic registration remains the provider-neutral default. WorkOS dynamic
clients request only the standard OAuth scopes `openid` and `offline_access`;
Uredan capability permissions are not advertised or requested as OAuth scopes.
Every tool still declares and enforces its exact Uredan permission at the
resource server. The server derives those permissions only from a signed
WorkOS `permissions` or `urn:uredan:permissions` access-token claim. When both
claims are present, their recognized permissions are intersected. Unknown,
missing, empty, or disagreeing permission claims fail closed.

Existing preconfigured grants that contain explicit Uredan capability scopes
remain compatible. Their provider grant is an additional upper bound: a
signed token claim may narrow but never widen it. A provider authorization
record without `oauth_resource` is accepted only as the fallback for the exact
signed client ID after the access token has passed exact `/mcp` audience
verification, and only when the isolated WorkOS environment yields one
unambiguous active record. A record naming another resource never matches.

A supported host may still use a separately registered OAuth client for a
fixed callback or host policy. Its adapter may carry a public client ID and
callback configuration, but it must not contain a client secret, token, owner
ID, permission list, or host-specific application semantics. Public clients
use PKCE S256; confidential-client secrets live only in the external host's
secret store. Standard OAuth scopes establish and refresh the connection;
signed permissions and canonical entitlements authorize each use case.

Local MCP grants are owner-scoped and additive to provider state. WorkOS is the
source of truth for the applications shown in Settings, including authorized
applications that have not made their first tool request. Uredan joins that
provider state to content-free local last-use metadata and exposes only an
opaque Uredan handle. Revocation disables the provider application first and
then revokes every matching local grant, rejecting existing tokens immediately
even if a remote client has not discarded them. Sign-out does not revoke
account grants. Account deletion cancels renewable billing first, revokes
remote and local MCP access, and only then deletes the Neon identity; a failure
before confirmed revocation stops deletion.

Production and non-production WorkOS domains, clients, resources, grants, and
secrets remain isolated. Partial configuration fails closed. `/mcp` and its
Settings guidance share one `UREDAN_MCP_ENABLED` rollout gate and remain
unavailable until production readiness is explicitly approved.

### Security and operations

An absent `Origin` is allowed for native clients. A present origin must exactly
match the configured Uredan app origin. Canonical host/resource checks and a
small request-size limit run before protocol parsing.

Rate limiting continues to use the environment-isolated Postgres implementation
accepted by ADR 0006, rather than adding the previously proposed Upstash
dependency. A high-capacity HMAC-derived source-verification guard runs before
expensive provider work without replacing the lower authenticated budgets.
Authenticated limits are isolated by owner, OAuth client, and category, with
default one-minute budgets of 120 reads, 60 writes, and 10 deletes. MCP task
writes also consume the canonical task-mutation limit.

Content-free audit events record a request ID, owner, hashed client identifier,
tool, category, outcome, bounded reason, timestamp, and duration. They never
record task IDs or content, arguments or results, tokens, authorization
headers, OAuth codes, raw provider responses, network addresses, payment data,
webhook bodies, or raw exceptions. A request fails closed if its started audit
event cannot be recorded. Once a mutation succeeds, a terminal-audit failure
leaves the durable started record for reconciliation and does not return a
retryable tool failure that could duplicate the mutation.

## UX decision

AI access extends authenticated Settings after Subscription and before Delete
account. It adds no planner navigation item, modal, or step to daily planning.
The section presents the canonical endpoint, a keyboard-accessible copy action,
one short client-setup instruction, conditional read-only state, client
documentation, and active connection revocation. The October 3 owner-directed
presentation amendment removes the preconnection validation-permissions section
and redundant feature prose. Connected clients retain granted scopes in an
inline disclosure and retain dates
and gain neutral recognition marks; disconnect consequences remain in its
confirmation. This does not change OAuth consent, effective authority, host
availability, or protected rollout gates. The full interaction
contract is recorded in
[`mcp-ai-access-ux.md`](../research/mcp-ai-access-ux.md).

The public website adds one provider-neutral `/ai` explanation page linked from
its existing product navigation. It describes planning outcomes, the shared
browser/MCP contract, scoped OAuth, and current client setup patterns, then
hands setup to authenticated Settings. It does not expose tokens, duplicate
connection management, add an authenticated navigation destination, or claim
that Uredan supplies the external AI client. The full public-page contract is
recorded in
[`mcp-public-page-ux.md`](../research/mcp-public-page-ux.md).

## Application-service ownership and original contract lifecycle

The original `service.ts`, strict schemas, and `capability-registry.json` are a frozen
compatibility surface for the initial task and preference contracts plus the accepted
weekly-review presentation exemption. New task capabilities do not enter that service or
registry. They use a versioned entry in `capability-manifest.json` and the provider-neutral
`TaskApplication` facade; a changed v1 contract receives a new capability and tool instead
of a widened schema or meaning.

`tasks/advanced/application.ts` is an internal composition seam used by `TaskApplication`,
not a second transport boundary. Browser and MCP adapters continue to call the same public
application facade, even when its implementation delegates to narrower advanced modules.

Shared internal use cases, facade consolidation, and public contract retirement are separate
outcomes. This amendment approves the first and permits the second as a behavior-preserving
refactor. It does not deprecate or remove a route, tool, schema, registry entry, or package
export. Retirement requires a separately accepted migration decision, explicit owner
approval, replacement parity, known-client migration, a privacy-safe zero-use interval after
a published support window, and a staged rollback boundary. The exact inventory, decision
table, evidence thresholds, owner, and review triggers are recorded in
[`application-capability-lifecycle.md`](../application-capability-lifecycle.md).

### Google-data protected-validation amendment (supersedes the global pause, 2026-08-30)

The standard OAuth and signed-permission correction establishes technical tool
authority, but WorkOS role permissions are not a separate consent choice for
each external client. Uredan also cannot observe or enforce a client provider's
model, account tier, workspace policy, retention, or training setting. Google-
derived content can reach MCP through both Calendar projections and ordinary
task reads after an event is explicitly copied into a task; the latter path does
not require a Calendar permission and survives origin unlinking.

The August 29 global pause remains the default after Google approved Uredan's
read-only Calendar data-access review on August 31, 2026. Approval resolved the
Calendar review condition but not MCP's separate per-client consent, durable-
lineage, provider-policy, host-conformance, or public-release gates. A protected-
production owner cohort may therefore continue ChatGPT/Codex validation when
the approved host account's account-wide model-improvement control has been
verified off. Production configuration requires an explicit MCP cohort that is
independent from the Calendar rollout cohort. Removing the Calendar cohort for
global Calendar availability neither widens nor disables MCP. OAuth completion,
bearer verification, and the authenticated Settings surface all fail closed for
non-cohort owners.

WorkOS still assigns the nine canonical Uredan permissions through the owner
role because dynamic DCR/CIMD clients cannot selectively request custom
permissions. The owner must explicitly accept that full set for each protected
validation connection. Standard OAuth scopes never become tool authority, and
the signed permission, exact audience, active client grant, owner, entitlement,
rate-limit, audit, and cohort checks remain mandatory. A client label is not a
trusted host restriction.

The public AI page offers no setup action, marketplace publication remains
blocked, and Claude, Cursor, generic hosts, other owners, assistant handoffs,
and built-in suggestions remain outside this exception. Broader release still
requires the separate consent, lineage, provider-policy, and production proof
described by ADR 0027. Rollback sets `UREDAN_MCP_ENABLED=false`; removing the
dedicated MCP cohort also fails Production configuration closed.

## Rollout

1. Ship the application layer, registry, parity checks, additive schema, and
   mock adapters while the feature flag is off.
2. Ship the stateless transport, OAuth completion, metadata, security,
   auditing, Settings guidance, and automated contract coverage.
3. Configure isolated non-production WorkOS permission assignments and token
   claims, including any required preconfigured host clients, and run Inspector,
   ChatGPT, Codex, Claude, Cursor, and generic OAuth client smoke tests against
   identical server behavior. Keep the dynamic-client audit and each
   preconfigured-client smoke as separate results.
4. Configure production and verify metadata, OAuth, resource binding, rate
   limits, audit telemetry, provider failure, and the kill switch.
5. Enable production only after the protected release gate is approved. After
   Google OAuth data-access approval, continue to require the protected owner
   cohort and approved ChatGPT/Codex account controls above; keep every broader
   release blocked until its separate gates pass.

Rollback disables the shared feature flag. Additive database records remain for
a forward fix; production migrations are not reversed. Public MCP Registry
publication is a later release.

## Consequences

- Domain semantics become reusable across browser, sync, and MCP adapters.
- New authenticated user capabilities must account for MCP in the same change.
- MCP changes are visible to offline browser replicas through the existing
  canonical change stream; MCP itself does not expose the browser sync protocol.
- OAuth and audit infrastructure add operational configuration and failure
  paths that must remain fail closed.
- Appearance preference parity expands the original task-only OAuth scope set
  but keeps consent explicit and least-privileged.
- Client interoperability is a release gate, not permission for
  client-specific server branches.
- Client-specific OAuth registration and package configuration are permitted
  only as thin interoperability adapters around the same resource, tools,
  scopes, and application behavior.

The 2026-10-03 ADR 0033 amendment restores explicit local task handoffs and their
device-local settings independently of MCP authorization. Earlier handoff-pause
references in this document are historical and superseded only for those
presentation actions; protected MCP cohort and provider-policy gates continue.
