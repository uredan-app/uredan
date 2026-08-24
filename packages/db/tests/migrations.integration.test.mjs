import { appendFile, cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
        invalidSourceLinkIdentityRows: 1,
        invalidDirectionPolicyVersionRows: 1,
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
      detachedRows: 0,
      duplicateCanonicalExternalItemGroups: 0,
      invalidCanonicalExternalItemIdentityRows: 0,
      invalidDirectionPolicyVersionRows: 0,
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
