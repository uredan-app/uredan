import { readFile, readdir } from "node:fs/promises";
import { extname, join, relative } from "node:path";
import process from "node:process";

const root = process.cwd();
const codeExtensions = new Set([".js", ".jsx", ".mjs", ".ts", ".tsx"]);
const ignoredDirectories = new Set([
  ".git",
  ".next",
  ".turbo",
  "coverage",
  "dist",
  "node_modules",
  "storybook-static"
]);
const violations = [];

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    if (ignoredDirectories.has(entry.name)) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(path)));
    else files.push(path);
  }

  return files;
}

const files = await walk(root);
const reviewedVercelRegions = ["iad1"];

for (const path of files) {
  const name = relative(root, path);

  if (name.endsWith("package.json") || name === "pnpm-lock.yaml") {
    const source = await readFile(path, "utf8");
    if (source.includes("@radix-ui/") || source.includes('"radix-ui"')) {
      violations.push(`${name}: Radix dependencies are forbidden; use Base UI.`);
    }
  }

  if (codeExtensions.has(extname(path))) {
    const source = await readFile(path, "utf8");
    if (/from\s+["'](?:@radix-ui\/|radix-ui["'])/.test(source)) {
      violations.push(`${name}: Radix imports are forbidden; use Base UI.`);
    }
  }
}

for (const name of ["apps/app/vercel.json", "apps/web/vercel.json"]) {
  try {
    const config = JSON.parse(await readFile(join(root, name), "utf8"));
    const configuredRegions = Array.isArray(config.regions) ? [...config.regions].sort() : [];
    if (
      configuredRegions.length !== reviewedVercelRegions.length ||
      configuredRegions.some((region, index) => region !== reviewedVercelRegions[index])
    ) {
      violations.push(
        `${name}: regions must remain iad1 so staged releases keep Functions beside the US-East database.`
      );
    }
    if (config.git?.deploymentEnabled?.main !== false) {
      violations.push(
        `${name}: git.deploymentEnabled.main must remain false; automatic main deployments bypass migration-first production releases.`
      );
    }
    if (
      name === "apps/app/vercel.json" &&
      !config.crons?.some(
        (cron) => cron?.path === "/api/cron/deliver-reminders" && cron?.schedule === "* * * * *"
      )
    ) {
      violations.push(
        `${name}: reminder delivery must retain its reviewed one-minute Production schedule.`
      );
    }
  } catch {
    violations.push(
      `${name}: must contain valid JSON with git.deploymentEnabled.main set to false for migration-first production releases.`
    );
  }
}

const productionReleaseWorkflowPath = ".github/workflows/release-production.yml";
try {
  const workflow = await readFile(join(root, productionReleaseWorkflowPath), "utf8");
  const requiredFragments = [
    "cancel-in-progress: false",
    "deployments: write",
    "push:",
    "branches:\n      - main",
    "workflow_dispatch:",
    "--reconcile",
    "steps.preflight.outputs.already_released != 'true'"
  ];
  for (const fragment of requiredFragments) {
    if (!workflow.includes(fragment)) {
      violations.push(
        `${productionReleaseWorkflowPath}: missing automatic release invariant ${fragment}.`
      );
    }
  }
  if (/^\s*schedule:\s*$/m.test(workflow)) {
    violations.push(
      `${productionReleaseWorkflowPath}: scheduled production releases are forbidden; release from a push to main.`
    );
  }

  const reconcileIndex = workflow.indexOf("--reconcile");
  const emergencyStopIndex = workflow.indexOf("PRODUCTION_MIGRATIONS_ENABLED");
  const migrationIndex = workflow.indexOf("db:migrate");
  if (
    reconcileIndex < 0 ||
    emergencyStopIndex < 0 ||
    migrationIndex < 0 ||
    reconcileIndex > emergencyStopIndex ||
    emergencyStopIndex > migrationIndex
  ) {
    violations.push(
      `${productionReleaseWorkflowPath}: pending alias recovery must run before the emergency stop and migrations.`
    );
  }
  if (workflow.match(/steps\.preflight\.outputs\.already_released != 'true'/g)?.length !== 5) {
    violations.push(
      `${productionReleaseWorkflowPath}: provenance, policy, online index preparation, migration, and release must all skip a verified replay.`
    );
  }
} catch {
  violations.push(`${productionReleaseWorkflowPath}: automatic production release is required.`);
}

for (const name of files
  .map((path) => relative(root, path))
  .filter((path) => /^\.github\/workflows\/.+\.ya?ml$/.test(path))) {
  const workflow = await readFile(join(root, name), "utf8");
  for (const match of workflow.matchAll(/^\s*uses:\s+([^\s#]+)/gm)) {
    const action = match[1];
    if (!action.startsWith("./") && !/@[a-f0-9]{40}$/.test(action)) {
      violations.push(`${name}: ${action} must be pinned to an immutable 40-character commit SHA.`);
    }
  }
}

const uiDirectory = join(root, "packages", "ui", "src");
try {
  const uiFiles = (await walk(uiDirectory)).filter(
    (path) =>
      [".tsx", ".ts"].includes(extname(path)) &&
      !path.endsWith(".stories.tsx") &&
      !path.endsWith(".test.ts") &&
      !path.endsWith(".test.tsx") &&
      !path.endsWith("index.ts")
  );

  for (const path of uiFiles) {
    const story = path.replace(/\.(ts|tsx)$/, ".stories.tsx");
    if (!files.includes(story)) {
      violations.push(
        `${relative(root, path)}: shared UI source is missing ${relative(root, story)}.`
      );
    }
  }
} catch {
  // The UI package is introduced later in the design-system phase.
}

if (violations.length > 0) {
  console.error(violations.join("\n"));
  process.exit(1);
}

console.log(
  "Architecture checks passed: Base UI only, shared stories, and release invariants are present."
);
