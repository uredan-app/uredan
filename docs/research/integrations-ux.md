# Provider-neutral integrations platform UX impact

Status: accepted product direction and implementation gate

Last reviewed: 2026-08-30

Minimum-step setup, account-management, state, accessibility, and tested
prototype details are specified in
[Minimum-step Integrations setup flow](./integrations-setup-flow-ux.md).

The shared task source indicator, including its state matrix, accessible-name
grammar, and compact and detail presentations, is specified in
[Task source indicators UX impact](./task-source-indicators-ux.md).

The accepted Gmail-specific current-message capture, reviewed draft, privacy,
permission, and provider-presentation contract is specified in
[Gmail explicit message capture and reviewed draft handoff](./gmail-integration-ux.md).

## User outcome and frequency

An authenticated Uredan owner can connect the external accounts and resources
that matter to their planning, deliberately turn one external item into a
canonical Uredan task, and understand that task's source and connection health
without turning the Planner into an integrations dashboard. A separately
accepted outbound capability may let the owner prepare provider-native content
or a Uredan-held draft, review the exact account, destination, and content, and
publish only after explicit confirmation.

Connection, permission, resource-selection, reconnect, and disconnect actions
are occasional account administration. Reviewing available work or another
selected source may be part of capture and planning. Source provenance may be
read whenever a linked task is visible. Healthy synchronization is background
infrastructure and adds no recurring action, badge, notification, or Planner
step.

Success means:

- provider setup stays in authenticated **Settings -> Integrations**;
- the ordinary first-account path is **Connect -> provider consent -> confirm
  only genuinely ambiguous resources -> done**;
- work and personal accounts coexist without a global active-account mode;
- Calendar retains its accepted Planner/Plan/Timeline projection, while work
  items, messages, and operational signals use the existing contextual
  **Available work** surface or a provider-side **Add to Uredan** action;
- nothing becomes a task until the owner chooses **Add**, **Add to...**, accepts
  an exact source suggestion, or completes an equivalent explicit action;
- every linked task keeps durable, non-hover, non-color-only provenance and a
  validated backlink while its local task lifecycle remains Uredan-owned;
- outbound preparation and publication remain separately permissioned,
  reviewable capabilities rather than a generic two-way switch; and
- browser and MCP adapters expose the same owner-scoped workflow semantics.

This brief generalizes accepted Calendar, GitHub, MCP, and work-session
precedents. It does not by itself approve a specific new provider, generic
multi-source task merging, passive inbox mirroring, provider write-back, signed
outbound events, or a user-authored automation builder. Slack is separately
accepted as the first messaging provider by
[ADR 0049](../adr/0049-slack-message-capture-and-reviewed-posting.md) and its
[provider-specific UX brief](./slack-integration-ux.md).

## Existing journey and regression surface

The current Settings route order already places **Integrations** after
Notifications and before Subscription. Google Calendar and GitHub render as
provider sections on that route; Gmail and Slack have no runtime surface yet.
Calendar proves independently authorized
accounts, optional resource selection, connection-scoped recovery, exact
resource deduplication across accounts, and read-only event projection. GitHub
proves a provider-neutral **Available work** panel, explicit **Add**, **Add
to...**, deterministic desktop drag placement, and task provenance without
provider write-back.

Current task cards and details expose one source link through the shared task
origin component. Task details keep source unlinking separate from task or
provider deletion. Integration work sessions appear beneath **You · Owner**,
can carry an honest provider-supplied backlink, and never become task assignees
or task-completion authority. Existing shared stories cover loading, empty,
error, stale, read-only, narrow, focus, unsafe-link, and work-session states.

The current journeys were revalidated on 2026-08-23 against the accepted
research and ADRs, the live #193 and #210-#220 issue contracts, and the current
Settings, Available work, task-origin, task-details, work-session, Storybook,
and focused test code. This documentation-only pass did not connect a live
provider account or change a running product. The earlier Calendar mock-product
review exercised Settings and Planner at 1280 x 800 and 375 x 812; the accepted
GitHub brief records that its authenticated integration environment was not
available during research. Provider consent, provider marketplace review, and
physical-device callback behavior therefore remain provider-specific release
evidence rather than claims made by this brief.

### Before and after steps

| Journey                                                 | Current proven path                                                     | Platform contract                                                                              | Standard-flow delta                                                                       |
| ------------------------------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Ordinary capture, plan, edit, complete, or offline work | Existing Planner, Braindump, Tasks, Quick Add, and task-details actions | Unchanged                                                                                      | 0                                                                                         |
| First provider account                                  | Settings -> Integrations -> Connect -> provider consent                 | Same; one resource confirmation appears only when ambiguity or least privilege requires it     | New occasional setup, at most two Uredan decisions beyond navigation and provider consent |
| Later account                                           | Add another account -> provider account selection/consent               | Same; no nickname or global account switch                                                     | One Uredan action plus provider handoff, with optional ambiguous-resource confirmation    |
| Observe available source work                           | Open the contextual Available work surface                              | Same provider-neutral surface for compatible selected items                                    | No recurring Planner step; one explicit open when wanted                                  |
| Capture to Braindump                                    | Add                                                                     | Same atomic task-and-link capability                                                           | One direct action                                                                         |
| Capture to a destination                                | Add to... or completed desktop drag                                     | Same deterministic destinations and labelled keyboard/touch alternative                        | One explicit action or gesture                                                            |
| Read provenance                                         | Read the task source indicator or open task details                     | Compact summary on the task; all sources and health in details                                 | 0 task-mutation steps                                                                     |
| Publish externally                                      | Not generally available                                                 | Prepare, review exact target/content, then publish only under a separately accepted capability | New, intentional steps only for outbound work                                             |

The adjacent regression surface is Settings route order and account focus;
Google Calendar setup and event projection; GitHub discovery, filters, Add,
Add to..., drag, exact-URL suggestion, and unlink; ordinary Quick Add;
Planner/Braindump/Tasks layout and movement; task cards and details; work
sessions; Trash, restore, permanent delete, account deletion, offline replica,
read-only entitlement, provider kill switches, browser/MCP parity, and
content-free logging.

## Current pattern evidence

The exact interaction decisions already have accepted, recent research:

- [Calendar integrations UX](./calendar-integrations-ux.md), reviewed from the
  mock product and current official provider/product guidance beginning
  2026-08-09, accepts Settings-only setup, independently authorized accounts,
  connection-independent resource identity, quiet healthy state, and explicit
  event-to-task creation. Official evidence includes
  [Linear's Google Calendar integration](https://linear.app/integrations/google-calendar),
  [Things calendar events](https://culturedcode.com/things/support/articles/4001304/),
  and [Google incremental synchronization](https://developers.google.com/workspace/calendar/api/guides/sync).
- [GitHub work sources UX](./github-work-sources-ux.md), reviewed 2026-08-16,
  accepts contextual **Available work**, direct Add, deterministic drag or
  **Add to...**, durable provenance, and a read-only source authority. Its
  product comparison covers
  [Sunsama's GitHub integration](https://help.sunsama.com/docs/integrations/github/),
  [Morgen task integrations](https://www.morgen.so/guides/import-tasks-from-your-external-tools),
  [Akiflow GitHub](https://product.akiflow.com/help/articles/5162538-github),
  and [Linear's GitHub integration](https://linear.app/docs/github-integration).
- [Task integration work sessions UX](./task-integration-work-sessions-ux.md),
  reviewed 2026-08-20, accepts the human owner plus subordinate external work
  sessions instead of platform assignment. It compares
  [Linear delegation](https://linear.app/docs/assigning-issues),
  [Linear agent sessions](https://linear.app/developers/agents), and
  [GitHub agent-session tracking](https://docs.github.com/en/copilot/how-tos/copilot-on-github/use-copilot-agents/manage-and-track-agents).
- [MCP AI access UX](./mcp-ai-access-ux.md) accepts provider-neutral client
  setup and revocation in Settings, with no Planner destination or copied
  bearer secret.
- [Gmail explicit message capture and reviewed draft handoff](./gmail-integration-ux.md),
  reviewed 2026-08-30, accepts current-message metadata capture through a
  Workspace add-on, no message body in v1, durable exact provenance, and a
  separately permissioned reviewed Gmail draft with no send method. Its current
  product comparison covers Todoist's selected-message Workspace add-on and
  rejects Akiflow's star/label import and automatic completion coupling.
- [Slack messaging integration UX](./slack-integration-ux.md), reviewed
  2026-08-30, accepts Slack as the first messaging provider through one
  selected-message shortcut, private editable confirmation, separate
  workspace-install and Slack-user/Uredan-owner authority, capture-time
  provenance, and independently gated mentions and reviewed publication. Its
  current official and product evidence covers Slack, Todoist, Akiflow, and
  Sunsama and records the lack of authenticated workspace, Slack Connect,
  Marketplace, physical-mobile, and live assistive-technology access.

The updated #193 roadmap was reviewed on 2026-08-23 against these accepted
patterns. Its additional current official evidence from Todoist, Akiflow,
Sunsama, Linear, ChatGPT, and Zapier reaches the same conclusion: deliberate
selected-item capture, a durable source link, capability-specific permissions,
and reviewable outbound preparation are safer and less disruptive than account
mirroring or a blanket synchronization switch. Repeating provider-by-provider
research here would not change the already accepted insertion points or
information hierarchy. Each new provider still needs its own current
permissions, identity, retention, review, distribution, and release evidence.

## Options and rejected alternatives

1. **Add a top-level Integrations destination or generic integration inbox.**
   Rejected because setup is account administration and raw provider items are
   contextual capture sources, not another task system. It would compete with
   Planner, Braindump, and Tasks and add a recurring triage step.
2. **Give every provider its own Planner lane, capture form, or task model.**
   Rejected because it duplicates canonical task creation, placement, details,
   focus, error, and MCP semantics and would make provider capabilities behave
   differently.
3. **Mirror complete accounts or automatically import assigned, mentioned, or
   incoming items.** Rejected because observation does not prove planning
   intent, increases private-data retention, and creates duplicate tasks and
   lifecycle authority.
4. **Expose one global two-way sync switch.** Rejected because observation,
   capture, preparation, publication, and selected-field synchronization have
   different outcomes, scopes, conflicts, rollback, and deletion semantics.
5. **Treat an external client or platform as the canonical task assignee.**
   Rejected because Uredan is single-user and the human remains accountable.
   Work sessions and confirmed provider receipts express external contribution
   honestly without creating a second completion truth.
6. **Reuse Settings, contextual Available work, canonical task capture and
   details, provider-neutral provenance, and separately reviewed outbound
   actions.** Selected because it extends proven surfaces, preserves context,
   and adds zero recurring Planner steps.

## Recommended integration and before/after steps

### Settings and setup

Keep all account, credential, permission, resource, health, reconnect, pause,
and disconnect controls on canonical **Settings -> Integrations**, grouped by
user outcome rather than protocol. A provider appears once with its visible
name and one approved recognition mark. Independently authorized accounts are
repeated named sections. Credentials, selected resources, capability policies,
health, and cleanup remain connection-scoped; an account failure never changes
another account.

Use **Connect -> provider consent -> confirm only genuinely ambiguous resources
-> done**. A safe primary or provider-selected resource may be enabled after
consent when the provider-specific ADR accepts that default. Otherwise ask one
bounded resource question. Put advanced resources and capability directions
behind inline post-connect configuration. **Add another account** repeats the
same path without a nickname form or product-wide account switcher. Request the
minimum initial permission and escalate only when the owner enables a named
outbound capability.

Provider authorization or installation is the only ordinary external
interruption. Disconnect may use one confirmation because it interrupts an
external connection. Other configuration stays inline or anchored. Callback
success focuses the new account heading; a duplicate focuses the existing
heading; failure returns to Connect/Add when available. Wrong-account reconnect
never replaces the expected subject. Removing one account focuses the next
account, previous account, Add, Connect, then provider heading in that order.

### Observation, capture, and linked tasks

Calendar events keep the accepted Planner, Plan, and Timeline projection.
Compatible work items, selected messages, and operational signals use the
optional provider-neutral **Available work** surface in Planner and Tasks.
Provider-side extensions may expose **Add to Uredan** for the item already in
context. Do not add a permanent Planner lane or generic inbox.

**Add** creates a linked Braindump task. **Add to...** and completed desktop
drag use the same atomic capability for deterministic Planner, Backlog, List,
or compatible Tasks destinations. Touch and keyboard never depend on drag.
Source rows remain distinct from tasks until authoritative creation succeeds.
A `capture_link` commit always includes a provider-adapter-validated safe
backlink. If an exact account-aware backlink cannot be constructed and
validated, the provider action fails without a task or link; it never falls
back to ordinary unlinked capture. **Source link unavailable** describes only a
later retained-source state after an initially valid action becomes unusable.
Each provider must document and live-verify its provider-supported link
mechanism before implementation encodes a validator; the platform contract does
not authorize a guessed URL shape.
A duplicate exact source returns the existing task instead of creating a
second one. Success focuses the next available row or the panel's empty state;
failure preserves the source row and initiating focus. Escape cancels drag or
the open destination menu before it closes Available work and returns focus to
the exact invoker.

Compact task projections keep one provider-neutral, always-perceivable source
summary. Task details list every distinct source, safe account/resource scope,
relationship mode, configured directions, last confirmation, actionable health,
and validated **Open in source** action. One compact task may summarize multiple
links as one provider plus **+N sources**; the complete list is never hidden in
details. Unlink changes only Uredan's relationship. Task completion, move,
Trash, restore, or local property edits never silently mutate a provider item.

The compatibility release that prepares this model adds no visible source,
control, focus transition, route, or standard-flow step. Existing cards and
offline planner data continue to expose one deterministic compatibility source.
Existing single-source unlink remains one confirmation and one server-authoritative
mutation. If later data contains several active links while a legacy client is
still in use, that client receives a non-mutating conflict and keeps the task and
every source intact; it never detaches an arbitrary source. Exact-link controls
and the **+N sources** summary ship only with the later plural browser/MCP and UI
slice, with their loading, error, offline, read-only, rollback, focus-return,
touch, keyboard, and 375 px states verified together.

### Capability directions and outbound review

Every provider declares separate versioned capabilities:

1. **Observe** (`observe`) selected provider metadata or events.
2. **Capture/link** (`capture_link`) one item explicitly to a canonical Uredan
   task.
3. **Prepare externally** (`prepare_externally`) by creating a provider-native
   draft/item where the
   provider has one, or retaining a Uredan-held draft otherwise.
4. **Publish after review** (`publish_after_review`) only after the owner
   confirms the exact account, destination, recipient where applicable, and
   content.
5. **Keep selected fields in sync** (`keep_selected_fields_in_sync`) only later,
   opt in, and only with an accepted field-authority and conflict contract.

One-time import remains the existing previewed Import journey rather than an
integration connection. Managed publication, selected one-way or two-way field
sync, signed outbound events, third-party automation adapters, and provider
mutations require their own accepted provider/capability decision. Arbitrary
triggers, scripts, conditions, and a hosted rule builder remain excluded.

Turning a capability off is prospective: it stops future observation or
publishing and cancels only unsent work that the accepted capability says is
safe to cancel. It never deletes, completes, reopens, marks read, archives,
sends, refunds, or overwrites either side. An outbound UI claims success only
after the provider acknowledges the idempotent command, and displays only
states the provider actually supplies. Cancellation returns focus to the exact
Prepare or Publish invoker. Failure keeps the reviewed target and draft visible
and focuses Retry; success focuses the resulting receipt or the originating
source action according to the provider-specific brief.

## State, responsive, accessibility, and data contract

### State and recovery

| Scope/state                                                              | Required behavior                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading or connecting                                                    | Preserve route/panel geometry and every confirmed account or task. Pending state belongs only to the initiating action or row.                                                                                                                                  |
| Empty                                                                    | Explain the exact absence and keep one contextual next action such as Connect, adjust filters, or Manage connections. Do not invent a destination or recurring prompt.                                                                                          |
| Healthy                                                                  | Stay visually quiet. Do not show a persistent success badge, activity indicator, notification, or Planner status.                                                                                                                                               |
| Syncing or refreshing                                                    | Keep last-confirmed source data and local tasks usable. Do not replace task content or move focus.                                                                                                                                                              |
| Degraded, stale, paused, permission-required, source-deleted, or revoked | Show the smallest actionable account, resource, item, link, or outbound-command state. Preserve unaffected accounts and Uredan-owned task work.                                                                                                                 |
| Offline                                                                  | Keep cached task and bounded source provenance readable. Disable provider reads that require freshness, provider writes, permission changes, and connection administration with an explanation; ordinary local task work follows the existing offline contract. |
| Read-only entitlement                                                    | Preserve tasks, provenance, supported reads, and safe Disconnect. Pause provider mutation and disable task/source changes consistently without hiding cleanup.                                                                                                  |
| Failed capture or outbound command                                       | Preserve the source row or reviewed draft, exact target, and focus. Roll back only the failed optimistic presentation. Retry with the same idempotency key.                                                                                                     |
| Provider or feature kill switch                                          | Stop new authorization and affected provider work, retain bounded last-confirmed state as stale, keep local task work and cleanup available, and never remove a connection route while credentials remain.                                                      |
| Unlink, task delete, provider delete, disconnect, and account delete     | Treat each as a different operation with separately stated consequences. Never infer a provider mutation from a Uredan task operation.                                                                                                                          |

Provider webhooks and notifications are untrusted, deduplicated hints.
Authoritative state comes from provider refetch/reconciliation. Duplicate,
missing, delayed, or out-of-order hints do not block local task work, create a
second task, or overwrite Uredan-owned fields. External mutation succeeds only
after provider acknowledgement. Disconnect purges local credentials even when
remote revocation cannot be confirmed, but a failed local purge preserves the
last confirmed connection and focuses Retry.

### Responsive and accessibility

- At 375 px and 200% zoom, provider/account/resource names, source summaries,
  state, drafts, and actions wrap without document overflow. Repeated account
  sections stack and primary actions become full-width when needed.
- Touch targets are at least 44 x 44 px. Desktop compact controls use the
  accepted 32 px visual tier. Touch uses labelled Add/Add to... paths and never
  depends on cross-surface drag or hover.
- Source identity is visible without hover and never depends on color or a
  provider mark. Accessible names combine provider/source identity with any
  actionable health state. Task details expose the complete multi-source list.
- Tab order follows provider heading, accounts, resources, capability controls,
  recovery, and Disconnect. Available work starts at its heading then search.
  Escape unwinds drag, nested menu, panel, and invoking surface in that order.
- External handoff, callback, cancellation, reconnect, disconnect, unlink, and
  disappearing source rows follow the explicit focus rules above and announce
  one outcome. Do not duplicate one failure inline and in a notification.
- High-contrast and screen-reader output retain names, relationship, authority,
  state, and action without color or decorative marks. Reduced motion makes
  state and panel transitions immediate; integrations add no looping activity,
  celebration, or sound.

### Authority, identity, manifest, and privacy

The validated Neon session or MCP grant supplies the owner. No browser,
callback, provider event, route, tool, or client payload accepts an owner ID.
External systems remain authoritative for their resources and exposed delivery
states. Uredan remains authoritative for task identity, title, notes, List,
Labels, planning placement, scheduled time, estimate, due data, recurrence,
reminders, Status, completion, Trash, and local presentation unless a later
accepted field contract explicitly says otherwise.

A provider manifest is versioned and allowlisted. It declares:

- provider kind and supported integration modes, capability IDs, item types,
  and resource types;
- stable provider-account identity based on provider issuer/tenant and immutable
  subject, with zero-to-many independently authorized connections or one
  explicitly accepted provider exception;
- connection-independent canonical resource identity and separate observations
  for each connection that can see the exact item;
- durable source-URL validation, safe account/resource display labels, and
  relationship/provenance modes;
- supported directions, source-owned and Uredan-owned fields, minimum scopes,
  just-in-time escalated scopes, and unsupported directions that cannot be
  represented as active;
- webhook, polling, cursor/watch expiry, rate-limit, ordering, retry, replay,
  create, update, close/reopen, transfer, archive/delete, disconnect, retention,
  redaction, degraded-mode, and kill-switch behavior; and
- content-free health and observability fields.

The manifest's account-health core is `healthy`, `degraded`,
`reauthorization_required`, and `revoked`. Providers declare the granular
states they can expose from `connecting`, `syncing`, `stale`, `paused`,
`needs_attention`, `permission_required`, and `disconnected`; item and command
state remains separately scoped. Webhook verification is provider-declared as
`signed` or `channel_token`, with a stable or derived delivery identity for
deduplication. A provider without webhooks declares those fields not
applicable. Remote revocation is best effort because failed provider access
must never trap a locally purged credential.

An exact immutable external identity renders once even when two connections
observe it, while connection observations remain separate for failover and
cleanup. Titles, times, participants, descriptions, and fuzzy similarity are
never identity. One exact source cannot create two active linked tasks.
Many-sources-per-task storage and recoverable cross-task consolidation remain
gated by #214 and #217; a provider must not claim those semantics before they
ship.

Authenticated integration reads and mutations use versioned
`@uredan/application` capabilities. Browser and MCP adapters share the same
schemas, owner, entitlement, identity, authority, idempotency, conflict,
retry, and safe-error behavior. OAuth/install handoff, connection
administration, and narrowly provider-owned presentation may use recorded ADR
0012 exemptions. Existing grants never gain a new provider scope implicitly.

Persist only bounded metadata required for the accepted behavior. Tokens,
OAuth codes, webhook secrets/bodies, raw provider payloads, task notes, message
bodies, payment details, private source content, and provider/owner identifiers
that are not operationally necessary never enter logs or analytics. Provider
content is untrusted, bounded plain text. URLs are validated against the
provider's accepted HTTPS policy before rendering.

## Verification plan

- Re-run the unchanged ordinary capture, planning, completion, navigation,
  task-details, offline, read-only, Trash/restore, account deletion, Calendar,
  GitHub, and work-session journeys and compare their controls, step counts,
  focus, content, and recovery with the baseline above.
- Exercise first Connect, Add another account, provider cancellation, popup or
  redirect failure, duplicate callback, wrong-account reconnect, zero/one/many
  resources, partial permission, one-account failure, and disconnecting the
  first/middle/final account. Assert exact focus and that another account and
  local tasks remain unchanged.
- Cover Available work loading, empty, filters, stale, offline, read-only,
  direct Add, Add to..., desktop drag, invalid destinations, duplicate exact
  identity, atomic rollback, source deletion, unlink, and Manage connections.
- Cover one source, several exact sources, multiple observations for one exact
  resource, invalid URL, healthy/degraded/permission-required state, and
  outbound draft/confirmation/acknowledgement/failure in shared stories and
  task-details tests. A compact row never depends on hover or color.
- Verify desktop, 375 x 812, 768 x 1024, 1280 x 800, 1440 x 900, 200% zoom,
  keyboard-only, touch, screen reader, high contrast, reduced motion, safe
  areas, long provider/account/resource labels, and no horizontal overflow.
- Contract-test owner isolation, exact identity and observation counts,
  zero/one/many accounts, duplicate callbacks, replay, missing/out-of-order
  events, permission downgrade, rate limit, cursor/watch expiry, provider
  outage, source deletion/reopen/transfer, disconnect, failed revocation,
  idempotent outbound receipts, retention, redaction, and kill switches against
  deterministic provider mocks.
- Verify every authenticated capability through both browser and MCP adapters,
  including least-privilege scopes, non-expanding existing grants, parity of
  stable errors, and account-administration exemptions. Run
  `pnpm mcp:check` and architecture checks for every capability change.
- Require provider-specific evidence for permissions, consent/app review,
  marketplace or extension distribution, exact-SHA CI, protected release,
  kill-switch rollback, content-free production observability, and authenticated
  live smoke. A platform contract, implementation, preview, or verification
  cohort is not evidence of global provider availability.
