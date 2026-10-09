import { describe, expect, it } from "vitest";

import { linearObservationFixture as f } from "../../test-fixtures/linear-observations";
import { linearKeyVersion } from "./linear-secret-envelope";
import { createLinearWorkHandles } from "./linear-work-handles";

const key = Buffer.alloc(32, 91);
const version = linearKeyVersion(key);
const keyring = { activeKeyVersion: version, keys: new Map([[version, key]]) };
const binding = {
  resourceId: f.issueId,
  connectionId: f.accountId,
  grantRevision: 2,
  scopeVersion: 3,
  observationVersion: 4
};
describe("Linear signed work handles", () => {
  it("binds owner, purpose, versions and content with strict authentication", () => {
    const handles = createLinearWorkHandles(keyring);
    const capture = handles.capture(f.ownerId, binding);
    expect(handles.readCapture(f.ownerId, capture)).toMatchObject(binding);
    expect(() => handles.readCapture(f.viewerId, capture)).toThrow();
    expect(() => handles.readCursor(f.ownerId, capture)).toThrow();
    expect(() => handles.readCapture(f.ownerId, capture.slice(0, -3) + "AAA")).toThrow();
    const parts = capture.split(".");
    const body = JSON.parse(Buffer.from(parts[1]!, "base64url").toString());
    body.grantRevision = 9;
    parts[1] = Buffer.from(JSON.stringify(body)).toString("base64url");
    expect(() => handles.readCapture(f.ownerId, parts.join("."))).toThrow();
    expect(JSON.stringify(body)).not.toContain(f.ownerId);
  });
  it("expires at ten minutes and preserves the initial paging deadline", () => {
    let clock = new Date("2026-10-09T03:00:00Z");
    const handles = createLinearWorkHandles(keyring, () => clock);
    const capture = handles.capture(f.ownerId, binding);
    const cursor = handles.cursor(f.ownerId, {
      queryDigest: "a".repeat(64),
      snapshot: "b".repeat(64),
      position: { at: clock.toISOString(), id: f.issueId }
    });
    const first = handles.readCursor(f.ownerId, cursor);
    clock = new Date(clock.getTime() + 599_999);
    const next = handles.cursor(
      f.ownerId,
      { queryDigest: first.queryDigest, snapshot: first.snapshot, position: first.position },
      first.expiresAt
    );
    expect(handles.readCursor(f.ownerId, next).expiresAt).toBe(first.expiresAt);
    clock = new Date(clock.getTime() + 1);
    expect(() => handles.readCapture(f.ownerId, capture)).toThrow();
    expect(() => handles.readCursor(f.ownerId, next)).toThrow();
  });
  it("accepts a retained rotation key and fails closed after removal", () => {
    const capture = createLinearWorkHandles(keyring).capture(f.ownerId, binding);
    const nextKey = Buffer.alloc(32, 92),
      nextVersion = linearKeyVersion(nextKey);
    const rotated = {
      activeKeyVersion: nextVersion,
      keys: new Map([
        [version, key],
        [nextVersion, nextKey]
      ])
    };
    expect(createLinearWorkHandles(rotated).readCapture(f.ownerId, capture)).toMatchObject(binding);
    rotated.keys.delete(version);
    expect(() => createLinearWorkHandles(rotated).readCapture(f.ownerId, capture)).toThrow();
  });
  it("uses the explicit database deadline despite bounded clock skew without extending expiry", () => {
    const databaseNow = new Date("2026-10-09T03:00:00Z").getTime();
    const expiresAt = databaseNow + 600_000;
    const issuer = createLinearWorkHandles(keyring, () => new Date(databaseNow + 1_000));
    const capture = issuer.capture(f.ownerId, binding, expiresAt);
    const behind = createLinearWorkHandles(keyring, () => new Date(databaseNow - 60_000));
    expect(behind.readCapture(f.ownerId, capture).expiresAt).toBe(expiresAt);
    const tooFarBehind = createLinearWorkHandles(keyring, () => new Date(databaseNow - 60_001));
    expect(() => tooFarBehind.readCapture(f.ownerId, capture)).toThrow();
    const expired = createLinearWorkHandles(keyring, () => new Date(expiresAt));
    expect(() => expired.readCapture(f.ownerId, capture)).toThrow();
  });
  it.each(["", "invalid", "a".repeat(2049), `${version}.e30.AA`, `${version}.e30=.AA`])(
    "rejects malformed handle %s",
    (value) => {
      expect(() => createLinearWorkHandles(keyring).readCapture(f.ownerId, value)).toThrow();
    }
  );
});
