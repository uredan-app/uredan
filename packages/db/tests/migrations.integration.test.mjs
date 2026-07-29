import { appendFile, cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  defaultMigrationsDirectory,
  migrateDatabase,
  migrationLockKeys,
  postgresErrorCode,
  readUnpooledDatabaseUrl
} from "../scripts/migrations.mjs";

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

  it("rejects edited applied migrations before running any SQL", async () => {
    await migrateDatabase({ databaseUrl });
    const migrationsDirectory = await copyMigrations();
    await appendFile(
      join(migrationsDirectory, "0000_nunc_core.sql"),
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
    const probeTag = `${String(appliedMigrationCount).padStart(4, "0")}_rollback_probe`;
    journal.entries.push({
      breakpoints: true,
      idx: appliedMigrationCount,
      tag: probeTag,
      version: "7",
      when: 1_785_340_800_000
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
});
