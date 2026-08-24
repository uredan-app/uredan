import { appendFile, cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";

import pg from "pg";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  defaultMigrationsDirectory,
  migrateDatabase,
  migrationLockKeys,
  postgresErrorCode,
  readUnpooledDatabaseUrl
} from "../scripts/migrations.mjs";
import {
  SourceLinkTransitionAuditError,
  auditSourceLinkTransition
} from "../scripts/audit-source-link-transition.mjs";
import {
  SourceLinkTransitionPreparationError,
  prepareSourceLinkTransition,
  sourceLinkTransitionChecks,
  sourceLinkTransitionIndexes
} from "../scripts/prepare-source-link-transition.mjs";

const enabled = process.env.UREDAN_RUN_MIGRATION_INTEGRATION === "1";
const temporaryDirectories = [];

export function requireSafeTestDatabase(environment = process.env) {
  if (environment.UREDAN_RUN_MIGRATION_INTEGRATION !== "1") return "";
  if (environment.NODE_ENV !== "test" || environment.VERCEL_ENV) {
    throw new Error(
      "Migration integration tests can run only in a local or CI test process, never on Vercel."
    );
  }

  const databaseUrl = environment.MIGRATION_TEST_DATABASE_URL_UNPOOLED?.trim();
  if (!databaseUrl) {
    throw new Error(
      "MIGRATION_TEST_DATABASE_URL_UNPOOLED is required for migration integration tests."
    );
  }

  const parsed = new URL(databaseUrl);
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("Migration integration tests require a PostgreSQL URL.");
  }
  const validatedUrl = readUnpooledDatabaseUrl({
    DATABASE_URL_UNPOOLED: databaseUrl
  });

  const databaseName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
  if (
    !/(^|[_-])test($|[_-])/i.test(databaseName) ||
    /(?:prod|production|staging)/i.test(databaseName)
  ) {
    throw new Error("Migration integration tests require an explicitly test-scoped database.");
  }
  return validatedUrl;
}

const databaseUrl = enabled ? requireSafeTestDatabase() : "";

async function withClient(callback) {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return await callback(client);
  } finally {
    await client.end();
  }
}

async function resetDatabase() {
  await withClient(async (client) => {
    await client.query("drop schema if exists public cascade");
    await client.query("drop schema if exists neon_auth cascade");
    await client.query("drop schema if exists drizzle cascade");
    await client.query("create schema public");
    await client.query("create schema neon_auth");
    await client.query('create table neon_auth."user" (id uuid primary key)');
  });
}

async function ledgerRows() {
  return withClient(async (client) => {
    const result = await client.query(
      `select hash, created_at
         from drizzle.__drizzle_migrations
        order by created_at, id`
    );
    return result.rows;
  });
}

async function copyMigrations() {
  const directory = await mkdtemp(join(tmpdir(), "uredan-migration-chain-"));
  temporaryDirectories.push(directory);
  await cp(defaultMigrationsDirectory, directory, { recursive: true });
  return directory;
}

async function checkedInMigrationCount() {
  const journal = JSON.parse(
    await readFile(join(defaultMigrationsDirectory, "meta", "_journal.json"), "utf8")
  );
  return journal.entries.length;
}

async function waitForMigrationSessions(client, expectedCount, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() <= deadline) {
    const result = await client.query(
      `select count(*)::integer as count
         from pg_stat_activity
        where datname = current_database()
          and application_name = 'uredan-migrations'`
    );
    if ((result.rows[0]?.count ?? 0) >= expectedCount) return;
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 25));
  }

  throw new Error(`${expectedCount} migration sessions did not reach the held advisory lock.`);
}

function sourceIdentityDigest(ownerId, providerResourceId) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "uredan-source-identity-v1",
        ownerId,
        "github",
        "github.com",
        "issue",
        providerResourceId
      ]),
      "utf8"
    )
    .digest("hex");
}

describe("migration integration database safety", () => {
  const safeEnvironment = {
    MIGRATION_TEST_DATABASE_URL_UNPOOLED:
      "postgresql://postgres:postgres@localhost:5432/uredan_migration_test",
    NODE_ENV: "test",
    UREDAN_RUN_MIGRATION_INTEGRATION: "1"
  };

  it("accepts only an explicitly test-scoped PostgreSQL database", () => {
    expect(requireSafeTestDatabase(safeEnvironment)).toBe(
      safeEnvironment.MIGRATION_TEST_DATABASE_URL_UNPOOLED
    );
    expect(() =>
      requireSafeTestDatabase({
        ...safeEnvironment,
        MIGRATION_TEST_DATABASE_URL_UNPOOLED: "https://localhost/uredan_migration_test"
      })
    ).toThrow("PostgreSQL URL");
  });

  it.each(["host=production.example", "database=uredan_production", "service=production"])(
    "rejects a connection routing override (%s)",
    (query) => {
      expect(() =>
        requireSafeTestDatabase({
          ...safeEnvironment,
          MIGRATION_TEST_DATABASE_URL_UNPOOLED: `${safeEnvironment.MIGRATION_TEST_DATABASE_URL_UNPOOLED}?${query}`
        })
      ).toThrow("may not override connection routing");
    }
  );

  it.each(["uredan_production_test", "uredan_staging_test", "uredan_prod_test"])(
    "rejects destructive integration access to %s",
    (databaseName) => {
      expect(() =>
        requireSafeTestDatabase({
          ...safeEnvironment,
          MIGRATION_TEST_DATABASE_URL_UNPOOLED: `postgresql://localhost/${databaseName}`
        })
      ).toThrow("explicitly test-scoped");
    }
  );

  it("rejects non-test and deployed Vercel processes", () => {
    expect(() =>
      requireSafeTestDatabase({
        ...safeEnvironment,
        NODE_ENV: "production"
      })
    ).toThrow("only in a local or CI test process");
    expect(() =>
      requireSafeTestDatabase({
        ...safeEnvironment,
        VERCEL_ENV: "preview"
      })
    ).toThrow("never on Vercel");
  });
});

describe.skipIf(!enabled).sequential("locked migration runner", () => {
  beforeEach(async () => {
    requireSafeTestDatabase();
    await resetDatabase();
  });

  afterAll(async () => {
    await Promise.all(
      temporaryDirectories
        .splice(0)
        .map((directory) => rm(directory, { force: true, recursive: true }))
    );
  });

  it("serializes concurrent runners and remains idempotent", async () => {
    const controller = new pg.Client({ connectionString: requireSafeTestDatabase() });
    await controller.connect();
    await controller.query("select pg_advisory_lock($1, $2)", migrationLockKeys);

    const environment = {
      UREDAN_MIGRATION_ADVISORY_LOCK_WAIT_MS: "10000"
    };
    const first = migrateDatabase({ databaseUrl, environment });
    const second = migrateDatabase({ databaseUrl, environment });
    const runners = Promise.all([first, second]);
    let observationError;

    try {
      await Promise.race([
        waitForMigrationSessions(controller, 2),
        runners.then(() => {
          throw new Error("migration runners completed while the advisory lock was still held.");
        })
      ]);
      const whileLockIsHeld = await Promise.race([
        runners.then(
          () => "settled",
          () => "settled"
        ),
        new Promise((resolveDelay) => setTimeout(() => resolveDelay("blocked"), 1_100))
      ]);
      if (whileLockIsHeld !== "blocked") {
        throw new Error("migration runners did not remain blocked by the advisory lock.");
      }
    } catch (error) {
      observationError = error;
    } finally {
      await controller.query("select pg_advisory_unlock($1, $2)", migrationLockKeys);
      await controller.end();
    }

    await runners;
    if (observationError) throw observationError;
    const afterConcurrentRun = await ledgerRows();
    expect(afterConcurrentRun).toHaveLength(await checkedInMigrationCount());

    await migrateDatabase({ databaseUrl, environment });
    expect(await ledgerRows()).toEqual(afterConcurrentRun);
  }, 20_000);

  it("audits the complete source-link digest inventory shape and rejects malformed canonical values", async () => {
    await migrateDatabase({ databaseUrl });

    const first = await auditSourceLinkTransition({ databaseUrl, logger: { log() {} } });
    const second = await auditSourceLinkTransition({ databaseUrl, logger: { log() {} } });
    const quotedIdentifiersUrl = new URL(databaseUrl);
    quotedIdentifiersUrl.searchParams.set("options", "-c quote_all_identifiers=on");
    const quotedIdentifiers = await auditSourceLinkTransition({
      databaseUrl: quotedIdentifiersUrl.toString(),
      logger: { log() {} }
    });
    expect(first).toEqual(second);
    expect(first).toEqual(quotedIdentifiers);
    expect(first).toMatchObject({
      phase: "digest_inventory",
      inventoryClean: true,
      shape: {
        linkNullableSourceIdentityDigestColumnCount: 1,
        sourceIdentityDigestColumnCount: 1
      }
    });

    await withClient(async (client) => {
      const digestColumn = await client.query(
        `select data_type, is_nullable, column_default
           from information_schema.columns
          where table_schema = 'public'
            and table_name = 'task_external_work_links'
            and column_name = 'source_identity_digest'`
      );
      expect(digestColumn.rows).toEqual([
        {
          column_default: null,
          data_type: "text",
          is_nullable: "YES"
        }
      ]);
    });

    await withClient(async (client) => {
      const ownerId = "10000000-0000-4000-8000-000000000042";
      const taskId = "20000000-0000-4000-8000-000000000042";
      const itemId = "30000000-0000-4000-8000-000000000042";
      await client.query('insert into neon_auth."user" (id) values ($1)', [ownerId]);
      await client.query("insert into profiles (user_id) values ($1)", [ownerId]);
      await client.query(
        "insert into tasks (id, owner_id, title) values ($1, $2, 'Audit fixture')",
        [taskId, ownerId]
      );
      await client.query(
        `insert into external_work_items (
           id, owner_id, provider, provider_instance, resource_type, provider_resource_id,
           repository_node_id, item_node_id, repository_owner, repository_name, item_number,
           item_kind, title, lifecycle_state, external_url, provider_updated_at, last_confirmed_at
         ) values (
           $1, $2, 'github', ' github.com ', '???', 'provider-' || chr(31) || '-id',
           'R_audit', 'I_audit', 'uredan-app', 'uredan', 42, 'issue', 'Audit fixture', 'open',
           'https://github.com/uredan-app/uredan/issues/42', now(), now()
         )`,
        [itemId, ownerId]
      );
      await client.query(
        `insert into task_external_work_links (
           owner_id, task_id, item_id, provider, provider_instance, resource_type,
           provider_resource_id, repository_owner, repository_name, item_number, item_kind,
           lifecycle_state, relationship, title, external_url, state, relationship_mode,
           direction_policy_version
         ) values (
           $1, $2, $3, 'github', ' github.com ', '???', 'provider-' || chr(31) || '-id',
           'uredan-app', 'uredan', 42, 'issue', 'open', 'none', 'Audit fixture',
           'https://github.com/uredan-app/uredan/issues/42', 'active', 'created_from', '*bad*'
         )`,
        [ownerId, taskId, itemId]
      );
    });

    const logged = [];
    await expect(
      auditSourceLinkTransition({
        databaseUrl,
        logger: { log: (value) => logged.push(value) }
      })
    ).rejects.toEqual(new SourceLinkTransitionAuditError());
    expect(logged).toHaveLength(1);
    expect(JSON.parse(logged[0])).toMatchObject({
      phase: "digest_inventory",
      inventoryClean: false,
      blockers: {
        canonicalExternalItemLegacyMismatchRows: 1,
        incompleteSourceLinkIdentityRows: 1,
        invalidSourceLinkIdentityRows: 1,
        invalidDirectionPolicyVersionRows: 1,
        invalidStateRows: 1,
        invalidCanonicalExternalItemIdentityRows: 1,
        missingSourceIdentityDigestRows: 1
      }
    });

    await withClient(async (client) => {
      await client.query(
        `alter table task_external_work_links
           drop constraint task_external_work_links_provider_valid,
           add constraint task_external_work_links_provider_valid check (true)`
      );
    });
    const driftLogger = { log: vi.fn() };
    await expect(auditSourceLinkTransition({ databaseUrl, logger: driftLogger })).rejects.toEqual(
      new SourceLinkTransitionAuditError()
    );
    expect(driftLogger.log).not.toHaveBeenCalled();
  }, 20_000);

  it("reports only aggregate digest inventory blockers for exact, missing, malformed, mismatched, and colliding identities", async () => {
    await migrateDatabase({ databaseUrl });

    const ownerId = "10000000-0000-4000-8000-000000000042";
    const exactProviderInstance = 'exa"mple\\host';
    const exactProviderResourceId = "line\u0085😀\u2028/end";
    const fixtures = [
      {
        digest: "558cb32cf3fd12165ebb73782f1312fd93ceff9b205549d397263b855a8fd0d4",
        itemId: "31000000-0000-4000-8000-000000000001",
        providerInstance: exactProviderInstance,
        providerResourceId: exactProviderResourceId,
        suffix: "valid",
        taskId: "21000000-0000-4000-8000-000000000001"
      },
      {
        digest: null,
        itemId: "31000000-0000-4000-8000-000000000002",
        providerInstance: "github.com",
        providerResourceId: "digest-private-missing",
        suffix: "missing",
        taskId: "21000000-0000-4000-8000-000000000002"
      },
      {
        digest: "NOT-A-DIGEST",
        itemId: "31000000-0000-4000-8000-000000000003",
        providerInstance: "github.com",
        providerResourceId: "digest-private-malformed",
        suffix: "malformed",
        taskId: "21000000-0000-4000-8000-000000000003"
      },
      {
        digest: "1".repeat(64),
        itemId: "31000000-0000-4000-8000-000000000004",
        providerInstance: "github.com",
        providerResourceId: "digest-private-mismatch",
        suffix: "mismatch",
        taskId: "21000000-0000-4000-8000-000000000004"
      },
      {
        digest: "2".repeat(64),
        itemId: "31000000-0000-4000-8000-000000000005",
        providerInstance: "github.com",
        providerResourceId: "digest-private-collision-a",
        suffix: "collision-a",
        taskId: "21000000-0000-4000-8000-000000000005"
      },
      {
        digest: "2".repeat(64),
        itemId: "31000000-0000-4000-8000-000000000006",
        providerInstance: "github.com",
        providerResourceId: "digest-private-collision-b",
        suffix: "collision-b",
        taskId: "21000000-0000-4000-8000-000000000006"
      }
    ];

    await withClient(async (client) => {
      await client.query('insert into neon_auth."user" (id) values ($1)', [ownerId]);
      await client.query("insert into profiles (user_id) values ($1)", [ownerId]);

      for (const [index, fixture] of fixtures.entries()) {
        await client.query("insert into tasks (id, owner_id, title) values ($1, $2, $3)", [
          fixture.taskId,
          ownerId,
          `Digest fixture ${index + 1}`
        ]);
        await client.query(
          `insert into external_work_items (
             id, owner_id, provider, provider_instance, resource_type, provider_resource_id,
             repository_node_id, item_node_id, repository_owner, repository_name, item_number,
             item_kind, title, lifecycle_state, external_url, provider_updated_at,
             last_confirmed_at
           ) values (
             $1, $2, 'github', $3, 'issue', $4, $5, $6, 'uredan-app', 'uredan', $7,
             'issue', $8, 'open', $9, now(), now()
           )`,
          [
            fixture.itemId,
            ownerId,
            fixture.providerInstance,
            fixture.providerResourceId,
            `R_${fixture.suffix}`,
            `I_${fixture.suffix}`,
            index + 1,
            `Digest fixture ${index + 1}`,
            `https://github.com/uredan-app/uredan/issues/${index + 1}`
          ]
        );
        await client.query(
          `insert into task_external_work_links (
             owner_id, task_id, item_id, provider, provider_instance, resource_type,
             provider_resource_id, source_identity_digest, repository_owner, repository_name,
             item_number, item_kind, lifecycle_state, relationship, title, external_url, state,
             relationship_mode, direction_policy_version
           ) values (
             $1, $2, $3, 'github', $4, 'issue', $5, $6, 'uredan-app', 'uredan', $7,
             'issue', 'open', 'none', $8, $9, 'active', 'created_from', 'v1'
           )`,
          [
            ownerId,
            fixture.taskId,
            fixture.itemId,
            fixture.providerInstance,
            fixture.providerResourceId,
            fixture.digest,
            index + 1,
            `Digest fixture ${index + 1}`,
            `https://github.com/uredan-app/uredan/issues/${index + 1}`
          ]
        );
      }
    });

    const logged = [];
    await expect(
      auditSourceLinkTransition({
        databaseUrl,
        logger: { log: (value) => logged.push(value) }
      })
    ).rejects.toEqual(new SourceLinkTransitionAuditError());
    expect(logged).toHaveLength(1);

    const summary = JSON.parse(logged[0]);
    expect(summary).toMatchObject({
      blockers: {
        activeSourceIdentityDigestCollisionGroups: 1,
        invalidSourceIdentityDigestRows: 1,
        mismatchedSourceIdentityDigestRows: 3,
        missingSourceIdentityDigestRows: 1,
        sourceIdentityDigestRawIdentityCollisionGroups: 1
      },
      inventoryClean: false,
      phase: "digest_inventory"
    });
    expect(summary.blockers).toEqual({
      activeExactIdentityCollisionGroups: 0,
      activeItemCollisionGroups: 0,
      activeSourceIdentityDigestCollisionGroups: 1,
      activeTaskCollisionGroups: 0,
      canonicalLinkItemMismatchRows: 0,
      canonicalExternalItemLegacyMismatchRows: 6,
      detachedRows: 0,
      duplicateCanonicalExternalItemGroups: 0,
      invalidCanonicalExternalItemIdentityRows: 0,
      invalidDirectionPolicyVersionRows: 0,
      incompleteSourceLinkIdentityRows: 6,
      invalidLinkChronologyRows: 0,
      invalidLinkVersionRows: 0,
      invalidSourceIdentityDigestRows: 1,
      invalidSourceLinkIdentityRows: 0,
      invalidStateRows: 0,
      mismatchedSourceIdentityDigestRows: 3,
      missingCanonicalActiveRows: 0,
      missingCanonicalExternalItemRows: 0,
      missingSourceIdentityDigestRows: 1,
      nullableItemReferenceRows: 0,
      orphanedItemReferenceRows: 0,
      sourceIdentityDigestRawIdentityCollisionGroups: 1
    });

    const serializedSummary = JSON.stringify(summary);
    expect(serializedSummary).not.toContain(exactProviderInstance);
    expect(serializedSummary).not.toContain(exactProviderResourceId);
    expect(serializedSummary).not.toContain("digest-private-collision-a");
    expect(serializedSummary).not.toContain(ownerId);
  }, 20_000);

  it("prepares the exact source-link indexes and checks idempotently without changing legacy constraints or the migration ledger", async () => {
    await migrateDatabase({ databaseUrl });
    const ledgerBeforePreparation = await ledgerRows();
    const logger = { log: vi.fn(), warn: vi.fn() };

    const first = await prepareSourceLinkTransition({ databaseUrl, logger });
    const second = await prepareSourceLinkTransition({ databaseUrl, logger });

    expect(first).toEqual({
      checks: sourceLinkTransitionChecks.map(({ name }) => name),
      indexes: sourceLinkTransitionIndexes.map(({ name }) => name),
      phase: "online_preparation",
      prepared: true
    });
    expect(second).toEqual(first);
    expect(await ledgerRows()).toEqual(ledgerBeforePreparation);
    expect(logger.warn).not.toHaveBeenCalled();

    await withClient(async (client) => {
      const indexes = await client.query(
        `select
           index_relation.relname as "name",
           index_state.indisunique as "isUnique",
           index_state.indisvalid as "isValid",
           index_state.indisready as "isReady",
           index_state.indislive as "isLive",
           index_state.indnkeyatts::integer as "keyCount",
           index_state.indnatts::integer as "attributeCount",
           pg_catalog.pg_get_expr(index_state.indpred, index_state.indrelid) as "predicate",
           array(
             select pg_catalog.pg_get_indexdef(index_relation.oid, position, true)
               from pg_catalog.generate_series(1, index_state.indnkeyatts)
                 as key_position(position)
              order by position
           ) as "columns"
         from pg_catalog.pg_class index_relation
         join pg_catalog.pg_namespace index_namespace
           on index_namespace.oid = index_relation.relnamespace
         join pg_catalog.pg_index index_state
           on index_state.indexrelid = index_relation.oid
        where index_namespace.nspname = 'public'
          and index_relation.relname = any($1::text[])
        order by index_relation.relname`,
        [sourceLinkTransitionIndexes.map(({ name }) => name)]
      );
      expect(indexes.rows).toEqual(
        sourceLinkTransitionIndexes
          .map(({ columns, name, predicate, unique }) => ({
            attributeCount: columns.length,
            columns: [...columns],
            isLive: true,
            isReady: true,
            isUnique: unique,
            isValid: true,
            keyCount: columns.length,
            name,
            predicate
          }))
          .sort((left, right) => left.name.localeCompare(right.name))
      );

      const checks = await client.query(
        `select constraint_record.conname as "name",
                constraint_record.contype as "type",
                constraint_record.convalidated as "isValidated"
           from pg_catalog.pg_constraint constraint_record
           join pg_catalog.pg_class source_table
             on source_table.oid = constraint_record.conrelid
           join pg_catalog.pg_namespace table_namespace
             on table_namespace.oid = source_table.relnamespace
          where table_namespace.nspname = 'public'
            and source_table.relname = 'task_external_work_links'
            and constraint_record.conname = any($1::text[])
          order by constraint_record.conname`,
        [sourceLinkTransitionChecks.map(({ name }) => name)]
      );
      expect(checks.rows).toEqual(
        sourceLinkTransitionChecks
          .map(({ name }) => ({ isValidated: true, name, type: "c" }))
          .sort((left, right) => left.name.localeCompare(right.name))
      );

      const legacyUniques = await client.query(
        `select constraint_record.conname as "name",
                constraint_record.contype as "type",
                constraint_record.convalidated as "isValidated",
                constraint_record.conindid <> 0 as "hasIndex"
           from pg_catalog.pg_constraint constraint_record
           join pg_catalog.pg_class source_table
             on source_table.oid = constraint_record.conrelid
           join pg_catalog.pg_namespace table_namespace
             on table_namespace.oid = source_table.relnamespace
          where table_namespace.nspname = 'public'
            and source_table.relname = 'task_external_work_links'
            and constraint_record.conname = any($1::text[])
          order by constraint_record.conname`,
        [
          [
            "task_external_work_links_owner_item_unique",
            "task_external_work_links_owner_task_unique"
          ]
        ]
      );
      expect(legacyUniques.rows).toEqual([
        {
          hasIndex: true,
          isValidated: true,
          name: "task_external_work_links_owner_item_unique",
          type: "u"
        },
        {
          hasIndex: true,
          isValidated: true,
          name: "task_external_work_links_owner_task_unique",
          type: "u"
        }
      ]);

      const itemColumn = await client.query(
        `select is_nullable as "isNullable"
           from information_schema.columns
          where table_schema = 'public'
            and table_name = 'task_external_work_links'
            and column_name = 'item_id'`
      );
      expect(itemColumn.rows).toEqual([{ isNullable: "NO" }]);
    });
  }, 20_000);

  it("refuses dirty source-link inventory before creating any preparation object", async () => {
    await migrateDatabase({ databaseUrl });
    const ownerId = "10000000-0000-4000-8000-000000000043";
    const taskId = "20000000-0000-4000-8000-000000000043";
    const itemId = "30000000-0000-4000-8000-000000000043";

    await withClient(async (client) => {
      await client.query('insert into neon_auth."user" (id) values ($1)', [ownerId]);
      await client.query("insert into profiles (user_id) values ($1)", [ownerId]);
      await client.query(
        "insert into tasks (id, owner_id, title) values ($1, $2, 'Dirty preparation fixture')",
        [taskId, ownerId]
      );
      await client.query(
        `insert into external_work_items (
           id, owner_id, provider, provider_instance, resource_type, provider_resource_id,
           repository_node_id, item_node_id, repository_owner, repository_name, item_number,
           item_kind, title, lifecycle_state, external_url, provider_updated_at, last_confirmed_at
         ) values (
           $1, $2, 'github', 'github.com', 'issue', 'I_dirty_preparation',
           'R_dirty_preparation', 'I_dirty_preparation', 'uredan-app', 'uredan', 43,
           'issue', 'Dirty preparation fixture', 'open',
           'https://github.com/uredan-app/uredan/issues/43', now(), now()
         )`,
        [itemId, ownerId]
      );
      await client.query(
        `insert into task_external_work_links (
           owner_id, task_id, item_id, provider, provider_instance, resource_type,
           provider_resource_id, repository_owner, repository_name, item_number, item_kind,
           lifecycle_state, relationship, title, external_url, state, relationship_mode,
           direction_policy_version
         ) values (
           $1, $2, $3, 'github', 'github.com', 'issue', 'I_dirty_preparation',
           'uredan-app', 'uredan', 43, 'issue', 'open', 'none', 'Dirty preparation fixture',
           'https://github.com/uredan-app/uredan/issues/43', 'active', 'created_from',
           'github-read-only-v1'
         )`,
        [ownerId, taskId, itemId]
      );
    });

    const logged = [];
    await expect(
      prepareSourceLinkTransition({
        databaseUrl,
        logger: { log: (value) => logged.push(value), warn: vi.fn() }
      })
    ).rejects.toEqual(new SourceLinkTransitionPreparationError());
    expect(logged.map((value) => JSON.parse(value).phase)).not.toContain("online_preparation");

    await withClient(async (client) => {
      const indexes = await client.query(
        `select index_relation.relname as name
           from pg_catalog.pg_class index_relation
           join pg_catalog.pg_namespace index_namespace
             on index_namespace.oid = index_relation.relnamespace
          where index_namespace.nspname = 'public'
            and index_relation.relname = any($1::text[])`,
        [sourceLinkTransitionIndexes.map(({ name }) => name)]
      );
      expect(indexes.rows).toEqual([]);

      const checks = await client.query(
        `select conname as name
           from pg_catalog.pg_constraint
          where conname = any($1::text[])`,
        [sourceLinkTransitionChecks.map(({ name }) => name)]
      );
      expect(checks.rows).toEqual([]);
    });
  }, 20_000);

  it("preserves an unexpected same-named source-link index and creates no other preparation object", async () => {
    await migrateDatabase({ databaseUrl });
    const unexpectedName = sourceLinkTransitionIndexes[0].name;

    await withClient(async (client) => {
      await client.query(
        `create index "${unexpectedName}" on "public"."task_external_work_links" ("id")`
      );
    });
    const before = await withClient(async (client) => {
      const result = await client.query(
        `select index_relation.oid::text as oid,
                pg_catalog.pg_get_indexdef(index_relation.oid) as definition
           from pg_catalog.pg_class index_relation
           join pg_catalog.pg_namespace index_namespace
             on index_namespace.oid = index_relation.relnamespace
          where index_namespace.nspname = 'public'
            and index_relation.relname = $1`,
        [unexpectedName]
      );
      return result.rows;
    });

    await expect(
      prepareSourceLinkTransition({
        databaseUrl,
        logger: { log: vi.fn(), warn: vi.fn() }
      })
    ).rejects.toEqual(new SourceLinkTransitionPreparationError());

    await withClient(async (client) => {
      const after = await client.query(
        `select index_relation.oid::text as oid,
                pg_catalog.pg_get_indexdef(index_relation.oid) as definition
           from pg_catalog.pg_class index_relation
           join pg_catalog.pg_namespace index_namespace
             on index_namespace.oid = index_relation.relnamespace
          where index_namespace.nspname = 'public'
            and index_relation.relname = $1`,
        [unexpectedName]
      );
      expect(after.rows).toEqual(before);

      const preparedRelations = await client.query(
        `select index_relation.relname as name
           from pg_catalog.pg_class index_relation
           join pg_catalog.pg_namespace index_namespace
             on index_namespace.oid = index_relation.relnamespace
          where index_namespace.nspname = 'public'
            and index_relation.relname = any($1::text[])
          order by index_relation.relname`,
        [sourceLinkTransitionIndexes.map(({ name }) => name)]
      );
      expect(preparedRelations.rows).toEqual([{ name: unexpectedName }]);

      const checks = await client.query(
        `select conname as name
           from pg_catalog.pg_constraint
          where conname = any($1::text[])`,
        [sourceLinkTransitionChecks.map(({ name }) => name)]
      );
      expect(checks.rows).toEqual([]);
    });
  }, 20_000);

  it("recovers only an exact invalid concurrent source-link index after its blocker is repaired", async () => {
    await migrateDatabase({ databaseUrl });
    const ownerId = "10000000-0000-4000-8000-000000000046";
    const firstTaskId = "20000000-0000-4000-8000-000000000046";
    const secondTaskId = "20000000-0000-4000-8000-000000000047";
    const firstItemId = "30000000-0000-4000-8000-000000000046";
    const secondItemId = "30000000-0000-4000-8000-000000000047";
    const firstResourceId = "I_recover_a";
    const secondResourceId = "I_recover_b";
    const collidingDigest = sourceIdentityDigest(ownerId, firstResourceId);

    await withClient(async (client) => {
      await client.query('insert into neon_auth."user" (id) values ($1)', [ownerId]);
      await client.query("insert into profiles (user_id) values ($1)", [ownerId]);
      await client.query(
        `insert into tasks (id, owner_id, title) values
           ($1, $3, 'Recover index fixture A'),
           ($2, $3, 'Recover index fixture B')`,
        [firstTaskId, secondTaskId, ownerId]
      );
      await client.query(
        `insert into external_work_items (
           id, owner_id, provider, provider_instance, resource_type, provider_resource_id,
           repository_node_id, item_node_id, repository_owner, repository_name, item_number,
           item_kind, title, lifecycle_state, external_url, provider_updated_at, last_confirmed_at
         ) values
           (
             $1, $3, 'github', 'github.com', 'issue', $4, 'R_recover_a', $4,
             'uredan-app', 'uredan', 46, 'issue', 'Recover index fixture A', 'open',
             'https://github.com/uredan-app/uredan/issues/46', now(), now()
           ),
           (
             $2, $3, 'github', 'github.com', 'issue', $5, 'R_recover_b', $5,
             'uredan-app', 'uredan', 47, 'issue', 'Recover index fixture B', 'open',
             'https://github.com/uredan-app/uredan/issues/47', now(), now()
           )`,
        [firstItemId, secondItemId, ownerId, firstResourceId, secondResourceId]
      );
      await client.query(
        `insert into task_external_work_links (
           owner_id, task_id, item_id, provider, provider_instance, resource_type,
           provider_resource_id, source_identity_digest, repository_owner, repository_name,
           item_number, item_kind, lifecycle_state, relationship, title, external_url, state,
           relationship_mode, direction_policy_version
         ) values
           (
             $1, $2, $4, 'github', 'github.com', 'issue', $6, $8, 'uredan-app', 'uredan',
             46, 'issue', 'open', 'none', 'Recover index fixture A',
             'https://github.com/uredan-app/uredan/issues/46', 'active', 'created_from',
             'github-read-only-v1'
           ),
           (
             $1, $3, $5, 'github', 'github.com', 'issue', $7, $8, 'uredan-app', 'uredan',
             47, 'issue', 'open', 'none', 'Recover index fixture B',
             'https://github.com/uredan-app/uredan/issues/47', 'active', 'created_from',
             'github-read-only-v1'
           )`,
        [
          ownerId,
          firstTaskId,
          secondTaskId,
          firstItemId,
          secondItemId,
          firstResourceId,
          secondResourceId,
          collidingDigest
        ]
      );

      let buildFailure;
      try {
        await client.query(sourceLinkTransitionIndexes[0].createSql);
      } catch (error) {
        buildFailure = error;
      }
      expect(postgresErrorCode(buildFailure)).toBe("23505");

      const interrupted = await client.query(
        `select index_state.indisvalid as "isValid",
                index_state.indisready as "isReady",
                index_state.indislive as "isLive"
           from pg_catalog.pg_class index_relation
           join pg_catalog.pg_namespace index_namespace
             on index_namespace.oid = index_relation.relnamespace
           join pg_catalog.pg_index index_state
             on index_state.indexrelid = index_relation.oid
          where index_namespace.nspname = 'public'
            and index_relation.relname = $1`,
        [sourceLinkTransitionIndexes[0].name]
      );
      expect(interrupted.rows).toEqual([{ isLive: true, isReady: false, isValid: false }]);

      await client.query("delete from tasks where owner_id = $1 and id = $2", [
        ownerId,
        secondTaskId
      ]);
    });

    const logger = { log: vi.fn(), warn: vi.fn() };
    await expect(prepareSourceLinkTransition({ databaseUrl, logger })).resolves.toMatchObject({
      prepared: true
    });
    expect(logger.log).toHaveBeenCalledWith(
      JSON.stringify({
        phase: "online_preparation",
        object: sourceLinkTransitionIndexes[0].name,
        outcome: "recovered"
      })
    );

    await withClient(async (client) => {
      const recovered = await client.query(
        `select index_state.indisvalid as "isValid",
                index_state.indisready as "isReady",
                index_state.indislive as "isLive"
           from pg_catalog.pg_class index_relation
           join pg_catalog.pg_namespace index_namespace
             on index_namespace.oid = index_relation.relnamespace
           join pg_catalog.pg_index index_state
             on index_state.indexrelid = index_relation.oid
          where index_namespace.nspname = 'public'
            and index_relation.relname = $1`,
        [sourceLinkTransitionIndexes[0].name]
      );
      expect(recovered.rows).toEqual([{ isLive: true, isReady: true, isValid: true }]);
    });
  }, 20_000);

  it("keeps invalid active source links out through validated checks after item_id becomes nullable", async () => {
    await migrateDatabase({ databaseUrl });
    await prepareSourceLinkTransition({
      databaseUrl,
      logger: { log() {}, warn: vi.fn() }
    });

    const ownerId = "10000000-0000-4000-8000-000000000044";
    const identityTaskId = "20000000-0000-4000-8000-000000000044";
    const stateTaskId = "20000000-0000-4000-8000-000000000045";
    const itemId = "30000000-0000-4000-8000-000000000044";
    const identityResourceId = "I_missing_active_item";
    const stateResourceId = "I_missing_active_state";

    await withClient(async (client) => {
      await client.query(
        `alter table "public"."task_external_work_links" alter column "item_id" drop not null`
      );
      await client.query('insert into neon_auth."user" (id) values ($1)', [ownerId]);
      await client.query("insert into profiles (user_id) values ($1)", [ownerId]);
      await client.query(
        `insert into tasks (id, owner_id, title) values
           ($1, $3, 'Invalid identity fixture'),
           ($2, $3, 'Invalid state fixture')`,
        [identityTaskId, stateTaskId, ownerId]
      );
      await client.query(
        `insert into external_work_items (
           id, owner_id, provider, provider_instance, resource_type, provider_resource_id,
           repository_node_id, item_node_id, repository_owner, repository_name, item_number,
           item_kind, title, lifecycle_state, external_url, provider_updated_at, last_confirmed_at
         ) values (
           $1, $2, 'github', 'github.com', 'issue', $3, 'R_missing_active_state', $3,
           'uredan-app', 'uredan', 45, 'issue', 'Invalid state fixture', 'open',
           'https://github.com/uredan-app/uredan/issues/45', now(), now()
         )`,
        [itemId, ownerId, stateResourceId]
      );

      let identityFailure;
      try {
        await client.query(
          `insert into task_external_work_links (
             owner_id, task_id, item_id, provider, provider_instance, resource_type,
             provider_resource_id, source_identity_digest, repository_owner, repository_name,
             item_number, item_kind, lifecycle_state, relationship, title, external_url, state,
             relationship_mode, direction_policy_version
           ) values (
             $1, $2, null, 'github', 'github.com', 'issue', $3, $4, 'uredan-app', 'uredan',
             44, 'issue', 'open', 'none', 'Invalid identity fixture',
             'https://github.com/uredan-app/uredan/issues/44', 'active', 'attached',
             'github-read-only-v1'
           )`,
          [
            ownerId,
            identityTaskId,
            identityResourceId,
            sourceIdentityDigest(ownerId, identityResourceId)
          ]
        );
      } catch (error) {
        identityFailure = error;
      }
      expect(postgresErrorCode(identityFailure)).toBe("23514");
      expect(identityFailure?.constraint).toBe("task_external_work_links_identity_complete");

      let stateFailure;
      try {
        await client.query(
          `insert into task_external_work_links (
             owner_id, task_id, item_id, provider, provider_instance, resource_type,
             provider_resource_id, source_identity_digest, repository_owner, repository_name,
             item_number, item_kind, lifecycle_state, relationship, title, external_url, state,
             relationship_mode, direction_policy_version
           ) values (
             $1, $2, $3, 'github', 'github.com', 'issue', $4, $5, 'uredan-app', 'uredan',
             45, 'issue', 'open', 'none', 'Invalid state fixture',
             'https://github.com/uredan-app/uredan/issues/45', 'active', null, null
           )`,
          [
            ownerId,
            stateTaskId,
            itemId,
            stateResourceId,
            sourceIdentityDigest(ownerId, stateResourceId)
          ]
        );
      } catch (error) {
        stateFailure = error;
      }
      expect(postgresErrorCode(stateFailure)).toBe("23514");
      expect(stateFailure?.constraint).toBe("task_external_work_links_state_valid");

      const links = await client.query(
        `select count(*)::integer as count
           from task_external_work_links
          where owner_id = $1`,
        [ownerId]
      );
      expect(links.rows).toEqual([{ count: 0 }]);
    });
  }, 20_000);

  it("enforces legacy, active, and detached source-link branches plus active digest uniqueness", async () => {
    await migrateDatabase({ databaseUrl });
    await prepareSourceLinkTransition({
      databaseUrl,
      logger: { log() {}, warn: vi.fn() }
    });

    const ownerId = "10000000-0000-4000-8000-000000000048";
    const legacyTaskId = "20000000-0000-4000-8000-000000000048";
    const activeTaskId = "20000000-0000-4000-8000-000000000049";
    const detachedTaskId = "20000000-0000-4000-8000-000000000050";
    const duplicateTaskId = "20000000-0000-4000-8000-000000000051";
    const invalidRawTaskId = "20000000-0000-4000-8000-000000000052";
    const legacyItemId = "30000000-0000-4000-8000-000000000048";
    const activeItemId = "30000000-0000-4000-8000-000000000049";
    const duplicateItemId = "30000000-0000-4000-8000-000000000051";
    const sharedResourceId = "I_branch_shared";
    const sharedDigest = sourceIdentityDigest(ownerId, sharedResourceId);

    await withClient(async (client) => {
      await client.query(
        `alter table "public"."task_external_work_links" alter column "item_id" drop not null`
      );
      await client.query('insert into neon_auth."user" (id) values ($1)', [ownerId]);
      await client.query("insert into profiles (user_id) values ($1)", [ownerId]);
      await client.query(
        `insert into tasks (id, owner_id, title) values
           ($1, $6, 'Legacy branch fixture'),
           ($2, $6, 'Active branch fixture'),
           ($3, $6, 'Detached branch fixture'),
           ($4, $6, 'Duplicate active fixture'),
           ($5, $6, 'Invalid raw identity fixture')`,
        [legacyTaskId, activeTaskId, detachedTaskId, duplicateTaskId, invalidRawTaskId, ownerId]
      );
      await client.query(
        `insert into external_work_items (
           id, owner_id, provider, provider_instance, resource_type, provider_resource_id,
           repository_node_id, item_node_id, repository_owner, repository_name, item_number,
           item_kind, title, lifecycle_state, external_url, provider_updated_at, last_confirmed_at
         ) values
           (
             $1, $4, 'github', null, null, null, 'R_branch_legacy', 'I_branch_legacy',
             'uredan-app', 'uredan', 48, 'issue', 'Legacy branch fixture', 'open',
             'https://github.com/uredan-app/uredan/issues/48', now(), now()
           ),
           (
             $2, $4, 'github', 'github.com', 'issue', $5, 'R_branch_active', $5,
             'uredan-app', 'uredan', 49, 'issue', 'Active branch fixture', 'open',
             'https://github.com/uredan-app/uredan/issues/49', now(), now()
           ),
           (
             $3, $4, 'github', 'github.com', 'issue', $5, 'R_branch_duplicate', $5,
             'uredan-app', 'uredan', 51, 'issue', 'Duplicate active fixture', 'open',
             'https://github.com/uredan-app/uredan/issues/51', now(), now()
           )`,
        [legacyItemId, activeItemId, duplicateItemId, ownerId, sharedResourceId]
      );

      const insertLink = async ({
        taskId,
        itemId,
        providerInstance,
        providerResourceId,
        digest,
        state,
        relationshipMode,
        directionPolicyVersion,
        detachedReason,
        itemNumber,
        title
      }) =>
        client.query(
          `insert into task_external_work_links (
             owner_id, task_id, item_id, provider, provider_instance, resource_type,
             provider_resource_id, source_identity_digest, repository_owner, repository_name,
             item_number, item_kind, lifecycle_state, relationship, title, external_url, state,
             relationship_mode, direction_policy_version, detached_at, detached_reason
           ) values (
             $1, $2, $3, 'github', $4, case when $4::text is null then null else 'issue' end,
             $5, $6, 'uredan-app', 'uredan', $7::integer, 'issue', 'open', 'none', $8,
             'https://github.com/uredan-app/uredan/issues/' || $7::text, $9, $10, $11,
             case when $9 = 'detached' then now() else null end, $12
           )`,
          [
            ownerId,
            taskId,
            itemId,
            providerInstance,
            providerResourceId,
            digest,
            itemNumber,
            title,
            state,
            relationshipMode,
            directionPolicyVersion,
            detachedReason
          ]
        );

      await insertLink({
        detachedReason: null,
        digest: null,
        directionPolicyVersion: null,
        itemId: legacyItemId,
        itemNumber: 48,
        providerInstance: null,
        providerResourceId: null,
        relationshipMode: null,
        state: null,
        taskId: legacyTaskId,
        title: "Legacy branch fixture"
      });
      await insertLink({
        detachedReason: null,
        digest: sharedDigest,
        directionPolicyVersion: "github-read-only-v1",
        itemId: activeItemId,
        itemNumber: 49,
        providerInstance: "github.com",
        providerResourceId: sharedResourceId,
        relationshipMode: "created_from",
        state: "active",
        taskId: activeTaskId,
        title: "Active branch fixture"
      });
      await insertLink({
        detachedReason: "relinked",
        digest: sharedDigest,
        directionPolicyVersion: "github-read-only-v1",
        itemId: null,
        itemNumber: 50,
        providerInstance: "github.com",
        providerResourceId: sharedResourceId,
        relationshipMode: "attached",
        state: "detached",
        taskId: detachedTaskId,
        title: "Detached branch fixture"
      });

      let duplicateFailure;
      try {
        await insertLink({
          detachedReason: null,
          digest: sharedDigest,
          directionPolicyVersion: "github-read-only-v1",
          itemId: duplicateItemId,
          itemNumber: 51,
          providerInstance: "github.com",
          providerResourceId: sharedResourceId,
          relationshipMode: "attached",
          state: "active",
          taskId: duplicateTaskId,
          title: "Duplicate active fixture"
        });
      } catch (error) {
        duplicateFailure = error;
      }
      expect(postgresErrorCode(duplicateFailure)).toBe("23505");
      expect(duplicateFailure?.constraint).toBe(
        "task_external_work_links_owner_active_digest_unique"
      );

      const invalidRawResourceId = " raw-provider-id ";
      let invalidRawFailure;
      try {
        await insertLink({
          detachedReason: "owner_unlinked",
          digest: sourceIdentityDigest(ownerId, invalidRawResourceId),
          directionPolicyVersion: "github-read-only-v1",
          itemId: null,
          itemNumber: 52,
          providerInstance: "github.com",
          providerResourceId: invalidRawResourceId,
          relationshipMode: "attached",
          state: "detached",
          taskId: invalidRawTaskId,
          title: "Invalid raw identity fixture"
        });
      } catch (error) {
        invalidRawFailure = error;
      }
      expect(postgresErrorCode(invalidRawFailure)).toBe("23514");
      expect(invalidRawFailure?.constraint).toBe("task_external_work_links_identity_complete");

      const links = await client.query(
        `select state, count(*)::integer as count
           from task_external_work_links
          where owner_id = $1
          group by state
          order by state nulls first`,
        [ownerId]
      );
      expect(links.rows).toEqual([
        { count: 1, state: null },
        { count: 1, state: "active" },
        { count: 1, state: "detached" }
      ]);
    });
  }, 20_000);

  it("rejects edited applied migrations before running any SQL", async () => {
    await migrateDatabase({ databaseUrl });
    const migrationsDirectory = await copyMigrations();
    const journal = JSON.parse(
      await readFile(join(migrationsDirectory, "meta", "_journal.json"), "utf8")
    );
    const firstMigrationTag = journal.entries?.[0]?.tag;
    if (typeof firstMigrationTag !== "string") throw new Error("The migration journal is empty.");
    await appendFile(
      join(migrationsDirectory, `${firstMigrationTag}.sql`),
      "\n-- This harmless edit must still invalidate the applied hash.\n"
    );

    await expect(migrateDatabase({ databaseUrl, migrationsDirectory })).rejects.toThrow(
      "does not match the checked-in migration history"
    );
    expect(await ledgerRows()).toHaveLength(await checkedInMigrationCount());
  });

  it("rolls back failed pending DDL and releases the advisory lock", async () => {
    await migrateDatabase({ databaseUrl });
    const migrationsDirectory = await copyMigrations();
    const journalPath = join(migrationsDirectory, "meta", "_journal.json");
    const journal = JSON.parse(await readFile(journalPath, "utf8"));
    const appliedMigrationCount = journal.entries.length;
    const latestMigrationTimestamp = journal.entries.at(-1)?.when;
    if (!Number.isSafeInteger(latestMigrationTimestamp)) {
      throw new Error("The migration journal has no valid latest timestamp.");
    }
    const probeTag = `${String(appliedMigrationCount).padStart(4, "0")}_rollback_probe`;
    journal.entries.push({
      breakpoints: true,
      idx: appliedMigrationCount,
      tag: probeTag,
      version: "7",
      when: latestMigrationTimestamp + 1
    });
    await writeFile(journalPath, JSON.stringify(journal, null, 2));
    await writeFile(
      join(migrationsDirectory, `${probeTag}.sql`),
      `CREATE TABLE "migration_rollback_probe" ("id" uuid);
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "id" text;
`
    );

    let migrationFailure;
    try {
      await migrateDatabase({ databaseUrl, migrationsDirectory });
    } catch (error) {
      migrationFailure = error;
    }
    expect(postgresErrorCode(migrationFailure)).toBe("42701");
    expect(await ledgerRows()).toHaveLength(appliedMigrationCount);
    await withClient(async (client) => {
      const result = await client.query(
        `select to_regclass('public.migration_rollback_probe')::text as relation`
      );
      expect(result.rows[0]?.relation).toBeNull();
    });

    await withClient(async (client) => {
      const result = await client.query(
        "select pg_try_advisory_lock($1, $2) as acquired",
        migrationLockKeys
      );
      expect(result.rows[0]?.acquired).toBe(true);
      await client.query("select pg_advisory_unlock($1, $2)", migrationLockKeys);
    });
  });

  it("pins unqualified migration targets to the public schema", async () => {
    const hostileUrl = new URL(databaseUrl);
    hostileUrl.searchParams.set(
      "options",
      "-c search_path=neon_auth,public -c standard_conforming_strings=off"
    );

    await migrateDatabase({ databaseUrl: hostileUrl.toString() });

    await withClient(async (client) => {
      const result = await client.query(
        `select
           to_regclass('public.tasks')::text as public_tasks,
           to_regclass('neon_auth.tasks')::text as managed_tasks`
      );
      expect(result.rows[0]).toEqual({
        managed_tasks: null,
        public_tasks: "tasks"
      });
    });
  });

  it("applies the additive personal task foundation without rewriting legacy tasks", async () => {
    await migrateDatabase({ databaseUrl });

    await withClient(async (client) => {
      const relations = await client.query(
        `select
           to_regclass('public.task_lists')::text as task_lists,
           to_regclass('public.task_organization')::text as task_organization,
           to_regclass('public.task_due')::text as task_due,
           to_regclass('public.task_trash')::text as task_trash,
           to_regclass('public.mutation_receipts')::text as mutation_receipts,
           to_regclass('public.task_lists_owner_archive_order_idx')::text as task_lists_index,
           to_regclass('public.task_organization_owner_list_order_idx')::text as organization_index,
           to_regclass('public.task_due_owner_date_idx')::text as due_index,
           to_regclass('public.task_trash_owner_deleted_idx')::text as trash_index`
      );
      expect(relations.rows[0]).toEqual({
        due_index: "task_due_owner_date_idx",
        mutation_receipts: "mutation_receipts",
        organization_index: "task_organization_owner_list_order_idx",
        task_due: "task_due",
        task_lists: "task_lists",
        task_lists_index: "task_lists_owner_archive_order_idx",
        task_organization: "task_organization",
        task_trash: "task_trash",
        trash_index: "task_trash_owner_deleted_idx"
      });

      const versionColumn = await client.query(
        `select is_nullable, column_default
           from information_schema.columns
          where table_schema = 'public'
            and table_name = 'tasks'
            and column_name = 'version'`
      );
      expect(versionColumn.rows).toEqual([
        {
          column_default: null,
          is_nullable: "YES"
        }
      ]);

      const trashColumns = await client.query(
        `select column_name
           from information_schema.columns
          where table_schema = 'public'
            and table_name = 'task_trash'
          order by ordinal_position`
      );
      expect(trashColumns.rows.map(({ column_name }) => column_name)).toEqual([
        "task_id",
        "owner_id",
        "deleted_at"
      ]);

      const ownerId = "10000000-0000-4000-8000-000000000001";
      const taskId = "11111111-1111-4111-8111-111111111111";
      await client.query('insert into neon_auth."user" (id) values ($1)', [ownerId]);
      await client.query("insert into profiles (user_id) values ($1)", [ownerId]);
      await client.query("insert into tasks (id, owner_id, title) values ($1, $2, 'Legacy task')", [
        taskId,
        ownerId
      ]);
      const legacy = await client.query(
        `select version,
                exists (
                  select 1
                    from task_organization
                   where task_id = tasks.id
                ) as has_organization
           from tasks
          where id = $1
            and owner_id = $2`,
        [taskId, ownerId]
      );
      expect(legacy.rows).toEqual([
        {
          has_organization: false,
          version: null
        }
      ]);
    });
  });
});
