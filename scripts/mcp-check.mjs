import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

const codeExtensions = new Set([".js", ".jsx", ".mjs", ".ts", ".tsx"]);
const ignoredDirectories = new Set([
  ".git",
  ".next",
  ".turbo",
  "coverage",
  "dist",
  "node_modules",
  "playwright-report",
  "storybook-static",
  "test-results"
]);
const allowedExemptions = new Set([
  "presentation",
  "authentication",
  "billing",
  "account-administration",
  "internal-operation"
]);
const forbiddenServerPackages = [
  "@uredan/application",
  "@uredan/mcp",
  "@uredan/db",
  "@uredan/auth",
  "@uredan/billing"
];
const allowedClientImports = new Set(["@uredan/auth/client"]);
// Keep these independent from the registry and TypeScript declarations so coordinated edits cannot
// accidentally widen the original-v1 surface. See ADR 0012 and the lifecycle contract.
const originalCapabilityRegistryHash =
  "bde6e0fc8be646c19bcda4a36d1b4de72820985115efc7915699598019744d5b";
const originalTaskCapabilityIds = new Set([
  "tasks.list",
  "tasks.get",
  "tasks.create",
  "tasks.update",
  "tasks.set_completion",
  "tasks.move",
  "tasks.reorder",
  "tasks.delete"
]);
const originalLegacyServiceMethods = new Set([
  "listTasks",
  "getTask",
  "createTask",
  "updateTask",
  "updateTaskAtomically",
  "setTaskCompleted",
  "moveTask",
  "reorderTask",
  "deleteTask",
  "getPreferences",
  "updatePreferences",
  "getWeeklyReviewStatus",
  "completeWeeklyReview",
  "execute"
]);

async function walk(directory) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }

  const files = [];
  for (const entry of entries) {
    if (ignoredDirectories.has(entry.name)) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(path)));
    else files.push(path);
  }
  return files;
}

function hasForbiddenImport(source, packages, allowedImports = new Set()) {
  return packages.some((name) => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const imports = source.matchAll(
      new RegExp(
        `(?:from\\s+|import\\s*\\(|require\\s*\\()\\s*["'](${escaped}(?:/[^"']*)?)["']`,
        "g"
      )
    );
    return [...imports].some((match) => !allowedImports.has(match[1]));
  });
}

function hasRepositoryImport(source) {
  return (
    hasForbiddenImport(source, ["@uredan/db"]) ||
    /(?:from\s+|import\s*\()\s*["'][^"']*(?:\/repositories(?:\/|["'])|packages\/db)/.test(source)
  );
}

function canonicalJson(value) {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonicalJson(value[key])])
    );
  }
  return value;
}

function validateOriginalRegistry(registry, violations) {
  const registryHash = createHash("sha256")
    .update(JSON.stringify(canonicalJson(registry)))
    .digest("hex");
  if (registryHash !== originalCapabilityRegistryHash) {
    violations.push(
      "packages/application/src/capability-registry.json: original v1 registry contracts changed; add new or materially changed capabilities to capability-manifest.json instead."
    );
  }
}

async function validateOriginalService(root, violations) {
  const servicePath = join(root, "packages", "application", "src", "service.ts");
  let source;
  try {
    source = await readFile(servicePath, "utf8");
  } catch {
    violations.push(
      "packages/application/src/service.ts: the original UredanApplicationService compatibility surface is required."
    );
    return;
  }

  const declaration = source.match(
    /export\s+interface\s+UredanApplicationService\s*\{([\s\S]*?)^\}/m
  );
  if (!declaration) {
    violations.push(
      "packages/application/src/service.ts: UredanApplicationService must remain an explicit compatibility interface."
    );
    return;
  }

  const methods = new Set(
    [...declaration[1].matchAll(/^\s{2}([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:<[^>{}]*>)?\s*\(/gm)].map(
      (match) => match[1]
    )
  );
  const missing = [...originalLegacyServiceMethods].filter((method) => !methods.has(method));
  const unexpected = [...methods].filter((method) => !originalLegacyServiceMethods.has(method));
  if (missing.length > 0 || unexpected.length > 0) {
    const details = [
      missing.length > 0 ? `missing method(s): ${missing.join(", ")}` : null,
      unexpected.length > 0 ? `unexpected method(s): ${unexpected.join(", ")}` : null
    ]
      .filter(Boolean)
      .join("; ");
    violations.push(
      `packages/application/src/service.ts: original UredanApplicationService methods are frozen (${details}); add new task capabilities through capability-manifest.json and TaskApplication.`
    );
  }
}

function normalizedRegistry(registry, violations) {
  if (registry?.registryVersion !== 1) {
    violations.push(
      "packages/application/src/capability-registry.json: registryVersion must remain the explicit integer 1."
    );
  }
  if (!Array.isArray(registry?.capabilities) || registry.capabilities.length === 0) {
    violations.push(
      "packages/application/src/capability-registry.json: capabilities must be a non-empty array."
    );
    return [];
  }
  return registry.capabilities;
}

function validateCapabilityRegistry(registry, violations) {
  const capabilities = normalizedRegistry(registry, violations);
  const capabilityIds = new Set();
  const toolNames = new Set();

  for (const [index, capability] of capabilities.entries()) {
    const label =
      typeof capability?.id === "string" && capability.id
        ? capability.id
        : `capabilities[${index}]`;

    if (!/^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*(?:(?:-|_)[a-z0-9]+)*)+$/.test(capability?.id ?? "")) {
      violations.push(`${label}: capability ID must be stable dotted lower-case syntax.`);
    } else if (capabilityIds.has(capability.id)) {
      violations.push(`${label}: duplicate capability ID.`);
    } else {
      capabilityIds.add(capability.id);
    }

    if (
      typeof capability?.id === "string" &&
      capability.id.startsWith("tasks.") &&
      !originalTaskCapabilityIds.has(capability.id)
    ) {
      violations.push(
        `${label}: new task capabilities belong in capability-manifest.json; the original v1 registry is frozen.`
      );
    }

    if (typeof capability?.useCase !== "string" || capability.useCase.trim().length === 0) {
      violations.push(`${label}: application useCase is required.`);
    }
    if (
      typeof capability?.browser?.adapter !== "string" ||
      capability.browser.adapter.trim().length === 0
    ) {
      violations.push(`${label}: browser.adapter is required.`);
    }

    const hasMcp = capability?.mcp !== null && capability?.mcp !== undefined;
    const hasExemption = capability?.exemption !== null && capability?.exemption !== undefined;
    if (hasMcp === hasExemption) {
      violations.push(`${label}: declare exactly one MCP mapping or allowed exemption.`);
      continue;
    }

    if (hasMcp) {
      if (!/^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/.test(capability.mcp?.tool ?? "")) {
        violations.push(`${label}: MCP tool must use stable snake_case syntax.`);
      } else if (toolNames.has(capability.mcp.tool)) {
        violations.push(`${label}: duplicate MCP tool ${capability.mcp.tool}.`);
      } else {
        toolNames.add(capability.mcp.tool);
      }
      if (!/^[a-z][a-z0-9-]*:(?:read|write|delete)$/.test(capability.mcp?.scope ?? "")) {
        violations.push(`${label}: MCP scope must be an explicit read, write, or delete scope.`);
      }
      if (!Number.isInteger(capability.mcp?.schemaVersion) || capability.mcp.schemaVersion < 1) {
        violations.push(
          `${label}: MCP schemaVersion must be a positive integer so contract changes are explicit.`
        );
      }
    } else {
      if (!allowedExemptions.has(capability.exemption?.category)) {
        violations.push(
          `${label}: exemption category must be one of ${[...allowedExemptions].join(", ")}.`
        );
      }
      if (
        typeof capability.exemption?.reason !== "string" ||
        capability.exemption.reason.trim().length < 12
      ) {
        violations.push(`${label}: exemption requires a narrow recorded reason.`);
      }
    }
  }

  return capabilities;
}

export async function runMcpChecks(root = process.cwd()) {
  const violations = [];
  const registryPath = join(root, "packages", "application", "src", "capability-registry.json");
  let registry = null;

  try {
    registry = JSON.parse(await readFile(registryPath, "utf8"));
  } catch (error) {
    violations.push(
      `packages/application/src/capability-registry.json: ${
        error instanceof SyntaxError ? "must contain valid JSON" : "canonical registry is required"
      }.`
    );
  }

  if (registry) validateOriginalRegistry(registry, violations);
  const capabilities = registry ? validateCapabilityRegistry(registry, violations) : [];
  await validateOriginalService(root, violations);

  for (const capability of capabilities) {
    const adapter = capability?.browser?.adapter;
    if (typeof adapter !== "string" || adapter.length === 0) continue;
    const adapterPath = join(root, adapter);
    try {
      const source = await readFile(adapterPath, "utf8");
      if (hasRepositoryImport(source)) {
        violations.push(
          `${adapter}: registered browser adapters must call @uredan/application, not repositories.`
        );
      }
      if (!source.includes("@uredan/application")) {
        violations.push(
          `${adapter}: registered browser adapter must import the canonical @uredan/application boundary.`
        );
      }
    } catch {
      violations.push(`${capability.id}: registered browser adapter ${adapter} does not exist.`);
    }
  }

  const mcpFiles = (await walk(join(root, "packages", "mcp"))).filter((path) =>
    codeExtensions.has(extname(path))
  );
  const routeFiles = (await walk(join(root, "apps", "app", "src", "app", "mcp"))).filter((path) =>
    codeExtensions.has(extname(path))
  );
  for (const path of [...mcpFiles, ...routeFiles]) {
    const source = await readFile(path, "utf8");
    if (hasRepositoryImport(source)) {
      violations.push(
        `${relative(root, path)}: MCP protocol and route code must not import repositories.`
      );
    }
  }

  const mcpSources = await Promise.all(mcpFiles.map((path) => readFile(path, "utf8")));
  if (
    !mcpSources.some(
      (source) =>
        source.includes("@uredan/application") &&
        /capabilit(?:y|ies|yRegistry|yDefinitions)/i.test(source)
    )
  ) {
    violations.push(
      "packages/mcp: generated tool registration must consume the @uredan/application capability registry."
    );
  }

  const webFiles = (await walk(join(root, "apps", "web"))).filter((path) =>
    codeExtensions.has(extname(path))
  );
  for (const path of webFiles) {
    const source = await readFile(path, "utf8");
    if (hasForbiddenImport(source, forbiddenServerPackages)) {
      violations.push(
        `${relative(root, path)}: the public website must not import server-only product packages.`
      );
    }
  }

  const clientRoots = [
    join(root, "apps"),
    join(root, "packages", "ui"),
    join(root, "packages", "brand")
  ];
  const clientFiles = (await Promise.all(clientRoots.map((directory) => walk(directory))))
    .flat()
    .filter((path) => [".js", ".jsx", ".ts", ".tsx"].includes(extname(path)));
  for (const path of clientFiles) {
    const source = await readFile(path, "utf8");
    if (
      /^\s*["']use client["'];/.test(source) &&
      hasForbiddenImport(source, forbiddenServerPackages, allowedClientImports)
    ) {
      violations.push(
        `${relative(root, path)}: client modules must not import server-only product packages.`
      );
    }
  }

  return violations;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : null;
if (invokedPath === fileURLToPath(import.meta.url)) {
  const violations = await runMcpChecks();
  if (violations.length > 0) {
    console.error(violations.join("\n"));
    process.exitCode = 1;
  } else {
    console.log(
      "MCP checks passed: frozen v1 contracts, capability parity, schema versions, generated registration, and server-only boundaries are valid."
    );
  }
}
