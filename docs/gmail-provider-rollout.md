# Gmail provider review and rollout evidence

Status: executable runbook; no external approval or production evidence is
recorded by this document

This runbook turns the delivery boundary in
[ADR 0048](./adr/0048-gmail-explicit-message-capture-and-reviewed-draft-handoff.md)
into separately reviewable evidence. It does not mean that Google has verified
the OAuth client, completed a restricted-scope security assessment, approved a
Workspace Marketplace listing, installed an add-on, or observed a production
request. An implementation result, a local check, CI, a staged deployment,
provider approval, a protected cohort, a device smoke, and global availability
are different facts.

Use only synthetic Gmail messages, synthetic Uredan tasks, and an isolated
reviewer owner for every review and pre-production step. Reviewer credentials,
OAuth secrets, tokens, authorization codes, owner IDs, Google project numbers,
unlisted deployment links, assessor artifacts, and provider correspondence do
not belong in Git, pull-request text, screenshots, logs, or public issue
comments. Store them in the approved private operations system and record only
a content-free reference and verdict here or in the protected release record.

Google's requirements can change independently of this repository. Re-read
the current official guidance before every submission:

- [Configure OAuth for a Marketplace app](https://developers.google.com/workspace/marketplace/configure-oauth-consent-screen)
- [OAuth verification requirements](https://support.google.com/cloud/answer/13464321)
- [Restricted-scope security assessment](https://support.google.com/cloud/answer/13465431)
- [Workspace Marketplace app review](https://developers.google.com/workspace/marketplace/about-app-review)
- [Build and test an HTTP Workspace add-on](https://developers.google.com/workspace/add-ons/guides/alternate-runtimes)

## Current boundary

Two separately permissioned outcomes are accepted:

1. **Current-message capture** may run only inside the validated Gmail
   contextual add-on. It may project metadata for the message currently in
   view and must atomically create a canonical task with a provider-supported,
   account-aware Gmail backlink.
2. **Reviewed draft creation** starts in existing Uredan Task details, previews
   exact user-editable fields, and creates one Gmail-owned draft only after a
   second confirmation. Uredan never sends email.

The repository currently contains an inert Gmail v1 provider manifest, the
account-administration and reviewed-draft implementation, browser/MCP parity
for draft preview and creation, and default-off production gates. Gmail remains
outside the production provider registry.

Current-message capture is intentionally unavailable. There is no accepted
Gmail URL shape and no live-verified backlink validator or enabled provider
entrypoint. Configuration rejects `UREDAN_GMAIL_CAPTURE_ENABLED=true`.
Provider event verification and metadata projection are preparatory contracts,
not capture availability. Do not create an unlinked fallback task and do not
describe a later **Source link unavailable** state as permission to omit the
initial link.

This backlink decision was revalidated against Google's documentation on
2026-09-01. The
[Gmail message UI guide](https://developers.google.com/workspace/add-ons/gmail/extending-message-ui)
mentions the Apps Script Gmail service, and
[`GmailThread.getPermalink()`](https://developers.google.com/apps-script/reference/gmail/gmail-thread)
returns a thread permalink. That path requires broader thread/message access
than Uredan's metadata-only capture, and the reference does not document the
account binding or supported mobile-host behavior required by ADR 0048. The
[HTTP add-on guide](https://developers.google.com/workspace/add-ons/guides/alternate-runtimes)
documents Gmail message/thread identifiers and temporary authority, but no
provider-supported, account-aware reopen URL contract. This documentation
review alone was not live host proof.

On 2026-09-02, a separately isolated, tester-only Google Cloud project and an
unpublished Apps Script test add-on exercised one invented self-addressed
message on Gmail web. OAuth remained External/Testing with one test user. The
add-on requested only `gmail.addons.execute` and the probe-only
`gmail.addons.current.message.readonly` scope, activated the temporary
current-message token, resolved the current message, and called
`GmailThread.getPermalink()`. The returned provider URL reopened the exact
synthetic thread on `mail.google.com` and exposed an explicit account slot. The
raw URL, message/thread identifiers, OAuth client data, tokens, project number,
and deployment identifier were not retained. Gmail API and Google Workspace
Marketplace SDK were enabled only in the isolated tester project; no Uredan
production credential, deployment setting, cohort, or feature flag changed.

That result records **staged web only** mechanism evidence, not an accepted
capture contract. The mechanism requires a scope that ADR 0048 explicitly does
not accept for v1 and an Apps Script runtime that is not Uredan's preparatory
HTTP add-on transport. No reviewed validator binds the URL to the verified
account and exact current message, no provider-neutral task/link commit ran,
and no physical Gmail iOS or Android host was exercised. The capture gate
therefore remains blocked pending an explicit product/ADR decision on scope and
runtime, an exact validator, complete conformance, and supported-host evidence.

Draft rollout also remains off until the restricted-scope and staged
conformance gates below are complete. Local code and tests are not authorization
to set a production flag.

## Exact capability, scope, and endpoint inventory

The reviewer package and Google configuration must match this inventory. Any
additional scope, provider endpoint, browser entrypoint, or behavior requires a
new review before deployment.

| Outcome                  | Exact grant                                                             | Runtime use                                                                       | Current state                              |
| ------------------------ | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------ |
| Connection identity      | `openid`                                                                | Bind an account to the verified immutable Google subject                          | Implemented, default off                   |
| Account label            | `https://www.googleapis.com/auth/userinfo.email`                        | Show a bounded verified email label; email is not identity                        | Implemented, default off                   |
| Contextual host          | `https://www.googleapis.com/auth/gmail.addons.execute`                  | Run the Gmail add-on on an explicit host action                                   | Contract only; capture unavailable         |
| Current-message metadata | `https://www.googleapis.com/auth/gmail.addons.current.message.metadata` | Read only allowlisted metadata for the currently open message                     | Contract only; capture unavailable         |
| Reviewed draft           | `https://www.googleapis.com/auth/gmail.compose`                         | Create one reviewed draft from Task details after just-in-time account permission | Implemented, default off; restricted scope |

The base Settings connection requests the first four grants. The restricted
`gmail.compose` scope is requested separately and just in time for one selected
account. Consent and reviewer copy must repeat Google's consequence that this
grant can manage drafts and send email. Uredan narrows its own adapter to draft
creation, but must not claim that this narrows the provider-side grant.

The provider operation allowlist is exact:

- future capture metadata:
  `GET https://gmail.googleapis.com/gmail/v1/users/me/messages/{messageId}`
  with the temporary current-message authority; and
- reviewed draft creation:
  `POST https://gmail.googleapis.com/gmail/v1/users/me/drafts`.

There is no Gmail send, modify, archive, label, delete, mailbox search,
background scan, or thread-read operation. The application explicitly excludes
`gmail.addons.current.message.action`,
`gmail.addons.current.message.readonly`, `gmail.readonly`, `gmail.metadata`,
`gmail.modify`, `https://mail.google.com/`, and
`gmail.addons.current.action.compose`.

Account administration uses Google's authorization, token, signing-key, and
revocation services. The Uredan browser entrypoints are:

- `GET /api/integrations/gmail/accounts`;
- `POST /api/integrations/gmail/connect`;
- `GET /api/integrations/gmail/callback`;
- `POST /api/integrations/gmail/accounts/{accountId}/reconnect`;
- `POST /api/integrations/gmail/accounts/{accountId}/draft-permission`; and
- `DELETE /api/integrations/gmail/accounts/{accountId}`.

Reviewed draft parity is versioned as:

| Application capability       | Browser entrypoint                                            | MCP tool                    | MCP grants                            |
| ---------------------------- | ------------------------------------------------------------- | --------------------------- | ------------------------------------- |
| `external_drafts.preview_v1` | `POST /api/task-system/tasks/{taskId}/external-draft/preview` | `external_draft_preview_v1` | `tasks:read`, `external-drafts:write` |
| `external_drafts.create_v1`  | `POST /api/task-system/tasks/{taskId}/external-draft`         | `external_draft_create_v1`  | `tasks:read`, `external-drafts:write` |

The accepted provider-presentation exemption applies only to receiving the
temporary current-message trigger in Gmail. It does not let browser or MCP
input invent a Gmail message ID, thread ID, account identity, metadata field,
or backlink. Draft preparation has no exemption and must keep browser/MCP
schema, ownership, entitlement, task-version, account-version, idempotency, and
result parity.

## 1. Freeze and prove the repository candidate

Start an evidence record with the immutable Git SHA and a link to the pull
request. Do not reuse evidence from a different SHA. On the required Node 22
runtime, record separate results for:

```sh
pnpm format:check
pnpm check:architecture
pnpm env:check
pnpm mcp:check
pnpm recovery:check
pnpm lint
pnpm typecheck
pnpm db:check
pnpm test
pnpm storybook:build
pnpm storybook:test
pnpm build
CI=1 pnpm test:e2e:smoke
```

The focused evidence must include all of the following, not only root command
names:

- base and just-in-time scope allowlists, rejected unexpected grants, exact
  redirect URI, exact ID-token audience, wrong issuer, wrong subject, wrong
  account, expired transaction, revocation, disconnect isolation, and every
  feature flag;
- malformed and oversized add-on/provider payloads, duplicate invocation,
  replay, rate limit, provider 429, pre-dispatch rejection, timeout after
  possible draft creation, content-free uncertain receipt, and permanent
  no-redispatch behavior;
- owner, entitlement, exact task version, exact connection grant revision,
  preview digest, idempotency-field binding, browser/MCP parity, and log
  redaction;
- zero/one/many account Settings states, healthy/degraded/reauthorization/
  revoked states, narrow viewport, keyboard, focus return, read-only, loading,
  error, cancellation, acknowledged draft, and uncertain draft; and
- Planner, task details, Calendar, offline, Trash/restore, account deletion,
  MCP, migration-chain, and cleanup regressions.

Record CI only after the immutable SHA has passed the required protected checks.
A local green result must not be copied into the CI field.

## 2. Prepare isolated Google and reviewer assets

Use a Google Cloud project, OAuth client, Workspace add-on deployment, keyring,
and synthetic data isolated from production and from other Google integrations.
Before inviting a reviewer:

1. Set the canonical HTTPS Uredan origin and exact OAuth redirect URI
   `https://<canonical-app-host>/api/integrations/gmail/callback`.
2. Configure the HTTP add-on deployment with granular OAuth consent and only
   the scopes in the inventory above. Pin its contextual trigger to the exact
   staged HTTPS endpoint once capture has passed its hard gate.
3. Confirm the add-on's system identity and user identity audiences against
   the isolated deployment; save identifiers privately, never in this file.
4. Create one synthetic Google mailbox and one synthetic Uredan owner. The
   mailbox must contain only invented correspondents and content. Do not clone
   a production identity or task database.
5. Give the reviewer the minimum Uredan access needed to exercise the listed
   features. Deliver sign-in instructions and credentials through the approved
   private reviewer channel, not GitHub or email threads containing build
   evidence.
6. Prepare deterministic synthetic scenarios: one ordinary current message,
   one missing/invalid backlink case, one duplicate action, one wrong-account
   mapping, one revoked base grant, one separately revoked compose grant, one
   acknowledged draft, and one injected uncertain draft outcome.
7. Verify privacy, terms, support, account deletion, and data-deletion links in
   a signed-out browser. Each link must lead to its claimed content, not to a
   generic support page.

Do not mark reviewer readiness complete until a second operator has followed
the instructions from a clean session. Record only the date, candidate SHA,
synthetic scenario version, content-free private evidence reference, and
pass/fail verdict.

### Operational OAuth and keyring rotation

The Vercel team owner rotates the Gmail OAuth client secret in the matching
Google Cloud project. Keep the old provider secret valid through replacement
deployment readiness, prior-instance drain, and protected synthetic Connect,
reconnect, token-refresh, and reviewed-draft proof. If the exact Google
credential cannot overlap, stop new Gmail provider and draft work while
leaving the platform available for local cleanup, then use a separately
reviewed maintenance change. Never revoke the only working secret before the
replacement deployment can use it. A client-ID change is an account migration,
not a secret rotation, and needs its own reconnect/disconnect plan.

Rotate the dedicated Gmail credential or provider-identity ring only with this
blocking sequence:

1. Add the new content-derived key while the old key remains active, deploy,
   and wait for all prior instances to drain.
2. Switch the matching active-key ID while retaining both keys, deploy again,
   and exercise the protected synthetic account. Account reconnect/refresh
   moves only the envelopes it touches; base-only or dormant accounts, OAuth
   transactions, and encrypted draft commands may still reference the old key.
3. After both cleanup jobs have succeeded and all bounded OAuth/draft-command
   lifetimes have drained, run the authenticated read-only cross-table inventory
   in [the deployment runbook](./deployment.md#gmail-oauth-credential-and-keyring-rotation).
   Require two `ready` readbacks at least 15 minutes apart before removing only
   the proven-unused historical key.

There is no automated Gmail key-retirement gate or HTTP readiness endpoint.
The manual inventory/readback is blocking: a nonzero, unknown, failed, or
unavailable result keeps the historical key. It must cover connection secrets,
OAuth transaction payloads, external draft commands, provider subjects,
connection account hashes, and OAuth session bindings. Record only time,
environment, candidate SHA, active key IDs, grouped counts, and verdict in the
private operations record; never record key bytes, ciphertext, identities, or
draft/OAuth content.

## 3. OAuth verification and restricted-scope assessment

Keep OAuth brand verification, sensitive/restricted scope verification, and
the security assessment as separate provider facts. Google may coordinate
them, but one submission or email is not proof of the others.

The scope justification must state the exact user outcome and why a narrower
grant does not work:

- `openid` binds a separately authorized Gmail connection to the immutable
  Google subject rather than to a mutable email label.
- `userinfo.email` supplies the verified account label needed to let the owner
  distinguish independently authorized accounts.
- `gmail.addons.execute` lets the owner deliberately invoke Uredan in Gmail;
  there is no ambient mailbox processing.
- `gmail.addons.current.message.metadata` supplies only metadata for the
  message currently in view; message bodies, quoted history, attachments,
  mailbox search, and background access are excluded.
- `gmail.compose` is needed because an owner prepares a Gmail-owned draft from
  Uredan Task details, outside a current add-on action. The narrower
  `gmail.addons.current.action.compose` grant is bound to the current add-on
  interaction and cannot satisfy that cross-surface outcome. The server calls
  only `users.drafts.create`, has no send code path, and requests the restricted
  grant separately for the selected account.

Prepare and privately retain:

- the exact consent-screen app name, logo, authorized domains, homepage,
  privacy, terms, support, deletion instructions, developer contact, and
  project contact;
- one demo video showing base connection, separate compose escalation, the
  complete reviewed-draft journey, provider-owned editing/sending, disconnect,
  and deletion disclosures; do not show secrets or real content;
- the exact requested-scope list and per-scope justification;
- Limited Use and data-handling responses that agree with the public privacy
  policy and the implementation's retention and deletion behavior;
- the assessor engagement, required assessment tier, remediation record, final
  Letter of Validation, expiry/renewal date, and Google acknowledgement; and
- the OAuth console state read back after submission and after approval.

Record `not submitted`, `submitted`, `changes requested`, or `approved` for
OAuth verification. Record the assessment state independently. A remediation
reply, intake confirmation, invoice, scheduled assessment, or uploaded Letter
of Validation is not Google approval.

## 4. Marketplace listing and review

Build the listing as a draft first. Its app name must match the OAuth consent
screen and Workspace add-on manifest. Listing copy and screenshots must show
only behavior that the staged candidate actually provides. In particular, do
not advertise current-message capture until its provider-supported backlink,
validator, source persistence, and staged web/mobile conformance are complete.

The review package must include:

- accurate short and detailed descriptions, installation and sign-in steps,
  pricing/access disclosure, supported hosts and clients, and known
  limitations;
- correct-size, non-impersonating icon and screenshot assets that reflect the
  staged candidate;
- working homepage, privacy, terms, support, account deletion, and data
  deletion URLs;
- the synthetic reviewer access instructions and private credential handoff;
- a reviewer script for base authorization, compose escalation, review/edit,
  create, Gmail-owned edit/send, reconnect, disconnect, and an error recovery;
- OAuth verification and restricted-scope assessment references supplied in
  the provider portal, not copied into the repository; and
- the draft listing preview/readback, submission timestamp, review response,
  any requested changes, resubmission, approval, publication visibility, and
  final listing URL as separate evidence fields.

Marketplace submission is not approval. Approval is not publication.
Publication is not installation, production flag enablement, or live Uredan
behavior. If the listing is intentionally private or unlisted for a pilot,
record that visibility exactly and do not call it public Marketplace
availability.

## 5. Staged host and draft smoke

Run the matrix against one immutable staged app SHA, one recorded add-on
deployment revision, and the isolated synthetic reviewer owner. A pass on one
surface does not cover another.

| Surface                    | Required smoke                                                                                                                                                                               | Evidence boundary                                                                               |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Uredan desktop web         | Connect a separate Gmail account; inspect health; request compose just in time; preview/edit all draft fields; create; verify acknowledged and uncertain outcomes; reconnect and disconnect  | Screenshot/video plus redacted request and aggregate telemetry references; no live-user content |
| Uredan iOS browser/PWA     | Repeat the Task-details reviewed-draft journey at the supported narrow viewport, including keyboard/focus and returning to Gmail drafts                                                      | Physical-device result; a responsive desktop emulation is not proof                             |
| Uredan Android browser/PWA | Repeat the Task-details reviewed-draft journey at the supported narrow viewport, including keyboard/focus and returning to Gmail drafts                                                      | Physical-device result; an emulator is recorded as emulator-only                                |
| Gmail web add-on           | Open one synthetic message, validate exact account and current-message metadata, review capture, commit task and validated backlink, then prove duplicate and unsafe-link no-commit behavior | Blocked until the capture hard gate is complete                                                 |
| Gmail for iOS add-on       | Repeat the supported contextual-card capture and safe return journey                                                                                                                         | Blocked until the capture hard gate; physical-device proof required                             |
| Gmail for Android add-on   | Repeat the supported contextual-card capture and safe return journey                                                                                                                         | Blocked until the capture hard gate; physical-device proof required                             |
| Browser and MCP parity     | Preview and create the same reviewed fields under equivalent owner, task, account, permission, idempotency, and uncertainty conditions                                                       | Compare versioned result/error shapes; MCP cannot administer Gmail connections                  |

For every provider call, verify the exact method and endpoint against the
allowlist. Confirm that logs, telemetry, screenshots, and traces contain no
task title, draft recipient/body/subject, message/thread ID, email address,
owner ID, access/refresh/current-message token, authorization code, credential
envelope, or raw provider response.

Capture remains blocked if the web backlink works but either supported mobile
host cannot produce and reopen the same account-aware link contract. Record an
unsupported client explicitly; never substitute a guessed URL.

## 6. Protected cohort and exact-SHA release

The staged candidate may proceed only after repository, CI, OAuth,
restricted-scope assessment, Marketplace/add-on availability, and applicable
host smokes have their own passing evidence. Record:

- immutable Git SHA and protected CI run URL;
- database migration-ledger digest and migration-chain verdict;
- exact-SHA app and website staged Production deployment IDs and readiness;
- add-on deployment resource/revision and a digest of its manifest;
- OAuth verification, security assessment, Marketplace review, and listing
  visibility states;
- public privacy/support/terms/deletion URL readbacks;
- feature-flag values and rollout cohort count, without owner IDs;
- reviewer/staged smoke verdicts by surface;
- cleanup-job health for OAuth transactions and encrypted draft commands; and
- the protected production release run and post-release exact-SHA readback.

Enable the smallest explicit owner cohort in this order:

1. `UREDAN_GMAIL_PLATFORM_ENABLED=true`;
2. `UREDAN_GMAIL_ENABLED=true` with a non-empty
   `UREDAN_GMAIL_ROLLOUT_OWNER_IDS` allowlist;
3. `UREDAN_GMAIL_DRAFT_ENABLED=true` only after compose assessment and draft
   conformance; and
4. `UREDAN_GMAIL_CAPTURE_ENABLED=true` only in a future candidate where the
   current configuration guard has deliberately been changed after the full
   capture gate.

Every Vercel deployment environment and every other deployment running with
`NODE_ENV=production` currently refuses an unbounded Gmail cohort. Clearing
`UREDAN_GMAIL_ROLLOUT_OWNER_IDS` is fail-closed, not global release. Only a
local nonproduction process may omit it. A future global release requires an
explicit reviewed contract/code change after cohort evidence; it must not be
simulated by widening or omitting the allowlist.

After protected release, exercise only the synthetic cohort first. Confirm the
live deployment SHA, flag readback, exact provider call, provider
acknowledgement, expected local receipt, aggregate telemetry, cleanup health,
and absence of secret/content logging. A successful deployment or flag readback
without this journey is not a live smoke.

## 7. Kill switch and rollback drill

Capture and draft kill switches are independent and stop future provider work
without deleting local tasks or existing Gmail drafts.

1. Set `UREDAN_GMAIL_DRAFT_ENABLED=false` and verify that browser and MCP draft
   preview/create are unavailable before any provider request. Existing tasks,
   Gmail drafts, content-free receipts, and cleanup jobs remain intact.
2. Keep `UREDAN_GMAIL_CAPTURE_ENABLED=false` (or turn it off in a future
   capture candidate) and verify that the add-on cannot call metadata or commit
   a new linked task. Existing tasks and retained source snapshots remain
   readable.
3. Set `UREDAN_GMAIL_ENABLED=false` to stop new Gmail connection and capability
   work for the cohort. Do not delete accounts or remote provider data as part
   of a flag rollback.
4. Leave the platform and additive tables available while OAuth-transaction and
   encrypted-command cleanup drains. Set
   `UREDAN_GMAIL_PLATFORM_ENABLED=false` only when the product surface itself
   must be removed and cleanup has been accounted for.
5. Read back the deployed flag state, demonstrate zero new provider calls, and
   verify unchanged local tasks and existing Gmail drafts. Record remote token
   revocation separately; a timeout is unconfirmed, not success.

The rollback drill must be run in the isolated cohort before broader release.
Do not use a production customer account to manufacture rollback evidence.

## Evidence ledger

Use one row per immutable candidate. A URL may point to a protected system; do
not paste its confidential contents into the repository.

| Evidence                            | Allowed states                                                                             | Candidate value                                                                           |
| ----------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| Repository implementation           | incomplete / complete at SHA                                                               | Connection/draft complete at `ac7cff97cd9c405aa229cecf7d40450a39bff243`; capture blocked  |
| Local Node 22 checks                | not run / failed / passed                                                                  | Passed for the recorded candidate                                                         |
| Protected exact-SHA CI              | not run / failed / passed                                                                  | Passed: GitHub Actions `33376823727`                                                      |
| Exact-SHA staged app and website    | absent / building / ready / failed                                                         | Ready for the recorded candidate                                                          |
| Add-on deployment                   | absent / test installed / review deployment / published                                    | Test installed on 2026-09-02 for the isolated unpublished probe                           |
| OAuth verification                  | not submitted / submitted / changes requested / approved                                   | Not submitted; isolated tester app remains External/Testing                               |
| Restricted-scope assessment         | not started / in progress / remediation / Letter of Validation issued / accepted by Google | Not started                                                                               |
| Marketplace review                  | draft / submitted / changes requested / approved                                           | Not recorded                                                                              |
| Listing visibility                  | absent / tester-only / private / public                                                    | Absent; unpublished test deployment only                                                  |
| Capture backlink/validator          | blocked / staged web only / staged supported hosts / accepted                              | Staged web only; exact validator, accepted scope/runtime, and mobile hosts remain blocked |
| Desktop web draft smoke             | not run / failed / passed                                                                  | Not recorded                                                                              |
| iOS browser/PWA draft smoke         | not run / failed / passed                                                                  | Not recorded                                                                              |
| Android browser/PWA draft smoke     | not run / failed / passed                                                                  | Not recorded                                                                              |
| Gmail web/iOS/Android capture smoke | blocked / failed / passed per host                                                         | Blocked; web permalink mechanism passed, but no task capture or mobile-host proof ran     |
| OAuth/keyring rotation inventory    | not run / blocked / ready twice / retired                                                  | Not recorded                                                                              |
| Owner cohort                        | disabled / enabled / rolled back                                                           | Not recorded                                                                              |
| Live provider acknowledgement       | absent / uncertain / acknowledged                                                          | Not recorded                                                                              |
| Kill-switch drill                   | not run / failed / passed                                                                  | Not recorded                                                                              |
| Global release                      | protected / approved / released / rolled back                                              | Protected; unbounded cohort rejected                                                      |

Issue GMAIL-06 is not complete while any required row remains blocked or
unrecorded. In particular, deterministic mocks, green CI, a submitted security
assessment, an approved Marketplace listing, a deployed SHA, a cohort flag, and
a live physical-device journey cannot substitute for one another.
