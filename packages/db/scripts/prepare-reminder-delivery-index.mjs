import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import process from "node:process";

import pg from "pg";

import { migrationLockKeys, postgresErrorCode, readUnpooledDatabaseUrl } from "./migrations.mjs";

const INDEX_NAME = "task_reminders_due_schedule_idx";
const EXPECTED_COLUMNS = ["status", "resolved_at", "id"];
const DEFAULT_LOCK_WAIT_MS = 120_000;
const DEFAULT_ATTEMPTS = 3;

function boundedInteger(value, fallback, name, minimum, maximum) {
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(`${name} must be an integer from ${minimum} to ${maximum}.`);
  }
  return parsed;
}

export function isExpectedReminderDeliveryIndex(row) {
  return (
    row?.index_schema === "public" &&
    row?.table_schema === "public" &&
    row?.table_name === "task_reminders" &&
    row?.access_method === "btree" &&
    row?.is_unique === false &&
    row?.predicate === null &&
    Array.isArray(row?.columns) &&
    JSON.stringify(row.columns) === JSON.stringify(EXPECTED_COLUMNS)
  );
}

async function readIndex(client) {
  const result = await client.query(
    `select
       index_namespace.nspname as index_schema,
       table_namespace.nspname as table_schema,
       indexed_table.relname as table_name,
       access_method.amname as access_method,
       index_state.indisunique as is_unique,
       index_state.indisvalid as is_valid,
       index_state.indisready as is_ready,
       pg_get_expr(index_state.indpred, index_state.indrelid) as predicate,
       array(
         select pg_get_indexdef(index_relation.oid, position, true)
           from generate_series(1, index_state.indnkeyatts) as indexed_column(position)
          order by position
       ) as columns
     from pg_class as index_relation
     join pg_namespace as index_namespace
       on index_namespace.oid = index_relation.relnamespace
     join pg_index as index_state
       on index_state.indexrelid = index_relation.oid
     join pg_class as indexed_table
       on indexed_table.oid = index_state.indrelid
     join pg_namespace as table_namespace
       on table_namespace.oid = indexed_table.relnamespace
     join pg_am as access_method
       on access_method.oid = index_relation.relam
    where index_namespace.nspname = 'public'
      and index_relation.relname = $1`,
    [INDEX_NAME]
  );
  return result.rows[0] ?? null;
}

async function acquireLock(client, waitMs) {
  const deadline = Date.now() + waitMs;
  while (Date.now() <= deadline) {
    const result = await client.query("select pg_try_advisory_lock($1, $2) as acquired", [
      migrationLockKeys[0],
      migrationLockKeys[1]
    ]);
    if (result.rows[0]?.acquired === true) return;
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 1_000));
  }
  throw new Error(`another migration still holds the advisory lock after ${waitMs}ms.`);
}

async function releaseLock(client) {
  await client.query("select pg_advisory_unlock($1, $2)", [
    migrationLockKeys[0],
    migrationLockKeys[1]
  ]);
}

async function ensureExactIndex(client) {
  const current = await readIndex(client);
  if (current) {
    if (!isExpectedReminderDeliveryIndex(current)) {
      throw new Error(`public.${INDEX_NAME} exists with an unexpected definition.`);
    }
    if (current.is_valid === true && current.is_ready === true) return "verified";
    await client.query(`drop index concurrently "public"."${INDEX_NAME}"`);
  }

  await client.query(
    `create index concurrently "${INDEX_NAME}"
       on "public"."task_reminders" using btree ("status", "resolved_at", "id")`
  );
  const created = await readIndex(client);
  if (
    !created ||
    !isExpectedReminderDeliveryIndex(created) ||
    created.is_valid !== true ||
    created.is_ready !== true
  ) {
    throw new Error(`public.${INDEX_NAME} was not created in a valid, ready state.`);
  }
  return "created";
}

export async function prepareReminderDeliveryIndex({
  databaseUrl = readUnpooledDatabaseUrl(),
  environment = process.env
} = {}) {
  const validatedDatabaseUrl = readUnpooledDatabaseUrl({
    DATABASE_URL_UNPOOLED: databaseUrl
  });
  const waitMs = boundedInteger(
    environment.UREDAN_MIGRATION_ADVISORY_LOCK_WAIT_MS,
    DEFAULT_LOCK_WAIT_MS,
    "UREDAN_MIGRATION_ADVISORY_LOCK_WAIT_MS",
    1_000,
    600_000
  );
  const attempts = boundedInteger(
    environment.UREDAN_MIGRATION_MAX_ATTEMPTS,
    DEFAULT_ATTEMPTS,
    "UREDAN_MIGRATION_MAX_ATTEMPTS",
    1,
    5
  );
  const client = new pg.Client({
    application_name: "uredan-reminder-index-preparation",
    connectionString: validatedDatabaseUrl
  });
  let lockAcquired = false;

  await client.connect();
  try {
    await client.query("select set_config('search_path', 'public', false)");
    await client.query("select set_config('lock_timeout', $1, false)", [
      environment.UREDAN_MIGRATION_DDL_LOCK_TIMEOUT ?? "5s"
    ]);
    await client.query("select set_config('statement_timeout', $1, false)", [
      environment.UREDAN_MIGRATION_STATEMENT_TIMEOUT ?? "10min"
    ]);
    await acquireLock(client, waitMs);
    lockAcquired = true;

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const outcome = await ensureExactIndex(client);
        console.log(`Reminder delivery index ${outcome}.`);
        return;
      } catch (error) {
        if (postgresErrorCode(error) !== "55P03" || attempt === attempts) throw error;
        const delayMs = attempt * 5_000;
        console.warn(
          `Reminder index lock attempt ${attempt} of ${attempts} failed safely; retrying in ${delayMs}ms.`
        );
        await new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs));
      }
    }
  } finally {
    if (lockAcquired) {
      try {
        await releaseLock(client);
      } catch {
        console.error("Reminder index advisory lock release failed; closing the session.");
      }
    }
    await client.end();
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : null;
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    await prepareReminderDeliveryIndex();
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Reminder index preparation failed.");
    process.exitCode = 1;
  }
}
