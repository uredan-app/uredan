import { createHash } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createProfileRepository,
  createSlackIntegrationRepository,
  SlackIntegrationRepositoryError,
  type SlackIdentityCandidates
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

const enabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = enabled ? describe.sequential : describe.skip;
const installerOwner = "b1000000-0000-4000-8000-000000000001";
const coworkerOwner = "b1000000-0000-4000-8000-000000000002";
const now = new Date("2026-11-03T10:00:00.000Z");
const secret = {
  ciphertext: "A".repeat(32),
  nonce: "B".repeat(16),
  authTag: "C".repeat(22),
  keyVersion: "v1"
};

let harness: PostgresTestHarness;

function identity(value: string, keyVersion = "v1"): SlackIdentityCandidates {
  return [
    { hash: createHash("sha256").update(`${keyVersion}:${value}`).digest("hex"), keyVersion }
  ];
}

describePostgres("Slack integration repository", () => {
  beforeAll(async () => {
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);

  afterAll(async () => {
    if (!harness) return;
    try {
      await harness.reset();
    } finally {
      await harness.close();
    }
  });

  beforeEach(async () => {
    await harness.reset();
    await harness.seedAuthUsers([installerOwner, coworkerOwner]);
    for (const userId of [installerOwner, coworkerOwner]) {
      await createProfileRepository(harness.database).ensureWithTrial({
        userId,
        timezone: "Europe/Zagreb",
        now
      });
    }
  });

  async function install(repository = createSlackIntegrationRepository(harness.database)) {
    return repository.upsertInstallation({
      candidates: identity("workspace-a"),
      isEnterpriseInstall: false,
      workspaceLabel: "Acme",
      grantedScopes: ["commands"],
      secret,
      accessTokenExpiresAt: null,
      now
    });
  }

  it("merges reinstall into one installation and rejects broader scopes", async () => {
    const repository = createSlackIntegrationRepository(harness.database);
    const first = await install(repository);
    const again = await repository.upsertInstallation({
      candidates: identity("workspace-a"),
      isEnterpriseInstall: false,
      workspaceLabel: "Acme Renamed",
      grantedScopes: ["chat:write", "commands"],
      secret,
      accessTokenExpiresAt: null,
      now
    });
    expect(again.id).toBe(first.id);
    expect(again.grantRevision).toBe(2);
    expect(again.grantedScopes).toEqual(["commands", "chat:write"]);
    await expect(
      repository.upsertInstallation({
        candidates: identity("workspace-b"),
        isEnterpriseInstall: false,
        workspaceLabel: "Other",
        grantedScopes: ["commands", "channels:history"],
        secret,
        accessTokenExpiresAt: null,
        now
      })
    ).rejects.toThrow();
  });

  it("keeps one active binding per Slack user and scopes reads to the owner", async () => {
    const repository = createSlackIntegrationRepository(harness.database);
    const installation = await install(repository);
    const binding = await repository.createBinding({
      ownerId: installerOwner,
      installationId: installation.id,
      slackUser: identity("installer"),
      now
    });
    await expect(
      repository.createBinding({
        ownerId: coworkerOwner,
        installationId: installation.id,
        slackUser: identity("installer"),
        now
      })
    ).rejects.toBeInstanceOf(SlackIntegrationRepositoryError);
    expect(await repository.findOwnerBinding(coworkerOwner, binding.id)).toBeNull();
    expect(await repository.listOwnerBindings(coworkerOwner)).toEqual([]);
    expect(await repository.listOwnerBindings(installerOwner)).toHaveLength(1);
  });

  it("disconnects one owner without touching a shared installation", async () => {
    const repository = createSlackIntegrationRepository(harness.database);
    const installation = await install(repository);
    const installer = await repository.createBinding({
      ownerId: installerOwner,
      installationId: installation.id,
      slackUser: identity("installer"),
      now
    });
    await repository.createBinding({
      ownerId: coworkerOwner,
      installationId: installation.id,
      slackUser: identity("coworker"),
      now
    });
    expect(await repository.deleteOwnerBinding(coworkerOwner, installer.id)).toBeNull();
    await expect(repository.deleteOwnerBinding(installerOwner, installer.id)).resolves.toEqual({
      installationId: installation.id,
      remainingActiveBindings: 1
    });
  });

  it("revokes idempotently, purging the credential and every dependent binding", async () => {
    const repository = createSlackIntegrationRepository(harness.database);
    const installation = await install(repository);
    await repository.createBinding({
      ownerId: installerOwner,
      installationId: installation.id,
      slackUser: identity("installer"),
      now
    });
    await expect(
      repository.revokeInstallation({
        installationId: installation.id,
        statusReason: "app_uninstalled",
        now
      })
    ).resolves.toEqual({ alreadyRevoked: false, revokedBindings: 1 });
    await expect(
      repository.revokeInstallation({
        installationId: installation.id,
        statusReason: "app_uninstalled",
        now
      })
    ).resolves.toEqual({ alreadyRevoked: true, revokedBindings: 0 });
    const [row] = await repository.listOwnerBindings(installerOwner);
    expect(row!.installation).toMatchObject({
      health: "revoked",
      secretCiphertext: null,
      statusReason: "app_uninstalled"
    });
    expect(row!.binding.health).toBe("revoked");
    // The Slack user can link again after a reinstall.
    await install(repository);
    await expect(
      repository.createBinding({
        ownerId: installerOwner,
        installationId: installation.id,
        slackUser: identity("installer"),
        now
      })
    ).resolves.toBeDefined();
  });

  it("consumes an OAuth transaction once, for its owner, before expiry", async () => {
    const repository = createSlackIntegrationRepository(harness.database);
    const stateHash = "d".repeat(64);
    await repository.createOAuthTransaction({
      ownerId: installerOwner,
      purpose: "install",
      stateHash,
      sessionIdHash: "e".repeat(64),
      sessionIdKeyVersion: "v1",
      expectedBindingId: null,
      payload: secret,
      now
    });
    expect(
      await repository.consumeOAuthTransaction({ ownerId: coworkerOwner, stateHash, now })
    ).toBeNull();
    expect(
      await repository.consumeOAuthTransaction({ ownerId: installerOwner, stateHash, now })
    ).toMatchObject({ purpose: "install" });
    expect(
      await repository.consumeOAuthTransaction({ ownerId: installerOwner, stateHash, now })
    ).toBeNull();
    const later = new Date(now.getTime() + 16 * 60_000);
    await expect(repository.purgeExpiredOAuthTransactions(later)).resolves.toBe(1);
  });

  it("cascades owner bindings on account deletion but keeps the shared installation", async () => {
    const repository = createSlackIntegrationRepository(harness.database);
    const installation = await install(repository);
    await repository.createBinding({
      ownerId: installerOwner,
      installationId: installation.id,
      slackUser: identity("installer"),
      now
    });
    await harness.queryRows("delete from profiles where user_id = $1", [installerOwner]);
    expect(await repository.listOwnerBindings(installerOwner)).toEqual([]);
    expect(await repository.findInstallation(identity("workspace-a"))).not.toBeNull();
  });
});
