import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";

import * as schema from "./schema";

function createDatabase() {
  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required when the Nunc database is accessed.");
  }

  return drizzle(neon(databaseUrl), { schema });
}

export type Database = ReturnType<typeof createDatabase>;

let database: Database | undefined;

export function getDb(): Database {
  database ??= createDatabase();
  return database;
}

export function resetDbForTests(): void {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("resetDbForTests can only be called in a test process.");
  }

  database = undefined;
}
