# ADR 0009: Automatic production releases

- Status: Accepted
- Date: 2026-07-28
- Amended: 2026-08-25
- Supersedes: [ADR 0005](./0005-safe-database-migrations.md) and the production
  delivery statement in [ADR 0001](./0001-turborepo-and-vercel-projects.md)
- Partially superseded by:
  [ADR 0025](./0025-reminder-delivery-production-rollout.md),
  [ADR 0029](./0029-cost-aware-ci-and-preview-build-validation.md), and
  [ADR 0035](./0035-vercel-first-staged-production-builds.md)

## Context

The original release process deliberately separated production migration,
deployment, verification, and promotion behind manual steps. That protected
the migration-first ordering, but a successful merge could remain undeployed
indefinitely and each manual handoff could target a different commit.

Vercel briefly runs old and new versions together. Database changes therefore
still need to be compatible with the deployed version, and a deployment
failure after migration must not require reversing schema.

## Decision

A successful `CI` run for a repository-owned push to `main` triggers one
serialized `Release production` workflow. It checks out the exact CI head SHA,
walks every associated merged pull request back to the previous successful,
controller-owned GitHub Deployment, and requires the release SHA still to be
current before mutating production. A fixed trusted `main` SHA bootstraps the
first automated release. Later successful deployment records advance the
baseline without human configuration; a replay skips its own SHA and verifies
back to the preceding successful record. The provenance chain fails closed on
direct-push gaps, malformed ledger data, and ambiguous merge associations.
For each associated pull request, traversal follows the immutable merge
commit's first parent and requires its second parent to equal the recorded pull
request head. It does not traverse the pull-request API's `base.sha`, which can
remain stale when another pull request merges before GitHub creates the merge
commit. The successful pull-request aggregate records the exact synthetic
merge's first parent and tree on the pull-request head as a run-linked commit
status. Production requires the final merge commit to have that same first
parent and tree. Pull requests may therefore merge in non-linear branch order,
while a base advance or conflict resolution that was not covered by the
successful run still fails closed.

The workflow owns this order:

1. validate the checked-in migration journal and the expand-only SQL policy;
2. connect through `DATABASE_URL_UNPOOLED`, verify Neon Auth, take a fixed
   PostgreSQL advisory lock, pin unqualified product objects to `public`, and
   prove the stored Drizzle hashes are an exact prefix of the local chain;
3. apply all pending migrations transactionally with bounded DDL and statement
   timeouts, then prove the complete ledger again;
4. build both Vercel projects as staged Production deployments for the exact
   SHA without assigning domains;
5. verify deployment metadata, the app's exact checked-in migration-ledger
   prefix and authentication boundary, and the public website;
6. create a versioned GitHub Deployment containing the exact previous and
   staged IDs, public hosts, project IDs, SHA, and workflow identity before the
   first alias mutation;
7. recheck `main` before, between, and after app and website promotion, then
   verify both canonical domains and mark the ledger successful;
8. automatically restore both prior deployments if promotion or
   post-promotion verification fails.

The same workflow also runs a 15-minute watchdog and supports manual recovery.
All triggers share the production concurrency group. Recovery runs before the
emergency stop and before a watchdog checks the current commit's CI result. It
may complete a still-current, healthy two-project promotion, close an attempt
that never changed aliases, or restore a partial/superseded pair. Only after
recovery may a successful current `main` SHA start a new migration and release.

Vercel's native Git deployment from `main` remains disabled so it cannot race
this sequence. Preview deployments remain enabled.

Automatic migrations are deliberately a strict subset. They may create a new
public enum or table, add constraints and indexes only to a table created in
that same migration, or add a nullable metadata-only column to an existing
table. They reject destructive DDL, data backfills or seed data, managed Auth
schema mutations, existing-table indexes, nontransactional operations,
renames, defaults, new non-null columns, and edited migration history.

A change that cannot use that expand-only subset requires a new accepted ADR
and a separately designed online transition. It must not weaken or bypass the
automatic checker.

The migration runner rejects known pooled URL shapes even when they are
mistakenly stored under the unpooled secret name. It pins `search_path` to
`public` and `standard_conforming_strings` to `on` before validating or
executing SQL so PostgreSQL and the policy tokenizer use the same namespaces
and string boundaries.

CI also treats every migration SQL file and Drizzle snapshot already present
on the base branch as immutable. The journal may only append, every appended
migration includes its generated snapshot, and a temporary generation pass
must prove `schema.ts` has no unrepresented changes.

The `production-database` GitHub Environment is storage for the direct
production database URL and one Vercel release token scoped to the owning
account/team, not a human approval gate. Vercel access tokens in the current
plan cannot be restricted to one project, so every CLI operation also pins and
verifies the expected Uredan project ID and root directory. The Vercel child
environment strips GitHub, database, token, secret, password, private-key, and
API-key variables before adding the one selected Vercel token.

GitHub Deployment and status POSTs have no idempotency key. After an ambiguous
response, the controller paginates and sorts the exact task/environment
ledger, reconciles the versioned payload or run-linked CI merge status, and
only retries after proving that the write is absent. A production success
status is written only after freshness, exact canonical aliases, and health
have all been reverified.

The completed product rename starts a Uredan-namespaced deployment ledger and
concurrency group. Historical deployment records are not edited. When the
Uredan ledger is empty, the controller uses the same immutable
`PRODUCTION_RELEASE_BASE_SHA` and must prove every associated merge from the
candidate back to that bootstrap before it may create the first Uredan record
or access the database. A missing, drifted, ambiguous, or non-ancestor
bootstrap therefore fails closed. Once the first Uredan release succeeds,
ordinary controller-owned records advance the baseline exactly as before.

This namespace transition does not authorize rewriting checked-in migration
history. Migration SQL files, snapshots, and journal entries already present
on the base branch remain byte-for-byte and path-for-path immutable.

The current private-repository GitHub plan cannot enforce branch protection or
Environment deployment-branch policies. The external provenance baseline
prevents accidental direct history from releasing, but it cannot protect
secrets from a repository writer who can replace the workflow. A stronger
multi-writer trust boundary requires GitHub Pro or a separately protected
release-controller repository.

## Consequences

- A green current pull-request merge on `main` releases without a button, typed
  confirmation, or environment reviewer. A history with any direct-push gap
  after the trusted baseline may pass CI but cannot enter the production
  release.
- A superseded release may leave a harmless additive migration or staged build,
  but a superseding SHA detected at a promotion checkpoint restores the prior
  deployments. A newer push after the final checkpoint is handled by the next
  serialized release.
- Concurrent, interrupted, and replayed workflows are safe: GitHub serializes
  releases, PostgreSQL serializes migration runners, Drizzle records an
  immutable hash ledger, and the GitHub Deployment recovery record exists
  before aliases can become mixed. A verified same-SHA replay skips migration,
  staging, and promotion.
- Migration or staged verification failure leaves production traffic on the
  previous applications.
- Schema is never reversed automatically. The old application remains valid
  because every accepted migration is expand-only and backward-compatible.
- Cross-project alias assignment is not atomic, so any failure after promotion
  begins requests Vercel rollbacks for every project whose promotion started,
  polls Vercel's alias-job state to completion, and verifies both canonical
  domains. Promotion requests are never blindly repeated after an unknown
  timeout.
- The six-hour job stops starting promotion after four hours so the in-process
  restoration path retains a two-hour reserve. If the runner is lost, the
  watchdog resumes from the pending ledger rather than inventing rollback
  targets from the then-current aliases.
- `PRODUCTION_MIGRATIONS_ENABLED` remains the emergency stop for new database,
  build, and promotion work. It intentionally does not block restoration or
  completion of an alias transition that already began.
