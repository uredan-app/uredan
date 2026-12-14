import { createHmac, randomUUID } from "node:crypto";

import {
  createProfileRepository,
  createTaskLabelRepository,
  createTaskListRepository,
  createTaskSavedViewRepository,
  type SavedTaskViewDefinition
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";
import { PLANNER_SYNC_ENTITY_CLIENT_REVISION } from "@/lib/planner-sync-protocol";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { POST } from "./route";

/**
 * Track B step B3 (ADR 0055) against a disposable PostgreSQL: the four saved-view kinds through
 * `/api/sync`. A create, update, or move calls `saved_views.apply_v2`; an archive or restore
 * calls v1 `saved_views.apply` at the current version. Each runs only while the deployment lists
 * the `saved-view` entity kind and the mutation kind; until then the server leaves it
 * unsettled, with no receipt.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "sync-saved-view-mutations-auth-secret-32";
const rateLimitSecret = "sync-saved-view-mutations-rate-limit-32";
const ownerId = "10000000-0000-4000-8000-0000000000e1";
const otherOwnerId = "10000000-0000-4000-8000-0000000000e2";
const sessionId = "session-sync-saved-view-mutations";
const clientId = "30000000-0000-4000-8000-0000000000e1";
const now = new Date("2026-12-14T10:00:00.000Z");
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, rateLimitSecret);
const VIEW_KINDS = "saved-view-create,saved-view-update,saved-view-move,saved-view-set-archived";

type SyncResult = {
  mutationId: string;
  status: string;
  reason?: string;
  fields?: string[];
  revision?: string | null;
};
type SyncBody = { results: SyncResult[]; cursor: string };
type Definition = SavedTaskViewDefinition;

let harness: PostgresTestHarness;
let sequence = 0;

function headers(): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "sync-saved-view-mutations@example.test",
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
    "x-uredan-sync-entities": "list,label,saved-view",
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

function definition(filters: Record<string, unknown>[] = [], sort = "due_asc"): Definition {
  return { base: "all", filters, sort } as unknown as Definition;
}

/** One saved-view mutation; an edit's base is the view's latest change, as a pull gives it. */
async function viewMutation(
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
    entityKind: "saved-view",
    entityId,
    baseRevision: kind === "saved-view-create" ? null : await viewHead(entityId),
    kind,
    ...fields
  };
}

function createView(entityId: string, name = "Due soon", viewDefinition = definition()) {
  return viewMutation("saved-view-create", entityId, {
    view: { name, definition: viewDefinition, sortKey: 4096 }
  });
}

function updateView(
  entityId: string,
  values: Record<string, unknown>,
  expected: Record<string, unknown>
) {
  return viewMutation("saved-view-update", entityId, { values, expected });
}

function moveView(entityId: string, afterId: string | null, beforeId: string | null) {
  return viewMutation("saved-view-move", entityId, {
    afterId,
    beforeId,
    sortKey: 1536,
    previousSortKey: 1024
  });
}

function setArchived(entityId: string, archived: boolean) {
  return viewMutation("saved-view-set-archived", entityId, {
    archived,
    previousArchived: !archived
  });
}

async function viewHead(entityId: string): Promise<string> {
  const [row] = await harness.queryRows<{ revision: string | null }>(
    `select max(revision)::text as revision from owner_entity_changes
      where owner_id = $1 and entity_kind = 'saved-view' and entity_id = $2`,
    [ownerId, entityId]
  );
  return row?.revision ?? "0";
}

async function storedView(entityId: string, owner = ownerId) {
  const [row] = await harness.queryRows<{
    name: string;
    definition: Definition;
    sortKey: number;
    archived: boolean;
    version: number;
  }>(
    `select name, definition, sort_key as "sortKey", archived_at is not null as archived, version
       from task_saved_views where owner_id = $1 and id = $2`,
    [owner, entityId]
  );
  return row ?? null;
}

/** The owner's active views in the server's order. */
async function activeOrder(): Promise<string[]> {
  const rows = await harness.queryRows<{ id: string }>(
    `select id::text as id from task_saved_views
      where owner_id = $1 and archived_at is null
      order by sort_key, created_at, id`,
    [ownerId]
  );
  return rows.map(({ id }) => id);
}

async function receiptCount(): Promise<number> {
  const [row] = await harness.queryRows<{ count: number }>(
    `select count(*)::integer as count from sync_mutation_receipts where owner_id = $1`,
    [ownerId]
  );
  return row?.count ?? 0;
}

function switchOn() {
  vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", "saved-view");
  vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", VIEW_KINDS);
}

function conflict(mutation: Record<string, unknown>, reason: string, fields: string[] = []) {
  return { mutationId: mutation.mutationId, status: "conflict", reason, fields, serverTask: null };
}

function rejected(mutation: Record<string, unknown>, reason: string) {
  return { mutationId: mutation.mutationId, status: "rejected", reason };
}

function applied(results: SyncResult[]): string[] {
  return results.map(({ status }) => status);
}

describePostgres(
  "saved-view sync kinds (ADR 0055, Track B step B3) with disposable PostgreSQL",
  () => {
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

    it("holds every saved-view kind, without a receipt, until a deployment lists it and its entity kind", async () => {
      const viewId = randomUUID();
      const create = await createView(viewId);
      for (const [entityKinds, mutationKinds] of [
        ["", ""],
        ["saved-view", ""],
        ["", VIEW_KINDS],
        ["list,label", VIEW_KINDS]
      ]) {
        vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", entityKinds!);
        vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", mutationKinds!);
        const { body, features } = await sync([create]);
        expect(body.results).toEqual([
          { mutationId: create.mutationId, status: "deferred", reason: "gate-closed" }
        ]);
        expect(features).not.toContain("mutation:saved-view-create");
      }
      expect(await storedView(viewId)).toBeNull();
      expect(await receiptCount()).toBe(0);

      switchOn();
      const { body, features } = await sync([create]);
      for (const kind of VIEW_KINDS.split(",")) expect(features).toContain(`mutation:${kind}`);
      expect(body.results).toEqual([
        { mutationId: create.mutationId, status: "applied", revision: await viewHead(viewId) }
      ]);
    });

    it("creates views with the browser's IDs after the active ones, replays them, and refuses a taken ID or name", async () => {
      switchOn();
      const [firstId, secondId] = [randomUUID(), randomUUID()];
      const first = await createView(firstId, "Due soon");
      const second = await createView(secondId, "Focus", definition([], "title_asc"));
      const created = await sync([first, second]);
      expect(applied(created.body.results)).toEqual(["applied", "applied"]);
      expect(await storedView(firstId)).toEqual({
        name: "Due soon",
        definition: definition(),
        sortKey: 1024,
        archived: false,
        version: 1
      });
      expect(await storedView(secondId)).toMatchObject({ name: "Focus", sortKey: 2048 });

      // A resend after a lost response replays the receipts.
      const resent = await sync([first, second]);
      expect(resent.body.results).toEqual(
        created.body.results.map((result) => ({ ...result, status: "duplicate" }))
      );

      // The ID is final, even another owner's, and a name is unique without regard to case,
      // archived views included: each is `already-exists`.
      const theirsId = randomUUID();
      await createTaskSavedViewRepository(harness.database).createWithId(otherOwnerId, {
        id: theirsId,
        name: "Theirs",
        definition: definition()
      });
      await sync([await setArchived(secondId, true)]);
      const takenId = await createView(firstId, "Other");
      const theirId = await createView(theirsId, "Mine");
      const takenName = await createView(randomUUID(), "FOCUS");
      expect((await sync([takenId, theirId, takenName])).body.results).toEqual([
        conflict(takenId, "already-exists"),
        conflict(theirId, "already-exists"),
        conflict(takenName, "already-exists")
      ]);
      expect(await storedView(theirsId, otherOwnerId)).toMatchObject({ name: "Theirs" });
    });

    it("checks the Lists and labels a definition names, and refuses a 101st view", async () => {
      switchOn();
      const listId = randomUUID();
      await createTaskListRepository(harness.database).createWithId(ownerId, {
        id: listId,
        name: "Work"
      });
      const label = await createTaskLabelRepository(harness.database).createWithId(ownerId, {
        id: randomUUID(),
        listId: null,
        name: "Focus"
      });
      const theirListId = randomUUID();
      await createTaskListRepository(harness.database).createWithId(otherOwnerId, {
        id: theirListId,
        name: "Theirs"
      });
      const named = await createView(
        randomUUID(),
        "Work focus",
        definition([
          { field: "list", operator: "is_any_of", ids: [listId] },
          { field: "label", operator: "has_any", ids: [label.id] }
        ])
      );
      const missing = await createView(
        randomUUID(),
        "Gone",
        definition([{ field: "list", operator: "is_any_of", ids: [randomUUID()] }])
      );
      const theirs = await createView(
        randomUUID(),
        "Theirs",
        definition([{ field: "list", operator: "is_any_of", ids: [theirListId] }])
      );
      const invalid = await createView(randomUUID(), "Invalid", {
        base: "nowhere",
        filters: []
      } as never);
      expect((await sync([named, missing, theirs, invalid])).body.results).toEqual([
        expect.objectContaining({ mutationId: named.mutationId, status: "applied" }),
        rejected(missing, "invalid"),
        rejected(theirs, "invalid"),
        rejected(invalid, "invalid")
      ]);

      // 99 more views, active or archived, fill the catalog.
      await harness.queryRows(
        `insert into task_saved_views (id, owner_id, name, normalized_name, definition, sort_key)
       select gen_random_uuid(), $1, 'View ' || n, 'view ' || n, $2::jsonb, 4096 + n
         from generate_series(1, 99) as n`,
        [ownerId, JSON.stringify(definition())]
      );
      const full = await createView(randomUUID(), "One too many");
      expect((await sync([full])).body.results).toEqual([rejected(full, "invalid")]);
    });

    it("updates the name and definition against their expected values, comparing definitions by content", async () => {
      switchOn();
      const viewId = randomUUID();
      const base = definition([{ field: "priority", values: ["high"] }]);
      await sync([await createView(viewId, "Due soon", base)]);

      const renamed = await updateView(viewId, { name: "Due this week" }, { name: "Due soon" });
      const resorted = await updateView(
        viewId,
        { definition: { ...base, sort: "title_asc" } },
        // The same definition with its keys in another order is the same value.
        { definition: { sort: base.sort, filters: base.filters, base: base.base } }
      );
      expect(applied((await sync([renamed, resorted])).body.results)).toEqual([
        "applied",
        "applied"
      ]);
      expect(await storedView(viewId)).toMatchObject({
        name: "Due this week",
        definition: { ...base, sort: "title_asc" },
        version: 3
      });

      // Already applied changes nothing; a stale expected value is a conflict on that field.
      const again = await updateView(viewId, { name: "Due this week" }, { name: "Due soon" });
      const stale = await updateView(viewId, { name: "Later" }, { name: "Due soon" });
      const staleDefinition = await updateView(
        viewId,
        { definition: definition() },
        { definition: base }
      );
      expect((await sync([again, stale, staleDefinition])).body.results).toEqual([
        expect.objectContaining({ mutationId: again.mutationId, status: "applied" }),
        conflict(stale, "changed-field", ["name"]),
        conflict(staleDefinition, "changed-field", ["definition"])
      ]);
      expect(await storedView(viewId)).toMatchObject({ name: "Due this week", version: 3 });

      // Another view's name is taken; a missing reference is refused.
      const otherId = randomUUID();
      await sync([await createView(otherId, "Focus")]);
      const taken = await updateView(otherId, { name: "due THIS week" }, { name: "Focus" });
      const missing = await updateView(
        otherId,
        { definition: definition([{ field: "label", operator: "has_any", ids: [randomUUID()] }]) },
        { definition: definition() }
      );
      expect((await sync([taken, missing])).body.results).toEqual([
        conflict(taken, "already-exists"),
        rejected(missing, "invalid")
      ]);
    });

    it("moves a view between its anchors, falling back when an anchor is gone", async () => {
      switchOn();
      const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
      await sync([await createView(a, "A"), await createView(b, "B"), await createView(c, "C")]);
      expect(await activeOrder()).toEqual([a, b, c]);

      const cFirst = await moveView(c, null, a);
      expect(applied((await sync([cFirst])).body.results)).toEqual(["applied"]);
      expect(await activeOrder()).toEqual([c, a, b]);
      expect((await storedView(c))?.sortKey).toBe(0);

      // A gone `afterId` falls back to `beforeId`; a move to where it is changes nothing.
      const aBeforeC = await moveView(a, randomUUID(), c);
      const stay = await moveView(b, c, null);
      expect(applied((await sync([aBeforeC, stay])).body.results)).toEqual(["applied", "applied"]);
      expect(await activeOrder()).toEqual([a, c, b]);
      expect(await storedView(b)).toMatchObject({ sortKey: 2048, version: 1 });
    });

    it("archives and restores at the current version, applying a state the view already has", async () => {
      switchOn();
      const viewId = randomUUID();
      await sync([await createView(viewId)]);
      // Another device renamed it after this device read it: the archive still applies.
      const archive = await setArchived(viewId, true);
      await createTaskSavedViewRepository(harness.database).update(
        ownerId,
        viewId,
        { name: "Renamed" },
        1
      );
      expect(applied((await sync([archive])).body.results)).toEqual(["applied"]);
      expect(await storedView(viewId)).toMatchObject({ name: "Renamed", archived: true });

      const again = await setArchived(viewId, true);
      const restore = await setArchived(viewId, false);
      expect(applied((await sync([again, restore])).body.results)).toEqual(["applied", "applied"]);
      expect(await storedView(viewId)).toMatchObject({ archived: false, version: 4 });
    });

    it("treats another owner's view as missing, and leaves it unchanged", async () => {
      switchOn();
      const theirsId = randomUUID();
      await createTaskSavedViewRepository(harness.database).createWithId(otherOwnerId, {
        id: theirsId,
        name: "Theirs",
        definition: definition()
      });
      const rename = await updateView(theirsId, { name: "Mine" }, { name: "Theirs" });
      const move = await moveView(theirsId, null, null);
      const archive = await setArchived(theirsId, true);
      expect((await sync([rename, move, archive])).body.results).toEqual([
        rejected(rename, "not-found"),
        rejected(move, "not-found"),
        rejected(archive, "not-found")
      ]);
      expect(await storedView(theirsId, otherOwnerId)).toMatchObject({
        name: "Theirs",
        archived: false,
        version: 1
      });
    });
  }
);
