import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const packageDirectory = resolve(scriptDirectory, "..");
const repositoryDirectory = resolve(packageDirectory, "../..");
const migrationsDirectory = join(packageDirectory, "migrations");
const migrationsRepositoryPath = "packages/db/migrations";

function gitOutput(args, { allowFailure = false, trim = true } = {}) {
  const result = spawnSync("git", args, {
    cwd: repositoryDirectory,
    encoding: "utf8",
    env: process.env,
    maxBuffer: 12 * 1024 * 1024
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    if (allowFailure) return null;
    throw new Error(`git ${args[0]} failed while checking migration history.`);
  }
  return trim ? result.stdout.trim() : result.stdout;
}

function migrationBaseSha() {
  const configured = process.env.MIGRATION_BASE_SHA?.trim();
  if (configured && !/^[a-f0-9]{40}$/.test(configured)) {
    throw new Error("MIGRATION_BASE_SHA must be a full lowercase Git commit SHA.");
  }

  if (configured) {
    const resolved = gitOutput(["rev-parse", "--verify", `${configured}^{commit}`], {
      allowFailure: true
    });
    if (!resolved) {
      throw new Error("MIGRATION_BASE_SHA must resolve to a commit in the complete Git history.");
    }
    return resolved;
  }

  const fallback = gitOutput(["rev-parse", "--verify", "HEAD^1^{commit}"], {
    allowFailure: true
  });
  if (fallback) return fallback;
  if (process.env.CI === "true") {
    throw new Error("A complete Git history is required to verify migration immutability.");
  }
  return null;
}

function baseFile(baseSha, relativePath) {
  return gitOutput(["show", `${baseSha}:${relativePath}`], { trim: false });
}

function baseMigrationPaths(baseSha) {
  const output = gitOutput([
    "ls-tree",
    "-r",
    "--name-only",
    baseSha,
    "--",
    migrationsRepositoryPath
  ]);
  return output ? output.split("\n") : [];
}

async function assertMigrationHistoryIsAppendOnly() {
  const baseSha = migrationBaseSha();
  if (!baseSha) {
    console.warn(
      "Migration immutability check skipped because this checkout has no parent commit."
    );
    return;
  }

  const basePaths = baseMigrationPaths(baseSha);
  const protectedBasePaths = basePaths.filter(
    (path) => path.endsWith(".sql") || /\/meta\/\d{4}_snapshot\.json$/.test(path)
  );
  for (const relativePath of protectedBasePaths) {
    const currentPath = join(repositoryDirectory, relativePath);
    let current;
    try {
      current = await readFile(currentPath, "utf8");
    } catch {
      throw new Error(`${relativePath} is immutable and may not be removed.`);
    }
    if (current !== baseFile(baseSha, relativePath)) {
      throw new Error(`${relativePath} is immutable after it reaches the base branch.`);
    }
  }

  const journalPath = `${migrationsRepositoryPath}/meta/_journal.json`;
  const baseJournal = JSON.parse(baseFile(baseSha, journalPath));
  const currentJournal = JSON.parse(
    await readFile(join(migrationsDirectory, "meta", "_journal.json"), "utf8")
  );
  const baseEntries = baseJournal.entries;
  const currentEntries = currentJournal.entries;
  if (!Array.isArray(baseEntries) || !Array.isArray(currentEntries)) {
    throw new Error("Drizzle migration journals must contain entries arrays.");
  }
  if (
    currentJournal.dialect !== baseJournal.dialect ||
    currentJournal.version !== baseJournal.version ||
    currentEntries.length < baseEntries.length ||
    JSON.stringify(currentEntries.slice(0, baseEntries.length)) !== JSON.stringify(baseEntries)
  ) {
    throw new Error("The Drizzle migration journal is append-only.");
  }

  const currentSnapshots = (await readdir(join(migrationsDirectory, "meta")))
    .filter((name) => /^\d{4}_snapshot\.json$/.test(name))
    .sort();
  const baseSnapshots = basePaths
    .filter((path) => /\/meta\/\d{4}_snapshot\.json$/.test(path))
    .map((path) => basename(path))
    .sort();
  const addedSnapshots = currentSnapshots.filter((name) => !baseSnapshots.includes(name));
  const appendedEntries = currentEntries.slice(baseEntries.length);

  if (baseSnapshots.length === 0 && appendedEntries.length === 0) {
    const finalEntry = currentEntries.at(-1);
    const expectedBootstrap = finalEntry
      ? `${String(finalEntry.idx).padStart(4, "0")}_snapshot.json`
      : null;
    if (addedSnapshots.length !== 1 || addedSnapshots[0] !== expectedBootstrap) {
      throw new Error("The initial Drizzle snapshot must describe the final checked-in migration.");
    }
    return;
  }

  const expectedSnapshots = appendedEntries
    .map((entry) => `${String(entry.idx).padStart(4, "0")}_snapshot.json`)
    .sort();
  if (JSON.stringify(addedSnapshots) !== JSON.stringify(expectedSnapshots)) {
    throw new Error("Every appended migration must include its generated Drizzle snapshot.");
  }
}

async function journalEntryCount(directory) {
  const journal = JSON.parse(await readFile(join(directory, "meta", "_journal.json"), "utf8"));
  if (!Array.isArray(journal.entries)) {
    throw new Error("The Drizzle migration journal has no entries array.");
  }
  return journal.entries.length;
}

async function checkSchemaDrift() {
  await assertMigrationHistoryIsAppendOnly();
  const temporaryDirectory = await mkdtemp(join(packageDirectory, ".schema-check-"));
  const relativeOutputDirectory = `./${basename(temporaryDirectory)}`;

  try {
    await cp(migrationsDirectory, temporaryDirectory, { recursive: true });
    const beforeCount = await journalEntryCount(temporaryDirectory);
    const beforeSqlFiles = (await readdir(temporaryDirectory)).filter((name) =>
      name.endsWith(".sql")
    ).length;
    const result = spawnSync(
      "pnpm",
      [
        "exec",
        "drizzle-kit",
        "generate",
        "--dialect",
        "postgresql",
        "--schema",
        "./src/schema.ts",
        "--out",
        relativeOutputDirectory,
        "--name",
        "schema_drift_check",
        "--breakpoints"
      ],
      {
        cwd: packageDirectory,
        encoding: "utf8",
        env: process.env
      }
    );

    if (result.error) throw result.error;
    if (result.status !== 0) {
      const detail = [result.stdout, result.stderr].filter(Boolean).join("\n").trim();
      throw new Error(`Drizzle schema comparison failed.${detail ? `\n${detail}` : ""}`);
    }

    const afterCount = await journalEntryCount(temporaryDirectory);
    const afterSqlFiles = (await readdir(temporaryDirectory)).filter((name) =>
      name.endsWith(".sql")
    ).length;
    if (afterCount !== beforeCount || afterSqlFiles !== beforeSqlFiles) {
      throw new Error(
        "packages/db/src/schema.ts differs from the checked-in migration snapshot. Generate and review a migration."
      );
    }

    console.log("Drizzle schema matches the checked-in migration snapshot.");
  } finally {
    await rm(temporaryDirectory, { force: true, recursive: true });
  }
}

try {
  await checkSchemaDrift();
} catch (error) {
  console.error(error instanceof Error ? error.message : "Unknown schema drift check failure.");
  process.exitCode = 1;
}
