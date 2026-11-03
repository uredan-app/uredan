import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createAzureDevOpsTaskSourceRepository,
  createAzureDevOpsWorkRepository,
  createIntegrationConnectionRepository,
  createTaskRepository,
  TaskConflictError,
  type CreateAzureDevOpsWorkItemTaskInput
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";
import {
  azureFixture as f,
  azurePullRequest,
  azureWorkItem,
  replaceAzureItems,
  seedAzureConnection,
  seedAzureOwners,
  type AzureScope
} from "./fixtures/azure-devops-work";

const describePostgres =
  process.env.UREDAN_RUN_DB_INTEGRATION === "1" ? describe.sequential : describe.skip;
let harness: PostgresTestHarness;
const recent = () => new Date(Date.now() - 60_000);
const digest = (value: string) => value.repeat(64).slice(0, 64);
const tasks = () => createTaskRepository(harness.database);
const sources = () => createAzureDevOpsTaskSourceRepository(harness.database);
const available = async () =>
  (
    await createAzureDevOpsWorkRepository(harness.database).list(f.owner, {
      state: "active",
      allowedItemKinds: ["work_item", "pull_request"],
      pageSize: 50
    })
  ).items.map(({ number }) => number);

async function itemId(number: number): Promise<string> {
  const [row] = await harness.queryRows<{ id: string }>(
    `select id from integration_source_resources
      where owner_id = $1::uuid and provider = 'azure_devops'
        and resource_type in ('work_item', 'pull_request') and immutable_resource_id like $2`,
    [f.owner, `%${number}`]
  );
  if (!row) throw new Error("Missing seeded Azure item.");
  return row.id;
}

function capture(
  resourceId: string,
  overrides: Partial<CreateAzureDevOpsWorkItemTaskInput> = {}
): CreateAzureDevOpsWorkItemTaskInput {
  return {
    itemId: resourceId,
    idempotencyKey: randomUUID(),
    requestDigest: digest("a"),
    title: "Captured work",
    listId: null,
    labelIds: [],
    allowedItemKinds: ["work_item", "pull_request"],
    ...overrides
  };
}

describePostgres("Azure DevOps task capture and provenance", () => {
  let scope: AzureScope;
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
    const confirmedAt = recent();
    scope = await seedAzureConnection(harness, {
      owner: f.owner,
      connectionId: f.firstConnection,
      label: "Work",
      confirmedAt,
      selectRepository: true
    });
    await replaceAzureItems(harness, {
      owner: f.owner,
      connectionId: f.firstConnection,
      scope,
      itemKind: "work_item",
      items: [azureWorkItem(f.owner, 7, { title: "Fix sign-in" }), azureWorkItem(f.owner, 8)],
      confirmedAt
    });
    await replaceAzureItems(harness, {
      owner: f.owner,
      connectionId: f.firstConnection,
      scope,
      itemKind: "pull_request",
      items: [azurePullRequest(f.owner, 41)],
      confirmedAt
    });
  });

  it("commits task, placement, link, snapshot and receipt together and replays idempotently", async () => {
    const resourceId = await itemId(7);
    const input = capture(resourceId, { plannedDate: "2026-11-04" });
    expect(await sources().ownerHasActiveSources(f.owner)).toBe(false);
    const result = await tasks().createFromAzureDevOpsWorkItem(f.owner, input);
    expect(result).toMatchObject({ resourceId, result: "created" });
    const task = await tasks().getById(f.owner, result.taskId);
    expect(task).toMatchObject({ title: "Captured work", plannedDate: "2026-11-04" });
    expect(await available()).toEqual([8, 41]);

    await expect(tasks().createFromAzureDevOpsWorkItem(f.owner, input)).resolves.toEqual(result);
    await expect(
      tasks().getAzureDevOpsTaskCaptureReceipt(f.owner, input.idempotencyKey, input.requestDigest)
    ).resolves.toEqual(result);
    await expect(
      tasks().createFromAzureDevOpsWorkItem(f.owner, { ...input, requestDigest: digest("b") })
    ).rejects.toBeInstanceOf(TaskConflictError);

    await expect(sources().listForTask(f.owner, result.taskId)).resolves.toEqual([
      expect.objectContaining({
        kind: "azure_devops",
        linkId: result.linkId,
        itemKind: "work_item",
        number: 7,
        title: "Fix sign-in",
        typeLabel: "Task",
        organizationName: "Contoso",
        projectName: "Planner",
        repositoryName: null,
        externalHref: "https://dev.azure.com/contoso/Planner/_workitems/edit/7",
        accountLabels: ["Work"],
        connectionState: "connected",
        sourceState: "available",
        relationshipMode: "created_from",
        linkVersion: 1
      })
    ]);
    await expect(sources().listForTask(f.otherOwner, result.taskId)).rejects.toThrow();
    expect(await sources().ownerHasActiveSources(f.owner)).toBe(true);
    expect(await sources().ownerHasActiveSources(f.otherOwner)).toBe(false);
  });

  it("returns the existing task for concurrent captures of the same exact item", async () => {
    const resourceId = await itemId(41);
    const results = await Promise.all([
      tasks().createFromAzureDevOpsWorkItem(f.owner, capture(resourceId)),
      tasks().createFromAzureDevOpsWorkItem(f.owner, capture(resourceId))
    ]);
    expect(results.map(({ result }) => result).sort()).toEqual(["already_linked", "created"]);
    expect(new Set(results.map(({ taskId }) => taskId)).size).toBe(1);
    const [count] = await harness.queryRows<{ count: number }>(
      `select count(*)::int as count from tasks where owner_id = $1::uuid`,
      [f.owner]
    );
    expect(count?.count).toBe(1);
  });

  it("rejects stale, omitted, kill-switched or foreign items without a partial task", async () => {
    const seven = await itemId(7);
    const eight = await itemId(8);
    await expect(
      tasks().createFromAzureDevOpsWorkItem(
        f.owner,
        capture(seven, { allowedItemKinds: ["pull_request"] })
      )
    ).rejects.toBeInstanceOf(TaskConflictError);
    await expect(
      tasks().createFromAzureDevOpsWorkItem(f.otherOwner, capture(seven))
    ).rejects.toBeInstanceOf(TaskConflictError);
    await replaceAzureItems(harness, {
      owner: f.owner,
      connectionId: f.firstConnection,
      scope,
      itemKind: "work_item",
      items: [azureWorkItem(f.owner, 8)],
      confirmedAt: new Date(Date.now() - 30_000)
    });
    await expect(
      tasks().createFromAzureDevOpsWorkItem(f.owner, capture(seven))
    ).rejects.toBeInstanceOf(TaskConflictError);
    await harness.queryRows(
      `update integration_item_collections set last_confirmed_at = now() - interval '2 hours'
        where owner_id = $1::uuid`,
      [f.owner]
    );
    await expect(
      tasks().createFromAzureDevOpsWorkItem(f.owner, capture(eight))
    ).rejects.toBeInstanceOf(TaskConflictError);
    const [count] = await harness.queryRows<{ count: number }>(
      `select count(*)::int as count from tasks where owner_id = $1::uuid`,
      [f.owner]
    );
    expect(count?.count).toBe(0);
  });

  it("keeps provenance through source removal, completion, Trash and disconnect", async () => {
    const result = await tasks().createFromAzureDevOpsWorkItem(f.owner, capture(await itemId(7)));
    await replaceAzureItems(harness, {
      owner: f.owner,
      connectionId: f.firstConnection,
      scope,
      itemKind: "work_item",
      items: [],
      confirmedAt: new Date(Date.now() - 30_000)
    });
    let task = await tasks().getById(f.owner, result.taskId);
    expect(task?.completedAt ?? null).toBeNull();
    task = await tasks().setCompletion(f.owner, result.taskId, true);
    await tasks().trash(f.owner, result.taskId, { expectedVersion: task.version });
    expect(await sources().listForTask(f.owner, result.taskId)).toEqual([
      expect.objectContaining({ number: 7, connectionState: "connected" })
    ]);

    await createIntegrationConnectionRepository(harness.database).purgeConnection(
      f.owner,
      f.firstConnection
    );
    expect(await sources().listForTask(f.owner, result.taskId)).toEqual([
      expect.objectContaining({
        number: 7,
        title: "Fix sign-in",
        externalHref: null,
        accountLabels: [],
        connectionState: "disconnected",
        sourceState: "unavailable"
      })
    ]);
    expect(await tasks().getByIdIncludingTrash(f.owner, result.taskId)).not.toBeNull();
  });

  it("releases the item through v3 unlink or permanent deletion but not through v2", async () => {
    const seven = await itemId(7);
    const first = await tasks().createFromAzureDevOpsWorkItem(f.owner, capture(seven));
    const detach = {
      taskId: first.taskId,
      linkId: first.linkId,
      expectedLinkVersion: 1,
      idempotencyKey: randomUUID()
    };
    await expect(tasks().detachIntegrationSourceV2(f.owner, detach)).rejects.toBeInstanceOf(
      TaskConflictError
    );
    await expect(
      tasks().detachIntegrationSourceV3(f.owner, { ...detach, idempotencyKey: randomUUID() })
    ).resolves.toMatchObject({ detached: true });
    expect(await sources().listForTask(f.owner, first.taskId)).toEqual([]);
    expect(await sources().ownerHasActiveSources(f.owner)).toBe(false);
    expect(await available()).toContain(7);
    expect(await tasks().getById(f.owner, first.taskId)).not.toBeNull();

    const second = await tasks().createFromAzureDevOpsWorkItem(f.owner, capture(seven));
    expect(second).toMatchObject({ result: "created" });
    const current = await tasks().getById(f.owner, second.taskId);
    await tasks().trash(f.owner, second.taskId, { expectedVersion: current!.version });
    const trashed = await tasks().getByIdIncludingTrash(f.owner, second.taskId);
    await tasks().permanentlyDelete(f.owner, second.taskId, {
      expectedVersion: trashed!.version
    });
    expect(await available()).toContain(7);
  });
});
