import { describe, expect, it, vi } from "vitest";

vi.mock("./planner-sync-protocol/registry", async (importOriginal) => {
  const { withTestEntityMutations } = await import("./planner-sync-entity-test-registry");
  return withTestEntityMutations(await importOriginal());
});
vi.mock("./planner-sync-protocol/entity-schemas", async (importOriginal) => {
  const { withTestEntityMutationSchemas } = await import("./planner-sync-entity-test-registry");
  return withTestEntityMutationSchemas(await importOriginal());
});

import { isEntityCreate, referencedEntityKeys } from "./planner-sync-protocol/gates";
import { syncPlanner, type PlannerSyncPersistence } from "./planner-sync-server";

/**
 * ADR 0055, "Ordering and dependencies": the server treats an entity create it answered with a
 * conflict or a rejection like an unsettled one for the rest of the request, using the mapping
 * the client holds with. The PostgreSQL suite (`sync-entity-create-dependents`) runs the real
 * handlers; this pins the rule against each result status.
 */

const ownerId = "11111111-1111-4111-8111-111111111111";
const listId = "40000000-0000-4000-8000-0000000000e1";
const taskId = "20000000-0000-4000-8000-0000000000e1";
const otherTaskId = "20000000-0000-4000-8000-0000000000e2";
const clientId = "33333333-3333-4333-8333-333333333333";
const now = new Date("2026-07-28T10:00:00.000Z");

type ApplyResult = Awaited<ReturnType<PlannerSyncPersistence["applyMutation"]>>;

function base(sequence: number) {
  return {
    schemaVersion: 1,
    mutationId: `50000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`,
    clientId,
    clientSequence: String(sequence)
  };
}

const createList = {
  ...base(1),
  entityKind: "list",
  entityId: listId,
  baseRevision: null,
  kind: "list-create",
  name: "Errands"
};
const moveIntoList = {
  ...base(2),
  taskId,
  baseRevision: "4",
  kind: "assign-list",
  listId,
  previousListId: null,
  expectedListVersion: 1
};
const laterEdit = {
  ...base(3),
  taskId,
  baseRevision: "4",
  kind: "patch",
  values: { title: "Errand" },
  expected: { title: "Run errands" }
};
const unrelated = {
  ...base(4),
  taskId: otherTaskId,
  baseRevision: "4",
  kind: "patch",
  values: { title: "Call" },
  expected: { title: "Phone" }
};

function persistence(createResult: (mutationId: string) => ApplyResult) {
  return {
    applyMutation: vi.fn<PlannerSyncPersistence["applyMutation"]>(async ({ mutation }) =>
      mutation.kind === "list-create"
        ? createResult(mutation.mutationId)
        : { mutationId: mutation.mutationId, status: "applied", revision: "9" }
    ),
    settleInvalidMutation: vi.fn<PlannerSyncPersistence["settleInvalidMutation"]>(
      async ({ rawMutation, deferWithoutReceipt }) =>
        deferWithoutReceipt
          ? null
          : {
              mutationId: String((rawMutation as { mutationId: unknown }).mutationId),
              status: "rejected",
              reason: "invalid"
            }
    ),
    pullChanges: vi.fn().mockResolvedValue({
      changes: [],
      cursor: "9",
      continuation: null,
      hasMore: false
    })
  } satisfies PlannerSyncPersistence;
}

async function sync(mutations: unknown[], store: ReturnType<typeof persistence>) {
  const { response } = await syncPlanner(
    {
      ownerId,
      entitlement: { state: "active", canWrite: true, writeEndsAt: null },
      now,
      localToday: "2026-07-28",
      clientRevision: 3,
      enabledEntityKinds: ["list"],
      enabledMutationKinds: ["list-create"],
      entityKinds: ["list"]
    },
    {
      schemaVersion: 1,
      scopeToken: "a".repeat(64),
      cursor: "8",
      continuation: null,
      mutations: mutations as never
    },
    store
  );
  return response.results.map(({ mutationId, status }) => ({ mutationId, status }));
}

describe("mutations behind an entity create the server did not create (ADR 0055)", () => {
  it.each([
    ["conflict", { status: "conflict", reason: "already-exists", fields: [], serverTask: null }],
    ["rejected", { status: "rejected", reason: "invalid" }]
  ] as const)(
    "holds what writes or references a create answered with %s, unsettled, and nothing else",
    async (status, result) => {
      const store = persistence((mutationId) => ({ mutationId, ...result }) as ApplyResult);
      expect(await sync([createList, moveIntoList, laterEdit, unrelated], store)).toEqual([
        { mutationId: createList.mutationId, status },
        { mutationId: unrelated.mutationId, status: "applied" }
      ]);
      // Held mutations never reach a handler, so none writes a receipt.
      expect(store.applyMutation).toHaveBeenCalledTimes(2);
    }
  );

  it.each([
    ["applied", { status: "applied", revision: "9" }],
    ["duplicate", { status: "duplicate", revision: "9" }]
  ] as const)("lets them through a create answered with %s", async (status, result) => {
    const store = persistence((mutationId) => ({ mutationId, ...result }) as ApplyResult);
    expect(await sync([createList, moveIntoList, laterEdit, unrelated], store)).toEqual([
      { mutationId: createList.mutationId, status },
      { mutationId: moveIntoList.mutationId, status: "applied" },
      { mutationId: laterEdit.mutationId, status: "applied" },
      { mutationId: unrelated.mutationId, status: "applied" }
    ]);
  });

  it("does not hold behind a task create's conflict", async () => {
    const createTask = { ...base(1), taskId, baseRevision: null, kind: "create", task: {} };
    const store = persistence((mutationId) => ({ mutationId, status: "applied", revision: "9" }));
    store.applyMutation.mockImplementation(async ({ mutation }) =>
      mutation.kind === "create"
        ? {
            mutationId: mutation.mutationId,
            status: "conflict",
            reason: "already-exists",
            fields: [],
            serverTask: null
          }
        : { mutationId: mutation.mutationId, status: "applied", revision: "9" }
    );
    const results = await sync([createTask, laterEdit], store);
    expect(results.map(({ mutationId }) => mutationId)).toEqual([
      createTask.mutationId,
      laterEdit.mutationId
    ]);
  });

  it("reads an unparsed mutation's kind without failing on a malformed one", async () => {
    const malformed = { ...createList, kind: 42 };
    const store = persistence((mutationId) => ({ mutationId, status: "applied", revision: "9" }));
    await expect(sync([malformed, unrelated], store)).resolves.toContainEqual({
      mutationId: unrelated.mutationId,
      status: "applied"
    });
  });
});

describe("the reference mapping the server and the client share", () => {
  it("names only entity-addressed creates as creates", () => {
    for (const kind of ["list-create", "label-create", "saved-view-create"]) {
      expect(isEntityCreate({ kind, entityKind: kind.replace("-create", "") })).toBe(true);
    }
    expect(isEntityCreate({ kind: "create" })).toBe(false);
    expect(isEntityCreate({ kind: "list-update", entityKind: "list" })).toBe(false);
  });

  it("references a task's List and labels, a List-scoped label's List, and a view's filters", () => {
    expect(referencedEntityKeys({ kind: "assign-list", listId: "a" })).toEqual(["list:a"]);
    expect(referencedEntityKeys({ kind: "assign-list", listId: null })).toEqual([]);
    expect(referencedEntityKeys({ kind: "set-labels", labels: [{ id: "b" }] })).toEqual([
      "label:b"
    ]);
    expect(
      referencedEntityKeys({ kind: "set-list-labels", listId: "a", labels: [{ id: "b" }] })
    ).toEqual(["list:a", "label:b"]);
    expect(referencedEntityKeys({ kind: "label-create", label: { listId: "a" } })).toEqual([
      "list:a"
    ]);
    expect(
      referencedEntityKeys({
        kind: "saved-view-create",
        view: {
          definition: {
            filters: [
              { field: "list", ids: ["a"] },
              { field: "label", ids: ["b"] },
              { field: "status", ids: ["c"] }
            ]
          }
        }
      })
    ).toEqual(["list:a", "label:b"]);
    expect(referencedEntityKeys({ kind: "patch" })).toEqual([]);
  });
});
