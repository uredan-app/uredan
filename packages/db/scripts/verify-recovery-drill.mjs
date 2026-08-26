import { createHash } from "node:crypto";
import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import pg from "pg";

import { assertLedgerPrefix, loadMigrationPlan, readUnpooledDatabaseUrl } from "./migrations.mjs";

export const RECOVERY_EVIDENCE_VERSION = 1;
export const RECOVERY_POSTGRES_MAJOR_VERSION = 17;

export const RECOVERY_DATABASE_URL_VARIABLE = "UREDAN_RECOVERY_DATABASE_URL_UNPOOLED";
const DEPLOYED_DATABASE_URL_VARIABLES = Object.freeze(["DATABASE_URL", "DATABASE_URL_UNPOOLED"]);
const HEX_DIGEST = /^[a-f0-9]{64}$/;

export class RecoveryDrillError extends Error {
  code = "recovery_drill_not_verified";

  constructor(message = "Recovery drill verification did not pass.") {
    super(message);
    this.name = "RecoveryDrillError";
  }
}

/**
 * Recovery evidence names variables, counts, and digests. It must never repeat a
 * configured connection string, so every message is compared against the values
 * this run can see before it is allowed to escape.
 */
export function recoveryDrillError(message, secrets = []) {
  for (const secret of secrets) {
    if (typeof secret === "string" && secret.length >= 4 && message.includes(secret)) {
      return new RecoveryDrillError(
        "A recovery drill message disclosed a configured value and was withheld."
      );
    }
  }
  return new RecoveryDrillError(message);
}

export function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * Neon endpoint hostnames encode a random endpoint id followed by the region.
 * Only the region labels are recorded; the endpoint id stays out of evidence.
 */
export function endpointRegionLabel(hostname) {
  const labels = String(hostname).toLowerCase().split(".");
  if (labels.length < 4) return null;
  if (labels.at(-1) !== "tech" || labels.at(-2) !== "neon") return null;
  return labels.slice(1, -2).join(".") || null;
}

export function normalizedEndpointHost(hostname) {
  const labels = String(hostname).toLowerCase().split(".");
  labels[0] = labels[0].replace(/-pooler$/, "");
  return labels.join(".");
}

export function readRecoveryDatabaseUrl(environment = process.env) {
  const configured = environment[RECOVERY_DATABASE_URL_VARIABLE]?.trim();
  const secrets = [
    configured,
    ...DEPLOYED_DATABASE_URL_VARIABLES.map((name) => environment[name]?.trim())
  ].filter(Boolean);

  if (!configured) {
    throw recoveryDrillError(
      `${RECOVERY_DATABASE_URL_VARIABLE} is required; point it at the recovery branch's direct endpoint.`,
      secrets
    );
  }

  let validated;
  try {
    validated = readUnpooledDatabaseUrl({ DATABASE_URL_UNPOOLED: configured });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "was rejected.";
    throw recoveryDrillError(
      `${RECOVERY_DATABASE_URL_VARIABLE} ${detail.replace("DATABASE_URL_UNPOOLED ", "")}`,
      secrets
    );
  }

  const recoveryHost = normalizedEndpointHost(new URL(validated).hostname);
  for (const name of DEPLOYED_DATABASE_URL_VARIABLES) {
    const deployed = environment[name]?.trim();
    if (!deployed) continue;
    let deployedHost;
    try {
      deployedHost = normalizedEndpointHost(new URL(deployed).hostname);
    } catch {
      continue;
    }
    if (deployedHost === recoveryHost) {
      throw recoveryDrillError(
        `${RECOVERY_DATABASE_URL_VARIABLE} resolves to the same endpoint as ${name}; a drill must run against a restored recovery endpoint.`,
        secrets
      );
    }
  }

  return validated;
}

export const recoveryDrillSchemaShape = Object.freeze({
  authUserTable: 1,
  profilesTable: 1,
  profilesPrimaryKey: 1,
  profilesAuthUserForeignKey: 1,
  tasksTable: 1,
  tasksOwnerForeignKey: 1,
  subscriptionsTable: 1,
  subscriptionsOwnerForeignKey: 1,
  subscriptionsStripeUniqueIndexes: 2,
  rateLimitsTable: 1,
  rateLimitsPrimaryKey: 1,
  rateLimitsValidatedChecks: 4,
  migrationLedgerTable: 1
});

export const recoveryDrillSchemaKeys = Object.freeze(Object.keys(recoveryDrillSchemaShape));

export const recoveryDrillIntegrityKeys = Object.freeze([
  "profilesWithoutAuthUser",
  "tasksWithoutProfile",
  "subscriptionsWithoutProfile",
  "rateLimitsWithInvalidKeyHash",
  "rateLimitsWithInvalidWindow"
]);

export const recoveryDrillInventoryKeys = Object.freeze([
  "authUsers",
  "profiles",
  "tasks",
  "subscriptions",
  "rateLimits"
]);

const schemaShapeSql = `
/* recovery_drill_schema */
with relations as materialized (
  select
    to_regclass('neon_auth."user"') as auth_user,
    to_regclass('public.profiles') as profiles,
    to_regclass('public.tasks') as tasks,
    to_regclass('public.subscriptions') as subscriptions,
    to_regclass('public.rate_limits') as rate_limits,
    to_regclass('drizzle.__drizzle_migrations') as migration_ledger
)
select
  (select count(*)::integer from relations where auth_user is not null) as "authUserTable",
  (select count(*)::integer from relations where profiles is not null) as "profilesTable",
  (
    select count(*)::integer
      from pg_catalog.pg_constraint constraint_record, relations relation
     where constraint_record.conrelid = relation.profiles
       and constraint_record.contype = 'p'
  ) as "profilesPrimaryKey",
  (
    select count(*)::integer
      from pg_catalog.pg_constraint constraint_record, relations relation
     where constraint_record.conrelid = relation.profiles
       and constraint_record.confrelid = relation.auth_user
       and constraint_record.contype = 'f'
       and constraint_record.convalidated
       and constraint_record.conname = 'profiles_user_id_neon_auth_user_id_fk'
  ) as "profilesAuthUserForeignKey",
  (select count(*)::integer from relations where tasks is not null) as "tasksTable",
  (
    select count(*)::integer
      from pg_catalog.pg_constraint constraint_record, relations relation
     where constraint_record.conrelid = relation.tasks
       and constraint_record.confrelid = relation.profiles
       and constraint_record.contype = 'f'
       and constraint_record.convalidated
       and constraint_record.conname = 'tasks_owner_id_profiles_user_id_fk'
  ) as "tasksOwnerForeignKey",
  (select count(*)::integer from relations where subscriptions is not null) as "subscriptionsTable",
  (
    select count(*)::integer
      from pg_catalog.pg_constraint constraint_record, relations relation
     where constraint_record.conrelid = relation.subscriptions
       and constraint_record.confrelid = relation.profiles
       and constraint_record.contype = 'f'
       and constraint_record.convalidated
       and constraint_record.conname = 'subscriptions_owner_id_profiles_user_id_fk'
  ) as "subscriptionsOwnerForeignKey",
  (
    select count(*)::integer
      from pg_catalog.pg_index index_record, relations relation
     where index_record.indrelid = relation.subscriptions
       and index_record.indisunique
       and index_record.indisvalid
       and index_record.indexrelid in (
         to_regclass('public.subscriptions_stripe_customer_idx'),
         to_regclass('public.subscriptions_stripe_subscription_idx')
       )
  ) as "subscriptionsStripeUniqueIndexes",
  (select count(*)::integer from relations where rate_limits is not null) as "rateLimitsTable",
  (
    select count(*)::integer
      from pg_catalog.pg_constraint constraint_record, relations relation
     where constraint_record.conrelid = relation.rate_limits
       and constraint_record.contype = 'p'
       and constraint_record.conname = 'rate_limits_scope_key_hash_pk'
  ) as "rateLimitsPrimaryKey",
  (
    select count(*)::integer
      from pg_catalog.pg_constraint constraint_record, relations relation
     where constraint_record.conrelid = relation.rate_limits
       and constraint_record.contype = 'c'
       and constraint_record.convalidated
       and constraint_record.conname in (
         'rate_limits_scope_not_blank',
         'rate_limits_key_hash_valid',
         'rate_limits_request_count_valid',
         'rate_limits_window_valid'
       )
  ) as "rateLimitsValidatedChecks",
  (
    select count(*)::integer from relations where migration_ledger is not null
  ) as "migrationLedgerTable"
`;

const inventorySql = `
/* recovery_drill_inventory */
select
  (select count(*)::integer from neon_auth."user") as "authUsers",
  (select count(*)::integer from public.profiles) as "profiles",
  (select count(*)::integer from public.tasks) as "tasks",
  (select count(*)::integer from public.subscriptions) as "subscriptions",
  (select count(*)::integer from public.rate_limits) as "rateLimits",
  (
    select count(*)::integer
      from public.profiles profile_record
      left join neon_auth."user" auth_record on auth_record.id = profile_record.user_id
     where auth_record.id is null
  ) as "profilesWithoutAuthUser",
  (
    select count(*)::integer
      from public.tasks task_record
      left join public.profiles profile_record on profile_record.user_id = task_record.owner_id
     where profile_record.user_id is null
  ) as "tasksWithoutProfile",
  (
    select count(*)::integer
      from public.subscriptions subscription_record
      left join public.profiles profile_record
        on profile_record.user_id = subscription_record.owner_id
     where profile_record.user_id is null
  ) as "subscriptionsWithoutProfile",
  (
    select count(*)::integer from public.rate_limits where char_length(key_hash) <> 64
  ) as "rateLimitsWithInvalidKeyHash",
  (
    select count(*)::integer from public.rate_limits where expires_at <= window_started_at
  ) as "rateLimitsWithInvalidWindow"
`;

const serverSql = `
/* recovery_drill_server */
select current_setting('server_version_num')::integer as "serverVersionNum"
`;

const migrationLedgerSql = `
/* recovery_drill_migration_ledger */
select hash, created_at
  from drizzle.__drizzle_migrations
 order by created_at, id
`;

function frozenIntegerCounts(value, keys) {
  if (!value || typeof value !== "object") throw new RecoveryDrillError();
  const counts = {};
  for (const key of keys) {
    const count = value[key];
    if (!Number.isSafeInteger(count) || count < 0) throw new RecoveryDrillError();
    counts[key] = count;
  }
  return Object.freeze(counts);
}

export function isExpectedRecoveryDrillSchema(value) {
  try {
    const schema = frozenIntegerCounts(value, recoveryDrillSchemaKeys);
    return recoveryDrillSchemaKeys.every((key) => schema[key] === recoveryDrillSchemaShape[key]);
  } catch {
    return false;
  }
}

export function recoveryDrillEvidence({
  endpoint,
  inventory: inventoryValue,
  migrations,
  schema: schemaValue,
  serverVersionNum
}) {
  const schema = frozenIntegerCounts(schemaValue, recoveryDrillSchemaKeys);
  const integrity = frozenIntegerCounts(inventoryValue, recoveryDrillIntegrityKeys);
  const inventory = frozenIntegerCounts(inventoryValue, recoveryDrillInventoryKeys);

  if (!Number.isSafeInteger(serverVersionNum) || serverVersionNum < 100_000) {
    throw new RecoveryDrillError();
  }
  if (!HEX_DIGEST.test(endpoint?.hostDigest ?? "")) throw new RecoveryDrillError();
  if (
    !Number.isSafeInteger(migrations?.applied) ||
    !Number.isSafeInteger(migrations?.checkedIn) ||
    migrations.applied < 0 ||
    migrations.checkedIn < 1 ||
    migrations.applied > migrations.checkedIn
  ) {
    throw new RecoveryDrillError();
  }

  const majorVersion = Math.trunc(serverVersionNum / 10_000);
  const verified =
    isExpectedRecoveryDrillSchema(schema) &&
    recoveryDrillIntegrityKeys.every((key) => integrity[key] === 0) &&
    majorVersion === RECOVERY_POSTGRES_MAJOR_VERSION;

  const evidence = {
    evidenceVersion: RECOVERY_EVIDENCE_VERSION,
    phase: "recovery_drill_verification",
    verified,
    endpoint: Object.freeze({
      hostDigest: endpoint.hostDigest,
      pooled: false,
      regionLabel: endpoint.regionLabel ?? null
    }),
    integrity,
    inventory,
    migrations: Object.freeze({
      applied: migrations.applied,
      checkedIn: migrations.checkedIn,
      complete: migrations.applied === migrations.checkedIn
    }),
    postgres: Object.freeze({ majorVersion }),
    schema
  };

  return Object.freeze({ ...evidence, evidenceDigest: digest(canonicalJson(evidence)) });
}

export function assertRecoveryDrillVerified(evidence) {
  if (evidence?.phase !== "recovery_drill_verification" || evidence.verified !== true) {
    throw new RecoveryDrillError();
  }
}

export async function verifyRecoveryDrillOnClient(client, options = {}) {
  const environment = options.environment ?? process.env;
  const logger = options.logger ?? console;
  const plan = options.migrationPlan ?? (await loadMigrationPlan());
  let transactionOpen = false;
  let evidence = null;
  let failure = null;

  try {
    await client.query("begin transaction isolation level repeatable read read only");
    transactionOpen = true;
    await client.query("select pg_catalog.set_config('search_path', 'pg_catalog, public', true)");
    await client.query("select pg_catalog.set_config('statement_timeout', $1, true)", [
      environment.UREDAN_MIGRATION_STATEMENT_TIMEOUT ?? "5min"
    ]);
    await client.query(
      "select pg_catalog.set_config('idle_in_transaction_session_timeout', $1, true)",
      [environment.UREDAN_MIGRATION_IDLE_TRANSACTION_TIMEOUT ?? "1min"]
    );

    const schemaResult = await client.query(schemaShapeSql);
    const schema = frozenIntegerCounts(schemaResult.rows[0], recoveryDrillSchemaKeys);
    if (!isExpectedRecoveryDrillSchema(schema)) throw new RecoveryDrillError();

    const inventoryResult = await client.query(inventorySql);
    const serverResult = await client.query(serverSql);
    const ledgerResult = await client.query(migrationLedgerSql);

    try {
      assertLedgerPrefix(ledgerResult.rows, plan.migrations, "restored migration history");
    } catch {
      throw new RecoveryDrillError(
        "The restored migration history is not a prefix of the checked-in migration chain."
      );
    }

    evidence = recoveryDrillEvidence({
      endpoint: options.endpoint ?? { hostDigest: digest("unknown"), regionLabel: null },
      inventory: inventoryResult.rows[0],
      migrations: { applied: ledgerResult.rows.length, checkedIn: plan.migrations.length },
      schema,
      serverVersionNum: serverResult.rows[0]?.serverVersionNum
    });
    logger.log(JSON.stringify(evidence));
    assertRecoveryDrillVerified(evidence);

    await client.query("commit");
    transactionOpen = false;
  } catch (error) {
    failure = error instanceof RecoveryDrillError ? error : new RecoveryDrillError();
    if (transactionOpen) {
      try {
        await client.query("rollback");
        transactionOpen = false;
      } catch {
        // The verification failure stays authoritative; closing ends the read-only transaction.
      }
    }
  }

  if (failure) throw failure;
  if (!evidence) throw new RecoveryDrillError();
  return evidence;
}

export async function verifyRecoveryDrill(options = {}) {
  const environment = options.environment ?? process.env;
  const databaseUrl = options.databaseUrl ?? readRecoveryDatabaseUrl(environment);
  const hostname = new URL(databaseUrl).hostname;
  const endpoint = {
    hostDigest: digest(normalizedEndpointHost(hostname)),
    regionLabel: endpointRegionLabel(hostname)
  };
  const createClient = options.createClient ?? ((config) => new pg.Client(config));
  let client = null;
  let evidence = null;
  let failure = null;

  try {
    client = createClient({
      application_name: "uredan-recovery-drill-verification",
      connectionString: databaseUrl
    });
    await client.connect();
    evidence = await verifyRecoveryDrillOnClient(client, {
      endpoint,
      environment,
      logger: options.logger,
      migrationPlan: options.migrationPlan
    });
  } catch (error) {
    failure = error instanceof RecoveryDrillError ? error : new RecoveryDrillError();
  } finally {
    if (client) {
      try {
        await client.end();
      } catch {
        failure ??= new RecoveryDrillError();
      }
    }
  }

  if (failure) throw failure;
  if (!evidence) throw new RecoveryDrillError();
  return evidence;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : null;
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    const evidence = await verifyRecoveryDrill();
    console.log(
      `Recovery drill verification passed. Evidence version ${evidence.evidenceVersion}, ` +
        `digest ${evidence.evidenceDigest}. Record it in docs/recovery.md.`
    );
  } catch (error) {
    console.error(
      error instanceof RecoveryDrillError
        ? error.message
        : "Recovery drill verification did not pass."
    );
    process.exitCode = 1;
  }
}
