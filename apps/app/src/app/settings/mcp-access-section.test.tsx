import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
  McpAccessSection,
  formatMcpConnectionDate,
  type McpAccessSectionProps
} from "./mcp-access-section";

const baseProps: McpAccessSectionProps = {
  enabled: true,
  unavailable: false,
  readOnly: false,
  endpoint: "https://app.uredan.example/mcp",
  timeZone: "Europe/Zagreb",
  connections: [],
  connectionsStatus: "ready",
  onDisconnect: vi.fn(async () => undefined)
};

describe("McpAccessSection", () => {
  it("renders nothing while the shared rollout gate is off", () => {
    expect(renderToStaticMarkup(<McpAccessSection {...baseProps} enabled={false} />)).toBe("");
  });

  it("fails closed without exposing endpoint or configuration details", () => {
    const html = renderToStaticMarkup(
      <McpAccessSection
        {...baseProps}
        unavailable
        endpoint="https://internal.example/mcp?secret=do-not-render"
      />
    );

    expect(html).toContain("AI access is unavailable right now");
    expect(html).not.toContain("internal.example");
    expect(html).not.toContain("do-not-render");
    expect(html).not.toContain("tasks:read");
  });

  it("shows the canonical endpoint, consent guidance, read-only state, and empty state", () => {
    const html = renderToStaticMarkup(<McpAccessSection {...baseProps} readOnly />);

    expect(html).toContain("https://app.uredan.example/mcp");
    expect(html).toContain("Copy endpoint");
    expect(html).toContain("tasks:delete");
    expect(html).toContain("calendar:write");
    expect(html).toContain("work-sources:read");
    expect(html).toContain("external-drafts:write");
    expect(html).toContain("cannot currently select a smaller Uredan subset");
    expect(html).toContain("model improvement disabled");
    expect(html).toContain("currently read-only");
    expect(html).toContain("No AI clients are connected");
    expect(html).toContain("Codex setup");
    expect(html).toContain("ChatGPT setup");
    expect(html).toContain("MCP OAuth guide");
    expect(html).toContain("break-all");
  });

  it("shows only content-free connection metadata", () => {
    const html = renderToStaticMarkup(
      <McpAccessSection
        {...baseProps}
        connections={[
          {
            id: "grant-secret-identifier",
            clientLabel: "Planning assistant",
            scopes: ["tasks:read", "preferences:read", "calendar:read"],
            connectedAt: "2026-07-28T10:00:00.000Z",
            lastUsedAt: null
          }
        ]}
      />
    );

    expect(html).toContain("Planning assistant");
    expect(html).toContain("Read tasks");
    expect(html).toContain("Read planner preferences");
    expect(html).toContain("Read calendar events");
    expect(html).toContain("Not used yet");
    expect(html).not.toContain("grant-secret-identifier");
  });

  it("keeps the setup guidance stable while connections load", () => {
    const html = renderToStaticMarkup(
      <McpAccessSection {...baseProps} connectionsStatus="loading" />
    );

    expect(html).toContain("https://app.uredan.example/mcp");
    expect(html).toContain("Loading connections");
    expect(html).not.toContain("No AI clients are connected");
  });

  it("shows a safe fallback before a newly authorized client has a local usage timestamp", () => {
    const html = renderToStaticMarkup(
      <McpAccessSection
        {...baseProps}
        connections={[
          {
            id: `mcp_${"a".repeat(43)}`,
            clientLabel: "New client",
            scopes: ["tasks:read"],
            connectedAt: null,
            lastUsedAt: null
          }
        ]}
      />
    );

    expect(html).toContain("Connection date unavailable");
    expect(html).toContain("Not used yet");
  });

  it("retains confirmed connections when refresh fails and offers retry", () => {
    const html = renderToStaticMarkup(
      <McpAccessSection
        {...baseProps}
        connections={[
          {
            id: "grant-1",
            clientLabel: "Daily planner",
            scopes: ["tasks:read"],
            connectedAt: "2026-07-28T10:00:00.000Z",
            lastUsedAt: "2026-07-29T10:00:00.000Z"
          }
        ]}
        connectionsStatus="error"
        onRetryConnections={() => undefined}
      />
    );

    expect(html).toContain("Daily planner");
    expect(html).toContain("Connected clients could not be refreshed.");
    expect(html).toContain("Try again");
  });
});

describe("formatMcpConnectionDate", () => {
  it("uses the saved planner time zone and handles invalid values", () => {
    expect(formatMcpConnectionDate("2026-07-28T23:30:00.000Z", "Europe/Zagreb")).toBe(
      "Jul 29, 2026"
    );
    expect(formatMcpConnectionDate("not-a-date", "Europe/Zagreb")).toBe("Date unavailable");
  });
});
