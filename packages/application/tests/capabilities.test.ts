import { describe, expect, it } from "vitest";

import {
  capabilityIds,
  capabilityRegistry,
  capabilitySchemaBindings,
  getTaskCapability,
  mcpCapabilityRegistrations
} from "../src";

describe("capability registry", () => {
  it("contains every initial stable capability exactly once", () => {
    expect(capabilityRegistry.registryVersion).toBe(1);
    expect(capabilityRegistry.capabilities.map(({ id }) => id)).toEqual(capabilityIds);
    expect(new Set(capabilityRegistry.capabilities.map(({ id }) => id)).size).toBe(12);
  });

  it("maps stable workflows to MCP and exempts only the weekly review presentation state", () => {
    for (const entry of capabilityRegistry.capabilities) {
      expect(entry.browser.adapter).not.toBe("");
      expect(entry.browser.schemaVersion).toBe(1);
      if (entry.id.startsWith("weeklyreview.")) {
        expect(entry.mcp).toBeNull();
        expect(entry.exemption?.category).toBe("presentation");
      } else {
        expect(entry.mcp).not.toBeNull();
        expect(entry.mcp?.schemaVersion).toBe(1);
        expect(entry.exemption).toBeNull();
      }
    }

    expect(mcpCapabilityRegistrations.map(({ name }) => name)).toEqual([
      "tasks_list",
      "tasks_get",
      "tasks_create",
      "tasks_update",
      "tasks_set_completed",
      "tasks_move",
      "tasks_reorder",
      "tasks_delete",
      "preferences_get",
      "preferences_update"
    ]);
  });

  it("binds executable Zod input and output schemas", () => {
    for (const entry of capabilityRegistry.capabilities) {
      const binding = capabilitySchemaBindings[entry.id];
      expect(binding.inputName).toBe(entry.inputSchema);
      expect(binding.outputName).toBe(entry.outputSchema);
      expect(typeof binding.input.safeParse).toBe("function");
      expect(typeof binding.output.safeParse).toBe("function");
    }
  });

  it("records Planner quick links as versioned browser presentation capabilities", () => {
    for (const id of ["planner.quick_links.read", "planner.quick_links.update"] as const) {
      const capability = getTaskCapability(id);
      expect(capability.browser).toMatchObject({
        entrypoint: "apps/app/src/app/api/preferences/planner-quick-links/route.ts"
      });
      expect(capability.mcp).toBeNull();
      expect(capability.exemption).toMatchObject({
        category: "presentation",
        adr: "docs/adr/0012-mcp-first-application-access.md"
      });
    }
  });
});
