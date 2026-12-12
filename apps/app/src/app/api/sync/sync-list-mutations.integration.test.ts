import { createHmac, randomUUID } from "node:crypto";

import { createProfileRepository, createTaskListRepository } from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";
import { PLANNER_SYNC_ENTITY_CLIENT_REVISION } from "@/lib/planner-sync-protocol";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { POST } from "./route";

/**
 * Track B step B1 (ADR 0055) against a disposable PostgreSQL: the four List kinds through
 * `/api/sync`. Each calls its canonical capability (`lists.create_v5`, `lists.update_v5`,
 * `lists.move`, `lists.archive_v4` or `lists.restore_v4`) only while the deployment lists the
 * `list` entity kind and the mutation kind; until then the server leaves it unsettled, with no
 * receipt.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "sync-list-mutations-auth-secret-at-least-32";
const rateLimitSecret = "sync-list-mutations-rate-limit-at-least-32";
const ownerId = "10000000-0000-4000-8000-0000000000b1";
const sessionId = "session-sync-list-mutations";
const clientId = "30000000-0000-4000-8000-0000000000b1";
const now = new Date("2026-12-12T10:00:00.000Z");
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, rateLimitSecret);
const LIST_KINDS = "list-create,list-update,list-move,list-set-archived";

type SyncResult = {
  mutationId: string;
  status: string;
  reason?: string;
  fields?: string[];
  revision?: string | null;
  serverTask?: unknown;
};
type SnapshotPage = {
  entityKind: string;
  entities: Array<{ entityId: string; revision: string; entity: Record<string, unknown> }>;
};
type SyncBody = { results: SyncResult[]; cursor: string; entitySnapshots?: SnapshotPage[] };

let harness: PostgresTestHarness;
let sequence = 0;

function headers(snapshot?: string): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "sync-list-mutations@example.test",
      name: null,
      sessionId,
      expiresAt: "2027-06-01T00:00:00.000Z"
    })
  ).toString("base64url");
  const result = new Headers({
    "content-type": "application/json",
    cookie: "uredan_timezone=UTC",
    origin: applicationOrigin,
    "x-uredan-sync-client": String(PLANNER_SYNC_ENTITY_CLIENT_REVISION),
    "x-uredan-sync-entities": "list",
    [TEST_NOW_HEADER]: now.toISOString(),
    [TEST_SESSION_HEADER]: payload,
    [TEST_SESSION_SIGNATURE_HEADER]: createHmac("sha256", authSecret).update(payload).digest("hex")
  });
  if (snapshot) result.set("x-uredan-sync-entity-snapshot", snapshot);
  return result;
}

async function sync(cursor: string | null, mutations: unknown[] = [], snapshot?: string) {
  const response = await POST(
    new Request(`${applicationOrigin}/api/sync`, {
      method: "POST",
      headers: headers(snapshot),
      body: JSON.stringify({ schemaVersion: 1, scopeToken, cursor, continuation: null, mutations })
    })
  );
  expect(response.status).toBe(200);
  return {
    body: (await response.json()) as SyncBody,
    features: response.headers.get("x-uredan-sync-features")
  };
}

/** One List mutation; an edit's base is the List's latest change, as a pull would give it. */
async function listMutation(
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
    entityKind: "list",
    entityId,
    baseRevision: kind === "list-create" ? null : await listHead(entityId),
    kind,
    ...fields
  };
}

function createList(entityId: string, list: Record<string, unknown> = {}) {
  return listMutation("list-create", entityId, {
    list: { name: "Errands", icon: null, colorToken: null, parentListId: null, sortKey: 0, ...list }
  });
}

async function listHead(entityId: string): Promise<string> {
  const [row] = await harness.queryRows<{ revision: string | null }>(
    `select max(revision)::text as revision from owner_entity_changes
      where owner_id = $1 and entity_kind = 'list' and entity_id = $2`,
    [ownerId, entityId]
  );
  return row?.revision ?? "0";
}

async function storedList(entityId: string) {
  const [row] = await harness.queryRows<{
    name: string;
    icon: string | null;
    colorToken: string | null;
    parentListId: string | null;
    sortKey: number;
    archived: boolean;
  }>(
    `select name, icon, color_token as "colorToken", parent_list_id::text as "parentListId",
            sort_key as "sortKey", archived_at is not null as archived
       from task_lists where owner_id = $1 and id = $2`,
    [ownerId, entityId]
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
  vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", "list");
  vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", LIST_KINDS);
}

describePostgres("List sync kinds (ADR 0055, Track B step B1) with disposable PostgreSQL", () => {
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
    await harness.seedAuthUsers([ownerId]);
    await createProfileRepository(harness.database).ensure({
      userId: ownerId,
      timezone: "UTC",
      now
    });
  });

  it("holds every List kind, without a receipt, until a deployment lists it and its entity kind", async () => {
    const listId = randomUUID();
    const create = await createList(listId);
    for (const [entityKinds, mutationKinds] of [
      ["", ""],
      ["list", ""],
      ["", LIST_KINDS]
    ]) {
      vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", entityKinds!);
      vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", mutationKinds!);
      const { body, features } = await sync("0", [create]);
      expect(body.results).toEqual([
        { mutationId: create.mutationId, status: "deferred", reason: "gate-closed" }
      ]);
      expect(features).not.toContain("mutation:list-create");
    }
    expect(await storedList(listId)).toBeNull();
    expect(await receiptCount()).toBe(0);

    switchOn();
    const { body, features } = await sync("0", [create]);
    for (const kind of LIST_KINDS.split(",")) expect(features).toContain(`mutation:${kind}`);
    expect(body.results).toEqual([
      { mutationId: create.mutationId, status: "applied", revision: await listHead(listId) }
    ]);
  });

  it("creates a List with the browser's ID at the server's key, replays it, and refuses a taken ID", async () => {
    switchOn();
    const lists = createTaskListRepository(harness.database);
    await lists.create(ownerId, { id: randomUUID(), name: "Existing" });
    const parentId = randomUUID();
    const childId = randomUUID();
    const parent = await createList(parentId, { name: "Home", icon: "home", colorToken: "teal" });
    // The provisional key is the browser's; the server puts the List at the end of its parent.
    const child = await createList(childId, {
      name: "Repairs",
      parentListId: parentId,
      sortKey: 7
    });
    const first = await sync("0", [parent, child]);
    expect(first.body.results.map(({ status }) => status)).toEqual(["applied", "applied"]);
    expect(await storedList(parentId)).toEqual({
      name: "Home",
      icon: "home",
      colorToken: "teal",
      parentListId: null,
      sortKey: 2048,
      archived: false
    });
    expect(await storedList(childId)).toMatchObject({ parentListId: parentId, sortKey: 1024 });

    // A List snapshot serves both at the revisions the results named, with the server's keys.
    const snapshot = await sync(null, [], "list");
    const served = snapshot.body.entitySnapshots?.[0]?.entities ?? [];
    expect(
      served
        .filter(({ entityId }) => entityId === parentId || entityId === childId)
        .map(({ entityId, revision, entity }) => [entityId, revision, entity.sortKey])
    ).toEqual(
      expect.arrayContaining([
        [parentId, first.body.results[0]!.revision, 2048],
        [childId, first.body.results[1]!.revision, 1024]
      ])
    );

    // A resend after a lost response replays the receipts.
    const resent = await sync("0", [parent, child]);
    expect(resent.body.results).toEqual(
      first.body.results.map((result) => ({ ...result, status: "duplicate" }))
    );
    const receipts = await receiptCount();

    // The ID is final: another create naming it is a conflict, never a second List.
    const taken = await createList(parentId, { name: "Other" });
    const settled = await sync("0", [taken]);
    expect(settled.body.results).toEqual([
      {
        mutationId: taken.mutationId,
        status: "conflict",
        reason: "already-exists",
        fields: [],
        serverTask: null
      }
    ]);
    expect(await storedList(parentId)).toMatchObject({ name: "Home" });
    expect(await receiptCount()).toBe(receipts + 1);
  });

  it("updates fields against their expected values and conflicts on a field changed elsewhere", async () => {
    switchOn();
    const listId = randomUUID();
    await sync("0", [await createList(listId, { name: "Errands", colorToken: "teal" })]);

    const rename = await listMutation("list-update", listId, {
      values: { name: "Weekend errands", icon: "shopping-cart" },
      expected: { name: "Errands", icon: null }
    });
    const renamed = await sync("0", [rename]);
    expect(renamed.body.results).toEqual([
      { mutationId: rename.mutationId, status: "applied", revision: await listHead(listId) }
    ]);
    expect(await storedList(listId)).toMatchObject({
      name: "Weekend errands",
      icon: "shopping-cart"
    });

    // Another device recoloured the List; this device still saw teal.
    await createTaskListRepository(harness.database).updateFields(ownerId, listId, {
      values: { colorToken: "rose" }
    });
    const stale = await listMutation("list-update", listId, {
      values: { name: "Errands again", colorToken: "amber" },
      expected: { name: "Weekend errands", colorToken: "teal" }
    });
    const head = await listHead(listId);
    const conflicted = await sync("0", [stale]);
    expect(conflicted.body.results).toEqual([
      {
        mutationId: stale.mutationId,
        status: "conflict",
        reason: "changed-field",
        fields: ["colorToken"],
        serverTask: null
      }
    ]);
    // Nothing of the conflicted update is written.
    expect(await storedList(listId)).toMatchObject({ name: "Weekend errands", colorToken: "rose" });
    expect(await listHead(listId)).toBe(head);

    // A value the List already holds changes nothing and is applied at the same revision.
    const same = await listMutation("list-update", listId, {
      values: { colorToken: "rose" },
      expected: { colorToken: "teal" }
    });
    expect((await sync("0", [same])).body.results).toEqual([
      { mutationId: same.mutationId, status: "applied", revision: head }
    ]);
  });

  it("moves a List between its anchors and under a parent, refusing an unusable parent", async () => {
    switchOn();
    const [first, second, third, parentId, archivedId] = [0, 1, 2, 3, 4].map(() => randomUUID());
    await sync("0", [
      await createList(first!, { name: "First" }),
      await createList(second!, { name: "Second" }),
      await createList(third!, { name: "Third" }),
      await createList(parentId!, { name: "Parent" }),
      await createList(archivedId!, { name: "Archived" })
    ]);
    await createTaskListRepository(harness.database).archive(ownerId, archivedId!, {}, now);

    // Third between First and Second.
    const between = await listMutation("list-move", third!, {
      parentListId: null,
      previousParentListId: null,
      afterId: first,
      beforeId: second,
      sortKey: 1536,
      previousSortKey: 3072
    });
    expect((await sync("0", [between])).body.results[0]).toMatchObject({ status: "applied" });
    expect((await storedList(third!))!.sortKey).toBe(1536);

    // Second under Parent; its key is the server's, at the end of Parent's children.
    const nest = await listMutation("list-move", second!, {
      parentListId: parentId,
      previousParentListId: null,
      afterId: null,
      beforeId: null,
      sortKey: 99,
      previousSortKey: 2048
    });
    expect((await sync("0", [nest])).body.results[0]).toMatchObject({ status: "applied" });
    expect(await storedList(second!)).toMatchObject({ parentListId: parentId, sortKey: 1024 });

    const into = (target: string, parentListId: string) =>
      listMutation("list-move", target, {
        parentListId,
        previousParentListId: null,
        afterId: null,
        beforeId: null,
        sortKey: 1,
        previousSortKey: 1
      });
    // An archived destination is a conflict on the parent, like any archived reference.
    const toArchived = await into(first!, archivedId!);
    // A parent that does not exist for the owner, and a cycle, are invalid.
    const toMissing = await into(first!, randomUUID());
    const cycle = await into(parentId!, second!);
    const { body } = await sync("0", [toArchived, toMissing, cycle]);
    expect(body.results).toEqual([
      {
        mutationId: toArchived.mutationId,
        status: "conflict",
        reason: "changed-field",
        fields: ["parentListId"],
        serverTask: null
      },
      { mutationId: toMissing.mutationId, status: "rejected", reason: "invalid" },
      { mutationId: cycle.mutationId, status: "rejected", reason: "invalid" }
    ]);
    expect(await storedList(first!)).toMatchObject({ parentListId: null });
    expect(await storedList(parentId!)).toMatchObject({ parentListId: null });
  });

  it("archives and restores, applying a state the List already has, and a removed List wins", async () => {
    switchOn();
    const listId = randomUUID();
    await sync("0", [await createList(listId)]);
    const archive = await listMutation("list-set-archived", listId, {
      archived: true,
      previousArchived: false
    });
    expect((await sync("0", [archive])).body.results[0]).toMatchObject({ status: "applied" });
    expect(await storedList(listId)).toMatchObject({ archived: true });

    const head = await listHead(listId);
    const again = await listMutation("list-set-archived", listId, {
      archived: true,
      previousArchived: false
    });
    expect((await sync("0", [again])).body.results).toEqual([
      { mutationId: again.mutationId, status: "applied", revision: head }
    ]);

    const restore = await listMutation("list-set-archived", listId, {
      archived: false,
      previousArchived: true
    });
    expect((await sync("0", [restore])).body.results[0]).toMatchObject({ status: "applied" });
    expect(await storedList(listId)).toMatchObject({ archived: false });

    // Removed online: a stale offline rename becomes a `deleted` conflict.
    const rename = await listMutation("list-update", listId, {
      values: { name: "Too late" },
      expected: { name: "Errands" }
    });
    const lists = createTaskListRepository(harness.database);
    await lists.archive(ownerId, listId, {}, now);
    await lists.remove(ownerId, listId, {});
    expect((await sync("0", [rename])).body.results).toEqual([
      {
        mutationId: rename.mutationId,
        status: "conflict",
        reason: "deleted",
        fields: [],
        serverTask: null
      }
    ]);

    // An entity ID is final: re-creating the removed List is `already-exists`, and the stale
    // rename stays a `deleted` conflict instead of applying to a new List.
    const recreate = await createList(listId, { name: "Errands again" });
    expect((await sync("0", [recreate])).body.results).toEqual([
      {
        mutationId: recreate.mutationId,
        status: "conflict",
        reason: "already-exists",
        fields: [],
        serverTask: null
      }
    ]);
    expect(await storedList(listId)).toBeNull();
    const staleRename = await listMutation("list-update", listId, {
      values: { name: "Too late" },
      expected: { name: "Errands" }
    });
    expect((await sync("0", [staleRename])).body.results[0]).toMatchObject({
      status: "conflict",
      reason: "deleted"
    });
  });

  it("treats another owner's List as missing, as parent, anchor, or target, and leaves it unchanged", async () => {
    switchOn();
    const otherOwnerId = "10000000-0000-4000-8000-0000000000b2";
    await harness.seedAuthUsers([otherOwnerId]);
    await createProfileRepository(harness.database).ensure({
      userId: otherOwnerId,
      timezone: "UTC",
      now
    });
    const lists = createTaskListRepository(harness.database);
    const [theirs, theirsToo] = [randomUUID(), randomUUID()];
    await lists.createWithId(otherOwnerId, { id: theirs, name: "Theirs" });
    await lists.createWithId(otherOwnerId, { id: theirsToo, name: "Theirs too" });
    const theirRows = () =>
      harness.queryRows(
        `select id::text, name, parent_list_id::text, sort_key, version, archived_at
           from task_lists where owner_id = $1 order by id`,
        [otherOwnerId]
      );
    const before = await theirRows();
    const [first, second] = [randomUUID(), randomUUID()];
    expect(
      (await sync("0", [await createList(first), await createList(second)])).body.results
    ).toMatchObject([{ status: "applied" }, { status: "applied" }]);

    // As a parent: refused as invalid, like a missing parent.
    const nested = await createList(randomUUID(), { parentListId: theirs });
    const move = await listMutation("list-move", first, {
      parentListId: theirs,
      previousParentListId: null,
      afterId: null,
      beforeId: null,
      sortKey: 0,
      previousSortKey: 1024
    });
    expect((await sync("0", [nested, move])).body.results).toEqual([
      { mutationId: nested.mutationId, status: "rejected", reason: "invalid" },
      { mutationId: move.mutationId, status: "rejected", reason: "invalid" }
    ]);

    // As anchors: absent among this owner's Lists, so the List goes to the end.
    const anchored = await listMutation("list-move", first, {
      parentListId: null,
      previousParentListId: null,
      afterId: theirs,
      beforeId: theirsToo,
      sortKey: 1536,
      previousSortKey: 1024
    });
    expect((await sync("0", [anchored])).body.results[0]).toMatchObject({ status: "applied" });
    expect((await storedList(first))!.sortKey).toBeGreaterThan((await storedList(second))!.sortKey);

    // As the target of an update, a move, or an archive.
    const targets = [
      await listMutation("list-update", theirs, {
        values: { name: "Mine now" },
        expected: { name: "Theirs" }
      }),
      await listMutation("list-move", theirs, {
        parentListId: null,
        previousParentListId: null,
        afterId: first,
        beforeId: null,
        sortKey: 4096,
        previousSortKey: 1024
      }),
      await listMutation("list-set-archived", theirs, { archived: true, previousArchived: false })
    ];
    expect((await sync("0", targets)).body.results).toEqual(
      targets.map(({ mutationId }) => ({ mutationId, status: "rejected", reason: "not-found" }))
    );
    expect(await theirRows()).toEqual(before);
  });
});
