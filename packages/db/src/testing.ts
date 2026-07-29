import { drizzle } from "drizzle-orm/node-postgres";

import { installDbForTests, type Database } from "./client";
import * as schema from "./schema";

type QueryValue = boolean | Date | number | string | null;

const CONNECTION_ROUTING_QUERY_PARAMETERS = new Set([
  "database",
  "dbname",
  "host",
  "hostaddr",
  "password",
  "port",
  "service",
  "servicefile",
  "user"
]);

export interface PostgresTestConnection {
  close(): Promise<void>;
  queryRows<TRow extends Record<string, unknown>>(
    query: string,
    values?: readonly QueryValue[]
  ): Promise<TRow[]>;
}

export interface PostgresTestHarness {
  database: Database;
  assertMigrationsApplied(): Promise<void>;
  close(): Promise<void>;
  connect(): Promise<PostgresTestConnection>;
  queryRows<TRow extends Record<string, unknown>>(
    query: string,
    values?: readonly QueryValue[]
  ): Promise<TRow[]>;
  reset(): Promise<void>;
  seedAuthUsers(userIds: readonly string[]): Promise<void>;
}

function databaseUrl(): string {
  if (process.env.NODE_ENV !== "test" || process.env.VERCEL_ENV) {
    throw new Error("The PostgreSQL integration harness can only run in a local test process.");
  }
  if (process.env.UREDAN_RUN_DB_INTEGRATION !== "1") {
    throw new Error("Set UREDAN_RUN_DB_INTEGRATION=1 to enable PostgreSQL integration tests.");
  }

  const value = process.env.DATABASE_URL?.trim();
  if (!value) {
    throw new Error("DATABASE_URL is required for PostgreSQL integration tests.");
  }

  const parsed = new URL(value);
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("The integration DATABASE_URL must use PostgreSQL.");
  }
  if (
    [...parsed.searchParams.keys()].some((key) =>
      CONNECTION_ROUTING_QUERY_PARAMETERS.has(key.toLowerCase())
    )
  ) {
    throw new Error(
      "The integration DATABASE_URL may not override connection routing through query parameters."
    );
  }

  const name = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
  if (!/(?:^|[_-])test(?:$|[_-])/i.test(name) || /(?:prod|production|staging)/i.test(name)) {
    throw new Error("The integration database name must be explicitly test-scoped.");
  }

  return value;
}

export async function createPostgresTestHarness(): Promise<PostgresTestHarness> {
  const nodeDatabase = drizzle(databaseUrl(), { schema });
  const pool = nodeDatabase.$client;
  const restoreDatabase = installDbForTests(nodeDatabase as unknown as Database);
  let closed = false;

  async function queryRows<TRow extends Record<string, unknown>>(
    query: string,
    values: readonly QueryValue[] = []
  ): Promise<TRow[]> {
    const result = await pool.query(query, [...values]);
    return result.rows as TRow[];
  }

  return {
    database: nodeDatabase as unknown as Database,

    async assertMigrationsApplied() {
      const [tables] = await queryRows<{
        mcpAuditEvents: string | null;
        mcpOAuthGrants: string | null;
        profiles: string | null;
        rateLimits: string | null;
        syncMutationReceipts: string | null;
        taskChanges: string | null;
        tasks: string | null;
      }>(
        `select
           to_regclass('public.profiles')::text as "profiles",
           to_regclass('public.tasks')::text as "tasks",
           to_regclass('public.mcp_oauth_grants')::text as "mcpOAuthGrants",
           to_regclass('public.mcp_audit_events')::text as "mcpAuditEvents",
           to_regclass('public.rate_limits')::text as "rateLimits",
           to_regclass('public.sync_mutation_receipts')::text as "syncMutationReceipts",
           to_regclass('public.task_changes')::text as "taskChanges"`
      );

      if (
        !tables?.profiles ||
        !tables.tasks ||
        !tables.mcpOAuthGrants ||
        !tables.mcpAuditEvents ||
        !tables.rateLimits ||
        !tables.syncMutationReceipts ||
        !tables.taskChanges
      ) {
        throw new Error("The complete Uredan migration chain has not been applied.");
      }
    },

    async close() {
      if (closed) return;
      restoreDatabase();
      await pool.end();
      closed = true;
    },

    async connect() {
      const client = await pool.connect();
      let released = false;
      return {
        async close() {
          if (released) return;
          client.release();
          released = true;
        },
        async queryRows<TRow extends Record<string, unknown>>(
          query: string,
          values: readonly QueryValue[] = []
        ) {
          const result = await client.query(query, [...values]);
          return result.rows as TRow[];
        }
      };
    },

    queryRows,

    async reset() {
      await pool.query(
        "truncate table mcp_audit_events, mcp_oauth_grants, sync_mutation_receipts, task_changes, rate_limits, billing_events, subscriptions, tasks, profiles restart identity cascade"
      );
      await pool.query('delete from neon_auth."user"');
    },

    async seedAuthUsers(userIds) {
      if (userIds.length === 0) return;
      const placeholders = userIds.map((_, index) => `($${index + 1}::uuid)`).join(", ");
      await pool.query(
        `insert into neon_auth."user" (id) values ${placeholders} on conflict (id) do nothing`,
        [...userIds]
      );
    }
  };
}
