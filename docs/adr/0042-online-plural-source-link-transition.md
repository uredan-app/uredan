# ADR 0042: Online plural external-source link transition

Superseded in part by
[ADR 0050](./0050-alpha-gmail-apps-script-capture-and-source-links.md): new
Gmail and later provider-neutral links may use an additive generic authority
while this transition remains authoritative for legacy GitHub links.

- Status: Accepted
- Date: 2026-08-24
- Extends:
  [ADR 0040](./0040-bounded-provider-integration-platform.md)

## Context

ADR 0040 accepts a future state in which one canonical Uredan task can retain
several exact external-source links while one exact external identity has at
most one active linked task. The compatibility release in PR #488 added
provider instance, resource type, immutable provider resource ID, link state,
relationship mode, direction-policy version, and provider-subject identity.
The current GitHub writer dual-writes those nullable fields, current readers
select a deterministic compatibility origin, and the legacy unlink path fails
closed if it ever observes more than one active link. PR #495 adds the pure,
exact-version lifecycle planner without a writer or reachable capability.

The production table still enforces the GitHub v1 storage contract:

- `task_external_work_links.item_id` is not null;
- `task_external_work_links_owner_task_unique` permits one link per task; and
- `task_external_work_links_owner_item_unique` permits one link per observed
  GitHub item.

Those constraints protect the deployed writer, but they prevent detached link
history, non-GitHub identities without a legacy `external_work_items` row, and
many sources on one task. Removing them directly is unsafe. The current
available-work anti-join, refresh, retention cleanup, mutation receipts, legacy
unlink output, task projection, browser schema, and offline schema still use
the legacy item or singular task projection. A nullable-`item_id` row would be
invisible to several of those paths. A detached row can also keep a restricted
item alive while a cleaner written for physical unlink assumes no reference
remains.

ADR 0009 rejects existing-table indexes, constraint removal, and `DROP NOT
NULL` from the ordinary automatic migration subset. PostgreSQL cannot add a
unique constraint as `NOT VALID`, and a partial unique index cannot later be
attached as a table unique constraint. The replacement must therefore be an
explicit online preparation followed by a short, exact cutover.

The raw exact identity is also too large for a safe B-tree uniqueness key at
the accepted UTF-8 bounds. Provider instance and immutable resource ID may each
contain up to 512 characters, while PostgreSQL B-tree index tuples have a much
smaller page-dependent limit. Truncation, case folding, or a fuzzy identity is
not acceptable.

## Decision

Use five separately deployable phases. No phase may be collapsed with a later
phase merely because a test database is small.

### 1. Read-only inventory

Ship a manually invoked, read-only transition audit before adding or removing
schema constraints. It must:

- verify that the transition-critical public link and external-item tables,
  `item_id` nullability/default, ownership keys, legacy unique constraints and
  checks, canonical columns, and link-state columns have the exact expected
  starting shape;
- report only aggregate counts for nullable or invalid canonical identities,
  nullable item references, invalid policy/link versions, invalid link states,
  detached links, active task multiplicity, active legacy-item collisions,
  exact-identity collisions, canonical link/item mismatches, foreign-key
  orphans, and missing, invalid, or duplicate canonical external-item rows;
- never return or log individual owner IDs, task IDs, link IDs, item IDs, or
  provider resource IDs, and never read titles, URLs, account labels,
  credentials, or raw provider content; and
- fail closed with a static error when the starting schema is unexpected or a
  cutover blocker is present.

The audit labels its result `legacy_inventory` and reports whether that
inventory is clean; it never claims that later digest, index, constraint, or
capability phases are ready. It is not added to the automatic production
release yet. An unclean inventory must not block unrelated application releases
before the repair phase exists.

### 2. Digest and compatibility release

Add a nullable `source_identity_digest` to source links in an ordinary
expand-only migration. The digest is a storage/index surrogate; the raw exact
identity remains authoritative.

The v1 digest is lowercase hexadecimal SHA-256 of the UTF-8 bytes produced by
ECMAScript `JSON.stringify` for this exact array:

```text
[
  "uredan-source-identity-v1",
  ownerId,
  provider,
  providerInstance,
  resourceType,
  immutableProviderResourceId
]
```

`ownerId` is the canonical lowercase, hyphenated PostgreSQL UUID text. Every
other element is the already validated canonical string, without trimming,
case folding, Unicode normalization, URL inference, display-name fallback, or
serializer-specific escaping. Implementations in another language must
reproduce the well-formed ECMAScript serialization bytes exactly. Stored text
is valid PostgreSQL UTF-8, so an unpaired surrogate is not an accepted input.
Including the owner prevents the stored digest from becoming a cross-owner
correlation key. A digest conflict is always checked against the raw tuple. If
two different raw identities ever produce the same digest, the operation fails
closed with a static collision result; it never merges the resources.

Before any nullable-item, detached-history, or plural writer exists, deploy all
of the following together:

- dual-write the digest from every retained link writer and lazily repair it
  only when the exact provider identity is re-confirmed;
- make available-work exclusion and deduplication use the exact identity while
  retaining the legacy item path;
- make refresh, retention, disconnect, account deletion, and cleanup
  distinguish active and detached links and tolerate a nullable legacy item;
- keep `item_id` on active GitHub compatibility links, while making a future
  detach or relink atomically clear the old link's `item_id` only after its raw
  exact identity and digest are complete; detached history then cannot block
  deletion of the legacy item through the retained `ON DELETE RESTRICT`
  foreign key;
- keep the singular task projection deterministic and keep legacy unlink
  fail-closed when the task does not have exactly one compatible active link;
- inventory every retained link and external item, repair their canonical
  identity nulls plus every link digest without a migration-time data update;
  and
- keep plural, detached, relink, and nullable-item writes behind an unavailable
  platform capability.

The non-behavioral prerequisites for this phase may ship in smaller additive
releases while that capability remains unavailable. The first such expand
release adds only the nullable, no-default digest column, the authoritative v1
serializer and golden vectors, and a manually invoked `digest_inventory`
audit. It does not dual-write, repair, index, expose, or consume a digest in a
runtime path. Existing retained links are therefore expected to appear as
`missingSourceIdentityDigestRows` until the later compatibility release repairs
them after provider re-confirmation. A clean empty-database inventory proves
only the reviewed schema and algorithm; it does not complete phase 2 or make a
plural capability ready. Every compatibility behavior listed above must still
be deployed before any nullable-item, detached-history, or plural write becomes
available.

### 3. Online index and constraint preparation

Only after the repair inventory is clean, run one exact, idempotent production
preparation under the existing migration advisory lock. It creates and verifies
these exact replacement indexes:

- `task_external_work_links_owner_active_digest_unique`, created with `CREATE
UNIQUE INDEX CONCURRENTLY` on `(owner_id, source_identity_digest)` where
  `source_identity_digest IS NOT NULL AND (state IS NULL OR state = 'active')`;
- `task_external_work_links_owner_active_item_unique`, created with `CREATE
UNIQUE INDEX CONCURRENTLY` on `(owner_id, item_id)` where `item_id IS NOT NULL
AND (state IS NULL OR state = 'active')`; and
- `task_external_work_links_owner_task_state_idx`, created with `CREATE INDEX
CONCURRENTLY` on `(owner_id, task_id, state, relationship_mode, created_at,
id)` for plural reads and exact unlink.

The preparer inspects the schema and blocker inventory again, adopts only an
exact valid/ready index, removes only an invalid same-named interrupted build,
and rejects every unexpected same-named object. It never drops a live legacy
constraint. A failure leaves plural writes unavailable and may be retried.

This phase also adds the following exact checks as `NOT VALID`, then validates
them in separately observable online preparation steps:

- `task_external_work_links_state_valid` accepts exactly three compatibility
  states. A genuine legacy row has null state, relationship mode, direction
  policy, and detach metadata. An active row has a valid relationship mode and
  direction-policy version with null detach metadata. A detached row has the
  same complete provenance plus an allowlisted reason and a detach timestamp
  between creation and update. Every row also has `updated_at >= created_at`.
- `task_external_work_links_identity_complete` accepts a genuine legacy row
  only when its legacy item is present and all four new identity/digest fields
  are null. An active row must retain its legacy item and carry a complete
  `github.com` identity whose resource type matches the legacy item kind and
  whose lowercase hexadecimal digest equals the exact v1 projection. A
  detached row must clear the legacy item while retaining the same complete
  identity, digest, relationship mode, and direction-policy version.

Both expressions are wrapped in `IS TRUE`; SQL's unknown result may not let a
partial row pass. The digest equality uses the exact owner/provider/raw-tuple
PostgreSQL projection already used by `digest_inventory`, not a normalized or
display identity. The preparer owns the reviewed SQL definitions and verifies
their PostgreSQL 17 catalog-expression fingerprints in addition to the table,
name, type, inheritance, deferrability, and validation flags. This preserves a
true predecessor row for rollback without allowing a partially upgraded row to
evade either replacement unique index.

Validation may scan the table, so it is completed before the transactional
metadata cutover. The later ledger migration reconciles only the exact reviewed
constraint definitions for disposable CI, isolated Preview, and already
prepared production databases.

### 4. Metadata cutover

A later release may add exact allowlist entries to the automatic migration
checker only for this reviewed transition. Production preparation first proves
all replacement indexes valid and ready and all replacement checks validated.
The ordinary checked-in migration then uses short `lock_timeout`, exact
preflight, and one-time transactional statements to:

1. make `item_id` nullable;
2. remove `task_external_work_links_owner_task_unique`; and
3. remove `task_external_work_links_owner_item_unique`.

Disposable CI and isolated Preview databases apply the same final schema from
the checked-in migration. Production performs the online index and constraint
work first so the transactional ledger step only reconciles already-valid
objects and performs brief catalog changes. Ledger state and exact shape,
rather than `IF EXISTS`, make a replay safe; an unexpected missing or
differently defined object fails closed. The foreign key for a non-null legacy
item remains.

The cutover release still writes no nullable item, detached history, or second
task link. It verifies schema shape and leaves all new behavior unavailable.
The already-validated state and identity-completeness checks prevent an invalid
state or an incomplete nullable-item row from evading the partial indexes.

### 5. Versioned capability release and later hardening

Only a subsequent compatibility-aware release may expose owner-scoped list,
attach, exact detach, relink, tombstone, or restore behavior. Browser and MCP
adapters call the same versioned application use cases. Durable mutation
receipts bind each request, task and link versions are revalidated inside one
transaction, and provider/capability flags remain default-off.

An active GitHub compatibility link continues to carry its legacy `item_id`.
Detaching it clears that compatibility reference in the same transaction that
records detached state and complete raw/digest provenance. Relink creates the
new active reference and clears the old reference atomically. Cleanup never
infers that a detached link can be deleted merely because its compatibility
item was removed.

After every retained writer dual-writes complete canonical identity and digest,
and after live inventories prove no null or conflicting rows, a separate
hardening release may add non-null/check constraints through its own reviewed
online procedure.

## Rollback and recovery

Before phase 5, rollback may promote the preceding compatibility-aware binary:
no plural, detached, or nullable-item rows exist. Additive columns and indexes
remain and schema rollback is a forward fix.

After phase 5, rollback means disabling future plural mutations and promoting a
binary that can read plural and detached rows. It never means recreating the
legacy unique constraints, making `item_id` not null, deleting history, or
promoting a binary that silently selects one source. An interrupted index build
is recovered only by the exact-shape preparer. An interrupted catalog cutover
is re-read and completed forward under the same advisory lock.

## Rejected alternatives

- **Direct Drizzle constraint removal:** rejected because it can block a busy
  table and removes protection before replacement indexes are proven.
- **`NOT VALID` uniqueness:** rejected because PostgreSQL does not support it
  for unique constraints and partial unique indexes are not attachable as table
  unique constraints.
- **A raw composite identity index:** rejected because accepted UTF-8 values can
  exceed safe B-tree tuple size.
- **Truncated or normalized identity fields:** rejected because they can merge
  distinct provider resources.
- **A replacement v2 link table:** rejected because it creates two authorities,
  complicates task deletion and receipts, and still requires a multi-release
  reader/writer cutover.
- **Migration-time repair or backfill:** rejected because it makes deployment
  duration data-dependent and bypasses provider re-confirmation.
- **Constraint removal and plural enablement in one release:** rejected because
  rollback would route plural rows to singular readers and unlink behavior.

## Consequences

- The next implementation can gather exact readiness evidence without changing
  production data or blocking unrelated releases.
- The digest provides a bounded uniqueness key without replacing the raw exact
  identity contract.
- Production needs multiple deliberately boring releases before plural links
  become reachable.
- Existing GitHub behavior, permissions, task projection, browser/MCP schemas,
  and offline protocol remain unchanged until the versioned capability phase.
- The existing table remains structurally GitHub-specific through its provider
  and snapshot checks. This transition does not claim that Gmail, Slack, Meta,
  Stripe, or another provider can write a row; provider-neutral resource
  persistence and any check-constraint widening remain separately gated.
- Each transition phase is reported separately when it is performed; protected
  production release and live behavior remain separate evidence from schema or
  capability readiness.
