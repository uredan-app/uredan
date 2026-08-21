import type { WorkSourceConnection, WorkSourceRepository } from "@uredan/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createGithubWorkSourceService } from "./github-work-source-service";
import { encryptWorkSourceSecret } from "./work-source-secret-envelope";

const ownerId = "674025ac-5930-46d2-98e1-4fb9f6b61c8d";
const credentialKey = Buffer.alloc(32, 11).toString("base64url");
const identityKey = Buffer.alloc(32, 13).toString("base64url");
const credentialKeyVersion = "sha256-8OOLgw69ilBmFezR";
const identityKeyVersion = "sha256-ln6-NZYdlASzk1R7";

describe("GitHub work-source OAuth completion", () => {
  beforeEach(() => {
    const environment = {
      NEXT_PUBLIC_APP_URL: "https://app.uredan.example",
      UREDAN_WORK_SOURCES_ENABLED: "true",
      UREDAN_GITHUB_ENABLED: "true",
      UREDAN_GITHUB_MODE: "live",
      UREDAN_WORK_SOURCES_CREDENTIAL_ACTIVE_KEY: credentialKeyVersion,
      UREDAN_WORK_SOURCES_CREDENTIAL_KEYS: JSON.stringify({
        [credentialKeyVersion]: credentialKey
      }),
      UREDAN_WORK_SOURCES_IDENTITY_ACTIVE_KEY: identityKeyVersion,
      UREDAN_WORK_SOURCES_IDENTITY_KEYS: JSON.stringify({
        [identityKeyVersion]: identityKey
      }),
      GITHUB_APP_ID: "1234567",
      GITHUB_APP_SLUG: "uredan-example",
      GITHUB_APP_CLIENT_ID: "Iv23liExampleClient",
      GITHUB_APP_CLIENT_SECRET: "github-client-secret-value",
      GITHUB_APP_PRIVATE_KEY:
        "-----BEGIN PRIVATE KEY-----\n" + "a".repeat(80) + "\n-----END PRIVATE KEY-----",
      GITHUB_APP_WEBHOOK_SECRET: "github-webhook-secret-value"
    };
    for (const [name, value] of Object.entries(environment)) vi.stubEnv(name, value);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("logs only an allowlisted token-exchange failure class", async () => {
    const fetchProvider = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        error: "incorrect_client_credentials",
        error_description: "must never reach logs"
      })
    );
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const service = createGithubWorkSourceService({} as WorkSourceRepository, fetchProvider);
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      canWrite: true
    });
    const state = new URL(authorization.authorizationUrl).searchParams.get("state")!;
    const oauthCookie = authorization.setCookie.match(/^uredan_github_oauth=([^;]+)/)?.[1] ?? null;

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        state,
        code: "one-time-code",
        error: null,
        oauthCookie
      })
    ).resolves.toEqual({ kind: "error", accountId: null });

    expect(consoleError).toHaveBeenCalledWith("github_oauth_completion", {
      event: "github_oauth_completion",
      outcome: "error",
      stage: "token_exchange",
      reason: "incorrect_client_credentials"
    });
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("must never reach logs");
  });

  it("logs only an allowlisted refresh stage and failure class", async () => {
    const connectionId = "40cc9fd4-9cc2-4c0a-8609-c5eab9f8b6e3";
    const secret = encryptWorkSourceSecret(
      JSON.stringify({
        accessToken: "access-token",
        refreshToken: "refresh-token",
        accessTokenExpiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
        refreshTokenExpiresAt: new Date(Date.now() + 24 * 60 * 60_000).toISOString()
      }),
      { ownerId, connectionId, purpose: "provider-token" },
      {
        activeKeyVersion: credentialKeyVersion,
        keys: new Map([[credentialKeyVersion, Buffer.alloc(32, 11)]])
      },
      Buffer.alloc(12, 17)
    );
    const connection = {
      id: connectionId,
      ownerId,
      provider: "github",
      displayLogin: "uredan-user",
      consecutiveFailures: 0,
      secretAuthTag: secret.authTag,
      secretCiphertext: secret.ciphertext,
      secretKeyVersion: secret.keyVersion,
      secretNonce: secret.nonce
    } as WorkSourceConnection;
    const repository = {
      getConnection: vi.fn().mockResolvedValue(connection),
      markConnectionStatus: vi.fn().mockResolvedValue(true)
    } as unknown as WorkSourceRepository;
    const fetchProvider = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ privateDetail: "must never reach logs" }));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(
      createGithubWorkSourceService(repository, fetchProvider).refresh(ownerId, connectionId)
    ).rejects.toThrow("GitHub refresh failed.");

    expect(consoleError).toHaveBeenCalledWith("github_work_source_refresh_failed", {
      event: "github_work_source_refresh_failed",
      stage: "installation_discovery",
      reason: "invalid_response"
    });
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("must never reach logs");
  });
});
