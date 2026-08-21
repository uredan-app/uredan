import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createProfileRepository, createWorkSourceRepository } from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

const enabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = enabled ? describe.sequential : describe.skip;
const ownerId = "91000000-0000-4000-8000-000000000001";
const connectionId = "92000000-0000-4000-8000-000000000001";
const now = new Date("2026-08-21T08:00:00.000Z");

let harness: PostgresTestHarness;

describePostgres("GitHub work-source persistence", () => {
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
    await harness.seedAuthUsers([ownerId]);
    await createProfileRepository(harness.database).ensureWithTrial({
      userId: ownerId,
      timezone: "Europe/Zagreb",
      now
    });
  });

  it("persists installations and their available work through the owner projection refresh", async () => {
    const repository = createWorkSourceRepository(harness.database);
    await repository.confirmConnection(
      ownerId,
      {
        connectionId,
        providerSubjectHash: "a".repeat(64),
        providerSubjectKeyVersion: "v1",
        displayLogin: "uredan-user",
        secret: {
          ciphertext: "A".repeat(32),
          nonce: "B".repeat(16),
          authTag: "C".repeat(22),
          keyVersion: "v1"
        },
        accessTokenExpiresAt: new Date("2026-08-22T08:00:00.000Z"),
        refreshTokenExpiresAt: new Date("2027-02-17T08:00:00.000Z")
      },
      now
    );

    const installationHash = "b".repeat(64);
    await repository.replaceInstallations(
      ownerId,
      connectionId,
      [
        {
          installationId: "155335442",
          installationHash,
          accountLabel: "uredan-app",
          repositorySelection: "selected",
          repositoryCount: 1
        }
      ],
      now
    );
    await repository.replaceInstallationItems(
      ownerId,
      connectionId,
      installationHash,
      [
        {
          repositoryNodeId: "R_test",
          itemNodeId: "I_test_1",
          repositoryOwner: "uredan-app",
          repositoryName: "uredan",
          itemNumber: 363,
          itemKind: "pull_request",
          title: "Verify the GitHub work-source projection",
          lifecycleState: "open",
          externalUrl: "https://github.com/uredan-app/uredan/pull/363",
          providerUpdatedAt: new Date("2026-08-21T07:55:00.000Z"),
          relationship: "author"
        }
      ],
      now
    );

    await expect(repository.listInstallations(ownerId, connectionId)).resolves.toMatchObject([
      {
        installationHash,
        repositoryCount: 1,
        status: "healthy"
      }
    ]);
    await expect(repository.listAvailable(ownerId, { pageSize: 10 })).resolves.toMatchObject({
      nextCursor: null,
      items: [
        {
          repositoryOwner: "uredan-app",
          repositoryName: "uredan",
          itemNumber: 363,
          relationship: "author",
          accountLabels: ["uredan-app"],
          stale: false
        }
      ]
    });
  });
});
