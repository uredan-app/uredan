# ADR 0048: Gmail explicit message capture and reviewed draft handoff

Superseded in part by
[ADR 0050](./0050-alpha-gmail-apps-script-capture-and-source-links.md), which
accepts the Apps Script alpha runtime, bounded
`gmail.addons.current.message.readonly` use, the staged-web permalink
validator, and additive provider-neutral source persistence.

- Status: Accepted
- Date: 2026-08-30
- Extends:
  [ADR 0012](./0012-mcp-first-application-access.md),
  [ADR 0040](./0040-bounded-provider-integration-platform.md), and
  [ADR 0042](./0042-online-plural-source-link-transition.md)
- UX impact:
  [Gmail explicit message capture and reviewed draft handoff UX](../research/gmail-integration-ux.md)

## Context

Owners currently move an actionable email into Uredan by copying its subject,
switching applications, and creating a task without a durable source identity.
They prepare a reply by switching back to Gmail and copying task context into a
new draft. This loses provenance and makes the account, recipient, subject, and
body easy to confuse when several Google accounts are connected.

Mailbox mirroring would solve a different problem. It would make Uredan another
inbox, require broad and durable Gmail access, create background lifecycle
coupling, and add review work to the Planner. Automatic sending would be a
larger authority change again. Neither fits the single-user, quiet-planner
contract.

Gmail also has provider-specific constraints that cannot be inherited from
Google Calendar:

- a Google Workspace add-on receives temporary authority for the currently open
  message and runs inside a provider-owned card surface;
- current-message metadata, current-message content, and durable draft creation
  are separate Google permissions;
- `gmail.compose` is a restricted Gmail scope whose provider-side grant can
  manage drafts and send email, even if Uredan exposes only draft creation;
- Gmail message IDs are scoped to one mailbox, thread state may continue after
  capture, and a browser backlink is not a portable resource identifier; and
- a lost response after `users.drafts.create` is ambiguous because Gmail does
  not accept Uredan's idempotency key.

The decision is based on Google's current
[message UI](https://developers.google.com/workspace/add-ons/gmail/extending-message-ui),
[Workspace add-on scopes](https://developers.google.com/workspace/add-ons/concepts/workspace-scopes),
[HTTP runtime and request-validation contract](https://developers.google.com/workspace/add-ons/guides/alternate-runtimes),
[Gmail API scope classification](https://developers.google.com/workspace/gmail/api/auth/scopes),
[message metadata retrieval](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/get),
[draft-create method](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.drafts/create),
[add-on compose action](https://developers.google.com/workspace/add-ons/gmail/compose),
and
[Marketplace review requirements](https://developers.google.com/workspace/marketplace/about-app-review),
reviewed on 2026-08-30.

## Decision

Accept Gmail as two separately permissioned capabilities:

1. **Capture/link** the message currently open in Gmail into one canonical
   Uredan task through a Google Workspace add-on.
2. **Prepare externally** by creating one reviewed Gmail-owned draft from a
   Uredan task. Uredan never sends it.

Gmail remains authoritative for messages, threads, drafts, delivery, labels,
read state, archive state, and deletion. Uredan remains authoritative for task
title, notes, placement, completion, Trash, deletion, and source-link lifecycle.

This ADR accepts the provider and interaction contract, not an implementation.
It adds no provider registry entry, credential, database record, route,
capability-manifest entry, MCP tool, feature flag, Workspace add-on deployment,
production UI, or Google access.

### Product and interaction boundary

- Connection administration lives in authenticated **Settings ->
  Integrations**, where Gmail appears once under **Capture**. Gmail connection
  identity, credentials, permission, health, reconnect, and disconnect remain
  separate from Google sign-in and every Google Calendar connection.
- An owner may connect zero, one, or many Google accounts. Each account is
  independently authorized, permissioned, recoverable, and removable. A
  matching email label never merges or substitutes accounts.
- When a message is already open, the owner opens the Uredan Workspace add-on,
  reviews an editable task title and canonical placement, and chooses **Add** or
  **Add to...**. Opening or keeping the add-on is provider context, not a new
  Uredan destination.
- **Add** creates a linked Braindump task only after the provider adapter has
  used a documented, live-verified provider-supported mechanism to derive and
  validate a safe, account-aware Gmail backlink for the verified account and
  current message. **Add to...** uses the same deterministic destination
  contract as Quick Add and Available work. Desktop, keyboard, and touch use the
  labelled action; Gmail drag-and-drop is not accepted. Until the link mechanism
  and validator pass provider conformance, capture remains unavailable. An
  unsafe or unavailable backlink blocks initial capture instead of creating an
  unlinked fallback task.
- A task may expose **Prepare Gmail draft** in existing Task details. The action
  reveals an inline review section in that existing surface; it does not add a
  nested modal, task-card command, Planner-header command, inbox, or top-level
  Gmail destination.
- Ordinary Planner, Quick Add, task completion, movement, and review gain zero
  recurring steps. Capture and draft steps exist only after the owner invokes
  those occasional outcomes.

### Account, add-on, and request authority

The Google account is identified by verified Google issuer and immutable
subject. Email address and display name are bounded presentation labels, never
identity. An add-on invocation must map that verified subject to one already
connected Gmail account for the server-validated Uredan owner. It never accepts
an owner ID, connection ID, account label, OAuth token, or provider content from
an untrusted card parameter as authority.

An HTTP add-on endpoint must validate both boundaries before application work:

- the bearer/system ID token has the exact deployment endpoint as audience and
  the exact Google Workspace add-on service-account identity; and
- the user ID token has the exact environment client ID as audience, an allowed
  Google issuer, valid lifetime, verified email where presented, and the stable
  subject expected by the mapped Gmail connection.

The endpoint validates the exact Gmail host context, a bounded event schema,
the current `authorizedScopes`, and the temporary current-message access token.
Temporary Google OAuth and message tokens are used only for that invocation and
are never persisted, logged, returned to the browser, or placed in telemetry.
If no exact Uredan account mapping exists, the card offers one bounded,
single-use connection handoff; it does not guess an owner from email.

### Capture permission and retained projection

The exact accepted permission split is:

| Capability                                      | Google scope                                                            | Decision                                                     |
| ----------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------ |
| Run the Gmail contextual add-on                 | `https://www.googleapis.com/auth/gmail.addons.execute`                  | Base capture manifest                                        |
| Read allowlisted headers from the open message  | `https://www.googleapis.com/auth/gmail.addons.current.message.metadata` | Base capture manifest; temporary current-message access only |
| Validate and label the invoking Google identity | `https://www.googleapis.com/auth/userinfo.email`                        | Base capture manifest; email remains presentation            |
| Read the open message body after an action      | `https://www.googleapis.com/auth/gmail.addons.current.message.action`   | Not accepted in v1                                           |
| Read the open message and its thread            | `https://www.googleapis.com/auth/gmail.addons.current.message.readonly` | Not accepted                                                 |
| Read the mailbox                                | `https://www.googleapis.com/auth/gmail.readonly`                        | Not accepted                                                 |
| Create a draft from Uredan or MCP               | `https://www.googleapis.com/auth/gmail.compose`                         | Separate JIT draft capability; restricted provider grant     |
| Create a draft only from a Gmail add-on action  | `https://www.googleapis.com/auth/gmail.addons.current.action.compose`   | Not selected for this cross-surface outcome                  |

The metadata token is restricted to the currently open message. Uredan may call
only `GET /gmail/v1/users/me/messages/{current-message-id}` with
`format=METADATA` and repeated `metadataHeaders` parameters for exactly
`Subject`, `Reply-To`, `From`, `Message-ID`, and `References`. It must send the
temporary message token in `X-Goog-Gmail-Access-Token`, reject unrequested
headers before projection, and never follow the returned thread ID to another
message. It does not request
`gmail.addons.current.message.readonly`, `gmail.readonly`, `gmail.metadata`,
`gmail.modify`, or the full-mail scope.

The initial capture projection contains only:

- the Gmail account identity and verified account label;
- Gmail message ID and thread ID;
- the bounded subject as the editable proposed task title;
- a normalized `Reply-To` address, or `From` when no valid `Reply-To` exists,
  shown as the optional future-draft recipient before capture;
- the RFC message ID and bounded references needed to prepare a reviewed reply
  draft, when present and valid; and
- a validated, account-aware Gmail backlink produced through the documented,
  live-verified provider-supported mechanism, never copied from an untrusted
  card parameter or arbitrary provider URL; and
- the capture time and a provider/link version.

The card displays the proposed title, source account, and optional future-draft
recipient before **Add**. Activating **Add** confirms that bounded projection,
including the already validated backlink. The created task owns its edited
title. Uredan does not retain a second original subject, the original To/Cc/Bcc
lists, sender display name, arbitrary headers, labels, snippets, body, quoted
history, inline images, attachments, or raw provider payload. If the adapter
cannot derive or validate the backlink, **Add** and **Add to...** remain blocked,
the card exposes one scoped retry explanation, and no task, source link, or
capture receipt commits. Ordinary manual Quick Add remains a separate unlinked
workflow; the Gmail action never falls back to it implicitly.

Message content is excluded from v1. Uredan therefore does not request
`gmail.addons.current.message.action`. A later proposal may justify that
user-interaction-only scope and an exact preview, but it cannot silently widen
this contract or fall back to thread-wide or mailbox-wide read authority. Task
notes remain empty unless the owner edits them through ordinary task controls.

If the subject is empty after normalization, the editable title starts as
**Email follow-up**. Capture cannot commit an empty or invalid title.

### Exact identity, deduplication, and source behavior

One exact captured resource is:

`(owner, gmail.google.com, verified Google subject, message ID)`.

The thread ID is retained location and draft-context metadata, not the dedupe
key. A second explicitly selected message in the same thread may become a
second task; Uredan never consolidates it automatically. A repeated action for
the exact message returns the existing active task/source link and renders
**Already added** with the available task action. It creates neither a second
task nor a second link.

Task creation and source attachment are one owner-scoped transaction using a
durable interaction receipt. A timeout or replay with the same interaction
identity resolves to the first committed result. If no commit occurred, the
same request may be retried. Provider source state is **Last confirmed at
capture**. Without a later accepted watch or refetch capability, Uredan never
claims live Gmail synchronization, message existence, thread activity, read
state, or delivery state.

No Gmail URL or deep-link shape is accepted by assumption. Before capture can
ship, provider-specific research must document and live-verify a
provider-supported account-aware link mechanism for the staged Gmail web and
supported mobile hosts, then define the exact validator and retained
representation from that evidence. The implementation binds the resulting link
to the verified account plus exact current-message identity and rejects every
event-supplied URL, guessed mailbox-index URL, unreviewed redirect, or
client-provided account selector. This conformance gate and validator are an
initial `capture_link` precondition, not optional presentation metadata.

A source indicator names Gmail, the verified account while retained, capture
time, last-confirmed state, and source availability in text. A successfully
captured source therefore begins with an eligible **Open in Gmail** action.
**Source link unavailable** applies only after later client incompatibility,
account or consent loss, disconnect, or provider rejection makes that retained
action unusable; it is never an initial-capture fallback. The task remains fully
usable in every later unavailable-source state.

### Reviewed Gmail draft boundary

Draft creation is off by default for every Gmail connection. Capture remains
usable when draft permission is absent, denied, revoked, or disabled. When the
owner first invokes **Prepare Gmail draft**, Uredan explains the outcome and
requests `gmail.compose` just in time for that exact account.

Google classifies `gmail.compose` as restricted and describes it as permission
to manage drafts and send email. The consent and Settings copy must state that
provider-side authority accurately. Uredan narrows its own behavior through an
exact endpoint and method allowlist: the adapter exposes only
`POST /gmail/v1/users/me/drafts`. It contains no send, update, get, list,
delete, message-read, archive, mark-read, label, watch, or mailbox-search
operation. Runtime checks cannot be described as narrowing the Google grant.

The narrower `gmail.addons.current.action.compose` capability is not selected
for this outcome. It can create a draft only from a current add-on interaction;
it cannot support preparation from Uredan Task details or matching MCP
semantics. A later add-on-only draft action would be a separate capability.

Before provider mutation, the existing Task details surface shows one editable
review containing:

- the exact connected Gmail account;
- To, Cc, and Bcc recipients;
- subject;
- complete body; and
- whether the draft will be associated with a retained Gmail thread.

For an unlinked task, recipients and body start empty and subject starts from
the task title. For a linked Gmail message, To may start from the
owner-confirmed reply address, Cc and Bcc remain empty, subject uses the
owner-confirmed task title with a normalized reply prefix, and body remains
empty. Task notes, checklist items, labels, dates, attachments, and quoted
message history are never copied automatically. The owner may edit every draft
field before choosing **Create Gmail draft**. Invalid or empty recipient and
subject requirements fail inline without provider work.

The server binds the confirmed account, fields, task version, preview revision,
preview digest, and idempotency key before calling Gmail. A successful provider
acknowledgement stores only the provider draft ID, safe link when validated,
content digest, receipt status, and bounded timestamps; it purges any durable
encrypted command body after the replay window. Raw recipients, subject, body,
tokens, and MIME content never enter logs, telemetry, analytics, or MCP
diagnostics.

Repeating a successful idempotency key returns the existing receipt without a
second provider call. If the provider request times out after it may have
created a draft, the receipt becomes **Creation uncertain** and the same key
never calls Gmail again. The owner receives **Check Gmail drafts** when a safe
link is available. Creating another possible duplicate requires a new explicit
action and warning; retry never silently creates another draft.

Uredan reports only **Draft created** after Gmail acknowledgement. It never
reports sent, delivered, read, replied, synchronized, or completed. Editing,
sending, discarding, or deleting the Gmail draft never changes the Uredan task.

### Application capability and MCP boundary

The current-message trigger receives temporary provider authority that a
browser or MCP caller cannot reproduce safely. This ADR records a narrow
**provider-presentation exemption** for initiating `capture_link` from the
validated Gmail add-on. Browser and MCP inputs must not accept Gmail message
IDs, thread IDs, provider headers, temporary tokens, or raw message metadata as
trusted capture input.

The exemption does not bypass the application boundary. The validated provider
transport maps the immutable Google subject to the owner and calls one
owner-scoped capture use case that owns account-aware backlink validation as a
commit precondition, task creation, exact deduplication, link lifecycle,
entitlement, and receipts. Implementation must model provider transport
explicitly; it must not label a provider invocation as a browser or MCP
principal.

The resulting task, source details, safe backlink, and unlink semantics use the
same versioned browser/MCP application capabilities as other canonical task
sources once the plural-source transition permits them.

Draft preview and creation have no presentation exemption. Browser and MCP
adapters call the same versioned provider-neutral prepare capability with task
read authority plus a new least-privilege external-draft-write application
scope. Both require the same preview revision, digest, explicit confirmation,
idempotency key, exact connection, and provider receipt. OAuth connection and
incremental permission administration retain ADR 0012's account-administration
exemption.

### Retention, disconnect, and deletion

- Capture keeps the task title as Uredan content and a minimal source link while
  the task is active, completed, or recoverably trashed. Completion and movement
  never alter Gmail.
- Disconnect purges credentials, permission state, provider configuration, and
  future-draft recipient metadata, and disables any account-bound Gmail action.
  A retained link keeps only content-free exact identity, Gmail provenance,
  capture time, and **Disconnected account** state until unlink or permanent
  task deletion.
- Reconnecting the same verified Google subject may restore source actions; a
  different subject cannot replace the retained account identity.
- **Remove Gmail link** is an explicit Uredan-only action with the shared Undo
  contract. It never changes Gmail. Removing the link releases future exact
  capture only after the ordinary recoverable-link window ends.
- Permanent task deletion removes its link and eligible unreferenced resource
  identity. Uredan account deletion purges every Gmail credential, transaction,
  receipt body, retained link, and provider identity under the account-deletion
  contract. No remote Gmail message or draft is deleted.

### Accessibility, responsive behavior, and recovery

The Workspace add-on uses Google card widgets and text labels rather than a
custom Gmail visual language. Provider, account, title, placement, recipient
consequence, state, and action remain explicit without hover, provider color,
or an icon-only control. The card contains no custom animation or sound.

On Gmail web and supported Gmail mobile hosts, content stacks in host order and
actions remain touch-operable. Uredan Task details follows the existing 375 px,
200% zoom, 44 px touch-target, keyboard, screen-reader, high-contrast, and
reduced-motion contracts. Google owns host-card focus; Uredan does not claim DOM
focus control inside Gmail. Card replacement retains the current message and
places the outcome at the first meaningful card heading. Settings callbacks,
Task details, and external Uredan links follow Uredan's deterministic focus
contract.

Loading, missing connection, missing permission, empty subject, invalid
metadata, missing or unsafe initial backlink, offline, provider outage, rate
limiting, duplicate capture, later source-link unavailability, revoked
permission, read-only entitlement, uncertain draft, disconnect, and rollback
each keep one scoped explanation and recovery action. A missing or unsafe
backlink before capture leaves the action blocked and commits nothing; it never
uses later-state **Source link unavailable** copy. Local task reading and editing
remain available whenever entitlement permits. Only per-account disconnect
requires a confirmation in this feature; capture, unlink with Undo, cancel, and
draft-form dismissal do not.

### Delivery and rollout boundary

Implementation proceeds in independently reviewable gates:

1. accepted ADR and UX brief;
2. exact inert provider manifest, event verifier, field/scope/endpoint
   allowlists, and deterministic fixtures, absent from the production registry;
3. independently authorized account foundation and default-off connection UI;
4. documented and live-verified provider-supported account-aware link mechanism,
   exact validator, provider-neutral source-link persistence, receipts, and
   add-on capture;
5. separately gated draft preview/create browser and MCP capability;
6. Google OAuth verification, the restricted-scope security assessment required
   for Uredan's server-side handling, privacy and deletion disclosures,
   Marketplace review, and isolated test deployment; and
7. exact-SHA staging proof, provider acknowledgement, owner cohort, cleanup,
   kill-switch rollback, and separately evidenced broader availability.

The platform and each capability have independent default-off flags. Draft
creation can be disabled without disabling capture. Documentation acceptance,
green tests, a deployed add-on, Google verification submission, Marketplace
approval, and production availability are distinct evidence states.

## Rejected alternatives

1. **Mailbox-wide read or mirrored inbox.** Rejected because it requires broad
   durable access, background completeness semantics, another inbox, and
   ongoing Planner review.
2. **Star, label, or watch-based automatic import.** Rejected because a provider
   lifecycle gesture would create or complete Uredan work, import mistakes in
   bulk, and require polling/watch correctness outside this explicit capture.
3. **Forward email into Uredan.** Rejected because it copies bodies and
   attachments, changes the sender/recipient disclosure surface, weakens exact
   account identity, and turns forwarding into an ingestion API.
4. **Browser extension, DOM scraping, paste, or share target as the primary
   integration.** Rejected because it is browser/client-specific, cannot use the
   provider's exact current-message authority consistently, and duplicates the
   accepted add-on action. Ordinary manual Quick Add remains available.
5. **Store message body or quoted history by default.** Rejected because the
   subject and exact source identity are sufficient for capture, while body
   access expands privacy, retention, review, and deletion obligations.
6. **Use `gmail.addons.current.action.compose` for all drafts.** Rejected because
   that temporary provider action cannot create a draft from Uredan Task details
   or MCP. It remains a possible separately accepted add-on-only outcome.
7. **Automatic send or task/provider lifecycle coupling.** Rejected. Gmail send,
   read, archive, label, and draft lifecycle never complete, reopen, move,
   reprioritize, or delete a Uredan task, and Uredan task state never mutates
   Gmail.
8. **Treat `gmail.compose` as a no-send permission.** Rejected because Google's
   current scope description includes sending. Uredan can constrain its adapter
   but cannot narrow or misrepresent the provider grant.

## Consequences

- The frequent Planner journey remains unchanged, while capture becomes an
  explicit action at the email already in view.
- Gmail task capture can launch before message-body access because metadata is
  sufficient for a useful linked task.
- Draft creation has materially higher verification and security cost than
  capture and must ship behind a separate permission and kill switch.
- Provider-side capture requires a trusted provider application transport and a
  recorded browser/MCP presentation exemption.
- Current plural-source persistence and durable receipt work remain hard
  implementation dependencies; this ADR does not authorize a Gmail-specific
  duplicate source-link authority.
- Brand guidance does not change: Gmail uses one provider mark at its provider
  heading and neutral Uredan surfaces elsewhere.
