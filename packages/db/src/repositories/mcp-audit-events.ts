import { and, eq, sql } from "drizzle-orm";

import type { Database } from "../client";
import { getDb } from "../client";
import { mcpAuditEvents, type McpAuditEvent } from "../schema";

const DIGEST_PATTERN = /^[a-f0-9]{64}$/;
const TOOL_PATTERN = /^[a-z][a-z0-9_.-]{0,99}$/;
const REASON_PATTERN = /^[a-z0-9][a-z0-9._-]{0,79}$/;

export type McpAuditCategory = "read" | "write" | "delete";
export type McpAuditTerminalOutcome = "succeeded" | "denied" | "failed";

export interface StartMcpAuditEventInput {
  requestId: string;
  clientIdHash: string;
  tool: string;
  category: McpAuditCategory;
  startedAt?: Date;
}

export type FinishMcpAuditEventInput =
  | {
      outcome: "succeeded";
      reason?: never;
      finishedAt?: Date;
    }
  | {
      outcome: "denied" | "failed";
      reason: string;
      finishedAt?: Date;
    };

export class McpAuditTransitionError extends Error {
  constructor(requestId: string) {
    super(`MCP audit event ${requestId} was not found or was already finalized.`);
    this.name = "McpAuditTransitionError";
  }
}

function validateStartInput(input: StartMcpAuditEventInput): void {
  if (!DIGEST_PATTERN.test(input.clientIdHash)) {
    throw new RangeError("MCP audit client ID hash must be a lowercase 64-character digest.");
  }
  if (!TOOL_PATTERN.test(input.tool)) {
    throw new RangeError("MCP audit tool must be a bounded machine-readable name.");
  }
  if (!["read", "write", "delete"].includes(input.category)) {
    throw new RangeError("MCP audit category is invalid.");
  }
}

function validateFinishInput(input: FinishMcpAuditEventInput): void {
  if (!["succeeded", "denied", "failed"].includes(input.outcome)) {
    throw new RangeError("MCP audit terminal outcome is invalid.");
  }
  if (input.outcome === "succeeded") {
    if (input.reason !== undefined) {
      throw new RangeError("Successful MCP audit events cannot include a reason.");
    }
    return;
  }
  if (!REASON_PATTERN.test(input.reason)) {
    throw new RangeError("MCP audit reason must be a bounded machine-readable code.");
  }
}

export function createMcpAuditEventRepository(database: Database = getDb()) {
  return {
    /**
     * This insert is deliberately not best-effort. Callers must await it before
     * invoking a tool so an unavailable audit store fails the invocation closed.
     */
    async start(ownerId: string, input: StartMcpAuditEventInput): Promise<McpAuditEvent> {
      validateStartInput(input);
      const [event] = await database
        .insert(mcpAuditEvents)
        .values({
          requestId: input.requestId,
          ownerId,
          clientIdHash: input.clientIdHash,
          tool: input.tool,
          category: input.category,
          outcome: "started",
          startedAt: input.startedAt ?? new Date()
        })
        .returning();

      if (!event) {
        throw new Error("MCP audit start did not return an event.");
      }
      return event;
    },

    async finish(
      ownerId: string,
      requestId: string,
      input: FinishMcpAuditEventInput
    ): Promise<McpAuditEvent> {
      validateFinishInput(input);
      const finishedAt = input.finishedAt ?? new Date();
      const [event] = await database
        .update(mcpAuditEvents)
        .set({
          outcome: input.outcome,
          reason: input.outcome === "succeeded" ? null : input.reason,
          finishedAt,
          durationMs: sql<number>`
            greatest(
              0,
              floor(extract(epoch from (${finishedAt} - ${mcpAuditEvents.startedAt})) * 1000)
            )::integer
          `
        })
        .where(
          and(
            eq(mcpAuditEvents.ownerId, ownerId),
            eq(mcpAuditEvents.requestId, requestId),
            eq(mcpAuditEvents.outcome, "started")
          )
        )
        .returning();

      if (!event) {
        throw new McpAuditTransitionError(requestId);
      }
      return event;
    }
  };
}

export type McpAuditEventRepository = ReturnType<typeof createMcpAuditEventRepository>;
