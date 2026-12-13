import { createHmac, randomUUID } from "node:crypto";

import {
  createProfileRepository,
  createTaskLabelRepository,
  createTaskListRepository,
  createTaskRepository
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";
import { PLANNER_SYNC_ENTITY_CLIENT_REVISION } from "@/lib/planner-sync-protocol";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { POST } from "./route";

/**
 * Track B step B2 (ADR 0055) against a disposable PostgreSQL: the four label kinds through
 * `/api/sync`, for global and List-scoped labels. A create, update, or move calls
 * `labels.apply_v2` or `list_labels.apply_v2`; an archive or restore calls v1 `labels.apply` or
 * `list_labels.apply` at the current version. Each runs only while the deployment lists the
 * `label` entity kind and the mutation kind; until then the server leaves it unsettled, with no
 * receipt.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "sync-label-mutations-auth-secret-at-least-32";
const rateLimitSecret = "sync-label-mutations-rate-limit-at-least-32";
const ownerId = "10000000-0000-4000-8000-0000000000d1";
const otherOwnerId = "10000000-0000-4000-8000-0000000000d2";
const sessionId = "session-sync-label-mutations";
const clientId = "30000000-0000-4000-8000-0000000000d1";
const now = new Date("2026-12-13T10:00:00.000Z");
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, rateLimitSecret);
const LABEL_KINDS = "label-create,label-update,label-move,label-set-archived";

type SyncResult = {
  mutationId: string;
  status: string;
  reason?: string;
  fields?: string[];
  revision?: string | null;
  serverTask?: unknown;
};
type SyncBody = { results: SyncResult[]; cursor: string };

let harness: PostgresTestHarness;
let sequence = 0;

function headers(): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "sync-label-mutations@example.test",
      name: null,
      sessionId,
      expiresAt: "2027-06-01T00:00:00.000Z"
    })
  ).toString("base64url");
  return new Headers({
    "content-type": "application/json",
    cookie: "uredan_timezone=UTC",
    origin: applicationOrigin,
    "x-uredan-sync-client": String(PLANNER_SYNC_ENTITY_CLIENT_REVISION),
    "x-uredan-sync-entities": "list,label",
    [TEST_NOW_HEADER]: now.toISOString(),
    [TEST_SESSION_HEADER]: payload,
    [TEST_SESSION_SIGNATURE_HEADER]: createHmac("sha256", authSecret).update(payload).digest("hex")
  });
}

async function sync(mutations: unknown[]) {
  const response = await POST(
    new Request(`${applicationOrigin}/api/sync`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        schemaVersion: 1,
        scopeToken,
        cursor: "0",
        continuation: null,
        mutations
      })
    })
  );
  expect(response.status).toBe(200);
  return {
    body: (await response.json()) as SyncBody,
    features: response.headers.get("x-uredan-sync-features")
  };
}

/** One label mutation; an edit's base is the label's latest change, as a pull would give it. */
async function labelMutation(
  kind: string,
  entityId: string,
  fields: Record<string, unknown>
): Promise<Record<string, unknown>> {
  sequence += 1;
  return {
    schemaVersion: 1,
    mutationId: randomUUID(),
    clientId,
    clientSequence: String(sequence),
    entityKind: "label",
    entityId,
    baseRevision: kind === "label-create" ? null : await labelHead(entityId),
    kind,
    ...fields
  };
}

function createLabel(entityId: string, label: Record<string, unknown> = {}) {
  return labelMutation("label-create", entityId, {
    label: { listId: null, name: "Calls", icon: null, colorToken: "stone", ...label }
  });
}

function rename(entityId: string, from: string, to: string) {
  return labelMutation("label-update", entityId, {
    values: { name: to },
    expected: { name: from }
  });
}

function moveLabel(entityId: string, afterId: string | null, beforeId: string | null) {
  return labelMutation("label-move", entityId, {
    afterId,
    beforeId,
    sortKey: 1536,
    previousSortKey: null
  });
}

function setArchived(entityId: string, archived: boolean) {
  return labelMutation("label-set-archived", entityId, {
    archived,
    previousArchived: !archived
  });
}

async function labelHead(entityId: string): Promise<string> {
  const [row] = await harness.queryRows<{ revision: string | null }>(
    `select max(revision)::text as revision from owner_entity_changes
      where owner_id = $1 and entity_kind = 'label' and entity_id = $2`,
    [ownerId, entityId]
  );
  return row?.revision ?? "0";
}

async function storedLabel(entityId: string, owner = ownerId) {
  const [row] = await harness.queryRows<{
    listId: string | null;
    name: string;
    icon: string | null;
    colorToken: string;
    sortKey: number | null;
    archived: boolean;
  }>(
    `select list_id::text as "listId", name, icon, color_token as "colorToken",
            sort_key as "sortKey", archived_at is not null as archived
       from task_labels where owner_id = $1 and id = $2`,
    [owner, entityId]
  );
  return row ?? null;
}

async function receiptCount(): Promise<number> {
  const [row] = await harness.queryRows<{ count: number }>(
    `select count(*)::integer as count from sync_mutation_receipts where owner_id = $1`,
    [ownerId]
  );
  return row?.count ?? 0;
}

function switchOn() {
  vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", "label");
  vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", LABEL_KINDS);
}

function conflict(mutation: Record<string, unknown>, reason: string, fields: string[] = []) {
  return { mutationId: mutation.mutationId, status: "conflict", reason, fields, serverTask: null };
}

function rejected(mutation: Record<string, unknown>, reason: string) {
  return { mutationId: mutation.mutationId, status: "rejected", reason };
}

describePostgres("label sync kinds (ADR 0055, Track B step B2) with disposable PostgreSQL", () => {
  beforeAll(async () => {
    vi.stubEnv("UREDAN_AUTH_MODE", "test");
    vi.stubEnv("UREDAN_TEST_AUTH_SECRET", authSecret);
    vi.stubEnv("RATE_LIMIT_SECRET", rateLimitSecret);
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);

  afterAll(async () => {
    if (harness) {
      try {
        await harness.reset();
      } finally {
        await harness.close();
      }
    }
    vi.unstubAllEnvs();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", "");
    vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", "");
    await harness.reset();
    await harness.seedAuthUsers([ownerId, otherOwnerId]);
    for (const userId of [ownerId, otherOwnerId]) {
      await createProfileRepository(harness.database).ensure({ userId, timezone: "UTC", now });
    }
  });

  it("holds every label kind, without a receipt, until a deployment lists it and its entity kind", async () => {
    const labelId = randomUUID();
    const create = await createLabel(labelId);
    for (const [entityKinds, mutationKinds] of [
      ["", ""],
      ["label", ""],
      ["", LABEL_KINDS],
      ["list", LABEL_KINDS]
    ]) {
      vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", entityKinds!);
      vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", mutationKinds!);
      const { body, features } = await sync([create]);
      expect(body.results).toEqual([
        { mutationId: create.mutationId, status: "deferred", reason: "gate-closed" }
      ]);
      expect(features).not.toContain("mutation:label-create");
    }
    expect(await storedLabel(labelId)).toBeNull();
    expect(await receiptCount()).toBe(0);

    switchOn();
    const { body, features } = await sync([create]);
    for (const kind of LABEL_KINDS.split(",")) expect(features).toContain(`mutation:${kind}`);
    expect(body.results).toEqual([
      { mutationId: create.mutationId, status: "applied", revision: await labelHead(labelId) }
    ]);
  });

  it("creates global and List-scoped labels with the browser's IDs, replays them, and refuses a taken ID or name", async () => {
    switchOn();
    const listId = randomUUID();
    await createTaskListRepository(harness.database).createWithId(ownerId, {
      id: listId,
      name: "Work"
    });
    const [globalId, scopedId] = [randomUUID(), randomUUID()];
    const global = await createLabel(globalId, {
      name: "Deep work",
      icon: "star",
      colorToken: "teal"
    });
    const scoped = await createLabel(scopedId, { listId, name: "Waiting" });
    const first = await sync([global, scoped]);
    expect(first.body.results.map(({ status }) => status)).toEqual(["applied", "applied"]);
    expect(await storedLabel(globalId)).toEqual({
      listId: null,
      name: "Deep work",
      icon: "star",
      colorToken: "teal",
      sortKey: null,
      archived: false
    });
    expect(await storedLabel(scopedId)).toMatchObject({ listId, name: "Waiting", sortKey: null });

    // A resend after a lost response replays the receipts.
    const resent = await sync([global, scoped]);
    expect(resent.body.results).toEqual(
      first.body.results.map((result) => ({ ...result, status: "duplicate" }))
    );

    // The ID is final, and a name is unique across scopes: both are `already-exists`.
    const takenId = await createLabel(globalId, { name: "Other" });
    const takenName = await createLabel(randomUUID(), { listId, name: "DEEP WORK" });
    expect((await sync([takenId, takenName])).body.results).toEqual([
      conflict(takenId, "already-exists"),
      conflict(takenName, "already-exists")
    ]);
    expect(await storedLabel(globalId)).toMatchObject({ name: "Deep work" });
  });

  it("refuses a List-scoped create in an archived, missing, or another owner's List", async () => {
    switchOn();
    const lists = createTaskListRepository(harness.database);
    const [archivedId, theirsId] = [randomUUID(), randomUUID()];
    await lists.createWithId(ownerId, { id: archivedId, name: "Old" });
    await lists.archive(ownerId, archivedId, {}, now);
    await lists.createWithId(otherOwnerId, { id: theirsId, name: "Theirs" });
    const theirLabels = await createTaskLabelRepository(harness.database).list(otherOwnerId, {
      archived: "all",
      listId: "all"
    });

    const inArchived = await createLabel(randomUUID(), { listId: archivedId });
    const inMissing = await createLabel(randomUUID(), { listId: randomUUID(), name: "Nowhere" });
    const inTheirs = await createLabel(randomUUID(), { listId: theirsId, name: "Mine" });
    expect((await sync([inArchived, inMissing, inTheirs])).body.results).toEqual([
      conflict(inArchived, "changed-field", ["listId"]),
      rejected(inMissing, "invalid"),
      rejected(inTheirs, "invalid")
    ]);
    for (const { entityId } of [inArchived, inMissing, inTheirs] as { entityId: string }[]) {
      expect(await storedLabel(entityId)).toBeNull();
    }
    expect(
      await createTaskLabelRepository(harness.database).list(otherOwnerId, {
        archived: "all",
        listId: "all"
      })
    ).toEqual(theirLabels);
  });

  it("updates fields against their expected values, bumping tasks that show the label", async () => {
    switchOn();
    const labelId = randomUUID();
    await sync([await createLabel(labelId, { name: "Calls", colorToken: "teal" })]);
    const tasks = createTaskRepository(harness.database);
    const task = await tasks.create(ownerId, { title: "Call the bank", plannedDate: null });
    await createTaskLabelRepository(harness.database).setTaskLabels(ownerId, task.id, {
      expectedTaskVersion: task.version,
      labelIds: [labelId]
    });
    const taskVersion = (await tasks.getById(ownerId, task.id))!.version;

    const renamed = await rename(labelId, "Calls", "Phone");
    expect((await sync([renamed])).body.results).toEqual([
      { mutationId: renamed.mutationId, status: "applied", revision: await labelHead(labelId) }
    ]);
    expect(await storedLabel(labelId)).toMatchObject({ name: "Phone", colorToken: "teal" });
    expect((await tasks.getById(ownerId, task.id))!.version).toBe(taskVersion + 1);

    // Another device recoloured the label; this device still saw teal.
    await createTaskLabelRepository(harness.database).updateFields(
      ownerId,
      labelId,
      { values: { colorToken: "rose" } },
      { listId: null }
    );
    const stale = await labelMutation("label-update", labelId, {
      values: { name: "Calls again", colorToken: "amber" },
      expected: { name: "Phone", colorToken: "teal" }
    });
    const head = await labelHead(labelId);
    expect((await sync([stale])).body.results).toEqual([
      conflict(stale, "changed-field", ["colorToken"])
    ]);
    expect(await storedLabel(labelId)).toMatchObject({ name: "Phone", colorToken: "rose" });
    expect(await labelHead(labelId)).toBe(head);

    // A value the label already holds changes nothing and is applied at the same revision.
    const same = await labelMutation("label-update", labelId, {
      values: { colorToken: "rose" },
      expected: { colorToken: "teal" }
    });
    expect((await sync([same])).body.results).toEqual([
      { mutationId: same.mutationId, status: "applied", revision: head }
    ]);
  });

  it("moves a label between its anchors, at the server's key", async () => {
    switchOn();
    const [first, second, third] = [randomUUID(), randomUUID(), randomUUID()];
    await sync([
      await createLabel(first, { name: "A" }),
      await createLabel(second, { name: "B" }),
      await createLabel(third, { name: "C" })
    ]);
    // C between A and B: the scope has no keys yet, so the server numbers it.
    const between = await moveLabel(third, first, second);
    expect((await sync([between])).body.results[0]).toMatchObject({ status: "applied" });
    const keys = await Promise.all(
      [first, third, second].map(async (labelId) => (await storedLabel(labelId))!.sortKey)
    );
    expect(keys).toEqual([1024, 2048, 3072]);

    // B between A and C: the integer midpoint, the browser's provisional key aside.
    const midpoint = await moveLabel(second, first, third);
    expect((await sync([midpoint])).body.results[0]).toMatchObject({ status: "applied" });
    expect((await storedLabel(second))!.sortKey).toBe(1536);
  });

  it("archives and restores, applying a state the label already has, and refuses one in an archived List", async () => {
    switchOn();
    const lists = createTaskListRepository(harness.database);
    const listId = randomUUID();
    await lists.createWithId(ownerId, { id: listId, name: "Work" });
    const [labelId, scopedId] = [randomUUID(), randomUUID()];
    await sync([await createLabel(labelId), await createLabel(scopedId, { listId, name: "Wait" })]);

    const archive = await setArchived(labelId, true);
    expect((await sync([archive])).body.results[0]).toMatchObject({ status: "applied" });
    expect(await storedLabel(labelId)).toMatchObject({ archived: true });

    const head = await labelHead(labelId);
    const again = await setArchived(labelId, true);
    expect((await sync([again])).body.results).toEqual([
      { mutationId: again.mutationId, status: "applied", revision: head }
    ]);

    const restore = await setArchived(labelId, false);
    expect((await sync([restore])).body.results[0]).toMatchObject({ status: "applied" });
    expect(await storedLabel(labelId)).toMatchObject({ archived: false });

    const scoped = await setArchived(scopedId, true);
    await lists.archive(ownerId, listId, {}, now);
    expect((await sync([scoped])).body.results).toEqual([
      conflict(scoped, "changed-field", ["listId"])
    ]);
    expect(await storedLabel(scopedId)).toMatchObject({ archived: false });
  });

  it("settles a stale change to a removed label as deleted and refuses its ID", async () => {
    switchOn();
    const labelId = randomUUID();
    await sync([await createLabel(labelId)]);
    const staleRename = await rename(labelId, "Calls", "Too late");
    const labels = createTaskLabelRepository(harness.database);
    await labels.setArchived(ownerId, labelId, true, 1);
    await labels.remove(ownerId, labelId, { expectedVersion: 2 });

    expect((await sync([staleRename])).body.results).toEqual([conflict(staleRename, "deleted")]);
    // An entity ID is final: re-creating the removed label is `already-exists`.
    const recreate = await createLabel(labelId, { name: "Calls again" });
    expect((await sync([recreate])).body.results).toEqual([conflict(recreate, "already-exists")]);
    expect(await storedLabel(labelId)).toBeNull();
  });

  it("treats another owner's label as missing, as anchor or target, and leaves it unchanged", async () => {
    switchOn();
    const lists = createTaskListRepository(harness.database);
    const labels = createTaskLabelRepository(harness.database);
    const theirListId = randomUUID();
    await lists.createWithId(otherOwnerId, { id: theirListId, name: "Theirs" });
    const [theirs, theirsScoped] = [randomUUID(), randomUUID()];
    await labels.createWithId(otherOwnerId, { id: theirs, listId: null, name: "Theirs" });
    await labels.createWithId(otherOwnerId, {
      id: theirsScoped,
      listId: theirListId,
      name: "Theirs too"
    });
    const before = await labels.list(otherOwnerId, { archived: "all", listId: "all" });

    const [first, second] = [randomUUID(), randomUUID()];
    await sync([await createLabel(first, { name: "A" }), await createLabel(second, { name: "B" })]);
    // As anchors: absent among this owner's labels, so the label goes to the end.
    const anchored = await moveLabel(first, theirs, theirsScoped);
    expect((await sync([anchored])).body.results[0]).toMatchObject({ status: "applied" });
    expect((await storedLabel(first))!.sortKey).toBeGreaterThan(
      (await storedLabel(second))!.sortKey!
    );

    // As the target of an update, a move, or an archive, global or List-scoped.
    const targets = [];
    for (const target of [theirs, theirsScoped]) {
      targets.push(
        await rename(target, "Theirs", "Mine now"),
        await moveLabel(target, first, null),
        await setArchived(target, true)
      );
    }
    expect((await sync(targets)).body.results).toEqual(
      targets.map((mutation) => rejected(mutation, "not-found"))
    );
    expect(await labels.list(otherOwnerId, { archived: "all", listId: "all" })).toEqual(before);
  });

  it("refuses a create once the scope holds 500 labels", async () => {
    switchOn();
    await harness.queryRows(
      `insert into task_labels (id, owner_id, name, normalized_name)
       select gen_random_uuid(), $1, 'Label ' || n, 'label ' || n
         from generate_series(1, 500) as n`,
      [ownerId]
    );
    const full = await createLabel(randomUUID(), { name: "One more" });
    expect((await sync([full])).body.results).toEqual([rejected(full, "invalid")]);
    expect(await storedLabel(full.entityId as string)).toBeNull();
  });
});
