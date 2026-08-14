import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const FULL_FORMAT_PATHS = [
  /^package\.json$/,
  /^pnpm-lock\.yaml$/,
  /^pnpm-workspace\.yaml$/,
  /^prettier\.config\.[cm]?[jt]s$/,
  /^\.editorconfig$/,
  /^\.prettier(?:ignore|rc(?:\..+)?)$/
];

function normalizedPaths(paths) {
  return [...new Set(paths.map((path) => path.trim()).filter(Boolean))].sort();
}

export function formatSelection(paths, forceFull = false) {
  const files = normalizedPaths(paths);
  if (
    forceFull ||
    files.length === 0 ||
    files.some((path) => FULL_FORMAT_PATHS.some((pattern) => pattern.test(path)))
  ) {
    return { mode: "full", prettierArguments: ["--check", "."] };
  }

  return {
    mode: "changed",
    prettierArguments: ["--check", "--ignore-unknown", "--", ...files]
  };
}

function argument(name) {
  const index = process.argv.indexOf(name);
  return index === -1 ? null : (process.argv[index + 1] ?? null);
}

function validatedSha(name, value) {
  if (!value || !/^[0-9a-f]{40}$/i.test(value)) {
    throw new Error(`${name} must be a complete Git commit SHA.`);
  }
  return value;
}

function diffPaths(baseSha, headSha) {
  const output = execFileSync(
    "git",
    ["diff", "--name-only", "--diff-filter=ACMR", "-z", `${baseSha}...${headSha}`],
    { encoding: "buffer" }
  );
  return output.toString("utf8").split("\0");
}

function run() {
  const forceFull = process.argv.includes("--all");
  const selection = forceFull
    ? formatSelection([], true)
    : formatSelection(
        diffPaths(
          validatedSha("--base", argument("--base")),
          validatedSha("--head", argument("--head"))
        )
      );

  console.log(`Checking ${selection.mode} formatting selection.`);
  const result = spawnSync("pnpm", ["exec", "prettier", ...selection.prettierArguments], {
    stdio: "inherit"
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = result.status ?? 1;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : null;
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    run();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
