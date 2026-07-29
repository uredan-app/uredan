import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";

import type { Database } from "../src/client";
import {
  createMcpAuditEventRepository,
  McpAuditTransitionError
} from "../src/repositories/mcp-audit-events";
import { mcpAuditEvents, type McpAuditEvent } from "../src/schema";

const ownerId = "00000000-0000-4000-8000-000000000000";
const requestId = "11111111-1111-4111-8111-111111111111";
const clientIdHash = "c".repeat(64);
const startedAt = new Date("2026-07-29T12:00:00.000Z");
const finishedAt = new Date("2026-07-29T12:00:00.125Z");

const startedEvent: McpAuditEvent = {
  requestId,
  ownerId,
  clientIdHash,
  tool: "tasks_list",
  category: "read",
  outcome: "started",
  reason: null,
  startedAt,
  finishedAt: null,
  durationMs: null
};

function renderCondition(condition: unknown) {
  return new PgDialect().sqlToQuery(condition as Parameters<PgDialect["sqlToQuery"]>[0]);
}

describe("MCP audit event repository", () => {
  it("starts a content-free audit event before tool execution", async () => {
    let inserted: Record<string, unknown> | undefined;
    const database = {
      insert: vi.fn((table: unknown) => {
        expect(table).toBe(mcpAuditEvents);
        return {
          values: vi.fn((input: Record<string, unknown>) => {
            inserted = input;
            return { returning: vi.fn().mockResolvedValue([startedEvent]) };
          })
        };
      })
    } as unknown as Database;

    await expect(
      createMcpAuditEventRepository(database).start(ownerId, {
        requestId,
        clientIdHash,
        tool: "tasks_list",
        category: "read",
        startedAt
      })
    ).resolves.toEqual(startedEvent);

    expect(inserted).toEqual({
      requestId,
      ownerId,
      clientIdHash,
      tool: "tasks_list",
      category: "read",
      outcome: "started",
      startedAt
    });
    expect(inserted).not.toHaveProperty("taskId");
    expect(inserted).not.toHaveProperty("arguments");
    expect(inserted).not.toHaveProperty("result");
    expect(inserted).not.toHaveProperty("ip");
    expect(inserted).not.toHaveProperty("error");
  });

  it("fails closed when the audit start cannot be persisted", async () => {
    const database = {
      insert: vi.fn(() => ({
        values: vi.fn(() => ({
          returning: vi.fn().mockRejectedValue(new Error("storage unavailable"))
        }))
      }))
    } as unknown as Database;

    await expect(
      createMcpAuditEventRepository(database).start(ownerId, {
        requestId,
        clientIdHash,
        tool: "tasks_list",
        category: "read",
        startedAt
      })
    ).rejects.toThrow("storage unavailable");
  });

  it("finalizes only the owner's still-started event with a reason code", async () => {
    let update: Record<string, unknown> | undefined;
    let predicate: unknown;
    const failedEvent = {
      ...startedEvent,
      outcome: "failed",
      reason: "dependency_unavailable",
      finishedAt,
      durationMs: 125
    };
    const database = {
      update: vi.fn(() => ({
        set: vi.fn((input: Record<string, unknown>) => {
          update = input;
          return {
            where: vi.fn((condition: unknown) => {
              predicate = condition;
              return { returning: vi.fn().mockResolvedValue([failedEvent]) };
            })
          };
        })
      }))
    } as unknown as Database;

    await expect(
      createMcpAuditEventRepository(database).finish(ownerId, requestId, {
        outcome: "failed",
        reason: "dependency_unavailable",
        finishedAt
      })
    ).resolves.toEqual(failedEvent);

    expect(update).toMatchObject({
      outcome: "failed",
      reason: "dependency_unavailable",
      finishedAt
    });
    expect(update?.durationMs).toBeDefined();
    const rendered = renderCondition(predicate);
    expect(rendered.sql).toContain('"mcp_audit_events"."owner_id" = $1');
    expect(rendered.sql).toContain('"mcp_audit_events"."request_id" = $2');
    expect(rendered.sql).toContain('"mcp_audit_events"."outcome" = $3');
    expect(rendered.params).toEqual([ownerId, requestId, "started"]);
  });

  it("rejects raw errors and duplicate terminal transitions", async () => {
    const database = {
      update: vi.fn(() => ({
        set: vi.fn(() => ({
          where: vi.fn(() => ({
            returning: vi.fn().mockResolvedValue([])
          }))
        }))
      }))
    } as unknown as Database;
    const repository = createMcpAuditEventRepository(database);

    await expect(
      repository.finish(ownerId, requestId, {
        outcome: "failed",
        reason: "Database connection failed for task 123"
      })
    ).rejects.toThrow("bounded machine-readable code");
    expect(database.update).not.toHaveBeenCalled();

    await expect(
      repository.finish(ownerId, requestId, {
        outcome: "succeeded"
      })
    ).rejects.toBeInstanceOf(McpAuditTransitionError);
  });
});
