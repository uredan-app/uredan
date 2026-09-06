import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { afterEach, describe, expect, it } from "vitest";

import {
  assertLedgerPrefix,
  isRetryableLockFailure,
  loadMigrationPlan,
  migrateDatabase,
  MigrationSafetyError,
  postgresErrorCode,
  readUnpooledDatabaseUrl,
  tokenizeSql,
  validateMigrationStatement
} from "../scripts/migrations.mjs";

const temporaryDirectories = [];

function migrationState() {
  return {
    createdTables: new Set(),
    createdTypes: new Set()
  };
}

async function createMigrationDirectory({
  entries = [
    {
      breakpoints: true,
      idx: 0,
      tag: "0000_initial",
      when: 1_000
    }
  ],
  files = {
    "0000_initial.sql": 'CREATE TABLE "widgets" ("id" uuid PRIMARY KEY);'
  }
} = {}) {
  const directory = await mkdtemp(join(tmpdir(), "uredan-migrations-"));
  temporaryDirectories.push(directory);
  await mkdir(join(directory, "meta"));
  await writeFile(
    join(directory, "meta", "_journal.json"),
    JSON.stringify({ dialect: "postgresql", entries, version: "7" })
  );

  for (const [name, source] of Object.entries(files)) {
    await writeFile(join(directory, name), source);
  }

  return directory;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { force: true, recursive: true }))
  );
});

describe("automatic migration SQL policy", () => {
  it("allows new public tables, their constraints and their indexes", () => {
    const state = migrationState();

    validateMigrationStatement(
      `CREATE TABLE "public"."widgets" (
        "id" uuid PRIMARY KEY,
        "owner_id" uuid REFERENCES "neon_auth"."user"("id")
      );`,
      state
    );
    validateMigrationStatement(
      `ALTER TABLE "widgets"
         ADD CONSTRAINT "widgets_owner_check" CHECK ("owner_id" IS NOT NULL);`,
      state
    );
    validateMigrationStatement(
      `CREATE UNIQUE INDEX "widgets_owner_idx" ON "widgets" ("owner_id");`,
      state
    );

    expect(state.createdTables).toContain("public.widgets");
  });

  it("allows only nullable metadata-only columns on existing tables", () => {
    const state = migrationState();

    for (const safeDefinition of [
      "timestamp with time zone",
      "numeric(10, 2)",
      "character varying(255)",
      "text[]"
    ]) {
      expect(() =>
        validateMigrationStatement(
          `ALTER TABLE "tasks" ADD COLUMN "safe_column" ${safeDefinition};`,
          state
        )
      ).not.toThrow();
    }

    validateMigrationStatement(
      `CREATE TYPE "task_archive_state" AS ENUM ('active', 'archived');`,
      state
    );
    expect(() =>
      validateMigrationStatement(
        'ALTER TABLE "tasks" ADD COLUMN "archive_state" "task_archive_state";',
        state
      )
    ).not.toThrow();

    for (const unsafeDefinition of [
      "text NOT NULL",
      "text DEFAULT 'pending'",
      "uuid REFERENCES profiles(user_id)",
      "text UNIQUE",
      "integer GENERATED ALWAYS AS IDENTITY",
      "smallserial",
      "serial",
      "bigserial",
      '"text"',
      '"existing_domain"'
    ]) {
      expect(() =>
        validateMigrationStatement(
          `ALTER TABLE "tasks" ADD COLUMN "unsafe" ${unsafeDefinition};`,
          migrationState()
        )
      ).toThrow(MigrationSafetyError);
    }
  });

  it("allows only the ADR 0051 GitHub Discussion check expansions on existing tables", () => {
    expect(() =>
      validateMigrationStatement(
        `ALTER TABLE "external_work_items" DROP CONSTRAINT "external_work_items_kind_valid";`,
        migrationState()
      )
    ).not.toThrow();
    expect(() =>
      validateMigrationStatement(
        `ALTER TABLE "external_work_items" ADD CONSTRAINT "external_work_items_kind_valid" CHECK ("external_work_items"."item_kind" in ('issue', 'pull_request', 'discussion'));`,
        migrationState()
      )
    ).not.toThrow();
    expect(() =>
      validateMigrationStatement(
        `ALTER TABLE "task_external_work_links" DROP CONSTRAINT "task_external_work_links_snapshot_valid";`,
        migrationState()
      )
    ).not.toThrow();
    expect(() =>
      validateMigrationStatement(
        `ALTER TABLE "task_external_work_links" ADD CONSTRAINT "task_external_work_links_snapshot_valid" CHECK (char_length(btrim("task_external_work_links"."repository_owner")) between 1 and 100 and char_length(btrim("task_external_work_links"."repository_name")) between 1 and 100 and "task_external_work_links"."item_number" between 1 and 2147483647 and "task_external_work_links"."item_kind" in ('issue', 'pull_request', 'discussion') and "task_external_work_links"."lifecycle_state" in ('open', 'draft', 'closed', 'merged') and "task_external_work_links"."relationship" in ('none', 'assigned', 'review_requested', 'author') and char_length(btrim("task_external_work_links"."title")) between 1 and 500 and char_length("task_external_work_links"."external_url") between 1 and 2048);`,
        migrationState()
      )
    ).not.toThrow();

    for (const sql of [
      'ALTER TABLE "external_work_items" DROP CONSTRAINT "external_work_items_provider_valid";',
      `ALTER TABLE "external_work_items" ADD CONSTRAINT "external_work_items_kind_valid" CHECK ("external_work_items"."item_kind" in ('issue', 'pull_request'));`,
      'ALTER TABLE "tasks" DROP CONSTRAINT "external_work_items_kind_valid";'
    ]) {
      expect(() => validateMigrationStatement(sql, migrationState())).toThrow(MigrationSafetyError);
    }
  });

  it("allows only the ADR 0025 reminder due index on an existing table", () => {
    expect(() =>
      validateMigrationStatement(
        'CREATE INDEX IF NOT EXISTS "task_reminders_due_schedule_idx" ON "task_reminders" USING btree ("status", "resolved_at", "id");',
        migrationState()
      )
    ).not.toThrow();

    for (const sql of [
      'CREATE INDEX "task_reminders_due_schedule_idx" ON "task_reminders" USING btree ("status", "resolved_at", "id");',
      'CREATE INDEX IF NOT EXISTS "task_reminders_due_schedule_idx" ON "tasks" USING btree ("status", "resolved_at", "id");',
      'CREATE INDEX IF NOT EXISTS "task_reminders_due_schedule_idx" ON "task_reminders" USING btree ("owner_id", "status", "resolved_at", "id");',
      'CREATE INDEX IF NOT EXISTS "another_index" ON "task_reminders" USING btree ("status", "resolved_at", "id");',
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS "task_reminders_due_schedule_idx" ON "task_reminders" USING btree ("status", "resolved_at", "id");'
    ]) {
      expect(() => validateMigrationStatement(sql, migrationState())).toThrow(MigrationSafetyError);
    }
  });

  it("rejects multi-action ALTER statements and behavioral CREATE TABLE clauses", () => {
    expect(() =>
      validateMigrationStatement(
        'ALTER TABLE "tasks" ADD COLUMN "archive_marker" text, DROP COLUMN "title";',
        migrationState()
      )
    ).toThrow("exactly one table action");

    const createdTableState = migrationState();
    validateMigrationStatement('CREATE TABLE "widgets" ("id" uuid);', createdTableState);
    expect(() =>
      validateMigrationStatement(
        `ALTER TABLE "widgets"
           ADD CONSTRAINT "widgets_id_check" CHECK ("id" IS NOT NULL),
           DROP COLUMN "id";`,
        createdTableState
      )
    ).toThrow("exactly one table action");

    for (const sql of [
      'CREATE TABLE "task_copy" ("title") AS SELECT "title" FROM "tasks";',
      'CREATE TABLE "task_child" ("extra" text) INHERITS ("tasks");'
    ]) {
      expect(() => validateMigrationStatement(sql, migrationState())).toThrow(
        "trailing clauses are not automatic-safe"
      );
    }
  });

  it("preserves quoted identifier case when tracking new objects", () => {
    const state = migrationState();
    validateMigrationStatement('CREATE TABLE "Tasks" ("id" uuid);', state);

    expect(state.createdTables).toContain("public.Tasks");
    expect(state.createdTables).not.toContain("public.tasks");
    expect(() =>
      validateMigrationStatement(
        'ALTER TABLE "tasks" ADD CONSTRAINT "tasks_id_check" CHECK ("id" IS NOT NULL);',
        state
      )
    ).toThrow("constraints on existing tables");

    expect(() =>
      validateMigrationStatement(
        'CREATE TABLE "Public"."case_sensitive_schema" ("id" uuid);',
        migrationState()
      )
    ).toThrow("product migrations may mutate only the public schema");

    expect(() =>
      validateMigrationStatement("CREATE TABLE Public.unquoted_schema (id uuid);", migrationState())
    ).not.toThrow();
  });

  it("rejects destructive, data-changing, and unsupported operations", () => {
    for (const sql of [
      'DROP TABLE "tasks";',
      'ALTER TABLE "tasks" DROP COLUMN "title";',
      'ALTER TABLE "tasks" RENAME COLUMN "title" TO "name";',
      'ALTER TABLE "tasks" ADD CONSTRAINT "tasks_exclusion" EXCLUDE ("sort_key" WITH =);',
      "ALTER TYPE \"task_priority\" ADD VALUE 'urgent';",
      'UPDATE "tasks" SET "title" = \'changed\';',
      'INSERT INTO "tasks" ("title") VALUES (\'seed\');',
      'CREATE INDEX "tasks_title_idx" ON "tasks" ("title");',
      'CREATE OR REPLACE FUNCTION "unsafe"() RETURNS void AS $$ BEGIN END $$ LANGUAGE plpgsql;'
    ]) {
      expect(() => validateMigrationStatement(sql, migrationState())).toThrow(MigrationSafetyError);
    }
  });

  it("rejects managed-schema targets while allowing foreign-key references", () => {
    expect(() =>
      validateMigrationStatement('CREATE TABLE "neon_auth"."shadow" ("id" uuid);', migrationState())
    ).toThrow("product migrations may mutate only the public schema");

    expect(() =>
      validateMigrationStatement(
        `CREATE TABLE "profile_links" (
          "user_id" uuid REFERENCES "neon_auth"."user"("id")
        );`,
        migrationState()
      )
    ).not.toThrow();
  });

  it("cannot hide a second statement in comments, quotes, or dollar strings", () => {
    const tokens = tokenizeSql(
      `ALTER TABLE "tasks" ADD COLUMN "note" text
       /* ; DROP TABLE tasks; */
       -- ; DROP TABLE profiles;
       ;`
    );
    expect(tokens.filter((token) => token.value === ";")).toHaveLength(1);

    expect(() =>
      validateMigrationStatement(
        `ALTER TABLE "tasks" ADD COLUMN "note" text;
         /* harmless comment */
         DROP TABLE "profiles";`,
        migrationState()
      )
    ).toThrow("exactly one SQL statement");

    expect(() => tokenizeSql("SELECT $$unterminated;", "quoted test")).toThrow(
      "unterminated dollar-quoted string"
    );
  });
});

describe("migration journal integrity", () => {
  it("loads an exact, contiguous, policy-compliant chain", async () => {
    const directory = await createMigrationDirectory();

    const plan = await loadMigrationPlan(directory);

    expect(plan.migrations).toHaveLength(1);
    expect(plan.migrations[0]).toMatchObject({
      fileName: "0000_initial.sql",
      folderMillis: 1_000,
      tag: "0000_initial"
    });
    expect(plan.migrations[0].hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("rejects journal gaps, duplicate timestamps, and stray SQL files", async () => {
    const gapDirectory = await createMigrationDirectory({
      entries: [
        {
          breakpoints: true,
          idx: 1,
          tag: "0001_gap",
          when: 1_000
        }
      ],
      files: {
        "0001_gap.sql": 'CREATE TABLE "gap" ("id" uuid);'
      }
    });
    await expect(loadMigrationPlan(gapDirectory)).rejects.toThrow("idx must be contiguous");

    const duplicateDirectory = await createMigrationDirectory({
      entries: [
        {
          breakpoints: true,
          idx: 0,
          tag: "0000_initial",
          when: 1_000
        },
        {
          breakpoints: true,
          idx: 1,
          tag: "0001_second",
          when: 1_000
        }
      ],
      files: {
        "0000_initial.sql": 'CREATE TABLE "initial" ("id" uuid);',
        "0001_second.sql": 'CREATE TABLE "second" ("id" uuid);'
      }
    });
    await expect(loadMigrationPlan(duplicateDirectory)).rejects.toThrow(
      "timestamps must be unique"
    );

    const strayDirectory = await createMigrationDirectory({
      files: {
        "0000_initial.sql": 'CREATE TABLE "widgets" ("id" uuid);',
        "9999_stray.sql": 'CREATE TABLE "stray" ("id" uuid);'
      }
    });
    await expect(loadMigrationPlan(strayDirectory)).rejects.toThrow("stray or unjournaled files");
  });

  it("requires the database ledger to be an exact prefix with matching hashes", () => {
    const migrations = [
      { folderMillis: 1_000, hash: "first" },
      { folderMillis: 2_000, hash: "second" }
    ];

    expect(() =>
      assertLedgerPrefix([{ created_at: "1000", hash: "first" }], migrations)
    ).not.toThrow();
    expect(() => assertLedgerPrefix([{ created_at: "2000", hash: "second" }], migrations)).toThrow(
      "does not match"
    );
    expect(() => assertLedgerPrefix([{ created_at: "1000", hash: "edited" }], migrations)).toThrow(
      "does not match"
    );
    expect(() =>
      assertLedgerPrefix(
        [
          { created_at: "1000", hash: "first" },
          { created_at: "2000", hash: "second" },
          { created_at: "3000", hash: "unknown" }
        ],
        migrations
      )
    ).toThrow("unknown to this release");
  });

  it("requires the explicitly unpooled connection variable", () => {
    expect(() =>
      readUnpooledDatabaseUrl({
        DATABASE_URL: "postgresql://pooler.example/uredan"
      })
    ).toThrow("DATABASE_URL_UNPOOLED is required");

    expect(
      readUnpooledDatabaseUrl({
        DATABASE_URL_UNPOOLED: "postgresql://direct.example/uredan"
      })
    ).toBe("postgresql://direct.example/uredan");

    for (const unsafeUrl of [
      "https://direct.example/uredan",
      "postgresql://ep-example-pooler.eu-central-1.aws.neon.tech/uredan",
      "postgresql://direct.example/uredan?pgbouncer=true",
      "postgresql://direct.example/uredan?pool_mode=transaction",
      "postgresql://direct.example/uredan?host=ep-example-pooler.neon.tech",
      "postgresql://direct.example"
    ]) {
      expect(() =>
        readUnpooledDatabaseUrl({
          DATABASE_URL_UNPOOLED: unsafeUrl
        })
      ).toThrow(MigrationSafetyError);
    }
  });

  it("applies unpooled URL validation to explicit migration runner inputs", async () => {
    await expect(
      migrateDatabase({
        databaseUrl:
          "postgresql://ep-example-pooler.eu-central-1.aws.neon.tech/uredan_migration_test"
      })
    ).rejects.toThrow("points to a pooled endpoint");
  });

  it("unwraps database causes without retrying unrelated failures", () => {
    const lockFailure = Object.assign(new Error("lock timeout"), { code: "55P03" });
    const wrappedLockFailure = new Error("Failed query", { cause: lockFailure });
    const duplicateColumnFailure = new Error("Failed query", {
      cause: Object.assign(new Error("duplicate column"), { code: "42701" })
    });
    const cyclicFailure = {};
    cyclicFailure.cause = cyclicFailure;

    expect(postgresErrorCode(wrappedLockFailure)).toBe("55P03");
    expect(isRetryableLockFailure(wrappedLockFailure)).toBe(true);
    expect(postgresErrorCode(duplicateColumnFailure)).toBe("42701");
    expect(isRetryableLockFailure(duplicateColumnFailure)).toBe(false);
    expect(postgresErrorCode(cyclicFailure)).toBeNull();
  });
});
