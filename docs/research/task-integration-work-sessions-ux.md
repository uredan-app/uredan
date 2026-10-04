# Task integration work sessions UX

Status: accepted product direction and implementation brief

Last reviewed: 2026-09-01

Current operational exception: ADR 0033's Google-derived-data transfer pause
keeps **Copy for assistant**, **Open in Codex**, and their Settings controls
disabled after Google OAuth data-access approval until the separate consent,
lineage, provider-policy, and protected-production-readback gates pass.
MCP may expose the existing work-session tools only to the separately approved
ChatGPT/Codex production owner cohort. The present-tense interaction
descriptions below are the accepted contract for that protected lane and any
later broader release; they do not imply public host availability.

## User outcome and frequency

### Work-session public projection repair, reviewed 2026-10-04

The same accepted ADR 0037 journey fails with `INVALID_INPUT` when a client
starts a work session. Both captured requests validate against the canonical
input schema. The repository returns an owner-scoped session view containing
`ownerId`; spreading it into the strict public session schema rejects that
internal field. The transaction rolls back, so a successful empty history read
does not establish that registration works. Adding the real repository field
to the MCP composition fixture reproduces the failure.

Project only the existing public session fields before schema validation. Keep
the repository's owner predicate and client binding, rather than widening the
public schema or weakening its strict validation. This is an exact-pattern
repair under the accepted research below: no new workflow, UI primitive,
navigation, modal, focus transition, or standard-flow step is introduced.
Existing Stone/Figtree tokens, logo assets, shared session chips and stories,
desktop/mobile layouts, keyboard, touch, and reduced-motion behavior remain
applicable. Loading, empty, error, read-only, disabled, conflict, rollback, and
browser cancellation semantics continue through the existing adapters.

Verification uses complete, typed repository session records for start, update,
nonempty list, and idempotent replay through the MCP composition and the shared
browser persistence port. Public responses must omit both owner and OAuth
client fields, preserve nullable references and timestamps, and keep session
completion separate from task completion. No database or migration change is
needed. Runtime product rendering cannot reproduce this persistence failure
with the offline mock replica; production registration remains unverified until
the corrected build is released and its MCP result is read back.

### MCP persistence repair, reviewed 2026-10-04

The existing externally assisted task journey must resolve the enabled Status
catalog, register one client-owned session, and allow separate Status assignment
without asking the owner to repeat the action in the browser. Live MCP reads
reproduced `UNAVAILABLE` for Status and work sessions while `tasks_get_v2`
succeeded; the referenced task's browser Status picker saved **Doing**. Code
tracing found that the MCP task application omitted both advanced persistence
and mutation-receipt ports, although the browser's advanced adapter already
provides them. The accepted ADR 0032/0037 pattern and the existing Status picker,
work-session stories, browser routes, and application tests remain applicable;
this repairs that exact contract and needs no new external workflow research.

Reuse the browser's advanced persistence and transactional receipt runtime in
the MCP task application. Reject transport-specific repository logic and a
browser-automation fallback: both would duplicate authority or add recovery
steps. The standard flow and step count stay unchanged, with a zero-step delta
for capture, planning, completion, and browser Status selection. Brand guidance,
logo assets, Stone/Figtree tokens, and existing shared UI/stories are confirmed;
the repair introduces no UI primitive, navigation, modal, or focus transition.

Loading, empty catalogs/session history, disabled Status scopes, conflicts,
read-only entitlement, ownership, server versions, and failed-write rollback
keep their existing semantics. Session completion remains separate from task
completion. MCP retries use transactional receipts; work-session receipts and
replay must retain the verified MCP client identity so retries cannot bypass
client ownership. Desktop, 375 px, keyboard, touch, focus return, and reduced
motion continue through the unchanged picker/session components. No new
destructive action or offline mutation is introduced.

Verification covers the actual MCP task-application composition with Status
reads/assignment and session start/update, transaction-bound persistence and
idempotent replay, owner/client isolation, scopes, read-only denial, and saved
timezone context. Existing browser/application/MCP tests and root architecture,
environment, recovery, format, lint, type, and capability-parity gates cover
adjacent regressions. Local mock product verification cannot prove production
OAuth or persistence; re-read the failing production MCP tools after the
merged release before claiming the live failure resolved.

When a person gives an existing Uredan task to ChatGPT, Codex, Claude, Cursor,
or another connected tool, the task should show that the tool is actively
contributing without transferring human accountability. A copied **Work on this
Uredan task** prompt should let an installed Uredan plugin register its current
work session and, when the task has one unambiguous in-progress Status, move the
task to that Status as work begins.

The human Uredan owner remains the primary assignee. One task may have several
subordinate integration sessions in different threads or providers, including
future implementation, review, and verification clients. Success means the
owner can see each current contribution on the task card, follow a supplied
backlink, inspect its lifecycle in task details, and end a stale active session
without completing or reassigning the task.

This is an occasional action at the beginning and end of externally assisted
work. It must not add a step to ordinary capture, planning, completion, or task
editing.

## Existing journey and regression surface

ADR 0033 currently provides **Open in Codex** in the existing single-task menus
and details header. It prepares a reviewable prompt containing task Markdown
and the canonical task ID, but Uredan deliberately does not submit the prompt,
track the resulting Codex thread, or mutate the task. The portable Uredan
plugin added a `work-on-task` workflow, but its first version unconditionally
labelled every session `codex` / `Codex`. That is incorrect in ChatGPT, Claude,
Cursor, an unsupported compatible client, or any runtime that does not expose
its host identity.

Before this change, the copied-prompt path is **submit prompt -> begin work**.
After it, an installed plugin performs its server-confirmed registration and an
optional unambiguous Status transition before task-specific work, without an
additional user action. Without the plugin or an authenticated Uredan MCP
connection, the prompt still works as before and the task remains unchanged.
The identity amendment changes no step, focus transition, responsive surface,
or Uredan-rendered control.

The regression surface is the task card property row and accessible name; task
details; Status version conflicts; completed and recurring tasks; read-only and
offline behavior; MCP ownership, scopes, idempotency, and audit records; browser
sync projection; Open in Codex prompt review; plugin routing; multiple sessions
on one task; and external-reference safety.

## Current pattern evidence

- [Linear: Assign and delegate issues](https://linear.app/docs/assigning-issues)
  (reviewed 2026-08-20) keeps one human as the responsible assignee while an
  agent is a separate delegate. Linear may also move an issue to a started
  status when work begins, but assignment and workflow status remain separate
  properties.
- [Linear developer agent sessions](https://linear.app/developers/agents)
  (reviewed 2026-08-20) gives every delegated run its own visible lifecycle and
  relevant context instead of treating an agent identity as the session. This
  supports multiple contributions over time without overwriting ownership.
- [GitHub: Managing agent sessions](https://docs.github.com/en/copilot/how-tos/copilot-on-github/use-copilot-agents/manage-and-track-agents)
  (reviewed 2026-08-20) exposes session history, live progress, stopping, and a
  direct session log. The useful pattern for Uredan is a bounded backlink and
  lifecycle, not GitHub's repository-wide agents destination.
- Official OpenAI documentation reviewed again on 2026-08-23 documents
  [ChatGPT plugin connection and evaluation](https://developers.openai.com/plugins/deploy/connect-chatgpt)
  separately from
  [Codex plugin packaging](https://developers.openai.com/plugins/build/plugins).
  It still does not document a portable skill runtime value for a verified host
  name, current chat/task ID, or canonical conversation URL. Uredan therefore
  accepts an explicit host identity only from host execution context, treats it
  as display metadata, and never derives or fabricates a backlink.

This credential-free slice revalidated the checked-in task menu, detail,
session projection, plugin, and test contracts. Authenticated ChatGPT, Codex,
Claude, and Cursor profiles and a live MCP endpoint were not available, so
fresh-profile host injection, OAuth, and backlink behavior remain explicit
release gates rather than claimed runtime proof.

## Options and rejected alternatives

1. Replace the human assignee with Codex or model agents as users. Rejected
   because Uredan is single-user, the owner remains accountable, and one agent
   identity cannot represent several simultaneous threads or roles.
2. Append agent names and links to task notes or encode them as Labels. Rejected
   because it corrupts user-authored content, cannot safely express lifecycle or
   idempotency, and makes external integration state indistinguishable from task
   organization.
3. Add a generic team-membership and multi-assignee model. Rejected because it
   expands the single-user product contract far beyond the requested external
   contribution and would introduce permissions and collaboration semantics not
   needed for this outcome.
4. Add owner-scoped, many-per-task integration work sessions beneath the
   implicit owner assignee. Selected because it preserves accountability,
   supports concurrent Codex threads and future review/verification providers,
   and keeps Status and task completion as separate canonical concepts.
5. Keep separate ChatGPT, Codex, Claude, and Cursor workflow copies. Rejected
   because identical application semantics and safety rules would drift.
6. Infer a named client from prompt text, task notes, a URL, tool availability,
   or package location. Rejected because user-controlled or incidental content
   cannot honestly establish the active host.
7. Use one portable workflow with a closed supported-host display mapping and a
   neutral fallback. Selected because it distinguishes the named clients when
   the runtime explicitly supplies that context and remains truthful when it
   does not, without changing server authorization.

## Multi-client handoff interaction amendment

The 2026-08-25 AIC-00 review traced the existing desktop context menu, mobile
ellipsis menu, task-details header, Codex deep-link composer, Settings AI access,
work-session projections, read-only/offline states, and connection revocation.
The current **Open in Codex** path is one activation in Uredan followed by review
and submission in Codex. Ordinary capture, planning, editing, and completion do
not enter that path.

Current official client guidance was revalidated on 2026-08-25. ChatGPT tests a
public Streamable HTTP endpoint in developer mode, then enables the connection
per conversation and evaluates direct, indirect, follow-up, write-confirmation,
and unsupported cases. Claude adds a public remote connector, requires each
organization member to connect their own account, and enables it per
conversation. Cursor supports OAuth-backed Streamable HTTP servers through
Marketplace or user-level MCP configuration. None documents one portable deep
link that can safely prefill the same reviewed task handoff in all four hosts.
Authenticated Claude and Cursor product profiles were not available during this
contract review, so exact live labels, host identity injection, and current-run
references remain release evidence rather than accepted assumptions.

Three integration options were compared:

1. Keep **Open in Codex** and add one neutral **Copy for assistant** action at
   the same single-task insertion points. Selected. It preserves the current
   Codex path, gives every other client a reviewable credential-free prompt,
   and adds no provider picker, destination, or modal.
2. Replace **Open in Codex** with a **Work with assistant...** submenu containing
   ChatGPT, Codex, Claude, and Cursor actions. Rejected because only Codex has an
   accepted prefill link, the other rows would be copy aliases, and the submenu
   would add a step to the existing Codex journey while implying unsupported
   provider-specific launch behavior.
3. Initiate entirely inside the connected client. Rejected as the only path
   because the user has no direct, reviewable way to transfer the exact task ID
   and bounded user-visible Markdown from the task surface. It remains a valid
   alternate path when the user already has the canonical task ID.

**Copy for assistant** prepares the same canonical task Markdown as **Open in
Codex**, preceded by the bounded **Work on this Uredan task** instruction and
the explicit task ID. It includes title, completion state, user-visible notes,
nested checklist titles and completion state, and one absolute Markdown link per
saved attachment to the owner-authenticated Uredan content route, written as an
image link for image attachments.
Optional device-local prefix and suffix text from Settings -> Appearance wrap
only this assistant/Codex message, not bulk **Copy as Markdown**. It excludes
credentials, owner IDs, hidden history, attachment bodies, storage pathnames,
pre-authenticated links, calendar source URLs, unrelated tasks, OAuth metadata,
and work-session history. The action writes only to the
local clipboard. It never opens a provider, submits a prompt, starts a session,
changes Status, or records telemetry containing the prompt.

On success, feedback says only **Assistant handoff copied**. On clipboard
failure, the task surface stays open, focus returns to the action, and a
retryable inline error does not expose the prepared text in logs. The user
pastes, reviews, and submits in the chosen connected client. Only a successful
`work_sessions.start` response may establish that work began. Missing or
ambiguous active-host context displays **External client**; a named ChatGPT,
Codex, Claude, or Cursor label is client-reported presentation metadata and
never replaces the verified OAuth client/grant used for mutation ownership.

This action is presentation-only and available in read-only mode. It is
disabled while its bounded Markdown is being prepared, unavailable for
multi-selection, and does not depend on MCP being connected or online after the
task context is already loaded. Desktop, 375 px mobile, keyboard, touch, focus
return, reduced motion, overflow, loading, copy failure, read-only, and offline
coverage reuse the existing **Open in Codex** and **Copy as Markdown** contracts.
The standard Codex handoff remains one Uredan activation; the neutral path adds
one explicit paste in the selected host but no recurring Uredan step.

## Recommended integration and before/after steps

The canonical entity is an integration work session with its own Uredan ID,
task, provider slug, visible client name, role (`worker`, `reviewer`, or
`verifier`), lifecycle (`working`, `waiting`, `completed`, `failed`, or
`cancelled`), optional external reference ID, optional external URL, version,
and timestamps. The owner is always derived from the authenticated principal.
An MCP-created row also records the verified OAuth client ID internally so a
client cannot mutate another connection's active session.

The `work-on-task` plugin skill activates for explicit Uredan handoff prompts
with a canonical task ID. It reads the task, creates one fresh Uredan
work-session ID and idempotency key for that invocation, and registers a
`worker` session for the current client. Retries reuse those values. Follow-ups
update the same session only when the current server-returned ID and version are
available in the active host context; otherwise they do not guess by task,
provider, client name, or backlink.

The display mapping is `chatgpt` / `ChatGPT`, `codex` / `Codex`, `claude` /
`Claude`, and `cursor` / `Cursor`. When host identity is missing, unsupported,
or ambiguous, the skill sends `external-client` / `External client`. Named
identity must come from explicit host execution context, never from task or
prompt content, and is not authorization. The server continues binding the row
and later updates to the verified OAuth client ID. Existing Codex sessions and
`codex:` links remain unchanged.

If the task is active and its enabled Status catalog contains exactly one
`in_progress` definition, the skill assigns that Status using the current task
version. It does not reopen completed work, guess among several in-progress
statuses, enable Status, or treat registration failure as success. A Status
conflict is re-read once and reported independently from session registration.

Active sessions appear in the existing task-card property row as compact client
chips. A supplied URL makes the client name a direct link; otherwise the chip
still identifies the active contribution without pretending a backlink exists.
Task details show **You** as Owner followed by current and recent integration
sessions. Ending an active session is an online, reversible task-metadata
mutation that marks the contribution cancelled; it never removes its history,
changes Status, or completes the task.

The standard path remains **submit task prompt -> work begins**. Registration
and the optional Status move are plugin-owned setup within that same step. The
ordinary capture, plan, edit, and complete paths gain no action or modal.

## State, responsive, accessibility, and data contract

- Desktop and 375 px task cards keep the existing wrapping property row. Work
  session chips use the compact 32 px desktop tier and at least 44 px touch
  targets when interactive. More than two active sessions collapse to a named
  `+N` summary; details expose the complete list.
- Linked sessions are ordinary anchors with the full accessible name and safe
  external-link behavior. Unlinked sessions are non-interactive status text.
  Their provider/client name and lifecycle are visible; meaning never depends
  on color. Keyboard focus and task-details activation remain independent.
- Loading does not replace the task card. Server and sync snapshots return an
  empty list when there are no sessions. A failed end action keeps the session
  and shows a field-local retry message. Read-only or offline details remain
  readable and disable ending with an explanation. Reduced motion adds no
  special behavior because sessions do not animate.
- Host identity resolution has no loading UI. Missing, unsupported, ambiguous,
  or user-claimed identity resolves immediately to **External client**. A
  feature-off, disconnected, expired, or revoked MCP grant creates no claimed
  session; the client reports setup failure separately from any work it could
  complete without Uredan.
- Starting and ending sessions require `tasks:write`; listing requires
  `tasks:read`. Missing and foreign task/session IDs are indistinguishable.
  Starts and state changes are idempotent. Every query includes the owner, and
  task sync receives an ordinary upsert revision when session metadata changes.
- External IDs are opaque display metadata, not authentication. External URLs
  are optional and restricted to HTTPS or the `codex:` scheme. Uredan never
  follows them server-side, never accepts credentials in them, and never infers
  a URL from a provider name.
- The copied prompt includes only the canonical task ID and user-visible task
  Markdown already accepted by ADR 0033, including owner-authenticated
  attachment links that grant no access on their own. It excludes credentials,
  owner IDs, hidden history, attachment bodies, storage pathnames,
  pre-authenticated links, calendar source URLs, unrelated tasks, and raw
  conversation content. The workflow neither persists nor logs the
  prompt or host messages.
- Task Trash retains session history with the task. Permanent task deletion
  cascades its sessions. Account deletion cascades all owner-scoped sessions.
- Ending a session is not destructive because history remains. This release
  does not permanently delete individual session history.

## Verification plan

- Validate owner scoping, task existence, multiple concurrent sessions,
  per-client mutation authority, idempotent replay, lifecycle transitions,
  optional-reference validation, and task sync revision emission in repository
  and application tests.
- Verify browser/MCP capability parity, `tasks:read`/`tasks:write` scopes, tool
  annotations, safe errors, audit classification, and replay behavior.
- Exercise the plugin with the supplied copied-prompt example: it registers one
  correctly labelled ChatGPT, Codex, Claude, or Cursor worker session when the
  host explicitly identifies itself, otherwise uses **External client**. It
  moves to the sole in-progress Status when available, leaves Status unchanged
  when absent or ambiguous, and never reopens a completed task.
- Replay a start with the same invocation IDs, continue a follow-up with the
  returned session version, and start independent concurrent clients. Verify
  no replay duplicate, no cross-client update, no provider-based lookup, and
  no relabelling of legacy Codex rows.
- Cover absent and user-spoofed identity, unsafe and missing references,
  completed/read-only tasks, feature-off, disconnected, expired/revoked grants,
  partial Status failure, and server rejection. Registration, Status movement,
  work outcome, backlink presence, and task completion remain distinct facts.
- Render no-session, one linked session, one unlinked session, concurrent
  sessions, waiting/failed states, overflow, read-only, offline, and end-error
  variants in task-card/detail tests and Storybook at desktop and 375 px.
- Re-run Open in Codex, Status, Planner, Tasks, replica sync, task-details,
  plugin package, MCP parity, migration-chain, accessibility, formatting,
  architecture, lint, type, unit, Storybook, and relevant product-build gates.

## 2026-08-25 ChatGPT and Codex lifecycle follow-up

Status: Shared fixture coverage passed; authenticated host execution blocked by
MCP-05

The checked-in shared fixture now gives both OpenAI hosts an explicit
same-conversation continuation boundary. ChatGPT keeps its waiting follow-up,
while Codex must update the exact current session and version to completed
without starting a duplicate or completing the Uredan task. A separate new
ChatGPT conversation must start a new reviewer session without finding or
mutating prior ChatGPT or Codex history by task, provider, name, or backlink.
These cases complement the existing Codex idempotent replay, ChatGPT completed
task, unsafe backlink, expired/revoked grant, cross-client, read-only, and
feature-off cases.

This is fixture and repository conformance evidence, not a live host pass. The
2026-08-25 OpenAI discovery run reached WorkOS but failed with `invalid_scope`
before consent, so neither ChatGPT nor Codex could create, continue, or end a
production work session. No OAuth grant, task/session mutation, Status change,
prompt retention, or backlink was created. The browser task-card/details,
application, MCP, database, sync, audit, and entitlement contracts remain the
provider-neutral authority and are not replaced by model-generated fixture
answers.

After MCP-05 is fixed, run the complete fixture separately in a fresh supported
ChatGPT profile and Codex 0.149.0 or the then-current reviewed build. Prove
exact task resolution, one idempotent start, working -> waiting -> completed or
failed follow-up, independent second sessions, unambiguous Status behavior,
linked/unlinked display, browser sync, task incompletion, revocation, and
content-free logs first in isolated nonproduction and then protected
production. Keep #476 open until that live evidence exists.

## 2026-08-25 Claude lifecycle follow-up

Status: Shared fixture coverage passed; authenticated connector and plugin
execution blocked by MCP-05

The shared fixture now requires a Claude-owned same-conversation continuation
to update the exact current session and version to waiting without starting a
duplicate, changing Status, or completing the task. A separate Claude
verification conversation must start an independent verifier session without
finding or mutating prior sessions through the visible Claude label. A
Claude-specific removal/revocation case also requires future mutations to stop
while existing Uredan history remains readable to its owner. These cases apply
to connector-only and Claude Code plugin runs wherever those surfaces expose
the shared tools; success in one surface is not evidence for the other.

This is repository conformance, not a live Claude lifecycle pass. Claude Code
2.1.231 loaded Uredan 0.4.1 and the remote endpoint in an isolated profile, but
stopped at `Needs authentication`. The visible Claude web session was signed
out. No connector, grant, task/session mutation, Status change, prompt,
transcript, backlink, or production data was created or retained.

After MCP-05 is fixed, run the complete fixture separately in a fresh supported
Claude web connector and Claude Code plugin profile. Prove exact task
resolution, idempotent start/replay, working -> waiting -> completed or failed
follow-up, independent sessions, conservative Status behavior, linked/unlinked
display, browser sync, task incompletion, connector removal, revocation,
content-free logs, and clean reauthorization first in isolated nonproduction
and then protected production. Keep #480 open until both claimed surfaces have
that live evidence.

## 2026-08-25 Cursor lifecycle follow-up

Status: Shared fixture coverage passed; authenticated IDE, CLI, and Cloud Agent
execution blocked by MCP-05 and surface availability

The shared fixture now requires a Cursor-owned same-run continuation to update
the exact current session and version to waiting without starting a duplicate,
assigning Status, or completing the task. A genuinely independent Cursor run
must start a separate verifier session without finding or mutating earlier IDE,
CLI, Cloud Agent, Cursor, or other-client sessions. Cursor-specific revocation
stops future mutations while owner-visible Uredan history remains, and a
cross-surface request without the exact server-returned session ID and version
must not infer authority from repository, branch, PR, environment, run, task,
or visible host metadata.

This is repository conformance, not a live Cursor lifecycle pass. Cursor Agent
`2026.08.11-e8db854` loaded Uredan 0.4.1 and its four skills in an isolated
configuration, while the direct HTTP fallback stopped at
`requires_authentication`. Cursor Desktop 3.16.29 was version-confirmed only;
no IDE/Agent Window or Cloud Agent run was configured. No grant, task/session
mutation, Status, diff, branch, PR, transcript, diagnostics, backlink, or
production data was sent to or stored by Uredan.

After MCP-05 is fixed, run the complete fixture separately in a fresh Cursor
IDE/Agent Window profile and Cursor Agent CLI config. Prove exact task
resolution, idempotent start/replay, working -> waiting -> completed or failed
follow-up, independent runs, conservative Status behavior, linked/unlinked
display, browser sync, task incompletion, removal, revocation, content-free
logs, and explicit cross-surface limits. Add a Cloud Agent run only after its
personal or team HTTP MCP and shared-skill availability are independently
confirmed, and keep all code artifacts and diagnostics outside Uredan task
notes and logs. Keep #484 open until every claimed surface has that live
evidence.
