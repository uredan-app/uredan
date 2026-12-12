import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * ADR 0010: every task write takes the owner revision and records a
 * `task_changes` row in the same transaction, or replicas never observe it.
 * This contract scans every workspace source tree and script directory for
 * writes to `tasks` or `task_trash` (trashing and restoring are task changes)
 * and requires the enclosing function to call a change-log writer. It finds
 * Drizzle writes to the table or its `schema.` or import-aliased name, and raw
 * SQL writes, literal or through an interpolated table.
 *
 * Legacy reconciliation is not a change-log writer here. The 2026-11-08
 * amendment retired it from per-request paths, so a writer that relied on it
 * to record its own write would now leave replicas behind.
 *
 * ADR 0055 adds `owner_entity_changes` under the same owner revision
 * sequence. The entity rules below: every head and allocation reads both
 * logs, only the sync helpers write the entity log, and (Release B) every
 * writer of a replicated entity records an entity change through
 * `recordOwnerEntityWrite` in the same function, as task writers do. ADR 0056
 * makes each task attachment a replicated entity under the same rule.
 */
const repositoryRoot = fileURLToPath(new URL("../../..", import.meta.url));

const DRIZZLE_TABLES = ["tasks", "taskTrash"];
const CHANGE_LOG_WRITERS = ["recordOwnerTaskChanges", "bumpOwnedTaskVersion"];
/**
 * Application writes that only adjust a task inside the transaction of a
 * canonical write, which already recorded that task at the same revision. A
 * pull serves the task's current row for that revision, so the adjustment is
 * observed. Each entry fixes the count, so a new unrecorded write still fails.
 */
const SAME_REVISION_ADJUSTMENTS: Record<string, { count: number; reason: string }> = {
  "apps/app/src/lib/planner-sync-server/capture.ts": {
    count: 1,
    reason:
      "create copies the client's position key onto the task the canonical write just recorded."
  },
  "apps/app/src/lib/planner-sync-server/placement.ts": {
    count: 1,
    reason: "place copies the client's position key onto the task the canonical move just recorded."
  },
  "apps/app/src/lib/advanced-task-persistence.ts": {
    count: 1,
    reason:
      "split v2 and group v4 store the checklist rules' exact position key on the task the canonical create just recorded."
  }
};
/** File-local wrappers that delegate to a change-log writer. Each needs a reason. */
const CHANGE_LOG_ALIASES: Record<string, { names: string[]; reason: string }> = {
  "packages/db/src/repositories/task-lists.ts": {
    names: ["bumpTaskVersion"],
    reason: "bumpTaskVersion delegates to bumpOwnedTaskVersion for each reordered task."
  }
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Patterns for one file, including names it imports `tasks` or `taskTrash` under. */
function writePatterns(source: string): RegExp[] {
  const aliases = [...source.matchAll(/\b(?:tasks|taskTrash)\s+as\s+([A-Za-z_$][\w$]*)/g)].map(
    (match) => match[1]!
  );
  const tables = [...DRIZZLE_TABLES.flatMap((table) => [table, `schema.${table}`]), ...aliases]
    .map(escapeRegExp)
    .join("|");
  return [
    new RegExp(`\\.(?:update|insert|delete)\\(\\s*(?:${tables})\\s*\\)`),
    new RegExp(
      `\\b(?:update|insert\\s+into|delete\\s+from)\\s+\\$\\{\\s*(?:${tables})\\s*\\}`,
      "i"
    ),
    /\b(?:update|insert\s+into|delete\s+from)\s+(?:"?public"?\.)?"?(?:tasks|task_trash)"?(?=[\s(`;]|$)/i
  ];
}

type TaskWrite = { file: string; line: number; scope: string; recorded: boolean };

const BLOCK_KEYWORDS = /^(?:if|for|while|switch|catch|else|try|do)\b/;

function indentation(line: string): number {
  return line.length - line.trimStart().length;
}

/** Prettier ends a multi-line parameter or condition list with `) {` on its own line. */
function openerOf(lines: string[], index: number): string {
  const level = indentation(lines[index]!);
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const line = lines[cursor]!;
    if (line.trim() === "" || indentation(line) !== level) continue;
    if (!line.trimStart().startsWith(")")) return line.trim();
  }
  return "";
}

function opensFunction(lines: string[], index: number): boolean {
  const line = lines[index]!.trim();
  if (!line.endsWith("{")) return false;
  if (/=>\s*\{$/.test(line)) return true;
  if (/^(?:export\s+)?(?:async\s+)?function\b/.test(line)) return true;
  if (line.startsWith(")")) return !BLOCK_KEYWORDS.test(openerOf(lines, index));
  if (BLOCK_KEYWORDS.test(line) || line.startsWith("}")) return false;
  return /^(?:async\s+)?[A-Za-z_$][\w$]*(?:<[^>]*>)?\(.*\)(?:\s*:\s*.+)?\s*\{$/.test(line);
}

/** The nearest enclosing function body, using Prettier's stable indentation. */
function enclosingFunction(lines: string[], index: number): { start: number; end: number } | null {
  const level = indentation(lines[index]!);
  for (let start = index - 1; start >= 0; start -= 1) {
    const line = lines[start]!;
    if (line.trim() === "" || indentation(line) >= level) continue;
    if (!opensFunction(lines, start)) continue;
    const opener = indentation(line);
    for (let end = start + 1; end < lines.length; end += 1) {
      const candidate = lines[end]!;
      if (indentation(candidate) === opener && candidate.trimStart().startsWith("}")) {
        if (end > index) return { start, end };
        break;
      }
    }
  }
  return null;
}

export function findTaskWrites(file: string, source: string): TaskWrite[] {
  const lines = source.split("\n");
  const aliases = CHANGE_LOG_ALIASES[file]?.names ?? [];
  const recorder = new RegExp(`\\b(?:${[...CHANGE_LOG_WRITERS, ...aliases].join("|")})\\(`);
  const patterns = writePatterns(source);
  return lines.flatMap((line, index) => {
    const code = line.trimStart();
    if (code.startsWith("//") || code.startsWith("*") || code.startsWith("/*")) return [];
    if (!patterns.some((pattern) => pattern.test(line))) return [];
    const scope = enclosingFunction(lines, index);
    const body = scope ? lines.slice(scope.start, scope.end + 1).join("\n") : "";
    return [
      {
        file,
        line: index + 1,
        scope: scope ? lines[scope.start]!.trim() : "<module>",
        recorded: recorder.test(body)
      }
    ];
  });
}

const SOURCE_FILE = /\.(?:[cm]?[jt]s|tsx)$/;
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    if (name === "node_modules" || name.startsWith(".")) return [];
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return SOURCE_FILE.test(path) && !TEST_FILE.test(path) ? [path] : [];
  });
}

/** Every workspace `src` tree, every package `scripts` directory, and the root `scripts`. */
function scannedFiles(): { file: string; source: string }[] {
  const roots = ["apps", "packages"].flatMap((group) =>
    readdirSync(join(repositoryRoot, group)).flatMap((workspace) =>
      ["src", "scripts"]
        .map((child) => join(repositoryRoot, group, workspace, child))
        .filter((path) => existsSync(path) && statSync(path).isDirectory())
    )
  );
  roots.push(join(repositoryRoot, "scripts"));
  return roots.flatMap((root) =>
    sourceFiles(root).map((path) => ({
      file: relative(repositoryRoot, path).split("\\").join("/"),
      source: readFileSync(path, "utf8")
    }))
  );
}

/**
 * Replicated entity tables (ADR 0055, "Every writer records a change"), by
 * Drizzle name and SQL name. Trash is both a task change and a
 * `trashed-task` entity change. Attachments are `attachment` entities
 * (ADR 0056). Status catalogs and their definitions are `status-catalog`
 * entities (ADR 0032, 2026-11-08 amendment).
 */
const ENTITY_TABLES = [
  { drizzle: "taskLists", sql: "task_lists" },
  { drizzle: "taskLabels", sql: "task_labels" },
  { drizzle: "taskSavedViews", sql: "task_saved_views" },
  { drizzle: "taskTrash", sql: "task_trash" },
  { drizzle: "taskAttachments", sql: "task_attachments" },
  { drizzle: "taskStatusCatalogs", sql: "task_status_catalogs" },
  { drizzle: "taskStatusDefinitions", sql: "task_status_definitions" }
];
const ENTITY_WRITE_RECORDER = /\brecordOwnerEntityWrite\(/;
/**
 * A `task_attachments` write records an `attachment` change, not only some
 * entity change: a permanent delete also records its `trashed-task` change.
 * `attachmentDeletes` in tasks.ts builds the `attachment` deletes.
 */
const ATTACHMENT_TABLE = /\b(?:taskAttachments|task_attachments)\b/;
const ATTACHMENT_CHANGE = /\bentityKind:\s*"attachment"|\battachmentDeletes\(/;
/** The planning-preference columns of `profiles` that the `planner-preferences` entity replicates. */
const PLANNING_PREFERENCE_COLUMN =
  /\b(?:dailyCapacityMinutes|workingHoursStartMinutes|workingHoursEndMinutes|planningIncrementMinutes|daily_capacity_minutes|working_hours_start_minutes|working_hours_end_minutes|planning_increment_minutes)\b/;

type EntityWrite = { file: string; line: number; scope: string; recorded: boolean };

/** Entity-table writes, and profile writes in a function that sets a planning preference. */
export function findEntityWrites(file: string, source: string): EntityWrite[] {
  const lines = source.split("\n");
  const aliases = ENTITY_TABLES.flatMap(({ drizzle }) =>
    [...source.matchAll(new RegExp(`\\b${drizzle}\\s+as\\s+([A-Za-z_$][\\w$]*)`, "g"))].map(
      (match) => match[1]!
    )
  );
  const drizzleNames = [
    ...ENTITY_TABLES.flatMap(({ drizzle }) => [drizzle, `schema.${drizzle}`]),
    ...aliases
  ]
    .map(escapeRegExp)
    .join("|");
  const sqlNames = ENTITY_TABLES.map(({ sql }) => sql).join("|");
  const tableWrites = [
    new RegExp(`\\.(?:update|insert|delete)\\(\\s*(?:${drizzleNames})\\s*\\)`),
    new RegExp(
      `\\b(?:update|insert\\s+into|delete\\s+from)\\s+\\$\\{\\s*(?:${drizzleNames})\\s*\\}`,
      "i"
    ),
    new RegExp(
      `\\b(?:update|insert\\s+into|delete\\s+from)\\s+(?:"?public"?\\.)?"?(?:${sqlNames})"?(?=[\\s(\`;]|$)`,
      "i"
    )
  ];
  const profileWrite = [
    /\.(?:update|insert)\(\s*(?:schema\.)?profiles\s*\)/,
    /\b(?:update|insert\s+into)\s+(?:\$\{\s*(?:schema\.)?profiles\s*\}|(?:"?public"?\.)?"?profiles"?(?=[\s(`;]|$))/i
  ];
  return lines.flatMap((line, index) => {
    const code = line.trimStart();
    if (code.startsWith("//") || code.startsWith("*") || code.startsWith("/*")) return [];
    const writesTable = tableWrites.some((pattern) => pattern.test(line));
    const writesProfile = profileWrite.some((pattern) => pattern.test(line));
    if (!writesTable && !writesProfile) return [];
    const scope = enclosingFunction(lines, index);
    const body = scope ? lines.slice(scope.start, scope.end + 1).join("\n") : "";
    // A profile write is an entity write only where it sets a planning preference.
    if (!writesTable && !PLANNING_PREFERENCE_COLUMN.test(body)) return [];
    return [
      {
        file,
        line: index + 1,
        scope: scope ? lines[scope.start]!.trim() : "<module>",
        recorded: ENTITY_WRITE_RECORDER.test(body)
      }
    ];
  });
}

/** Writes to the entity log: Drizzle on `ownerEntityChanges`, or raw SQL on `owner_entity_changes`. */
const ENTITY_LOG_WRITE = [
  /\.(?:update|insert|delete)\(\s*(?:schema\.)?ownerEntityChanges\s*\)/,
  /\b(?:update|insert\s+into|delete\s+from)\s+\$\{\s*(?:schema\.)?ownerEntityChanges\s*\}/i,
  /\b(?:update|insert\s+into|delete\s+from)\s+(?:"?public"?\.)?"?owner_entity_changes"?(?=[\s(`;]|$)/i
];
/** The only sources that may write the entity log, each with its reason. */
const ENTITY_LOG_WRITERS: Record<string, { count: number; reason: string }> = {
  "packages/db/src/task-sync.ts": {
    count: 1,
    reason: "recordOwnerEntityChanges is the one recorder, validating each entity kind."
  },
  "packages/db/src/repositories/task-sync-retention.ts": {
    count: 1,
    reason: "the retention job deletes superseded entity changes below the horizon."
  }
};
/**
 * A head or next revision computed from `task_changes` alone would reuse an
 * entity revision. `max()` over the task log, or its newest row without a task
 * filter, is the head read that `ownerHeadRevisionSql` in task-sync.ts owns.
 */
const TASK_LOG_HEAD_READ = [
  /\bmax\(\s*(?:\$\{\s*)?(?:taskChanges\.revision|"?task_changes"?\."?revision"?)/i,
  /\bmax\(\s*"?revision"?\s*\)\s*(?:::\w+\s*)?from\s+"?task_changes"?/i
];
const NEWEST_TASK_LOG_ROW = /\.orderBy\(\s*desc\(\s*taskChanges\.revision\s*\)\s*\)/;

function codeLines(source: string): { line: string; index: number }[] {
  return source.split("\n").flatMap((line, index) => {
    const code = line.trimStart();
    return code.startsWith("//") || code.startsWith("*") || code.startsWith("/*")
      ? []
      : [{ line, index }];
  });
}

describe("task change-log contract", () => {
  it("records a task change wherever any workspace source writes tasks or Trash", () => {
    const scanned = scannedFiles();
    const writes = scanned.flatMap(({ file, source }) => findTaskWrites(file, source));

    // The scan must keep seeing the known writers, or it has stopped guarding them.
    expect(writes.length).toBeGreaterThanOrEqual(25);
    expect(writes.map(({ file }) => file)).toEqual(
      expect.arrayContaining([
        "packages/db/src/repositories/tasks.ts",
        "packages/db/src/repositories/calendar-integrations/core.ts",
        "packages/db/src/repositories/task-lists.ts",
        "packages/db/src/task-sync.ts",
        "apps/app/src/lib/advanced-task-persistence.ts",
        "apps/app/src/lib/planner-sync-server/capture.ts",
        "apps/app/src/lib/planner-sync-server/placement.ts"
      ])
    );
    // Trashing and restoring write task_trash; both writes are guarded too.
    const tasksFile = "packages/db/src/repositories/tasks.ts";
    const trashLines = scanned
      .find(({ file }) => file === tasksFile)!
      .source.split("\n")
      .flatMap((line, index) => (/\.(?:insert|delete)\(taskTrash\)/.test(line) ? [index + 1] : []));
    expect(trashLines.length).toBeGreaterThanOrEqual(2);
    expect(writes.filter(({ file }) => file === tasksFile).map(({ line }) => line)).toEqual(
      expect.arrayContaining(trashLines)
    );
    const unrecorded = writes.filter(({ recorded }) => !recorded);
    expect(unrecorded.filter(({ file }) => !SAME_REVISION_ADJUSTMENTS[file])).toEqual([]);
    for (const [file, { count }] of Object.entries(SAME_REVISION_ADJUSTMENTS)) {
      expect(unrecorded.filter((write) => write.file === file)).toHaveLength(count);
    }
  });

  it("keeps legacy reconciliation out of every writer except the sync bootstrap", () => {
    const callers = scannedFiles()
      .filter(({ source }) => /\breconcileOwnerTaskChanges\(/.test(source))
      .map(({ file }) => file);

    // Only the sync server calls it, once when a device bootstraps from a
    // snapshot (cursor null), never per mutation or poll. task-sync.ts
    // declares it generically, so its declaration is not a call here.
    expect(callers).toEqual(["apps/app/src/lib/planner-sync-server.ts"]);
  });

  it("writes the entity log only through its recorder and the retention job", () => {
    const writes = scannedFiles().flatMap(({ file, source }) =>
      codeLines(source)
        .filter(({ line }) => ENTITY_LOG_WRITE.some((pattern) => pattern.test(line)))
        .map(({ index }) => ({ file, line: index + 1 }))
    );
    const counts = Object.fromEntries(
      Object.keys(ENTITY_LOG_WRITERS).map((file) => [
        file,
        writes.filter((write) => write.file === file).length
      ])
    );
    expect(writes.filter(({ file }) => !ENTITY_LOG_WRITERS[file])).toEqual([]);
    expect(counts).toEqual(
      Object.fromEntries(
        Object.entries(ENTITY_LOG_WRITERS).map(([file, { count }]) => [file, count])
      )
    );
  });

  it("records an entity change wherever any workspace source writes a replicated entity", () => {
    const writes = scannedFiles().flatMap(({ file, source }) => findEntityWrites(file, source));

    // The scan must keep seeing the known writers, or it has stopped guarding
    // them. A permanent delete removes the Trash row through the task's
    // foreign key, so tasks.ts records that `trashed-task` delete by hand.
    expect(writes.length).toBeGreaterThanOrEqual(24);
    expect([...new Set(writes.map(({ file }) => file))].sort()).toEqual(
      expect.arrayContaining([
        "packages/db/src/repositories/attachments.ts",
        "packages/db/src/repositories/labels.ts",
        "packages/db/src/repositories/profiles.ts",
        "packages/db/src/repositories/saved-views.ts",
        "packages/db/src/repositories/statuses.ts",
        "packages/db/src/repositories/task-lists.ts",
        "packages/db/src/repositories/tasks.ts"
      ])
    );
    expect(writes.filter(({ recorded }) => !recorded)).toEqual([]);
  });

  it("records an attachment change wherever any workspace source writes task attachments", () => {
    const writes = scannedFiles().flatMap(({ file, source }) => {
      const lines = source.split("\n");
      return findEntityWrites(file, source)
        .filter(({ line }) => ATTACHMENT_TABLE.test(lines[line - 1]!))
        .map(({ line, scope }) => {
          const body = enclosingFunction(lines, line - 1);
          return {
            file,
            line,
            scope,
            recordsAttachment: body
              ? ATTACHMENT_CHANGE.test(lines.slice(body.start, body.end + 1).join("\n"))
              : false
          };
        });
    });

    // Creating and removing one attachment, and deleting a task with its
    // attachments (a permanent delete and an Undo of a generated task).
    expect(writes.length).toBeGreaterThanOrEqual(4);
    expect([...new Set(writes.map(({ file }) => file))].sort()).toEqual([
      "packages/db/src/repositories/attachments.ts",
      "packages/db/src/repositories/tasks.ts"
    ]);
    expect(writes.filter(({ recordsAttachment }) => !recordsAttachment)).toEqual([]);
  });

  it("records entity changes only through recordOwnerEntityWrite", () => {
    // The recorder deduplicates one write's changes and validates each kind;
    // only task-sync.ts calls the lower-level insert behind it.
    const callers = scannedFiles()
      .filter(({ source }) =>
        codeLines(source).some(({ line }) =>
          /\brecordOwnerEntityChanges\(/.test(line.replace(/function recordOwnerEntityChanges/, ""))
        )
      )
      .map(({ file }) => file);
    expect(callers).toEqual(["packages/db/src/task-sync.ts"]);
  });

  it("flags an entity write whose function never records a change", () => {
    const source = [
      "export function createRepository(database) {",
      "  return {",
      "    async rename(ownerId, listId) {",
      "      await database.update(taskLists).set({ name: 'x' });",
      "    },",
      "    async recolor(ownerId, labelId) {",
      "      await database.update(taskLabels).set({ colorToken: 'stone' });",
      "      await recordOwnerEntityWrite(database, ownerId, []);",
      "    },",
      "    async setLocale(userId) {",
      "      await database.update(profiles).set({ locale: 'en' });",
      "    },",
      "    async setCapacity(userId) {",
      "      await database.update(profiles).set({ dailyCapacityMinutes: 60 });",
      "    },",
      "    async purge(ownerId) {",
      "      await database.execute(sql`delete from task_trash where owner_id = ${ownerId}`);",
      "    }",
      "  };",
      "}"
    ].join("\n");
    expect(
      findEntityWrites("fixture.ts", source).map(({ line, recorded }) => ({ line, recorded }))
    ).toEqual([
      { line: 4, recorded: false },
      { line: 7, recorded: true },
      { line: 14, recorded: false },
      { line: 17, recorded: false }
    ]);
  });

  it("reads the owner head from both change logs everywhere", () => {
    const offenders = scannedFiles().flatMap(({ file, source }) => {
      if (file === "packages/db/src/task-sync.ts") return [];
      const lines = source.split("\n");
      return codeLines(source).flatMap(({ line, index }) => {
        if (TASK_LOG_HEAD_READ.some((pattern) => pattern.test(line))) {
          return [{ file, line: index + 1 }];
        }
        if (!NEWEST_TASK_LOG_ROW.test(line)) return [];
        // The newest change of one task is a per-task read, not the head.
        const scope = enclosingFunction(lines, index);
        const body = scope ? lines.slice(scope.start, scope.end + 1).join("\n") : "";
        return /\btaskChanges\.taskId\b/.test(body) ? [] : [{ file, line: index + 1 }];
      });
    });
    expect(offenders).toEqual([]);
  });

  it("finds head reads and entity-log writes in every form", () => {
    const heads = [
      "const head = sql`select max(${taskChanges.revision}) from ${taskChanges}`;",
      "await client.query('select max(revision)::text from task_changes where owner_id = $1');",
      "await database.select().from(taskChanges).orderBy(desc(taskChanges.revision)).limit(1);"
    ];
    expect(heads.map((line) => TASK_LOG_HEAD_READ.some((pattern) => pattern.test(line)))).toEqual([
      true,
      true,
      false
    ]);
    expect(NEWEST_TASK_LOG_ROW.test(heads[2]!)).toBe(true);
    const writes = [
      "await database.insert(ownerEntityChanges).values([]);",
      "await database.delete(schema.ownerEntityChanges);",
      "await database.execute(sql`delete from ${ownerEntityChanges} where true`);",
      "await database.execute(sql`insert into public.owner_entity_changes (owner_id) values (1)`);",
      "const rows = await database.select().from(ownerEntityChanges);"
    ];
    expect(writes.map((line) => ENTITY_LOG_WRITE.some((pattern) => pattern.test(line)))).toEqual([
      true,
      true,
      true,
      true,
      false
    ]);
  });

  it("finds Trash, qualified, aliased and raw SQL writes", () => {
    const source = [
      'import { tasks as plannerTasks } from "./schema";',
      "async function trash(database: Database) {",
      "  await database.insert(taskTrash).values({});",
      "}",
      "async function qualified(database: Database) {",
      "  await database.update(schema.tasks).set({});",
      "}",
      "async function aliased(database: Database) {",
      "  await database.delete(plannerTasks);",
      "}",
      "async function literal(database: Database) {",
      "  await database.execute(sql`",
      "    update tasks set title = 'x'",
      "  `);",
      "}",
      "async function interpolated(database: Database) {",
      "  await database.execute(sql`delete from ${taskTrash} where true`);",
      "}",
      "async function recorded(database: Database) {",
      "  await database.execute(sql`insert into public.task_trash (task_id) values (1)`);",
      "  await recordOwnerTaskChanges(database, ownerId, 1n, []);",
      "}",
      "async function commentOnly() {",
      "  // A comment that says update tasks is not a write.",
      "}"
    ].join("\n");

    expect(
      findTaskWrites("example.ts", source).map(({ line, recorded }) => [line, recorded])
    ).toEqual([
      [3, false],
      [6, false],
      [9, false],
      [13, false],
      [17, false],
      [20, true]
    ]);
  });

  it("flags a task write whose function never records a change", () => {
    const source = [
      "export function createRepository(database: Database) {",
      "  return {",
      "    async backfill(ownerId: string, taskId: string) {",
      "      await database.transaction(async (transaction) => {",
      "        await transaction",
      "          .update(tasks)",
      "          .set({ originEventId: null })",
      "          .where(eq(tasks.id, taskId));",
      "      });",
      "    },",
      "    async rename(ownerId: string, taskId: string) {",
      "      const revision = await allocateOwnerTaskRevision(database, ownerId);",
      "      await database.update(tasks).set({ revision }).where(eq(tasks.id, taskId));",
      "      await recordOwnerTaskChanges(database, ownerId, revision, []);",
      "    }",
      "  };",
      "}"
    ].join("\n");

    expect(findTaskWrites("repositories/example.ts", source)).toEqual([
      {
        file: "repositories/example.ts",
        line: 6,
        scope: "await database.transaction(async (transaction) => {",
        recorded: false
      },
      {
        file: "repositories/example.ts",
        line: 13,
        scope: "async rename(ownerId: string, taskId: string) {",
        recorded: true
      }
    ]);
  });

  it("treats a multi-line condition as a block rather than a function", () => {
    const source = [
      "async function move(database: Database, ownerId: string) {",
      "  await recordOwnerTaskChanges(database, ownerId, 1n, []);",
      "  if (",
      "    ownerId",
      "  ) {",
      "    await database.update(tasks).set({}).where(eq(tasks.ownerId, ownerId));",
      "  }",
      "}"
    ].join("\n");

    expect(findTaskWrites("task-sync.ts", source)).toEqual([
      expect.objectContaining({
        line: 6,
        scope: "async function move(database: Database, ownerId: string) {",
        recorded: true
      })
    ]);
  });
});
