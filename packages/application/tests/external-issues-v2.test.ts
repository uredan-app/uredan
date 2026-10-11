import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  createTrustedApplicationPrincipal,
  externalIssueCapabilityRegistry,
  externalIssueRequestDigestV1,
  externalIssueRequestDigestV2,
  type ApplicationScope
} from "../src/index";
import { publicationFixture } from "./fixtures/issue-publication";

const scopes: ApplicationScope[] = [
  "tasks:read",
  "tasks:write",
  "external-issues:write",
  "external-issue-reviews:read"
];
describe("configured-default publication v2", () => {
  it("validates an exact v2 handle and confirmation without claiming preparation grants publication", async () => {
    const f = await publicationFixture(2);
    expect(f.prepared).toMatchObject({
      publicationAuthorized: false,
      destination: { version: 2, liveVerified: false }
    });
    const result = await f.applicationV2.publish(f.principal, f.publicationInput);
    expect(result).toMatchObject({ status: "linked", issue: f.ack });
    expect(f.events).toEqual(["begin", "protocol_ready", "ready", "create", "ack", "link"]);
    const reviewed = vi.mocked(f.portsV2.protocol.prepare).mock.calls[0]![1];
    expect(reviewed.binding.reviewVersion).toBe(2);
    expect(reviewed.review.destination.effectiveDefaultCandidate.name).toBe("Todo");
    const stored = [...f.records.values()][0]!;
    expect(stored.requestDigest).toBe(externalIssueRequestDigestV2(f.publicationInput));
    expect(stored.requestDigest).not.toBe(externalIssueRequestDigestV1(f.publicationInput));
    expect(JSON.stringify(stored)).not.toMatch(
      /reviewVersion|Explicit title|reviewHandle|exportedDescription/
    );
    expect(
      externalIssueCapabilityRegistry["external_issues.publish_v2"].mcp?.additionalScopes
    ).toEqual(["tasks:read", "tasks:write", "external-issue-reviews:read"]);
  });
  it("rejects cross-version handles and request replays before another dispatch", async () => {
    const f = await publicationFixture(2);
    await expect(f.application.publish(f.principal, f.publicationInput)).rejects.toMatchObject({
      code: "CONFLICT"
    });
    expect(f.create).not.toHaveBeenCalled();
    await f.applicationV2.publish(f.principal, f.publicationInput);
    await expect(f.application.publish(f.principal, f.publicationInput)).rejects.toMatchObject({
      code: "CONFLICT"
    });
    expect(f.create).toHaveBeenCalledOnce();
  });
  it.each(scopes)("requires current explicit %s authority", async (missing) => {
    const f = await publicationFixture(2);
    const principal = createTrustedApplicationPrincipal({
      subject: f.principal.ownerId,
      transport: "mcp",
      clientId: "synthetic",
      scopes: scopes.filter((s) => s !== missing)
    });
    await expect(f.applicationV2.publish(principal, f.publicationInput)).rejects.toMatchObject({
      code: "PERMISSION_DENIED"
    });
    expect(f.create).not.toHaveBeenCalled();
    expect(f.records.size).toBe(0);
  });
  it("serializes concurrent v2 browser/MCP requests with the same operation and rejects a changed export", async () => {
    const f = await publicationFixture(2);
    const principal = createTrustedApplicationPrincipal({
      subject: f.principal.ownerId,
      transport: "mcp",
      clientId: "synthetic",
      scopes
    });
    const results = await Promise.all([
      f.applicationV2.publish(f.principal, f.publicationInput),
      f.applicationV2.publish(principal, f.publicationInput)
    ]);
    expect(results.some((result) => result.status === "linked")).toBe(true);
    expect(f.create).toHaveBeenCalledOnce();
    expect(f.records.size).toBe(1);
    await expect(
      f.applicationV2.publish(f.principal, {
        ...f.publicationInput,
        fields: { ...f.publicationInput.fields, title: "Different" }
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(f.create).toHaveBeenCalledOnce();
  });
  it("recovers an unknown v2 reserved result through unchanged receipt semantics without publication or a fresh operation", async () => {
    const f = await publicationFixture(2);
    f.create.mockRejectedValueOnce(new Error("response lost"));
    expect(await f.applicationV2.publish(f.principal, f.publicationInput)).toMatchObject({
      status: "checking_creation"
    });
    vi.mocked(f.portsV2.assertAvailable).mockRejectedValue(new Error("disabled"));
    expect(await f.applicationV2.publish(f.principal, f.publicationInput)).toMatchObject({
      status: "checking_creation"
    });
    expect(await f.applicationV2.recover(f.principal, f.operationInput)).toMatchObject({
      status: "linked"
    });
    expect(f.create).toHaveBeenCalledOnce();
    expect(f.portsV2.protocol.resolve).toHaveBeenCalledOnce();
    await expect(
      f.applicationV2.publish(f.principal, { ...f.publicationInput, operationId: randomUUID() })
    ).rejects.toMatchObject({ code: "UNAVAILABLE" });
    expect(f.create).toHaveBeenCalledOnce();
  });
});
