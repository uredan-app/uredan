// @vitest-environment happy-dom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlannerReplica, PlannerReplicaOptions } from "@/lib/planner-replica";
import {
  entitlement,
  IDBKeyRange,
  indexedDB,
  instant,
  options,
  ownerId,
  response,
  task,
  type PlannerTask
} from "@/lib/planner-replica-test-support";
import type { SyncEntityPayloads } from "@/lib/planner-sync-protocol";

/**
 * Moving a task inside its List in the offline Tasks shell (ADR 0055, Track B step B5; offline
 * catalog UX amendment of 2026-12-14): with `set-organization-order` advertised, Move up or down
 * in List and drag save one move on this device and send no whole-set request. Without it, the
 * move keeps today's offline message and queues nothing. Drag itself stays on offline in a List
 * while the kind is advertised (step B5c), and All's same-day reorder keeps it online-only.
 */

const injected = vi.hoisted(() => ({
  replicaOptions: {} as Partial<PlannerReplicaOptions>,
  replicas: [] as PlannerReplica[],
  moves: new Map<string, (sourceId: string, targetId: string) => Promise<boolean>>(),
  /** Each lane's drag state, as the sortable list receives it. */
  dragDisabled: new Map<string, boolean>(),
  finePointer: false
}));

vi.mock("@/lib/planner-replica", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/planner-replica")>();
  return {
    ...actual,
    createPlannerReplica(input: PlannerReplicaOptions) {
      const replica = actual.createPlannerReplica({ ...input, ...injected.replicaOptions });
      injected.replicas.push(replica);
      return replica;
    }
  };
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() })
}));
vi.mock("@/components/authenticated-product-shell", () => ({
  AUTHENTICATED_PRODUCT_IDENTITY_ID: "test-product-identity",
  ProductShellActions: () => null,
  useProductShellAccount: () => undefined,
  useProductShellQuickAdd: () => undefined,
  useAuthenticatedProductShell: () => ({
    braindumpCollapsed: true,
    focusBraindumpToggle: vi.fn(),
    setBraindumpCollapsed: vi.fn(),
    setMobileNavigationHidden: vi.fn()
  })
}));
vi.mock("@/hooks/use-desktop-fine-pointer", () => ({
  useDesktopFinePointer: () => injected.finePointer
}));
vi.mock("@/lib/task-completion-sound", () => ({
  playTaskCompletionSound: vi.fn(),
  prepareTaskCompletionSound: vi.fn()
}));
// The sortable list's move callback is the List view's reorder, which Move up in List, Move down
// in List, and drag all call.
vi.mock("./tasks/task-view-sortable-list", () => ({
  TaskViewSortableList: ({
    tasks,
    group,
    disabled,
    onMove,
    renderTask
  }: {
    tasks: PlannerTask[];
    group: string;
    disabled?: boolean;
    onMove: (sourceId: string, targetId: string) => Promise<boolean>;
    renderTask: (task: PlannerTask) => ReactNode;
  }) => {
    injected.moves.set(group, onMove);
    injected.dragDisabled.set(group, disabled === true);
    return tasks.map((task) => <div key={task.id}>{renderTask(task)}</div>);
  }
}));
vi.mock("@/components/task-card", () => ({
  TaskThumbnailCacheProvider: ({ children }: { children: ReactNode }) => children,
  TaskCard: ({ task }: { task: PlannerTask }) => <p data-list-move-card>{task.title}</p>
}));
vi.mock("@uredan/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@uredan/ui")>()),
  TaskComposer: () => null
}));

import { TasksClient } from "./tasks-client";

const WORK = "a0000000-0000-4000-8000-000000000001";
const [FIRST, SECOND, THIRD] = [11, 12, 13].map(
  (suffix) => `a0000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`
) as [string, string, string];

function work(): SyncEntityPayloads["list"] {
  return {
    id: WORK,
    name: "Work",
    icon: null,
    colorToken: "teal",
    parentListId: null,
    sortKey: 1024,
    archivedAt: null,
    hasCustomIcon: false,
    version: 1,
    createdAt: instant,
    updatedAt: instant
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("indexedDB", indexedDB);
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  window.history.replaceState({}, "", `/tasks/list:${WORK}`);
  injected.replicas = [];
  injected.moves.clear();
  injected.dragDisabled.clear();
  injected.finePointer = false;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A `/api/sync` that advertises `advertised` and serves Work and three of its tasks. */
function advertisingSync(advertised: string[]) {
  return vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string>;
    const body = headers["x-uredan-sync-entity-snapshot"]
      ? response({
          entitySnapshots: [
            {
              entityKind: "list",
              revision: "5",
              entities: [{ entityId: WORK, revision: "3", entity: work() }],
              next: null
            }
          ]
        } as never)
      : response({
          changes: [
            ["First", FIRST, 1024],
            ["Second", SECOND, 2048],
            ["Third", THIRD, 3072]
          ].map(([title, id, key]) => ({
            kind: "upsert",
            revision: "4",
            task: task({
              id: id as string,
              title: title as string,
              listId: WORK,
              organizationSortKey: key as number,
              revision: "4"
            })
          }))
        } as never);
    return new Response(JSON.stringify(body), {
      headers: {
        "content-type": "application/json",
        "x-uredan-sync-features": ["v1", "entity:list", ...advertised].join(", ")
      }
    });
  }) as typeof fetch;
}

/** The seeded replica, opened by the offline Tasks shell on Work's List view, or on All. */
async function openOfflineList(advertised: string[], view: "list" | "all" = "list") {
  const databaseName = `task-library-list-move-${crypto.randomUUID()}`;
  const { createPlannerReplica } =
    await vi.importActual<typeof import("@/lib/planner-replica")>("@/lib/planner-replica");
  const seed = createPlannerReplica(options(databaseName, { fetch: advertisingSync(advertised) }));
  await seed.initialize();
  await seed.sync();
  await seed.sync();
  // The List catalog an earlier online visit saved on this device.
  await seed.updateTaskMetadataCatalog({
    lists: [{ id: WORK, name: "Work", icon: null, colorToken: "teal", version: 1 }]
  });
  seed.close();

  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const { online: _online, ...shellOptions } = options(databaseName, {
    fetch: vi.fn(async () => new Response("Offline", { status: 503 })) as typeof fetch
  });
  injected.replicaOptions = shellOptions;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    })
  );
  const initialView = view === "all" ? "all" : `list:${WORK}`;
  window.history.replaceState({}, "", `/tasks/${initialView}`);
  await act(async () => {
    root.render(
      <TasksClient
        initialTasks={[]}
        initialView={initialView}
        initialCompletion="any"
        today="2026-07-28"
        timeZone="Europe/Zagreb"
        mode="live"
        entitlement={entitlement}
        user={{ id: ownerId, name: "Test owner", email: "owner@example.test" }}
        offlineReplicaOwnerId={ownerId}
        offlineRestore
      />
    );
  });
  const replica = injected.replicas[0]!;
  await until(() => expect(replica.getSnapshot().initialized).toBe(true));
  await until(() => expect(cardTitles().toSorted()).toEqual(["First", "Second", "Third"]));
  // The List view is read-only until it knows Work, from the saved catalog.
  await until(() => {
    const navigation = container.querySelector('[data-slot="task-library-navigation"]');
    expect(
      [...(navigation?.querySelectorAll("button") ?? [])].some((button) =>
        button.textContent?.startsWith("Work")
      )
    ).toBe(true);
  });
  return replica;
}

async function until(check: () => void) {
  await vi.waitFor(
    async () => {
      await act(async () => undefined);
      check();
    },
    { timeout: 10_000, interval: 25 }
  );
}

function cardTitles(): string[] {
  return [...container.querySelectorAll("[data-list-move-card]")].map(
    (card) => card.textContent ?? ""
  );
}

function queuedKinds(replica: PlannerReplica): string[] {
  return replica
    .getSnapshot()
    .queuedChanges.map(({ mutation }) => (mutation as { kind: string }).kind);
}

async function move(sourceId: string, targetId: string): Promise<boolean> {
  const onMove = [...injected.moves.values()][0];
  expect(onMove, "the List view's move callback").toBeDefined();
  let moved = false;
  await act(async () => {
    moved = await onMove!(sourceId, targetId);
  });
  return moved;
}

describe("moving a task inside its List in the offline Tasks shell", () => {
  it("saves one move on this device while the kind is advertised", async () => {
    const replica = await openOfflineList(["mutation:set-organization-order"]);

    expect(await move(THIRD, FIRST)).toBe(true);

    await until(() => expect(cardTitles()).toEqual(["Third", "First", "Second"]));
    expect(queuedKinds(replica)).toEqual(["set-organization-order"]);
    expect(replica.getSnapshot().queuedChanges[0]!.mutation).toMatchObject({
      taskId: THIRD,
      listId: WORK,
      afterId: null,
      beforeId: FIRST
    });
    expect(container.textContent).toContain("Moved Third within this List.");
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("keeps today's offline message, queueing nothing, until the kind is advertised", async () => {
    const replica = await openOfflineList([]);

    expect(await move(THIRD, FIRST)).toBe(false);

    expect(container.textContent).toContain("List reordering is unavailable while offline.");
    expect(cardTitles()).toEqual(["First", "Second", "Third"]);
    expect(queuedKinds(replica)).toEqual([]);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  describe("dragging a card on a desktop (step B5c)", () => {
    beforeEach(() => {
      injected.finePointer = true;
    });

    it("keeps drag on offline in a List while the kind is advertised", async () => {
      const replica = await openOfflineList(["mutation:set-organization-order"]);

      await until(() => expect([...injected.dragDisabled.values()]).toContain(false));
      expect(await move(SECOND, THIRD)).toBe(true);

      await until(() => expect(cardTitles()).toEqual(["First", "Third", "Second"]));
      expect(queuedKinds(replica)).toEqual(["set-organization-order"]);
      expect(replica.getSnapshot().queuedChanges[0]!.mutation).toMatchObject({
        taskId: SECOND,
        listId: WORK,
        afterId: THIRD,
        beforeId: null
      });
      expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it("keeps drag off offline until the kind is advertised", async () => {
      await openOfflineList([]);

      await until(() => expect(injected.dragDisabled.size).toBeGreaterThan(0));
      expect([...injected.dragDisabled.values()].every(Boolean)).toBe(true);
    });

    it("keeps All's same-day reorder online-only, with the kind advertised", async () => {
      await openOfflineList(["mutation:set-organization-order"], "all");

      await until(() => expect(injected.dragDisabled.size).toBeGreaterThan(0));
      expect([...injected.dragDisabled.values()].every(Boolean)).toBe(true);
    });
  });
});
