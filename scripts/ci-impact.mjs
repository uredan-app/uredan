import { appendFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { posix, resolve } from "node:path";
import { performance } from "node:perf_hooks";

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
  // Every suite the PostgreSQL job runs (each package's `test:db`), wherever it lives, and the
  // snapshots those suites compare against.
  /\.integration\.test\.[cm]?[jt]sx?(?:\.snap)?$/,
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

const INTEGRATION_SUITE = /\.integration\.test\.[cm]?[jt]sx?$/;
const SOURCE_FILE = /\.[cm]?[jt]sx?$/;
const SOURCE_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
const IMPORT_SPECIFIERS = [
  // `import … from`, `export … from`, and type-only forms, including multi-line ones.
  /\bfrom\s*["']([^"'\n]+)["']/g,
  // A side-effect import.
  /\bimport\s*["']([^"'\n]+)["']/g,
  // A dynamic import, also `typeof import("…")` in a type.
  /\bimport\s*\(\s*["']([^"'\n]+)["']\s*\)/g,
  /\brequire\s*\(\s*["']([^"'\n]+)["']\s*\)/g,
  /\brequire\.resolve\s*\(\s*["']([^"'\n]+)["']/g,
  /\bimportActual\s*\(\s*["']([^"'\n]+)["']\s*\)/g,
  // A file read beside the module.
  /\bnew\s+URL\s*\(\s*["']([^"'\n]+)["']\s*,\s*import\.meta\.url/g
];
/** A name npm accepts, optionally scoped; anything else bare is an alias. */
const NPM_PACKAGE_NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/;
/**
 * An import whose specifier is computed, such as a template literal or a variable. It cannot be
 * followed, so the importer's directory counts instead.
 */
const COMPUTED_IMPORT =
  /\b(?:import|require(?:\.resolve)?|importActual)\s*\(\s*[^"'\s)]|\bnew\s+URL\s*\(\s*[^"'\s)][^,)\n]*,\s*import\.meta\.url/;

/** The default time the import graph may take before the PostgreSQL job runs regardless. */
export const IMPORT_GRAPH_DEADLINE_MS = 20_000;

/** Parses a tsconfig or package manifest, which may hold comments and trailing commas. */
function parseJsonc(text) {
  let output = "";
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '"') {
      const start = index;
      for (index += 1; index < text.length && text[index] !== '"'; index += 1) {
        if (text[index] === "\\") index += 1;
      }
      output += text.slice(start, index + 1);
    } else if (character === "/" && text[index + 1] === "/") {
      while (index < text.length && text[index] !== "\n") index += 1;
      output += "\n";
    } else if (character === "/" && text[index + 1] === "*") {
      index = text.indexOf("*/", index + 2);
      if (index === -1) break;
      index += 1;
    } else {
      output += character;
    }
  }
  return JSON.parse(output.replace(/,(\s*[}\]])/g, "$1"));
}

/** Matches `specifier` against a `paths` or `exports` key, with at most one `*`. */
function matchPattern(pattern, specifier) {
  const star = pattern.indexOf("*");
  if (star === -1) return pattern === specifier ? "" : null;
  const prefix = pattern.slice(0, star);
  const suffix = pattern.slice(star + 1);
  return specifier.length >= prefix.length + suffix.length &&
    specifier.startsWith(prefix) &&
    specifier.endsWith(suffix)
    ? specifier.slice(prefix.length, specifier.length - suffix.length)
    : null;
}

/** The file an `exports` value names, preferring the runtime condition. */
function exportTarget(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(exportTarget).find(Boolean) ?? null;
  if (value && typeof value === "object") {
    for (const condition of ["default", "import", "node", "require", "types"]) {
      const target = exportTarget(value[condition]);
      if (target) return target;
    }
  }
  return null;
}

/**
 * Every tracked file an integration suite reaches through its local imports, followed to the end.
 * The PostgreSQL job runs these suites, so a change to any file they reach can change what the job
 * proves. Bare package imports stay out: dependency changes reach `pnpm-lock.yaml`, which runs
 * every job. A workspace import that cannot be resolved to a file marks its whole package.
 *
 * It reads only the working tree and Node's built-ins, since the classify job installs nothing.
 * It throws when `deadlineMs` passes, and the caller then runs the PostgreSQL job.
 */
export function buildIntegrationImportGraph(
  root,
  { files: trackedFiles, deadlineMs = IMPORT_GRAPH_DEADLINE_MS } = {}
) {
  const started = performance.now();
  const files =
    trackedFiles ??
    execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);
  const tracked = new Set(files);
  const read = (path) => readFileSync(resolve(root, path), "utf8");

  // `paths` aliases, each scoped to the files under its tsconfig, such as the app's `@/*`. A
  // relative `extends` passes its `paths` and `baseUrl` on, each relative to the file defining it.
  const compilerOptions = (path, seen = new Set()) => {
    if (seen.has(path)) throw new Error(`${path} extends itself.`);
    seen.add(path);
    const config = parseJsonc(read(path));
    const inherited = {};
    for (const parent of [config.extends ?? []].flat()) {
      if (!parent.startsWith(".")) continue;
      const parentPath = posix.normalize(posix.join(posix.dirname(path), parent));
      Object.assign(
        inherited,
        compilerOptions(parentPath.endsWith(".json") ? parentPath : `${parentPath}.json`, seen)
      );
    }
    const own = config.compilerOptions ?? {};
    const directory = posix.dirname(path);
    return {
      ...inherited,
      ...(own.paths ? { paths: own.paths, pathsDirectory: directory } : {}),
      ...(own.baseUrl ? { baseUrl: posix.join(directory, own.baseUrl) } : {})
    };
  };
  const aliases = [];
  for (const path of files.filter((file) => posix.basename(file) === "tsconfig.json")) {
    const { paths, pathsDirectory, baseUrl } = compilerOptions(path);
    if (!paths) continue;
    const scope = posix.dirname(path) === "." ? "" : `${posix.dirname(path)}/`;
    const base = baseUrl ?? pathsDirectory;
    for (const [pattern, targets] of Object.entries(paths)) {
      aliases.push({ scope, pattern, targets: targets.map((target) => posix.join(base, target)) });
    }
  }

  // Workspace packages by name, with their `exports`.
  const packages = new Map();
  for (const path of files.filter((file) => posix.basename(file) === "package.json")) {
    if (posix.dirname(path) === ".") continue;
    const manifest = parseJsonc(read(path));
    if (manifest.name) {
      packages.set(manifest.name, { directory: posix.dirname(path), manifest });
    }
  }

  const fileFor = (base) => {
    const candidates = [
      base,
      ...SOURCE_EXTENSIONS.map((extension) => `${base}${extension}`),
      `${base}.d.ts`,
      ...SOURCE_EXTENSIONS.map((extension) => `${base}/index${extension}`),
      `${base}/index.d.ts`
    ];
    // TypeScript's ESM style names the emitted `.js` for a `.ts` source.
    const emitted = base.match(/^(.*)\.([cm]?)js(x?)$/);
    if (emitted) candidates.push(`${emitted[1]}.${emitted[2]}ts${emitted[3]}`);
    return candidates.find((candidate) => tracked.has(candidate)) ?? null;
  };

  // A directory whose files all count, because an import there could not be followed. This fails
  // toward running the PostgreSQL job.
  const prefixes = new Set();
  const countDirectory = (path) => {
    const directory = posix.dirname(path);
    prefixes.add(directory === "." ? "" : `${directory}/`);
  };

  const resolveWorkspace = (workspace, subpath) => {
    const exports = workspace.manifest.exports;
    const entries =
      typeof exports === "string" || Array.isArray(exports)
        ? [[".", exports]]
        : exports && Object.keys(exports).every((key) => key.startsWith("."))
          ? Object.entries(exports)
          : [[".", exports ?? workspace.manifest.main ?? "./index"]];
    // As Node does: an exact key first, then the pattern with the longest prefix.
    const ranked = entries
      .map(([pattern, value]) => ({ pattern, value, match: matchPattern(pattern, subpath) }))
      .filter(({ match }) => match !== null)
      .sort(
        (left, right) =>
          Number(left.pattern.includes("*")) - Number(right.pattern.includes("*")) ||
          right.pattern.indexOf("*") - left.pattern.indexOf("*")
      );
    for (const { value, match } of ranked) {
      const target = exportTarget(value);
      const file = target && fileFor(posix.join(workspace.directory, target.replace("*", match)));
      if (file) return file;
    }
    return null;
  };

  const resolveSpecifier = (from, raw) => {
    // Not a module, such as `from "public"."tasks"` in SQL text or prose in a comment.
    if (/\s/.test(raw)) return null;
    // A query such as `?raw` asks a bundler for another form of the same file.
    const specifier = raw.replace(/\?.*$/, "");
    if (specifier.startsWith(".")) {
      const target = posix.normalize(posix.join(posix.dirname(from), specifier));
      const file = fileFor(target);
      if (!file) {
        countDirectory(from);
        countDirectory(`${target}/file`);
      }
      return file;
    }
    for (const { scope, pattern, targets } of aliases) {
      if (!from.startsWith(scope)) continue;
      const match = matchPattern(pattern, specifier);
      if (match === null) continue;
      for (const target of targets) {
        const file = fileFor(posix.normalize(target.replace("*", match)));
        if (file) return file;
      }
      countDirectory(from);
      return null;
    }
    if (specifier.startsWith("node:")) return null;
    const parts = specifier.split("/");
    const name = specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
    const workspace = packages.get(name);
    if (workspace) {
      const file = resolveWorkspace(workspace, `.${specifier.slice(name.length)}`);
      // Unresolved: the whole package counts.
      if (!file) prefixes.add(`${workspace.directory}/`);
      return file;
    }
    // Not a package name, so an alias or subpath import this resolver does not know, such as
    // `~/lib/x` or `#internal`. A valid name is a dependency, or text that only looks like one.
    if (!NPM_PACKAGE_NAME.test(name)) countDirectory(from);
    return null;
  };

  const suites = files.filter((file) => INTEGRATION_SUITE.test(file));
  const reached = new Set(suites);
  const queue = [...suites];
  while (queue.length > 0) {
    if (performance.now() - started > deadlineMs) {
      throw new Error(`The integration import graph took longer than ${deadlineMs} ms.`);
    }
    const file = queue.pop();
    if (!SOURCE_FILE.test(file)) continue;
    const source = read(file);
    if (COMPUTED_IMPORT.test(source)) countDirectory(file);
    for (const pattern of IMPORT_SPECIFIERS) {
      for (const [, specifier] of source.matchAll(pattern)) {
        const target = resolveSpecifier(file, specifier);
        if (target && !reached.has(target)) {
          reached.add(target);
          queue.push(target);
        }
      }
    }
  }
  return {
    files: reached,
    prefixes: [...prefixes],
    suites: suites.length,
    milliseconds: Math.round(performance.now() - started)
  };
}

function reachesIntegrationSuite(graph, path) {
  return graph.files.has(path) || graph.prefixes.some((prefix) => path.startsWith(prefix));
}

/**
 * `databaseGraph` adds the files the PostgreSQL suites import (`buildIntegrationImportGraph`) to
 * `DATABASE_PATHS`. Without one, the patterns decide alone. With `null`, the graph could not be
 * built, so every code change runs the PostgreSQL job.
 */
export function classifyCiImpact(paths, { databaseGraph } = {}) {
  const normalized = [...new Set(paths.map((path) => path.trim()).filter(Boolean))];
  const runAll =
    normalized.length === 0 || normalized.some((path) => matchesAny(path, GLOBAL_PATHS));
  const database =
    runAll ||
    normalized.some(
      (path) =>
        matchesAny(path, DATABASE_PATHS) ||
        (databaseGraph === null && !isDocumentationOnly(path)) ||
        (databaseGraph != null && reachesIntegrationSuite(databaseGraph, path))
    );

  return {
    all: runAll,
    app:
      runAll ||
      normalized.some((path) => !isReleaseNeutral(path) && matchesAny(path, APP_BUILD_PATHS)),
    browser: runAll || normalized.some((path) => isBrowserRelevant(path)),
    code: runAll || normalized.some((path) => !isDocumentationOnly(path)),
    database,
    release: normalized.length === 0 || normalized.some((path) => !isReleaseNeutral(path)),
    storybook: runAll || normalized.some((path) => matchesAny(path, STORYBOOK_PATHS)),
    web:
      runAll ||
      normalized.some((path) => !isReleaseNeutral(path) && matchesAny(path, WEB_BUILD_PATHS))
  };
}

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));

/** The import graph, or null when it cannot be built, so the PostgreSQL job runs (fail open). */
export function integrationImportGraphOrNull(root, options = {}) {
  try {
    const graph = buildIntegrationImportGraph(root, options);
    console.error(
      `Integration import graph: ${graph.files.size} files from ${graph.suites} suites in ${graph.milliseconds} ms.`
    );
    return graph;
  } catch (error) {
    console.error(
      `Integration import graph unavailable, so the PostgreSQL job runs: ${
        error instanceof Error ? error.message : error
      }`
    );
    return null;
  }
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
        ).split("\n"),
        { databaseGraph: integrationImportGraphOrNull(repositoryRoot) }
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
