# Gmail explicit message capture and reviewed draft handoff UX impact

Status: accepted provider UX contract and implementation gate

Last reviewed: 2026-09-02

Decision:
[ADR 0048](../adr/0048-gmail-explicit-message-capture-and-reviewed-draft-handoff.md)
and its accepted alpha implementation amendment,
[ADR 0050](../adr/0050-alpha-gmail-apps-script-capture-and-source-links.md)

## User outcome and frequency

An authenticated Uredan owner can deliberately turn the Gmail message already
in view into one linked canonical task, then later prepare one fully reviewed
Gmail-owned draft from a task without Uredan sending email.

Capture is occasional but may occur several times in a workday. Account setup,
permission review, reconnect, and disconnect are infrequent. Draft preparation
is an intentional outbound action, never a recurring planning step.

Success means:

- Gmail account administration remains in **Settings -> Integrations** and is
  separate from Google sign-in and Google Calendar;
- the selected current message is captured from Gmail without mailbox browsing
  or a Uredan integration inbox;
- the owner reviews an editable title and canonical placement before one atomic
  task-and-link commit;
- a repeated exact capture resolves to the existing task;
- a draft shows the exact account, recipients, subject, and body before Gmail
  creates it;
- Gmail remains the only editing and sending surface; and
- ordinary Planner work gains zero recurring steps.

The target is Uredan's single human owner. Gmail, Calendar, and Uredan task
identities remain separate even when their presentation labels contain the
same Google email address.

## Existing journey and regression surface

The repository now contains the default-off Gmail connection, reviewed-draft,
provider contract, Settings, provider ingress, atomic capture transaction,
source presentation, browser/MCP lifecycle capabilities, and checked-in Apps
Script add-on source. The add-on is not thereby deployed or published, and the
current candidate still requires exact-SHA staged and provider conformance.
This brief extends existing journeys instead of replacing Gmail behavior:

- [Settings composition](../../apps/app/src/app/settings/settings-client.tsx)
  renders GitHub and Google Calendar on the canonical Integrations route.
- [Calendar integrations](../../apps/app/src/app/settings/calendar-integrations-section.tsx)
  establish independently authorized account sections, reconnect, disconnect,
  scoped errors, and retained read-only state.
- [Provider-neutral setup research](./integrations-setup-flow-ux.md) fixes
  **Connect -> provider consent -> only genuinely ambiguous resources -> done**
  and deterministic callback focus.
- [Available work](../../packages/ui/src/components/available-work-panel.tsx)
  establishes atomic **Add**, deterministic **Add to...**, duplicate suppression,
  keyboard/touch alternatives, and failure rollback.
- [Quick Add](../../packages/ui/src/components/quick-add-panel.tsx) owns ordinary
  manual capture and canonical placement.
- [Task details](../../packages/ui/src/components/task-details-dialog.tsx) and
  [task cards](../../packages/ui/src/components/task-card.tsx) are the existing
  task context and compact-provenance surfaces.
- [Calendar whole-journey tests](../../apps/app/e2e/calendar-integrations.spec.ts),
  [Quick Add tests](../../apps/app/e2e/planner/braindump-and-quick-add.spec.ts),
  and
  [task-details tests](../../apps/app/e2e/planner/menus-selection-and-details.spec.ts)
  define adjacent regression behavior.

With a Gmail message already open, today's manual path is at least: select or
copy the subject, switch to Uredan, invoke Quick Add, paste/edit, and submit.
It has no exact source link. The accepted path is:

- when the add-on is closed: open Uredan add-on -> review -> **Add**;
- when it is already open: review -> **Add**; or
- for non-default placement: review -> **Add to...** -> choose one canonical
  destination.

Editing the suggested title is optional. Provider rendering and consent are not
counted as Uredan decisions. Ordinary Planner entry, review, completion, and
movement are unchanged.

From existing Task details, today's manual draft path requires switching to the
correct Gmail account, starting a draft, and copying each desired task field.
The accepted invoked path is **Prepare Gmail draft -> review/edit exact fields
-> Create Gmail draft**. Choosing an account is one additional bounded decision
only when no safe account can be inferred. Gmail then owns editing and sending.

The adjacent regression surface is Settings route order and account focus;
Google Calendar identity and permissions; Quick Add title/placement semantics;
Available work Add/Add to/dedupe; task details and source indicators; Planner,
Tasks, Braindump, completion, Trash/restore, permanent deletion, account
deletion, offline work, read-only entitlement, MCP scopes, and privacy-safe
telemetry.

### Access limitations

Research used the public repository, stories, tests, accepted Uredan research,
Google's public developer documentation, Todoist/Akiflow public first-party
help, and one isolated synthetic Gmail web probe. The 2026-09-02 probe exercised
an unpublished Apps Script test add-on and live OAuth consent with one tester;
it did not exercise Uredan capture, an HTTP add-on deployment, Gmail mobile,
provider-host screen-reader behavior, a Todoist account, or an Akiflow account.
No real mailbox content was inspected. Physical-device, accepted-scope,
runtime, exact-validator, and complete capture evidence remain explicit gates.

## Current pattern evidence

All external sources below were revalidated on 2026-08-30.

### Live provider evidence: Gmail web

On 2026-09-02, an isolated tester-only Google Cloud project and unpublished
Apps Script Google Workspace add-on exercised one invented self-addressed Gmail
message. The add-on used the temporary current-message access token with
`GmailApp.setCurrentMessageAccessToken`, resolved only that message with
`GmailApp.getMessageById`, and called `message.getThread().getPermalink()`.
The returned provider URL opened `mail.google.com`, contained an explicit Gmail
account slot, and reopened the same synthetic thread. The raw URL, message and
thread identifiers, OAuth client data, tokens, project number, and deployment
identifier were not retained in repository evidence.

ADR 0050 accepts this staged-web mechanism for the alpha and accepts
`gmail.addons.current.message.readonly` only for the Apps Script runtime's exact
current-message resolution and provider-generated permalink. The accepted
validator requires HTTPS `mail.google.com`, an explicit non-negative account
slot, `view=pt`, the exact current thread ID, and only the observed bounded query
keys. No provider-neutral task capture ran and no supported iOS or Android host
was exercised, so those remain implementation and release evidence rather than
claims inferred from the probe. Ordinary Planner journeys retain a zero-step
delta.

### Google Workspace and Gmail

- [Extend the message UI](https://developers.google.com/workspace/add-ons/gmail/extending-message-ui)
  says the contextual trigger runs for the currently open message while the
  add-on is active and supplies the message ID and temporary access token. It
  also warns that the current-message readonly scope can expose other messages
  in the thread. This supports one explicit current-message action and rejects
  thread-wide access.
- [Workspace add-on scopes](https://developers.google.com/workspace/add-ons/concepts/workspace-scopes)
  distinguishes temporary current-message metadata, user-interaction content,
  thread content, mailbox-wide readonly access, and add-on compose actions. The
  metadata scope does not read message content; mailbox readonly is broad and
  restricted.
- [HTTP add-on runtimes](https://developers.google.com/workspace/add-ons/guides/alternate-runtimes)
  require HTTPS JSON endpoints, expose system and user ID tokens, provide a
  temporary message token, and require checking the currently authorized scopes
  because users may grant granular subsets. This supports an exact validated
  provider transport rather than a trusted browser payload.
- [Gmail scope classification](https://developers.google.com/workspace/gmail/api/auth/scopes)
  classifies `gmail.compose` as restricted and describes it as managing drafts
  and sending email. Server-side endpoint allowlisting can constrain Uredan's
  behavior but cannot justify no-send provider consent copy.
- [Message metadata retrieval](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/get)
  supports `format=METADATA` plus a repeated `metadataHeaders` allowlist. With
  the add-on's temporary current-message token, that is sufficient for the
  accepted `Subject`, `Reply-To`, `From`, `Message-ID`, and `References`
  projection without reading a body or following the thread.
- [Draft create](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.drafts/create)
  defines one provider operation that creates a `DRAFT`. It does not define an
  application idempotency key, so an ambiguous timeout cannot be retried
  automatically.
- [Add-on compose actions](https://developers.google.com/workspace/add-ons/gmail/compose)
  can open a prefilled draft from the current Gmail add-on interaction using a
  narrower temporary scope. That is useful evidence but cannot fulfill Uredan
  Task-details and MCP preparation.
- [Marketplace review](https://developers.google.com/workspace/marketplace/about-app-review)
  keeps OAuth verification, functional readiness, accurate listing, privacy,
  and approval distinct from local implementation.

### Current product comparisons

| Product | Current first-party evidence                                                                                                                                                                                                                                                                                                                                                                                    | Applicable lesson                                                                                                             | Rejected behavior                                                                                                                                                                                  |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Todoist | [Todoist for Gmail](https://www.todoist.com/help/todoist/integrations/use-gmail-with-todoist-YMVdMcAx) keeps a Workspace add-on on Gmail web and supported mobile apps. From the current email, the person opens the side-panel add-on, may edit task name and task properties, and chooses Add task. Its task link reopens Gmail only for that user and may fall back to a browser rather than the mobile app. | Keep capture at the selected message, make title and destination reviewable, and treat backlinks as account/client-dependent. | Todoist also offers browser-extension affordances and broader task properties. Uredan does not add DOM/browser authority or duplicate Quick Add fields to the card.                                |
| Akiflow | [Akiflow Gmail help](https://product.akiflow.com/help/articles/0294053-gmail) connects accounts in Settings, then imports starred or labelled messages, opens the source email from the task, and supports per-account client preference. Removing the star or label automatically completes the Akiflow task.                                                                                                  | Preserve independent accounts, visible provenance, and a useful source return when validated.                                 | Star/label watchers, automatic import, work/personal classification, bulk cleanup, and provider-to-task completion coupling conflict with Uredan's explicit capture and local lifecycle authority. |

Both products prove demand for message-to-task capture and source return. They
do not justify mailbox mirroring or lifecycle coupling. Todoist's selected-item
Workspace add-on is the closer insertion pattern; Akiflow is useful negative
evidence for background import and automatic completion.

## Options and rejected alternatives

1. **Current-message Workspace add-on with explicit Add/Add to.** Selected. It
   acts on the message already in view, uses temporary provider authority,
   supports Gmail web/mobile host surfaces, and adds no Uredan destination or
   recurring Planner step.
2. **Owner-selected Gmail label, star, or watch.** Rejected. It needs background
   observation, imports mistakes in batches, creates a second inbox, and
   encourages provider lifecycle coupling.
3. **Forward to a Uredan address.** Rejected. Forwarding copies bodies,
   signatures, quoted history, and attachments; weakens exact account identity;
   and introduces an ingestion/security surface.
4. **Uredan paste, share target, or browser extension.** Retained only as
   ordinary manual capture, not the integration. It loses provider identity or
   depends on client DOM/extension authority and duplicates the accepted add-on
   action.
5. **Mailbox-wide Gmail API crawler.** Rejected. It requires broad restricted
   authority, completeness/cursor/watch behavior, retention, and an integration
   inbox that the outcome does not need.
6. **Store body or excerpt by default.** Rejected. The subject plus exact source
   identity creates a useful task. Google's body scope exposes the current
   message content, not only a user-selected excerpt, so it is not justified in
   v1.
7. **Create drafts only from the Gmail add-on.** Rejected for this outcome. The
   narrower temporary compose action cannot prepare a draft from Uredan Task
   details or an MCP client.
8. **Create and send from Uredan.** Rejected. Sending is irreversible external
   distribution with recipients and content consequences. Gmail remains the
   editing and sending surface.

## Recommended integration and before/after steps

### Setup and account placement

Gmail appears once under **Capture** on `/settings/integrations`. The provider
summary says: **Turn the email in view into a linked task. Uredan reads only
current-message metadata while the add-on is running. Draft creation is a
separate permission.**

First setup follows **Connect Gmail -> Google account choice and consent ->
done**. There is no resource-selection step because the message is selected in
Gmail at action time. A later account repeats **Add another account**. Uredan
does not ask whether an account is work or personal, reuse Calendar credentials,
or make one account globally active.

The account section separates **Current-message capture** and **Gmail draft
creation**. Capture may be connected while drafts remain **Not enabled**.
**Enable draft creation** explains Google's exact restricted permission before
handoff. Denial or revocation changes only the draft capability.

### Capture card

When the add-on is opened on a supported Gmail message, one card presents:

1. **Add to Uredan** heading and verified Gmail account label.
2. Editable **Task title**, initialized from the bounded message subject or
   **Email follow-up** when empty.
3. **Placement**, defaulting to Braindump, with **Add to...** for another
   canonical destination.
4. Optional informational **Future reply to _address_** when one normalized
   Reply-To/From address is valid. The text makes clear that the address will be
   retained only with this source for later reviewed draft preparation.
5. Primary **Add** and secondary **Add to...** actions.

The card does not display or copy body, snippet, quoted history, attachments,
labels, arbitrary headers, complete recipient lists, task notes, due date,
priority, status, or labels. Those remain ordinary task controls after capture.
Both capture actions stay blocked until the provider adapter has recomputed the
current-message projection and provider-generated permalink, and the server has
applied ADR 0050's exact staged-web validator for the verified account and exact
current thread. A failed backlink precondition shows one scoped
retry explanation and commits no task, link, or receipt; the integration never
falls back to an unlinked task. Ordinary manual Quick Add remains available as
its separate workflow.

Successful capture replaces the form with **Added to Uredan** and an available
**Open task** action. Its linked source starts with an eligible **Open in Gmail**
action because backlink validation was part of the atomic commit. Repeating the
exact message shows **Already added** and the same task action. Cancel is closing
the provider card; it creates nothing. Changing messages while the add-on
remains open discards unsubmitted edits and renders the newly selected message,
because Google owns that context switch.

### Source presentation

Compact task presentation names **Gmail** in text and may use the existing
provider-neutral source indicator. Task details show Gmail, the retained
account label or **Disconnected account**, capture time, **Last confirmed at
capture**, source availability, and **Open in Gmail** while the retained,
validated account-aware link is usable in that client. **Source link
unavailable** is reserved for later client incompatibility, account or consent
loss, disconnect, or provider rejection. It never describes a newly captured
source and never authorizes capture without a backlink.

Source state never uses **Synced** or **Up to date**. A changed/deleted message,
continued thread, read/unread transition, archive, label, or Gmail draft state
does not change the task. **Remove Gmail link** is Uredan-only, retains the task,
uses the shared Undo behavior, and never mutates Gmail.

### Draft preparation

**Prepare Gmail draft** appears in existing Task details when at least one Gmail
account is connected. If no account has draft creation enabled, invocation
first shows the exact permission consequence and starts the account-scoped
provider handoff. It expands an inline review region; it does not open a nested
modal.

The region contains labelled, editable account, To, Cc, Bcc, subject, and body
fields. A linked source may propose its exact Gmail account, confirmed reply
address, normalized reply subject, and thread association. An unlinked task may
propose the sole enabled account and task title as subject. In both cases body,
Cc, and Bcc start empty, task notes/checklists are not copied, and every field
remains editable.

When several enabled accounts exist and the task has no exact Gmail source, no
account is guessed; the owner chooses one. **Create Gmail draft** is enabled
only after the server-backed preview has an exact account, valid recipients,
subject, body representation, task version, preview revision, and digest.
When connected accounts mix compose-ready and healthy base-only grants, the
same chooser includes both. Selecting a compose-ready account continues into
review; selecting a base-only account first shows the exact restricted-scope
consequence and starts the just-in-time handoff for that account. A ready
account must not hide another connected account from this explicit choice.
For a linked source, the source account remains the default and thread
association is available only through that exact account. Choosing another
account is an explicit new-message draft and drops thread association after a
plain-language warning; Uredan never substitutes accounts silently.

After acknowledgement, show **Draft created in Gmail** and an available **Open
draft** action. Uredan does not keep the edit form as a second mail composer.
On an ambiguous timeout, show **We could not confirm whether Gmail created the
draft** and never call Gmail again for that idempotency key. A new possible
duplicate requires a separately confirmed action after checking Gmail.

## State, responsive, accessibility, and data contract

### State and recovery matrix

| State or edge                 | Gmail card / Uredan presentation                                                                                     | Recovery and authority                                                                                          |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| No mapped Gmail connection    | Explain that this Google account is not connected to Uredan; one Connect Uredan link.                                | One-use handoff maps verified subject after Uredan authentication; email alone grants nothing.                  |
| Loading current message       | Stable card heading and bounded progress text; no stale prior title.                                                 | Keep Gmail message context; retry once the host supplies valid authority.                                       |
| Empty subject                 | Editable **Email follow-up** title.                                                                                  | Add remains blocked if the edited title is invalid/empty or the safe-backlink precondition is not met.          |
| Missing metadata permission   | Name current-message metadata and why it is needed.                                                                  | Provider-owned granular permission prompt; do not request body/thread/mailbox access.                           |
| Body permission absent        | No body/excerpt field or warning.                                                                                    | This is the accepted v1 state, not degradation.                                                                 |
| Safe backlink unavailable     | Keep title/placement and explain that Uredan cannot safely link this exact message/account; Add/Add to stay blocked. | Retry validation; no task/link/receipt commit and no implicit unlinked fallback.                                |
| Connected capture             | Editable title, placement, Add/Add to after safe backlink validation.                                                | One atomic server-authoritative task/link/backlink commit.                                                      |
| Duplicate/replayed capture    | **Already added**, existing task action, no error styling.                                                           | Return retained receipt; no second write.                                                                       |
| Offline/provider unavailable  | Keep the current card/context and one retry explanation.                                                             | No queued provider capture; local Uredan tasks remain usable.                                                   |
| Read-only Uredan              | Show source context but disable task and draft mutation with the entitlement explanation.                            | Safe account disconnect and local reading remain available.                                                     |
| Later source unavailable      | A previously captured task and provenance remain; **Source link unavailable** replaces its source action.            | Applies only after client/account/disconnect/access loss; local task lifecycle and optional unlink remain.      |
| Draft not enabled             | Task action explains the exact incremental permission.                                                               | Enable for that account only; cancellation preserves capture.                                                   |
| Wrong/revoked draft account   | Preserve form without submitting and name the affected account.                                                      | Reconnect/choose another enabled account; never substitute silently.                                            |
| Creating draft                | Lock the bound preview revision and initiating action; keep exact reviewed fields visible.                           | Repeated activation uses the same idempotency key.                                                              |
| Draft acknowledged            | **Draft created in Gmail** and safe provider action when available.                                                  | Gmail owns later edit/send/delete; task stays unchanged.                                                        |
| Draft creation uncertain      | Do not claim failure or success and do not retry the provider call.                                                  | Check Gmail drafts; creating another is a new warned action.                                                    |
| Validation/provider rejection | Keep fields and focus at the first invalid field or scoped retry.                                                    | No optimistic success; same confirmed preview may retry only when no ambiguous create occurred.                 |
| Disconnect                    | Named confirmation explains credentials/configuration removed and tasks/links retained without live source access.   | Cancel returns focus; cleanup failure retains the account; success follows shared deterministic focus fallback. |
| Unlink / task Trash           | Unlink uses Undo; recoverable Trash retains link.                                                                    | No Gmail mutation; permanent task deletion makes unreferenced source identity eligible for purge.               |

### Responsive and input behavior

- Gmail uses provider-owned card widgets. On web, actions follow the side-panel
  order; on supported mobile hosts they stack in the host surface. Uredan does
  not reproduce Gmail chrome or override provider focus.
- Card actions and fields have visible text labels, semantic order, and no
  color-only or icon-only meaning. Sender/recipient/account strings wrap or are
  safely elided with their full accessible value; raw addresses never become
  decorative avatars.
- At 375 px and 200% zoom, Task-details draft fields stack in the order account,
  To, Cc, Bcc, subject, body, consequence, actions. There is no horizontal
  recipient table or fixed-width preview.
- Touch targets retain 44 x 44 px. Keyboard order follows labels and document
  order. **Create Gmail draft** follows the last editable field; cancel returns
  to **Prepare Gmail draft**. Provider-return focus follows the accepted account
  setup contract.
- Screen-reader and high-contrast output names provider, account, source state,
  permission consequence, recipients, and action in text. Gmail/provider color
  never communicates identity, health, or send state.
- Reduced motion makes disclosure and outcome changes immediate. Neither host
  adds a Uredan animation, sound, celebration, or looping healthy indicator.

### Brand and shared-component gate

The current [brand guide](../design/brand-guidelines.md),
[product UI guide](../design/product-ui-guidelines.md), and provider-neutral
setup prototype were revalidated for this contract. No brand change is needed.
Future Uredan UI retains the existing Stone-neutral surfaces, Figtree type,
radius policy, icon family, spacing, focus treatment, light/dark behavior, and
semantic state tokens. Gmail's provider mark may appear once at the provider
heading; it is not an account avatar, task-card decoration, health color, or
draft status. This feature adds no token, typeface, radius, icon family,
gradient, provider-colored surface, or provider-colored success/error system.
The Google-hosted card uses Google's required card components rather than
imitating either product's visual language.

Before production UI, reusable integration account/state behavior is modelled
in `@uredan/ui`. A component used in a second production location becomes a
public shared primitive in that change, with colocated Storybook interaction
and accessibility coverage for its meaningful responsive, focus, loading,
disabled, error, and reduced-motion states. The existing
`IntegrationsSetupFlowPrototype` remains research evidence and does not itself
authorize or substitute for production primitives.

### Data and privacy contract

The Apps Script capture transport validates the Google identity-token issuer,
lifetime, exact environment Apps Script OAuth client audience, verified subject,
host context, authorized scope, and temporary current-message authority. The
server derives the Uredan owner from the verified account mapping. Provider
tokens and card parameters never supply an owner ID.

The retained capture projection is the exact account/resource identity,
message/thread IDs, owner-confirmed task title, validated account-aware Gmail
backlink, optional owner-confirmed reply address and required reply headers,
capture time, source state, and receipt. The provider adapter constructs that
backlink from verified account and current-message context only after the
provider-supported mechanism and exact validator have been documented and
live-verified against the staged Gmail hosts. This brief does not invent its URL
shape. Event-supplied URLs, unreviewed redirects, guessed mailbox-index URLs,
and client-provided account selectors are rejected before the atomic commit.
Body, snippet, arbitrary headers, original recipients, attachments, labels, and
raw events are excluded. After disconnect, recipient metadata, the account
label, and account-bound source-action eligibility are purged while content-free
exact identity and disconnected provenance may remain with a live/recoverable
task link.

Draft commands bind exact reviewed fields in an encrypted, bounded replay
record. Successful or terminal cleanup removes raw recipients, subject, body,
and MIME content, retaining only a digest, provider draft ID, status, and
timestamps needed for idempotency and recovery. No task notes, message body,
recipient, OAuth token, raw event, MIME body, or provider exception enters
telemetry, analytics, logs, error copy, or MCP diagnostics.

### Browser, MCP, and provider parity

The Gmail card is the only transport allowed to initiate current-message
capture because only it receives Google's temporary message authority. ADR 0048
records that narrow provider-presentation exemption. Browser and MCP clients
cannot submit message/thread IDs or copied provider metadata as trusted capture
input. The provider transport still calls one owner-scoped application use case
for account-aware backlink validation as a commit precondition, entitlement,
task creation, exact dedupe, link lifecycle, and receipts.

Task/source reading and unlinking remain shared versioned browser/MCP semantics.
Draft preview and creation also require full browser/MCP parity through one
provider-neutral application capability and a dedicated external-draft-write
scope. Both transports submit the same task reference, connection, preview
revision/digest, reviewed fields, explicit confirmation, and idempotency key.
OAuth connection and permission administration are exempt account
administration, not task or draft capability exemptions.

## Verification plan

### Contract and pure provider tests

- Exact manifest fixture proves capture metadata scope separately from draft
  scope and rejects body/thread/mailbox/read-write/send scope widening.
- HTTP event verifier covers valid/invalid Google system token, user token,
  issuer, audience, subject, email verification, deployment identity, Gmail
  host context, bounded shape, granular authorized scopes, and temporary-token
  non-retention.
- Metadata request compiler fixes `format=METADATA`, the current message ID, and
  exactly `Subject`, `Reply-To`, `From`, `Message-ID`, and `References`; the
  projector bounds title, reply address, IDs, and references while bodies,
  snippets, attachments, arbitrary headers, thread follow-up, and raw payloads
  remain structurally inaccessible.
- Provider conformance uses the live-verified staged-web Apps Script permalink
  mechanism. Validator fixtures encode ADR 0050's exact host, account-slot
  path, query-key allowlist, `view=pt`, and current-thread binding, and reject
  arbitrary event URLs, account substitution, duplicate or extra query keys,
  malformed encoding, nested URLs, fragments, ports, credentials, and unsafe
  schemes. Physical mobile behavior remains a separate evidence gate.
- Draft adapter exposes only `users.drafts.create`; architecture and request
  tests reject send, update, get, list, delete, message, label, watch, and
  mailbox endpoints.

### Application, persistence, and parity

- Zero/one/many account, duplicate subject, wrong-account reconnect, partial
  permission, revoke, disconnect, cleanup, and owner-isolation tests.
- Exact repeated message capture, two messages in one thread, concurrent Add,
  response loss, receipt replay, task/link/backlink atomicity, missing or unsafe
  backlink no-commit behavior, Trash/restore, unlink Undo, permanent delete,
  later client/account/disconnect/access loss, and disconnected-source tests.
- Draft preview revision/digest, recipient validation, no automatic task-note
  copy, permission denial, acknowledgement, same-key replay, pre-call retry,
  timeout-after-create uncertainty, explicit possible-duplicate action, and no
  task/provider lifecycle coupling tests.
- Capability registry proves provider-presentation exemption only for capture;
  browser/MCP schemas, scopes, results, errors, and receipts match for draft
  preparation and source actions.

### Interaction and whole journey

- Workspace card contract snapshots for loading, connect, empty subject,
  permission, initial backlink failure, connected, duplicate, offline,
  read-only, success, and later source-unavailable states on web and supported
  mobile host schemas.
- Settings Storybook interaction/accessibility coverage for zero/one/many
  accounts, independent capture/draft permissions, wrong account, revoked,
  disconnect, 375 px, 200% zoom, keyboard, screen reader, high contrast, and
  reduced motion.
- Task-details stories cover linked/unlinked tasks, one/many accounts, a mixed
  compose-ready/base-only chooser and just-in-time handoff, long recipients,
  invalid fields, creating, acknowledged, uncertain, revoked, offline,
  read-only, cancel/focus return, 375 px, and reduced motion.
- End-to-end coverage proves Settings connection focus, current-message capture
  to Braindump and Add to only with a validated backlink, unsafe/missing-link
  no-commit behavior, exact duplicate resolution, visible provenance, later
  source loss, unlink, local task lifecycle independence, and browser/MCP draft
  parity without a send endpoint.
- Re-run existing Calendar, Available work, Quick Add, task details, Planner,
  Tasks, Trash/restore, offline, read-only, account-deletion, and MCP regression
  suites.

### Provider and release evidence

- Validate Gmail web plus supported iOS/Android host cards with isolated
  synthetic accounts; document unsupported tablet/client behavior rather than
  guessing it.
- Verify the actual Google consent wording, granular-scope recovery, account
  identity, Marketplace listing, privacy/deletion disclosures, backlink/deep
  link behavior, and ambiguous draft timeout against the staged deployment.
- Record local/CI checks, exact deployed SHA, Google OAuth verification,
  the restricted-scope security assessment required for server-side handling,
  Marketplace review, add-on availability, owner-cohort smoke, provider draft
  acknowledgement, telemetry redaction, cleanup, and kill-switch rollback as
  separate facts.
