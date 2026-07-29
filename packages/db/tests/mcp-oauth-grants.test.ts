import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";

import type { Database } from "../src/client";
import {
  createMcpOAuthGrantRepository,
  McpOAuthGrantRejectedError
} from "../src/repositories/mcp-oauth-grants";
import { mcpOAuthGrants, type McpOAuthGrant } from "../src/schema";

const ownerId = "00000000-0000-4000-8000-000000000000";
const grantId = "11111111-1111-4111-8111-111111111111";
const tokenSubjectHash = "a".repeat(64);
const sessionIdHash = "b".repeat(64);
const now = new Date("2026-07-29T12:00:00.000Z");

const activeGrant: McpOAuthGrant = {
  id: grantId,
  ownerId,
  tokenSubjectHash,
  clientId: "client_01HXYZ",
  sessionIdHash,
  scopes: ["tasks:read", "tasks:write"],
  connectedAt: now,
  lastUsedAt: now,
  revokedAt: null,
  updatedAt: now
};

function renderCondition(condition: unknown) {
  return new PgDialect().sqlToQuery(condition as Parameters<PgDialect["sqlToQuery"]>[0]);
}

describe("MCP OAuth grant repository", () => {
  it("registers only digested token identity and normalized scopes", async () => {
    let inserted: Record<string, unknown> | undefined;
    let conflict: Record<string, unknown> | undefined;
    const returning = vi.fn().mockResolvedValue([activeGrant]);
    const onConflictDoUpdate = vi.fn((input: Record<string, unknown>) => {
      conflict = input;
      return { returning };
    });
    const values = vi.fn((input: Record<string, unknown>) => {
      inserted = input;
      return { onConflictDoUpdate };
    });
    const database = {
      insert: vi.fn((table: unknown) => {
        expect(table).toBe(mcpOAuthGrants);
        return { values };
      })
    } as unknown as Database;

    await expect(
      createMcpOAuthGrantRepository(database).registerOrTouch(ownerId, {
        tokenSubjectHash,
        clientId: activeGrant.clientId,
        sessionIdHash,
        scopes: ["tasks:write", "tasks:read", "tasks:write"],
        now
      })
    ).resolves.toEqual(activeGrant);

    expect(inserted).toEqual({
      ownerId,
      tokenSubjectHash,
      clientId: activeGrant.clientId,
      sessionIdHash,
      scopes: ["tasks:read", "tasks:write"],
      connectedAt: now,
      lastUsedAt: now,
      updatedAt: now
    });
    expect(inserted).not.toHaveProperty("accessToken");
    expect(inserted).not.toHaveProperty("refreshToken");
    expect(inserted).not.toHaveProperty("externalAuthId");
    expect(conflict?.target).toEqual([mcpOAuthGrants.ownerId, mcpOAuthGrants.sessionIdHash]);
    expect(conflict?.set).toEqual({
      scopes: ["tasks:read", "tasks:write"],
      lastUsedAt: now,
      updatedAt: now
    });

    const match = renderCondition(conflict?.setWhere);
    expect(match.sql).toContain('"mcp_oauth_grants"."owner_id" = $1');
    expect(match.params).toEqual([ownerId, tokenSubjectHash, activeGrant.clientId]);
  });

  it("keeps a revoked or identity-mismatched session rejected", async () => {
    const database = {
      insert: vi.fn(() => ({
        values: vi.fn(() => ({
          onConflictDoUpdate: vi.fn(() => ({
            returning: vi.fn().mockResolvedValue([])
          }))
        }))
      }))
    } as unknown as Database;

    await expect(
      createMcpOAuthGrantRepository(database).registerOrTouch(ownerId, {
        tokenSubjectHash,
        clientId: activeGrant.clientId,
        sessionIdHash,
        scopes: ["tasks:read"],
        now
      })
    ).rejects.toBeInstanceOf(McpOAuthGrantRejectedError);
  });

  it("revokes by grant ID with an explicit owner predicate", async () => {
    let predicate: unknown;
    const returning = vi.fn().mockResolvedValue([{ ...activeGrant, revokedAt: now }]);
    const where = vi.fn((condition: unknown) => {
      predicate = condition;
      return { returning };
    });
    const database = {
      update: vi.fn(() => ({
        set: vi.fn(() => ({ where }))
      }))
    } as unknown as Database;

    await expect(
      createMcpOAuthGrantRepository(database).revoke(ownerId, grantId, now)
    ).resolves.toEqual({ ...activeGrant, revokedAt: now });

    const rendered = renderCondition(predicate);
    expect(rendered.sql).toContain('"mcp_oauth_grants"."owner_id" = $1');
    expect(rendered.sql).toContain('"mcp_oauth_grants"."id" = $2');
    expect(rendered.params).toEqual([ownerId, grantId]);
  });

  it("revokes every active session for one client with an explicit owner predicate", async () => {
    let predicate: unknown;
    const returning = vi.fn().mockResolvedValue([{ id: grantId }, { id: "grant-2" }]);
    const where = vi.fn((condition: unknown) => {
      predicate = condition;
      return { returning };
    });
    const database = {
      update: vi.fn(() => ({
        set: vi.fn(() => ({ where }))
      }))
    } as unknown as Database;

    await expect(
      createMcpOAuthGrantRepository(database).revokeByClient(ownerId, activeGrant.clientId, now)
    ).resolves.toBe(2);

    const rendered = renderCondition(predicate);
    expect(rendered.sql).toContain('"mcp_oauth_grants"."owner_id" = $1');
    expect(rendered.sql).toContain('"mcp_oauth_grants"."client_id" = $2');
    expect(rendered.sql).toContain('"mcp_oauth_grants"."revoked_at" is null');
    expect(rendered.params).toEqual([ownerId, activeGrant.clientId]);
  });

  it("rejects raw or malformed token identifiers before touching storage", async () => {
    const database = {
      insert: vi.fn()
    } as unknown as Database;
    const repository = createMcpOAuthGrantRepository(database);

    await expect(
      repository.registerOrTouch(ownerId, {
        tokenSubjectHash: "raw-subject",
        clientId: activeGrant.clientId,
        sessionIdHash,
        scopes: ["tasks:read"]
      })
    ).rejects.toThrow("lowercase 64-character digest");
    expect(database.insert).not.toHaveBeenCalled();
  });
});
