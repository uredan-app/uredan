import { Pool } from "@neondatabase/serverless";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-serverless";

import migrationLedger from "./migration-ledger.json";
import * as schema from "./schema";

function createDatabase() {
  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required when the Uredan database is accessed.");
  }

  const pool = new Pool({ connectionString: databaseUrl });
  return drizzle(pool, { schema });
}

export type Database = ReturnType<typeof createDatabase>;

let database: Database | undefined;

export function getDb(): Database {
  database ??= createDatabase();
  return database;
}

function resultRows(result: unknown): unknown[] {
  if (Array.isArray(result)) return result;
  if (
    typeof result === "object" &&
    result !== null &&
    "rows" in result &&
    Array.isArray((result as { rows: unknown }).rows)
  ) {
    return (result as { rows: unknown[] }).rows;
  }
  return [];
}

export async function checkDatabaseHealth(): Promise<void> {
  const result = await getDb().execute(sql`
    select hash, created_at as "createdAt"
      from "drizzle"."__drizzle_migrations"
     order by created_at, id
  `);
  const rows = resultRows(result);

  if (rows.length < migrationLedger.entries.length) {
    throw new Error("Database migration ledger does not match this application.");
  }
  for (const [index, expected] of migrationLedger.entries.entries()) {
    const row = rows[index];
    if (
      typeof row !== "object" ||
      row === null ||
      (row as { hash?: unknown }).hash !== expected.hash ||
      Number((row as { createdAt?: unknown }).createdAt) !== expected.createdAt
    ) {
      throw new Error("Database migration ledger does not match this application.");
    }
  }

  await getDb().execute(sql`select 1 from "public"."tasks" limit 0`);
}

export function installDbForTests(testDatabase: Database): () => void {
  if (process.env.NODE_ENV !== "test" || process.env.VERCEL_ENV) {
    throw new Error("installDbForTests can only be called in a local test process.");
  }

  const previousDatabase = database;
  database = testDatabase;
  let restored = false;

  return () => {
    if (restored) return;
    database = previousDatabase;
    restored = true;
  };
}

export function resetDbForTests(): void {
  if (process.env.NODE_ENV !== "test" || process.env.VERCEL_ENV) {
    throw new Error("resetDbForTests can only be called in a test process.");
  }

  database = undefined;
}
