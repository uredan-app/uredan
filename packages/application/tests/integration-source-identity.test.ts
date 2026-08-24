import { createHash, webcrypto } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  createIntegrationSourceIdentityDigestV1,
  integrationSourceIdentitySchema,
  IntegrationSourceIdentityDigestError,
  sameIntegrationSourceIdentity,
  serializeIntegrationSourceIdentityDigestV1
} from "../src/integrations/source-identity";

const ownerId = "550e8400-e29b-41d4-a716-446655440000";

describe("integration source identity", () => {
  it("matches the documented compact ECMAScript serialization and SHA-256 vector", async () => {
    const input = {
      ownerId,
      identity: {
        provider: "github",
        providerInstanceId: "github.com",
        resourceType: "issue",
        immutableResourceId: "I_kwDOAA"
      }
    };
    const serialized = serializeIntegrationSourceIdentityDigestV1(input);

    expect(serialized).toBe(
      '["uredan-source-identity-v1","550e8400-e29b-41d4-a716-446655440000","github","github.com","issue","I_kwDOAA"]'
    );
    expect(createIntegrationSourceIdentityDigestV1(input)).toBe(
      "65a43175cb681dd6db1029649f5a93a6890ca593ba9a9620da33ce629026647b"
    );
    expect(
      Buffer.from(
        await webcrypto.subtle.digest("SHA-256", Buffer.from(serialized, "utf8"))
      ).toString("hex")
    ).toBe(createHash("sha256").update(serialized, "utf8").digest("hex"));
  });

  it("preserves exact escaping, astral characters, and JSON-safe Unicode", () => {
    const input = {
      ownerId,
      identity: {
        provider: "notion",
        providerInstanceId: 'workspace😀"\\id\u2028zone',
        resourceType: "page",
        immutableResourceId: 'päth😀/"quote"\\tail'
      }
    };

    expect(createIntegrationSourceIdentityDigestV1(input)).toBe(
      "d2c112f02492635b1f523962fd17f82ca18a6cd50684bc7043c6b07a5b18a1ed"
    );
  });

  it("canonicalizes only the PostgreSQL UUID representation", () => {
    const identity = {
      provider: "github",
      providerInstanceId: "github.com",
      resourceType: "issue",
      immutableResourceId: "I_kwDOAA"
    };
    expect(
      createIntegrationSourceIdentityDigestV1({ ownerId: ownerId.toUpperCase(), identity })
    ).toBe(createIntegrationSourceIdentityDigestV1({ ownerId, identity }));

    const composed = { ...identity, providerInstanceId: "café.example" };
    const decomposed = { ...identity, providerInstanceId: "cafe\u0301.example" };
    expect(createIntegrationSourceIdentityDigestV1({ ownerId, identity: composed })).toBe(
      "7a7d6dae3df0c4beb6bfe02790df0dcc0168d6f1dfa56691473ee704a80eca91"
    );
    expect(createIntegrationSourceIdentityDigestV1({ ownerId, identity: decomposed })).toBe(
      "63d56ba0d8b64081c1d93ac6bef41f9672e6696d983cff74f51a7a3d86b1875c"
    );
    expect(sameIntegrationSourceIdentity(composed, decomposed)).toBe(false);
  });

  it("enforces exact UTF-16 bounds, trimming, controls, and surrogate pairing", () => {
    const identity = {
      provider: "github",
      providerInstanceId: "github.com",
      resourceType: "issue",
      immutableResourceId: "resource"
    };
    const invalidValues = [
      " x",
      "x\u00a0",
      "\ufeffx",
      "x\u2028",
      "x\u2029",
      "x\n",
      "x\u007f",
      "\ud800",
      "\udc00"
    ];

    for (const value of invalidValues) {
      expect(
        integrationSourceIdentitySchema.safeParse({
          ...identity,
          immutableResourceId: value
        }).success,
        JSON.stringify(value)
      ).toBe(false);
    }
    expect(
      integrationSourceIdentitySchema.safeParse({
        ...identity,
        immutableResourceId: "internal\u0085value"
      }).success
    ).toBe(true);
    expect(
      integrationSourceIdentitySchema.safeParse({
        ...identity,
        immutableResourceId: "😀".repeat(256)
      }).success
    ).toBe(true);
    expect(
      integrationSourceIdentitySchema.safeParse({
        ...identity,
        immutableResourceId: "😀".repeat(257)
      }).success
    ).toBe(false);
  });

  it("fails with a content-free static digest error", () => {
    const privateValue = " private-provider-value ";

    expect(() =>
      createIntegrationSourceIdentityDigestV1({
        ownerId,
        identity: {
          provider: "github",
          providerInstanceId: privateValue,
          resourceType: "issue",
          immutableResourceId: "resource"
        }
      })
    ).toThrowError(new IntegrationSourceIdentityDigestError("invalid_input"));
    try {
      createIntegrationSourceIdentityDigestV1({
        ownerId,
        identity: {
          provider: "github",
          providerInstanceId: privateValue,
          resourceType: "issue",
          immutableResourceId: "resource"
        }
      });
      throw new Error("Expected digest creation to fail.");
    } catch (error) {
      expect(String(error)).not.toContain(privateValue);
    }
  });
});
