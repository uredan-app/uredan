import { describe, expect, it } from "vitest";

import {
  parseMcpConnections,
  parseMcpConnectionsResponse,
  safeCanonicalMcpEndpoint,
  safeMcpManagementEndpoint
} from "./mcp-access-controller";

const connection = {
  id: `mcp_${"a".repeat(43)}`,
  name: "Planning assistant",
  scopes: ["tasks:read", "preferences:read", "calendar:read"],
  connectedAt: "2026-07-28T10:00:00.000Z",
  lastUsedAt: null
};

describe("MCP connection parsing", () => {
  it("maps the safe API contract to content-free presentation data", () => {
    expect(parseMcpConnectionsResponse({ connections: [connection] })).toEqual([
      {
        id: `mcp_${"a".repeat(43)}`,
        clientLabel: "Planning assistant",
        scopes: ["tasks:read", "preferences:read", "calendar:read"],
        connectedAt: "2026-07-28T10:00:00.000Z",
        lastUsedAt: null
      }
    ]);
  });

  it("rejects unknown scopes, duplicate scopes, and duplicate grants", () => {
    expect(() =>
      parseMcpConnections([{ ...connection, scopes: ["tasks:read", "billing:write"] }])
    ).toThrow("Invalid MCP connection");
    expect(() =>
      parseMcpConnections([{ ...connection, scopes: ["tasks:read", "tasks:read"] }])
    ).toThrow("Invalid MCP connection");
    expect(() => parseMcpConnections([{ ...connection, id: "../another-grant" }])).toThrow(
      "Invalid MCP connection"
    );
    expect(() => parseMcpConnections([{ ...connection, connectedAt: "2026-07-28" }])).toThrow(
      "Invalid MCP connection"
    );
    expect(() =>
      parseMcpConnections([{ ...connection, name: "trusted\u202Emoc.elpmaxe" }])
    ).toThrow("Invalid MCP connection");
    expect(() => parseMcpConnections([connection, connection])).toThrow("Invalid MCP connections");
  });

  it("accepts a provider-authorized connection before local usage timestamps exist", () => {
    expect(parseMcpConnections([{ ...connection, connectedAt: null, lastUsedAt: null }])).toEqual([
      expect.objectContaining({
        id: connection.id,
        connectedAt: null,
        lastUsedAt: null
      })
    ]);
  });

  it("rejects malformed or secret-bearing response shapes", () => {
    expect(() => parseMcpConnectionsResponse({ error: "raw provider response" })).toThrow(
      "Invalid MCP connections"
    );
    expect(() =>
      parseMcpConnections([
        {
          ...connection,
          accessToken: "must-not-render"
        }
      ])
    ).toThrow("Invalid MCP connection");
  });
});

describe("MCP Settings endpoint validation", () => {
  it("accepts only a local management path", () => {
    expect(safeMcpManagementEndpoint("/api/mcp/grants/")).toBe("/api/mcp/grants");
    expect(safeMcpManagementEndpoint("https://other.example/api/mcp/grants")).toBeNull();
    expect(safeMcpManagementEndpoint("//other.example/api/mcp/grants")).toBeNull();
    expect(safeMcpManagementEndpoint("/\\other.example/api/mcp/grants")).toBeNull();
    expect(safeMcpManagementEndpoint("/api/mcp/grants?token=secret")).toBeNull();
  });

  it("accepts a public canonical MCP URL without embedded credentials or parameters", () => {
    expect(safeCanonicalMcpEndpoint("https://app.uredan.example/mcp")).toBe(
      "https://app.uredan.example/mcp"
    );
    expect(safeCanonicalMcpEndpoint("http://localhost:3000/mcp")).toBe("http://localhost:3000/mcp");
    expect(safeCanonicalMcpEndpoint("http://app.uredan.example/mcp")).toBeNull();
    expect(safeCanonicalMcpEndpoint("https://user:secret@app.uredan.example/mcp")).toBeNull();
    expect(safeCanonicalMcpEndpoint("https://app.uredan.example/mcp?token=secret")).toBeNull();
    expect(safeCanonicalMcpEndpoint("https://app.uredan.example/settings")).toBeNull();
  });
});
