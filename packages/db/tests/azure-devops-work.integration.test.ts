import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  AzureDevOpsWorkError,
  createAzureDevOpsWorkRepository,
  createIntegrationConnectionRepository,
  type AzureDevOpsAvailableWorkQuery
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";
import {
  azureFixture as f,
  azurePullRequest,
  azureWorkItem,
  replaceAzureItems,
  seedAzureConnection,
  seedAzureOwners
} from "./fixtures/azure-devops-work";

const describePostgres =
  process.env.UREDAN_RUN_DB_INTEGRATION === "1" ? describe.sequential : describe.skip;
let harness: PostgresTestHarness;
const query: AzureDevOpsAvailableWorkQuery = {
  state: "active",
  allowedItemKinds: ["work_item", "pull_request"],
  pageSize: 50
};
const recent = () => new Date(Date.now() - 60_000);
const list = (overrides: Partial<AzureDevOpsAvailableWorkQuery> = {}, owner: string = f.owner) =>
  createAzureDevOpsWorkRepository(harness.database).list(owner, { ...query, ...overrides });

describePostgres("Azure DevOps Available work projection", () => {
  beforeAll(async () => {
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);
  afterAll(async () => {
    if (harness)
      try {
        await harness.reset();
      } finally {
        await harness.close();
      }
  });
  beforeEach(async () => {
    await harness.reset();
    await seedAzureOwners(harness, [f.owner, f.otherOwner]);
  });

  it("projects active unlinked items with provider context and owner isolation", async () => {
    const confirmedAt = recent();
    const scope = await seedAzureConnection(harness, {
      owner: f.owner,
      connectionId: f.firstConnection,
      label: "Work account",
      confirmedAt,
      selectRepository: true
    });
    await seedAzureConnection(harness, {
      owner: f.otherOwner,
      connectionId: f.otherConnection,
      label: "Other account",
      confirmedAt
    });
    await replaceAzureItems(harness, {
      owner: f.owner,
      connectionId: f.firstConnection,
      scope,
      itemKind: "work_item",
      items: [
        azureWorkItem(f.owner, 7, {
          title: "Fix sign-in",
          type: "Bug",
          updatedAt: new Date("2026-10-02T10:00:00.000Z")
        }),
        azureWorkItem(f.owner, 8, { category: "proposed", relationship: "author" })
      ],
      confirmedAt
    });
    await replaceAzureItems(harness, {
      owner: f.owner,
      connectionId: f.firstConnection,
      scope,
      itemKind: "pull_request",
      items: [azurePullRequest(f.owner, 41, { draft: true })],
      confirmedAt
    });

    const page = await list();
    expect(page.items.map(({ number }) => number)).toEqual([7, 8, 41]);
    expect(page.items[0]).toMatchObject({
      itemKind: "work_item",
      title: "Fix sign-in",
      typeLabel: "Bug",
      stateCategory: "in_progress",
      organization: { id: scope.organizationResourceId, name: "Contoso" },
      project: { id: scope.projectResourceId, name: "Planner" },
      repository: null,
      accountLabels: ["Work account"],
      stale: false
    });
    expect(page.items[2]).toMatchObject({
      itemKind: "pull_request",
      lifecycleState: "draft",
      repository: { id: scope.repositoryResourceId, name: "web" }
    });
    expect((await list({}, f.otherOwner)).items).toEqual([]);

    expect((await list({ itemKind: "pull_request" })).items.map(({ number }) => number)).toEqual([
      41
    ]);
    expect((await list({ state: "proposed" })).items.map(({ number }) => number)).toEqual([8]);
    expect((await list({ state: "draft" })).items.map(({ number }) => number)).toEqual([41]);
    expect((await list({ relationship: "author" })).items.map(({ number }) => number)).toEqual([8]);
    expect((await list({ workItemType: "Bug" })).items.map(({ number }) => number)).toEqual([7]);
    expect((await list({ query: "#41" })).items.map(({ number }) => number)).toEqual([41]);
    expect((await list({ query: "sign" })).items.map(({ number }) => number)).toEqual([7]);
    expect((await list({ allowedItemKinds: ["work_item"] })).items).toHaveLength(2);
    expect(
      (await list({ repositoryId: scope.repositoryResourceId })).items.map(({ number }) => number)
    ).toEqual([41]);

    const facets = await createAzureDevOpsWorkRepository(harness.database).facets(f.owner, [
      "work_item",
      "pull_request"
    ]);
    expect(facets).toMatchObject({
      sourcesConfigured: true,
      accounts: [{ connectionId: f.firstConnection, label: "Work account", state: "healthy" }],
      organizations: [{ id: scope.organizationResourceId, name: "Contoso" }],
      projects: [{ id: scope.projectResourceId, name: "Planner" }],
      repositories: [{ id: scope.repositoryResourceId, name: "web" }],
      workItemTypes: ["Bug", "Task"]
    });
  });

  it("renders one item observed through two connections and pages with a snapshot fence", async () => {
    const confirmedAt = recent();
    const first = await seedAzureConnection(harness, {
      owner: f.owner,
      connectionId: f.firstConnection,
      label: "First",
      confirmedAt
    });
    const second = await seedAzureConnection(harness, {
      owner: f.owner,
      connectionId: f.secondConnection,
      label: "Second",
      confirmedAt
    });
    const items = [1, 2, 3].map((number) =>
      azureWorkItem(f.owner, number, {
        updatedAt: new Date(`2026-10-0${number}T10:00:00.000Z`)
      })
    );
    for (const [connectionId, scope] of [
      [f.firstConnection, first],
      [f.secondConnection, second]
    ] as const)
      await replaceAzureItems(harness, {
        owner: f.owner,
        connectionId,
        scope,
        itemKind: "work_item",
        items,
        confirmedAt
      });

    const firstPage = await list({ pageSize: 2 });
    expect(firstPage.items.map(({ number }) => number)).toEqual([3, 2]);
    expect(firstPage.items[0]!.accountLabels).toEqual(["First", "Second"]);
    expect(firstPage.nextPosition).not.toBeNull();
    const secondPage = await list({
      pageSize: 2,
      position: firstPage.nextPosition!,
      expectedSnapshot: firstPage.snapshot
    });
    expect(secondPage.items.map(({ number }) => number)).toEqual([1]);
    expect(secondPage.nextPosition).toBeNull();

    await replaceAzureItems(harness, {
      owner: f.owner,
      connectionId: f.firstConnection,
      scope: first,
      itemKind: "work_item",
      items: items.slice(0, 2),
      confirmedAt: new Date(confirmedAt.getTime() + 1_000)
    });
    await expect(
      list({ pageSize: 2, position: firstPage.nextPosition!, expectedSnapshot: firstPage.snapshot })
    ).rejects.toBeInstanceOf(AzureDevOpsWorkError);
    expect((await list()).items.find(({ number }) => number === 3)!.accountLabels).toEqual([
      "Second"
    ]);
  });

  it("projects old confirmations and unusable connections as stale and drops omitted items", async () => {
    const old = new Date(Date.now() - 2 * 60 * 60_000);
    const scope = await seedAzureConnection(harness, {
      owner: f.owner,
      connectionId: f.firstConnection,
      label: "Work",
      confirmedAt: old
    });
    await replaceAzureItems(harness, {
      owner: f.owner,
      connectionId: f.firstConnection,
      scope,
      itemKind: "work_item",
      items: [azureWorkItem(f.owner, 5), azureWorkItem(f.owner, 6)],
      confirmedAt: old
    });
    expect((await list()).items.every(({ stale }) => stale)).toBe(true);

    await replaceAzureItems(harness, {
      owner: f.owner,
      connectionId: f.firstConnection,
      scope,
      itemKind: "work_item",
      items: [azureWorkItem(f.owner, 5)],
      confirmedAt: recent()
    });
    const fresh = await list();
    expect(fresh.items.map(({ number, stale }) => [number, stale])).toEqual([[5, false]]);

    await createIntegrationConnectionRepository(harness.database).updateConnectionHealth(
      f.owner,
      f.firstConnection,
      {
        expectedGrantRevision: 1,
        health: "degraded",
        state: "stale",
        statusReason: "rate_limited",
        consecutiveFailures: 1,
        retryNotBefore: null,
        now: new Date()
      }
    );
    expect((await list()).items.map(({ stale }) => stale)).toEqual([true]);
  });

  it("claims at most one due connection per owner and honors recorded deferral", async () => {
    const confirmedAt = recent();
    await seedAzureConnection(harness, {
      owner: f.owner,
      connectionId: f.firstConnection,
      label: "First",
      confirmedAt
    });
    await seedAzureConnection(harness, {
      owner: f.owner,
      connectionId: f.secondConnection,
      label: "Second",
      confirmedAt
    });
    await seedAzureConnection(harness, {
      owner: f.otherOwner,
      connectionId: f.otherConnection,
      label: "Other",
      confirmedAt
    });
    const repository = createAzureDevOpsWorkRepository(harness.database);
    const due = await repository.dueSyncTargets(null, {
      limit: 8,
      staleAfterMilliseconds: 300_000
    });
    expect(due).toHaveLength(2);
    expect(new Set(due.map(({ ownerId }) => ownerId))).toEqual(new Set([f.owner, f.otherOwner]));
    expect(
      await repository.dueSyncTargets([f.otherOwner], { limit: 8, staleAfterMilliseconds: 300_000 })
    ).toEqual([{ ownerId: f.otherOwner, connectionId: f.otherConnection }]);

    const attemptedAt = new Date();
    await repository.recordSyncOutcome(f.otherOwner, f.otherConnection, {
      expectedGrantRevision: 1,
      outcome: "deferred",
      statusReason: "rate_limited",
      failedScopes: 0,
      consecutiveFailures: 1,
      nextSyncAt: new Date(attemptedAt.getTime() + 60_000),
      attemptedAt
    });
    expect(
      await repository.dueSyncTargets([f.otherOwner], { limit: 8, staleAfterMilliseconds: 300_000 })
    ).toEqual([]);
    expect(await repository.syncState(f.otherOwner, f.otherConnection)).toEqual({
      consecutiveFailures: 1
    });
  });
});
