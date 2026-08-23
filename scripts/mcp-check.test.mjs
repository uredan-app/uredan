import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";

import { runMcpChecks } from "./mcp-check.mjs";

const temporaryRoots = [];
const originalRegistry = JSON.parse(
  await readFile(
    new URL("../packages/application/src/capability-registry.json", import.meta.url),
    "utf8"
  )
);
const originalLegacyServiceMethods = [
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
];

function legacyServiceSource(additionalMethods = []) {
  return `export interface UredanApplicationService {\n${[
    ...originalLegacyServiceMethods,
    ...additionalMethods
  ]
    .map((method) => `  ${method}(): unknown;`)
    .join("\n")}\n}\n`;
}

async function fixture(overrides = {}) {
  const root = await mkdtemp(join(tmpdir(), "uredan-mcp-check-"));
  temporaryRoots.push(root);
  const adapter = "apps/app/src/app/api/tasks/route.ts";
  const registry = structuredClone(originalRegistry);
  if (overrides.capability) Object.assign(registry.capabilities[0], overrides.capability);
  if (overrides.additionalCapability) registry.capabilities.push(overrides.additionalCapability);
  if (overrides.registry) Object.assign(registry, overrides.registry);

  await mkdir(join(root, "packages/application/src"), { recursive: true });
  await mkdir(join(root, "packages/mcp/src"), { recursive: true });
  await mkdir(join(root, "apps/web/src"), { recursive: true });
  await writeFile(
    join(root, "packages/application/src/capability-registry.json"),
    JSON.stringify(registry)
  );
  await writeFile(
    join(root, "packages/application/src/service.ts"),
    overrides.legacyServiceSource ?? legacyServiceSource(overrides.additionalServiceMethods)
  );
  await writeFile(
    join(root, "packages/mcp/src/index.ts"),
    overrides.mcpSource ??
      'import { capabilityRegistry } from "@uredan/application";\nexport { capabilityRegistry };\n'
  );
  for (const adapterPath of new Set(
    registry.capabilities.map((capability) => capability.browser?.adapter).filter(Boolean)
  )) {
    await mkdir(dirname(join(root, adapterPath)), { recursive: true });
    await writeFile(
      join(root, adapterPath),
      'import { createApplicationService } from "@uredan/application";\nexport const service = createApplicationService;\n'
    );
  }
  if (overrides.adapterSource) await writeFile(join(root, adapter), overrides.adapterSource);
  if (overrides.clientSource) {
    await mkdir(join(root, "apps/app/src/components"), { recursive: true });
    await writeFile(join(root, "apps/app/src/components/client.tsx"), overrides.clientSource);
  }
  return root;
}

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true })));
});

describe("MCP architecture checks", () => {
  it("accepts a registered browser and generated MCP mapping", async () => {
    const root = await fixture();
    await expect(runMcpChecks(root)).resolves.toEqual([]);
  });

  it("rejects a new task capability in the frozen original registry", async () => {
    const root = await fixture({
      additionalCapability: {
        ...structuredClone(originalRegistry.capabilities[0]),
        id: "tasks.schedule",
        useCase: "scheduleTask",
        mcp: {
          ...structuredClone(originalRegistry.capabilities[0].mcp),
          tool: "tasks_schedule"
        }
      }
    });
    const violations = await runMcpChecks(root);
    expect(violations).toContain(
      "tasks.schedule: new task capabilities belong in capability-manifest.json; the original v1 registry is frozen."
    );
    expect(violations).toContain(
      "packages/application/src/capability-registry.json: original v1 registry contracts changed; add new or materially changed capabilities to capability-manifest.json instead."
    );
  });

  it("rejects changes to an original v1 registry contract", async () => {
    const root = await fixture({
      capability: {
        mcp: {
          ...structuredClone(originalRegistry.capabilities[0].mcp),
          scope: "tasks:write"
        }
      }
    });
    expect(await runMcpChecks(root)).toContain(
      "packages/application/src/capability-registry.json: original v1 registry contracts changed; add new or materially changed capabilities to capability-manifest.json instead."
    );
  });

  it("rejects removal of an original v1 registry contract", async () => {
    const root = await fixture({
      registry: { capabilities: structuredClone(originalRegistry.capabilities.slice(1)) }
    });
    expect(await runMcpChecks(root)).toContain(
      "packages/application/src/capability-registry.json: original v1 registry contracts changed; add new or materially changed capabilities to capability-manifest.json instead."
    );
  });

  it("rejects a new method on the original application service", async () => {
    const root = await fixture({ additionalServiceMethods: ["scheduleTask"] });
    expect(await runMcpChecks(root)).toContain(
      "packages/application/src/service.ts: original UredanApplicationService methods are frozen (unexpected method(s): scheduleTask); add new task capabilities through capability-manifest.json and TaskApplication."
    );
  });

  it("rejects an unstable or missing tool schema version", async () => {
    const root = await fixture({
      capability: {
        mcp: { tool: "tasks_list", scope: "tasks:read" }
      }
    });
    expect(await runMcpChecks(root)).toContain(
      "tasks.list: MCP schemaVersion must be a positive integer so contract changes are explicit."
    );
  });

  it("rejects a registered transport that imports repositories", async () => {
    const root = await fixture({
      adapterSource: 'import { createTaskRepository } from "@uredan/db";\n'
    });
    expect(await runMcpChecks(root)).toContain(
      "apps/app/src/app/api/tasks/route.ts: registered browser adapters must call @uredan/application, not repositories."
    );
  });

  it("rejects MCP registration that does not consume the registry", async () => {
    const root = await fixture({
      mcpSource: 'export const tools = ["tasks_list"];\n'
    });
    expect(await runMcpChecks(root)).toContain(
      "packages/mcp: generated tool registration must consume the @uredan/application capability registry."
    );
  });

  it("rejects client imports of server-only packages", async () => {
    const root = await fixture({
      clientSource:
        '"use client";\nimport { createApplicationService } from "@uredan/application";\n'
    });
    expect(await runMcpChecks(root)).toContain(
      "apps/app/src/components/client.tsx: client modules must not import server-only product packages."
    );
  });

  it("allows the exact client-safe authentication entrypoint", async () => {
    const root = await fixture({
      clientSource: '"use client";\nimport { getAuthClient } from "@uredan/auth/client";\n'
    });
    await expect(runMcpChecks(root)).resolves.toEqual([]);
  });

  it("continues to reject server authentication imports from client modules", async () => {
    const root = await fixture({
      clientSource: '"use client";\nimport { deleteCurrentAuthUser } from "@uredan/auth/server";\n'
    });
    expect(await runMcpChecks(root)).toContain(
      "apps/app/src/components/client.tsx: client modules must not import server-only product packages."
    );
  });
});
