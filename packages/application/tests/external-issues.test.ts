import { randomUUID } from "node:crypto";
import { z } from "zod";
import { describe, expect, it, vi } from "vitest";
import {
  ApplicationError,
  createTrustedApplicationPrincipal,
  createTrustedBrowserPrincipal,
  externalIssuePublishV1InputSchema,
  externalIssueOperationV1OutputSchema,
  externalIssueRequestDigestV1,
  externalIssueCapabilityRegistry,
  issueReviewCapabilityRegistry,
  linearUuidSchema,
  linearGrantedScopesSchema,
  type ApplicationScope
} from "../src/index";
import { publicationFixture, publicationIds as ids } from "./fixtures/issue-publication";

const client = (scopes: ApplicationScope[], ownerId = ids.owner) =>
  createTrustedApplicationPrincipal({
    subject: ownerId,
    transport: "mcp",
    clientId: "synthetic-client",
    scopes
  });
const scopes: ApplicationScope[] = [
  "tasks:read",
  "tasks:write",
  "external-issue-reviews:read",
  "external-issues:write"
];
describe("explicit external issue publication coordinator", () => {
  it("binds the exact reviewed export, persists before a single call, acknowledges before linking, and reveals only a minimal receipt", async () => {
    const f = await publicationFixture();
    const result = await f.application.publish(f.principal, f.publicationInput);
    expect(result).toMatchObject({ status: "linked", taskId: ids.taskId, issue: f.ack });
    expect(f.events).toEqual(["begin", "protocol_ready", "ready", "create", "ack", "link"]);
    expect(f.create).toHaveBeenCalledTimes(1);
    expect(vi.mocked(f.ports.protocol.prepare).mock.calls[0]?.[1].review.exportedDescription).toBe(
      `[Open in Uredan](https://app.uredan.test/planner?task=${ids.taskId})`
    );
    const persisted = [...f.records.values()][0]!;
    const serialized = JSON.stringify(persisted);
    for (const forbidden of ["Explicit title", "description", "reviewHandle", "accessToken"])
      expect(serialized).not.toContain(forbidden);
    expect(JSON.stringify(result)).not.toMatch(/dispatchToken|Digest|grantRevision|reviewHandle/);
    expect(
      externalIssueOperationV1OutputSchema.safeParse({
        ...result,
        dispatchToken: persisted.dispatchToken
      }).success
    ).toBe(false);
  });
  it("runs identical browser and explicitly scoped MCP semantics", async () => {
    const f = await publicationFixture();
    expect(await f.application.publish(client(scopes), f.publicationInput)).toMatchObject({
      status: "linked"
    });
    expect(await f.application.read(client(["tasks:read"]), f.operationInput)).toMatchObject({
      status: "linked"
    });
  });
  it.each(scopes)("rejects missing %s before any operation/provider port", async (missing) => {
    const f = await publicationFixture();
    await expect(
      f.application.publish(client(scopes.filter((s) => s !== missing)), f.publicationInput)
    ).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(f.ports.operations.begin).not.toHaveBeenCalled();
    expect(f.create).not.toHaveBeenCalled();
  });
  it.each(["browser", "mcp"] as const)(
    "rejects forged principals (%s) and provider presentation authority",
    async (transport) => {
      const f = await publicationFixture();
      await expect(
        f.application.publish({ ...f.principal, transport } as never, f.publicationInput)
      ).rejects.toMatchObject({ code: "AUTHENTICATION_REQUIRED" });
      const provider = createTrustedApplicationPrincipal({
        subject: ids.owner,
        transport: "provider",
        clientId: "synthetic-provider",
        scopes
      });
      await expect(f.application.publish(provider, f.publicationInput)).rejects.toMatchObject({
        code: "PERMISSION_DENIED"
      });
      expect(f.create).not.toHaveBeenCalled();
    }
  );
  it("rejects a foreign owner and read-only publication", async () => {
    const f = await publicationFixture();
    await expect(
      f.application.publish(createTrustedBrowserPrincipal(randomUUID()), f.publicationInput)
    ).rejects.toMatchObject({ code: "CONFLICT" });
    vi.mocked(f.ports.entitlements.canWrite).mockResolvedValue(false);
    await expect(f.application.publish(f.principal, f.publicationInput)).rejects.toMatchObject({
      code: "READ_ONLY"
    });
    expect(f.create).not.toHaveBeenCalled();
  });
  it.each(["reviewDigest", "contentDigest"] as const)(
    "rejects an unconfirmed %s and changed content",
    async (field) => {
      const f = await publicationFixture();
      await expect(
        f.application.publish(f.principal, {
          ...f.publicationInput,
          confirmation: { ...f.publicationInput.confirmation, [field]: "c".repeat(64) }
        })
      ).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(
        f.application.publish(f.principal, {
          ...f.publicationInput,
          fields: { title: "Changed", description: "" }
        })
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect(f.ports.operations.begin).not.toHaveBeenCalled();
    }
  );
  it.each(["ownerId", "conformanceDigest", "recoveryIssueId", "issueId", "credentials"])(
    "rejects client-supplied %s",
    async (field) => {
      const f = await publicationFixture();
      expect(
        externalIssuePublishV1InputSchema.safeParse({ ...f.publicationInput, [field]: ids.owner })
          .success
      ).toBe(false);
      await expect(
        f.application.publish(f.principal, { ...f.publicationInput, [field]: ids.owner })
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    }
  );
  it("requires a renewed review after scope upgrade and never interprets preparation as publication authority", async () => {
    const f = await publicationFixture();
    f.connection.grantedScopes = ["read"];
    f.connection.grantRevision++;
    await expect(f.application.publish(f.principal, f.publicationInput)).rejects.toMatchObject({
      code: "CONFLICT"
    });
    const input = {
      provider: f.publicationInput.provider,
      taskId: ids.taskId,
      taskVersion: 0,
      connectionId: ids.account,
      teamId: ids.teamId,
      projectId: null,
      fields: f.publicationInput.fields
    };
    const review = await f.reviewApplication.prepare(f.principal, input);
    expect(review.publicationAuthorized).toBe(false);
    await expect(
      f.application.publish(f.principal, {
        ...f.publicationInput,
        reviewHandle: review.reviewHandle,
        confirmation: { ...f.publicationInput.confirmation, reviewDigest: review.reviewDigest }
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(f.ports.protocol.prepare).not.toHaveBeenCalled();
  });
  it("replays an exact operation after expiry or disconnect without a review or another create", async () => {
    const f = await publicationFixture();
    await f.application.publish(f.principal, f.publicationInput);
    f.setTime(new Date("2026-10-10T20:00:00Z"));
    f.connection.grantRevision++;
    f.task.version++;
    f.task.hasLinearSource = true;
    vi.mocked(f.ports.assertAvailable).mockRejectedValue(new Error("Disabled"));
    expect(
      await f.application.publish(f.principal, {
        ...f.publicationInput,
        reviewHandle: "expired".repeat(10)
      })
    ).toMatchObject({ status: "linked" });
    expect(f.create).toHaveBeenCalledTimes(1);
    expect(f.ports.operations.linkAcknowledgedIssue).toHaveBeenCalledTimes(1);
    await expect(
      f.application.publish(f.principal, {
        ...f.publicationInput,
        fields: { title: "New intent", description: "" }
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(externalIssueRequestDigestV1(f.publicationInput)).toBe(
      externalIssueRequestDigestV1({ ...f.publicationInput, reviewHandle: "replacement".repeat(8) })
    );
  });
  it("concurrent identical operations send once, and another operation for the task cannot dispatch", async () => {
    const f = await publicationFixture();
    const results = await Promise.all([
      f.application.publish(f.principal, f.publicationInput),
      f.application.publish(f.principal, f.publicationInput)
    ]);
    expect(
      results.every((r) => ["linked", "checking_creation", "link_pending"].includes(r.status))
    ).toBe(true);
    expect(f.create).toHaveBeenCalledTimes(1);
    const g = await publicationFixture();
    g.create.mockRejectedValue(new Error("Unknown"));
    await g.application.publish(g.principal, g.publicationInput);
    await expect(
      g.application.publish(g.principal, { ...g.publicationInput, operationId: randomUUID() })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(g.create).toHaveBeenCalledTimes(1);
  });
  it.each(["task", "grant", "catalog", "entitlement", "protocol", "database", "principal"])(
    "does not send after a %s change during final preflight",
    async (change) => {
      const f = await publicationFixture();
      f.ports.operations.begin = vi.fn<typeof f.ports.operations.begin>(async (owner, intent) => {
        const row = {
          ...intent,
          ownerId: owner,
          dispatchToken: randomUUID(),
          dispatchExpiresAt: new Date(f.getTime().getTime() + 120000),
          state: "dispatching" as const,
          issueId: null,
          issueIdentifier: null,
          issueUrl: null,
          linkedSourceId: null,
          updatedAt: f.getTime()
        };
        f.records.set(row.operationId, row);
        if (change === "principal")
          vi.mocked(f.ports.assertPrincipalCurrent).mockRejectedValue(
            new ApplicationError("AUTHENTICATION_REQUIRED", "Session expired.")
          );
        if (change === "task") f.task.version++;
        if (change === "grant") f.connection.grantRevision++;
        if (change === "catalog") f.destination.team.name = "Renamed team";
        if (change === "entitlement")
          vi.mocked(f.ports.entitlements.canWrite).mockResolvedValue(false);
        if (change === "protocol")
          f.assertReady.mockRejectedValue(new Error("Certificate withdrawn"));
        if (change === "database")
          vi.mocked(f.ports.operations.assertDispatchReady).mockRejectedValue(
            new ApplicationError("CONFLICT", "Authority changed.")
          );
        return { kind: "dispatch", operation: structuredClone(row) };
      });
      expect(await f.application.publish(f.principal, f.publicationInput)).toMatchObject({
        status: "not_created"
      });
      expect(f.create).not.toHaveBeenCalled();
      expect(f.ports.operations.recordRequestNotSent).toHaveBeenCalledOnce();
    }
  );
  it("cannot record noncreation when a preflight stalls beyond its lease", async () => {
    const f = await publicationFixture();
    f.assertReady.mockImplementation(async () => {
      f.setTime(new Date(f.getTime().getTime() + 121000));
    });
    expect(await f.application.publish(f.principal, f.publicationInput)).toMatchObject({
      status: "checking_creation"
    });
    expect(f.create).not.toHaveBeenCalled();
    expect(await f.application.publish(f.principal, f.publicationInput)).toMatchObject({
      status: "checking_creation"
    });
  });
  it.each([
    null,
    {},
    { success: true },
    { errors: [{ message: "private provider error" }] },
    { ...ids, issueId: ids.taskId },
    {
      issueId: ids.taskId,
      workspaceId: ids.workspace,
      teamId: ids.teamId,
      projectId: null,
      issueIdentifier: "ENG-23",
      issueUrl: "https://linear.app/synthetic/issue/ENG-23/x"
    }
  ])(
    "retains uncertain creation for malformed, partial or wrong exact results (%j)",
    async (result) => {
      const f = await publicationFixture();
      f.create.mockResolvedValue(result as never);
      expect(await f.application.publish(f.principal, f.publicationInput)).toMatchObject({
        status: "checking_creation",
        issue: null
      });
      expect(f.ports.operations.acknowledge).not.toHaveBeenCalled();
      expect(f.ports.operations.recordRequestNotSent).not.toHaveBeenCalled();
      await f.application.publish(f.principal, f.publicationInput);
      expect(f.create).toHaveBeenCalledTimes(1);
    }
  );
  it("holds a lost response or acknowledgement-write failure without falsely reporting failure or re-creating", async () => {
    const f = await publicationFixture();
    f.create.mockRejectedValue(new Error("private timeout"));
    expect(await f.application.publish(f.principal, f.publicationInput)).toMatchObject({
      status: "checking_creation"
    });
    expect(f.ports.operations.markUncertain).toHaveBeenCalledOnce();
    const g = await publicationFixture();
    vi.mocked(g.ports.operations.acknowledge).mockRejectedValue(
      new Error("private database failure")
    );
    expect(await g.application.publish(g.principal, g.publicationInput)).toMatchObject({
      status: "checking_creation"
    });
    expect(g.ports.operations.linkAcknowledgedIssue).not.toHaveBeenCalled();
  });
  it("recovers local linking without provider access, a fresh review or changed task fields", async () => {
    const f = await publicationFixture();
    vi.mocked(f.ports.operations.linkAcknowledgedIssue).mockRejectedValueOnce(
      new Error("Rollback")
    );
    expect(await f.application.publish(f.principal, f.publicationInput)).toMatchObject({
      status: "link_pending",
      issue: f.ack
    });
    f.task.version++;
    f.task.state = "trashed";
    f.connection.grantRevision++;
    vi.mocked(f.ports.assertAvailable).mockRejectedValue(new Error("Disconnected"));
    expect(
      await f.application.recover(
        client(["tasks:read", "tasks:write", "external-issues:write"]),
        f.operationInput
      )
    ).toMatchObject({ status: "linked" });
    expect(f.create).toHaveBeenCalledTimes(1);
    expect(f.ports.protocol.resolve).not.toHaveBeenCalled();
  });
  it("keeps acknowledgement pending if entitlement expires after creation; retained state is still readable", async () => {
    const f = await publicationFixture();
    f.create.mockImplementation(async () => {
      vi.mocked(f.ports.entitlements.canWrite).mockResolvedValue(false);
      return f.ack;
    });
    expect(await f.application.publish(f.principal, f.publicationInput)).toMatchObject({
      status: "link_pending"
    });
    expect(await f.application.read(client(["tasks:read"]), f.operationInput)).toMatchObject({
      status: "link_pending"
    });
    await expect(f.application.recover(f.principal, f.operationInput)).rejects.toMatchObject({
      code: "READ_ONLY"
    });
    expect(f.ports.operations.linkAcknowledgedIssue).not.toHaveBeenCalled();
  });
  it("resolves only the stored certified exact UUID after uncertainty, without creating again", async () => {
    const f = await publicationFixture();
    f.create.mockRejectedValue(new Error("Response lost"));
    await f.application.publish(f.principal, f.publicationInput);
    expect(await f.application.recover(f.principal, f.operationInput)).toMatchObject({
      status: "linked",
      issue: f.ack
    });
    expect(vi.mocked(f.ports.protocol.resolve).mock.calls[0]?.[1]).toMatchObject({
      recoveryIssueId: f.ack.issueId,
      conformanceDigest: "b".repeat(64)
    });
    expect(f.create).toHaveBeenCalledTimes(1);
  });
  it.each(["absent", "revoked", "certificate", "wrong_identity", "no_reserved_identity"])(
    "does not infer absence or retry when recovery is %s",
    async (condition) => {
      const f = await publicationFixture();
      f.create.mockRejectedValue(new Error("Unknown"));
      await f.application.publish(f.principal, f.publicationInput);
      if (condition === "absent") vi.mocked(f.ports.protocol.resolve).mockResolvedValue(null);
      if (condition === "revoked")
        vi.mocked(f.ports.protocol.resolve).mockRejectedValue(new Error("Denied"));
      if (condition === "certificate")
        vi.mocked(f.ports.protocol.resolve).mockResolvedValue({
          conformanceDigest: "c".repeat(64),
          acknowledgement: f.ack
        });
      if (condition === "wrong_identity")
        vi.mocked(f.ports.protocol.resolve).mockResolvedValue({
          conformanceDigest: "b".repeat(64),
          acknowledgement: { ...f.ack, issueId: ids.taskId }
        });
      if (condition === "no_reserved_identity")
        f.records.get(f.publicationInput.operationId)!.recoveryIssueId = null;
      expect(await f.application.recover(f.principal, f.operationInput)).toMatchObject({
        status: "checking_creation",
        issue: null
      });
      expect(f.create).toHaveBeenCalledTimes(1);
      expect(f.ports.operations.recordRequestNotSent).not.toHaveBeenCalled();
    }
  );
  it("does not query an unknown result after client authorization is revoked during the operation read", async () => {
    const f = await publicationFixture();
    f.create.mockRejectedValue(new Error("Unknown"));
    await f.application.publish(f.principal, f.publicationInput);
    const getForTask = f.ports.operations.getForTask;
    f.ports.operations.getForTask = vi.fn(async (...args: Parameters<typeof getForTask>) => {
      const row = await getForTask(...args);
      vi.mocked(f.ports.assertPrincipalCurrent).mockRejectedValue(
        new ApplicationError("PERMISSION_DENIED", "Client revoked.")
      );
      return row;
    });
    expect(await f.application.recover(f.principal, f.operationInput)).toMatchObject({
      status: "checking_creation"
    });
    expect(f.ports.protocol.resolve).not.toHaveBeenCalled();
    expect(f.create).toHaveBeenCalledTimes(1);
  });

  it("returns indistinguishable not-found for wrong owner, task and operation; read needs only read authority", async () => {
    const f = await publicationFixture();
    await f.application.publish(f.principal, f.publicationInput);
    for (const [principal, input] of [
      [client(["tasks:read"], randomUUID()), f.operationInput],
      [client(["tasks:read"]), { ...f.operationInput, taskId: randomUUID() }],
      [client(["tasks:read"]), { ...f.operationInput, operationId: randomUUID() }]
    ] as const)
      await expect(f.application.read(principal, input)).rejects.toMatchObject({
        code: "NOT_FOUND"
      });
    expect(await f.application.read(client(["tasks:read"]), f.operationInput)).toMatchObject({
      status: "linked"
    });
  });
  it("advertises complete JSON discovery schemas while retaining UUID, scope and line-ending normalization", () => {
    for (const capability of [
      ...Object.values(externalIssueCapabilityRegistry),
      issueReviewCapabilityRegistry["external_issue_reviews.prepare_v1"]
    ]) {
      for (const io of ["input", "output"] as const)
        expect(
          z.toJSONSchema(io === "input" ? capability.schemas.input : capability.schemas.output, {
            io,
            target: "draft-7"
          })
        ).toMatchObject({ type: "object", additionalProperties: false });
    }
    expect(linearUuidSchema.parse("A1000000-0000-4000-8000-000000000001")).toBe(
      "a1000000-0000-4000-8000-000000000001"
    );
    expect(linearGrantedScopesSchema.parse(["issues:create", "read"])).toEqual([
      "read",
      "issues:create"
    ]);
  });

  it("registers versioned browser/MCP parity and a distinct least-privilege publication scope", () => {
    expect(externalIssueCapabilityRegistry["external_issues.publish_v1"]).toMatchObject({
      mode: "write",
      mcp: {
        scope: "external-issues:write",
        additionalScopes: ["tasks:read", "tasks:write", "external-issue-reviews:read"]
      }
    });
    expect(externalIssueCapabilityRegistry["external_issues.operation_read_v1"]).toMatchObject({
      mode: "read",
      mcp: { scope: "tasks:read", additionalScopes: [] }
    });
    expect(externalIssueCapabilityRegistry["external_issues.recover_v1"]).toMatchObject({
      mode: "write",
      mcp: { scope: "external-issues:write", additionalScopes: ["tasks:read", "tasks:write"] }
    });
  });
});
