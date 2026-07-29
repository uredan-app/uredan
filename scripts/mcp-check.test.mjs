import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";

import { runMcpChecks } from "./mcp-check.mjs";

const temporaryRoots = [];

async function fixture(overrides = {}) {
  const root = await mkdtemp(join(tmpdir(), "uredan-mcp-check-"));
  temporaryRoots.push(root);
  const adapter = "apps/app/src/app/api/tasks/route.ts";
  const registry = {
    registryVersion: 1,
    capabilities: [
      {
        id: "tasks.list",
        useCase: "listTasks",
        browser: { adapter },
        mcp: { tool: "tasks_list", scope: "tasks:read", schemaVersion: 1 },
        exemption: null,
        ...overrides.capability
      }
    ],
    ...overrides.registry
  };

  await mkdir(join(root, "packages/application/src"), { recursive: true });
  await mkdir(join(root, "packages/mcp/src"), { recursive: true });
  await mkdir(join(root, "apps/app/src/app/api/tasks"), { recursive: true });
  await mkdir(join(root, "apps/web/src"), { recursive: true });
  await writeFile(
    join(root, "packages/application/src/capability-registry.json"),
    JSON.stringify(registry)
  );
  await writeFile(
    join(root, "packages/mcp/src/index.ts"),
    overrides.mcpSource ??
      'import { capabilityRegistry } from "@uredan/application";\nexport { capabilityRegistry };\n'
  );
  await writeFile(
    join(root, adapter),
    overrides.adapterSource ??
      'import { createApplicationService } from "@uredan/application";\nexport const service = createApplicationService;\n'
  );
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

  it.each(["tasks.set_completion", "tasks.set-completion"])(
    "accepts stable separated segments in dotted capability ID %s",
    async (id) => {
      const root = await fixture({
        capability: { id }
      });
      await expect(runMcpChecks(root)).resolves.toEqual([]);
    }
  );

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
