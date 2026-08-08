import type * as AuthServerModule from "@uredan/auth/server";
import type * as BillingServerModule from "@uredan/billing/server";
import type * as McpSettingsModule from "@/lib/mcp-settings-server";
import type * as PlannerServerModule from "@/lib/planner-server";
import type * as PlannerSyncScopeModule from "@/lib/planner-sync-scope";
import type * as RateLimitModule from "@/lib/rate-limit";
import type * as RuntimeModule from "@/lib/runtime";
import type * as TaskAttachmentStorageModule from "@/lib/task-attachment-storage";
import { beforeEach, describe, expect, it, vi } from "vitest";

const accountMocks = vi.hoisted(() => ({
  cancelSubscriptionImmediately: vi.fn(),
  deleteCurrentAuthUser: vi.fn(),
  enforceRateLimit: vi.fn(),
  finalizeTaskAttachmentAccountDeletion: vi.fn(),
  getBillingMode: vi.fn(),
  getReadablePlannerContext: vi.fn(),
  getViewerSession: vi.fn(),
  isMockAuthMode: vi.fn(),
  prepareTaskAttachmentAccountDeletion: vi.fn(),
  revokeMcpAccessForAccountDeletion: vi.fn(),
  validPlannerSyncScopeToken: vi.fn()
}));

vi.mock("@uredan/auth/server", async (importOriginal) => {
  const original = await importOriginal<typeof AuthServerModule>();
  return {
    ...original,
    deleteCurrentAuthUser: accountMocks.deleteCurrentAuthUser
  };
});

vi.mock("@uredan/billing/server", async (importOriginal) => {
  const original = await importOriginal<typeof BillingServerModule>();
  return {
    ...original,
    cancelSubscriptionImmediately: accountMocks.cancelSubscriptionImmediately
  };
});

vi.mock("@/lib/mcp-settings-server", async (importOriginal) => {
  const original = await importOriginal<typeof McpSettingsModule>();
  return {
    ...original,
    revokeMcpAccessForAccountDeletion: accountMocks.revokeMcpAccessForAccountDeletion
  };
});

vi.mock("@/lib/planner-server", async (importOriginal) => {
  const original = await importOriginal<typeof PlannerServerModule>();
  return {
    ...original,
    getReadablePlannerContext: accountMocks.getReadablePlannerContext
  };
});

vi.mock("@/lib/planner-sync-scope", async (importOriginal) => {
  const original = await importOriginal<typeof PlannerSyncScopeModule>();
  return {
    ...original,
    validPlannerSyncScopeToken: accountMocks.validPlannerSyncScopeToken
  };
});

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof RateLimitModule>();
  return {
    ...original,
    enforceRateLimit: accountMocks.enforceRateLimit
  };
});

vi.mock("@/lib/runtime", async (importOriginal) => {
  const original = await importOriginal<typeof RuntimeModule>();
  return {
    ...original,
    getBillingMode: accountMocks.getBillingMode,
    getViewerSession: accountMocks.getViewerSession,
    isMockAuthMode: accountMocks.isMockAuthMode
  };
});

vi.mock("@/lib/task-attachment-storage", async (importOriginal) => {
  const original = await importOriginal<typeof TaskAttachmentStorageModule>();
  return {
    ...original,
    finalizeTaskAttachmentAccountDeletion: accountMocks.finalizeTaskAttachmentAccountDeletion,
    prepareTaskAttachmentAccountDeletion: accountMocks.prepareTaskAttachmentAccountDeletion
  };
});

import { McpSettingsUnavailableError } from "@/lib/mcp-settings-server";

import { DELETE } from "./route";

const ownerId = "00000000-0000-4000-8000-000000000000";

function deletionRequest(): Request {
  return new Request("https://app.uredan.example/api/account", {
    method: "DELETE",
    headers: {
      "content-type": "application/json",
      origin: "https://app.uredan.example"
    },
    body: JSON.stringify({ scopeToken: "a".repeat(64) })
  });
}

describe("account deletion MCP cleanup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    accountMocks.isMockAuthMode.mockReturnValue(false);
    accountMocks.prepareTaskAttachmentAccountDeletion.mockResolvedValue(undefined);
    accountMocks.finalizeTaskAttachmentAccountDeletion.mockResolvedValue(undefined);
    accountMocks.getViewerSession.mockResolvedValue({
      user: {
        id: ownerId,
        email: "owner@example.com",
        name: "Owner",
        image: null
      },
      session: { id: "session-1", expiresAt: null }
    });
    accountMocks.validPlannerSyncScopeToken.mockReturnValue(true);
    accountMocks.enforceRateLimit.mockResolvedValue(undefined);
    accountMocks.getBillingMode.mockReturnValue("live");
    accountMocks.getReadablePlannerContext.mockResolvedValue({
      subscription: { stripeSubscriptionId: "sub_123" }
    });
    accountMocks.cancelSubscriptionImmediately.mockResolvedValue(undefined);
    accountMocks.revokeMcpAccessForAccountDeletion.mockResolvedValue(undefined);
    accountMocks.deleteCurrentAuthUser.mockResolvedValue(undefined);
  });

  it("cancels billing, revokes AI access, then deletes the Neon identity", async () => {
    const order: string[] = [];
    accountMocks.cancelSubscriptionImmediately.mockImplementation(async () => {
      order.push("billing");
    });
    accountMocks.revokeMcpAccessForAccountDeletion.mockImplementation(async () => {
      order.push("mcp");
    });
    accountMocks.prepareTaskAttachmentAccountDeletion.mockImplementation(async () => {
      order.push("attachments-prepare");
    });
    accountMocks.deleteCurrentAuthUser.mockImplementation(async () => {
      order.push("neon");
    });
    accountMocks.finalizeTaskAttachmentAccountDeletion.mockImplementation(async () => {
      order.push("attachments-finalize");
    });

    const response = await DELETE(deletionRequest());

    expect(response.status).toBe(204);
    expect(order).toEqual([
      "billing",
      "mcp",
      "attachments-prepare",
      "neon",
      "attachments-finalize"
    ]);
    expect(accountMocks.revokeMcpAccessForAccountDeletion).toHaveBeenCalledWith(ownerId);
  });

  it("stops before Neon deletion when provider-backed revocation is not confirmed", async () => {
    accountMocks.revokeMcpAccessForAccountDeletion.mockRejectedValue(
      new McpSettingsUnavailableError()
    );

    const response = await DELETE(deletionRequest());

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error:
        "Account deletion is temporarily unavailable because connected AI access could not be revoked."
    });
    expect(accountMocks.cancelSubscriptionImmediately).toHaveBeenCalledOnce();
    expect(accountMocks.deleteCurrentAuthUser).not.toHaveBeenCalled();
  });

  it("stops before identity deletion when private attachment cleanup cannot be prepared", async () => {
    accountMocks.prepareTaskAttachmentAccountDeletion.mockRejectedValue(
      new Error("cleanup database unavailable")
    );

    const response = await DELETE(deletionRequest());

    expect(response.status).toBe(500);
    expect(accountMocks.deleteCurrentAuthUser).not.toHaveBeenCalled();
    expect(accountMocks.finalizeTaskAttachmentAccountDeletion).not.toHaveBeenCalled();
  });

  it("still revokes AI access when there is no renewable subscription", async () => {
    accountMocks.getReadablePlannerContext.mockResolvedValue({
      subscription: null
    });

    const response = await DELETE(deletionRequest());

    expect(response.status).toBe(204);
    expect(accountMocks.cancelSubscriptionImmediately).not.toHaveBeenCalled();
    expect(accountMocks.revokeMcpAccessForAccountDeletion).toHaveBeenCalledOnce();
    expect(accountMocks.deleteCurrentAuthUser).toHaveBeenCalledOnce();
  });
});
