import { describe, expect, it } from "vitest";

import { decryptGmailSecret, encryptGmailSecret } from "./gmail-secret-envelope";
import {
  resolveLinearIntegrationConfig,
  resolveLinearIntegrationSecretsForCleanup,
  resolveLinearRolloutState,
  type LinearIntegrationEnvironment
} from "./linear-integration-config";
import {
  decryptLinearSecret,
  encryptLinearSecret,
  linearIdentityHashCandidates,
  linearKeyVersion,
  parseLinearKeyring
} from "./linear-secret-envelope";

const ownerId = "11111111-1111-4111-8111-111111111111";
const connectionId = "22222222-2222-4222-8222-222222222222";
const credential = Buffer.alloc(32, 29);
const identity = Buffer.alloc(32, 31);
const credentialVersion = linearKeyVersion(credential);
const identityVersion = linearKeyVersion(identity);
const environment: LinearIntegrationEnvironment = {
  NEXT_PUBLIC_APP_URL: "https://preview.uredan.test",
  VERCEL_ENV: "preview",
  UREDAN_WORK_SOURCES_ENABLED: "true",
  UREDAN_LINEAR_ENABLED: "true",
  UREDAN_LINEAR_ISSUE_CREATE_ENABLED: "false",
  UREDAN_LINEAR_MODE: "live",
  UREDAN_LINEAR_ROLLOUT_OWNER_IDS: ownerId,
  LINEAR_OAUTH_CLIENT_ID: "synthetic-client",
  LINEAR_OAUTH_CLIENT_SECRET: "synthetic-secret",
  UREDAN_LINEAR_CREDENTIAL_ACTIVE_KEY: credentialVersion,
  UREDAN_LINEAR_CREDENTIAL_KEYS: JSON.stringify({
    [credentialVersion]: credential.toString("base64url")
  }),
  UREDAN_LINEAR_IDENTITY_ACTIVE_KEY: identityVersion,
  UREDAN_LINEAR_IDENTITY_KEYS: JSON.stringify({ [identityVersion]: identity.toString("base64url") })
};

describe("Linear configuration and secret authority", () => {
  it("stays off by default and enables only the protected owner with independent creation", () => {
    expect(resolveLinearIntegrationConfig({})).toMatchObject({
      providerEnabled: false,
      issueCreateEnabled: false,
      oauth: null,
      secrets: null
    });
    expect(resolveLinearRolloutState(environment, ownerId)).toEqual({
      enabled: true,
      available: true,
      issueCreateAvailable: false
    });
    expect(resolveLinearRolloutState(environment, connectionId).available).toBe(false);
    expect(
      resolveLinearRolloutState(
        { ...environment, UREDAN_LINEAR_ISSUE_CREATE_ENABLED: "true" },
        ownerId
      ).issueCreateAvailable
    ).toBe(true);
    expect(resolveLinearIntegrationConfig(environment).oauth?.callbackUrl).toBe(
      "https://preview.uredan.test/api/integrations/linear/callback"
    );
  });

  it("fails closed for unsafe origins, incomplete gates, missing keys and unbounded cohorts", () => {
    for (const override of [
      { NEXT_PUBLIC_APP_URL: "http://localhost:3000" },
      { NEXT_PUBLIC_APP_URL: "https://preview.uredan.test/other" },
      { UREDAN_WORK_SOURCES_ENABLED: "false" },
      { UREDAN_LINEAR_MODE: "mock" },
      { UREDAN_LINEAR_ROLLOUT_OWNER_IDS: "" },
      { UREDAN_LINEAR_ROLLOUT_OWNER_IDS: `${ownerId},${ownerId}` },
      { UREDAN_LINEAR_CREDENTIAL_KEYS: "" },
      { LINEAR_OAUTH_CLIENT_SECRET: "has whitespace" },
      { UREDAN_LINEAR_ENABLED: "false", UREDAN_LINEAR_ISSUE_CREATE_ENABLED: "true" },
      {
        UREDAN_LINEAR_IDENTITY_ACTIVE_KEY: credentialVersion,
        UREDAN_LINEAR_IDENTITY_KEYS: environment.UREDAN_LINEAR_CREDENTIAL_KEYS
      }
    ]) {
      expect(resolveLinearRolloutState({ ...environment, ...override }, ownerId).available).toBe(
        false
      );
      expect(() => resolveLinearIntegrationConfig({ ...environment, ...override })).toThrow();
    }
    expect(
      resolveLinearIntegrationConfig({ NEXT_PUBLIC_APP_URL: "http://localhost:3000" }).appOrigin
    ).toBe("http://localhost:3000");
    expect(() =>
      resolveLinearIntegrationConfig({ NEXT_PUBLIC_APP_URL: "http://evil.test" })
    ).toThrow();
  });

  it("can decrypt for cleanup after every gate and OAuth credential is removed", () => {
    const cleanup = resolveLinearIntegrationSecretsForCleanup({
      ...environment,
      UREDAN_WORK_SOURCES_ENABLED: "false",
      UREDAN_LINEAR_ENABLED: "false",
      LINEAR_OAUTH_CLIENT_SECRET: undefined
    });
    const context = { ownerId, connectionId, purpose: "provider-token" } as const;
    const envelope = encryptLinearSecret("synthetic-refresh", context, cleanup.credentialKeys);
    expect(decryptLinearSecret(envelope, context, cleanup.credentialKeys)).toBe(
      "synthetic-refresh"
    );
  });

  it("authenticates provider, owner, connection, purpose and ciphertext boundaries", () => {
    const keys = resolveLinearIntegrationSecretsForCleanup(environment).credentialKeys;
    const context = { ownerId, connectionId, purpose: "provider-token" } as const;
    const envelope = encryptLinearSecret("synthetic-token", context, keys);
    for (const changed of [
      { ...context, ownerId: connectionId },
      { ...context, connectionId: ownerId },
      { ...context, purpose: "oauth-transaction" as const }
    ])
      expect(() => decryptLinearSecret(envelope, changed, keys)).toThrow();
    expect(() =>
      decryptLinearSecret(
        { ...envelope, authTag: Buffer.alloc(16).toString("base64url") },
        context,
        keys
      )
    ).toThrow();
    expect(() => decryptGmailSecret(envelope, context, keys)).toThrow();
    expect(() =>
      decryptLinearSecret(encryptGmailSecret("synthetic-token", context, keys), context, keys)
    ).toThrow();
    expect(() =>
      encryptLinearSecret("value", { ...context, ownerId: "not-a-uuid" }, keys)
    ).toThrow();
  });

  it("retains historical keys while rotating, with separate identity domains", () => {
    const historical = Buffer.alloc(32, 37);
    const historicalVersion = linearKeyVersion(historical);
    const old = parseLinearKeyring({
      activeKeyVersion: historicalVersion,
      encodedKeys: JSON.stringify({ [historicalVersion]: historical.toString("base64url") }),
      activeName: "active",
      keysName: "keys"
    });
    const rotated = parseLinearKeyring({
      activeKeyVersion: credentialVersion,
      encodedKeys: JSON.stringify({
        [credentialVersion]: credential.toString("base64url"),
        [historicalVersion]: historical.toString("base64url")
      }),
      activeName: "active",
      keysName: "keys"
    });
    const context = { ownerId, connectionId, purpose: "provider-token" } as const;
    expect(
      decryptLinearSecret(encryptLinearSecret("old-token", context, old), context, rotated)
    ).toBe("old-token");
    const candidates = linearIdentityHashCandidates("provider_subject", ownerId, rotated);
    expect(candidates.map((item) => item.keyVersion)).toEqual([
      credentialVersion,
      historicalVersion
    ]);
    expect(candidates[1]).toEqual(
      linearIdentityHashCandidates("provider_subject", ownerId, old)[0]
    );
    expect(candidates[0]?.hash).not.toBe(
      linearIdentityHashCandidates("provider_account", ownerId, rotated)[0]?.hash
    );
  });
});
