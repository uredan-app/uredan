import type { UredanApplicationService } from "@uredan/application";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import { describe, expect, it, vi } from "vitest";

import {
  registerUredanMcpTools,
  type McpToolAuditSink,
  type McpToolRateLimiter
} from "../src/tools";

const ownerId = "674025ac-5930-46d2-98e1-4fb9f6b61c8d";
const authInfo: AuthInfo = {
  token: "opaque-access-token",
  clientId: "client_123",
  scopes: ["preferences:read"],
  extra: {
    ownerId,
    grantId: "grant_123"
  }
};

type CapturedTool = (
  input: unknown,
  extra: { readonly authInfo?: AuthInfo }
) => Promise<{
  readonly content: readonly { readonly type: "text"; readonly text: string }[];
  readonly isError?: boolean;
  readonly structuredContent?: unknown;
}>;

function captureTools(): {
  readonly callbacks: Map<string, CapturedTool>;
  readonly server: McpServer;
} {
  const callbacks = new Map<string, CapturedTool>();
  const server = {
    registerTool: vi.fn((name: string, _config: unknown, callback: CapturedTool) => {
      callbacks.set(name, callback);
    })
  } as unknown as McpServer;
  return { callbacks, server };
}

function applicationReturningPreferences(): UredanApplicationService {
  return {
    execute: vi.fn(async () => ({
      preferences: {
        timezone: "Europe/Zagreb",
        colorMode: "system",
        visualTheme: "neutral"
      }
    }))
  } as unknown as UredanApplicationService;
}

function auditSink(overrides: Partial<McpToolAuditSink> = {}): McpToolAuditSink {
  return {
    start: vi.fn(async () => undefined),
    finish: vi.fn(async () => undefined),
    ...overrides
  };
}

function rateLimiter(
  implementation: McpToolRateLimiter["consume"] = async () => undefined
): McpToolRateLimiter {
  return { consume: vi.fn(implementation) };
}

describe("MCP tool enforcement", () => {
  it("durably starts the audit before recording a rate-limit denial", async () => {
    const events: string[] = [];
    const application = applicationReturningPreferences();
    const audit = auditSink({
      start: vi.fn(async () => {
        events.push("audit:start");
      }),
      finish: vi.fn(async ({ outcome }) => {
        events.push(`audit:finish:${outcome}`);
      })
    });
    const limiter = rateLimiter(async () => {
      events.push("rate");
      return { retryAfterSeconds: 30 };
    });
    const { callbacks, server } = captureTools();
    registerUredanMcpTools(server, { application, audit, rateLimiter: limiter });

    const result = await callbacks.get("preferences_get")!({}, { authInfo });

    expect(events).toEqual(["audit:start", "rate", "audit:finish:denied"]);
    expect(application.execute).not.toHaveBeenCalled();
    expect(audit.finish).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "denied", ownerId, reason: "RATE_LIMITED" })
    );
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0]!.text)).toEqual({
      error: {
        code: "RATE_LIMITED",
        message: "Too many requests. Try again later.",
        retryAfterSeconds: 30
      }
    });
  });

  it("fails closed before rate limiting or invocation when the audit start is unavailable", async () => {
    const application = applicationReturningPreferences();
    const audit = auditSink({
      start: vi.fn(async () => {
        throw new Error("database unavailable");
      })
    });
    const limiter = rateLimiter();
    const { callbacks, server } = captureTools();
    registerUredanMcpTools(server, { application, audit, rateLimiter: limiter });

    const result = await callbacks.get("preferences_get")!({}, { authInfo });

    expect(limiter.consume).not.toHaveBeenCalled();
    expect(application.execute).not.toHaveBeenCalled();
    expect(audit.finish).not.toHaveBeenCalled();
    expect(JSON.parse(result.content[0]!.text).error.code).toBe("INTERNAL");
  });

  it("does not turn a completed operation into a retryable failure when audit finalization fails", async () => {
    const application = applicationReturningPreferences();
    const audit = auditSink({
      finish: vi.fn(async () => {
        throw new Error("database unavailable");
      })
    });
    const { callbacks, server } = captureTools();
    registerUredanMcpTools(server, {
      application,
      audit,
      rateLimiter: rateLimiter()
    });

    const result = await callbacks.get("preferences_get")!({}, { authInfo });

    expect(application.execute).toHaveBeenCalledWith(
      "preferences.read",
      expect.objectContaining({
        clientId: "client_123",
        subject: ownerId,
        transport: "mcp"
      }),
      {}
    );
    expect(audit.finish).toHaveBeenCalledTimes(1);
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toEqual({
      preferences: {
        timezone: "Europe/Zagreb",
        colorMode: "system",
        visualTheme: "neutral"
      }
    });
  });
});
