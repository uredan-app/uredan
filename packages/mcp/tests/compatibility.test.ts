import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { mcpTransportCompatibility } from "../src";

describe("MCP transport dependency contract", () => {
  it("pins the accepted stable packages and records the active bounded wrapper", async () => {
    const packagePath = fileURLToPath(new URL("../package.json", import.meta.url));
    const packageJson = JSON.parse(await readFile(packagePath, "utf8")) as {
      dependencies: Record<string, string>;
    };

    expect(packageJson.dependencies["@modelcontextprotocol/sdk"]).toBe("1.29.0");
    expect(packageJson.dependencies["mcp-handler"]).toBe("1.1.0");
    expect(mcpTransportCompatibility).toEqual({
      activeAdapter: "mcp-handler with bounded JSON response normalization",
      sdkVersion: "1.29.0",
      mcpHandlerVersion: "1.1.0",
      mcpHandlerActive: true,
      reason:
        "Uredan wraps mcp-handler 1.1.0 with authenticated request handling and converts its bounded Streamable HTTP SSE framing to JSON before responding."
    });
  });
});
