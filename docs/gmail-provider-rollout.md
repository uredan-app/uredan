# Gmail provider review and rollout evidence

Status: executable runbook; no external approval or production evidence is
recorded by this document

This runbook turns the delivery boundary in
[ADR 0048](./adr/0048-gmail-explicit-message-capture-and-reviewed-draft-handoff.md)
and its accepted alpha implementation amendment,
[ADR 0050](./adr/0050-alpha-gmail-apps-script-capture-and-source-links.md),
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
- [Build a Google Workspace add-on in Apps Script](https://developers.google.com/workspace/add-ons/how-tos/building-workspace-addons)

## Current boundary

Two separately permissioned outcomes are accepted:

1. **Current-message capture** may run only inside the validated Gmail
   contextual add-on. It may project metadata for the message currently in
   view and must atomically create a canonical task with a provider-supported,
   account-aware Gmail backlink.
2. **Reviewed draft creation** starts in existing Uredan Task details, previews
   exact user-editable fields, and creates one Gmail-owned draft only after a
   second confirmation. Uredan never sends email.

The repository contains the Gmail connection, current-message capture, and
reviewed-draft implementation; browser/MCP parity for retained source and draft
operations; provider contracts; an active versioned Gmail provider manifest;
and default-off production gates. ADR 0050 accepts the Apps Script capture
runtime, exact staged-web backlink shape, additive provider-neutral source
persistence, and a protected alpha capture gate. PR
[#600](https://github.com/uredan-app/uredan/pull/600) merged that candidate as
`c32b185733f4abfa95ef468e00e1b31eb6b8fe95`; its exact merge passed protected
CI, the expand-only production migration chain, and the serialized application
promotion. Current production artifacts remain descendants of that merge.
Those delivery facts do not satisfy staged provider conformance, Google review,
or cohort enablement, and no hosted Gmail flag or credential was configured as
of the 2026-09-12 readback.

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

That result remains **staged web only** provider evidence. ADR 0050 now accepts
the scope and Apps Script runtime for alpha and fixes the exact validator: HTTPS
`mail.google.com`, `/mail/u/<non-negative-account-slot>/`, only the observed
bounded query keys, `view=pt`, and `th` bound to the exact current thread. No
provider-neutral task/link commit or physical Gmail iOS/Android host ran during
the probe. Those remain separate implementation and release gates, not reasons
to infer mobile support or production availability.

Draft rollout also remains off until the restricted-scope and staged
conformance gates below are complete. Local code and tests are not authorization
to set a production flag.

### Verified delivery checkpoint — 2026-09-12

- Repository implementation: PR
  [#600](https://github.com/uredan-app/uredan/pull/600), merged at exact SHA
  `c32b185733f4abfa95ef468e00e1b31eb6b8fe95`.
- Protected candidate CI: [run
  33635633757](https://github.com/uredan-app/uredan/actions/runs/33635633757)
  passed quality/unit, PostgreSQL and migration integration, Storybook
  accessibility, mobile/desktop browser smoke, Vercel previews, and the tested
  merge guard.
- Protected production release: [run
  33636888399](https://github.com/uredan-app/uredan/actions/runs/33636888399)
  revalidated the exact merge, applied the locked hash-verified migrations, and
  promoted Ready `uredan-app` and `uredan-web` production artifacts for that
  SHA. The 2026-09-12 production readback is also Ready at current `main`, which
  is a descendant of the Gmail merge.
- Hosted configuration: the `uredan-app` Production and Preview inventories had
  no `UREDAN_GMAIL_*` or `GOOGLE_GMAIL_*` variables. Gmail therefore remained
  fail-closed; no connection, capture, draft, owner cohort, provider call, or
  live smoke is inferred from deployment readiness.

This checkpoint may be reused only for the immutable repository/release facts
above. Google OAuth verification, restricted-scope assessment, Marketplace
review, add-on deployment, staged provider smoke, protected cohort enablement,
and kill-switch proof still require their own later evidence.

## Exact capability, scope, and endpoint inventory

The reviewer package and Google configuration must match this inventory. Any
additional scope, provider endpoint, browser entrypoint, or behavior requires a
new review before deployment.

| Outcome                  | Exact grant                                                             | Runtime use                                                                        | Current state                               |
| ------------------------ | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------- |
| Connection identity      | `openid`                                                                | Bind an account to the verified immutable Google subject                           | Implemented, default off                    |
| Account label            | `https://www.googleapis.com/auth/userinfo.email`                        | Show a bounded verified email label; email is not identity                         | Implemented, default off                    |
| Contextual host          | `https://www.googleapis.com/auth/gmail.addons.execute`                  | Run the Gmail add-on on an explicit host action                                    | Accepted alpha Apps Script manifest         |
| Settings metadata grant  | `https://www.googleapis.com/auth/gmail.addons.current.message.metadata` | Retain the narrow connection capability declaration                                | Implemented, default off                    |
| Apps Script current item | `https://www.googleapis.com/auth/gmail.addons.current.message.readonly` | Resolve only the exact current message and obtain its provider-generated permalink | Accepted alpha runtime; no thread following |
| Provider HTTPS request   | `https://www.googleapis.com/auth/script.external_request`               | Post one bounded capture command to the exact Uredan HTTPS origin                  | Accepted alpha Apps Script manifest         |
| Reviewed draft           | `https://www.googleapis.com/auth/gmail.compose`                         | Create one reviewed draft from Task details after just-in-time account permission  | Implemented, default off; restricted scope  |

The base Settings connection requests `openid`, `userinfo.email`,
`gmail.addons.execute`, and `gmail.addons.current.message.metadata`. The Apps
Script add-on separately declares execute, current-message readonly,
`script.external_request`, `openid`, and `userinfo.email`. The restricted
`gmail.compose` scope is requested separately and just in time for one selected
account. Consent and reviewer copy must repeat Google's consequence that this
grant can manage drafts and send email. Uredan narrows its own adapter to draft
creation, but must not claim that this narrows the provider-side grant.

The provider operation allowlist is exact:

- the legacy/preparatory HTTP metadata compiler:
  `GET https://gmail.googleapis.com/gmail/v1/users/me/messages/{messageId}`
  with the temporary current-message authority; and
- reviewed draft creation:
  `POST https://gmail.googleapis.com/gmail/v1/users/me/drafts`.

The Apps Script runtime does not expose a generic Gmail API operation. It calls
only `GmailApp.getMessageById` for the exact event message and
`message.getThread().getPermalink()` for its backlink, then discards provider
objects. There is no Gmail send, modify, archive, label, delete, mailbox search,
background scan, body retention, or thread traversal. The application
explicitly excludes `gmail.addons.current.message.action`, `gmail.readonly`,
`gmail.metadata`, `gmail.modify`, `https://mail.google.com/`, and
`gmail.addons.current.action.compose`.

Account administration uses Google's authorization, token, signing-key, and
revocation services. The Uredan browser entrypoints are:

- `GET /api/integrations/gmail/accounts`;
- `POST /api/integrations/gmail/connect`;
- `GET /api/integrations/gmail/callback`;
- `POST /api/integrations/gmail/accounts/{accountId}/reconnect`;
- `POST /api/integrations/gmail/accounts/{accountId}/draft-permission`; and
- `DELETE /api/integrations/gmail/accounts/{accountId}`.

The provider-owned capture entrypoint is
`POST /api/integrations/gmail/add-on/capture`. It verifies a Google identity
token with the exact environment Apps Script OAuth client audience, maps the
immutable subject to a connected account and owner, revalidates the bounded
projection/backlink, and calls the owner-scoped application capability. It is
not a browser-session endpoint.

Reviewed draft parity is versioned as:

| Application capability       | Browser entrypoint                                            | MCP tool                    | MCP grants                            |
| ---------------------------- | ------------------------------------------------------------- | --------------------------- | ------------------------------------- |
| `external_drafts.preview_v1` | `POST /api/task-system/tasks/{taskId}/external-draft/preview` | `external_draft_preview_v1` | `tasks:read`, `external-drafts:write` |
| `external_drafts.create_v1`  | `POST /api/task-system/tasks/{taskId}/external-draft`         | `external_draft_create_v1`  | `tasks:read`, `external-drafts:write` |

`gmail.current_message.capture_v1` records the provider-presentation exemption.
It applies only to receiving the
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
2. Configure the Apps Script add-on with only the scopes in the inventory
   above and one exact external-request allowlist entry for the staged Uredan
   origin. Render the deployment-specific manifest without editing the
   committed production template:

   ```sh
   pnpm gmail:addon:manifest --origin https://<exact-staged-app-host> --output /tmp/uredan-gmail-appsscript.json
   shasum -a 256 /tmp/uredan-gmail-appsscript.json
   ```

   Upload that rendered manifest with the same committed `Code.js`, and record
   its digest with the add-on deployment revision. The renderer rejects paths,
   query strings, credentials, ports, and non-HTTPS origins. Set the Apps Script
   property `UREDAN_CAPTURE_ENDPOINT` to the same origin plus the exact path
   `/api/integrations/gmail/add-on/capture`; the runtime rejects any other path.

3. Confirm `ScriptApp.getIdentityToken()` has the isolated Apps Script OAuth
   client audience configured as `GOOGLE_GMAIL_ADDON_OAUTH_CLIENT_ID`; save the
   identifier privately, never in this file.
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
- `gmail.addons.current.message.metadata` remains the narrow Settings
  connection declaration. The Apps Script runtime needs
  `gmail.addons.current.message.readonly` because the live-verified provider
  permalink is exposed by `GmailThread.getPermalink()`. Uredan resolves only the
  exact event message, never traverses the thread, and retains no message body,
  quoted history, attachment, mailbox search result, or raw provider object.
- `script.external_request` permits the add-on to post one bounded command to
  the exact Uredan HTTPS ingress; no arbitrary destination is configured.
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
validator, source persistence, and claimed-host conformance are complete.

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
| Gmail web add-on           | Open one synthetic message, validate exact account and current-message metadata, review capture, commit task and validated backlink, then prove duplicate and unsafe-link no-commit behavior | Required staged alpha smoke                                                                     |
| Gmail for iOS add-on       | Repeat contextual-card capture; source return stays unavailable unless separately proven                                                                                                     | Physical-device proof required before claiming source return                                    |
| Gmail for Android add-on   | Repeat contextual-card capture; source return stays unavailable unless separately proven                                                                                                     | Physical-device proof required before claiming source return                                    |
| Browser and MCP parity     | Preview and create the same reviewed fields under equivalent owner, task, account, permission, idempotency, and uncertainty conditions                                                       | Compare versioned result/error shapes; MCP cannot administer Gmail connections                  |

For every provider call, verify the exact method and endpoint against the
allowlist. Confirm that logs, telemetry, screenshots, and traces contain no
task title, draft recipient/body/subject, message/thread ID, email address,
owner ID, access/refresh/current-message token, authorization code, credential
envelope, or raw provider response.

Web-alpha capture may proceed without claiming mobile source return. Record an
unsupported client explicitly; never substitute a guessed URL or describe an
unverified mobile host as supported.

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
4. `UREDAN_GMAIL_CAPTURE_ENABLED=true` only after the candidate migration,
   Apps Script audience, provider ingress, exact validator, and staged web
   capture smoke pass for the same SHA and add-on revision.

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
2. Set `UREDAN_GMAIL_CAPTURE_ENABLED=false` and verify that the add-on cannot
   commit a new linked task. Existing tasks and retained source snapshots
   remain readable.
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

| Evidence                            | Allowed states                                                                             | Candidate value                                                                                |
| ----------------------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Repository implementation           | incomplete / complete at SHA                                                               | Complete at merged SHA `c32b185733f4abfa95ef468e00e1b31eb6b8fe95` in PR #600                   |
| Local Node 22 checks                | not run / failed / passed                                                                  | Passed for candidate `f8d083317f110f793314f454bc931573249413d8` on 2026-09-02                  |
| Protected exact-SHA CI              | not run / failed / passed                                                                  | Passed for candidate `f8d083317f110f793314f454bc931573249413d8` in run 33635633757             |
| Exact-SHA staged app and website    | absent / building / ready / failed                                                         | Ready production artifacts promoted for merge `c32b1857` in release run 33636888399            |
| Add-on deployment                   | absent / test installed / review deployment / published                                    | Test installed on 2026-09-02 for the isolated unpublished probe                                |
| OAuth verification                  | not submitted / submitted / changes requested / approved                                   | Not submitted; isolated tester app remains External/Testing                                    |
| Restricted-scope assessment         | not started / in progress / remediation / Letter of Validation issued / accepted by Google | Not started                                                                                    |
| Marketplace review                  | draft / submitted / changes requested / approved                                           | Not recorded                                                                                   |
| Listing visibility                  | absent / tester-only / private / public                                                    | Absent; unpublished test deployment only                                                       |
| Capture backlink/validator          | blocked / staged web only / staged supported hosts / accepted                              | Staged web mechanism and repository validator accepted for alpha; full capture smoke pending   |
| Desktop web draft smoke             | not run / failed / passed                                                                  | Not recorded                                                                                   |
| iOS browser/PWA draft smoke         | not run / failed / passed                                                                  | Not recorded                                                                                   |
| Android browser/PWA draft smoke     | not run / failed / passed                                                                  | Not recorded                                                                                   |
| Gmail web/iOS/Android capture smoke | blocked / failed / passed per host                                                         | Web task capture not run; mobile source-return proof not run                                   |
| OAuth/keyring rotation inventory    | not run / blocked / ready twice / retired                                                  | Not recorded                                                                                   |
| Owner cohort                        | disabled / enabled / rolled back                                                           | Disabled; no hosted Gmail variables were present in the 2026-09-12 Production/Preview readback |
| Live provider acknowledgement       | absent / uncertain / acknowledged                                                          | Not recorded                                                                                   |
| Kill-switch drill                   | not run / failed / passed                                                                  | Not recorded                                                                                   |
| Global release                      | protected / approved / released / rolled back                                              | Protected; unbounded cohort rejected                                                           |

Issue GMAIL-06 is not complete while any required row remains blocked or
unrecorded. In particular, deterministic mocks, green CI, a submitted security
assessment, an approved Marketplace listing, a deployed SHA, a cohort flag, and
a live physical-device journey cannot substitute for one another.
