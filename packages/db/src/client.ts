import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";

import * as schema from "./schema";

function createDatabase() {
  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required when the Nunc database is accessed.");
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
