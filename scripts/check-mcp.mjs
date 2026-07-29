import { readFile, readdir, stat } from "node:fs/promises";
import { extname, join, relative, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const allowedExemptionCategories = new Set([
  "presentation",
  "sign-in",
  "billing",
  "account-administration",
  "internal-operations"
]);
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
const applicationForbiddenImports = new Set([
  "@modelcontextprotocol/sdk",
  "@uredan/auth",
  "@uredan/billing",
  "@uredan/db",
  "@workos-inc/node",
  "mcp-handler",
  "next"
]);
const mcpForbiddenImports = new Set(["@uredan/auth", "@uredan/billing", "@uredan/db", "next"]);

function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringField(value, field) {
  return isObject(value) && typeof value[field] === "string" ? value[field] : undefined;
}

function importSpecifiers(source) {
  const specifiers = [];
  const patterns = [
    /(?:from|import)\s*["']([^"']+)["']/g,
    /import\s*\(\s*["']([^"']+)["']\s*\)/g,
    /require\s*\(\s*["']([^"']+)["']\s*\)/g
  ];

  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      if (match[1]) specifiers.push(match[1]);
    }
  }

  return specifiers;
}

function matchesPackage(specifier, packageName) {
  return specifier === packageName || specifier.startsWith(`${packageName}/`);
}

async function pathExists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function walk(directory) {
  if (!(await pathExists(directory))) return [];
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

export function validateCapabilityManifest(manifest) {
  const violations = [];

  if (!isObject(manifest) || manifest.version !== 1 || !Array.isArray(manifest.capabilities)) {
    return ["packages/application/src/capability-manifest.json: expected a version 1 manifest."];
  }

  const capabilityIds = new Set();
  const mcpTools = new Set();

  for (const [index, capability] of manifest.capabilities.entries()) {
    const prefix = `capabilities[${index}]`;
    if (!isObject(capability)) {
      violations.push(`${prefix}: expected an object.`);
      continue;
    }

    const id = stringField(capability, "id");
    const application = stringField(capability, "application");
    const mode = stringField(capability, "mode");
    const authentication = stringField(capability, "authentication");
    const data = stringField(capability, "data");
    const inputSchema = stringField(capability, "inputSchema");
    const outputSchema = stringField(capability, "outputSchema");

    if (!id || !/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/.test(id)) {
      violations.push(`${prefix}: id must be a stable dotted capability identifier.`);
    } else if (capabilityIds.has(id)) {
      violations.push(`${prefix}: duplicate capability id ${id}.`);
    } else {
      capabilityIds.add(id);
    }
    if (id && application !== id) {
      violations.push(`${prefix}: application use case must be ${id}.`);
    }

    if (!["read", "write", "delete"].includes(mode)) {
      violations.push(`${prefix}: mode must be read, write, or delete.`);
    }
    if (!["required", "none"].includes(authentication)) {
      violations.push(`${prefix}: authentication must be required or none.`);
    }
    if (!["user", "public", "none"].includes(data)) {
      violations.push(`${prefix}: data must be user, public, or none.`);
    }
    const escapedId = id?.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (id && !new RegExp(`^${escapedId}\\.input\\.v[1-9][0-9]*$`).test(inputSchema ?? "")) {
      violations.push(`${prefix}: inputSchema must be versioned as ${id}.input.vN.`);
    }
    if (id && !new RegExp(`^${escapedId}\\.output\\.v[1-9][0-9]*$`).test(outputSchema ?? "")) {
      violations.push(`${prefix}: outputSchema must be versioned as ${id}.output.vN.`);
    }

    const browser = capability.browser;
    if (!isObject(browser)) {
      violations.push(`${prefix}: every product capability needs a browser mapping.`);
    } else if (
      !["route", "component"].includes(stringField(browser, "kind")) ||
      !stringField(browser, "entrypoint") ||
      !stringField(browser, "operation")
    ) {
      violations.push(`${prefix}: browser mapping is incomplete.`);
    }

    const mcp = capability.mcp;
    const exemption = capability.exemption;
    const parityRequired = authentication === "required" && data === "user";

    if (isObject(mcp) && isObject(exemption)) {
      violations.push(`${prefix}: a capability cannot have both MCP mapping and exemption.`);
    }
    if (parityRequired && !isObject(mcp) && !isObject(exemption)) {
      violations.push(`${prefix}: authenticated user capability needs MCP mapping or exemption.`);
    }

    if (isObject(mcp)) {
      const tool = stringField(mcp, "tool");
      const scope = stringField(mcp, "scope");
      if (!tool || !/^[a-z][a-z0-9_]*$/.test(tool)) {
        violations.push(`${prefix}: MCP tool name is invalid.`);
      } else if (mcpTools.has(tool)) {
        violations.push(`${prefix}: duplicate MCP tool ${tool}.`);
      } else {
        mcpTools.add(tool);
      }

      const expectedScopeSuffix = mode === "delete" ? "delete" : mode;
      if (
        !scope ||
        !/^[a-z][a-z0-9_-]*:(read|write|delete)$/.test(scope) ||
        !scope.endsWith(`:${expectedScopeSuffix}`)
      ) {
        violations.push(`${prefix}: MCP scope must match the capability mutation mode.`);
      }
    }

    if (isObject(exemption)) {
      const category = stringField(exemption, "category");
      const adr = stringField(exemption, "adr");
      const reason = stringField(exemption, "reason");
      if (!category || !allowedExemptionCategories.has(category)) {
        violations.push(`${prefix}: MCP exemption category is not allowed.`);
      }
      if (!adr || !/^docs\/adr\/\d{4}[-a-z0-9]*\.md(?:#[-a-z0-9]+)?$/.test(adr)) {
        violations.push(`${prefix}: MCP exemption must link an ADR.`);
      }
      if (!reason) violations.push(`${prefix}: MCP exemption needs a reason.`);
    }
  }

  return violations;
}

async function validateBrowserEntrypoints(root, manifest) {
  const violations = [];

  for (const capability of manifest.capabilities ?? []) {
    const entrypoint = capability?.browser?.entrypoint;
    if (typeof entrypoint !== "string") continue;
    const resolved = resolve(root, entrypoint);
    if (!resolved.startsWith(`${resolve(root)}/`) || !(await pathExists(resolved))) {
      violations.push(
        `${capability.id ?? "unknown"}: browser entrypoint ${entrypoint} is missing.`
      );
    }
  }

  return violations;
}

async function validateApplicationBoundary(root) {
  const violations = [];
  const packagePath = join(root, "packages/application/package.json");

  try {
    const packageJson = JSON.parse(await readFile(packagePath, "utf8"));
    if (packageJson.name !== "@uredan/application" || packageJson.uredan?.serverOnly !== true) {
      violations.push(
        "packages/application/package.json: @uredan/application must declare uredan.serverOnly."
      );
    }
  } catch {
    violations.push(
      "packages/application/package.json: server-only application package is required."
    );
  }

  for (const path of await walk(join(root, "packages/application/src"))) {
    if (!codeExtensions.has(extname(path))) continue;
    const source = await readFile(path, "utf8");
    for (const specifier of importSpecifiers(source)) {
      for (const forbidden of applicationForbiddenImports) {
        if (matchesPackage(specifier, forbidden)) {
          violations.push(
            `${relative(root, path)}: @uredan/application cannot import ${specifier}; inject a port.`
          );
        }
      }
      if (specifier.startsWith("apps/") || specifier.includes("/apps/")) {
        violations.push(
          `${relative(root, path)}: @uredan/application cannot import application source.`
        );
      }
    }
  }

  const consumerFiles = await walk(root);
  for (const path of consumerFiles) {
    if (!codeExtensions.has(extname(path))) continue;
    const name = relative(root, path);
    const source = await readFile(path, "utf8");
    const importsApplication = importSpecifiers(source).some((specifier) =>
      matchesPackage(specifier, "@uredan/application")
    );
    if (!importsApplication) continue;

    const forbiddenConsumer =
      name.startsWith("apps/web/") ||
      name.startsWith("packages/brand/") ||
      name.startsWith("packages/ui/") ||
      /^\s*["']use client["'];/m.test(source);
    if (forbiddenConsumer) {
      violations.push(`${name}: server-only @uredan/application cannot enter a client bundle.`);
    }
  }

  return violations;
}

async function validateMcpBoundary(root) {
  const violations = [];
  const packagePath = join(root, "packages/mcp/package.json");

  try {
    const packageJson = JSON.parse(await readFile(packagePath, "utf8"));
    if (packageJson.name !== "@uredan/mcp" || packageJson.uredan?.serverOnly !== true) {
      violations.push("packages/mcp/package.json: @uredan/mcp must declare uredan.serverOnly.");
    }
    if (
      packageJson.dependencies?.["@modelcontextprotocol/sdk"] !== "1.29.0" ||
      packageJson.dependencies?.["mcp-handler"] !== "1.1.0"
    ) {
      violations.push("packages/mcp/package.json: pin MCP SDK 1.29.0 and mcp-handler 1.1.0.");
    }
  } catch {
    violations.push("packages/mcp/package.json: server-only MCP transport package is required.");
  }

  for (const path of await walk(join(root, "packages/mcp/src"))) {
    if (!codeExtensions.has(extname(path))) continue;
    const source = await readFile(path, "utf8");
    for (const specifier of importSpecifiers(source)) {
      for (const forbidden of mcpForbiddenImports) {
        if (matchesPackage(specifier, forbidden)) {
          violations.push(
            `${relative(root, path)}: @uredan/mcp cannot import ${specifier}; compose it in apps/app.`
          );
        }
      }
      if (specifier.startsWith("apps/") || specifier.includes("/apps/")) {
        violations.push(`${relative(root, path)}: @uredan/mcp cannot import application source.`);
      }
    }
  }

  for (const path of await walk(root)) {
    if (!codeExtensions.has(extname(path))) continue;
    const name = relative(root, path);
    const source = await readFile(path, "utf8");
    const importsMcp = importSpecifiers(source).some((specifier) =>
      matchesPackage(specifier, "@uredan/mcp")
    );
    if (!importsMcp) continue;

    const forbiddenConsumer =
      name.startsWith("apps/web/") ||
      name.startsWith("packages/application/") ||
      name.startsWith("packages/brand/") ||
      name.startsWith("packages/ui/") ||
      /^\s*["']use client["'];/m.test(source);
    if (forbiddenConsumer) {
      violations.push(`${name}: server-only @uredan/mcp cannot enter this dependency boundary.`);
    }
  }

  return violations;
}

export async function runMcpChecks(root = process.cwd()) {
  const manifestPath = join(root, "packages/application/src/capability-manifest.json");
  const violations = [];
  let manifest;

  try {
    manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch {
    return ["packages/application/src/capability-manifest.json: valid JSON is required."];
  }

  violations.push(...validateCapabilityManifest(manifest));
  violations.push(...(await validateBrowserEntrypoints(root, manifest)));
  violations.push(...(await validateApplicationBoundary(root)));
  violations.push(...(await validateMcpBoundary(root)));

  return violations;
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : undefined;
if (import.meta.url === invokedPath) {
  const violations = await runMcpChecks();
  if (violations.length > 0) {
    console.error(violations.join("\n"));
    process.exit(1);
  }

  console.log(
    "MCP checks passed: capability parity mappings and server-only application/MCP boundaries are valid."
  );
}
