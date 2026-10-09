import { describe, expect, it, vi } from "vitest";
import {
  createLinearRetentionApplication,
  createTrustedLinearRetentionPrincipal,
  createTrustedBrowserPrincipal,
  createMcpPrincipal,
  linearRetentionInputV1Schema,
  type LinearRetentionPrincipal,
  type LinearRetentionPort
} from "../src";
const owner = "91000000-0000-4000-8000-000000000001";
const otherOwner = "91000000-0000-4000-8000-000000000002";
const token = "92000000-0000-4000-8000-000000000001";
const otherToken = "92000000-0000-4000-8000-000000000002";
const empty = {
  skipped: false,
  expiredOAuthTransactions: 0,
  expiredObservations: 0,
  expiredUnlinkedMetadata: 0
};
function setup() {
  const port = {
    claimDueOwners: vi.fn().mockResolvedValue([{ ownerId: owner, claimToken: token }]),
    purgeExpired: vi.fn().mockResolvedValue(empty),
    completeOwner: vi.fn().mockResolvedValue(true),
    backlog: vi
      .fn()
      .mockResolvedValue({ pendingOwners: 0, backlogLimited: false, oldestPendingSeconds: 0 })
  } satisfies LinearRetentionPort;
  return {
    port,
    app: createLinearRetentionApplication(port),
    principal: createTrustedLinearRetentionPrincipal()
  };
}
describe("internal Linear retention application", () => {
  it.each([
    {},
    undefined,
    createTrustedBrowserPrincipal(owner),
    createMcpPrincipal(owner, ["tasks:read"], "synthetic-client")
  ])("rejects untrusted or user authority before repository access", async (principal) => {
    const { app, port } = setup();
    await expect(app.run(principal as LinearRetentionPrincipal)).rejects.toMatchObject({
      code: "AUTHENTICATION_REQUIRED"
    });
    expect(port.claimDueOwners).not.toHaveBeenCalled();
  });
  it("accepts no owner/limit/provider override", async () => {
    const { app, port, principal } = setup();
    for (const input of [{ ownerId: owner }, { limit: 500 }, { provider: "gmail" }])
      await expect(app.run(principal, input)).rejects.toMatchObject({ name: "ZodError" });
    expect(port.claimDueOwners).not.toHaveBeenCalled();
    expect(linearRetentionInputV1Schema.parse({})).toEqual({});
  });
  it("uses fixed bounds and returns only aggregate cleanup evidence", async () => {
    const { app, port, principal } = setup();
    port.purgeExpired.mockResolvedValue({
      ...empty,
      expiredOAuthTransactions: 7,
      expiredObservations: 3,
      expiredUnlinkedMetadata: 2
    });
    const result = await app.run(principal);
    expect(result).toEqual({
      claimed: 1,
      processed: 1,
      skipped: 0,
      failed: 0,
      expiredOAuthTransactions: 7,
      expiredObservations: 3,
      expiredUnlinkedMetadata: 2,
      pendingOwners: 0,
      backlogLimited: false,
      oldestPendingSeconds: 0,
      healthy: true
    });
    expect(port.claimDueOwners).toHaveBeenCalledWith(4);
    expect(port.purgeExpired).toHaveBeenCalledWith(owner, 100);
    expect(port.completeOwner).toHaveBeenCalledWith(owner, token);
    expect(JSON.stringify(result)).not.toContain(owner);
  });
  it("isolates one failed owner, releases claims and retains successful counts", async () => {
    const { app, port, principal } = setup();
    port.claimDueOwners.mockResolvedValue([
      { ownerId: owner, claimToken: token },
      { ownerId: otherOwner, claimToken: otherToken }
    ]);
    port.purgeExpired.mockImplementation(async (user) => {
      if (user === owner) throw new Error("private token/source payload");
      return { ...empty, expiredObservations: 8 };
    });
    const result = await app.run(principal);
    expect(result).toMatchObject({
      claimed: 2,
      processed: 1,
      failed: 1,
      expiredObservations: 8,
      healthy: false
    });
    expect(port.completeOwner).toHaveBeenCalledWith(owner, token);
    expect(port.completeOwner).toHaveBeenCalledWith(otherOwner, otherToken);
    expect(JSON.stringify(result)).not.toContain("private");
  });
  it("reports busy/deleting owners as skipped and preserves retry state", async () => {
    const { app, port, principal } = setup();
    port.purgeExpired.mockResolvedValue({ ...empty, skipped: true });
    port.backlog.mockResolvedValue({
      pendingOwners: 1,
      backlogLimited: false,
      oldestPendingSeconds: 600
    });
    expect(await app.run(principal)).toMatchObject({
      processed: 0,
      skipped: 1,
      failed: 0,
      pendingOwners: 1,
      healthy: true
    });
  });
  it.each([false, "error"])(
    "does not report successful processing after completion %s",
    async (value) => {
      const { app, port, principal } = setup();
      port.purgeExpired.mockResolvedValue({ ...empty, expiredOAuthTransactions: 3 });
      if (value === false) port.completeOwner.mockResolvedValue(false);
      else port.completeOwner.mockRejectedValue(new Error("private queue detail"));
      expect(await app.run(principal)).toMatchObject({
        processed: 0,
        failed: 1,
        expiredOAuthTransactions: 3,
        healthy: false
      });
    }
  );
  it.each([
    { pendingOwners: 1, backlogLimited: false, oldestPendingSeconds: 86400 },
    { pendingOwners: 1000, backlogLimited: true, oldestPendingSeconds: 5 }
  ])("marks overdue or clipped backlog unhealthy", async (backlog) => {
    const { app, port, principal } = setup();
    port.backlog.mockResolvedValue(backlog);
    expect((await app.run(principal)).healthy).toBe(false);
  });
  it("rejects forged/unbounded repository outputs without leaking them", async () => {
    const { app, port, principal } = setup();
    port.claimDueOwners.mockResolvedValue([
      { ownerId: owner, claimToken: token },
      { ownerId: owner, claimToken: otherToken }
    ]);
    await expect(app.run(principal)).rejects.toMatchObject({ name: "ZodError" });
    expect(port.purgeExpired).not.toHaveBeenCalled();
    port.claimDueOwners.mockResolvedValue([{ ownerId: owner, claimToken: token }]);
    port.purgeExpired.mockResolvedValue({ ...empty, expiredOAuthTransactions: 101 });
    expect(await app.run(principal)).toMatchObject({
      failed: 1,
      expiredOAuthTransactions: 0,
      healthy: false
    });
  });
  it("does not manufacture a healthy result when backlog inspection fails", async () => {
    const { app, port, principal } = setup();
    port.backlog.mockRejectedValue(new Error("database unavailable"));
    await expect(app.run(principal)).rejects.toThrow();
  });
});
