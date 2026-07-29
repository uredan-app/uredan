import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { runMcpChecks, validateCapabilityManifest } from "./check-mcp.mjs";

async function currentManifest() {
  return JSON.parse(
    await readFile(join(process.cwd(), "packages/application/src/capability-manifest.json"), "utf8")
  );
}

describe("MCP architecture checks", () => {
  it("accepts the repository capability registry and server-only boundary", async () => {
    await expect(runMcpChecks()).resolves.toEqual([]);
  });

  it("rejects a missing MCP mapping without an accepted exemption", async () => {
    const manifest = await currentManifest();
    manifest.capabilities[0].mcp = null;

    expect(validateCapabilityManifest(manifest)).toContain(
      "capabilities[0]: authenticated user capability needs MCP mapping or exemption."
    );
  });

  it("rejects duplicate tool names and schema identity drift", async () => {
    const manifest = await currentManifest();
    manifest.capabilities[1].mcp.tool = manifest.capabilities[0].mcp.tool;
    manifest.capabilities[1].inputSchema = "tasks.other.input.v1";
    manifest.capabilities[1].application = "tasks.other";

    expect(validateCapabilityManifest(manifest)).toEqual(
      expect.arrayContaining([
        "capabilities[1]: application use case must be tasks.query.",
        "capabilities[1]: inputSchema must be versioned as tasks.query.input.vN.",
        "capabilities[1]: duplicate MCP tool tasks_list_v2."
      ])
    );
  });

  it("allows only narrow, ADR-backed parity exemptions", async () => {
    const manifest = await currentManifest();
    manifest.capabilities[0].mcp = null;
    manifest.capabilities[0].exemption = {
      category: "convenience",
      adr: "issue-34",
      reason: ""
    };

    expect(validateCapabilityManifest(manifest)).toEqual(
      expect.arrayContaining([
        "capabilities[0]: MCP exemption category is not allowed.",
        "capabilities[0]: MCP exemption must link an ADR.",
        "capabilities[0]: MCP exemption needs a reason."
      ])
    );
  });

  it("requires advanced task workflows to expose browser and MCP mappings", async () => {
    const manifest = await currentManifest();
    const advancedIds = [
      "recurrence.get",
      "recurrence.create",
      "recurrence.apply",
      "reminders.get",
      "reminders.set",
      "reminders.cancel",
      "checklists.get",
      "checklists.apply",
      "labels.list",
      "labels.get_for_task",
      "labels.apply",
      "labels.assign",
      "saved_views.list",
      "saved_views.apply",
      "imports.preview",
      "imports.commit",
      "imports.status",
      "imports.cancel",
      "imports.rollback"
    ];
    const capabilities = new Map(
      manifest.capabilities.map((capability) => [capability.id, capability])
    );

    for (const id of advancedIds) {
      expect(capabilities.get(id), id).toEqual(
        expect.objectContaining({
          application: id,
          authentication: "required",
          data: "user",
          browser: expect.objectContaining({
            kind: "route",
            entrypoint: expect.stringContaining("apps/app/src/app/api/task-system/")
          }),
          mcp: expect.objectContaining({
            tool: expect.any(String),
            scope: expect.stringMatching(/^tasks:(read|write)$/)
          }),
          exemption: null
        })
      );
    }
  });
});
