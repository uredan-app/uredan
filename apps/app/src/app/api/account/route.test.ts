import type * as AuthServerModule from "@uredan/auth/server";
import type * as CalendarIntegrationServiceModule from "@/lib/calendar-integration-service";
import type * as GmailIntegrationServiceModule from "@/lib/gmail-integration-service";
import type * as GithubWorkSourceServiceModule from "@/lib/github-work-source-service";
import type * as McpSettingsModule from "@/lib/mcp-settings-server";
import type * as PlannerServerModule from "@/lib/planner-server";
import type * as PlannerSyncScopeModule from "@/lib/planner-sync-scope";
import type * as RateLimitModule from "@/lib/rate-limit";
import type * as RuntimeModule from "@/lib/runtime";
import type * as TaskAttachmentStorageModule from "@/lib/task-attachment-storage";
import { beforeEach, describe, expect, it, vi } from "vitest";

const accountMocks = vi.hoisted(() => ({
  beginCalendarConnectionsForAccountDeletion: vi.fn(),
  clearCalendarConnectionsForAccountDeletion: vi.fn(),
  deleteCurrentAuthUser: vi.fn(),
  prepareCurrentAuthUserDeletion: vi.fn(),
  enforceRateLimit: vi.fn(),
  finalizeTaskAttachmentAccountDeletion: vi.fn(),
  getReadablePlannerContext: vi.fn(),
  getViewerSession: vi.fn(),
  isMockAuthMode: vi.fn(),
  prepareTaskAttachmentAccountDeletion: vi.fn(),
  revokeCalendarConnectionsForAccountDeletion: vi.fn(),
  revokeGmailConnectionsForAccountDeletion: vi.fn(),
  revokeGithubConnectionsForAccountDeletion: vi.fn(),
  revokeLinearConnectionsForAccountDeletion: vi.fn(),
  revokeSlackBindingsForAccountDeletion: vi.fn(),
  revokeMcpAccessForAccountDeletion: vi.fn(),
  validPlannerSyncScopeToken: vi.fn()
}));

vi.mock("@uredan/auth/server", async (importOriginal) => {
  const original = await importOriginal<typeof AuthServerModule>();
  return {
    ...original,
    deleteCurrentAuthUser: accountMocks.deleteCurrentAuthUser,
    prepareCurrentAuthUserDeletion: accountMocks.prepareCurrentAuthUserDeletion
  };
});

vi.mock("@/lib/calendar-integration-service", async (importOriginal) => {
  const original = await importOriginal<typeof CalendarIntegrationServiceModule>();
  return {
    ...original,
    beginCalendarConnectionsForAccountDeletion:
      accountMocks.beginCalendarConnectionsForAccountDeletion,
    clearCalendarConnectionsForAccountDeletion:
      accountMocks.clearCalendarConnectionsForAccountDeletion,
    revokeCalendarConnectionsForAccountDeletion:
      accountMocks.revokeCalendarConnectionsForAccountDeletion
  };
});

vi.mock("@/lib/github-work-source-service", async (importOriginal) => {
  const original = await importOriginal<typeof GithubWorkSourceServiceModule>();
  return {
    ...original,
    revokeGithubConnectionsForAccountDeletion:
      accountMocks.revokeGithubConnectionsForAccountDeletion
  };
});

vi.mock("@/lib/gmail-integration-service", async (importOriginal) => {
  const original = await importOriginal<typeof GmailIntegrationServiceModule>();
  return {
    ...original,
    revokeGmailConnectionsForAccountDeletion: accountMocks.revokeGmailConnectionsForAccountDeletion
  };
});

vi.mock("@/lib/slack-integration-service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/slack-integration-service")>();
  return {
    ...original,
    revokeSlackBindingsForAccountDeletion: accountMocks.revokeSlackBindingsForAccountDeletion
  };
});

vi.mock("@/lib/linear-integration-service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/linear-integration-service")>();
  return {
    ...original,
    revokeLinearConnectionsForAccountDeletion:
      accountMocks.revokeLinearConnectionsForAccountDeletion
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
import { GmailIntegrationServiceError } from "@/lib/gmail-integration-service";

import { DELETE } from "./route";

const ownerId = "00000000-0000-4000-8000-000000000000";
const deletionClaimToken = "11111111-1111-4111-8111-111111111111";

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

describe("account deletion safety and connected access cleanup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    accountMocks.isMockAuthMode.mockReturnValue(false);
    accountMocks.prepareCurrentAuthUserDeletion.mockResolvedValue({ deleteCurrentUser: vi.fn() });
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
    accountMocks.getReadablePlannerContext.mockResolvedValue({});
    accountMocks.beginCalendarConnectionsForAccountDeletion.mockResolvedValue({
      claimToken: deletionClaimToken,
      claimExpiresAt: new Date("2026-08-09T15:05:00.000Z"),
      startedAt: new Date("2026-08-09T15:00:00.000Z")
    });
    accountMocks.clearCalendarConnectionsForAccountDeletion.mockResolvedValue(true);
    accountMocks.revokeMcpAccessForAccountDeletion.mockResolvedValue(undefined);
    accountMocks.revokeCalendarConnectionsForAccountDeletion.mockResolvedValue({
      remoteUnconfirmed: 0
    });
    accountMocks.revokeGmailConnectionsForAccountDeletion.mockResolvedValue({
      remoteUnconfirmed: 0
    });
    accountMocks.revokeGithubConnectionsForAccountDeletion.mockResolvedValue({
      remoteUnconfirmed: 0
    });
    accountMocks.revokeLinearConnectionsForAccountDeletion.mockResolvedValue({
      remoteUnconfirmed: 0
    });
    accountMocks.revokeSlackBindingsForAccountDeletion.mockResolvedValue(undefined);
    accountMocks.deleteCurrentAuthUser.mockResolvedValue(undefined);
  });

  it("revokes connected access, then deletes the Neon identity", async () => {
    const order: string[] = [];
    accountMocks.beginCalendarConnectionsForAccountDeletion.mockImplementation(async () => {
      order.push("calendar-fence");
      return {
        claimToken: deletionClaimToken,
        claimExpiresAt: new Date("2026-08-09T15:05:00.000Z"),
        startedAt: new Date("2026-08-09T15:00:00.000Z")
      };
    });
    accountMocks.revokeMcpAccessForAccountDeletion.mockImplementation(async () => {
      order.push("mcp");
    });
    accountMocks.revokeSlackBindingsForAccountDeletion.mockImplementation(async () => {
      order.push("slack");
    });
    accountMocks.revokeCalendarConnectionsForAccountDeletion.mockImplementation(async () => {
      order.push("calendar");
      return { remoteUnconfirmed: 0 };
    });
    accountMocks.revokeGmailConnectionsForAccountDeletion.mockImplementation(async () => {
      order.push("gmail");
      return { remoteUnconfirmed: 0 };
    });
    accountMocks.revokeGithubConnectionsForAccountDeletion.mockImplementation(async () => {
      order.push("github");
      return { remoteUnconfirmed: 0 };
    });
    accountMocks.revokeLinearConnectionsForAccountDeletion.mockImplementation(async () => {
      order.push("linear");
      return { remoteUnconfirmed: 0 };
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
      "calendar-fence",
      "calendar",
      "gmail",
      "github",
      "linear",
      "slack",
      "mcp",
      "attachments-prepare",
      "neon",
      "attachments-finalize"
    ]);
    expect(accountMocks.revokeMcpAccessForAccountDeletion).toHaveBeenCalledWith(ownerId);
    expect(accountMocks.revokeCalendarConnectionsForAccountDeletion).toHaveBeenCalledWith(
      ownerId,
      deletionClaimToken
    );
    expect(accountMocks.revokeGmailConnectionsForAccountDeletion).toHaveBeenCalledWith(ownerId);
    expect(accountMocks.revokeGithubConnectionsForAccountDeletion).toHaveBeenCalledWith(ownerId);
    expect(accountMocks.revokeSlackBindingsForAccountDeletion).toHaveBeenCalledWith(ownerId);
    expect(accountMocks.clearCalendarConnectionsForAccountDeletion).not.toHaveBeenCalled();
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
    expect(accountMocks.deleteCurrentAuthUser).not.toHaveBeenCalled();
    expect(accountMocks.clearCalendarConnectionsForAccountDeletion).toHaveBeenCalledWith(
      ownerId,
      deletionClaimToken
    );
  });

  it("stops before identity deletion when private attachment cleanup cannot be prepared", async () => {
    accountMocks.prepareTaskAttachmentAccountDeletion.mockRejectedValue(
      new Error("cleanup database unavailable")
    );

    const response = await DELETE(deletionRequest());

    expect(response.status).toBe(500);
    expect(accountMocks.deleteCurrentAuthUser).not.toHaveBeenCalled();
    expect(accountMocks.finalizeTaskAttachmentAccountDeletion).not.toHaveBeenCalled();
    expect(accountMocks.clearCalendarConnectionsForAccountDeletion).toHaveBeenCalledWith(
      ownerId,
      deletionClaimToken
    );
  });

  it("preserves recovery after Auth rejection and safely retries the same signed-in intent", async () => {
    accountMocks.deleteCurrentAuthUser.mockRejectedValueOnce(new Error("Auth deletion rejected"));

    expect((await DELETE(deletionRequest())).status).toBe(500);
    expect(accountMocks.finalizeTaskAttachmentAccountDeletion).not.toHaveBeenCalled();
    expect(accountMocks.clearCalendarConnectionsForAccountDeletion).toHaveBeenCalledWith(
      ownerId,
      deletionClaimToken
    );

    expect((await DELETE(deletionRequest())).status).toBe(204);
    expect(accountMocks.deleteCurrentAuthUser).toHaveBeenCalledTimes(2);
    expect(accountMocks.prepareTaskAttachmentAccountDeletion).toHaveBeenCalledTimes(2);
    expect(accountMocks.finalizeTaskAttachmentAccountDeletion).toHaveBeenCalledOnce();
    expect(accountMocks.clearCalendarConnectionsForAccountDeletion).toHaveBeenCalledOnce();
  });

  it("does not attempt to undo identity deletion after attachment finalization fails", async () => {
    accountMocks.finalizeTaskAttachmentAccountDeletion.mockRejectedValueOnce(
      new Error("queue unavailable")
    );

    expect((await DELETE(deletionRequest())).status).toBe(500);
    expect(accountMocks.deleteCurrentAuthUser).toHaveBeenCalledOnce();
    expect(accountMocks.prepareTaskAttachmentAccountDeletion).toHaveBeenCalledWith(ownerId);
    expect(accountMocks.clearCalendarConnectionsForAccountDeletion).not.toHaveBeenCalled();
  });

  it("rejects a missing session before any cleanup", async () => {
    accountMocks.getViewerSession.mockResolvedValue(null);

    expect((await DELETE(deletionRequest())).status).toBe(401);
    expect(accountMocks.beginCalendarConnectionsForAccountDeletion).not.toHaveBeenCalled();
    expect(accountMocks.deleteCurrentAuthUser).not.toHaveBeenCalled();
  });

  it("rejects an account or session switch before any cleanup", async () => {
    accountMocks.validPlannerSyncScopeToken.mockReturnValue(false);

    expect((await DELETE(deletionRequest())).status).toBe(409);
    expect(accountMocks.beginCalendarConnectionsForAccountDeletion).not.toHaveBeenCalled();
    expect(accountMocks.deleteCurrentAuthUser).not.toHaveBeenCalled();
  });

  it("rejects a foreign origin before looking up an account", async () => {
    const request = deletionRequest();
    request.headers.set("origin", "https://other.example");

    expect((await DELETE(request)).status).toBe(403);
    expect(accountMocks.getViewerSession).not.toHaveBeenCalled();
    expect(accountMocks.deleteCurrentAuthUser).not.toHaveBeenCalled();
  });

  it("does not accept client-supplied ownership", async () => {
    const request = new Request(deletionRequest(), {
      body: JSON.stringify({ scopeToken: "a".repeat(64), ownerId })
    });

    expect((await DELETE(request)).status).toBe(400);
    expect(accountMocks.beginCalendarConnectionsForAccountDeletion).not.toHaveBeenCalled();
    expect(accountMocks.deleteCurrentAuthUser).not.toHaveBeenCalled();
  });

  it("reports an uncertain identity mutation without claiming safe retry or rollback", async () => {
    const { AccountDeletionUnconfirmedError } = await import("@uredan/auth/server");
    accountMocks.deleteCurrentAuthUser.mockRejectedValueOnce(new AccountDeletionUnconfirmedError());
    const response = await DELETE(deletionRequest());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error:
        "Account deletion could not be confirmed. Reconnect and check your account before trying again."
    });
    expect(accountMocks.finalizeTaskAttachmentAccountDeletion).not.toHaveBeenCalled();
  });

  it.each(["configuration", "freshness"])(
    "stops %s preflight before local cleanup",
    async (failure) => {
      const { AccountDeletionUnavailableError, AccountDeletionSessionError } =
        await import("@uredan/auth/server");
      accountMocks.prepareCurrentAuthUserDeletion.mockRejectedValueOnce(
        failure === "freshness"
          ? new AccountDeletionSessionError()
          : new AccountDeletionUnavailableError()
      );
      const response = await DELETE(deletionRequest());
      expect(response.status).toBe(failure === "freshness" ? 403 : 503);
      expect(accountMocks.beginCalendarConnectionsForAccountDeletion).not.toHaveBeenCalled();
      expect(accountMocks.revokeCalendarConnectionsForAccountDeletion).not.toHaveBeenCalled();
      expect(accountMocks.deleteCurrentAuthUser).not.toHaveBeenCalled();
      expect(accountMocks.prepareTaskAttachmentAccountDeletion).not.toHaveBeenCalled();
    }
  );

  it("does not launch a second cleanup when another account deletion owns the fence", async () => {
    accountMocks.beginCalendarConnectionsForAccountDeletion.mockResolvedValue(null);

    const response = await DELETE(deletionRequest());

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: "Account deletion is already in progress."
    });
    expect(accountMocks.revokeCalendarConnectionsForAccountDeletion).not.toHaveBeenCalled();
    expect(accountMocks.revokeGmailConnectionsForAccountDeletion).not.toHaveBeenCalled();
    expect(accountMocks.revokeGithubConnectionsForAccountDeletion).not.toHaveBeenCalled();
    expect(accountMocks.clearCalendarConnectionsForAccountDeletion).not.toHaveBeenCalled();
    expect(accountMocks.deleteCurrentAuthUser).not.toHaveBeenCalled();
  });

  it("continues deletion after unconfirmed remote calendar cleanup when local purge succeeded", async () => {
    accountMocks.revokeCalendarConnectionsForAccountDeletion.mockResolvedValue({
      remoteUnconfirmed: 1
    });

    const response = await DELETE(deletionRequest());

    expect(response.status).toBe(204);
    expect(accountMocks.revokeMcpAccessForAccountDeletion).toHaveBeenCalledOnce();
    expect(accountMocks.deleteCurrentAuthUser).toHaveBeenCalledOnce();
  });

  it("continues deletion after unconfirmed remote Gmail cleanup when local purge succeeded", async () => {
    accountMocks.revokeGmailConnectionsForAccountDeletion.mockResolvedValue({
      remoteUnconfirmed: 2
    });

    const response = await DELETE(deletionRequest());

    expect(response.status).toBe(204);
    expect(accountMocks.revokeGithubConnectionsForAccountDeletion).toHaveBeenCalledOnce();
    expect(accountMocks.revokeMcpAccessForAccountDeletion).toHaveBeenCalledOnce();
    expect(accountMocks.deleteCurrentAuthUser).toHaveBeenCalledOnce();
  });

  it("stops identity deletion after local Linear purge fails and permits unconfirmed remote revocation", async () => {
    const { LinearIntegrationServiceError } = await import("@/lib/linear-integration-service");
    accountMocks.revokeLinearConnectionsForAccountDeletion.mockRejectedValueOnce(
      new LinearIntegrationServiceError("unavailable")
    );
    const failed = await DELETE(deletionRequest());
    expect(failed.status).toBe(503);
    expect(accountMocks.deleteCurrentAuthUser).not.toHaveBeenCalled();
    expect(accountMocks.clearCalendarConnectionsForAccountDeletion).toHaveBeenCalled();
    accountMocks.revokeLinearConnectionsForAccountDeletion.mockResolvedValueOnce({
      remoteUnconfirmed: 1
    });
    expect((await DELETE(deletionRequest())).status).toBe(204);
    expect(accountMocks.deleteCurrentAuthUser).toHaveBeenCalledOnce();
  });

  it("stops before later cleanup when local Gmail purge fails", async () => {
    accountMocks.revokeGmailConnectionsForAccountDeletion.mockRejectedValue(
      new GmailIntegrationServiceError("unavailable", "Gmail purge unavailable")
    );

    const response = await DELETE(deletionRequest());

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error: "Account deletion is temporarily unavailable because Gmail data could not be removed."
    });
    expect(accountMocks.revokeGithubConnectionsForAccountDeletion).not.toHaveBeenCalled();
    expect(accountMocks.revokeMcpAccessForAccountDeletion).not.toHaveBeenCalled();
    expect(accountMocks.deleteCurrentAuthUser).not.toHaveBeenCalled();
    expect(accountMocks.clearCalendarConnectionsForAccountDeletion).toHaveBeenCalledWith(
      ownerId,
      deletionClaimToken
    );
  });

  it("stops before other cleanup when local calendar purge fails", async () => {
    accountMocks.revokeCalendarConnectionsForAccountDeletion.mockRejectedValue(
      new Error("calendar purge unavailable")
    );

    const response = await DELETE(deletionRequest());

    expect(response.status).toBe(500);
    expect(accountMocks.revokeMcpAccessForAccountDeletion).not.toHaveBeenCalled();
    expect(accountMocks.revokeGmailConnectionsForAccountDeletion).not.toHaveBeenCalled();
    expect(accountMocks.revokeGithubConnectionsForAccountDeletion).not.toHaveBeenCalled();
    expect(accountMocks.deleteCurrentAuthUser).not.toHaveBeenCalled();
    expect(accountMocks.clearCalendarConnectionsForAccountDeletion).toHaveBeenCalledWith(
      ownerId,
      deletionClaimToken
    );
  });

  it("revokes AI access without payment dependencies", async () => {
    accountMocks.getReadablePlannerContext.mockResolvedValue({
      subscription: null
    });

    const response = await DELETE(deletionRequest());

    expect(response.status).toBe(204);
    expect(accountMocks.revokeMcpAccessForAccountDeletion).toHaveBeenCalledOnce();
    expect(accountMocks.deleteCurrentAuthUser).toHaveBeenCalledOnce();
  });
});
