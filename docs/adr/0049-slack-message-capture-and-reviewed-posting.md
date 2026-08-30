# ADR 0049: Slack message capture and reviewed posting

- Status: Accepted
- Date: 2026-08-30
- Extends:
  [ADR 0012](./0012-mcp-first-application-access.md),
  [ADR 0040](./0040-bounded-provider-integration-platform.md), and
  [ADR 0042](./0042-online-plural-source-link-transition.md)
- UX impact:
  [Slack messaging integration UX](../research/slack-integration-ux.md)

## Context

Uredan owners often receive work in Slack. Today they must copy a message,
switch applications, create a task, and manually preserve enough context to
find the conversation again. Ambient channel mirroring, search, automatic task
creation, or a Slack inbox inside Uredan would make a private communication
system into a second task authority and add a recurring triage step.

Slack also has provider-specific identity and authority boundaries that cannot
be inherited from Calendar or GitHub by analogy:

- one app installation and bot credential belongs to a workspace or Enterprise
  installation, while each Slack user invoking Uredan must be authorized to
  exactly their own Uredan owner;
- a message shortcut carries the selected message and channel context, requires
  `commands`, must be acknowledged within three seconds, and is distinct from
  channel or direct-message history access;
- signed Slack delivery authenticates the provider request but does not identify
  or authorize a Uredan owner;
- a Slack message is mutable or removable, and Slack Connect may expose a
  workspace-specific representation without a global cross-workspace message
  identity;
- ordinary Slack app messages have no provider draft object that Uredan can
  safely own and no delivery/read receipt after API acceptance; and
- app mentions, message posting, and Slack Lists require different permissions,
  product outcomes, identity, retention, and failure contracts.

The decision uses Slack's current
[shortcut guidance](https://docs.slack.dev/interactivity/implementing-shortcuts/),
[request verification contract](https://docs.slack.dev/authentication/verifying-requests-from-slack/),
[`oauth.v2` installation guidance](https://docs.slack.dev/authentication/installing-with-oauth/),
[`chat.getPermalink`](https://docs.slack.dev/reference/methods/chat.getPermalink/),
[`app_mention`](https://docs.slack.dev/reference/events/app_mention/),
[`chat.postMessage`](https://docs.slack.dev/reference/methods/chat.postMessage/),
[`slackLists.items.create`](https://docs.slack.dev/reference/methods/slackLists.items.create/),
and
[distribution guidance](https://docs.slack.dev/app-management/distribution/),
reviewed on 2026-08-30. The interaction choice is also informed by the current
public Slack integration guidance from
[Todoist](https://www.todoist.com/help/todoist/integrations/use-slack-with-todoist-rKrMho),
[Akiflow](https://product.akiflow.com/en/help/articles/5772525-slack), and
[Sunsama](https://help.sunsama.com/docs/integrations/slack/), reviewed on the
same date with the access limitations recorded in the UX brief.

## Decision

Accept Slack as Uredan's first messaging provider. The first implementation
path is an explicit **Add to Uredan** message shortcut that creates one linked
canonical task only after the invoking Slack user reviews and submits a private
modal. Slack remains authoritative for the workspace, conversation, message,
and any future Slack List item. Uredan remains authoritative for task content,
planning, completion, Trash, deletion, and local presentation.

This ADR accepts the provider and interaction contract, not a runtime
implementation. It adds no provider manifest or registry entry, Slack app,
credential, database record, migration, route, browser or MCP capability, UI,
feature flag, permission, Marketplace listing, or production access.

### Product and interaction boundary

- Connection and user-binding administration lives only in authenticated
  **Settings -> Integrations -> Capture**. Slack adds no top-level destination,
  onboarding step, Planner-header command, permanent rail, communication inbox,
  or recurring planning step.
- The normal path is **message menu -> Add to Uredan -> review destination and
  title -> Add task**. Opening the shortcut, mentioning the app, receiving a
  provider event, or installing the app never creates a task.
- The private modal defaults to Braindump and may expose the same deterministic
  destinations accepted by canonical task capture. It includes a required,
  editable title and visible Slack workspace/channel/thread context. Other task
  properties remain editable in Uredan after creation.
- Ordinary Uredan capture, planning, completion, navigation, and offline work
  gain zero required steps. Slack messages do not appear in Available work or
  another generic inbox in the first capability.
- Success closes the Slack modal and returns one private confirmation with a
  validated Uredan task action. Failure preserves the modal and edits; cancel
  creates no durable task, link, or message content.

### Capability and permission boundary

Slack capabilities are independent and cannot be represented by one two-way
switch:

| Capability                    | Direction                                 | Permission                          | Decision                                                                                    |
| ----------------------------- | ----------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------- |
| Selected-message task capture | `capture_link`                            | `commands`                          | Accepted first capability; no history or write scope                                        |
| Explicit app-mention source   | `observe` plus later explicit capture     | `app_mentions:read`                 | Accepted only as a later default-off capability; no DMs or ambient history                  |
| Local post/reply draft        | `prepare_externally`                      | No provider write until publication | Accepted as a Uredan-held draft in a later slice                                            |
| Reviewed post/reply           | `publish_after_review`                    | Just-in-time `chat:write`           | Accepted later; exact target/content confirmation required                                  |
| Slack List item projection    | Separately reviewed publish/sync contract | `lists:write`                       | Not accepted for implementation here; remains gated by #410 and paid-workspace availability |

The initial installation does not request `channels:history`, `groups:history`,
`im:history`, `mpim:history`, search, files, reactions, members, user-profile,
`chat:write`, `chat:write.public`, `chat:write.customize`, or `lists:write` for
selected-message capture. `chat.getPermalink` currently requires a valid token
but no additional OAuth scope; it may be used only for the exact selected
message. A future Slack platform change must be reviewed rather than silently
broadening the grant.

Slack's current OAuth contract makes newly granted scopes additive and does not
shrink a token in place. Turning a later capability off stops Uredan from using
it and removes its controls, but never claims the provider grant was removed.
Settings must explain when reinstall, reconnect, or workspace-side revocation
is required to remove a previously granted optional scope.

### Workspace installation and individual owner authorization

A workspace installation and a Uredan owner binding are separate authorities:

- the installation is identified by the Slack app plus Enterprise organization
  when present and workspace/team. It owns one encrypted bot credential,
  granted scopes, app/bot identity, install health, and uninstall lifecycle;
- the binding joins that installation's immutable Slack user ID to one
  server-authenticated Uredan owner. One owner may bind zero, one, or many
  workspace/user pairs;
- a shared installation credential is not duplicated into every owner's
  connection and never maps every workspace member to the installer; and
- no Slack user can read or mutate a Uredan owner's task data until that exact
  Slack user completes an expiring, session-bound Uredan authorization.

If an unbound user invokes the shortcut, acknowledge it and open a private
**Connect Uredan** modal. Persist no message content. The user completes the
browser handoff, returns to Slack, and explicitly invokes the shortcut again;
the original provider interaction is not carried through authentication.
Binding success, cancellation, administrator approval, partial installation,
wrong-account reconnect, duplicate callback, and failure follow the focus and
recovery contract in the UX brief.

Disconnecting one owner binding stops that owner's future capture and
publication and purges their provider configuration, but does not uninstall a
shared workspace app for other members. A workspace app uninstall revokes the
installation, purges the bot credential, and degrades every dependent binding
without deleting any owner's local task. Uredan-account deletion removes all
of that owner's bindings and follows the existing source-link and credential
cleanup contracts.

### Request trust, identity, and exact source

Every Slack-originated request is verified before parsing provider input:

- compute Slack's versioned HMAC-SHA256 signature over the untouched raw body
  and timestamp, compare in constant time, and reject timestamps outside the
  accepted five-minute replay window;
- validate the exact app, provider instance, callback/event type, body shape,
  and bounded fields; acknowledge a valid shortcut within three seconds before
  slower provider or application work; and
- resolve the immutable workspace/user binding to a trusted Uredan principal.
  A signature, user ID, workspace ID, response URL, trigger ID, or modal value
  is never Uredan ownership authority by itself.

Canonical exact-message identity for one owner is the Slack app/provider
instance, optional Enterprise ID, workspace/team ID, channel ID, and exact
message timestamp. The parent thread timestamp is location metadata, not the
selected reply's identity. Connection IDs, workspace/channel names, message
text, author identity, URLs, and task title are never identity.

The same exact source submitted concurrently or replayed returns the existing
active linked task. An exact source cannot create two active tasks. Slack's
reviewed shortcut evidence does not supply a global ID that proves two Slack
Connect workspace representations are one message. Uredan therefore retains
the provider-instance/workspace boundary and never guesses cross-workspace
deduplication from text, timestamp, author, thread, or URL similarity.

Before task creation, exchange the exact channel ID and message timestamp for a
provider-returned permalink through `chat.getPermalink` and validate its HTTPS
Slack workspace/channel/thread form. If Slack cannot provide a valid link,
disable submission with an exact private explanation. Do not build a guessed
URL, crawl history, or broaden permission as a fallback.

### Retained projection and privacy

The message shortcut is a capture-time projection, not ongoing observation.
The selected message is bounded untrusted provider text. Normalize it to plain
text, remove control and bidirectional formatting characters, never execute
Slack markup, mentions, blocks, links, attachments, or unfurls, and prefill
only a visibly editable title within Uredan's canonical title limit. Overflow
is not silently copied into task notes.

Persist only:

- opaque Uredan owner, installation/binding, task, source, and receipt IDs;
- app/provider-instance, optional Enterprise/workspace, channel, exact message,
  and optional parent-thread identities;
- bounded workspace/channel presentation labels, provider-returned validated
  permalink, capture time, and last-confirmed access time; and
- owner-confirmed canonical task content and placement through the ordinary
  task model.

Do not persist or log the raw signed body, response URL, trigger ID, modal/view
payload, surrounding messages or thread, unselected messages, author/member
profile or email, avatar, reactions, files, attachments, blocks, unfurls, raw
Slack markup, OAuth response, token, secret, or raw exception. A transient
authorized capture projection may retain the exact source, validated permalink,
and bounded suggested title for at most 30 minutes while its modal is open;
submit, cancel, or expiry removes it.

A linked task retains bounded provenance while its source link exists. Task
completion, movement, recoverable Trash, restore, message edit, reconnect, or
workspace disconnect never rewrites Uredan-owned content. Explicit unlink or
permanent task deletion releases the active identity under ADR 0042. The first
capability subscribes to no message edit or delete stream. When a later exact
check proves only that access failed, render **Slack source unavailable** and
do not claim deletion when permission, membership, policy, uninstall, or Slack
Connect state may have the same result.

### Reviewed posting boundary

Slack has no ordinary app draft object for this outcome, so preparation stays
in a Uredan-held draft. It is not visible to Slack until the owner enables the
separate capability, grants `chat:write` just in time, and confirms the exact
workspace, Uredan bot identity, channel, parent thread when supported, and
complete plain text. Task creation, editing, completion, movement, unlink, or
deletion never posts automatically.

The first publish contract does not request `chat:write.public` or
`chat:write.customize`. The app must already belong to the destination;
private-channel posting requires an explicit provider-side invitation. Uredan
does not impersonate the owner, enumerate arbitrary channels from caller input,
enable broadcast replies by default, attach files, unfurl private task data, or
include hidden metadata. The first publish target is the exact captured source
workspace and channel, with a visible choice between the parent conversation
and supported source thread. A later alternate destination requires a
separately accepted scope and identity contract or a Slack-owned selector; it
cannot add a hidden channel-directory permission.

Slack's current shortcut documentation says a shortcut response initiated from
a threaded message cannot publish back to that thread. The later publish slice
must revalidate its distinct `chat.postMessage` path and intended parent
`thread_ts`. If Slack cannot prove the requested target, keep the draft and
block confirmation; choosing a parent conversation is a visible owner decision,
not an automatic fallback.

Only an `ok` provider response containing the expected channel and a message
timestamp becomes `provider_acknowledged`. That state is API acceptance, not a
delivery or read receipt. Every command has a durable idempotency fence. A
timeout or ambiguous response becomes **Confirmation unknown**, prevents blind
automatic retry, and keeps the draft/receipt until a provider-supported
reconciliation or explicit proven-safe retry can avoid a duplicate.

An unsent draft retains only the owner-confirmed bounded plain text, exact
source target, task/draft identity, revision and digest, and last-edited time.
It expires 30 days after the last owner edit and is deleted on explicit
**Discard**, target-binding disconnect, or Uredan-account deletion. Closing the
editor preserves it. After provider acknowledgment, retain the provider message
identity, acknowledgement time, target, and content digest rather than a second
copy of the posted text.

### App mentions and Slack Lists

App mentions remain off in the first release. A later capability may request
`app_mentions:read` and accept only explicit mention events authored by a Slack
user already bound to that same Uredan owner. It may create a pending selected
source, never a task. Mentions from unbound users, ordinary messages, direct
messages, channel/thread history, edits, reactions, and search are excluded.
Signed Events API delivery is a deduplicated hint and never replaces owner
confirmation or authoritative application state.

Slack List projection is deferred. #410 must decide the selected paid-workspace
List, immutable List/item identity, supported one-way fields, Uredan/Slack field
authority, create/update/delete behavior, idempotency, conflicts, retention,
disconnect, browser/MCP parity, and rollout before `lists:write` can be
requested. Capture or posting permission never implies Lists permission.

### Application and MCP boundary

Atomic task creation, exact source association, deterministic placement, and
duplicate handling live in one owner-scoped `@uredan/application` capability.
The signed Slack transport resolves a trusted principal and invokes that use
case. A browser route and MCP tool expose the same versioned capture/link
semantics through a server-minted, owner-bound, expiring pending-capture handle;
they do not accept a raw Slack payload or arbitrary workspace, channel, message,
permalink, content, or owner ID as authority.

Reviewed publication similarly uses one provider-neutral owner-scoped
application capability and server-minted draft/preview revision. Browser and
MCP confirm the same exact target/content digest and idempotency key. Existing
task, work-source, or MCP grants gain no Slack read or write authority
implicitly. OAuth/install handoff, user-binding administration, reconnect,
disconnect, and narrowly Slack-owned modal presentation may use ADR 0012's
recorded account-administration or provider-presentation exemptions; the task
mutation and external publication may not.

### Health, recovery, and observability

Installation and user-binding health is scoped independently. Map only states
Slack and Uredan can prove into the ADR 0040 core: `healthy`, `degraded`,
`reauthorization_required`, and `revoked`, plus supported `connecting`,
`permission_required`, `stale`, and `disconnected`. One workspace or user
binding failure never changes another. Provider rate limiting or transient
failure keeps local tasks and last-confirmed provenance readable.

Uninstall, token revocation, user deactivation, removed app access, missing
scope, inaccessible conversation, message-not-found, rate limit, and provider
outage have different static outcomes where Slack proves them. Do not collapse
them into deletion or auth failure. Disconnect attempts supported remote
cleanup, purges verified local credentials/configuration, and explains an
uncertain remote result with a validated Slack app-management path. Local purge
failure preserves the confirmed state and focuses Retry.

Logs and metrics may contain provider/capability names, static outcome codes,
count and latency buckets, rate-limit state, retry class, and coarse health.
They exclude every Slack/Uredan identifier or label, message/task/draft content,
permalink, raw payload or body, OAuth material, token, secret, response URL,
provider response, and raw exception.

### Interaction and accessibility

The complete desktop, mobile, keyboard, touch, focus, screen-reader,
high-contrast, reduced-motion, loading, empty, offline, read-only, duplicate,
permission, rollback, destructive, and focus-return contract is recorded in
the [Slack UX brief](../research/slack-integration-ux.md). In summary:

- Slack uses one native private modal with plain labels and standard controls;
- Uredan Settings stacks workspace/user bindings at 375 px and 200% zoom,
  retains 44 px touch targets, and never depends on provider color or hover;
- invalid or failed capture preserves edits and focus, while atomic success
  produces one private outcome;
- unbound users see no task data and must explicitly authorize then reinvoke;
- provider access failure never blocks local task work or removes provenance;
  and
- unlink, Uredan task deletion, one owner disconnect, shared app uninstall, and
  Uredan-account deletion remain separate actions with explicit consequences.

### Rollout and rollback

Use independent default-off platform/provider/capability gates for Slack,
selected-message capture, app mentions, reviewed publishing, and any future
Lists work. Initial runtime access is limited to the smallest owner/workspace
cohort. Capture must be usable with `commands` before mentions or write scopes
are introduced.

Rollout order is:

1. land this ADR, the UX impact brief, and product/integration guidance without
   a provider registration, permission, credential, schema, route, or UI;
2. add an inert exact manifest, workspace-install/user-binding identity model,
   raw-request verifier, deterministic payload projector, permalink policy, and
   conformance tests while every runtime gate remains off;
3. add expand-only storage and the owner-scoped capture/link capability with
   browser/provider/MCP parity and deterministic mock coverage;
4. verify separate development and production Slack apps, exact consent,
   administrator approval, secret isolation, private/Slack Connect behavior,
   content-free telemetry, cleanup, and an unlisted cohort;
5. enable selected-message capture for the cohort and prove an authenticated
   live shortcut independently from code, CI, deployment, and app approval;
6. add mentions, reviewed publishing, and any accepted List capability only in
   their own permission, implementation, and rollout slices; and
7. pursue Slack Marketplace review before claiming broad commercial
   availability.

Rollback disables the affected capability and provider gates, fences new
interactions or commands, retains Settings cleanup and bounded linked
provenance, and promotes a compatible application. It never broadens
permission, blindly retries an ambiguous post, reverses a production migration,
or uninstalls a shared workspace app as a side effect of one owner's rollback.

## Rejected alternatives

- **Ambient channel/DM history, search, saved-message observation, or workspace
  mirroring:** rejected because it expands private-data access and creates task
  intent from communication state.
- **App mention as the first path:** rejected because it is more public,
  requires a separate event permission and channel membership, and does not
  safely resolve a coworker's mention to one Uredan owner.
- **Global shortcut, slash command, forwarding, or Uredan paste as the provider
  capture path:** rejected because it loses the exact selected-message context
  or duplicates ordinary capture.
- **Map all members to the installer:** rejected because a workspace install is
  not individual Uredan authorization and would expose private task data.
- **Create a task before confirmation or on every mention:** rejected because
  selected communication is not planning intent until the owner submits.
- **Automatic task lifecycle posting or a two-way Slack switch:** rejected
  because capture, mention observation, preparation, publication, and Lists
  have independent authority and permission boundaries.
- **Request `chat:write.public` or impersonation for convenience:** rejected
  because explicit app membership and visible bot identity are safer and more
  honest.
- **Construct a Slack URL or widen history scopes when permalink lookup fails:**
  rejected because a linked task requires a provider-validated source and the
  initial privacy contract is more important than silent fallback.
- **Ship Slack Lists with message capture:** rejected because paid-workspace
  availability and a second external field/lifecycle model require #410's own
  decision.

## Consequences

- Uredan gains a first messaging-provider contract with a minimum-context,
  selected-message path and no recurring Planner step.
- Separating workspace installation from Slack-user/Uredan-owner binding
  prevents an installer or shared bot token from becoming task authority.
- Requiring a provider-returned permalink and capture-time snapshot preserves
  exact provenance without ambient history, at the cost of rejecting capture
  when Slack cannot provide a safe link.
- Provider-instance identity is honest for Slack Connect but cannot deduplicate
  an apparent cross-workspace mirror without a provider-stable global identity.
- A Uredan-held draft and exact reviewed publish boundary allow later outbound
  work without claiming a Slack draft, delivery, or read receipt.
- Independent mention, publish, and List gates keep permissions and rollout
  proportional to each outcome.
- This decision does not complete provider registration, credentials, schema,
  routes, application/browser/MCP capabilities, UI, conformance, Slack app
  configuration, administrator or Marketplace approval, staging, production
  rollout, or live verification.
