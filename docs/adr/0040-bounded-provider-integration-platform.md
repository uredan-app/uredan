# ADR 0040: Bounded provider-neutral integration platform

- Status: Accepted
- Date: 2026-08-23
- Extends:
  [ADR 0012](./0012-mcp-first-application-access.md),
  [ADR 0027](./0027-read-only-calendar-integrations.md),
  [ADR 0037](./0037-task-integration-work-sessions.md), and
  [ADR 0038](./0038-read-only-github-work-sources.md)
- UX impact:
  [Provider-neutral integrations platform UX](../research/integrations-ux.md)

## Context

Uredan now has four accepted integration precedents:

- Google Calendar uses independently authorized accounts, selected resources,
  connection-independent event identity, read-only projections, explicit
  task creation, and account-scoped recovery.
- GitHub uses a provider-neutral Available work surface, explicit task capture,
  durable source provenance, and a read-only provider authority.
- MCP exposes authenticated application capabilities to external clients
  without making one transport or vendor the domain boundary.
- Integration work sessions let external clients contribute beneath the human
  owner without becoming task assignees or completion authority.

Those bounded implementations do not by themselves define a universal
integration platform. The product direction in #193 authorizes their shared
model to become the gate for later providers while preserving Uredan as a
quiet, local-first personal planner. The expansion must not imply that every
provider supports every direction, that provider-specific code already meets
the generalized contract, or that outbound mutation, many-source task merging,
or arbitrary automation is accepted by default.

## Decision

Uredan accepts a bounded provider-neutral integration platform for registered
providers and fixed, versioned capabilities. The platform generalizes the
identity, authority, interaction, recovery, privacy, and browser/MCP contracts
already proven by Calendar, GitHub, and work sessions. Every provider remains
a separately reviewed adapter and rollout.

### Product surfaces and setup

Connection and permission management lives only in authenticated
**Settings -> Integrations**, grouped by user outcome. Integrations does not
become top-level navigation, onboarding, a Planner-header command, a permanent
Planner lane, or a recurring planning step.

The target setup is **Connect -> provider consent -> confirm only genuinely
ambiguous resources -> done**. A provider-specific decision may accept one safe
default resource. Otherwise one bounded resource choice may follow consent.
Advanced resource and capability configuration is post-connect and inline.
Adding an account uses **Add another account**, the provider-owned chooser and
consent, and the same optional ambiguity resolution. Uredan does not require an
account nickname or expose a global active-account switcher.

Calendar events retain the Planner, Plan, and Timeline projections accepted by
ADR 0027. Compatible work items, selected messages, and operational signals use
the contextual provider-neutral **Available work** surface already accepted by
ADR 0038, or a provider-owned **Add to Uredan** action on the item already in
context. They do not become tasks through observation alone.

**Add** creates a linked Braindump task. **Add to...**, a completed valid
desktop drag, an accepted exact-source suggestion, or an equivalent explicit
provider action may create and place one linked task atomically. The same
labelled, non-drag path remains available to keyboard and touch users. Ordinary
task capture, planning, completion, navigation, and offline work gain zero
required steps.

### Integration modes and capabilities

Uredan distinguishes product modes instead of calling every connection
"sync":

- **One-time import** is the existing previewed Import journey. It is not a live
  connection and does not imply a durable external identity.
- **Observe** (`observe`) reads a selected, bounded projection while the
  external provider remains authoritative.
- **Capture/link** (`capture_link`) explicitly creates or attaches a canonical
  Uredan task with durable provenance and a validated source backlink.
- **Prepare externally** (`prepare_externally`) creates a provider-native
  draft/item where a provider has that concept, or keeps a Uredan-held draft
  where it does not.
- **Publish after review** (`publish_after_review`) mutates one exact external
  target only after the owner confirms the account, destination or recipient,
  and content.
- **Keep selected fields in sync** (`keep_selected_fields_in_sync`) is later,
  opt in, and valid only for fields with an accepted authority, conflict,
  version, and deletion contract.

One-way and selected two-way synchronization are compositions of registered
field-level capabilities, not standalone global switches. Managed publication,
signed outbound events, third-party automation adapters, and direct remote
mutations require a separate accepted capability or provider ADR. Arbitrary
user-authored triggers, scripts, conditions, hidden background mutations, and
a generic hosted automation builder remain excluded.

#### Accepted amendment: deterministic policy presets (2026-08-24)

The following human-readable presets are accepted as deterministic shorthand
for explicit provider-policy intent:

| Preset                         | Exact required selections                                                                 |
| ------------------------------ | ----------------------------------------------------------------------------------------- |
| `off`                          | No selections                                                                             |
| `link_only`                    | `capture_link`                                                                            |
| `bring_into_uredan`            | `observe` and `capture_link`                                                              |
| `keep_selected_fields_in_sync` | `observe`, `capture_link`, and `keep_selected_fields_in_sync` with named, nonempty fields |

An active preset receives one or more explicit target bundles. A bundle names
the resource type and the exact registered capability ID for each required
direction; those IDs may differ when a provider separates observation,
capture, and synchronization capabilities. The compiler expands every bundle
into the table's complete selection set and canonicalizes it in deterministic
manifest-first order. `off` accepts no targets and means prospective policy
only: it does not unlink sources, disconnect an account, revoke provider
grants, delete retained data, or reverse already acknowledged work.

Preset compilation never chooses `prepare_externally` or
`publish_after_review`; those remain separately reviewed advanced mutations.
It also never filters an unknown or unsupported capability, resource,
direction, or selected field. The strict policy planner evaluates the complete
compiled intent and blocks it with content-free reason codes if any requirement
is unavailable. A partially supported preset therefore never becomes a weaker
active policy.

The compiled explicit intent is the only policy model. Preset IDs are not
persisted and do not change runtime state, permissions, confirmation,
authorization, or commit behavior. This amendment accepts the pure compiler;
Settings exposure, owner-scoped persistence, preview/apply capabilities, and
provider execution remain later user-visible slices subject to the UX-safe
feature gate and browser/MCP parity.

Every outbound capability is off by default. Additional provider permission is
requested just in time when the owner enables the named outcome. The reviewed
surface identifies the exact account, target, content, and mutation before
submission. Provider acknowledgement and an idempotent receipt are required
before Uredan claims success. Uredan displays only delivery states the provider
actually exposes.

Turning a capability off stops future observation or publishing. It never
silently deletes, completes, reopens, marks read, archives, sends, refunds, or
overwrites either side. Disabling one direction does not disable another
supported direction unless the provider manifest explicitly records that
dependency.

### Account, resource, and task identity

Every provider supports zero or more independently authorized accounts for one
Uredan owner unless a later accepted provider ADR records a necessary
exception. Stable provider-account identity uses the provider issuer or tenant
plus immutable subject. Email, login, profile name, organization name, and
display labels are mutable presentation metadata, never authority.

Credentials, scopes, selected resources, capability policies, cursor/watch
state, health, reconnect, disconnect, and cleanup are connection-scoped. One
account's failure, permission loss, pause, reconnect, or disconnect does not
disturb another account.

Canonical external-resource identity is independent from the credential or
connection that observed it. An exact item seen through multiple grants renders
once while retaining separate observations for recovery and cleanup. Titles,
times, descriptions, participants, URLs, and fuzzy similarity are not identity.
A connection observation never combines partial fields with another
observation to invent provider state.

An exact external identity cannot create two active linked tasks. A canonical
task may eventually link to multiple exact sources only through the accepted
identity, migration, conflict, unlink, Trash, deletion, and recovery contracts
tracked by #214. Cross-task consolidation and similarity-based duplicate review
remain gated by #217. No provider may claim those behaviors before their
storage and application capabilities ship.

### Authority and provenance

External systems remain authoritative for their events, work items, messages,
posts, financial objects, and exposed delivery state. Uredan remains
authoritative for canonical task identity and lifecycle; title, notes, List,
Labels, planning placement, scheduled time, estimate, due data, recurrence,
reminders, Status, completion, Trash, and local presentation remain Uredan-owned
unless a later accepted field capability explicitly changes one boundary.

Provider changes never silently complete, reopen, delete, reprioritize, move,
or rewrite a Uredan task. Uredan task changes never silently mutate a provider
item. An AI client remains a subordinate work session under ADR 0037; the human
remains the task owner.

Every linked task exposes provider-neutral provenance without hover or
color-only meaning. Compact task projections may summarize one source and
**+N sources**. Task details expose every source, safe account/resource scope,
relationship mode, configured directions, last confirmed observation,
actionable health, and a validated backlink. Source identity and health are
separate. Healthy state stays quiet. Unlinking a source is distinct from
deleting the task, deleting or closing the provider item, disconnecting an
account, or deleting the Uredan account.

### Health, recovery, and destructive boundaries

Provider webhooks and notifications are untrusted, deduplicated hints.
Authoritative provider state comes from bounded refetch and reconciliation.
Missing, duplicated, delayed, malformed, or out-of-order hints never block
local task work, create duplicate tasks, resend an acknowledged command, or
overwrite Uredan-owned fields.

Connection, resource, item, link, outbound-command, and work-session state is
scoped to the smallest actionable object. Supported states include connecting,
syncing, healthy, degraded, stale, paused, permission-required,
reauthorization-required, revoked, source-deleted, disconnected, pending
confirmation, submitted, provider-acknowledged, delivered where available, and
failed. Each provider manifest maps only the states it can prove.

Last-confirmed bounded source data remains readable during refresh, provider
failure, rate limiting, cursor recovery, permission loss, or offline use when
the provider-specific retention contract permits it. Local task reads and
Uredan-owned task work remain available under the existing entitlement and
offline rules. Healthy synchronization creates no persistent notification or
Planner status.

Disable one capability, pause a connection, unlink a source, delete only the
Uredan task, mutate or delete a provider item, disconnect one account, and
delete the Uredan account are distinct operations. External mutation requires
online provider acknowledgement. Disconnect attempts remote revocation and
purges the local credential and affected configuration. An unconfirmed remote
revocation after successful local purge is disclosed honestly with a validated
manual provider-access path. A local purge failure preserves the confirmed
connection and returns focus to Retry without claiming success.

Provider and capability kill switches stop new authorization and affected
background or outbound work while retaining safe Settings cleanup and bounded
last-confirmed provenance. A route that owns credentials cannot disappear
before cleanup completes. Rollback leaves additive data for a forward fix and
does not expand permission or reverse production migrations.

### Provider manifest and application boundary

Every registered provider supplies a versioned, allowlisted manifest that
declares:

- provider kind, integration modes, capability IDs, item types, and resource
  types;
- provider-account identity and zero/one/many account behavior;
- connection-independent resource identity and per-connection observations;
- durable URL validation and bounded safe display labels;
- supported directions, provider-owned and Uredan-owned fields, minimum scopes,
  escalated scopes, and explicit unsupported directions;
- webhook, polling, cursor/watch, rate-limit, ordering, retry, replay, provider
  create/update/close/reopen/transfer/archive/delete, and disconnect semantics;
- privacy, redaction, retention, health, degraded modes, content-free
  observability, and provider/feature kill switches.

The required account-health core is `healthy`, `degraded`,
`reauthorization_required`, and `revoked`. A provider declares the granular
states it can expose from `connecting`, `syncing`, `stale`, `paused`,
`needs_attention`, `permission_required`, and `disconnected`; item and outbound
command state remains separately scoped. A webhook provider declares `signed`
or `channel_token` verification plus a stable or derived delivery identity.
Providers without webhooks mark those fields not applicable. Disconnect always
performs local cleanup and treats remote revocation as best effort.

Unsupported or permission-blocked directions cannot be represented as active
policy and never appear enabled in Settings. Deterministic reference mocks and
conformance tests cover partial feature support; zero, one, and many accounts;
exact resources through two connections; duplicates and replay; missing,
delayed, malformed, and out-of-order events; permission escalation and loss;
rate limits and cursor expiry; source deletion/reopen/transfer; outbound
idempotency; reconnect, disconnect, failed revocation, cleanup, and kill
switches.

Authenticated integration reads and mutations live behind provider-neutral,
owner-scoped `@uredan/application` capabilities. Browser and MCP adapters call
the same use cases with versioned schemas, least-privilege scopes, owner and
entitlement checks, identity, authority, retry, idempotency, conflict, and safe
errors. OAuth/install handoff, connection administration, and narrowly
provider-owned presentation may use recorded ADR 0012 exemptions. Existing MCP
grants do not gain new scopes implicitly.

No input accepts an owner ID, credential, token, webhook secret, arbitrary
provider identity as authority, or raw provider payload. Logs and analytics
exclude OAuth material, payment details, webhook bodies, task notes, raw message
bodies, private source content, provider secrets, and raw exceptions.

### Interaction and accessibility

The complete interaction and regression contract is recorded in
[Provider-neutral integrations platform UX](../research/integrations-ux.md).
In summary:

- ordinary capture, planning, completion, navigation, and offline work gain
  zero required steps;
- Settings uses repeated account sections, inline configuration, provider-owned
  handoff, explicit focus return, and one account-scoped Disconnect confirmation;
- Available work remains contextual and reversible, with labelled keyboard and
  touch alternatives to pointer drag;
- source identity is available without hover and without color, while healthy
  state remains visually quiet;
- loading, empty, error, disabled, read-only, offline, stale, rollback,
  destructive, and kill-switch states preserve local task context;
- 375 px, 200% zoom, keyboard, touch, screen reader, high contrast, and reduced
  motion are required; and
- a provider-specific implementation still needs a UX-safe brief, current
  permissions and distribution evidence, deterministic adapter coverage, and a
  separately verified staged release.

## Rollout

1. Land this ADR, the UX impact brief, and design/product guidance without a
   provider implementation or permission change.
2. Add the versioned provider manifest, identity, observation, provenance,
   health, command receipt, and deterministic mock contracts behind default-off
   platform gates.
3. Generalize existing Calendar and GitHub behavior only through compatible,
   expand-only changes with unchanged provider-specific UX and permissions.
4. Require every new provider or outbound capability to pass the relevant
   conformance suite, browser/MCP parity gates, security and privacy review,
   provider consent/app review, staged release, kill-switch, and live smoke.

A provider-specific vertical slice may still ship under its own accepted ADR,
as Calendar and GitHub did. It must not claim that its adapter is a completed
universal platform or inherit unimplemented many-source, merge, sync, or
outbound behavior from this decision.

## Rejected alternatives

- **A top-level integration inbox or automation destination:** rejected because
  it adds a competing task system and recurring triage step.
- **Provider-specific task models or capture forms:** rejected because they
  duplicate canonical task and MCP semantics.
- **Passive full-account mirroring or automatic task creation:** rejected
  because observation does not prove planning intent and expands private-data
  retention and duplicate risk.
- **A global two-way switch:** rejected because feature directions have
  different authority, permission, conflict, rollback, and deletion contracts.
- **Provider events as correctness authority:** rejected because delivery can be
  duplicated, delayed, reordered, or missed; refetch and reconciliation remain
  authoritative.
- **Outbound mutation in the read-only connection grant:** rejected because
  write access must be named, reviewed, and requested just in time.
- **Arbitrary user-authored automation:** rejected because Uredan is a planner,
  not a hosted rules or script engine.

## Consequences

- Later providers reuse one quiet Settings, capture, provenance, recovery, and
  browser/MCP contract instead of adding destinations or task models.
- Provider manifests and conformance tests make unsupported directions and
  partial provider behavior explicit, but add versioning and operational work.
- Multi-account identity and connection-independent resource identity prevent
  duplicate presentation without coupling data lifecycle to one credential.
- Reviewable outbound work can be added safely, but every mutation remains a
  separately accepted capability with additional permission and release gates.
- The generalized contract does not complete #214, #217, or provider-specific
  setup, permissions, marketplace review, rollout, or live verification.
