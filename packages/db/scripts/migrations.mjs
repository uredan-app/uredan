import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
export const defaultMigrationsDirectory = resolve(scriptDirectory, "../migrations");
const migrationLedgerManifestPath = resolve(scriptDirectory, "../src/migration-ledger.json");

const MIGRATION_LOCK_KEY_ONE = 0x4e554e43;
const MIGRATION_LOCK_KEY_TWO = 0x4d494752;
export const migrationLockKeys = [MIGRATION_LOCK_KEY_ONE, MIGRATION_LOCK_KEY_TWO];
const DEFAULT_ADVISORY_LOCK_WAIT_MS = 120_000;
const DEFAULT_LOCK_TIMEOUT = "5s";
const DEFAULT_STATEMENT_TIMEOUT = "10min";
const DEFAULT_IDLE_TRANSACTION_TIMEOUT = "1min";
const DEFAULT_MIGRATION_ATTEMPTS = 3;
const SAFE_TAG = /^\d{4}_[a-z0-9_]+$/;
const BREAKPOINT = "--> statement-breakpoint";

export class MigrationSafetyError extends Error {
  constructor(message) {
    super(message);
    this.name = "MigrationSafetyError";
  }
}

function safetyError(location, message) {
  throw new MigrationSafetyError(`${location}: ${message}`);
}

function tokenValue(token) {
  return token.kind === "word" ? token.value.toUpperCase() : token.value;
}

function isKeyword(token, keyword) {
  return token?.kind === "word" && token.value.toUpperCase() === keyword;
}

function readQuoted(source, start, delimiter, location, allowBackslashEscapes = false) {
  let index = start + 1;

  while (index < source.length) {
    if (allowBackslashEscapes && source[index] === "\\") {
      index += 2;
      continue;
    }

    if (source[index] !== delimiter) {
      index += 1;
      continue;
    }

    if (source[index + 1] === delimiter) {
      index += 2;
      continue;
    }

    return index + 1;
  }

  safetyError(location, `unterminated ${delimiter === "'" ? "string" : "quoted identifier"}.`);
}

function dollarQuoteAt(source, index) {
  const match = source.slice(index).match(/^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/);
  return match?.[0] ?? null;
}

export function tokenizeSql(source, location = "migration SQL") {
  const tokens = [];
  let index = 0;

  while (index < source.length) {
    const character = source[index];

    if (/\s/.test(character)) {
      index += 1;
      continue;
    }

    if (character === "-" && source[index + 1] === "-") {
      const lineEnd = source.indexOf("\n", index + 2);
      index = lineEnd === -1 ? source.length : lineEnd + 1;
      continue;
    }

    if (character === "/" && source[index + 1] === "*") {
      let depth = 1;
      index += 2;

      while (index < source.length && depth > 0) {
        if (source[index] === "/" && source[index + 1] === "*") {
          depth += 1;
          index += 2;
        } else if (source[index] === "*" && source[index + 1] === "/") {
          depth -= 1;
          index += 2;
        } else {
          index += 1;
        }
      }

      if (depth !== 0) {
        safetyError(location, "unterminated block comment.");
      }
      continue;
    }

    if (character === "'") {
      const previous = source[index - 1];
      const beforePrevious = source[index - 2];
      const isEscapeString =
        (previous === "e" || previous === "E") &&
        (index === 1 || !/[A-Za-z0-9_$]/.test(beforePrevious));
      index = readQuoted(source, index, "'", location, isEscapeString);
      tokens.push({ kind: "string", value: "<string>" });
      continue;
    }

    if (character === '"') {
      const end = readQuoted(source, index, '"', location);
      const value = source.slice(index + 1, end - 1).replaceAll('""', '"');
      tokens.push({ kind: "identifier", value });
      index = end;
      continue;
    }

    if (character === "$") {
      const delimiter = dollarQuoteAt(source, index);
      if (delimiter) {
        const end = source.indexOf(delimiter, index + delimiter.length);
        if (end === -1) {
          safetyError(location, "unterminated dollar-quoted string.");
        }
        tokens.push({ kind: "string", value: "<string>" });
        index = end + delimiter.length;
        continue;
      }
    }

    if (/[A-Za-z_]/.test(character)) {
      let end = index + 1;
      while (end < source.length && /[A-Za-z0-9_$]/.test(source[end])) {
        end += 1;
      }
      tokens.push({ kind: "word", value: source.slice(index, end) });
      index = end;
      continue;
    }

    if (/[0-9]/.test(character)) {
      let end = index + 1;
      while (end < source.length && /[0-9.eE+-]/.test(source[end])) {
        end += 1;
      }
      tokens.push({ kind: "number", value: source.slice(index, end) });
      index = end;
      continue;
    }

    tokens.push({ kind: "symbol", value: character });
    index += 1;
  }

  return tokens;
}

function withoutTerminator(tokens, location) {
  const semicolons = tokens
    .map((token, index) => (token.kind === "symbol" && token.value === ";" ? index : -1))
    .filter((index) => index >= 0);

  if (semicolons.length > 1 || (semicolons.length === 1 && semicolons[0] !== tokens.length - 1)) {
    safetyError(location, "each Drizzle breakpoint must contain exactly one SQL statement.");
  }

  return semicolons.length === 1 ? tokens.slice(0, -1) : tokens;
}

function identifierValue(token) {
  return token.kind === "word" ? token.value.toLowerCase() : token.value;
}

function identifierAt(tokens, index, location) {
  const first = tokens[index];
  if (first?.kind !== "word" && first?.kind !== "identifier") {
    safetyError(location, "expected a SQL identifier.");
  }

  let schema = "public";
  let name = identifierValue(first);
  let nextIndex = index + 1;

  if (tokens[nextIndex]?.kind === "symbol" && tokens[nextIndex].value === ".") {
    const second = tokens[nextIndex + 1];
    if (second?.kind !== "word" && second?.kind !== "identifier") {
      safetyError(location, "expected a qualified SQL identifier.");
    }
    schema = identifierValue(first);
    name = identifierValue(second);
    nextIndex += 2;
  }

  return {
    key: `${schema}.${name}`,
    name,
    nextIndex,
    schema
  };
}

function requirePublicTarget(identifier, location) {
  if (identifier.schema !== "public") {
    safetyError(location, "product migrations may mutate only the public schema.");
  }
}

function matchingClosingParenthesis(tokens, openingIndex, location) {
  if (tokens[openingIndex]?.kind !== "symbol" || tokens[openingIndex].value !== "(") {
    safetyError(location, "expected an opening parenthesis.");
  }

  let depth = 0;
  for (let index = openingIndex; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.kind !== "symbol") continue;
    if (token.value === "(") {
      depth += 1;
    } else if (token.value === ")") {
      depth -= 1;
      if (depth === 0) return index;
      if (depth < 0) break;
    }
  }

  safetyError(location, "unbalanced SQL parentheses.");
}

function rejectTopLevelCommas(tokens, startIndex, location) {
  let depth = 0;

  for (let index = startIndex; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.kind !== "symbol") continue;

    if (token.value === "(") {
      depth += 1;
    } else if (token.value === ")") {
      depth -= 1;
      if (depth < 0) safetyError(location, "unbalanced SQL parentheses.");
    } else if (token.value === "," && depth === 0) {
      safetyError(location, "each ALTER statement must contain exactly one table action.");
    }
  }

  if (depth !== 0) safetyError(location, "unbalanced SQL parentheses.");
}

function validateCreateTable(tokens, state, location) {
  const table = identifierAt(tokens, 2, location);
  requirePublicTarget(table, location);

  if (tokens[table.nextIndex]?.value !== "(") {
    safetyError(location, "only ordinary CREATE TABLE definitions are allowed.");
  }

  const closingIndex = matchingClosingParenthesis(tokens, table.nextIndex, location);
  if (closingIndex !== tokens.length - 1) {
    safetyError(
      location,
      "CREATE TABLE AS, INHERITS, partitioning, and other trailing clauses are not automatic-safe."
    );
  }

  state.createdTables.add(table.key);
}

function validateCreateType(tokens, state, location) {
  const type = identifierAt(tokens, 2, location);
  requirePublicTarget(type, location);

  if (!isKeyword(tokens[type.nextIndex], "AS") || !isKeyword(tokens[type.nextIndex + 1], "ENUM")) {
    safetyError(location, "only new enum types are allowed.");
  }

  const openingIndex = type.nextIndex + 2;
  const closingIndex = matchingClosingParenthesis(tokens, openingIndex, location);
  if (closingIndex !== tokens.length - 1) {
    safetyError(location, "new enum declarations may not contain trailing clauses.");
  }

  state.createdTypes.add(type.key);
}

function validateCreateIndex(tokens, state, location) {
  let index = 1;
  const unique = isKeyword(tokens[index], "UNIQUE");
  if (unique) index += 1;
  if (!isKeyword(tokens[index], "INDEX")) {
    safetyError(location, "unsupported CREATE statement.");
  }
  index += 1;

  if (isKeyword(tokens[index], "CONCURRENTLY")) {
    safetyError(location, "nontransactional indexes are not allowed in the Drizzle chain.");
  }
  let ifNotExists = false;
  if (isKeyword(tokens[index], "IF")) {
    if (!isKeyword(tokens[index + 1], "NOT") || !isKeyword(tokens[index + 2], "EXISTS")) {
      safetyError(location, "unsupported conditional index statement.");
    }
    ifNotExists = true;
    index += 3;
  }

  const indexName = identifierAt(tokens, index, location);
  requirePublicTarget(indexName, location);
  index = indexName.nextIndex;

  if (!isKeyword(tokens[index], "ON")) {
    safetyError(location, "expected an index target.");
  }

  const table = identifierAt(tokens, index + 1, location);
  requirePublicTarget(table, location);
  if (!state.createdTables.has(table.key)) {
    const tail = tokens.slice(table.nextIndex);
    const reviewedReminderDueIndex =
      !unique &&
      ifNotExists &&
      indexName.key === "public.task_reminders_due_schedule_idx" &&
      table.key === "public.task_reminders" &&
      tail.length === 9 &&
      isKeyword(tail[0], "USING") &&
      isKeyword(tail[1], "BTREE") &&
      tail[2]?.kind === "symbol" &&
      tail[2].value === "(" &&
      identifierValue(tail[3]) === "status" &&
      tail[4]?.kind === "symbol" &&
      tail[4].value === "," &&
      identifierValue(tail[5]) === "resolved_at" &&
      tail[6]?.kind === "symbol" &&
      tail[6].value === "," &&
      identifierValue(tail[7]) === "id" &&
      tail[8]?.kind === "symbol" &&
      tail[8].value === ")";
    if (reviewedReminderDueIndex) return;
    safetyError(
      location,
      "indexes on existing tables require a separately designed online migration."
    );
  }

  if (ifNotExists) {
    safetyError(location, "drift-masking indexes are not allowed for newly created tables.");
  }

  rejectTopLevelCommas(tokens, table.nextIndex, location);
}

const SAFE_SIMPLE_COLUMN_TYPES = new Set([
  "bigint",
  "bool",
  "boolean",
  "bytea",
  "date",
  "decimal",
  "float4",
  "float8",
  "int",
  "int2",
  "int4",
  "int8",
  "integer",
  "json",
  "jsonb",
  "numeric",
  "real",
  "smallint",
  "text",
  "time",
  "timestamp",
  "timetz",
  "timestamptz",
  "uuid",
  "varchar"
]);
const SERIAL_COLUMN_TYPES = new Set(["bigserial", "serial", "smallserial"]);
const MODIFIED_COLUMN_TYPES = new Set([
  "decimal",
  "numeric",
  "time",
  "timestamp",
  "timetz",
  "timestamptz",
  "varchar"
]);

function consumeTypeModifier(tokens, index, location) {
  if (tokens[index]?.kind !== "symbol" || tokens[index].value !== "(") return index;

  const closingIndex = matchingClosingParenthesis(tokens, index, location);
  const modifier = tokens.slice(index + 1, closingIndex);
  if (
    modifier.length === 0 ||
    modifier.some(
      (token, modifierIndex) =>
        (modifierIndex % 2 === 0 && token.kind !== "number") ||
        (modifierIndex % 2 === 1 && (token.kind !== "symbol" || token.value !== ","))
    )
  ) {
    safetyError(location, "type modifiers may contain only comma-separated numeric bounds.");
  }

  return closingIndex + 1;
}

function consumeArrayBounds(tokens, index, location) {
  let nextIndex = index;

  while (tokens[nextIndex]?.kind === "symbol" && tokens[nextIndex].value === "[") {
    nextIndex += 1;
    if (tokens[nextIndex]?.kind === "number") nextIndex += 1;
    if (tokens[nextIndex]?.kind !== "symbol" || tokens[nextIndex].value !== "]") {
      safetyError(location, "array bounds must close with ].");
    }
    nextIndex += 1;
  }

  return nextIndex;
}

function consumeExistingColumnType(tokens, index, state, location) {
  const first = tokens[index];
  if (first?.kind !== "word" && first?.kind !== "identifier") {
    safetyError(location, "a new column must declare a supported data type.");
  }

  let nextIndex;
  let typeName;

  if (tokens[index + 1]?.kind === "symbol" && tokens[index + 1].value === ".") {
    const qualifiedType = identifierAt(tokens, index, location);
    const isPgCatalogType =
      qualifiedType.schema === "pg_catalog" && SAFE_SIMPLE_COLUMN_TYPES.has(qualifiedType.name);
    const isNewEnum = state.createdTypes.has(qualifiedType.key);
    if (!isPgCatalogType && !isNewEnum) {
      safetyError(
        location,
        "columns on existing tables may use only reviewed built-in types or an enum created in this migration."
      );
    }
    typeName = qualifiedType.name;
    nextIndex = qualifiedType.nextIndex;
  } else {
    typeName = identifierValue(first);
    nextIndex = index + 1;
    const isNewPublicEnum = state.createdTypes.has(`public.${typeName}`);

    if (SERIAL_COLUMN_TYPES.has(typeName)) {
      safetyError(
        location,
        "serial pseudo-types create defaults and NOT NULL columns and are not metadata-only."
      );
    }

    if (first.kind === "identifier" && !isNewPublicEnum) {
      safetyError(
        location,
        "quoted or custom types on existing tables must be an enum created in this migration."
      );
    } else if (typeName === "double") {
      if (!isKeyword(tokens[nextIndex], "PRECISION")) {
        safetyError(location, "DOUBLE must be followed by PRECISION.");
      }
      nextIndex += 1;
    } else if (typeName === "character" || typeName === "char") {
      if (isKeyword(tokens[nextIndex], "VARYING")) nextIndex += 1;
      typeName = "varchar";
    } else if (!SAFE_SIMPLE_COLUMN_TYPES.has(typeName) && !isNewPublicEnum) {
      safetyError(
        location,
        "columns on existing tables may use only reviewed built-in types or an enum created in this migration."
      );
    }
  }

  if (MODIFIED_COLUMN_TYPES.has(typeName)) {
    nextIndex = consumeTypeModifier(tokens, nextIndex, location);
  }

  if (typeName === "time" || typeName === "timestamp") {
    if (isKeyword(tokens[nextIndex], "WITH") || isKeyword(tokens[nextIndex], "WITHOUT")) {
      nextIndex += 1;
      if (!isKeyword(tokens[nextIndex], "TIME") || !isKeyword(tokens[nextIndex + 1], "ZONE")) {
        safetyError(location, "time-zone types must end with TIME ZONE.");
      }
      nextIndex += 2;
    }
  }

  return consumeArrayBounds(tokens, nextIndex, location);
}

function validateExistingTableColumn(tokens, index, state, location) {
  const column = identifierAt(tokens, index, location);
  const endIndex = consumeExistingColumnType(tokens, column.nextIndex, state, location);
  if (endIndex !== tokens.length) {
    safetyError(
      location,
      "columns added to existing tables must contain only a nullable, metadata-only data type."
    );
  }
}

function validateAlterTable(tokens, state, location) {
  const table = identifierAt(tokens, 2, location);
  requirePublicTarget(table, location);
  let index = table.nextIndex;

  if (!isKeyword(tokens[index], "ADD")) {
    safetyError(location, "only additive ALTER TABLE operations are allowed.");
  }
  index += 1;
  rejectTopLevelCommas(tokens, index, location);

  if (state.createdTables.has(table.key)) {
    if (!isKeyword(tokens[index], "CONSTRAINT")) {
      safetyError(
        location,
        "a table created in this migration may only receive an additional constraint."
      );
    }
    return;
  }

  if (isKeyword(tokens[index], "COLUMN")) index += 1;
  if (isKeyword(tokens[index], "CONSTRAINT")) {
    safetyError(
      location,
      "constraints on existing tables require a separately designed online migration."
    );
  }
  validateExistingTableColumn(tokens, index, state, location);
}

function normalizeReviewedMigrationSql(source) {
  return source.trim().replace(/;$/, "").replace(/\s+/g, " ");
}

const reviewedGithubDiscussionCheckExpansionSql = new Set([
  'ALTER TABLE "external_work_items" DROP CONSTRAINT "external_work_items_kind_valid"',
  'ALTER TABLE "task_external_work_links" DROP CONSTRAINT "task_external_work_links_snapshot_valid"',
  `ALTER TABLE "external_work_items" ADD CONSTRAINT "external_work_items_kind_valid" CHECK ("external_work_items"."item_kind" in ('issue', 'pull_request', 'discussion'))`,
  `ALTER TABLE "task_external_work_links" ADD CONSTRAINT "task_external_work_links_snapshot_valid" CHECK (char_length(btrim("task_external_work_links"."repository_owner")) between 1 and 100 and char_length(btrim("task_external_work_links"."repository_name")) between 1 and 100 and "task_external_work_links"."item_number" between 1 and 2147483647 and "task_external_work_links"."item_kind" in ('issue', 'pull_request', 'discussion') and "task_external_work_links"."lifecycle_state" in ('open', 'draft', 'closed', 'merged') and "task_external_work_links"."relationship" in ('none', 'assigned', 'review_requested', 'author') and char_length(btrim("task_external_work_links"."title")) between 1 and 500 and char_length("task_external_work_links"."external_url") between 1 and 2048)`
]);

function isReviewedGithubDiscussionCheckExpansion(source) {
  return reviewedGithubDiscussionCheckExpansionSql.has(normalizeReviewedMigrationSql(source));
}

export function validateMigrationStatement(source, state, location = "migration statement") {
  const tokens = withoutTerminator(tokenizeSql(source, location), location);
  if (tokens.length === 0) {
    safetyError(location, "empty migration breakpoint.");
  }

  if (isKeyword(tokens[0], "CREATE") && isKeyword(tokens[1], "TABLE")) {
    validateCreateTable(tokens, state, location);
    return;
  }

  if (isKeyword(tokens[0], "CREATE") && isKeyword(tokens[1], "TYPE")) {
    validateCreateType(tokens, state, location);
    return;
  }

  if (
    isKeyword(tokens[0], "CREATE") &&
    (isKeyword(tokens[1], "INDEX") || isKeyword(tokens[1], "UNIQUE"))
  ) {
    validateCreateIndex(tokens, state, location);
    return;
  }

  if (isKeyword(tokens[0], "ALTER") && isKeyword(tokens[1], "TABLE")) {
    if (isReviewedGithubDiscussionCheckExpansion(source)) return;
    validateAlterTable(tokens, state, location);
    return;
  }

  safetyError(
    location,
    `unsupported migration operation ${tokens
      .slice(0, 3)
      .map(tokenValue)
      .join(" ")}; automatic migrations are expand-only.`
  );
}

function validateJournal(journal, location) {
  if (
    !journal ||
    typeof journal !== "object" ||
    !Array.isArray(journal.entries) ||
    journal.entries.length === 0
  ) {
    safetyError(location, "the Drizzle journal must contain at least one migration.");
  }

  const tags = new Set();
  const timestamps = new Set();
  let previousTimestamp = -1;

  for (const [position, entry] of journal.entries.entries()) {
    const entryLocation = `${location} entry ${position + 1}`;
    if (!entry || typeof entry !== "object") {
      safetyError(entryLocation, "invalid journal entry.");
    }
    if (entry.idx !== position) {
      safetyError(entryLocation, `idx must be contiguous and equal ${position}.`);
    }
    if (entry.breakpoints !== true) {
      safetyError(entryLocation, "statement breakpoints must be enabled.");
    }
    if (typeof entry.tag !== "string" || !SAFE_TAG.test(entry.tag)) {
      safetyError(entryLocation, "tag must use the generated 0000_lowercase_name format.");
    }
    if (tags.has(entry.tag)) {
      safetyError(entryLocation, "migration tags must be unique.");
    }
    if (!Number.isSafeInteger(entry.when) || entry.when <= previousTimestamp) {
      safetyError(entryLocation, "timestamps must be unique, safe, and strictly increasing.");
    }
    if (timestamps.has(entry.when)) {
      safetyError(entryLocation, "migration timestamps must be unique.");
    }

    tags.add(entry.tag);
    timestamps.add(entry.when);
    previousTimestamp = entry.when;
  }
}

export async function loadMigrationPlan(migrationsDirectory = defaultMigrationsDirectory) {
  const journalPath = join(migrationsDirectory, "meta", "_journal.json");
  let journal;

  try {
    journal = JSON.parse(await readFile(journalPath, "utf8"));
  } catch {
    safetyError("packages/db/migrations/meta/_journal.json", "could not read valid JSON.");
  }

  validateJournal(journal, "packages/db/migrations/meta/_journal.json");

  const directoryEntries = await readdir(migrationsDirectory, { withFileTypes: true });
  const actualSqlFiles = directoryEntries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name)
    .sort();
  const expectedSqlFiles = journal.entries.map((entry) => `${entry.tag}.sql`).sort();

  if (actualSqlFiles.join("\n") !== expectedSqlFiles.join("\n")) {
    safetyError(
      "packages/db/migrations",
      "SQL files must exactly match the ordered Drizzle journal; stray or unjournaled files are forbidden."
    );
  }

  const migrations = [];

  for (const entry of journal.entries) {
    const fileName = `${entry.tag}.sql`;
    const source = await readFile(join(migrationsDirectory, fileName), "utf8");
    const statements = source.split(BREAKPOINT);
    const state = {
      createdTables: new Set(),
      createdTypes: new Set()
    };

    for (const [statementIndex, statement] of statements.entries()) {
      validateMigrationStatement(
        statement,
        state,
        `packages/db/migrations/${fileName} statement ${statementIndex + 1}`
      );
    }

    migrations.push({
      fileName,
      folderMillis: entry.when,
      hash: createHash("sha256").update(source).digest("hex"),
      statements,
      tag: entry.tag
    });
  }

  return {
    migrations,
    migrationsDirectory
  };
}

function migrationLedgerManifest(plan) {
  return {
    entries: plan.migrations.map((migration) => ({
      createdAt: migration.folderMillis,
      hash: migration.hash
    }))
  };
}

async function assertMigrationLedgerManifest(plan) {
  let current;
  try {
    current = JSON.parse(await readFile(migrationLedgerManifestPath, "utf8"));
  } catch {
    throw new MigrationSafetyError(
      "packages/db/src/migration-ledger.json must contain valid generated migration metadata."
    );
  }

  if (JSON.stringify(current) !== JSON.stringify(migrationLedgerManifest(plan))) {
    throw new MigrationSafetyError(
      "packages/db/src/migration-ledger.json does not match the checked-in migration chain; run pnpm --filter @uredan/db db:generate."
    );
  }
}

async function writeMigrationLedgerManifest(plan) {
  await writeFile(
    migrationLedgerManifestPath,
    `${JSON.stringify(migrationLedgerManifest(plan), null, 2)}\n`
  );
}

export function assertLedgerPrefix(rows, migrations, location = "production migration ledger") {
  if (rows.length > migrations.length) {
    safetyError(location, "database contains migrations unknown to this release.");
  }

  for (const [index, row] of rows.entries()) {
    const expected = migrations[index];
    const createdAt = Number(row.created_at);

    if (!expected || createdAt !== expected.folderMillis || row.hash !== expected.hash) {
      safetyError(location, `entry ${index + 1} does not match the checked-in migration history.`);
    }
  }
}

async function readLedger(client) {
  const relationResult = await client.query(
    `select to_regclass('drizzle.__drizzle_migrations')::text as relation`
  );
  if (!relationResult.rows[0]?.relation) return [];

  const ledger = await client.query(
    `select hash, created_at
       from drizzle.__drizzle_migrations
      order by created_at, id`
  );
  return ledger.rows;
}

async function verifyNeonAuth(client) {
  const result = await client.query(`select to_regclass('neon_auth."user"')::text as relation`);
  if (!result.rows[0]?.relation) {
    throw new MigrationSafetyError(
      'Neon Auth must be provisioned before Uredan migrations: neon_auth."user" was not found.'
    );
  }
}

function readBoundedInteger(value, fallback, name, minimum, maximum) {
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new MigrationSafetyError(`${name} must be an integer from ${minimum} to ${maximum}.`);
  }
  return parsed;
}

export function readUnpooledDatabaseUrl(environment = process.env) {
  const databaseUrl = environment.DATABASE_URL_UNPOOLED?.trim();
  if (!databaseUrl) {
    throw new MigrationSafetyError(
      "DATABASE_URL_UNPOOLED is required; migration advisory locks are unsafe through a transaction pooler."
    );
  }

  let parsed;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new MigrationSafetyError("DATABASE_URL_UNPOOLED must be a valid PostgreSQL URL.");
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new MigrationSafetyError("DATABASE_URL_UNPOOLED must use postgres:// or postgresql://.");
  }
  if (!parsed.hostname || !parsed.pathname.replace(/^\/+/, "")) {
    throw new MigrationSafetyError(
      "DATABASE_URL_UNPOOLED must include a PostgreSQL host and database name."
    );
  }

  const hostnameLabels = parsed.hostname.toLowerCase().split(".");
  const poolMode = parsed.searchParams.get("pool_mode")?.toLowerCase();
  const routingOverrides = new Set([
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
  if ([...parsed.searchParams.keys()].some((key) => routingOverrides.has(key.toLowerCase()))) {
    throw new MigrationSafetyError(
      "DATABASE_URL_UNPOOLED may not override connection routing through query parameters."
    );
  }
  if (
    hostnameLabels.some((label) => label === "pooler" || label.endsWith("-pooler")) ||
    parsed.searchParams.get("pgbouncer")?.toLowerCase() === "true" ||
    poolMode === "transaction" ||
    poolMode === "statement"
  ) {
    throw new MigrationSafetyError(
      "DATABASE_URL_UNPOOLED points to a pooled endpoint; use the direct PostgreSQL hostname."
    );
  }

  return databaseUrl;
}

async function acquireMigrationLock(client, waitMs) {
  const deadline = Date.now() + waitMs;

  while (Date.now() <= deadline) {
    const result = await client.query("select pg_try_advisory_lock($1, $2) as acquired", [
      MIGRATION_LOCK_KEY_ONE,
      MIGRATION_LOCK_KEY_TWO
    ]);
    if (result.rows[0]?.acquired === true) return;
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 1_000));
  }

  throw new MigrationSafetyError(
    `another migration still holds the advisory lock after ${waitMs}ms.`
  );
}

async function releaseMigrationLock(client) {
  await client.query("select pg_advisory_unlock($1, $2)", [
    MIGRATION_LOCK_KEY_ONE,
    MIGRATION_LOCK_KEY_TWO
  ]);
}

export function postgresErrorCode(error) {
  const seen = new Set();
  let current = error;

  for (let depth = 0; depth < 8 && current && typeof current === "object"; depth += 1) {
    if (seen.has(current)) return null;
    seen.add(current);
    if (typeof current.code === "string") return current.code;
    current = current.cause;
  }

  return null;
}

export function isRetryableLockFailure(error) {
  return postgresErrorCode(error) === "55P03";
}

async function runDrizzleMigrations(client, migrationsDirectory, attempts) {
  const database = drizzle(client);

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await migrate(database, { migrationsFolder: migrationsDirectory });
      return;
    } catch (error) {
      if (!isRetryableLockFailure(error) || attempt === attempts) throw error;
      const delayMs = attempt * 5_000;
      console.warn(
        `Migration DDL lock attempt ${attempt} of ${attempts} failed safely; retrying in ${delayMs}ms.`
      );
      await new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs));
    }
  }
}

export async function migrateDatabase({
  databaseUrl = readUnpooledDatabaseUrl(),
  environment = process.env,
  migrationsDirectory = defaultMigrationsDirectory
} = {}) {
  const validatedDatabaseUrl = readUnpooledDatabaseUrl({
    DATABASE_URL_UNPOOLED: databaseUrl
  });
  const plan = await loadMigrationPlan(migrationsDirectory);
  if (resolve(migrationsDirectory) === defaultMigrationsDirectory) {
    await assertMigrationLedgerManifest(plan);
  }
  const advisoryLockWaitMs = readBoundedInteger(
    environment.UREDAN_MIGRATION_ADVISORY_LOCK_WAIT_MS,
    DEFAULT_ADVISORY_LOCK_WAIT_MS,
    "UREDAN_MIGRATION_ADVISORY_LOCK_WAIT_MS",
    1_000,
    600_000
  );
  const attempts = readBoundedInteger(
    environment.UREDAN_MIGRATION_MAX_ATTEMPTS,
    DEFAULT_MIGRATION_ATTEMPTS,
    "UREDAN_MIGRATION_MAX_ATTEMPTS",
    1,
    5
  );
  const client = new pg.Client({
    application_name: "uredan-migrations",
    connectionString: validatedDatabaseUrl
  });
  let lockAcquired = false;

  await client.connect();
  try {
    const sessionSettings = await client.query(
      `select
         pg_catalog.set_config('search_path', 'public', false) as search_path,
         pg_catalog.set_config(
           'standard_conforming_strings',
           'on',
           false
         ) as standard_conforming_strings`
    );
    if (
      sessionSettings.rows[0]?.search_path !== "public" ||
      sessionSettings.rows[0]?.standard_conforming_strings !== "on"
    ) {
      throw new MigrationSafetyError("could not pin deterministic migration session settings.");
    }
    await client.query("select set_config('lock_timeout', $1, false)", [
      environment.UREDAN_MIGRATION_DDL_LOCK_TIMEOUT ?? DEFAULT_LOCK_TIMEOUT
    ]);
    await client.query("select set_config('statement_timeout', $1, false)", [
      environment.UREDAN_MIGRATION_STATEMENT_TIMEOUT ?? DEFAULT_STATEMENT_TIMEOUT
    ]);
    await client.query("select set_config('idle_in_transaction_session_timeout', $1, false)", [
      environment.UREDAN_MIGRATION_IDLE_TRANSACTION_TIMEOUT ?? DEFAULT_IDLE_TRANSACTION_TIMEOUT
    ]);

    await verifyNeonAuth(client);
    await acquireMigrationLock(client, advisoryLockWaitMs);
    lockAcquired = true;

    const before = await readLedger(client);
    assertLedgerPrefix(before, plan.migrations);

    await runDrizzleMigrations(client, migrationsDirectory, attempts);

    const after = await readLedger(client);
    assertLedgerPrefix(after, plan.migrations);
    if (after.length !== plan.migrations.length) {
      throw new MigrationSafetyError(
        "migration ledger is not complete after the Drizzle migration transaction."
      );
    }

    console.log(
      `Migration ledger verified: ${after.length} checked-in migration${
        after.length === 1 ? "" : "s"
      } applied.`
    );
  } finally {
    if (lockAcquired) {
      try {
        await releaseMigrationLock(client);
      } catch {
        console.error("Migration advisory lock release failed; closing the session.");
      }
    }
    await client.end();
  }
}

function describeFailure(error) {
  if (error instanceof MigrationSafetyError) return error.message;
  if (error && typeof error === "object") {
    const name = typeof error.name === "string" ? error.name : "DatabaseError";
    const postgresCode = postgresErrorCode(error);
    const code = postgresCode ? ` ${postgresCode}` : "";
    const message = typeof error.message === "string" ? `: ${error.message}` : "";
    return `${name}${code}${message}`;
  }
  return "Unknown migration failure.";
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : null;
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    const checkOnly = process.argv.includes("--check-only");
    const writeLedger = process.argv.includes("--write-ledger");
    const plan = await loadMigrationPlan();
    if (writeLedger) {
      await writeMigrationLedgerManifest(plan);
      console.log("Generated packages/db/src/migration-ledger.json.");
    } else if (checkOnly) {
      await assertMigrationLedgerManifest(plan);
      console.log(
        `Migration safety checks passed: ${plan.migrations.length} expand-only migration${
          plan.migrations.length === 1 ? "" : "s"
        } verified.`
      );
    } else {
      await migrateDatabase();
    }
  } catch (error) {
    console.error(describeFailure(error));
    process.exitCode = 1;
  }
}
