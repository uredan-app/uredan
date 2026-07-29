import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import { mcpAuditEvents, mcpOAuthGrants } from "../src/schema";

describe("MCP persistence schema", () => {
  it("stores grant identity digests without OAuth credentials or external authorization state", () => {
    expect(Object.keys(mcpOAuthGrants)).toEqual(
      expect.arrayContaining([
        "id",
        "ownerId",
        "tokenSubjectHash",
        "clientId",
        "sessionIdHash",
        "scopes",
        "connectedAt",
        "lastUsedAt",
        "revokedAt",
        "updatedAt"
      ])
    );
    expect(Object.keys(mcpOAuthGrants)).not.toEqual(
      expect.arrayContaining(["accessToken", "refreshToken", "externalAuthId"])
    );

    const [ownerForeignKey] = getTableConfig(mcpOAuthGrants).foreignKeys;
    expect(ownerForeignKey?.onDelete).toBe("cascade");
  });

  it("keeps audit rows content-free and cascades them with the profile", () => {
    expect(Object.keys(mcpAuditEvents)).toEqual(
      expect.arrayContaining([
        "requestId",
        "ownerId",
        "clientIdHash",
        "tool",
        "category",
        "outcome",
        "reason",
        "startedAt",
        "finishedAt",
        "durationMs"
      ])
    );
    expect(Object.keys(mcpAuditEvents)).not.toEqual(
      expect.arrayContaining([
        "taskId",
        "taskTitle",
        "taskNotes",
        "arguments",
        "result",
        "ip",
        "rawError"
      ])
    );

    const config = getTableConfig(mcpAuditEvents);
    expect(config.foreignKeys[0]?.onDelete).toBe("cascade");
    expect(config.checks.map((constraint) => constraint.name)).toEqual(
      expect.arrayContaining([
        "mcp_audit_events_category_valid",
        "mcp_audit_events_outcome_valid",
        "mcp_audit_events_reason_valid",
        "mcp_audit_events_terminal_valid"
      ])
    );
  });
});
