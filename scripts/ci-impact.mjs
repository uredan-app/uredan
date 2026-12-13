import { appendFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const GLOBAL_PATHS = [
  /^\.github\/workflows\//,
  /^package\.json$/,
  /^pnpm-lock\.yaml$/,
  /^pnpm-workspace\.yaml$/,
  /^turbo\.json$/,
  /^tsconfig(?:\.[^/]+)?\.json$/,
  /^scripts\/ci-impact(?:\.test)?\.mjs$/
];

const DATABASE_PATHS = [
  /^packages\/(?:application|auth|db|mcp)\//,
  /^apps\/app\/src\/app\/api\//,
  /^apps\/app\/src\/lib\/.*(?:mcp|persistence|rate-limit|reminder|server|sync|web-push)/,
  /^scripts\/release-production(?:\.test)?\.mjs$/,
  // Every suite the PostgreSQL job runs (each package's `test:db`), wherever it lives.
  /\.integration\.test\.[cm]?[jt]sx?$/,
  // The fixtures the app's PostgreSQL suites import, such as `linear-postgres.ts`. The
  // browser-only `linear-drag/` fixtures stay out.
  /^apps\/app\/test-fixtures\/(?!linear-drag\/)/
];

const STORYBOOK_PATHS = [
  /^apps\/storybook\//,
  /^packages\/(?:brand|ui)\//,
  /\.stories\.[cm]?[jt]sx?$/
];

const BROWSER_RUNTIME_PATHS = [/^apps\/(?:app|web)\//, /^packages\/(?:brand|ui)\//];

const APP_SERVER_ONLY_PATHS = [
  /^apps\/app\/src\/app\/api\//,
  /^apps\/app\/src\/lib\/task-server\//,
  /^apps\/app\/src\/lib\/.*-server\.[cm]?[jt]sx?$/
];

const APP_BUILD_PATHS = [
  /^apps\/app\//,
  /^packages\/(?:application|auth|brand|db|mcp|ui)\//,
  /^scripts\/vercel-build-app\.mjs$/
];

const WEB_BUILD_PATHS = [/^apps\/web\//, /^packages\/(?:brand|ui)\//];

function matchesAny(path, patterns) {
  return patterns.some((pattern) => pattern.test(path));
}

function isDocumentationOnly(path) {
  return path.endsWith(".md") || path.startsWith("docs/");
}

function isUnitOrStoryPath(path) {
  return (
    path.startsWith("apps/storybook/") ||
    /(?:^|\/)(?:__tests__|__screenshots__)\//.test(path) ||
    /\.(?:spec|stories|test)\.[cm]?[jt]sx?$/.test(path)
  );
}

function isBrowserRelevant(path) {
  if (
    path.startsWith("apps/app/e2e/") ||
    path.startsWith("apps/app/e2e-linear/") ||
    path.startsWith("apps/app/test-fixtures/linear-drag/")
  )
    return true;
  if (isUnitOrStoryPath(path)) return false;
  if (matchesAny(path, APP_SERVER_ONLY_PATHS)) return false;
  return matchesAny(path, BROWSER_RUNTIME_PATHS);
}

function isReleaseNeutral(path) {
  return (
    isDocumentationOnly(path) ||
    path.startsWith(".agents/") ||
    path.startsWith("apps/storybook/") ||
    path.startsWith("apps/app/e2e/") ||
    path.startsWith("apps/app/e2e-linear/") ||
    path.startsWith("apps/app/test-fixtures/linear-drag/") ||
    /(?:^|\/)(?:__tests__|__screenshots__)\//.test(path) ||
    /\.(?:spec|stories|test)\.[cm]?[jt]sx?$/.test(path)
  );
}

export function classifyCiImpact(paths) {
  const normalized = [...new Set(paths.map((path) => path.trim()).filter(Boolean))];
  const runAll =
    normalized.length === 0 || normalized.some((path) => matchesAny(path, GLOBAL_PATHS));

  return {
    all: runAll,
    app:
      runAll ||
      normalized.some((path) => !isReleaseNeutral(path) && matchesAny(path, APP_BUILD_PATHS)),
    browser: runAll || normalized.some((path) => isBrowserRelevant(path)),
    code: runAll || normalized.some((path) => !isDocumentationOnly(path)),
    database: runAll || normalized.some((path) => matchesAny(path, DATABASE_PATHS)),
    release: normalized.length === 0 || normalized.some((path) => !isReleaseNeutral(path)),
    storybook: runAll || normalized.some((path) => matchesAny(path, STORYBOOK_PATHS)),
    web:
      runAll ||
      normalized.some((path) => !isReleaseNeutral(path) && matchesAny(path, WEB_BUILD_PATHS))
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

async function run() {
  const githubOutput = argument("--github-output");
  if (!githubOutput) throw new Error("--github-output is required.");

  const impact = process.argv.includes("--all")
    ? classifyCiImpact([])
    : classifyCiImpact(
        execFileSync(
          "git",
          [
            "diff",
            "--name-only",
            `${validatedSha("--base", argument("--base"))}...${validatedSha(
              "--head",
              argument("--head")
            )}`
          ],
          { encoding: "utf8" }
        ).split("\n")
      );

  await appendFile(
    githubOutput,
    `${Object.entries(impact)
      .map(([name, enabled]) => `${name}=${enabled}`)
      .join("\n")}\n`
  );
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : null;
if (invokedPath === fileURLToPath(import.meta.url)) {
  run().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
