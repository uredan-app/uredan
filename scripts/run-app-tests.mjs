import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const FULL_APP_TEST_PATHS = [
  /^package\.json$/,
  /^pnpm-lock\.yaml$/,
  /^pnpm-workspace\.yaml$/,
  /^turbo\.json$/,
  /^tsconfig(?:\.[^/]+)?\.json$/,
  /^apps\/app\/(?:package\.json|tsconfig\.json|[^/]+\.config\.[cm]?[jt]s)$/,
  /^packages\/[^/]+\/(?:package\.json|tsconfig\.json|[^/]+\.config\.[cm]?[jt]s)$/,
  /^scripts\/run-app-tests(?:\.test)?\.mjs$/
];

function normalizedPaths(paths) {
  return [...new Set(paths.map((path) => path.trim()).filter(Boolean))];
}

export function shouldRunFullAppTests(paths) {
  return normalizedPaths(paths).some((path) =>
    FULL_APP_TEST_PATHS.some((pattern) => pattern.test(path))
  );
}

export function appTestSelection({ baseSha, changedPaths, forceFull = false, headSha }) {
  if (forceFull || !baseSha || !headSha || shouldRunFullAppTests(changedPaths)) {
    return { mode: "full", vitestArguments: ["run", "src"] };
  }

  return {
    mode: "changed",
    vitestArguments: ["run", "src", "--changed", baseSha, "--passWithNoTests"]
  };
}

function validatedSha(name, value) {
  if (!value || !/^[0-9a-f]{40}$/i.test(value)) {
    throw new Error(`${name} must be a complete Git commit SHA.`);
  }
  return value;
}

function changedPaths(baseSha, headSha) {
  return execFileSync("git", ["diff", "--name-only", `${baseSha}...${headSha}`], {
    encoding: "utf8"
  }).split("\n");
}

function run() {
  const forceFull = process.env.VITEST_FORCE_FULL === "1";
  const configuredBase = process.env.VITEST_CHANGED_BASE?.trim() || null;
  const configuredHead = process.env.VITEST_CHANGED_HEAD?.trim() || null;

  let selection;
  if (forceFull || (!configuredBase && !configuredHead)) {
    selection = appTestSelection({
      baseSha: null,
      changedPaths: [],
      forceFull: true,
      headSha: null
    });
  } else {
    const baseSha = validatedSha("VITEST_CHANGED_BASE", configuredBase);
    const headSha = validatedSha("VITEST_CHANGED_HEAD", configuredHead);
    selection = appTestSelection({
      baseSha,
      changedPaths: changedPaths(baseSha, headSha),
      headSha
    });
  }

  console.log(`Running ${selection.mode} @uredan/app unit test selection.`);
  const result = spawnSync("pnpm", ["exec", "vitest", ...selection.vitestArguments], {
    env: { ...process.env, UREDAN_RUN_DB_INTEGRATION: "0" },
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
