# Account deletion and portability proof

Reviewed 2026-11-08 for [issue #23](https://github.com/uredan-app/uredan/issues/23).

**Configured scoped-key exception; release pending.** The owner explicitly
approved the dedicated project Editor exception on 2026-11-08 in
[ADR 0054](./adr/0054-neon-management-account-deletion.md), amending ADR 0045.
Its broader standing branch, role and restore authority is provider-side;
the adapter's endpoint allowlist limits application behavior. Actual recovery
operations remain human-only, with ephemeral drill database roles and no
recovery data-plane routing. The initial two purpose keys remain revoked and
their four old Production/Preview entries removed. Distinct fresh replacement
keys are configured only in their matching Production/Preview scopes, with
scope/binding readback and strict hosted isolation verified on 2026-11-08.
The synthetic identity results below remain historical evidence; no production
identity or planner data was mutated. Normal exact-head CI and guarded release
remain required.

## Current contract

Uredan is free alpha with no time limit under ADR 0053. Account deletion has no
payment-provider or renewable-billing cancellation dependency. Historical
subscription records remain in the additive database schema and the frozen
[version 1 data export](./account-data-export.md), and cascade with the owner.
They do not activate charging or control current access.

The owner may first download their export at **Settings -> Account -> Download
data export**. It is the same owner-scoped, rate-limited application capability
available through MCP; the file contains planner preferences, tasks, ordering,
completion and legacy subscription metadata, with explicit secret exclusions.
An export already saved to a device cannot be recalled after deletion.

**Delete my account -> Delete permanently** is the only browser deletion
journey. The server accepts only a same-origin request with a validated Neon
session and the current owner/session-bound scope token. Ownership is never
accepted from request input. The route rate-limits before acquiring a durable
owner deletion claim; a concurrent attempt receives a conflict instead of
starting a second cleanup. Account administration remains available for a
read-only owner. It uses the account-administration MCP exemption accepted by
ADR 0012; deletion is not an assistant task tool.

## Server sequence and failure recovery

Before sending DELETE, the browser transaction checks pending outbox and
conflict records without discarding them. Pending device work blocks deletion
in the existing confirmation with instructions to sync, review or copy it from
Planner or Offline capture. Records and the active session remain intact; no
purge, fence or network deletion occurs. With no pending work, the existing
privacy-preserving local clear/fence happens before the network request.

The independently merged pending-device guard above remains in effect. The
[ADR 0054](./adr/0054-neon-management-account-deletion.md) adapter first
preflights a nonexpired, uncached provider session created within 24 hours and
matches the owner/session already validated by the route. It resolves the
current Auth endpoint inside the environment's pinned project, verifies its
compute host against the actual application database URL and optional unpooled
URL, and requires that exact branch's Auth URL/database name to match. A
missing credential, branch/database mismatch or stale session stops before
local connection removal. A stale session gives an inline instruction to sign
out and sign in with Google again. Preview derives the branch from its
integration-provisioned endpoint, never a shared configured branch ID.

1. Fence connection mutation for this owner. Remove this owner's local Calendar,
   Gmail, GitHub, Linear and Slack connection/source authority, and revoke
   connected MCP access. Required local purge or MCP revocation failure stops
   before identity deletion. Provider cleanup is idempotent. Unconfirmed remote
   provider revocation may proceed after local credentials have been purged;
   review or revoke Uredan in the provider's account settings if necessary.
2. Prepare private attachment deletion in the durable outbox. Queue entries
   remain inactive while the owner's profile exists. Preparation failure stops
   before identity deletion.
3. Revalidate the same uncached, fresh owner/session, then call only the
   supported branch-scoped Neon management user-deletion endpoint. The adapter
   uses a dedicated server-only project-scoped key (broader project Editor
   authority, explicitly accepted in ADR 0054). Only its OpenAPI and live-verified 204
   completion response is success; no redirect, unverified 200 or missing-user
   response substitutes for proof. The generic browser Auth proxy rejects
   deletion, verification callbacks and admin-removal paths. The browser Auth
   client has no direct identity deletion shortcut.
4. Auth identity deletion cascades through the profile foreign key and owned
   product rows. The attachment outbox deliberately has no cascading owner
   foreign key; activate it after deletion. Its worker also recognizes a missing
   profile, so losing the activation response cannot strand prepared cleanup.

An Auth rejection leaves identity, profile and canonical tasks intact; already
removed connections, source projections or grants are not rolled back. Reopen
Planner online to restore the cleared device replica and reconnect providers
as needed. A retry with the current signed-in session safely repeats cleanup.
If the session is too old for Neon deletion, sign out, sign in with Google and
retry. Never weaken provider freshness requirements to make a test pass.

A timeout or lost Auth response is an **unconfirmed** outcome, not proof that
identity and data survived. If Auth committed, cascades have already happened
and old sessions cannot retry. Reconnect to establish current state; an
operator must inspect the minimal private identity/deletion evidence before
claiming either success or preservation. Attachment queue activation failure
also occurs after identity deletion and is recovered by the worker's missing-
profile predicate. The route does not recreate a deleted identity or product
records as an error rollback.

## Retention and identity verification

Deletion removes active owned database records, not data from an independent
provider's account. External GitHub issues, calendar events, Gmail messages,
Linear issues and Slack messages remain authoritative at their providers.
Private blobs are removed asynchronously through the retryable cleanup worker;
failed objects remain queued. Shared provider installation state can outlive one
owner when it serves other independently authorized users. Privacy-preserving
rate-limit hashes and bounded operational logs follow their separate retention
policy rather than the profile cascade.

Neon point-in-time history can retain deleted records until the configured
production history window expires. There is no per-user erasure of historical
restore points. Recovery branches are production-class data, must be torn down,
and must never republish deleted identities or product data without reconciling
deletions. [Recovery and backup limits](./recovery.md#backup-deletion-limits)
apply; downloaded exports, browser data on other devices, support correspondence
and provider-owned records are separate copies. Do not promise instant deletion
of every copy or a fixed backup period without checking hosted retention.

Prefer authenticated self-service export and deletion as identity verification.
For an access-loss or other privacy request, contact the public support route
and establish control of the affected Google identity through a private,
account-specific verification process before disclosing or deleting data. An
email address, task title or public profile alone is not authority. Never ask
for a password, OAuth code, session cookie, token, payment credential or full
task contents. Keep only a private request reference, verified scope, action,
result and retention deadline; do not put user evidence in GitHub or telemetry.
The support/privacy operations runbook owns assignment and request tracking.

## Verification evidence

The following historical automated and hosted evidence uses synthetic data only:

- Auth boundary tests block direct deletion/callback aliases without contacting
  the provider and bind management calls to the actual database/Auth branch.
  They cover missing configuration, metadata mismatch, freshness, expired and
  switched sessions, confirmed completion, definite rejection and uncertain
  mutation results without exposing credentials or provider error bodies.
- Account route tests cover cleanup ordering, owner/session/origin checks,
  local cleanup failures, Auth rejection followed by retry, and failure after
  identity deletion without an unsafe rollback.
- The existing PostgreSQL export integration suite also seeds two owners with
  tasks, Lists, labels, due/checklist/Trash metadata, work sessions, provenance,
  private attachment metadata, planning progress and legacy subscriptions. It
  deletes one synthetic managed-Auth fixture row through the complete migration
  chain, checks all migrated owner columns for leftovers, preserves the second
  owner's complete export, and verifies the attachment outbox can drain.
  A database-side deletion rejection proves rollback, dormant blob cleanup and
  retry. This suite runs in the required PostgreSQL CI lane.

Local mock auth and the PostgreSQL Auth-table fixture are not hosted evidence.
The isolated synthetic Preview run on 2026-11-08 exercised the real provider
and deployed canonical route at commit
`3883560b11e9bc95b1a8ba84105202c3e790dee7`, deployment
`dpl_G8i93yuh9tLv8pSroUatefx29bfL`:

| Scenario                                         | Observed result                                                                        |
| ------------------------------------------------ | -------------------------------------------------------------------------------------- |
| Dedicated scoped key, own nonproduction project  | GET 200                                                                                |
| Same scoped key, production project              | GET 404 (denied)                                                                       |
| Two new synthetic provider identities            | Signup 200 each; no email sent                                                         |
| Canonical task creation and portable export      | 201 and schema-valid 200 for each owner                                                |
| Direct Auth deletion bypass                      | 403                                                                                    |
| Wrong session-bound deletion intent              | 409; subsequent export still contains the task                                         |
| Canonical subject deletion                       | 204; old session export 401                                                            |
| Independent control owner afterward              | Export 200 with its unchanged task                                                     |
| Control cleanup through the same canonical route | 204; old session export 401                                                            |
| Final database readback                          | All 80 owner-column checks have zero fixture rows; zero identities, profiles and tasks |

Both fixture identities were removed through the canonical route. Provider
configuration was unchanged; production was untouched. Passwords, cookies,
session responses and the temporary database credential were erased after
readback. Content-free evidence digest:
`7ebeabfc89b2f526f47839d5b695cc80c583f50f7e84603b53abacc365482516`.

The first run had found provider self-service `delete-user` returned 404 and
proved identity/data preservation; its exact-fixture management teardown was
not counted as canonical success. That finding led to ADR 0054 and the
successful rerun above. The test uses supported email/password signup only
on the already configured synthetic Preview; it does not prove Google OAuth
acceptance (issue #13), connected-provider live revocation, or deletion of a
production account. On the same date, a separate dedicated production-scoped
key was temporarily stored only in Production and verified read-only: own-project metadata
200, nonproduction-project denial 404, and exact Auth/actual database/unpooled/
endpoint/project/branch binding. At that time the Preview pair was preserved. The strict
hosted audit passed with 14 required isolation proofs; 29 existing optional
unreadable values remained reported separately, without relaxing required
checks. These setup and audit results are historical: both purpose keys were
subsequently revoked, each token returned 401, and all four new environment
entries were removed. Preexisting keys and configuration were preserved. All
transient fixture and key files were erased. The owner subsequently approved
the explicit scoped-key exception in ADR 0054. Replacement provisioning and
fresh readback are recorded separately below; historical fixture and audit
results do not establish that a replacement key is configured or validated. Never inject a
failure into shared production Auth or delete another person's account for
acceptance testing.

### Replacement credential rollout — 2026-11-08

After contract and helper review, two fresh dedicated project-scoped keys were
created with explicit project IDs. Each passed own-project metadata GET 200
and opposite-project GET 404; metadata readback confirmed its exact name and
project. Only four new `uredan-app` entries were added: the pinned project ID
and encrypted, privately audit-readable key in Production and separately in
Preview. Development, web, Storybook and all preexisting keys/configuration
were unchanged. Both initial purpose keys remain retired.

Read-only production verification matched the configured actual database,
unpooled database, Auth base URL, endpoint, project and branch using the new
production key. The unchanged provider adapter and canonical route are
byte-identical to the historical `3883560b` live proof; no identity fixtures
were repeated and no production identity, planner data or restore operation
was mutated.

Fresh and independently repeated strict hosted audits passed: app 68 variables
and 14 required isolation proofs, web four variables, zero violations. The
29 existing optional unreadable app values remain reported separately; no
required comparison was weakened. Independent readback confirmed exactly four
matching entries, encrypted keys/plain project IDs and both initial keys still
retired. Token-free lifecycle metadata, including the next 90-day rotation
date, is stored privately with directory mode `0700` and file mode `0600`; no
reminder or automation was created. Receipt digest:
`ebd2321d32506f98527b45db0765e170b40e8d36481a63259c055ca6cada6745`.

This is configuration/readback evidence, not a production deletion or new
recovery-drill measurement. Final promotion follows exact-head CI and the
normal guarded release.
