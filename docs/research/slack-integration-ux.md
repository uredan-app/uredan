# Slack messaging integration UX impact

Status: accepted product direction and implementation gate

Last reviewed: 2026-08-30

Decision: [ADR 0049](../adr/0049-slack-message-capture-and-reviewed-posting.md)

## User outcome and frequency

An authenticated Uredan owner can turn the one Slack message already in front
of them into one linked canonical task without copying it, changing their
ordinary Planner routine, or granting access to ambient conversation history.
Message capture may be frequent during a workday. Installing or reconnecting a
workspace is occasional account administration. Preparing and publishing a
Slack reply or task-link post is an optional, separately enabled action.

Success means:

- Slack is Uredan's first messaging provider and appears once under
  **Settings -> Integrations -> Capture**;
- **Add to Uredan** is a message shortcut on the exact selected message;
- the shortcut opens one private, editable confirmation modal and never creates
  a task merely because the shortcut was opened;
- the standard capture creates one linked task only after the invoking Slack
  user is bound to their own Uredan owner and submits the modal;
- the initial grant uses Slack's `commands` scope and no channel, group, direct
  message, or multi-person direct-message history scope;
- ordinary Uredan capture, planning, completion, navigation, and offline work
  gain zero required steps;
- later app-mention observation, reviewed posting, and paid-workspace Slack
  Lists are independent capabilities rather than one Slack sync switch; and
- browser, provider, and MCP adapters share owner-scoped application semantics
  without accepting a raw Slack payload or arbitrary provider identity as
  authority.

## Existing journey and regression surface

The current authenticated Settings route exposes Google Calendar and GitHub
connections. Calendar demonstrates repeated provider accounts and scoped
recovery. GitHub demonstrates explicit source-to-task capture, deterministic
destinations, durable provenance, and Uredan-owned task lifecycle. The current
Available work component and task-origin projections are still GitHub/Calendar
specific; there is no Slack manifest, connection model, route, UI, task source,
or provider credential.

Without an integration, the owner must copy message text, switch to Uredan,
open or focus a task composer, paste and edit, submit, then return to Slack. The
copy loses exact message identity and a validated backlink. The accepted path
is **message menu -> Add to Uredan -> review and submit**. The modal defaults to
Braindump and may expose the existing deterministic destination choices in the
same submission. It adds no recurring Planner step and does not create an
Available work inbox for Slack messages.

The current journey was revalidated on 2026-08-30 against Settings controllers,
the provider-neutral setup prototype, Available work, task-origin/task-detail
components, application capability contracts, and focused tests and stories.
This decision-only slice did not run a live Uredan/Slack installation or alter
the product. An authenticated Slack workspace, administrator approval flow,
Slack Connect pair, physical mobile client, and live screen-reader pass were
not available. The later implementation and release slices must therefore
provide those results rather than inheriting them from this research.

### Before and after steps

| Journey                                   | Before                                                                  | Accepted Slack path                                                                                                       | Standard-flow delta                                                |
| ----------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Ordinary Uredan task work                 | Existing Planner, Braindump, Tasks, Quick Add, and task-details actions | Unchanged                                                                                                                 | 0                                                                  |
| First workspace setup                     | No Slack connection                                                     | Settings -> Integrations -> Capture -> Connect Slack -> Slack consent/admin approval -> done                              | New occasional setup; one Uredan action plus provider handoff      |
| First invocation by an unbound Slack user | No safe mapping to a Uredan owner                                       | Message shortcut -> private Connect Uredan modal -> authenticated browser handoff -> return and invoke the shortcut again | One-time authorization and explicit reinvocation                   |
| Normal selected-message capture           | Copy -> switch app -> focus composer -> paste/edit -> submit -> return  | Message menu -> Add to Uredan -> edit destination/title -> submit                                                         | Two Slack actions after opening the message menu; no app switch    |
| Duplicate selected-message capture        | Manual duplicate is possible                                            | Submit returns the existing active linked task in a private result                                                        | No duplicate task                                                  |
| Prepare and publish a post                | Not available                                                           | Open a Uredan-held draft -> review exact workspace/channel/thread/text -> confirm                                         | New intentional actions only when publishing is separately enabled |

Adjacent regressions are Settings route order and account focus; Calendar and
GitHub connection recovery; ordinary Quick Add; Planner/Braindump/Tasks layout;
task creation, placement, provenance, unlink, completion, Trash, restore and
permanent delete; account deletion; offline and read-only behavior;
browser/MCP scope isolation; provider kill switches; and privacy-safe telemetry.

## Current pattern evidence

All sources below were reviewed on 2026-08-30.

### Slack platform evidence

- [Slack shortcuts](https://docs.slack.dev/interactivity/implementing-shortcuts/)
  distinguishes global and message shortcuts, identifies selected-message task
  creation as a message-shortcut use case, requires `commands`, includes message
  and channel context, requires acknowledgment within three seconds, and
  recommends a confirmation modal. Its current limitation says a shortcut
  response initiated from a threaded message cannot publish back to that
  thread; a later reviewed-post implementation must revalidate its separate Web
  API behavior and never silently change the target.
- [Slack request verification](https://docs.slack.dev/authentication/verifying-requests-from-slack/)
  requires HMAC-SHA256 verification over the untouched raw body and recommends
  rejecting timestamps more than five minutes from local time.
- [Slack OAuth installation](https://docs.slack.dev/authentication/installing-with-oauth/)
  exposes workspace/team, Enterprise where present, and authorizing-user
  identities separately, supports optional scopes, and documents that added
  scopes are cumulative rather than removable from an existing token.
- [`chat.getPermalink`](https://docs.slack.dev/reference/methods/chat.getPermalink/)
  converts an exact channel ID and message timestamp into a provider-returned
  permalink, including threaded-message form, without an additional OAuth
  scope. It still requires a valid token and provider access and may fail.
- [`app_mention`](https://docs.slack.dev/reference/events/app_mention/) requires
  `app_mentions:read`, delivers only explicit mentions in conversations the app
  can join, and does not include direct-message traffic.
- [`chat.postMessage`](https://docs.slack.dev/reference/methods/chat.postMessage/)
  requires `chat:write`, accepts an explicit channel and optional parent
  `thread_ts`, returns a Slack channel/message timestamp on success, and
  requires the app to have access to private conversations. Posting to every
  public channel would require the broader `chat:write.public` scope.
- [`slackLists.items.create`](https://docs.slack.dev/reference/methods/slackLists.items.create/)
  requires `lists:write` and is available only in paid Slack workspaces.
- [Slack app distribution](https://docs.slack.dev/app-management/distribution/)
  distinguishes an unlisted pilot from Marketplace review and documents
  administrator approval and installation restrictions.

#### Slack access limitations

The public Slack documentation was available as text. No authenticated app
configuration, real interaction payload, Enterprise Grid installation, Slack
Connect mapping, Marketplace submission, or live desktop/mobile behavior was
inspected.

### Comparable product evidence

- [Todoist for Slack](https://www.todoist.com/help/todoist/integrations/use-slack-with-todoist-rKrMho),
  whose public article was updated 2026-08-24, puts **Add a task** in a selected
  message's three-dot menu, opens an editable task form, connects individual
  Todoist accounts, and keeps the confirmation private to the invoking user.
- [Akiflow for Slack](https://product.akiflow.com/en/help/articles/5772525-slack)
  offers a selected-message **Create a task** shortcut and a link back to the
  source. Its automatic import of saved messages is deliberately rejected for
  Uredan because saving a message is not explicit task intent.
- [Sunsama for Slack](https://help.sunsama.com/docs/integrations/slack/)
  converts a selected message through Slack's message menu into an editable
  task and separately lets a user edit outbound content and choose its target
  channel. Its broader bot mentions, ritual posting, focus-status mutation, and
  notification control are not part of Uredan. The documented private-channel
  posting flow requires the bot to be invited first.

#### Comparable-product access limitations

These were public help pages rather than authenticated product sessions. The
Akiflow FAQ answers were not expanded in the accessible page, and the articles
did not permit a reliable keyboard, touch, high-contrast, screen-reader, admin,
or error-state inspection. Their value is the selected-message insertion point
and explicit edit/submit pattern, not evidence for Uredan's accessibility or
security implementation.

## Options and rejected alternatives

1. **Message shortcut on the selected message.** Selected. It carries exact
   message context, matches the owner's task intent, works from the message
   already in view, and needs no ambient history scope.
2. **Direct `@Uredan` mention.** Deferred to an independently enabled
   capability. A mention can be useful but is more public, requires app event
   permission and channel membership, and does not identify which linked owner
   should receive a coworker's mention safely.
3. **Global shortcut or slash command.** Rejected for message capture because
   it does not carry the selected source message and would require copying or
   selecting context again.
4. **Channel/DM Events API history, search, saved-message monitoring, or
   workspace mirroring.** Rejected because it expands private-data access and
   retention, treats communication as task intent, and creates a second inbox.
5. **Uredan-side paste, share, or forwarded-message parser.** Retained only as
   ordinary manual capture, not the Slack integration. It loses provider-proven
   identity and adds app switching.
6. **Post automatically when a task is created, completed, or changed.**
   Rejected because task lifecycle is Uredan-owned and provider mutation needs
   a separate draft, permission, target preview, and confirmation.
7. **Create or synchronize a Slack List item in the first release.** Deferred
   to #410 because Lists are paid-workspace-only and introduce a second external
   lifecycle and field-authority contract.

## Recommended integration and before/after steps

### Settings, installation, and individual authorization

Render Slack once under **Settings -> Integrations -> Capture** with the copy
**Turn selected Slack messages into tasks. Uredan reads a message only when you
choose Add to Uredan.** Do not add a top-level destination, onboarding prompt,
Planner command, permanent rail, communication inbox, or recurring planning
step.

A Slack workspace installation and a person's Uredan authorization are
different records and actions:

- the installation belongs to the Slack app plus an Enterprise organization
  when present and a workspace; it owns the encrypted bot credential, granted
  bot scopes, app/bot identity, installation health, and uninstall state;
- a user binding joins that installation's immutable Slack user ID to one
  server-authenticated Uredan owner; one Uredan owner may bind zero, one, or
  many Slack workspace/user pairs;
- installing the app never maps every workspace member to the installer and
  never authorizes coworkers to read or mutate the installer's tasks; and
- disconnecting one Uredan binding does not silently uninstall the app for
  other workspace members. Workspace uninstall and Uredan-account deletion are
  separately handled destructive boundaries.

If the app is already installed but the invoking Slack user has no binding,
acknowledge the shortcut and open a private modal with **Connect Uredan**. The
owner completes an expiring, session-bound browser handoff, receives a clear
success or failure result, returns to Slack, and invokes the shortcut again.
Do not persist message content while the Slack user is unbound and do not keep
the original interaction pending across authentication.

Settings shows only workspace/user bindings owned by the current Uredan owner,
not all installed members. Repeated sections show the visible workspace and
Slack user labels as presentation metadata. Connect, Add another workspace,
reconnect, consent cancellation, administrator approval, and disconnect use the
provider-owned handoff and account-administration exemption accepted by ADR 0012. Successful return focuses the matching workspace section; cancellation
or failure returns to the exact initiating action. A duplicate binding focuses
the existing section.

#### Installation and binding foundation (SLACK-02)

The first implementation slice for
[#406](https://github.com/uredan-app/uredan/issues/406) is an inert,
deterministic foundation with no user-visible change, so this brief remains the
UX gate for the later Settings slice. It records three binding decisions that
the Settings and shortcut slices must reuse:

- **Installer binding.** Settings **Connect Slack** runs `oauth.v2.access` with
  bot scopes only. Slack's authorizing user is bound to the Uredan owner whose
  validated session created the expiring OAuth state. No user token is issued
  or stored.
- **Coworker binding.** An unbound member's private **Connect Uredan** path
  opens Settings with no Slack identifier in the URL. The member signs in to
  Uredan and then proves their Slack user through Sign in with Slack requesting
  only `openid`. Both proofs belong to one session-bound OAuth transaction, so
  a forwarded link cannot bind someone else's Slack user. The identity token is
  used once for user, workspace, and Enterprise IDs and then discarded.
- **One owner per Slack user.** Each installation-and-user pair binds to at
  most one Uredan owner. A second owner sees a generic
  **Already connected to another Uredan account** outcome that does not
  identify the other owner, and must disconnect the first binding before
  moving it.

A Slack Connect member whose home workspace differs from a workspace-level
installation is never offered a binding through that installation. Uninstall
revokes the shared credential and every dependent binding; each member
reconnects individually after a reinstall.

#### Settings connection (SLACK-02)

The Settings slice extends the accepted journey without a new destination,
step, or modal beyond the existing destructive confirmation:

- **Placement.** Slack renders directly after Gmail in Settings ->
  Integrations, as the second Capture provider, with one Slack mark beside the
  visible name. Calendar, GitHub, and Linear order is unchanged.
- **Entry.** The empty state and populated state both offer **Connect Slack**
  (or **Add another workspace**) and **Link my Slack account**. Linking is the
  coworker path when Uredan is already installed in their workspace. Both use
  the existing native-form POST to a provider handoff, so the browser leaves
  for Slack exactly as Gmail and Linear do.
- **Workspace sections.** Bindings stack as a list of sections, one per
  workspace, rather than Gmail's account selector. A person usually has one or
  two workspaces, and stacking keeps every health state visible at 375 px
  without a hidden selection. Each section shows the workspace label,
  installation type, connection health with text (not only color), link state,
  granted capabilities, any retained additive Slack scope, and the last
  successful action with its time.
- **Recovery.** **Reconnect** appears only for a non-healthy workspace and
  reinstalls the same workspace. A different workspace or a different Slack
  user returns **wrong workspace** or **wrong account** without changing the
  binding. A revoked binding offers **Remove** instead of **Disconnect**.
- **Focus.** A successful callback focuses the matching workspace heading.
  Cancellation, wrong-workspace, wrong-account, already-bound-elsewhere, and
  failure return focus to **Connect Slack**. Disconnect follows Gmail's dialog
  focus contract.
- **Read-only.** Connect, link, and reconnect are disabled with an explanation,
  and Disconnect stays available.
- **Disconnect copy** states that coworkers keep Uredan in the workspace and
  that tasks, Slack links, and Slack messages are unchanged.

Not covered here: the Slack app's admin-approval screens, a live install, and
a physical 375 px or screen-reader pass. These remain for the live conformance
slice. Unit and interaction tests cover the empty, loading, error, read-only,
degraded, reauthorization, revoked, and disconnect states.

### Selected-message capture

The message shortcut handler verifies Slack's signature against the untouched
raw body, rejects replay-window timestamps, acknowledges within three seconds,
then resolves the installation and exact Slack-user/Uredan-owner binding. A
valid Slack signature proves provider delivery, not Uredan ownership.

For an authorized owner, open one private modal containing:

- a required **Task title**, prefilled from a bounded, plain-text normalization
  of the selected message and visibly constrained to Uredan's canonical title
  limit;
- **Destination**, defaulting to Braindump and limited to the same
  deterministic destinations the owner could choose through canonical capture;
- visible **Slack**, workspace, and channel/thread context without member
  profile, file, reaction, or surrounding-message content; and
- **Add task** and **Cancel**.

The selected message is untrusted Slack markup. Uredan removes control and
bidirectional formatting characters, converts Slack-specific markup to bounded
plain text, and never executes links, mentions, blocks, or attachments. It does
not automatically copy overflow into notes. The owner may edit the complete
task title before submitting; task properties not available in the modal remain
editable later in Uredan.

Before enabling submit, obtain a permalink with the exact provider-returned
channel ID and message timestamp through `chat.getPermalink`, then validate an
HTTPS Slack URL against the accepted workspace/thread form. If Slack cannot
return a valid link, keep the private modal open with one scoped explanation
and do not create a linked task, construct a guessed URL, or request history as
a fallback.

Canonical message identity for one owner is the Slack app/provider instance,
Enterprise ID when present, workspace/team ID, channel ID, and exact message
timestamp. A parent thread timestamp is retained only as location metadata for
a reply. Connection IDs, workspace or channel names, message text, author,
permalink, and title are not identity. Slack does not expose a cross-workspace
global message identity in the shortcut evidence reviewed here, so the same
Slack Connect message invoked from two installed workspaces remains two honest
provider-instance resources; Uredan must not guess that they are one.

Submit calls one owner-scoped application use case that creates the canonical
task, exact source link, and deterministic placement atomically. Replayed modal
submissions or repeated capture of the same active exact source return the
existing linked task. No task exists before authority commits. Success closes
the modal and shows one private confirmation with a validated Uredan task link;
Slack controls focus return to the originating message. Validation or server
failure keeps the modal and edits, focuses the first invalid field or Retry,
and creates neither a task nor a link. Cancel closes the modal and stores
nothing durable.

### Capture-time provenance and retention

Message capture is a capture-time snapshot, not observation or synchronization.
Persist only:

- opaque Uredan owner, installation/binding, task, source, and receipt IDs;
- app/provider-instance, Enterprise/workspace, channel, exact message, and
  optional parent-thread identities;
- bounded workspace/channel display labels, provider-returned validated
  permalink, capture time, and last-confirmed access time; and
- the owner-confirmed canonical task content and placement already owned by the
  task.

Do not persist the raw signed request, response URL, trigger ID, view payload,
surrounding thread/channel history, unselected messages, author/member profile,
email, avatar, reaction, file, attachment, block tree, unfurl, or raw Slack
markup. A transient authorized capture projection may retain the exact source,
validated permalink, and bounded suggested title for at most 30 minutes while
the modal is open; submit, cancel, or expiry deletes it. Linked provenance
remains while the source link exists. Unlink or permanent task deletion releases
the active identity and applies the accepted source-retention contract; task
completion, movement, recoverable Trash, restore, reconnect, and workspace
disconnect do not rewrite the Uredan task.

Uredan does not subscribe to edits or deletion for the first capability and
does not silently refresh the task title. A later Slack edit never changes
owner-confirmed task content. If a later explicit provider check proves the
message or channel inaccessible, show **Slack source unavailable** rather than
claiming deletion when access loss, workspace policy, uninstall, or Slack
Connect membership could produce the same result. Last-confirmed provenance
stays readable; Open in Slack is available only while its URL remains accepted.

### App mentions, reviewed posting, and Slack Lists

App mentions are not part of initial capture. A later default-off capability
may request `app_mentions:read` and accept only an explicit mention authored by
a Slack user already bound to the same Uredan owner. It creates at most a
pending selected source, never a task. Mentions from unbound users, ordinary
messages, DMs, history, edits, reactions, threads without a mention, and search
remain out of scope. Signed Events API delivery is a deduplicated hint; exact
capture still uses an owner-confirmed application action.

Reviewed posting is separately accepted but not part of the initial capture
grant. Uredan keeps the draft locally because ordinary Slack app messages have
no provider draft object Uredan can safely own. Enabling publication requests
`chat:write` just in time and does not request `chat:write.public` or
`chat:write.customize`. The app must already be a member of the target
conversation, including a private channel. The first target is the exact source
workspace/channel with a visible parent-conversation or supported-thread choice;
Uredan does not add a channel directory or accept an arbitrary channel ID. The
owner reviews that target, the bot identity, and complete plain text immediately
before **Post to Slack**. No task create, update, completion, or deletion posts
automatically.

Slack scopes are additive. Disabling reviewed posting stops Uredan publication
and removes its controls but does not claim `chat:write` disappeared from an
already issued token. Settings explains the workspace-side revoke/reinstall or
reconnect path needed to remove the grant. A later alternate destination needs
a separately accepted permission/identity contract or Slack-owned selector; it
cannot silently introduce channel-enumeration access.

Slack's current shortcut documentation says a shortcut response initiated from
a threaded message cannot publish back to that thread. The reviewed-post slice
must revalidate a separate `chat.postMessage` call with the intended parent
`thread_ts`; when unsupported or ambiguous, it blocks confirmation and asks the
owner to choose the visibly different parent conversation rather than silently
retargeting.

Only an `ok` provider response with the returned channel and message timestamp
becomes `provider_acknowledged`. Slack exposes no ordinary delivery or read
receipt, so Uredan never claims delivered or read. A timeout after submission is
**Confirmation unknown**: keep the durable command receipt, do not blindly
retry, and require a provider-supported reconciliation or explicit safe retry
that cannot duplicate the post.

An unsent draft stores only owner-confirmed bounded plain text, exact source
target, task/draft identity, revision/digest, and last-edited time. It expires
30 days after the last owner edit and is deleted on explicit **Discard**,
target-binding disconnect, or Uredan-account deletion; closing the editor
preserves it. After provider acknowledgment, retain the provider message
identity, target, acknowledgement time, and content digest rather than a second
copy of the posted text.

Slack List projection is not accepted for implementation by this ADR. #410
must separately decide whether the paid-workspace-only `lists:write` capability
has a useful one-way field, identity, conflict, retention, deletion, and
idempotency contract. Connecting or publishing never implies Lists access.

## State, responsive, accessibility, and data contract

### Brand and shared UI boundary

The existing external-integration identity rule is sufficient; this decision
adds no brand-guide, token, typeface, radius, motion, elevation, gradient, or
provider-color exception. Uredan Settings continues to use Figtree, Stone
surfaces, existing semantic status colors, standard radii, Lucide actions, and
the accepted focus treatment. One provider-approved Slack mark may appear as
subordinate recognition beside the visible **Slack** provider-group name; it
never replaces text, becomes an account avatar, recolors a card or task, or
communicates health, permission, source authority, or delivery state.

Before Slack UI implementation, confirm or add the provider mark through the
existing brand asset path and reuse the accepted integration account, health,
source, dialog, button, field, and notification primitives. A primitive used in
a second production location becomes a public `@uredan/ui` component in that
same change with colocated Storybook coverage for meaningful loading, empty,
error, disabled, narrow, keyboard-focus, high-contrast, and reduced-motion
states. Do not copy a provider-specific card, modal, status color, or focus
implementation into the app.

| State                                                         | Required behavior                                                                                                                                                                       |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Slack app not installed or awaiting administrator approval    | Keep Settings in the affected workspace section with one accurate provider-owned next step. No message shortcut is claimed available.                                                   |
| Workspace installed, Slack user unbound                       | Acknowledge privately, expose Connect Uredan, persist no message content, and require explicit reinvocation after binding.                                                              |
| Opening or loading the modal                                  | Acknowledge within three seconds, retain Slack's message context, and show bounded loading without creating a task.                                                                     |
| Empty or invalid title                                        | Keep the modal open, describe the exact title error, focus the title field, and submit nothing.                                                                                         |
| Permalink unavailable                                         | Keep the modal open, disable Add task, explain the source cannot be linked, and request no history scope fallback.                                                                      |
| Pending submit                                                | Disable only modal submission; preserve editable content and do not show success before the atomic server response.                                                                     |
| Duplicate or replay                                           | Return the existing active linked task privately; never create a second task, post, or List item.                                                                                       |
| Capture failure or rate limit                                 | Keep the modal and owner edits, focus Retry, and reuse the same idempotency key.                                                                                                        |
| Capture projection expired                                    | Close the stale modal with one private explanation, purge the transient projection, and require an explicit reinvocation.                                                               |
| Offline                                                       | Slack-side capture and provider posting are unavailable because they require server authority; existing Uredan tasks and bounded provenance follow the local offline contract.          |
| Read-only entitlement                                         | Keep task/provenance reads and safe Disconnect, but disable task capture and provider publication with an explanation.                                                                  |
| Message edited                                                | Keep owner-confirmed task content unchanged; the initial capability does not observe the edit.                                                                                          |
| Message/channel inaccessible, app removed, or binding revoked | Preserve bounded stale provenance and local task work; disable provider-dependent actions and show one scoped reconnect or access explanation without asserting deletion unless proven. |
| Draft canceled or expired                                     | Explicit Discard deletes the draft; closing preserves it; 30 days without an owner edit expires it. Return focus to the originating task/source action.                                 |
| Post failed                                                   | Keep exact draft and target, focus Retry, and do not claim provider acceptance.                                                                                                         |
| Post response unknown                                         | Fence automatic retries, retain a pending/unknown receipt, and never infer delivery.                                                                                                    |
| Disconnect one owner binding                                  | Stop future capture/posting for that Slack user and owner, purge their provider configuration, preserve linked-task provenance, and do not uninstall the workspace app for other users. |
| Workspace app uninstalled                                     | Revoke the shared installation, stop every dependent binding, purge credentials, keep each owner's bounded provenance, and provide workspace-scoped recovery.                           |

Slack's Block Kit modal owns desktop/mobile layout. Use plain labels, short help
text, and standard Slack controls rather than a custom visual system. Keyboard,
touch, focus, screen-reader, and high-contrast behavior must follow Slack's
native modal semantics; title validation and one outcome announcement cannot
depend on color or an icon. Reduced motion adds no custom animation. Uredan
cannot guarantee Slack's precise focus restoration after the modal closes, so
it must not force a browser redirect; the private result includes one explicit
Open task action.

In Uredan Settings at 375 px and 200% zoom, workspace/user labels, permission
copy, health, and actions wrap without document overflow; repeated bindings
stack and actions retain 44 px touch targets. Tab order follows Slack heading,
workspace bindings, capability controls, recovery, and Disconnect. Callback
success focuses the matching binding heading. Cancellation and failure return
to the invoker. Disconnect cancellation returns to its trigger; local cleanup
failure keeps the confirmed binding and focuses Retry.

The validated Neon session, MCP grant, or resolved Slack-user binding supplies
the owner. No Slack request, browser route, tool, modal value, or provider
callback accepts an owner ID, credential, token, arbitrary workspace/channel/
message identity, response URL, or raw payload as authority. Provider content
is bounded untrusted text. Logs and analytics contain only allowlisted
provider/capability names, static outcomes, count/latency buckets, coarse health,
and retry class; they exclude identifiers, labels, message/task content, URLs,
raw bodies, OAuth material, response URLs, tokens, and exceptions.

OAuth/install handoff, user binding administration, reconnect, disconnect, and
Slack-owned modal presentation may use ADR 0012's recorded exemptions. Atomic
task capture/linking and reviewed publication are authenticated application
capabilities. Browser and MCP adapters may operate on a server-minted,
owner-bound, expiring pending-capture or draft handle; they never accept raw
Slack payloads or arbitrary provider identifiers. Existing task or
work-source grants gain no Slack access implicitly.

## Verification plan

- Contract-test raw-body signature verification, case-insensitive signature
  headers, five-minute replay rejection, constant-time comparison, duplicate
  payloads, three-second acknowledgment, malformed form/JSON, wrong app/team,
  and oversized or bidirectional text.
- Exercise zero, one, and many workspaces; administrator approval; duplicate
  install; installer versus invoking user; one Slack user bound to the wrong
  owner; several owners using one installation; reconnect; user deactivation;
  app uninstall; remote-revocation uncertainty; local cleanup failure; and
  Uredan account deletion.
- Cover public, private, DM/MPIM where supported, threaded, and Slack Connect
  selected messages. Prove no history/search call, no surrounding content
  retention, provider-returned permalink validation, honest unavailable state,
  and no guessed cross-workspace deduplication.
- Test modal loading, bounded title derivation, editable title, deterministic
  destination, cancel, empty/long/unsafe text, pending, success, duplicate,
  rate limit, failure preservation, atomic rollback, existing-task return, and
  private confirmation.
- Verify linked-task provenance, capture timestamp, completion, movement,
  recoverable Trash, restore, source access loss, unlink, permanent deletion,
  disconnect, and retention without provider lifecycle coupling.
- For later mentions, prove `app_mentions:read` is independent, only linked-user
  explicit mentions are considered, DMs/history are absent, Events API replay
  is deduplicated, and no event automatically creates a task.
- For later posting, prove just-in-time `chat:write`, absence of
  `chat:write.public` and impersonation scopes, membership validation, exact
  source workspace/channel/thread/text preview, absence of hidden channel
  enumeration, additive-scope disclosure, draft expiry/discard/disconnect,
  thread limitation, explicit confirm, idempotent receipt, rate limit, provider
  rejection, timeout-after-acceptance, unknown state, and no delivery/read
  claim.
- Verify Slack-native desktop/mobile modal behavior and Uredan Settings at
  375 x 812, 768 x 1024, 1280 x 800, 1440 x 900, and 200% zoom with keyboard,
  touch, screen reader, high contrast, reduced motion, long labels, and no
  horizontal overflow.
- Exercise the unchanged Planner, Braindump, Tasks, Quick Add, Calendar, GitHub,
  task-details, offline, read-only, Trash/restore, account-deletion, and
  browser/MCP journeys and compare their steps, focus, authority, and errors.
- Require deterministic provider conformance, application/browser/MCP parity,
  migration and architecture checks, privacy-log inspection, separate
  development/production Slack apps, unlisted cohort evidence, Marketplace
  approval where required, exact deployed SHA, live shortcut/post smoke,
  content-free telemetry, and kill-switch rollback. Documentation, local tests,
  app configuration, Marketplace review, deployment, and live behavior are
  distinct evidence.
