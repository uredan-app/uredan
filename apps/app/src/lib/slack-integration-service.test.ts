import { createHash, createHmac, randomUUID } from "node:crypto";

import type {
  SlackIdentityCandidates,
  SlackInstallationRow,
  SlackIntegrationRepository,
  SlackOAuthTransactionRow,
  SlackUserBindingRow
} from "@uredan/db";
import { SlackIntegrationRepositoryError } from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import type { SlackIntegrationEnvironment } from "./slack-integration-config";
import {
  createSlackIntegrationService,
  SlackIntegrationServiceError
} from "./slack-integration-service";
import type { SlackProviderTransport } from "./slack-provider";

const installerOwner = "7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6";
const coworkerOwner = "0f3d6a0e-8a4b-4c55-9c39-1b2e5a3f4d61";
const sessionId = "session-installer";
const appId = "A0APPSLACK1";
const teamId = "T0TEAMONE01";
const otherTeamId = "T0TEAMTWO02";
const botUserId = "U0BOTUSER01";
const installerId = "U0INSTALL01";
const coworkerId = "U0COWORKER1";
const botToken = "xoxb-1111111111-2222222222-SECRETbotTOKEN";
const now = new Date("2026-11-03T10:00:00.000Z");

function keyVersion(key: Buffer) {
  return `sha256-${createHash("sha256").update(key).digest("base64url").slice(0, 16)}`;
}
const credentialKey = Buffer.alloc(32, 31);
const identityKey = Buffer.alloc(32, 37);

const environment: SlackIntegrationEnvironment = {
  NEXT_PUBLIC_APP_URL: "https://app.uredan.example",
  UREDAN_SLACK_PLATFORM_ENABLED: "true",
  UREDAN_SLACK_ENABLED: "true",
  UREDAN_SLACK_ROLLOUT_OWNER_IDS: `${installerOwner},${coworkerOwner}`,
  SLACK_APP_ID: appId,
  SLACK_CLIENT_ID: "1234567890.0987654321",
  SLACK_CLIENT_SECRET: "slackClientSecretValue0001",
  SLACK_SIGNING_SECRET: "slackSigningSecretValue0001",
  UREDAN_SLACK_CREDENTIAL_ACTIVE_KEY: keyVersion(credentialKey),
  UREDAN_SLACK_CREDENTIAL_KEYS: JSON.stringify({
    [keyVersion(credentialKey)]: credentialKey.toString("base64url")
  }),
  UREDAN_SLACK_IDENTITY_ACTIVE_KEY: keyVersion(identityKey),
  UREDAN_SLACK_IDENTITY_KEYS: JSON.stringify({
    [keyVersion(identityKey)]: identityKey.toString("base64url")
  })
};

function accessBody(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    app_id: appId,
    token_type: "bot",
    access_token: botToken,
    scope: "commands",
    bot_user_id: botUserId,
    team: { id: teamId, name: "Acme" },
    enterprise: null,
    is_enterprise_install: false,
    authed_user: { id: installerId },
    ...overrides
  };
}

/** In-memory repository with the same owner predicates as the database one. */
function memoryRepository() {
  const installations = new Map<string, SlackInstallationRow>();
  const bindings = new Map<string, SlackUserBindingRow>();
  const transactions = new Map<string, SlackOAuthTransactionRow>();
  const hashes = (candidates: SlackIdentityCandidates) => candidates.map(({ hash }) => hash);
  const withInstallation = (binding: SlackUserBindingRow) => ({
    binding,
    installation: installations.get(binding.installationId)!
  });
  const repository: SlackIntegrationRepository = {
    async findInstallation(candidates) {
      return (
        [...installations.values()].find((row) =>
          hashes(candidates).includes(row.installationHash)
        ) ?? null
      );
    },
    async upsertInstallation(input) {
      const existing = await repository.findInstallation(input.candidates);
      const row: SlackInstallationRow = {
        id: existing?.id ?? randomUUID(),
        installationHash: input.candidates[0]!.hash,
        installationKeyVersion: input.candidates[0]!.keyVersion,
        isEnterpriseInstall: input.isEnterpriseInstall,
        workspaceLabel: input.workspaceLabel,
        grantedScopes: [...input.grantedScopes],
        grantRevision: (existing?.grantRevision ?? 0) + 1,
        secretCiphertext: input.secret.ciphertext,
        secretNonce: input.secret.nonce,
        secretAuthTag: input.secret.authTag,
        secretKeyVersion: input.secret.keyVersion,
        accessTokenExpiresAt: input.accessTokenExpiresAt,
        health: "healthy",
        state: null,
        statusReason: null,
        installedAt: existing?.installedAt ?? input.now,
        lastConfirmedAt: input.now,
        revokedAt: null,
        createdAt: existing?.createdAt ?? input.now,
        updatedAt: input.now
      };
      installations.set(row.id, row);
      return row;
    },
    async replaceInstallationCredential() {
      return true;
    },
    async markInstallationHealth() {},
    async revokeInstallation(input) {
      const installation = installations.get(input.installationId);
      if (!installation) throw new SlackIntegrationRepositoryError("not_found");
      const alreadyRevoked = installation.revokedAt !== null;
      installations.set(installation.id, {
        ...installation,
        secretCiphertext: null,
        secretNonce: null,
        secretAuthTag: null,
        secretKeyVersion: null,
        health: "revoked",
        state: "disconnected",
        statusReason: alreadyRevoked ? installation.statusReason : input.statusReason,
        revokedAt: installation.revokedAt ?? input.now
      });
      let revokedBindings = 0;
      for (const binding of bindings.values()) {
        if (binding.installationId === installation.id && !binding.revokedAt) {
          bindings.set(binding.id, {
            ...binding,
            health: "revoked",
            statusReason: input.statusReason,
            revokedAt: input.now
          });
          revokedBindings += 1;
        }
      }
      return { alreadyRevoked, revokedBindings };
    },
    async listOwnerBindings(ownerId) {
      return [...bindings.values()]
        .filter((binding) => binding.ownerId === ownerId)
        .map(withInstallation);
    },
    async findOwnerBinding(ownerId, bindingId) {
      const binding = bindings.get(bindingId);
      return binding && binding.ownerId === ownerId ? withInstallation(binding) : null;
    },
    async findActiveBinding(installationId, slackUser) {
      return (
        [...bindings.values()].find(
          (binding) =>
            binding.installationId === installationId &&
            hashes(slackUser).includes(binding.slackUserHash) &&
            !binding.revokedAt
        ) ?? null
      );
    },
    async createBinding(input) {
      if (await repository.findActiveBinding(input.installationId, input.slackUser)) {
        throw new SlackIntegrationRepositoryError("conflict");
      }
      const row: SlackUserBindingRow = {
        id: randomUUID(),
        ownerId: input.ownerId,
        installationId: input.installationId,
        slackUserHash: input.slackUser[0]!.hash,
        slackUserKeyVersion: input.slackUser[0]!.keyVersion,
        health: "healthy",
        statusReason: null,
        lastAction: "linked",
        lastActionAt: input.now,
        linkedAt: input.now,
        revokedAt: null,
        createdAt: input.now,
        updatedAt: input.now
      };
      bindings.set(row.id, row);
      return row;
    },
    async touchBinding(input) {
      const binding = bindings.get(input.bindingId);
      if (binding && binding.ownerId === input.ownerId && !binding.revokedAt) {
        bindings.set(binding.id, {
          ...binding,
          lastAction: "reconnected",
          lastActionAt: input.now
        });
      }
    },
    async deleteOwnerBinding(ownerId, bindingId) {
      const binding = bindings.get(bindingId);
      if (!binding || binding.ownerId !== ownerId) return null;
      bindings.delete(bindingId);
      return {
        installationId: binding.installationId,
        remainingActiveBindings: [...bindings.values()].filter(
          (row) => row.installationId === binding.installationId && !row.revokedAt
        ).length
      };
    },
    async createOAuthTransaction(input) {
      transactions.set(input.stateHash, {
        id: randomUUID(),
        ownerId: input.ownerId,
        purpose: input.purpose,
        stateHash: input.stateHash,
        sessionIdHash: input.sessionIdHash,
        sessionIdKeyVersion: input.sessionIdKeyVersion,
        expectedBindingId: input.expectedBindingId,
        payloadCiphertext: input.payload.ciphertext,
        payloadNonce: input.payload.nonce,
        payloadAuthTag: input.payload.authTag,
        payloadKeyVersion: input.payload.keyVersion,
        expiresAt: new Date(input.now.getTime() + 15 * 60_000),
        consumedAt: null,
        createdAt: input.now
      });
    },
    async consumeOAuthTransaction(input) {
      const row = transactions.get(input.stateHash);
      if (!row || row.ownerId !== input.ownerId || row.consumedAt || row.expiresAt <= input.now) {
        return null;
      }
      transactions.set(input.stateHash, { ...row, consumedAt: input.now });
      return row;
    },
    async purgeExpiredOAuthTransactions() {
      return 0;
    }
  };
  return { repository, installations, bindings };
}

type Fn<K extends keyof SlackProviderTransport> = SlackProviderTransport[K];

function transport(
  overrides: Partial<{
    exchangeInstallCode: Fn<"exchangeInstallCode">;
    identityUserInfo: Fn<"identityUserInfo">;
  }> = {}
) {
  return {
    exchangeInstallCode: vi.fn<Fn<"exchangeInstallCode">>(
      overrides.exchangeInstallCode ?? (async () => accessBody())
    ),
    exchangeIdentityCode: vi.fn<Fn<"exchangeIdentityCode">>(async () => ({
      ok: true,
      access_token: "xoxp-1234567890-SECRETuserTOKEN",
      token_type: "Bearer"
    })),
    identityUserInfo: vi.fn<Fn<"identityUserInfo">>(
      overrides.identityUserInfo ??
        (async () => ({
          ok: true,
          sub: coworkerId,
          "https://slack.com/user_id": coworkerId,
          "https://slack.com/team_id": teamId,
          email: "coworker@example.com"
        }))
    ),
    revoke: vi.fn<Fn<"revoke">>(async () => ({ ok: true, revoked: true }))
  };
}

function service(
  store = memoryRepository(),
  provider = transport(),
  env: SlackIntegrationEnvironment = environment
) {
  let counter = 0;
  return {
    store,
    provider,
    slack: createSlackIntegrationService({
      environment: env,
      repository: store.repository,
      transport: provider,
      now: () => now,
      randomBytes: (size) => Buffer.alloc(size, ++counter)
    })
  };
}

async function authorize(
  slack: ReturnType<typeof service>["slack"],
  input: {
    ownerId: string;
    intent: "install" | "link" | "reconnect";
    bindingId?: string;
    session?: string;
    result?: { code?: string; error?: string };
  }
) {
  const { authorizationUrl } = await slack.beginAuthorization({
    ownerId: input.ownerId,
    sessionId: input.session ?? sessionId,
    canWrite: true,
    intent: input.intent,
    bindingId: input.bindingId
  });
  const state = new URL(authorizationUrl).searchParams.get("state")!;
  return {
    authorizationUrl,
    outcome: await slack.completeAuthorization({
      ownerId: input.ownerId,
      sessionId: sessionId,
      state,
      code: input.result?.error ? null : (input.result?.code ?? "code-12345678"),
      error: input.result?.error ?? null
    })
  };
}

describe("Slack integration service", () => {
  it("is default-off and reports no workspaces without gates", async () => {
    const { slack } = service(memoryRepository(), transport(), {
      NEXT_PUBLIC_APP_URL: "https://app.uredan.example"
    });
    await expect(slack.accounts(installerOwner, false)).resolves.toEqual({
      enabled: false,
      available: false,
      readOnly: false,
      workspaces: []
    });
    await expect(
      slack.beginAuthorization({
        ownerId: installerOwner,
        sessionId,
        canWrite: true,
        intent: "install"
      })
    ).rejects.toMatchObject({ code: "unavailable" });
  });

  it("installs with commands only, encrypts the bot token, and binds only the installer", async () => {
    const { slack, store } = service();
    const { authorizationUrl, outcome } = await authorize(slack, {
      ownerId: installerOwner,
      intent: "install"
    });
    expect(new URL(authorizationUrl).searchParams.get("scope")).toBe("commands");
    expect(outcome.kind).toBe("connected");
    const [installation] = [...store.installations.values()];
    expect(JSON.stringify(installation)).not.toContain("SECRET");
    expect(JSON.stringify(installation)).not.toContain(teamId);
    const state = await slack.accounts(installerOwner, false);
    expect(state.workspaces).toEqual([
      expect.objectContaining({
        id: outcome.bindingId,
        workspaceLabel: "Acme",
        health: "healthy",
        linkState: "linked",
        grantedCapabilities: ["selected_message_capture"],
        retainedUnusedScopes: [],
        lastSuccessfulAction: "linked",
        lastSuccessfulActionAt: now.toISOString()
      })
    ]);
    // The installer's binding is never visible to or usable by a coworker.
    await expect(slack.accounts(coworkerOwner, false)).resolves.toMatchObject({ workspaces: [] });
  });

  it("returns a cancelled install without storing anything", async () => {
    const { slack, store, provider } = service();
    const { outcome } = await authorize(slack, {
      ownerId: installerOwner,
      intent: "install",
      result: { error: "access_denied" }
    });
    expect(outcome).toEqual({ kind: "cancelled", bindingId: null });
    expect(provider.exchangeInstallCode).not.toHaveBeenCalled();
    expect(store.installations.size).toBe(0);
  });

  it("rejects a replayed callback and a callback from a different session", async () => {
    const { slack } = service();
    const { authorizationUrl } = await slack.beginAuthorization({
      ownerId: installerOwner,
      sessionId,
      canWrite: true,
      intent: "install"
    });
    const state = new URL(authorizationUrl).searchParams.get("state")!;
    await expect(
      slack.completeAuthorization({
        ownerId: installerOwner,
        sessionId: "another-session",
        state,
        code: "code-12345678",
        error: null
      })
    ).resolves.toEqual({ kind: "error", bindingId: null });
    await expect(
      slack.completeAuthorization({
        ownerId: installerOwner,
        sessionId,
        state,
        code: "code-12345678",
        error: null
      })
    ).resolves.toEqual({ kind: "error", bindingId: null });
  });

  it("lets an unauthorized coworker bind only their own Slack user through openid", async () => {
    const { slack, provider } = service();
    await authorize(slack, { ownerId: installerOwner, intent: "install" });
    const { authorizationUrl, outcome } = await authorize(slack, {
      ownerId: coworkerOwner,
      intent: "link"
    });
    expect(new URL(authorizationUrl).pathname).toBe("/openid/connect/authorize");
    expect(new URL(authorizationUrl).searchParams.get("scope")).toBe("openid");
    expect(outcome.kind).toBe("connected");
    expect(provider.revoke).toHaveBeenCalledTimes(1);
    const coworker = await slack.accounts(coworkerOwner, false);
    const installer = await slack.accounts(installerOwner, false);
    expect(coworker.workspaces).toHaveLength(1);
    expect(installer.workspaces).toHaveLength(1);
    expect(coworker.workspaces[0]!.id).not.toBe(installer.workspaces[0]!.id);
  });

  it("refuses to move a Slack user already bound to another owner", async () => {
    const { slack } = service();
    await authorize(slack, { ownerId: installerOwner, intent: "install" });
    await authorize(slack, { ownerId: coworkerOwner, intent: "link" });
    const { outcome } = await authorize(slack, { ownerId: installerOwner, intent: "link" });
    expect(outcome).toEqual({ kind: "bound_elsewhere", bindingId: null });
  });

  it("reports not installed when the proven workspace has no installation", async () => {
    const { slack } = service(
      memoryRepository(),
      transport({
        identityUserInfo: async () => ({
          ok: true,
          sub: coworkerId,
          "https://slack.com/user_id": coworkerId,
          "https://slack.com/team_id": otherTeamId
        })
      })
    );
    await authorize(slack, { ownerId: installerOwner, intent: "install" });
    const { outcome } = await authorize(slack, { ownerId: coworkerOwner, intent: "link" });
    expect(outcome).toEqual({ kind: "not_installed", bindingId: null });
  });

  it("rejects a reconnect that lands in a different workspace", async () => {
    const store = memoryRepository();
    const provider = transport();
    const { slack } = service(store, provider);
    const { outcome } = await authorize(slack, { ownerId: installerOwner, intent: "install" });
    provider.exchangeInstallCode.mockResolvedValueOnce(
      accessBody({ team: { id: otherTeamId, name: "Other" } })
    );
    const reconnect = await authorize(slack, {
      ownerId: installerOwner,
      intent: "reconnect",
      bindingId: outcome.bindingId!
    });
    expect(reconnect.outcome).toEqual({ kind: "wrong_workspace", bindingId: null });
    expect(store.installations.size).toBe(1);
  });

  it("reports wrong account when a reconnect is completed by another Slack user", async () => {
    const provider = transport();
    const { slack } = service(memoryRepository(), provider);
    const { outcome } = await authorize(slack, { ownerId: installerOwner, intent: "install" });
    provider.exchangeInstallCode.mockResolvedValueOnce(
      accessBody({ authed_user: { id: coworkerId } })
    );
    const reconnect = await authorize(slack, {
      ownerId: installerOwner,
      intent: "reconnect",
      bindingId: outcome.bindingId!
    });
    expect(reconnect.outcome).toEqual({ kind: "wrong_account", bindingId: null });
  });

  it("merges a reinstall or upgrade into the same installation", async () => {
    const store = memoryRepository();
    const provider = transport();
    const { slack } = service(store, provider);
    const first = await authorize(slack, { ownerId: installerOwner, intent: "install" });
    provider.exchangeInstallCode.mockResolvedValueOnce(
      accessBody({ scope: "commands,chat:write", bot_user_id: "U0NEWBOT001" })
    );
    const again = await authorize(slack, {
      ownerId: installerOwner,
      intent: "reconnect",
      bindingId: first.outcome.bindingId!
    });
    expect(again.outcome).toEqual({ kind: "connected", bindingId: first.outcome.bindingId });
    expect(store.installations.size).toBe(1);
    const [workspace] = (await slack.accounts(installerOwner, false)).workspaces;
    expect(workspace).toMatchObject({
      lastSuccessfulAction: "reconnected",
      retainedUnusedScopes: ["chat:write"]
    });
  });

  it("treats a missing commands scope or a history scope as permission required", async () => {
    for (const scope of ["", "commands,channels:history"]) {
      const { slack, store } = service(
        memoryRepository(),
        transport({ exchangeInstallCode: async () => accessBody({ scope }) })
      );
      const { outcome } = await authorize(slack, { ownerId: installerOwner, intent: "install" });
      expect(outcome).toEqual({ kind: "permission_required", bindingId: null });
      expect(store.installations.size).toBe(0);
    }
  });

  it("stores a rotating token's expiry without exposing it", async () => {
    const { slack, store } = service(
      memoryRepository(),
      transport({
        exchangeInstallCode: async () =>
          accessBody({
            access_token: "xoxe.xoxb-1-SECRETrotatedBOTtoken",
            refresh_token: "xoxe-1-SECRETrefreshTOKENvalue",
            expires_in: 43_200
          })
      })
    );
    await authorize(slack, { ownerId: installerOwner, intent: "install" });
    const [installation] = [...store.installations.values()];
    expect(installation!.accessTokenExpiresAt?.toISOString()).toBe("2026-11-03T22:00:00.000Z");
    expect(JSON.stringify(installation)).not.toContain("SECRET");
  });

  it("disconnects one owner without uninstalling a shared workspace", async () => {
    const { slack, store, provider } = service();
    const installer = await authorize(slack, { ownerId: installerOwner, intent: "install" });
    await authorize(slack, { ownerId: coworkerOwner, intent: "link" });
    provider.revoke.mockClear();
    await expect(slack.disconnect(installerOwner, installer.outcome.bindingId!)).resolves.toEqual({
      remoteRevocation: "not_required"
    });
    expect(provider.revoke).not.toHaveBeenCalled();
    expect([...store.installations.values()][0]!.health).toBe("healthy");
    await expect(slack.accounts(coworkerOwner, false)).resolves.toMatchObject({
      workspaces: [expect.objectContaining({ health: "healthy" })]
    });
    await expect(slack.disconnect(coworkerOwner, installer.outcome.bindingId!)).rejects.toThrow(
      SlackIntegrationServiceError
    );
  });

  it("purges the shared credential when the last owner disconnects, even if revoke fails", async () => {
    const { slack, store, provider } = service();
    const { outcome } = await authorize(slack, { ownerId: installerOwner, intent: "install" });
    provider.revoke.mockRejectedValueOnce(new Error("network down"));
    await expect(slack.disconnect(installerOwner, outcome.bindingId!)).resolves.toEqual({
      remoteRevocation: "unconfirmed"
    });
    const [installation] = [...store.installations.values()];
    expect(installation).toMatchObject({ health: "revoked", secretCiphertext: null });
  });

  it("blocks new authorization while read-only but still allows disconnect", async () => {
    const { slack } = service();
    const { outcome } = await authorize(slack, { ownerId: installerOwner, intent: "install" });
    await expect(
      slack.beginAuthorization({
        ownerId: installerOwner,
        sessionId,
        canWrite: false,
        intent: "install"
      })
    ).rejects.toMatchObject({ code: "read_only" });
    await expect(slack.disconnect(installerOwner, outcome.bindingId!)).resolves.toBeDefined();
  });

  it("revokes every dependent binding when the bot is removed through a signed event", async () => {
    const { slack, store } = service();
    await authorize(slack, { ownerId: installerOwner, intent: "install" });
    await authorize(slack, { ownerId: coworkerOwner, intent: "link" });
    const body = JSON.stringify({
      type: "event_callback",
      api_app_id: appId,
      team_id: teamId,
      is_enterprise_install: false,
      event_id: "Ev0UNINSTALL1",
      event: { type: "app_uninstalled" }
    });
    const timestamp = String(Math.floor(now.getTime() / 1000));
    const signature = `v0=${createHmac("sha256", environment.SLACK_SIGNING_SECRET!)
      .update(`v0:${timestamp}:${body}`)
      .digest("hex")}`;
    const deliver = () =>
      slack.handleProviderEvent({
        rawBody: new TextEncoder().encode(body),
        headers: new Headers({
          "X-Slack-Request-Timestamp": timestamp,
          "X-Slack-Signature": signature
        })
      });
    await expect(deliver()).resolves.toEqual({ kind: "accepted" });
    // Replay is idempotent.
    await expect(deliver()).resolves.toEqual({ kind: "accepted" });
    expect([...store.installations.values()][0]).toMatchObject({
      health: "revoked",
      secretCiphertext: null,
      statusReason: "app_uninstalled"
    });
    for (const owner of [installerOwner, coworkerOwner]) {
      const [workspace] = (await slack.accounts(owner, false)).workspaces;
      expect(workspace).toMatchObject({
        health: "revoked",
        linkState: "revoked",
        grantedCapabilities: []
      });
    }
  });

  it("replaces a revoked binding when the same Slack user links again after reinstall", async () => {
    const { slack } = service();
    await authorize(slack, { ownerId: installerOwner, intent: "install" });
    await authorize(slack, { ownerId: coworkerOwner, intent: "link" });
    const body = JSON.stringify({
      type: "event_callback",
      api_app_id: appId,
      team_id: teamId,
      is_enterprise_install: false,
      event_id: "Ev0UNINSTALL2",
      event: { type: "app_uninstalled" }
    });
    const timestamp = String(Math.floor(now.getTime() / 1000));
    await slack.handleProviderEvent({
      rawBody: new TextEncoder().encode(body),
      headers: new Headers({
        "X-Slack-Request-Timestamp": timestamp,
        "X-Slack-Signature": `v0=${createHmac("sha256", environment.SLACK_SIGNING_SECRET!)
          .update(`v0:${timestamp}:${body}`)
          .digest("hex")}`
      })
    });
    await authorize(slack, { ownerId: installerOwner, intent: "install" });
    const relinked = await authorize(slack, { ownerId: coworkerOwner, intent: "link" });
    expect(relinked.outcome.kind).toBe("connected");
    const { workspaces } = await slack.accounts(coworkerOwner, false);
    expect(workspaces).toEqual([
      expect.objectContaining({ id: relinked.outcome.bindingId, linkState: "linked" })
    ]);
  });

  it("rejects an unsigned or tampered provider event", async () => {
    const { slack } = service();
    await expect(
      slack.handleProviderEvent({
        rawBody: new TextEncoder().encode("{}"),
        headers: new Headers({
          "X-Slack-Request-Timestamp": String(Math.floor(now.getTime() / 1000)),
          "X-Slack-Signature": `v0=${"0".repeat(64)}`
        })
      })
    ).rejects.toMatchObject({ code: "invalid_request" });
  });

  it("removes every owner binding on account deletion", async () => {
    const { slack, store } = service();
    await authorize(slack, { ownerId: installerOwner, intent: "install" });
    await slack.revokeForAccountDeletion(installerOwner);
    expect(store.bindings.size).toBe(0);
    expect([...store.installations.values()][0]!.health).toBe("revoked");
  });
});
