# ADR 0045: Neon backup, restore, and recovery evidence

- Status: Accepted
- Date: 2026-08-26
- Amended: 2026-11-08 — owner-approved account-deletion credential exception

## Context

Production runs on a Neon project with instant restore inside a bounded history
window. Nothing in this repository recorded the region, Postgres version,
pooling rule, retention, recovery point objective, or recovery time objective,
and no restore had ever been exercised. A provisioned database with an untested
restore is an assumption, not a recovery plan.

Rehearsing a restore creates its own risks. The restored copy contains
production data, so it must never become an input to a Preview environment,
and the drill credential is standing access until someone removes it. Recording
the drill honestly also conflicts with privacy if the evidence carries customer
content, connection strings, or identifiers into the repository.

Neon's instant restore also works inside one project. A point in the history
window becomes a new branch with its own endpoint; there is no cross-project
instant restore. Rehearsing into a separate project would require a logical
export and load that Uredan does not keep, so the drill has to be defined
against the mechanism that actually exists.

[ADR 0003](./0003-neon-auth-environment-isolation.md) already forbids cloning
production data or identities into previews, and
[ADR 0044](./0044-hosted-environment-contract-checks.md) established that
hosted configuration is proven by a fail-closed, value-blind check rather than
by review. Recovery needs the same treatment.

## Decision

Keep the recovery contract in `docs/recovery.md` and prove the parts a document
cannot hold with two commands.

`pnpm recovery:check` runs offline in CI. It proves that the documented facts,
the Postgres major version pinned by the drill script, the major version CI
validates migrations against, and the recorded drill ledger still agree. It
also rejects any content in the ledger other than a date, a restore point, an
evidence version, a digest, a verdict, and a teardown state, which is what
keeps customer data out of the repository.

`pnpm --filter @uredan/db db:verify-recovery` is the drill itself. It connects
only to `UREDAN_RECOVERY_DATABASE_URL_UNPOOLED`, refuses a pooled endpoint or
an endpoint matching the configured production database, and runs read-only in
a repeatable-read transaction. It validates the Neon Auth managed schema, the
reviewed profile, task, subscription, and rate-limit constraints by name, and
that the restored migration ledger is a prefix of the checked-in chain. It then
proves referential integrity is intact and prints one content-free evidence
record with a digest over its canonical form.

`pnpm recovery:audit:hosted` proves isolation by comparing SHA-256 digests of
the recovery endpoint host against every hosted database and Auth URL in both
Vercel projects, and by rejecting any hosted variable named `UREDAN_RECOVERY_*`.
An entry it cannot read is a failure rather than an assumption.
This is a data-plane configuration check; it does not prove that a management
credential lacks control-plane access to the recovery branch.

A drill restores into a new recovery branch created from history, never over
the production branch, and uses an ephemeral role. The recovery branch lives in
the production project. No deployment database/Auth configuration or
application data-plane route may target it; previews receive branch-per-deployment
resources and a separate project-scoped key from the synthetic development project. Every
drill ends in teardown and rotation. Only the `uredan-operations` role runs
them, and only the evidence digest is committed; the full record with its row
counts stays in the operator's private incident record.

### Owner-approved standing-key exception — 2026-11-08

The owner explicitly approved the scoped-key exception in
[ADR 0054](./0054-neon-management-account-deletion.md) for tested automatic
owner-requested account deletion. One dedicated project-scoped Neon Editor
key per environment may remain in the authenticated app's matching server
environment. Its provider-side powers include project branches, database
roles and restore operations, including recovery branches in that project.
There is therefore standing production recovery control-plane authority while
this key is configured. The adapter's fixed API origin, exact endpoint
allowlist and live database/Auth/session binding constrain the application,
not the provider credential; compromise could exceed identity deletion.

This is the only runtime management-key exception. It does not authorize the
adapter, automated workflows or an agent to perform restores or drill
operations. Actual recovery actions remain human-only under
`uredan-operations`, and drill database roles remain ephemeral, read-only and
revoked at teardown. No recovery endpoint or drill credential enters hosted
database/Auth configuration. Production and nonproduction projects and keys
remain separate. The accountable secret owner records key IDs and scope
privately, rotates and revokes them under ADR 0054, and replaces them with a
narrower provider-supported credential when available.

## Consequences

- Recovery has a stated region, Postgres version, pooling rule, retention,
  RPO, and RTO, and a machine-checked way to keep them from drifting.
- Until a ledger row exists with the current evidence version and a `pass`
  verdict, `pnpm recovery:check` reports production recovery as provisioned but
  unproven. The repository states the truth instead of implying coverage.
- Changing what the drill measures means raising `RECOVERY_EVIDENCE_VERSION`,
  which marks every earlier drill as historical rather than current evidence.
- Drills need a person and an ephemeral database role. Apart from ADR 0054's
  explicit standing project Editor exception, no runtime credential or
  automated workflow receives production recovery authority. Provider-side
  recovery authority on that exception is broader than its permitted use.
- The evidence digest is a tamper-evident receipt, not something CI can
  recompute. It binds a recorded drill to the exact record the operator saw.
- Project deletion, damage older than the history window, Vercel Blob objects,
  and Stripe entitlements remain outside what a restore can undo. They are
  recorded as limits in `docs/recovery.md` rather than treated as covered.
- A drill proves that production data can be restored and is intact inside
  Neon. It does not prove that Uredan could rebuild on another platform, which
  would need a logical export this decision deliberately does not add.

## Implementation notes — 2026-11-08

Setup failures before the database verifier produces evidence use ledger
evidence version `0`, a digest of the private attempt record, and a mandatory
`fail` verdict. These records preserve failed attempts and cannot count as
current database-verification proof.

Neon now documents a separate seven-day recovery period for eligible deleted
projects. The runbook records the current provider limits and integration
reconfiguration requirements. Neither that provider mechanism nor an
independent export is covered by the accepted isolated-branch drill.

The account-deletion key exception changes the recovery threat model, not the
database verifier's measurements, evidence fields, canonical digest or hosted
endpoint comparison. `RECOVERY_EVIDENCE_VERSION` remains `1`; the recorded
drills still prove their measured database integrity and data-plane
configuration isolation. They do not prove absence of control-plane authority
or approval of a newly configured key, which requires its separate scoped-key
readback and guarded rollout evidence.
