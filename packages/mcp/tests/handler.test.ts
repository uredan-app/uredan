import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { describe, expect, it } from "vitest";

import { jsonOnlyMcpResponse, McpJsonResponseError } from "../src/handler";

function sseResponse(events: readonly unknown[]): Response {
  const body = events.map((event) => `event: message\ndata: ${JSON.stringify(event)}\n\n`).join("");
  return new Response(`: keepalive\n\n${body}`, {
    headers: {
      "Content-Type": "text/event-stream",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no"
    }
  });
}

describe("JSON-only MCP response boundary", () => {
  it("normalizes the pinned SDK's real default Streamable HTTP framing", async () => {
    const server = new McpServer({ name: "uredan-test", version: "1.0.0" });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined
    });
    await server.connect(transport);
    try {
      const framed = await transport.handleRequest(
        new Request("https://app.uredan.test/mcp", {
          method: "POST",
          headers: {
            Accept: "application/json, text/event-stream",
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: {
              protocolVersion: "2025-11-25",
              capabilities: {},
              clientInfo: { name: "conformance-test", version: "1.0.0" }
            }
          })
        })
      );

      expect(framed.headers.get("content-type")).toBe("text/event-stream");
      const response = await jsonOnlyMcpResponse(framed);
      expect(response.headers.get("content-type")).toBe("application/json");
      await expect(response.json()).resolves.toMatchObject({
        jsonrpc: "2.0",
        id: 1,
        result: {
          serverInfo: { name: "uredan-test", version: "1.0.0" }
        }
      });
    } finally {
      await server.close();
    }
  });

  it("converts one Streamable HTTP SSE response into plain JSON", async () => {
    const response = await jsonOnlyMcpResponse(
      sseResponse([{ jsonrpc: "2.0", id: 1, result: { tools: [] } }])
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("connection")).toBeNull();
    expect(response.headers.get("x-accel-buffering")).toBeNull();
    await expect(response.json()).resolves.toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: { tools: [] }
    });
  });

  it("returns JSON-RPC batches as one JSON array", async () => {
    const response = await jsonOnlyMcpResponse(
      sseResponse([
        { jsonrpc: "2.0", id: 1, result: { ok: true } },
        { jsonrpc: "2.0", id: 2, error: { code: -32601, message: "Unknown method." } }
      ])
    );

    await expect(response.json()).resolves.toEqual([
      { jsonrpc: "2.0", id: 1, result: { ok: true } },
      { jsonrpc: "2.0", id: 2, error: { code: -32601, message: "Unknown method." } }
    ]);
  });

  it("accepts the maximum supported tasks page after fallback duplication and escaping", async () => {
    const output = {
      tasks: Array.from({ length: 100 }, (_, index) => ({
        id: `00000000-0000-4000-8000-${index.toString().padStart(12, "0")}`,
        title: "\0".repeat(500),
        notes: "\0".repeat(10_000),
        plannedMinutes: null,
        priority: "none",
        placement: { kind: "braindump" },
        completed: false,
        completedAt: null,
        rolloverCount: 0,
        createdAt: "2026-07-29T10:00:00.000Z",
        updatedAt: "2026-07-29T10:00:00.000Z"
      })),
      nextCursor: null,
      context: {
        today: "2026-07-29",
        timezone: "Europe/Zagreb",
        readOnly: false
      }
    };
    const event = {
      jsonrpc: "2.0",
      id: 1,
      result: {
        content: [{ type: "text", text: JSON.stringify(output) }],
        structuredContent: output
      }
    };
    const framed = sseResponse([event]);
    const encodedBytes = new TextEncoder().encode(await framed.clone().text()).byteLength;

    expect(encodedBytes).toBeGreaterThan(8 * 1_024 * 1_024);
    expect(encodedBytes).toBeLessThan(16 * 1_024 * 1_024);

    const response = await jsonOnlyMcpResponse(framed);
    const payload = (await response.json()) as typeof event;
    expect(payload.result.structuredContent.tasks).toHaveLength(100);
  });

  it("preserves direct JSON and content-free notification responses", async () => {
    const json = Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700 } });
    const accepted = new Response(null, { status: 202 });

    expect(await jsonOnlyMcpResponse(json)).toBe(json);
    expect(await jsonOnlyMcpResponse(accepted)).toBe(accepted);
  });

  it("fails closed for malformed or non-response SSE events", async () => {
    await expect(
      jsonOnlyMcpResponse(
        new Response("event: message\ndata: not-json\n\n", {
          headers: { "Content-Type": "text/event-stream" }
        })
      )
    ).rejects.toBeInstanceOf(McpJsonResponseError);
    await expect(
      jsonOnlyMcpResponse(
        sseResponse([{ jsonrpc: "2.0", method: "notifications/progress", params: {} }])
      )
    ).rejects.toBeInstanceOf(McpJsonResponseError);
  });
});
