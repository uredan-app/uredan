import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import process from "node:process";

import pg from "pg";

import { auditSourceLinkTransitionOnClient } from "./audit-source-link-transition.mjs";
import { migrationLockKeys, postgresErrorCode, readUnpooledDatabaseUrl } from "./migrations.mjs";

const TABLE_NAME = "task_external_work_links";
const DEFAULT_LOCK_WAIT_MS = 120_000;
const DEFAULT_ATTEMPTS = 3;

const identityTrimCharactersSql = [
  9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201,
  8202, 8232, 8233, 8239, 8287, 12288, 65279
]
  .map((codePoint) => `pg_catalog.chr(${codePoint})`)
  .join(" || ");

const providerResourceIdCompleteSql = `
  "provider_resource_id" is not null
  and (
    pg_catalog.char_length("provider_resource_id") +
    pg_catalog.regexp_count("provider_resource_id", U&'[\\+010000-\\+10FFFF]')
  ) between 1 and 512
  and "provider_resource_id" = pg_catalog.btrim(
    "provider_resource_id",
    ${identityTrimCharactersSql}
  )
  and "provider_resource_id" !~ U&'[\\0001-\\001F\\007F]'`;

const digestProjectionSql = `pg_catalog.encode(
  pg_catalog.sha256(
    pg_catalog.convert_to(
      '[' ||
      pg_catalog.to_json('uredan-source-identity-v1'::text)::text || ',' ||
      pg_catalog.to_json(owner_id::text)::text || ',' ||
      pg_catalog.to_json(provider)::text || ',' ||
      pg_catalog.to_json(provider_instance)::text || ',' ||
      pg_catalog.to_json(resource_type)::text || ',' ||
      pg_catalog.to_json(provider_resource_id)::text ||
      ']',
      'UTF8'
    )
  ),
  'hex'
)`;

export const sourceLinkTransitionIndexes = Object.freeze([
  Object.freeze({
    name: "task_external_work_links_owner_active_digest_unique",
    unique: true,
    columns: Object.freeze(["owner_id", "source_identity_digest"]),
    opclasses: Object.freeze(["pg_catalog.uuid_ops", "pg_catalog.text_ops"]),
    predicate:
      "((source_identity_digest IS NOT NULL) AND ((state IS NULL) OR (state = 'active'::text)))",
    createSql: `create unique index concurrently "task_external_work_links_owner_active_digest_unique"
      on "public"."task_external_work_links" using btree ("owner_id", "source_identity_digest")
      where "source_identity_digest" is not null and ("state" is null or "state" = 'active')`
  }),
  Object.freeze({
    name: "task_external_work_links_owner_active_item_unique",
    unique: true,
    columns: Object.freeze(["owner_id", "item_id"]),
    opclasses: Object.freeze(["pg_catalog.uuid_ops", "pg_catalog.uuid_ops"]),
    predicate: "((item_id IS NOT NULL) AND ((state IS NULL) OR (state = 'active'::text)))",
    createSql: `create unique index concurrently "task_external_work_links_owner_active_item_unique"
      on "public"."task_external_work_links" using btree ("owner_id", "item_id")
      where "item_id" is not null and ("state" is null or "state" = 'active')`
  }),
  Object.freeze({
    name: "task_external_work_links_owner_task_state_idx",
    unique: false,
    columns: Object.freeze([
      "owner_id",
      "task_id",
      "state",
      "relationship_mode",
      "created_at",
      "id"
    ]),
    opclasses: Object.freeze([
      "pg_catalog.uuid_ops",
      "pg_catalog.uuid_ops",
      "pg_catalog.text_ops",
      "pg_catalog.text_ops",
      "pg_catalog.timestamptz_ops",
      "pg_catalog.uuid_ops"
    ]),
    predicate: null,
    createSql: `create index concurrently "task_external_work_links_owner_task_state_idx"
      on "public"."task_external_work_links" using btree
      ("owner_id", "task_id", "state", "relationship_mode", "created_at", "id")`
  })
]);

export const sourceLinkTransitionChecks = Object.freeze([
  Object.freeze({
    name: "task_external_work_links_state_valid",
    expressionSha256: "767e9e0b1c0f282da7110131e9f6fca8503154e799f1d194d3bbca0bb6d8311b",
    checkSql: `(
      "updated_at" >= "created_at"
      and (
        (
          "state" is null
          and "relationship_mode" is null
          and "direction_policy_version" is null
          and "detached_at" is null
          and "detached_reason" is null
        ) or (
          "state" is not null
          and "state" = 'active'
          and "relationship_mode" is not null
          and "relationship_mode" in ('created_from', 'attached')
          and "direction_policy_version" is not null
          and "direction_policy_version" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$'
          and "detached_at" is null
          and "detached_reason" is null
        ) or (
          "state" is not null
          and "state" = 'detached'
          and "relationship_mode" is not null
          and "relationship_mode" in ('created_from', 'attached')
          and "direction_policy_version" is not null
          and "direction_policy_version" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$'
          and "detached_at" is not null
          and "detached_reason" is not null
          and "detached_reason" in ('owner_unlinked', 'relinked')
          and "detached_at" >= "created_at"
          and "detached_at" <= "updated_at"
        )
      )
    ) is true`
  }),
  Object.freeze({
    name: "task_external_work_links_identity_complete",
    expressionSha256: "0bfd7d0fda1624eb82cf00608c63a5d3f0ac0fd83c9a16c196b388d77537d716",
    checkSql: `(
      (
        "item_id" is not null
        and "state" is null
        and "provider_instance" is null
        and "resource_type" is null
        and "provider_resource_id" is null
        and "source_identity_digest" is null
      ) or (
        "item_id" is not null
        and "state" is not null
        and "state" = 'active'
        and "provider_instance" is not null
        and "provider_instance" = 'github.com'
        and "resource_type" is not null
        and "resource_type" ~ '^[a-z][a-z0-9_]{0,63}$'
        and "resource_type" = "item_kind"
        and ${providerResourceIdCompleteSql}
        and "source_identity_digest" is not null
        and "source_identity_digest" ~ '^[a-f0-9]{64}$'
        and "source_identity_digest" = ${digestProjectionSql}
      ) or (
        "item_id" is null
        and "state" is not null
        and "state" = 'detached'
        and "provider_instance" is not null
        and "provider_instance" = 'github.com'
        and "resource_type" is not null
        and "resource_type" ~ '^[a-z][a-z0-9_]{0,63}$'
        and "resource_type" = "item_kind"
        and ${providerResourceIdCompleteSql}
        and "source_identity_digest" is not null
        and "source_identity_digest" ~ '^[a-f0-9]{64}$'
        and "source_identity_digest" = ${digestProjectionSql}
        and "relationship_mode" is not null
        and "direction_policy_version" is not null
      )
    ) is true`
  })
]);

export class SourceLinkTransitionPreparationError extends Error {
  code = "source_link_transition_preparation_failed";

  constructor() {
    super("Source-link transition preparation did not complete.");
    this.name = "SourceLinkTransitionPreparationError";
  }
}

function boundedInteger(value, fallback, name, minimum, maximum) {
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new SourceLinkTransitionPreparationError();
  }
  return parsed;
}

function sameArray(left, right) {
  return Array.isArray(left) && JSON.stringify(left) === JSON.stringify(right);
}

function indexDefinitionFor(row) {
  return sourceLinkTransitionIndexes.find((definition) => definition.name === row?.name) ?? null;
}

function checkDefinitionFor(row) {
  return sourceLinkTransitionChecks.find((definition) => definition.name === row?.name) ?? null;
}

export function isExpectedSourceLinkTransitionIndexDefinition(row) {
  const definition = indexDefinitionFor(row);
  return (
    definition !== null &&
    row.indexSchema === "public" &&
    row.relationKind === "i" &&
    row.relationPersistence === "p" &&
    row.tableSchema === "public" &&
    row.tableName === TABLE_NAME &&
    row.tableKind === "r" &&
    row.accessMethod === "btree" &&
    row.isUnique === definition.unique &&
    row.isPrimary === false &&
    row.isExclusion === false &&
    row.nullsNotDistinct === false &&
    row.checkXmin === false &&
    row.keyCount === definition.columns.length &&
    row.attributeCount === definition.columns.length &&
    row.hasExpressions === false &&
    row.predicate === definition.predicate &&
    sameArray(row.columns, definition.columns) &&
    sameArray(row.opclasses, definition.opclasses) &&
    sameArray(
      row.sortOptions,
      definition.columns.map(() => 0)
    ) &&
    sameArray(row.options, []) &&
    row.tablespaceOid === 0 &&
    row.constraintCount === 0
  );
}

export function isReadySourceLinkTransitionIndex(row) {
  return (
    isExpectedSourceLinkTransitionIndexDefinition(row) &&
    row.isValid === true &&
    row.isReady === true &&
    row.isLive === true
  );
}

export function isRecoverableSourceLinkTransitionIndex(row) {
  return (
    isExpectedSourceLinkTransitionIndexDefinition(row) &&
    row.isValid === false &&
    typeof row.isLive === "boolean" &&
    typeof row.isReady === "boolean"
  );
}

export function isExpectedSourceLinkTransitionCheck(row) {
  const definition = checkDefinitionFor(row);
  return (
    definition !== null &&
    row.tableSchema === "public" &&
    row.tableName === TABLE_NAME &&
    row.tableKind === "r" &&
    row.constraintType === "c" &&
    row.isDeferrable === false &&
    row.isDeferred === false &&
    row.isLocal === true &&
    row.inheritanceCount === 0 &&
    row.hasNoParent === true &&
    row.noInherit === false &&
    typeof row.isValidated === "boolean" &&
    row.expressionSha256 === definition.expressionSha256
  );
}

async function readIndex(client, name) {
  const result = await client.query(
    `/* source_link_transition_index_shape */
     select
       index_relation.relname as "name",
       index_namespace.nspname as "indexSchema",
       index_relation.relkind as "relationKind",
       index_relation.relpersistence as "relationPersistence",
       table_namespace.nspname as "tableSchema",
       indexed_table.relname as "tableName",
       indexed_table.relkind as "tableKind",
       access_method.amname as "accessMethod",
       index_state.indisunique as "isUnique",
       index_state.indisvalid as "isValid",
       index_state.indisready as "isReady",
       index_state.indislive as "isLive",
       index_state.indisprimary as "isPrimary",
       index_state.indisexclusion as "isExclusion",
       index_state.indnullsnotdistinct as "nullsNotDistinct",
       index_state.indcheckxmin as "checkXmin",
       index_state.indnkeyatts::integer as "keyCount",
       index_state.indnatts::integer as "attributeCount",
       index_state.indexprs is not null as "hasExpressions",
       pg_catalog.pg_get_expr(index_state.indpred, index_state.indrelid) as "predicate",
       array(
         select pg_catalog.pg_get_indexdef(index_relation.oid, position, true)
         from pg_catalog.generate_series(1, index_state.indnkeyatts) as key_position(position)
         order by position
       ) as "columns",
       array(
         select (operator_namespace.nspname || '.' || operator_class.opcname)::text
         from pg_catalog.unnest(index_state.indclass) with ordinality
           as indexed_key(operator_class_oid, position)
         join pg_catalog.pg_opclass operator_class
           on operator_class.oid = indexed_key.operator_class_oid
         join pg_catalog.pg_namespace operator_namespace
           on operator_namespace.oid = operator_class.opcnamespace
         where indexed_key.position <= index_state.indnkeyatts
         order by indexed_key.position
       ) as "opclasses",
       array(
         select index_state.indoption[position - 1]::integer
         from pg_catalog.generate_series(1, index_state.indnkeyatts) as key_position(position)
         order by position
       ) as "sortOptions",
       coalesce(index_relation.reloptions, array[]::text[]) as "options",
       index_relation.reltablespace::integer as "tablespaceOid",
       (
         select count(*)::integer
         from pg_catalog.pg_constraint constraint_record
         where constraint_record.conindid = index_relation.oid
       ) as "constraintCount"
     from pg_catalog.pg_class index_relation
     join pg_catalog.pg_namespace index_namespace
       on index_namespace.oid = index_relation.relnamespace
     left join pg_catalog.pg_index index_state
       on index_state.indexrelid = index_relation.oid
     left join pg_catalog.pg_class indexed_table
       on indexed_table.oid = index_state.indrelid
     left join pg_catalog.pg_namespace table_namespace
       on table_namespace.oid = indexed_table.relnamespace
     left join pg_catalog.pg_am access_method
       on access_method.oid = index_relation.relam
     where index_namespace.nspname = 'public'
       and index_relation.relname = $1`,
    [name]
  );
  if (result.rows.length > 1) throw new SourceLinkTransitionPreparationError();
  return result.rows[0] ?? null;
}

async function readCheck(client, name) {
  const result = await client.query(
    `/* source_link_transition_check_shape */
     select
       constraint_record.conname as "name",
       table_namespace.nspname as "tableSchema",
       source_table.relname as "tableName",
       source_table.relkind as "tableKind",
       constraint_record.contype as "constraintType",
       constraint_record.convalidated as "isValidated",
       constraint_record.condeferrable as "isDeferrable",
       constraint_record.condeferred as "isDeferred",
       constraint_record.conislocal as "isLocal",
       constraint_record.coninhcount::integer as "inheritanceCount",
       constraint_record.conparentid = 0 as "hasNoParent",
       constraint_record.connoinherit as "noInherit",
       pg_catalog.encode(
         pg_catalog.sha256(
           pg_catalog.convert_to(
             pg_catalog.pg_get_expr(constraint_record.conbin, constraint_record.conrelid),
             'UTF8'
           )
         ),
         'hex'
       ) as "expressionSha256"
     from pg_catalog.pg_constraint constraint_record
     join pg_catalog.pg_class source_table
       on source_table.oid = constraint_record.conrelid
     join pg_catalog.pg_namespace table_namespace
       on table_namespace.oid = source_table.relnamespace
     where table_namespace.nspname = 'public'
       and source_table.relname = 'task_external_work_links'
       and constraint_record.conname = $1`,
    [name]
  );
  if (result.rows.length > 1) throw new SourceLinkTransitionPreparationError();
  return result.rows[0] ?? null;
}

async function preflightAllObjects(client) {
  for (const definition of sourceLinkTransitionIndexes) {
    const current = await readIndex(client, definition.name);
    if (
      current &&
      !isReadySourceLinkTransitionIndex(current) &&
      !isRecoverableSourceLinkTransitionIndex(current)
    ) {
      throw new SourceLinkTransitionPreparationError();
    }
  }
  for (const definition of sourceLinkTransitionChecks) {
    const current = await readCheck(client, definition.name);
    if (current && !isExpectedSourceLinkTransitionCheck(current)) {
      throw new SourceLinkTransitionPreparationError();
    }
  }
}

async function ensureIndex(client, definition, logger) {
  const current = await readIndex(client, definition.name);
  if (current) {
    if (isReadySourceLinkTransitionIndex(current)) {
      logger.log(
        JSON.stringify({
          phase: "online_preparation",
          object: definition.name,
          outcome: "verified"
        })
      );
      return;
    }
    if (!isRecoverableSourceLinkTransitionIndex(current)) {
      throw new SourceLinkTransitionPreparationError();
    }
    await client.query(`drop index concurrently "public"."${definition.name}"`);
    logger.log(
      JSON.stringify({ phase: "online_preparation", object: definition.name, outcome: "recovered" })
    );
  }

  await client.query(definition.createSql);
  const created = await readIndex(client, definition.name);
  if (!isReadySourceLinkTransitionIndex(created)) {
    throw new SourceLinkTransitionPreparationError();
  }
  logger.log(
    JSON.stringify({ phase: "online_preparation", object: definition.name, outcome: "created" })
  );
}

async function addMissingChecks(client, logger) {
  for (const definition of sourceLinkTransitionChecks) {
    const current = await readCheck(client, definition.name);
    if (current) {
      if (!isExpectedSourceLinkTransitionCheck(current)) {
        throw new SourceLinkTransitionPreparationError();
      }
      logger.log(
        JSON.stringify({ phase: "online_preparation", object: definition.name, outcome: "adopted" })
      );
      continue;
    }
    await client.query(
      `alter table "public"."${TABLE_NAME}"
       add constraint "${definition.name}" check (${definition.checkSql}) not valid`
    );
    const added = await readCheck(client, definition.name);
    if (!added || !isExpectedSourceLinkTransitionCheck(added) || added.isValidated !== false) {
      throw new SourceLinkTransitionPreparationError();
    }
    logger.log(
      JSON.stringify({ phase: "online_preparation", object: definition.name, outcome: "added" })
    );
  }
}

async function validateChecks(client, logger) {
  for (const definition of sourceLinkTransitionChecks) {
    let current = await readCheck(client, definition.name);
    if (!current || !isExpectedSourceLinkTransitionCheck(current)) {
      throw new SourceLinkTransitionPreparationError();
    }
    if (current.isValidated === false) {
      await client.query(
        `alter table "public"."${TABLE_NAME}" validate constraint "${definition.name}"`
      );
      current = await readCheck(client, definition.name);
      if (!current || !isExpectedSourceLinkTransitionCheck(current)) {
        throw new SourceLinkTransitionPreparationError();
      }
      logger.log(
        JSON.stringify({
          phase: "online_preparation",
          object: definition.name,
          outcome: "validated"
        })
      );
    } else {
      logger.log(
        JSON.stringify({
          phase: "online_preparation",
          object: definition.name,
          outcome: "verified"
        })
      );
    }
  }
}

async function verifyPreparedShape(client) {
  for (const definition of sourceLinkTransitionIndexes) {
    if (!isReadySourceLinkTransitionIndex(await readIndex(client, definition.name))) {
      throw new SourceLinkTransitionPreparationError();
    }
  }
  for (const definition of sourceLinkTransitionChecks) {
    const current = await readCheck(client, definition.name);
    if (!isExpectedSourceLinkTransitionCheck(current) || current.isValidated !== true) {
      throw new SourceLinkTransitionPreparationError();
    }
  }
}

async function acquireLock(client, waitMs, wait) {
  const deadline = Date.now() + waitMs;
  while (true) {
    const result = await client.query(
      "select pg_catalog.pg_try_advisory_lock($1, $2) as acquired",
      migrationLockKeys
    );
    if (result.rows[0]?.acquired === true) return;
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) break;
    await wait(Math.min(1_000, remainingMs));
  }
  throw new SourceLinkTransitionPreparationError();
}

async function releaseLock(client) {
  const result = await client.query(
    "select pg_catalog.pg_advisory_unlock($1, $2) as released",
    migrationLockKeys
  );
  if (result.rows[0]?.released !== true) {
    throw new SourceLinkTransitionPreparationError();
  }
}

export async function prepareSourceLinkTransition(options = {}) {
  const environment = options.environment ?? process.env;
  const logger = options.logger ?? console;
  const wait =
    options.wait ??
    ((milliseconds) => new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds)));
  let client = null;
  let lockAcquired = false;
  let failure = null;
  let summary = null;

  try {
    const databaseUrl = options.databaseUrl ?? readUnpooledDatabaseUrl(environment);
    const validatedDatabaseUrl = readUnpooledDatabaseUrl({ DATABASE_URL_UNPOOLED: databaseUrl });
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
    const createClient = options.createClient ?? ((config) => new pg.Client(config));
    client = createClient({
      application_name: "uredan-source-link-transition-preparation",
      connectionString: validatedDatabaseUrl
    });
    await client.connect();
    await client.query("select pg_catalog.set_config('search_path', 'pg_catalog, public', false)");
    await client.query("select pg_catalog.set_config('quote_all_identifiers', 'off', false)");
    await client.query("select pg_catalog.set_config('standard_conforming_strings', 'on', false)");
    await client.query("select pg_catalog.set_config('default_tablespace', '', false)");
    await client.query("select pg_catalog.set_config('lock_timeout', $1, false)", [
      environment.UREDAN_MIGRATION_DDL_LOCK_TIMEOUT ?? "5s"
    ]);
    await client.query("select pg_catalog.set_config('statement_timeout', $1, false)", [
      environment.UREDAN_MIGRATION_STATEMENT_TIMEOUT ?? "10min"
    ]);
    await client.query(
      "select pg_catalog.set_config('idle_in_transaction_session_timeout', $1, false)",
      [environment.UREDAN_MIGRATION_IDLE_TRANSACTION_TIMEOUT ?? "1min"]
    );
    await acquireLock(client, waitMs, wait);
    lockAcquired = true;

    await auditSourceLinkTransitionOnClient(client, { environment, logger });
    await preflightAllObjects(client);

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        if (attempt > 1) {
          await auditSourceLinkTransitionOnClient(client, { environment, logger });
        }
        for (const definition of sourceLinkTransitionIndexes) {
          await ensureIndex(client, definition, logger);
        }
        await addMissingChecks(client, logger);
        await validateChecks(client, logger);
        await verifyPreparedShape(client);
        await auditSourceLinkTransitionOnClient(client, { environment, logger });
        summary = Object.freeze({
          phase: "online_preparation",
          prepared: true,
          indexes: Object.freeze(sourceLinkTransitionIndexes.map(({ name }) => name)),
          checks: Object.freeze(sourceLinkTransitionChecks.map(({ name }) => name))
        });
        logger.log(JSON.stringify(summary));
        break;
      } catch (error) {
        if (postgresErrorCode(error) !== "55P03" || attempt === attempts) throw error;
        const delayMs = attempt * 5_000;
        logger.warn(
          `Source-link preparation lock attempt ${attempt} of ${attempts} failed safely; retrying in ${delayMs}ms.`
        );
        await wait(delayMs);
      }
    }
  } catch {
    failure = new SourceLinkTransitionPreparationError();
  } finally {
    if (client && lockAcquired) {
      try {
        await releaseLock(client);
      } catch {
        failure ??= new SourceLinkTransitionPreparationError();
      }
    }
    if (client) {
      try {
        await client.end();
      } catch {
        failure ??= new SourceLinkTransitionPreparationError();
      }
    }
  }

  if (failure) throw failure;
  if (!summary) throw new SourceLinkTransitionPreparationError();
  return summary;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : null;
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    await prepareSourceLinkTransition();
  } catch {
    console.error("Source-link transition preparation did not complete.");
    process.exitCode = 1;
  }
}
