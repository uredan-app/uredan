import { describe, expect, it, vi } from "vitest";
import {
  ApplicationError,
  createTrustedApplicationPrincipal,
  externalIssuePendingReadV1InputSchema,
  externalIssuePendingReadV1OutputSchema,
  type ApplicationScope
} from "../src/index";
import { publicationFixture, publicationIds as ids } from "./fixtures/issue-publication";

const input = { provider: "linear", taskId: ids.taskId };
const principal = (owner = ids.owner, scopes = ["tasks:read"] as ApplicationScope[]) =>
  createTrustedApplicationPrincipal({
    subject: owner,
    transport: "mcp",
    clientId: "synthetic",
    scopes
  });
async function pending() {
  const f = await publicationFixture();
  f.create.mockRejectedValueOnce(new Error("response lost"));
  await f.application.publish(f.principal, f.publicationInput);
  vi.clearAllMocks();
  return f;
}
describe("additive owned pending publication read", () => {
  it("discovers a minimal durable hold with only read scope, without entitlement or provider calls", async () => {
    const f = await pending();
    vi.mocked(f.ports.entitlements.canWrite).mockResolvedValue(false);
    vi.mocked(f.ports.assertAvailable).mockRejectedValue(new Error("disabled"));
    const review = vi
      .spyOn(f.ports.reviews, "validateReview")
      .mockRejectedValue(new Error("disabled"));
    const result = await f.application.execute(
      "external_issues.pending_read_v1",
      principal(),
      input
    );
    expect(result).toMatchObject({
      ...input,
      operation: {
        taskId: ids.taskId,
        status: "checking_creation",
        operationId: f.operationInput.operationId
      }
    });
    expect(f.ports.operations.findPendingForTask).toHaveBeenCalledWith(ids.owner, ids.taskId);
    expect(f.ports.assertPrincipalCurrent).toHaveBeenCalledTimes(2);
    expect(f.ports.entitlements.canWrite).not.toHaveBeenCalled();
    expect(f.ports.assertAvailable).not.toHaveBeenCalled();
    expect(review).not.toHaveBeenCalled();
    expect(f.ports.protocol.prepare).not.toHaveBeenCalled();
    expect(f.ports.protocol.resolve).not.toHaveBeenCalled();
    expect(f.create).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toMatch(/Digest|dispatchToken|grantRevision|Explicit title/);
  });
  it.each(["dispatching", "creation_uncertain", "provider_acknowledged"] as const)(
    "projects %s without provider access",
    async (state) => {
      const f = await pending();
      const row = [...f.records.values()][0]!;
      row.state = state;
      if (state === "provider_acknowledged")
        Object.assign(row, {
          issueId: f.ack.issueId,
          issueIdentifier: f.ack.issueIdentifier,
          issueUrl: f.ack.issueUrl
        });
      expect(await f.application.readPending(principal(), input)).toMatchObject({
        operation: {
          status: state === "provider_acknowledged" ? "link_pending" : "checking_creation"
        }
      });
    }
  );
  it("returns an explicit null wrapper for no owned pending record and excludes terminal receipts", async () => {
    const f = await publicationFixture();
    expect(await f.application.readPending(principal(), input)).toEqual({
      ...input,
      operation: null
    });
    await f.application.publish(f.principal, f.publicationInput);
    expect(await f.application.readPending(principal(), input)).toEqual({
      ...input,
      operation: null
    });
    expect(await f.application.readPending(principal(ids.viewer), input)).toEqual({
      ...input,
      operation: null
    });
  });
  it.each(["owner", "task", "terminal", "malformed"])(
    "fails closed on %s storage substitution",
    async (kind) => {
      const f = await pending();
      const row = { ...[...f.records.values()][0]! };
      if (kind === "owner") row.ownerId = ids.viewer;
      if (kind === "task") row.taskId = ids.viewer;
      if (kind === "terminal") row.state = "not_created";
      if (kind === "malformed") row.dispatchToken = "bad";
      vi.mocked(f.ports.operations.findPendingForTask).mockResolvedValue(row);
      await expect(f.application.readPending(principal(), input)).rejects.toMatchObject({
        code: "UNAVAILABLE"
      });
    }
  );
  it.each([1, 2])("rejects revoked authority at current-principal check %s", async (call) => {
    const f = await pending();
    const current = vi.mocked(f.ports.assertPrincipalCurrent);
    if (call === 2) current.mockResolvedValueOnce(undefined);
    current.mockRejectedValueOnce(new ApplicationError("PERMISSION_DENIED", "revoked"));
    await expect(f.application.readPending(principal(), input)).rejects.toMatchObject({
      code: "PERMISSION_DENIED"
    });
    expect(f.ports.operations.findPendingForTask).toHaveBeenCalledTimes(call - 1);
  });
  it("requires a trusted task-read principal before storage", async () => {
    const f = await pending();
    await expect(
      f.application.readPending(principal(ids.owner, ["tasks:write"]), input)
    ).rejects.toMatchObject({
      code: "PERMISSION_DENIED"
    });
    await expect(
      f.application.readPending({ ...f.principal } as never, input)
    ).rejects.toMatchObject({ code: "AUTHENTICATION_REQUIRED" });
    expect(f.ports.operations.findPendingForTask).not.toHaveBeenCalled();
  });
  it("has strict content-free input and correlated output schemas", () => {
    expect(
      externalIssuePendingReadV1InputSchema.safeParse({ ...input, ownerId: ids.owner }).success
    ).toBe(false);
    expect(
      externalIssuePendingReadV1InputSchema.safeParse({ ...input, operationId: ids.owner }).success
    ).toBe(false);
    expect(
      externalIssuePendingReadV1OutputSchema.safeParse({ ...input, operation: null }).success
    ).toBe(true);
    expect(
      externalIssuePendingReadV1OutputSchema.safeParse({ ...input, operation: null, secret: "no" })
        .success
    ).toBe(false);
  });
});
