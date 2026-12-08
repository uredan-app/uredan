import { spawnSync } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { extname, join, relative } from "node:path";
import process from "node:process";
import { appVercelConfig } from "../apps/app/vercel.mjs";

import {
  assertAppendOnlyProviderManifestHistory,
  ProviderManifestHistoryError
} from "./provider-manifest-history.mjs";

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
const providerManifestHistoryPath =
  "packages/application/src/integrations/provider-manifest-history.json";
const providerManifestHistoryBootstrapBaseSha = "7d10db5eeeac804bf3118c0973fc141f9d9b427d";

function gitOutput(args, { allowFailure = false, trim = true } = {}) {
  const result = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    env: process.env,
    maxBuffer: 4 * 1024 * 1024
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    if (allowFailure) return null;
    throw new Error(`git ${args[0]} failed while checking provider manifest history.`);
  }
  return trim ? result.stdout.trim() : result.stdout;
}

function providerManifestHistoryBaseSha() {
  const configured = process.env.TURBO_SCM_BASE?.trim();
  if (configured) {
    if (!/^[a-f0-9]{40}$/.test(configured)) {
      violations.push("TURBO_SCM_BASE must be a full lowercase Git commit SHA.");
      return null;
    }
    const resolved = gitOutput(["rev-parse", "--verify", `${configured}^{commit}`], {
      allowFailure: true
    });
    if (!resolved) {
      violations.push(
        "The provider manifest history base SHA must resolve in the complete Git history."
      );
      return null;
    }
    const resolvedMergeBase = gitOutput(["merge-base", resolved, "HEAD"], {
      allowFailure: true
    });
    if (resolvedMergeBase !== resolved) {
      violations.push("TURBO_SCM_BASE must be an ancestor of the checked-out commit.");
      return null;
    }
    return resolved;
  }

  const mainBase = gitOutput(["merge-base", "HEAD", "origin/main"], { allowFailure: true });
  if (mainBase) return mainBase;
  violations.push(
    "Complete origin/main history or an explicit provider manifest history base SHA is required."
  );
  return null;
}

async function checkProviderManifestHistory() {
  let current;
  try {
    current = JSON.parse(await readFile(join(root, providerManifestHistoryPath), "utf8"));
  } catch {
    violations.push(`${providerManifestHistoryPath}: checked-in provider history is required.`);
    return;
  }

  const baseSha = providerManifestHistoryBaseSha();
  if (!baseSha) return;
  const baseSource = gitOutput(["show", `${baseSha}:${providerManifestHistoryPath}`], {
    allowFailure: true,
    trim: false
  });

  let base = null;
  if (baseSource !== null) {
    try {
      base = JSON.parse(baseSource);
    } catch {
      violations.push(`${providerManifestHistoryPath}: base provider history must be valid JSON.`);
      return;
    }
  }

  try {
    assertAppendOnlyProviderManifestHistory({
      base,
      current,
      allowBootstrap: baseSource === null && baseSha === providerManifestHistoryBootstrapBaseSha
    });
  } catch (error) {
    if (error instanceof ProviderManifestHistoryError) {
      violations.push(`${providerManifestHistoryPath}: ${error.message} (${error.code})`);
      return;
    }
    throw error;
  }
}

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

await checkProviderManifestHistory();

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
    if (
      /^apps\/app\/src\/app\/api\/.+\/route\.(?:ts|tsx)$/.test(name) &&
      /from\s+["']@\/lib\/(?:advanced-task-system-server|task-application-server|task-system-server)["']/.test(
        source
      )
    ) {
      violations.push(
        `${name}: task route handlers must use @/lib/task-server so transport and application boundaries remain explicit.`
      );
    }
    if (name === "apps/app/src/lib/azure-devops-read-provider.ts") {
      if (
        /from\s+["'](?:@uredan\/db|@uredan\/ui|next(?:\/|["'])|react(?:\/|["']))/.test(source) ||
        /from\s+["'][^"']*(?:repositories|route|task-server|work-source-service)[^"']*["']/.test(
          source
        )
      ) {
        violations.push(
          `${name}: the inert Azure read adapter may depend only on the application-owned port and server platform APIs, not repositories, transport, Next.js, React, or UI.`
        );
      }
      if (!source.includes("satisfies AzureDevOpsReadPortV1")) {
        violations.push(
          `${name}: the inert Azure read adapter must implement the application-owned AzureDevOpsReadPortV1.`
        );
      }
    }
    if (name === "apps/app/src/lib/azure-devops-integration-service.ts") {
      if (!/from\s+["'][^"']*azure-devops-read-provider["']/.test(source)) {
        violations.push(
          `${name}: the reviewed Azure Settings coordinator must retain the allowlisted Azure read provider boundary.`
        );
      }
      if (/from\s+["'](?:@uredan\/mcp|@uredan\/ui|next(?:\/|["'])|react(?:\/|["']))/.test(source)) {
        violations.push(
          `${name}: the Azure Settings coordinator must remain server-only and independent from MCP, Next.js, React, and UI composition.`
        );
      }
    }
    if (name === "apps/app/src/lib/azure-devops-work-sync.ts") {
      if (
        /from\s+["'](?:@uredan\/mcp|@uredan\/ui|next(?:\/|["'])|react(?:\/|["']))/.test(source) ||
        /from\s+["'][^"']*(?:route|task-server|work-source-application-server)[^"']*["']/.test(
          source
        )
      ) {
        violations.push(
          `${name}: the Azure work-sync orchestrator must remain server-only, observation-only, and independent from MCP, transport, Next.js, React, and UI composition.`
        );
      }
    }
    if (
      name !== "apps/app/src/lib/azure-devops-read-provider.ts" &&
      name !== "apps/app/src/lib/azure-devops-integration-service.ts" &&
      name !== "apps/app/src/lib/azure-devops-work-sync.ts" &&
      name !== "scripts/check-architecture.mjs" &&
      !/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(name) &&
      /["'][^"']*azure-devops-read-provider[^"']*["']/.test(source)
    ) {
      violations.push(
        `${name}: only the reviewed, default-off Azure Settings coordinator and scheduled work-sync orchestrator may import the read provider before runtime registry, capture, and live conformance ship.`
      );
    }
  }
}

const appVercelConfigPath = "apps/app/vercel.mjs";
for (const name of [appVercelConfigPath, "apps/web/vercel.json"]) {
  try {
    const app = name === appVercelConfigPath;
    const config = app ? appVercelConfig({}) : JSON.parse(await readFile(join(root, name), "utf8"));
    const schedules = Object.values(config.schedules ?? {});
    const configuredRegions = Array.isArray(config.regions) ? [...config.regions].sort() : [];
    if (
      configuredRegions.length !== reviewedVercelRegions.length ||
      configuredRegions.some((region, index) => region !== reviewedVercelRegions[index])
    ) {
      violations.push(
        `${name}: regions must remain iad1 so staged releases keep Functions beside the US-East database.`
      );
    }
    const deployments = config.git?.deploymentEnabled;
    if (
      deployments?.main !== true ||
      deployments?.["**"] !== false ||
      Object.keys(deployments).length !== 2
    ) {
      violations.push(
        `${name}: only main may trigger Git deployments so Vercel owns staged Production builds.`
      );
    }
    if (
      app &&
      ("crons" in config || schedules.some((schedule) => schedule.requestMethod !== "GET"))
    ) {
      violations.push(`${name}: use only named GET Schedules for the app's scheduled routes.`);
    }
    if (
      app &&
      !schedules.some(
        ({ path, schedule }) => path === "/api/cron/deliver-reminders" && schedule === "* * * * *"
      )
    ) {
      violations.push(
        `${name}: reminder delivery must retain its reviewed one-minute Production schedule.`
      );
    }
    if (
      app &&
      !schedules.some(
        ({ path, schedule }) =>
          path === "/api/cron/purge-external-draft-commands" && schedule === "35 * * * *"
      )
    ) {
      violations.push(
        `${name}: encrypted external-draft commands must retain their reviewed hourly cleanup schedule.`
      );
    }
    if (
      app &&
      !schedules.some(
        ({ path, schedule }) =>
          path === "/api/cron/purge-gmail-oauth-transactions" && schedule === "45 * * * *"
      )
    ) {
      violations.push(
        `${name}: expired Gmail OAuth transactions must retain their reviewed hourly cleanup schedule.`
      );
    }
    if (
      app &&
      !schedules.some(
        ({ path, schedule }) =>
          path === "/api/cron/purge-slack-oauth-transactions" && schedule === "50 * * * *"
      )
    ) {
      violations.push(
        `${name}: expired Slack OAuth transactions must retain their reviewed hourly cleanup schedule.`
      );
    }
    if (
      app &&
      !schedules.some(
        ({ path, schedule }) => path === "/api/cron/purge-sync-history" && schedule === "25 * * * *"
      )
    ) {
      violations.push(
        `${name}: sync history retention must retain its reviewed hourly schedule, or task_changes and sync receipts grow without bound.`
      );
    }
  } catch {
    violations.push(
      `${name}: must provide valid Vercel configuration for Production Git deployments.`
    );
  }
}

const productionReleaseWorkflowPath = ".github/workflows/release-production.yml";
try {
  const workflow = await readFile(join(root, productionReleaseWorkflowPath), "utf8");
  const requiredFragments = [
    "cancel-in-progress: false",
    "deployments: write",
    "status:",
    "workflow_dispatch:",
    "github.event.context == 'Vercel – uredan-app'",
    "github.event.context == 'Vercel – uredan-web'",
    "name: Classify production impact",
    "GH_TOKEN: ${{ github.token }}\n          GITHUB_TOKEN: ${{ github.token }}",
    "needs: prepare",
    "needs.prepare.outputs.head_sha",
    "filter=all",
    "git merge-base --is-ancestor",
    'select((.name == "Stage, verify, and promote both Vercel projects" or .name == "Verify and promote both staged Vercel projects")',
    "node scripts/ci-impact.mjs",
    "node scripts/vercel-production-status.mjs",
    "node scripts/check-environment-contract.mjs --hosted",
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
      `${productionReleaseWorkflowPath}: scheduled production releases are forbidden; release from exact-SHA Vercel status events.`
    );
  }
  if (/^\s*push:\s*$/m.test(workflow)) {
    violations.push(
      `${productionReleaseWorkflowPath}: direct push-triggered release jobs are forbidden; wait for staged Vercel Production builds.`
    );
  }

  const reconcileIndex = workflow.indexOf("--reconcile");
  const emergencyStopIndex = workflow.indexOf("PRODUCTION_MIGRATIONS_ENABLED");
  const environmentContractIndex = workflow.indexOf(
    "node scripts/check-environment-contract.mjs --hosted"
  );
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
  if (environmentContractIndex < 0 || environmentContractIndex > migrationIndex) {
    violations.push(
      `${productionReleaseWorkflowPath}: the hosted environment contract must be audited before any production migration.`
    );
  }
  if (workflow.match(/steps\.preflight\.outputs\.already_released != 'true'/g)?.length !== 6) {
    violations.push(
      `${productionReleaseWorkflowPath}: provenance, policy, environment contract, online index preparation, migration, and release must all skip a verified replay.`
    );
  }
  if (workflow.includes("db:prepare-source-link-transition")) {
    violations.push(
      `${productionReleaseWorkflowPath}: ADR 0042 source-link preparation requires a separately gated manual production operation after a clean live inventory.`
    );
  }
} catch {
  violations.push(`${productionReleaseWorkflowPath}: automatic production release is required.`);
}

const sourceLinkAuditWorkflowPath = ".github/workflows/audit-source-link-transition.yml";
const sourceLinkDatabasePackagePath = "packages/db/package.json";
try {
  const databasePackage = JSON.parse(
    await readFile(join(root, sourceLinkDatabasePackagePath), "utf8")
  );
  if (
    databasePackage.scripts?.["db:audit-source-link-transition"] !==
      "node scripts/audit-source-link-transition.mjs" ||
    databasePackage.scripts?.["db:prepare-source-link-transition"] !==
      "node scripts/prepare-source-link-transition.mjs"
  ) {
    violations.push(
      `${sourceLinkDatabasePackagePath}: source-link audit and preparation aliases must resolve to their separately reviewed entrypoints.`
    );
  }
} catch {
  violations.push(`${sourceLinkDatabasePackagePath}: source-link operator commands are required.`);
}

try {
  const workflow = await readFile(join(root, sourceLinkAuditWorkflowPath), "utf8");
  const expectedManualTrigger = [
    "name: Audit source-link transition",
    "",
    "on:",
    "  workflow_dispatch:",
    "",
    "permissions:"
  ].join("\n");
  const expectedSteps = [
    [
      "      - name: Check out the requested commit",
      "        uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4",
      "        with:",
      "          fetch-depth: 0"
    ].join("\n"),
    [
      "      - name: Require the exact current main commit",
      "        run: |",
      "          git fetch origin main",
      '          current_main_sha="$(git rev-parse origin/main)"',
      '          if [ "$GITHUB_SHA" != "$current_main_sha" ]; then',
      '            echo "::error::Dispatch this audit from the current main commit."',
      "            exit 1",
      "          fi",
      '          echo "Auditing current main commit $current_main_sha."'
    ].join("\n"),
    [
      "      - name: Install pnpm",
      "        uses: pnpm/action-setup@b906affcce14559ad1aafd4ab0e942779e9f58b1 # v4"
    ].join("\n"),
    [
      "      - name: Set up Node.js",
      "        uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4",
      "        with:",
      "          node-version: 22",
      "          cache: pnpm"
    ].join("\n"),
    [
      "      - name: Install dependencies",
      "        run: pnpm install --frozen-lockfile --prefer-offline"
    ].join("\n"),
    [
      "      - name: Reconfirm the exact current main commit",
      "        run: |",
      "          git fetch origin main",
      '          current_main_sha="$(git rev-parse origin/main)"',
      '          if [ "$GITHUB_SHA" != "$current_main_sha" ]; then',
      '            echo "::error::Main advanced before the production inventory started; dispatch it again."',
      "            exit 1",
      "          fi",
      '          echo "Running the production inventory for current main commit $current_main_sha."'
    ].join("\n"),
    [
      "      - name: Run aggregate read-only inventory",
      "        env:",
      "          DATABASE_URL_UNPOOLED: ${{ secrets.PRODUCTION_DATABASE_URL_UNPOOLED }}",
      "          UREDAN_MIGRATION_IDLE_TRANSACTION_TIMEOUT: 1min",
      "          UREDAN_MIGRATION_STATEMENT_TIMEOUT: 5min",
      "        run: >-",
      "          timeout --signal=TERM --kill-after=30s 10m",
      "          pnpm --filter @uredan/db db:audit-source-link-transition"
    ].join("\n"),
    [
      "      - name: Confirm main stayed current through the inventory",
      "        run: |",
      "          git fetch origin main",
      '          current_main_sha="$(git rev-parse origin/main)"',
      '          if [ "$GITHUB_SHA" != "$current_main_sha" ]; then',
      '            echo "::error::Main advanced during the production inventory; dispatch it again."',
      "            exit 1",
      "          fi",
      '          echo "Completed the production inventory for current main commit $current_main_sha."'
    ].join("\n")
  ];
  const stepStarts = [...workflow.matchAll(/^ {6}- /gm)].map(({ index }) => index);
  const actualSteps = stepStarts.map((start, index) =>
    workflow.slice(start, stepStarts[index + 1] ?? workflow.length).trimEnd()
  );
  const requiredFragments = [
    "workflow_dispatch:",
    "group: uredan-production",
    "cancel-in-progress: false",
    "if: github.ref == 'refs/heads/main'",
    "environment: production-database",
    "node-version: 22",
    "git rev-parse origin/main",
    "DATABASE_URL_UNPOOLED: ${{ secrets.PRODUCTION_DATABASE_URL_UNPOOLED }}",
    "db:audit-source-link-transition"
  ];
  for (const fragment of requiredFragments) {
    if (!workflow.includes(fragment)) {
      violations.push(
        `${sourceLinkAuditWorkflowPath}: missing read-only production audit invariant ${fragment}.`
      );
    }
  }
  if (!workflow.startsWith(expectedManualTrigger)) {
    violations.push(
      `${sourceLinkAuditWorkflowPath}: source-link production inventory must remain workflow_dispatch-only.`
    );
  }
  for (const forbidden of [
    /^\s*schedule:\s*$/m,
    /^\s*push:\s*$/m,
    /db:prepare-source-link-transition/,
    /db:migrate/,
    /release-production\.mjs/,
    /\bvercel\b/i
  ]) {
    if (forbidden.test(workflow)) {
      violations.push(
        `${sourceLinkAuditWorkflowPath}: the manual inventory workflow must remain read-only and production-current.`
      );
    }
  }
  if (workflow.match(/git rev-parse origin\/main/g)?.length !== 3) {
    violations.push(
      `${sourceLinkAuditWorkflowPath}: current main must be checked before dependency installation, immediately before the database audit, and after it completes.`
    );
  }
  if (
    workflow.match(/secrets\.PRODUCTION_DATABASE_URL_UNPOOLED/g)?.length !== 1 ||
    workflow.match(/db:audit-source-link-transition/g)?.length !== 1 ||
    JSON.stringify(actualSteps) !== JSON.stringify(expectedSteps)
  ) {
    violations.push(
      `${sourceLinkAuditWorkflowPath}: only the reviewed steps may run, and the production database secret must be scoped to the one exact aggregate audit command.`
    );
  }
} catch {
  violations.push(
    `${sourceLinkAuditWorkflowPath}: manual source-link inventory workflow is required.`
  );
}

const pullRequestWorkflowPath = ".github/workflows/ci.yml";
try {
  const workflow = await readFile(join(root, pullRequestWorkflowPath), "utf8");
  const requiredFragments = [
    "converted_to_draft",
    "cancel-in-progress: true",
    "name: Classify CI impact",
    "name: Quality and unit tests",
    "name: PostgreSQL and migration integration",
    "name: Browser and product validation",
    "name: Validate monorepo",
    "node scripts/verify-pr-metadata-ci.mjs",
    "needs.classify.result == 'skipped'",
    "needs.classify.result != 'skipped'",
    "needs: [classify, quality, database, product]",
    "pnpm format:changed",
    "node scripts/ci-impact.mjs",
    "name: Build affected products in CI",
    "pnpm build:products",
    "actions/cache@",
    "VITEST_CHANGED_BASE"
  ];
  for (const fragment of requiredFragments) {
    if (!workflow.includes(fragment)) {
      violations.push(
        `${pullRequestWorkflowPath}: missing cost-aware required-check invariant ${fragment}.`
      );
    }
  }
  const aggregateCondition = workflow
    .split("\n  validate:\n")[1]
    ?.match(/^ {4}if: >-\n((?: {6}.+\n)+)/m)?.[1]
    ?.replace(/\s+/g, " ")
    .trim();
  if (
    aggregateCondition !==
    "always() && (github.event_name != 'pull_request' || github.event.pull_request.draft == false)"
  ) {
    violations.push(
      `${pullRequestWorkflowPath}: metadata-only edits must run the required aggregator and verify existing CI proof instead of skipping it.`
    );
  }
  // Normal lightweight jobs use the cheaper runner; metadata waits may exceed its 15-minute limit.
  const expectedRunners = {
    classify: "ubuntu-slim",
    quality: "ubuntu-latest",
    database: "ubuntu-latest",
    product: "ubuntu-latest",
    validate: "${{ needs.classify.result == 'skipped' && 'ubuntu-latest' || 'ubuntu-slim' }}"
  };
  const actualRunners = Object.fromEntries(
    workflow
      .slice(workflow.indexOf("\njobs:\n"))
      .split(/^ {2}(?=[a-z][a-z0-9_-]*:\s*$)/m)
      .slice(1)
      .map((job) => [job.slice(0, job.indexOf(":")), job.match(/^ {4}runs-on:\s+(.+?)\s*$/m)?.[1]])
  );
  if (JSON.stringify(actualRunners) !== JSON.stringify(expectedRunners)) {
    violations.push(
      `${pullRequestWorkflowPath}: pull-request validation must retain one ubuntu-slim classifier, three standard-runner macro-lanes, and one required aggregator using ubuntu-slim normally and ubuntu-latest for bounded metadata waits.`
    );
  }
  if (workflow.match(/^\s*runs-on:\s+.+$/gm)?.length !== 5) {
    violations.push(
      `${pullRequestWorkflowPath}: pull-request validation must not add unreviewed runner jobs.`
    );
  }
  if (workflow.match(/^\s*uses:\s+actions\/cache@/gm)?.length !== 2) {
    violations.push(
      `${pullRequestWorkflowPath}: only the quality and product lanes may persist reusable Turbo caches.`
    );
  }
  if (
    workflow.match(/^\s*image:\s+(?:public\.ecr\.aws\/docker\/library\/)?postgres:/gm)?.length !== 1
  ) {
    violations.push(
      `${pullRequestWorkflowPath}: PostgreSQL must remain isolated to one uncached integration lane.`
    );
  }
} catch {
  violations.push(`${pullRequestWorkflowPath}: pull-request validation workflow is required.`);
}

try {
  const appPackage = JSON.parse(await readFile(join(root, "apps/app/package.json"), "utf8"));
  const smokeCommand = appPackage.scripts?.["test:e2e:smoke"] ?? "";
  const performanceCommand = appPackage.scripts?.["test:e2e:performance"] ?? "";
  if (smokeCommand.includes("keeps dense-list pointer dragging")) {
    violations.push(
      "apps/app/package.json: shared-runner smoke must exclude the hardware-sensitive dense-drag timing probe."
    );
  }
  if (!performanceCommand.includes("keeps dense-list pointer dragging")) {
    violations.push(
      "apps/app/package.json: dense-drag timing coverage must remain directly runnable and part of the full browser matrix."
    );
  }
} catch {
  violations.push("apps/app/package.json: browser validation scripts are required.");
}

const fullCiWorkflowPath = ".github/workflows/ci-full.yml";
try {
  const workflow = await readFile(join(root, fullCiWorkflowPath), "utf8");
  for (const fragment of [
    "workflow_dispatch:",
    'UREDAN_E2E_VIDEO: "off"',
    "pnpm test:e2e --retries=1"
  ]) {
    if (!workflow.includes(fragment)) {
      violations.push(
        `${fullCiWorkflowPath}: missing manual browser-matrix invariant ${fragment}.`
      );
    }
  }
  if (/^\s*schedule:\s*$/m.test(workflow)) {
    violations.push(
      `${fullCiWorkflowPath}: the unstable full browser matrix must remain manual until separately reviewed.`
    );
  }
} catch {
  violations.push(`${fullCiWorkflowPath}: manual full browser workflow is required.`);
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
