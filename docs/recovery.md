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
inventory and proves that no hosted variable in either project resolves to the
recovery endpoint used by a drill. Neither command prints a configured value.

## Recovery facts

Contract values are reviewed here. Evidence values are measured during a drill
and recorded in the [drill ledger](#drill-ledger); this document never claims a
measurement that no drill produced.

| Fact                     | Contract                                                                                                                                                               | Evidence                                                                                        |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Neon project region      | One AWS US East region, so the `iad1` Vercel Functions in both projects stay next to the primary.                                                                      | `endpoint.regionLabel` in drill evidence.                                                       |
| Postgres version         | PostgreSQL 17, the same major version CI validates every migration against.                                                                                            | `postgres.majorVersion` in drill evidence; a different major fails the drill.                   |
| Connection pooling       | The application uses the pooled `DATABASE_URL`. Migrations, audits, and recovery drills use the direct `DATABASE_URL_UNPOOLED` endpoint; a pooled host is refused.     | `endpoint.pooled` is `false` in every accepted drill.                                           |
| History retention        | At least seven days of Neon instant-restore history on the production project. The window is a plan setting and longer windows cost storage.                           | Configured window read from the Neon project during the drill and recorded with the drill date. |
| Point-in-time recovery   | Any timestamp or LSN inside the history window, restored into a new recovery branch rather than over the production branch.                                            | The restore point column of each ledger row.                                                    |
| Recovery point objective | Zero committed transactions lost for an incident detected inside the history window. Outside the window the loss is unbounded, so the window is the retention promise. | The distance between the chosen restore point and the incident, recorded per drill.             |
| Recovery time objective  | Four hours from the decision to restore to verified data for the whole production project.                                                                             | Elapsed time between the restore request and a passing verification, recorded per drill.        |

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
- The recovery branch lives in the production project, which no Preview
  deployment can reach. Previews receive branch-per-deployment resources from
  the separate development project, so a recovery branch is never a preview
  parent, and no Vercel environment variable points at it.
- Drill credentials are ephemeral. Create a dedicated role for the drill, keep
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

Restoring into a **separate Neon project** is a different exercise. Neon has no
cross-project instant restore, so it requires a logical export and load, which
means production data on an operator machine and an RTO measured in hours
rather than seconds. It is the only way to rehearse recovery from project
deletion, and Uredan keeps no such export today; that limit is recorded under
[backup deletion limits](#backup-deletion-limits) rather than implied to be
covered.

## Drill procedure

Run a drill at least once per quarter, before the paid launch, and after any
change to the Neon plan, region, or Postgres major version.

1. Record the intent: the restore point being rehearsed and the incident class
   it stands for. Start the RTO clock.
2. In Neon, create a recovery branch from the production project's history at
   the chosen timestamp or LSN, and give it its own compute endpoint:

   ```sh
   neon branches create --name recovery-drill --parent 2026-08-19T04:00:00Z
   ```

   Leave the production branch untouched.

3. Create an ephemeral database role for the drill and export its **direct**
   connection string:

   ```sh
   export UREDAN_RECOVERY_DATABASE_URL_UNPOOLED='postgresql://…'
   ```

4. Verify the restored database. The verification runs read-only in a
   repeatable-read transaction and refuses a pooled endpoint, or an endpoint
   that matches a `DATABASE_URL` or `DATABASE_URL_UNPOOLED` present in the same
   shell:

   ```sh
   pnpm --filter @uredan/db db:verify-recovery
   ```

   It validates the Neon Auth managed schema, the profile primary key and its
   foreign key to `neon_auth."user"`, the task and subscription owner foreign
   keys, both Stripe unique indexes, the rate-limit primary key and its four
   validated check constraints, and that the restored `drizzle` ledger is a
   prefix of the checked-in migration chain. It then counts auth users,
   profiles, tasks, subscriptions, and rate-limit rows, requires every
   referential-integrity count to be zero, and prints one content-free evidence
   record with its digest.

5. Stop the RTO clock at the first passing verification.
6. Prove isolation while the recovery project still exists:

   ```sh
   pnpm recovery:audit:hosted
   ```

7. Tear down: revoke the drill role, delete the recovery branch and its
   endpoint, and unset the drill variables. Run `pnpm recovery:audit:hosted`
   again after teardown.
8. Record the drill in the ledger below and run `pnpm recovery:check`.

A failed drill is a finding, not a retry. Record it with verdict `fail`, fix
the cause, and record the next drill as a new row.

## Drill ledger

Each row is one drill. Only the columns below may be committed: a date, the
restore point, the evidence version, the evidence digest, the verdict, and
whether teardown completed. `pnpm recovery:check` rejects any other content in
this table, which is what keeps customer data out of the repository.

The full evidence record printed by the drill contains row counts. It is
operational, not public: keep it in the operator's private incident record and
commit only its digest. Never paste it, a connection string, an endpoint id, an
owner id, or task content into an issue, a pull request, a log, or a support
message.

| Drill date | Restore point (UTC) | Evidence version | Evidence digest | Verdict | Teardown |
| ---------- | ------------------- | ---------------- | --------------- | ------- | -------- |

No drill has been recorded yet. Until a row exists with the current evidence
version and verdict `pass`, production recovery is provisioned but unproven,
and `pnpm recovery:check` reports it as such on every run.

## Backup deletion limits

- **Deleting the Neon project deletes its history.** There is no undelete and
  no copy elsewhere. Project deletion is the one failure this contract cannot
  recover from; treat the production project as protected infrastructure.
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
- **Stripe, Neon Auth, and push subscriptions have their own authorities.** A
  signed Stripe webhook remains the authority for entitlements, so restored
  subscription rows must be reconciled rather than trusted; while
  `UREDAN_BILLING_MODE=disabled` there are no paid entitlements to lose. Push
  subscriptions created after the restore point are gone and the device must
  subscribe again. The drill confirms the `neon_auth` managed schema survived
  and that every profile still resolves to an auth user; whether identities
  created after the restore point survive is a property of Neon Auth, so record
  what the drill observed instead of assuming it.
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

Only that role may create or delete a recovery branch or a drill credential. No
automated workflow holds a production restore credential: the drill is run by a
person with an ephemeral role, so there is no standing access to revoke later.

## Related

- [ADR 0045: Neon backup, restore, and recovery evidence](./adr/0045-neon-backup-restore-and-recovery-evidence.md)
- [ADR 0003: Neon Auth environment isolation](./adr/0003-neon-auth-environment-isolation.md)
- [Deployment guide](./deployment.md)
- [Observability](./observability.md)
- [Security policy](../SECURITY.md)
