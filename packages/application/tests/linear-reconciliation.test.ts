import { describe, expect, it, vi } from "vitest";
import {
  createLinearReconciliationApplication,
  createTrustedLinearReconciliationPrincipal,
  createTrustedLinearRetentionPrincipal,
  createTrustedBrowserPrincipal,
  createMcpPrincipal,
  type LinearReconciliationPrincipal
} from "../src";
const owner = "91000000-0000-4000-8000-000000000001",
  account = "91000000-0000-4000-8000-000000000002",
  other = "91000000-0000-4000-8000-000000000003";
function setup() {
  const port = {
    backlog: vi.fn(),
    configured: vi.fn(() => true),
    claimDueConnections: vi.fn().mockResolvedValue([{ ownerId: owner, connectionId: account }]),
    refresh: vi.fn().mockResolvedValue({
      status: "confirmed",
      accountId: account,
      resourceCount: 2,
      confirmedAt: "2026-10-09T16:00:00Z"
    })
  };
  port.backlog = vi.fn().mockResolvedValue({
    pendingConnections: 0,
    oldestSyncSeconds: 0,
    oldestReconciliationSeconds: 0,
    backlogLimited: false
  });
  return {
    port,
    app: createLinearReconciliationApplication(port),
    principal: createTrustedLinearReconciliationPrincipal()
  };
}
describe("trusted scheduled Linear reconciliation", () => {
  it.each([
    { oldestSyncSeconds: 3600 },
    { oldestReconciliationSeconds: 14400 },
    { backlogLimited: true }
  ])(
    "reports stalled freshness or clipped capacity as unhealthy even after successful requests",
    async (signal) => {
      const t = setup();
      t.port.backlog.mockResolvedValue({
        pendingConnections: 4,
        oldestSyncSeconds: 0,
        oldestReconciliationSeconds: 0,
        backlogLimited: false,
        ...signal
      });
      expect(await t.app.run(t.principal)).toMatchObject({
        confirmed: 1,
        failed: 0,
        healthy: false
      });
    }
  );
  it.each([
    {},
    undefined,
    createTrustedBrowserPrincipal(owner),
    createMcpPrincipal(owner, ["tasks:read"], "synthetic-client"),
    createTrustedLinearRetentionPrincipal()
  ])("rejects unrelated authority before any work", async (value) => {
    const t = setup();
    await expect(t.app.run(value as LinearReconciliationPrincipal)).rejects.toMatchObject({
      code: "AUTHENTICATION_REQUIRED"
    });
    expect(t.port.configured).not.toHaveBeenCalled();
    expect(t.port.claimDueConnections).not.toHaveBeenCalled();
  });
  it("does not access stored accounts/providers when registration/read rollout is absent", async () => {
    const t = setup();
    t.port.configured.mockReturnValue(false);
    expect(await t.app.run(t.principal)).toEqual({
      configured: false,
      attempted: 0,
      confirmed: 0,
      deferred: 0,
      failed: 0,
      resources: 0,
      pendingConnections: 0,
      oldestSyncSeconds: 0,
      oldestReconciliationSeconds: 0,
      backlogLimited: false,
      healthy: true
    });
    expect(t.port.claimDueConnections).not.toHaveBeenCalled();
    expect(t.port.refresh).not.toHaveBeenCalled();
  });
  it("rejects client scope, account and batch overrides", async () => {
    const t = setup();
    for (const input of [{ ownerId: owner }, { accountId: account }, { limit: 25 }, { scope: {} }])
      await expect(t.app.run(t.principal, input)).rejects.toMatchObject({ name: "ZodError" });
    expect(t.port.claimDueConnections).not.toHaveBeenCalled();
  });
  it("isolates failed accounts and returns only bounded aggregates", async () => {
    const t = setup();
    t.port.claimDueConnections.mockResolvedValue([
      { ownerId: owner, connectionId: account },
      { ownerId: owner, connectionId: other }
    ]);
    t.port.refresh.mockImplementation(async (_owner, connection) => {
      if (connection === other) throw new Error("private credential/source payload");
      return {
        status: "confirmed",
        accountId: account,
        resourceCount: 2,
        confirmedAt: "2026-10-09T16:00:00Z"
      };
    });
    const result = await t.app.run(t.principal);
    expect(result).toEqual({
      configured: true,
      attempted: 2,
      confirmed: 1,
      deferred: 0,
      failed: 1,
      resources: 2,
      pendingConnections: 0,
      oldestSyncSeconds: 0,
      oldestReconciliationSeconds: 0,
      backlogLimited: false,
      healthy: false
    });
    expect(t.port.claimDueConnections).toHaveBeenCalledWith(4);
    expect(JSON.stringify(result)).not.toContain(owner);
    expect(JSON.stringify(result)).not.toContain("private");
  });
  it.each(["coalesced", "deferred", "not_configured"])(
    "does not report %s as confirmed",
    async (status) => {
      const t = setup();
      t.port.refresh.mockResolvedValue({
        status,
        accountId: account,
        ...(status === "not_configured" ? {} : { retryAt: "2026-10-09T16:01:00Z" })
      });
      expect(await t.app.run(t.principal)).toMatchObject({
        confirmed: 0,
        deferred: 1,
        healthy: true
      });
    }
  );
  it("rejects duplicate/oversized claimed authority before provider requests", async () => {
    const t = setup();
    t.port.claimDueConnections.mockResolvedValue([
      { ownerId: owner, connectionId: account },
      { ownerId: owner, connectionId: account }
    ]);
    await expect(t.app.run(t.principal)).rejects.toMatchObject({ name: "ZodError" });
    expect(t.port.refresh).not.toHaveBeenCalled();
  });
  it("does not accept a foreign acknowledgement or an unbounded result", async () => {
    const t = setup();
    for (const result of [
      {
        status: "confirmed",
        accountId: other,
        resourceCount: 2,
        confirmedAt: "2026-10-09T16:00:00Z"
      },
      {
        status: "confirmed",
        accountId: account,
        resourceCount: 7501,
        confirmedAt: "2026-10-09T16:00:00Z"
      }
    ]) {
      t.port.refresh.mockResolvedValue(result);
      expect(await t.app.run(t.principal)).toMatchObject({
        confirmed: 0,
        failed: 1,
        healthy: false
      });
    }
  });
  it("does not pretend database selection failure is healthy", async () => {
    const t = setup();
    t.port.claimDueConnections.mockRejectedValue(new Error("database unavailable"));
    await expect(t.app.run(t.principal)).rejects.toThrow();
    expect(t.port.refresh).not.toHaveBeenCalled();
  });
});
