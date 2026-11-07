import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * ADR 0010: every task write takes the owner revision and records a
 * `task_changes` row in the same transaction, or replicas never observe it.
 * This contract scans repository sources for raw writes to `tasks` and requires
 * the enclosing function to call a change-log writer.
 */
const sourceRoot = fileURLToPath(new URL("../src", import.meta.url));

const TASK_WRITE = /\.(?:update|insert|delete)\(tasks\)/;
const CHANGE_LOG_WRITERS = [
  "recordOwnerTaskChanges",
  "bumpOwnedTaskVersion",
  "reconcileOwnerTaskChanges"
];
/** File-local wrappers that delegate to a change-log writer. Each needs a reason. */
const CHANGE_LOG_ALIASES: Record<string, { names: string[]; reason: string }> = {
  "repositories/task-lists.ts": {
    names: ["bumpTaskVersion"],
    reason: "bumpTaskVersion delegates to bumpOwnedTaskVersion for each reordered task."
  }
};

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
  return lines.flatMap((line, index) => {
    if (!TASK_WRITE.test(line)) return [];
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

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return path.endsWith(".ts") && !path.endsWith(".test.ts") ? [path] : [];
  });
}

describe("task change-log contract", () => {
  it("records a task change wherever a repository writes the tasks table", () => {
    const writes = sourceFiles(sourceRoot).flatMap((path) =>
      findTaskWrites(relative(sourceRoot, path).split("\\").join("/"), readFileSync(path, "utf8"))
    );

    // The scan must keep seeing the known writers, or it has stopped guarding them.
    expect(writes.length).toBeGreaterThanOrEqual(20);
    expect(writes.map(({ file }) => file)).toEqual(
      expect.arrayContaining([
        "repositories/tasks.ts",
        "repositories/calendar-integrations/core.ts",
        "repositories/task-lists.ts",
        "task-sync.ts"
      ])
    );
    expect(writes.filter(({ recorded }) => !recorded)).toEqual([]);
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
