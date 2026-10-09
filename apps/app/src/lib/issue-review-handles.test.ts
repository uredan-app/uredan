import { describe, expect, it } from "vitest";
import type { IssueReviewBindingV1 } from "@uredan/application";

import { createIssueReviewHandles } from "./issue-review-handles";
import { encryptLinearSecret, linearKeyVersion } from "./linear-secret-envelope";

const owner = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const clock = new Date("2026-10-09T18:00:00.000Z");
const key = Buffer.alloc(32, 21);
const version = linearKeyVersion(key);
const keys = { activeKeyVersion: version, keys: new Map([[version, key]]) };
const binding: IssueReviewBindingV1 = {
  reviewVersion: 1,
  provider: "linear",
  taskId: other,
  taskVersion: 0,
  connectionId: owner,
  providerSubjectId: other,
  workspaceId: owner,
  viewerId: other,
  grantRevision: 1,
  scopeVersion: 1,
  policyDigest: "a".repeat(64),
  teamId: other,
  projectId: null,
  catalogDigest: "b".repeat(64),
  contentDigest: "c".repeat(64),
  reviewDigest: "d".repeat(64),
  issuedAt: clock.toISOString(),
  expiresAt: new Date(clock.getTime() + 600_000).toISOString()
};
describe("opaque issue-review handles", () => {
  it("encrypts only content-free binding and uses fresh nonces", async () => {
    const handles = createIssueReviewHandles(keys, () => clock);
    const token = await handles.seal(owner, binding);
    expect(token.length).toBeLessThan(4_096);
    expect(Buffer.from(token, "base64url").toString()).not.toContain(other);
    expect(await handles.open(owner, token)).toEqual(binding);
    expect(await handles.seal(owner, binding)).not.toBe(token);
  });
  it("binds the owner and rejects ciphertext tampering", async () => {
    const handles = createIssueReviewHandles(keys, () => clock);
    const token = await handles.seal(owner, binding);
    await expect(handles.open(other, token)).rejects.toThrow();
    const envelope = JSON.parse(Buffer.from(token, "base64url").toString());
    envelope.ciphertext = `${envelope.ciphertext[0] === "A" ? "B" : "A"}${envelope.ciphertext.slice(1)}`;
    await expect(
      handles.open(owner, Buffer.from(JSON.stringify(envelope)).toString("base64url"))
    ).rejects.toThrow();
  });
  it("does not accept tokens sealed for provider credentials or OAuth state", async () => {
    for (const purpose of ["provider-token", "oauth-transaction"] as const) {
      const envelope = encryptLinearSecret(
        JSON.stringify(binding),
        { ownerId: owner, connectionId: owner, purpose },
        keys
      );
      await expect(
        createIssueReviewHandles(keys, () => clock).open(
          owner,
          Buffer.from(JSON.stringify(envelope)).toString("base64url")
        )
      ).rejects.toThrow();
    }
  });
  it("accepts old keys during rotation and rejects after removal", async () => {
    const token = await createIssueReviewHandles(keys, () => clock).seal(owner, binding);
    const fresh = Buffer.alloc(32, 42);
    const freshVersion = linearKeyVersion(fresh);
    const rotated = {
      activeKeyVersion: freshVersion,
      keys: new Map([
        [freshVersion, fresh],
        [version, key]
      ])
    };
    expect(await createIssueReviewHandles(rotated, () => clock).open(owner, token)).toEqual(
      binding
    );
    rotated.keys.delete(version);
    await expect(
      createIssueReviewHandles(rotated, () => clock).open(owner, token)
    ).rejects.toThrow();
  });
  it("expires exactly at ten minutes, rejects future issuance and invalid deadlines", async () => {
    const token = await createIssueReviewHandles(keys, () => clock).seal(owner, binding);
    await expect(
      createIssueReviewHandles(keys, () => new Date(binding.expiresAt)).open(owner, token)
    ).rejects.toThrow();
    await expect(
      createIssueReviewHandles(keys, () => new Date(clock.getTime() - 61_000)).open(owner, token)
    ).rejects.toThrow();
    await expect(
      createIssueReviewHandles(keys, () => clock).seal(owner, {
        ...binding,
        expiresAt: new Date(clock.getTime() + 601_000).toISOString()
      })
    ).rejects.toThrow();
  });
  it.each(["!invalid", "a".repeat(4_097), "e30=", "e30"])(
    "rejects malformed/noncanonical/oversized tokens",
    async (token) => {
      await expect(
        createIssueReviewHandles(keys, () => clock).open(owner, token)
      ).rejects.toThrow();
    }
  );
});
