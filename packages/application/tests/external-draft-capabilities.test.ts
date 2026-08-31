import { describe, expect, it } from "vitest";

import {
  externalDraftCapabilityIds,
  externalDraftCapabilityRegistry,
  externalDraftCapabilitySchemasById
} from "../src";

describe("external draft capability parity", () => {
  it("registers only versioned preview and explicit create capabilities", () => {
    expect(externalDraftCapabilityIds).toEqual([
      "external_drafts.preview_v1",
      "external_drafts.create_v1"
    ]);
    expect(Object.keys(externalDraftCapabilityRegistry)).toEqual(externalDraftCapabilityIds);
    expect(externalDraftCapabilityIds.some((id) => id.includes("capture"))).toBe(false);
  });

  it("binds the browser and MCP adapters to the same canonical schemas and exact scopes", () => {
    expect(externalDraftCapabilityRegistry["external_drafts.preview_v1"]).toMatchObject({
      mode: "read",
      inputSchema: "external_drafts.preview_v1.input.v1",
      outputSchema: "external_drafts.preview_v1.output.v1",
      browser: {
        kind: "route",
        entrypoint:
          "apps/app/src/app/api/task-system/tasks/[taskId]/external-draft/preview/route.ts",
        operation: "POST"
      },
      mcp: {
        tool: "external_draft_preview_v1",
        scope: "tasks:read",
        additionalScopes: ["external-drafts:write"]
      },
      exemption: null
    });
    expect(externalDraftCapabilityRegistry["external_drafts.create_v1"]).toMatchObject({
      mode: "write",
      inputSchema: "external_drafts.create_v1.input.v1",
      outputSchema: "external_drafts.create_v1.output.v1",
      browser: {
        kind: "route",
        entrypoint: "apps/app/src/app/api/task-system/tasks/[taskId]/external-draft/route.ts",
        operation: "POST"
      },
      mcp: {
        tool: "external_draft_create_v1",
        scope: "external-drafts:write",
        additionalScopes: ["tasks:read"]
      },
      exemption: null
    });

    for (const id of externalDraftCapabilityIds) {
      expect(externalDraftCapabilityRegistry[id].schemas).toBe(
        externalDraftCapabilitySchemasById[id]
      );
    }
  });
});
