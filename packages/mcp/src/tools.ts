import { randomUUID } from "node:crypto";

import {
  ApplicationError,
  createTrustedApplicationPrincipal,
  mcpCapabilityRegistrations,
  normalizeApplicationError,
  type CapabilityId,
  type UredanApplicationService
} from "@uredan/application";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { mcpPrincipalFromAuthInfo } from "./auth";

export type McpToolCategory = "read" | "write" | "delete";
export type McpAuditOutcome = "succeeded" | "denied" | "failed";

export interface McpToolRateLimiter {
  consume(input: {
    readonly category: McpToolCategory;
    readonly clientId: string;
    readonly ownerId: string;
  }): Promise<{ readonly retryAfterSeconds?: number } | void>;
}

export interface McpToolAuditSink {
  finish(input: {
    readonly outcome: McpAuditOutcome;
    readonly ownerId: string;
    readonly reason?: string;
    readonly requestId: string;
  }): Promise<void>;
  start(input: {
    readonly category: McpToolCategory;
    readonly clientId: string;
    readonly ownerId: string;
    readonly requestId: string;
    readonly tool: string;
  }): Promise<void>;
}

export interface UredanMcpToolDependencies {
  readonly application: UredanApplicationService;
  readonly audit: McpToolAuditSink;
  readonly rateLimiter: McpToolRateLimiter;
}

const toolDescriptions = {
  "tasks.list":
    "List owned Uredan tasks in canonical order. The default is saved-local Today through six days ahead plus Braindump; reads may perform automatic rollover. Results are capped at 100 and use an opaque cursor.",
  "tasks.get":
    "Get one owned Uredan task. Missing and foreign task IDs both return NOT_FOUND. Reads may perform saved-timezone automatic rollover.",
  "tasks.create":
    "Create an owned Uredan task in Braindump, on an explicit YYYY-MM-DD date, or in a Monday-scoped Weekly Backlog. The task is appended unless semantic anchors are supplied by a later move.",
  "tasks.update":
    "Update only title, notes, planned minutes, or priority on an owned task. This never changes placement or toggles completion.",
  "tasks.set_completion":
    "Set an owned task's completion to an explicit boolean. This is retry-safe and never infers a toggle.",
  "tasks.move":
    "Move an owned task to Braindump, an explicit YYYY-MM-DD date, or a Monday Weekly Backlog, optionally before or after owned destination anchors. Raw positions and sort keys are never accepted.",
  "tasks.reorder":
    "Reorder an owned task inside its current list using owned before/after anchors. The server applies the complete affected list atomically.",
  "tasks.delete":
    "Permanently delete one owned task and emit its synchronization tombstone. This cannot be undone and requires the separate tasks:delete scope.",
  "preferences.read":
    "Read the owner's saved IANA timezone, color mode, and visual theme. The saved timezone defines Today and automatic rollover.",
  "preferences.update":
    "Update one or more saved timezone, color mode, or visual-theme preferences. Preference changes remain available when task mutations are read-only."
} as const satisfies Record<CapabilityId, string>;

function categoryForScope(scope: string): McpToolCategory {
  if (scope.endsWith(":delete")) return "delete";
  if (scope.endsWith(":write")) return "write";
  return "read";
}

function auditOutcome(error: ApplicationError): McpAuditOutcome {
  return ["PERMISSION_DENIED", "READ_ONLY", "RATE_LIMITED"].includes(error.code)
    ? "denied"
    : "failed";
}

function safeErrorResult(error: ApplicationError) {
  const payload = {
    error: {
      code: error.code,
      message: error.message,
      ...(error.retryAfterSeconds === undefined
        ? {}
        : { retryAfterSeconds: error.retryAfterSeconds })
    }
  };
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify(payload) }]
  };
}

async function consumeRateLimit(
  limiter: McpToolRateLimiter,
  input: Parameters<McpToolRateLimiter["consume"]>[0]
): Promise<void> {
  const result = await limiter.consume(input);
  if (result?.retryAfterSeconds !== undefined) {
    throw new ApplicationError("RATE_LIMITED", "Too many requests. Try again later.", {
      retryAfterSeconds: result.retryAfterSeconds
    });
  }
}

export function registerUredanMcpTools(
  server: McpServer,
  dependencies: UredanMcpToolDependencies
): void {
  for (const registration of mcpCapabilityRegistrations) {
    const handler = async (input: unknown, extra: { readonly authInfo?: AuthInfo }) => {
      const requestId = randomUUID();
      let ownerId: string | null = null;
      let auditStarted = false;
      try {
        if (!extra.authInfo) {
          throw new ApplicationError(
            "AUTHENTICATION_REQUIRED",
            "A valid OAuth bearer token is required."
          );
        }
        const verified = mcpPrincipalFromAuthInfo(extra.authInfo);
        ownerId = verified.ownerId;
        const principal = createTrustedApplicationPrincipal({
          subject: verified.ownerId,
          transport: "mcp",
          clientId: extra.authInfo.clientId,
          scopes: verified.scopes
        });
        const category = categoryForScope(registration.scope);
        await dependencies.audit.start({
          category,
          clientId: extra.authInfo.clientId,
          ownerId,
          requestId,
          tool: registration.name
        });
        auditStarted = true;
        await consumeRateLimit(dependencies.rateLimiter, {
          category,
          clientId: extra.authInfo.clientId,
          ownerId
        });

        const parsedInput = registration.inputSchema.parse(input);
        const output = await dependencies.application.execute(
          registration.capabilityId,
          principal,
          parsedInput as never
        );
        const parsedOutput = registration.outputSchema.parse(output);
        try {
          await dependencies.audit.finish({
            outcome: "succeeded",
            ownerId,
            requestId
          });
        } catch {
          // The durable start record remains available for reconciliation.
        }
        return {
          content: [{ type: "text" as const, text: JSON.stringify(parsedOutput) }],
          structuredContent: parsedOutput
        };
      } catch (caught) {
        const error = normalizeApplicationError(caught);
        if (auditStarted && ownerId) {
          try {
            await dependencies.audit.finish({
              outcome: auditOutcome(error),
              ownerId,
              reason: error.code,
              requestId
            });
          } catch {
            // Preserve the safe domain result; the durable start record remains.
          }
        }
        return safeErrorResult(error);
      }
    };

    server.registerTool(
      registration.name,
      {
        title: registration.name,
        description: toolDescriptions[registration.capabilityId],
        inputSchema: registration.inputSchema,
        outputSchema: registration.outputSchema,
        annotations: registration.annotations
      } as never,
      handler as never
    );
  }
}

export { toolDescriptions };
