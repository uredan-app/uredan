# Data recovery

A provisioned database is not a recovery plan. This document is Uredan's
recovery contract: what production data recovery must be able to do, how a
drill proves it, what evidence is recorded, and which failures recovery cannot
undo.

Two commands enforce the parts a document cannot:

```sh
pnpm recovery:check
pnpm recovery:audit:hosted
```

`pnpm recovery:check` runs offline in CI. It proves that this document, the
pinned Postgres major version, the drill script, and the recorded drill ledger
still agree. `pnpm recovery:audit:hosted` reads the Vercel environment
inventory and proves that no hosted database/Auth URL in either project
resolves to the recovery endpoint used by a drill and that no hosted
`UREDAN_RECOVERY_*` variable exists. It does not inspect or restrict a Neon
management key's control-plane permissions. Neither command prints a
configured value.

## Recovery facts

Contract values are reviewed here. Evidence values are measured during a drill
and recorded in the [drill ledger](#drill-ledger); this document never claims a
measurement that no drill produced.

| Fact                     | Contract                                                                                                                                                                                                           | Evidence                                                                                                                    |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| Neon project region      | One AWS US East region, so the `iad1` Vercel Functions in both projects stay next to the primary.                                                                                                                  | `endpoint.regionLabel` in drill evidence.                                                                                   |
| Postgres version         | PostgreSQL 17, the same major version CI validates every migration against.                                                                                                                                        | `postgres.majorVersion` in drill evidence; a different major fails the drill.                                               |
| Connection pooling       | The application uses the pooled `DATABASE_URL`. Migrations, audits, and recovery drills use the direct `DATABASE_URL_UNPOOLED` endpoint; a pooled host is refused.                                                 | `endpoint.pooled` is `false` in every accepted drill.                                                                       |
| History retention        | At least seven days of Neon instant-restore history on the production project. The window is a plan setting and longer windows cost storage.                                                                       | Configured window read from the Neon project during the drill and recorded with the drill date.                             |
| Point-in-time recovery   | Any timestamp or LSN inside the history window, restored into a new recovery branch rather than over the production branch.                                                                                        | The restore point column of each ledger row.                                                                                |
| Recovery point objective | Target zero committed transactions lost at the latest safe recoverable point inside the history window. An older chosen point intentionally excludes newer transactions; outside the window the loss is unbounded. | Requested and provider-resolved restore points, reference incident time, and measured lag kept in the private drill record. |
| Recovery time objective  | Four hours from the decision to restore to verified data for the whole production project.                                                                                                                         | Elapsed time between the restore request and a passing verification, recorded per drill.                                    |

Uredan keeps no logical export outside Neon. Everything older than the history
window is unrecoverable, which is a deliberate, recorded limit rather than an
oversight; see [backup deletion limits](#backup-deletion-limits).

## Isolation

A restore contains production data, so restored data is production-class for
handling and must never become an input to another environment.
[ADR 0003](./adr/0003-neon-auth-environment-isolation.md) forbids cloning
production data or identities into previews, and a restore does not create an
exception.

Neon's instant restore works inside one project: a point in the history window
becomes a **new recovery branch** with its own endpoint. That is the recovery
resource a drill uses.

- Create a recovery branch from history. Never restore the production branch in
  place during a drill; an in-place restore replaces live data and is an
  incident action, not a rehearsal.
- The recovery branch lives in the production project. No hosted database/Auth
  URL or application data-plane route may target it. Previews receive
  branch-per-deployment resources and a separate project-scoped key from the
  synthetic development project, so a recovery branch is never a preview
  parent. The production management-key exception below can reach it through
  the provider control plane; it is not provider-side branch isolation.
- Drill database credentials are ephemeral. Create a dedicated role for the drill, keep
  its connection string only in the operator's shell, and revoke it at
  teardown. It never enters `.env*`, a Vercel environment, a GitHub secret, an
  issue, or a pull request.
- `UREDAN_RECOVERY_DATABASE_URL_UNPOOLED` and `UREDAN_RECOVERY_AUTH_BASE_URL`
  are drill-time operator variables. They are deliberately absent from
  `.env.example`, so the environment contract in
  [docs/deployment.md](./deployment.md#environment-contract-checks) rejects
  them in any hosted scope and `pnpm recovery:check` fails if one is added.
- `pnpm recovery:audit:hosted` compares SHA-256 digests of the recovery
  endpoint host against every hosted `DATABASE_URL`, `DATABASE_URL_UNPOOLED`,
  and `NEON_AUTH_BASE_URL` entry in both projects, and rejects any hosted
  variable whose name begins with `UREDAN_RECOVERY_`. A value it cannot read is
  a failure, not an assumption.

### Standing account-deletion key exception

On 2026-11-08 the owner explicitly approved
[ADR 0054](./adr/0054-neon-management-account-deletion.md): the app may hold one
dedicated project-scoped Neon Editor key per environment for automatic,
authenticated owner-requested identity deletion. This is an exception to the
previous no-standing-recovery-access rule. The production key's provider-side
branch, role and restore powers include recovery branches in its project;
those powers persist between drills while the key is configured. A compromised
key could exceed the adapter's intended identity-deletion use. Its fixed API
origin, exact endpoint allowlist and database/Auth/session binding are
application controls, not provider-side permission restrictions.

Actual restores and drill operations remain human-only and owned by
`uredan-operations`. The exception authorizes neither automated recovery nor
recovery data-plane routing, and it does not replace or persist a drill's
read-only database role. No other runtime management key is accepted. Keep
production and synthetic nonproduction keys distinct and confined to their
matching app environments. No other management credential may be configured
in application runtime. CI and human operations retain their separately
authorized credentials; actual recovery actions remain human-only. The secret
owner must track, review, rotate and
revoke the dedicated keys under
[the deployment lifecycle](./deployment.md#account-deletion-management-access).

Restoring into a **separate Neon project** is a different exercise. Neon has no
cross-project instant restore, so it requires a logical export and load, which
means handling an additional production-data copy and measuring that separate
recovery time. ADR 0045 accepts the isolated branch drill in place of the
original separate-project wording in issue #16. Uredan keeps no such export
today. Neon's separate seven-day deleted-project recovery mechanism also
remains untested by this drill; see
[backup deletion limits](#backup-deletion-limits).

## Drill procedure

Run a drill at least once per quarter, before the paid launch, and after any
change to the Neon plan, region, or Postgres major version.

1. Confirm the production project and source branch against the Production
   database endpoint, and confirm that Preview uses the separate synthetic
   development project. Read the actual production region, Postgres major,
   history retention, and available restore range from Neon. Stop if
   they do not meet the recovery facts above; increasing retention does not
   recreate history that has already expired.
2. In a private operator record, record the incident class, reference incident
   time, chosen restore point, and start time. Record the reference-to-restore
   gap as the measured recovery-point lag. A chosen historical point
   deliberately excludes transactions committed after it; the zero-loss RPO
   target is not a guarantee that rewinding preserves those transactions.
   Start the four-hour RTO clock before requesting the restore.
3. In Neon, create a recovery branch from the production project's history at
   the chosen timestamp or LSN, and give it its own compute endpoint:

   ```sh
   neon branches create --project-id <production-project> \
     --name recovery-drill --parent <restore-point-in-UTC> --no-secrets
   ```

   Leave the production branch untouched.

   When selecting compute settings, keep the plan's supported suspend timeout.
   The production Launch project rejected a 60-second timeout during the
   initial setup attempts; its supported 300-second default is used instead.

   Neon resolves a requested timestamp to a WAL position. Read back the
   branch's `parent_timestamp` and `parent_lsn`, record the requested and
   resolved times privately, and use the resolved timestamp in the ledger.
   Refuse a point newer than the safe target. An earlier resolved timestamp
   must have its observed lag recorded; do not claim that a requested
   timestamp and the provider's reported timestamp are identical. See
   [Neon's PITR implementation](https://neon.com/blog/pitr-deep-dive).

4. Rotate inherited login-role passwords on the recovery branch only, so
   production credentials cannot also open the restored copy. Create an
   ephemeral database role on that branch with no superuser, database-creation,
   role-creation, or inherited privileges. Grant it schema usage and read
   access to the five measured tables and migration ledger, set read-only
   transactions and an expiry, and export its **direct** connection string:

   ```sh
   export UREDAN_RECOVERY_DATABASE_URL_UNPOOLED='postgresql://…'
   ```

5. Verify the restored database. The verification runs read-only in a
   repeatable-read transaction and refuses a pooled endpoint, or an endpoint
   that matches a `DATABASE_URL` or `DATABASE_URL_UNPOOLED` present in the same
   shell:

   ```sh
   (umask 077; pnpm --filter @uredan/db db:verify-recovery > <private-evidence-file>)
   ```

   It validates the Neon Auth managed schema, the profile primary key and its
   foreign key to `neon_auth."user"`, the task and subscription owner foreign
   keys, both Stripe unique indexes, the rate-limit primary key and its four
   validated check constraints, and that the restored `drizzle` ledger is a
   prefix of the checked-in migration chain. It then counts auth users,
   profiles, tasks, subscriptions, and rate-limit rows, requires every
   referential-integrity count to be zero, and prints one content-free evidence
   record with its digest.

   The command prints row counts, so redirect it directly to the private
   operator record; do not send its output to shared logs or a chat. Record
   whether the restored Auth users and profile references are consistent,
   without trying to sign in through the restored copy. This checks stored
   Auth schema and references, not an end-to-end Auth service failover.

6. Stop the RTO clock at the first passing verification. Keep the measured
   duration, history-retention setting, recovery-point lag, and full evidence
   record privately; only the ledger receipt below is committed. A passing
   consistency check does not by itself prove the four-hour objective or
   retention setting.
7. Prove isolation while the recovery branch still exists:

   ```sh
   pnpm recovery:audit:hosted
   ```

8. Tear down even if verification or isolation fails: revoke and drop the
   drill role, delete the recovery branch and its endpoint, wait for Neon
   operations to finish, and read back their absence. Run
   `pnpm recovery:audit:hosted` again while the shell still holds the deleted
   endpoint URL for comparison, then unset the drill variables. Never record
   teardown as complete merely because a delete request was accepted.
9. Record the drill in the ledger below and run `pnpm recovery:check`.

A failed drill is a finding, not a retry. Record it with verdict `fail`, fix
the cause, and record the next drill as a new row.

## Drill ledger

Each row is one drill. Only the columns below may be committed: a date, the
restore point, the evidence version, the evidence digest, the verdict, and
whether teardown completed. `pnpm recovery:check` rejects any other content in
this table, which is what keeps customer data out of the repository.

Evidence version `0` records an attempt that failed before the database
verifier produced evidence. Its digest is SHA-256 over the private attempt
record file, and its verdict must be `fail`. It never establishes recovery
proof. Keep these failed attempts when recording a later passing drill.
For a setup rejection before branch creation, the restore-point column is the
requested point rather than a claim that Neon restored it.

Evidence version `1` remains current after the approved key exception. The
verifier's schema/constraint/ledger checks, counts, evidence fields, digest and
hosted database/Auth endpoint comparisons are unchanged. Those measurements
prove database integrity and configured data-plane isolation; they do not
prove that no standing control-plane credential exists. Scoped-key authority
and rollout checks are separate evidence, not new recovery drill measurements.

The full evidence record printed by the drill contains row counts. It is
operational, not public: keep it in the operator's private incident record and
commit only its digest. Never paste it, a connection string, an endpoint id, an
owner id, or task content into an issue, a pull request, a log, or a support
message.

| Drill date | Restore point (UTC)  | Evidence version | Evidence digest                                                  | Verdict | Teardown |
| ---------- | -------------------- | ---------------- | ---------------------------------------------------------------- | ------- | -------- |
| 2026-11-08 | 2026-11-07T23:00:52Z | 0                | 6a4da6fe43d44a16bb263541603949b8f0b8e60f0579c14ccfa6acd5e863b7e0 | fail    | complete |
| 2026-11-08 | 2026-11-07T23:01:59Z | 0                | 1de7f2ca5e04710ad5e47415213982e04e5c6f47f725d58d1d805a52282f0693 | fail    | complete |
| 2026-11-08 | 2026-11-07T23:02:22Z | 0                | ba3e9736c652079120b3eb77a7e2c9fefea9da8713323ecf3821c5fa978d8ff3 | fail    | complete |
| 2026-11-08 | 2026-11-07T23:03:11Z | 1                | de16d438a61fe373e13e8d6e502b1f6302a17e2919424a5a2bc141130bf64c8a | pass    | complete |

A row with the current evidence version and verdict `pass` establishes the
recorded database-verification proof. The complete private operator record
also holds retention readback, requested and resolved restore times, measured
RTO, both isolation audits, and role/resource teardown readback. Check those
alongside the ledger before declaring an incident recovery complete.

## Backup deletion limits

- **Project deletion has a separate, bounded recovery period.** As revalidated
  on 2026-11-07, Neon documents recovery of eligible deleted projects within
  seven days; deletion is permanent after that period, and HIPAA projects are
  excluded. This is distinct from branch history retention and has not been
  rehearsed by the branch drill. Integrations, Data API configuration, and
  scoped credentials can require reconfiguration after undeleting a project.
  Uredan keeps no independent copy, so project loss outside that provider
  mechanism remains unrecoverable. Treat the production project as protected
  infrastructure. See [Neon's deleted-project recovery contract](https://neon.com/docs/manage/projects#recover-a-deleted-project).
- **The history window is the whole retention promise.** Data damaged before
  the oldest point in the window cannot be restored, so silent corruption is
  bounded by detection speed, not by backups.
- **Restoring a branch in place is destructive.** Neon replaces the branch and
  keeps the previous head as a backup branch, which continues to consume
  storage until it is deleted deliberately. A drill creates a recovery branch
  from history instead, so the production branch is never the experiment. A
  recovery branch also consumes storage until teardown deletes it.
- **There is no cross-project instant restore.** Rehearsing recovery into a
  separate project needs a logical export and load, and Uredan keeps none. A
  drill therefore proves that production data can be restored and is intact; it
  does not prove that Uredan could rebuild on another platform.
- **Vercel Blob objects are not in the database.** Attachment metadata and the
  deletion queue are rewound by a restore; the stored objects are not. A
  restore can therefore resurrect a metadata row whose object was already
  deleted, or drop the queue row for an object deleted after the restore point,
  leaving it orphaned. Reconcile the private store after any production
  restore.
- **Neon Auth and push subscriptions have their own authorities.** ADR 0053
  removes payments and billing runtime; restored historical subscription rows
  cannot activate charging or restrict free alpha access. Push
  subscriptions created after the restore point are gone and the device must
  subscribe again. The drill confirms the `neon_auth` managed schema survived
  and that every profile still resolves to an auth user; whether identities
  created after the restore point survive is a property of Neon Auth, so record
  what the drill observed instead of assuming it.
- **Account deletion does not erase historical restore points.** Deleted data
  can remain until the configured history window expires. Before exposing a
  restored branch, reconcile completed privacy deletions so recovery does not
  restore deleted identities or planner records to active use. See the
  [account deletion contract](./account-deletion.md).
- **Browser replicas and sync retention rewind with the data.** A restore
  returns `task_changes`, the per-owner sync retention horizon and checkpoint,
  mutation receipts, and the per-client receipt horizons to the restore point
  together. A browser whose cursor is ahead of the restored head, or whose
  cursor anchor no longer matches, receives a typed cursor reset and rebuilds
  from a snapshot while keeping its outbox. Changes committed after the restore
  point re-apply when that outbox uploads them again, because their sequences
  are above the restored receipt horizon; only a replay older than the 90-day
  receipt retention is refused, into review. See the
  [2026-11-08 amendment to ADR 0010](./adr/0010-offline-first-task-sync.md#2026-11-08-sync-server-cost-and-retention-amendment).
- **Restoring is not rolling back a release.** Application rollback and
  forward-fix stay in
  [docs/deployment.md](./deployment.md#automatic-production-release). Expand-only
  migrations exist so a bad release rarely needs a data restore.

## Secret rotation after a restore

A restore copies production data into a new place and creates a temporary
credential, so it ends with rotation, not with a passing test.

- Revoke the ephemeral drill role and delete the recovery branch. Both are part
  of teardown, and the ledger records teardown as `complete` only when both are
  done.
- Rotate immediately, outside any schedule, if a drill credential or a restored
  connection string reaches source control, build output, logs, screenshots,
  support content, or a preview environment.
- After a **production** restore, rotate the Neon connection and Auth variables
  through the systems of record in
  [Secret rotation ownership](./deployment.md#secret-rotation-ownership), then
  run `pnpm env:audit:hosted` to prove Production and nonproduction isolation
  survived.
- After a production restore, also rotate the dedicated account-deletion
  project key: create an exact-project replacement, validate scope and binding,
  update only Production, then revoke the old key and verify denial. Review
  that the recovery endpoint remains excluded from app database/Auth routing.
  On suspected exposure revoke first; follow ADR 0054's immediate-revocation
  and private incident procedure instead of waiting for a schedule.
- `RATE_LIMIT_SECRET` also signs offline Quick Add binding tokens. Do not
  rotate it as restore hygiene while device-local captures may be pending;
  follow the dual-key plan in
  [docs/deployment.md](./deployment.md#environment-map).
- Restored rate-limit rows are opaque key hashes and remain valid. They expire
  on their own; never repopulate them by hand.

## Incident ownership

`uredan-operations` is the accountable role, exactly as in
[docs/observability.md](./observability.md#alert-policy). It is currently held
by the `uredan` Vercel team owner, who is also the Neon project owner and the
accountable secret-rotation owner. Keep the holder's contact details in the
alerting tool and out of this repository.

The role owns, in order:

1. declaring a data incident and recording the time it was detected;
2. choosing between forward fix and restore, and recording why;
3. running the restore and its verification;
4. reconciling Blob objects, Stripe entitlements, and push subscriptions;
5. rotating credentials and proving hosted isolation;
6. recording the outcome, including a `fail` verdict, in the ledger above.

Only that human role may perform actual restore operations or create/delete a
recovery branch or drill credential. The ADR 0054 account-deletion key is the
explicit standing provider-authority exception, not authorization to use its
restore powers. Drills still use an ephemeral database role and complete
teardown. No automated recovery workflow or broader runtime management use is
authorized.

## Related

- [ADR 0045: Neon backup, restore, and recovery evidence](./adr/0045-neon-backup-restore-and-recovery-evidence.md)
- [ADR 0003: Neon Auth environment isolation](./adr/0003-neon-auth-environment-isolation.md)
- [Deployment guide](./deployment.md)
- [Observability](./observability.md)
- [Security policy](../SECURITY.md)
