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
  jsonResponse,
  options,
  ownerId,
  response,
  type PlannerTask
} from "@/lib/planner-replica-test-support";
import type { SyncEntityPayloads } from "@/lib/planner-sync-protocol";

import { checkRenameRecovery } from "./rename-recovery-test-support";

/**
 * The Tasks sidebar's List edits in the offline Tasks shell (ADR 0055, Track B; offline catalog
 * UX amendment of 2026-12-13): with every List kind advertised and the List snapshot held, the
 * sidebar shows the replica's Lists and saves List edits on this device; Delete still needs a
 * connection. Without every List kind advertised the sidebar keeps today's behaviour: offline it
 * cannot change Lists, and online every List edit keeps its request.
 */

const injected = vi.hoisted(() => ({
  replicaOptions: {} as Partial<PlannerReplicaOptions>,
  replicas: [] as PlannerReplica[]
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
vi.mock("@/hooks/use-desktop-fine-pointer", () => ({ useDesktopFinePointer: () => false }));
vi.mock("@/lib/task-completion-sound", () => ({
  playTaskCompletionSound: vi.fn(),
  prepareTaskCompletionSound: vi.fn()
}));
vi.mock("./tasks/task-view-sortable-list", () => ({
  TaskViewSortableList: ({
    tasks,
    renderTask
  }: {
    tasks: PlannerTask[];
    renderTask: (task: PlannerTask) => ReactNode;
  }) => tasks.map((task) => <div key={task.id}>{renderTask(task)}</div>)
}));
vi.mock("@/components/task-card", () => ({
  TaskThumbnailCacheProvider: ({ children }: { children: ReactNode }) => children,
  TaskCard: () => null
}));
vi.mock("@uredan/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@uredan/ui")>()),
  TaskComposer: () => null
}));

import { TasksClient } from "./tasks-client";

const WORK = "a0000000-0000-4000-8000-000000000001";
const LIST_KINDS = [
  "mutation:list-create",
  "mutation:list-update",
  "mutation:list-move",
  "mutation:list-set-archived"
];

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
  window.history.replaceState({}, "", "/tasks/all");
  injected.replicas = [];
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

/** A `/api/sync` that advertises `advertised` and sends the List snapshot when asked. */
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
      : response();
    return new Response(JSON.stringify(body), {
      headers: {
        "content-type": "application/json",
        "x-uredan-sync-features": ["v1", "entity:list", ...advertised].join(", ")
      }
    });
  }) as typeof fetch;
}

/**
 * An earlier online session left a replica on this device whose server advertised `advertised`
 * and sent the List snapshot.
 */
async function seedReplica(advertised: string[]) {
  const databaseName = `task-library-list-edits-${crypto.randomUUID()}`;
  const { createPlannerReplica } =
    await vi.importActual<typeof import("@/lib/planner-replica")>("@/lib/planner-replica");
  const seed = createPlannerReplica(options(databaseName, { fetch: advertisingSync(advertised) }));
  await seed.initialize();
  await seed.sync();
  await seed.sync();
  expect(await seed.readProjectedEntities("list")).not.toBeNull();
  seed.close();
  return databaseName;
}

async function replicaInitialized() {
  const replica = injected.replicas[0]!;
  await vi.waitFor(
    async () => {
      await act(async () => undefined);
      expect(replica.getSnapshot().initialized).toBe(true);
    },
    { timeout: 10_000, interval: 25 }
  );
  return replica;
}

/** The seeded replica, opened by the offline Tasks shell. */
async function openOfflineShell(advertised: string[]) {
  const databaseName = await seedReplica(advertised);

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
  await act(async () => {
    root.render(
      <TasksClient
        initialTasks={[]}
        initialView="all"
        initialCompletion="active"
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
  return await replicaInitialized();
}

const ERRANDS = "a0000000-0000-4000-8000-000000000002";

/**
 * The seeded replica, opened by the online Tasks page, whose server serves Work and creates
 * Errands.
 */
async function openOnlineShell(advertised: string[]) {
  const databaseName = await seedReplica(advertised);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  injected.replicaOptions = options(databaseName, { fetch: advertisingSync(advertised) });
  const lists = [work()];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "https://app.uredan.test");
      const path = url.pathname;
      if (path === "/api/task-system/lists") {
        if (init?.method === "POST") {
          const list = { ...work(), id: ERRANDS, name: "Errands", sortKey: 2048 };
          lists.push(list);
          return jsonResponse({ list });
        }
        return jsonResponse({ lists: url.searchParams.get("archived") === "true" ? [] : lists });
      }
      if (/^\/api\/task-system\/lists\/[^/]+\/labels$/.test(path)) {
        return jsonResponse({ labels: [] });
      }
      if (path === "/api/preferences/working-hours") {
        return jsonResponse({ workingHours: { startMinutes: 540, endMinutes: 1020 } });
      }
      if (path === "/api/preferences/planning-increment") {
        return jsonResponse({ planningIncrementMinutes: 5 });
      }
      if (path === "/api/task-system/tasks") {
        return jsonResponse({ tasks: [], nextCursor: null, total: 0 });
      }
      if (path === "/api/task-system/labels") return jsonResponse({ labels: [] });
      if (path === "/api/task-system/saved-views") return jsonResponse({ views: [] });
      if (path === "/api/task-system/statuses/tasks") return jsonResponse({ selections: [] });
      throw new Error(`Unexpected client request: ${path}`);
    })
  );
  await act(async () => {
    root.render(
      <TasksClient
        initialTasks={[]}
        initialView="all"
        initialCompletion="active"
        today="2026-07-28"
        timeZone="Europe/Zagreb"
        mode="live"
        entitlement={entitlement}
        user={{ id: ownerId, name: "Test owner", email: "owner@example.test" }}
        offlineReplicaOwnerId={ownerId}
        offlineReplicaSessionBinding={"a".repeat(64)}
      />
    );
  });
  return await replicaInitialized();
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

function navigationNames(): string[] {
  const navigation = container.querySelector('[data-slot="task-library-navigation"]');
  return [...(navigation?.querySelectorAll("button") ?? [])].map(
    (button) => button.textContent ?? ""
  );
}

function createListTrigger() {
  return container.querySelector<HTMLButtonElement>('button[aria-label="Create a List"]');
}

function queuedListKinds(replica: PlannerReplica) {
  return replica
    .getSnapshot()
    .queuedChanges.map(({ mutation }) => (mutation as { kind: string }).kind)
    .filter((kind) => kind.startsWith("list-"));
}

async function submitNewList(value: string) {
  await act(async () => createListTrigger()!.click());
  const form = [...document.querySelectorAll<HTMLFormElement>("form")].find((element) =>
    element.textContent?.includes("New List")
  );
  expect(form, "New List form").toBeDefined();
  const name = form!.querySelector<HTMLInputElement>("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, value);
    name.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

async function openMenu() {
  await act(async () => {
    const trigger = container.querySelector<HTMLElement>('[aria-label="More task view actions"]')!;
    trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    trigger.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    trigger.click();
  });
  return (name: string) =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
      item.textContent?.includes(name)
    );
}

describe("List edits in the offline Tasks shell", () => {
  it("keeps the rename draft and reports only the current failure on retry", async () => {
    const replica = await openOfflineShell(LIST_KINDS);
    await until(() => expect(navigationNames().some((name) => name.startsWith("Work"))).toBe(true));
    await submitNewList("Errands");
    await until(() => expect(queuedListKinds(replica)).toEqual(["list-create"]));
    const item = await openMenu();
    await until(() => expect(item("Edit List")).toBeDefined());
    await act(async () => item("Edit List")!.click());

    await checkRenameRecovery(
      replica,
      document.querySelector<HTMLInputElement>('form[aria-label="Edit Errands"] input')!
    );
    await until(() =>
      expect(navigationNames().some((name) => name.startsWith("Revised"))).toBe(true)
    );
  });

  it("shows the replica's Lists and saves List edits on this device", async () => {
    const replica = await openOfflineShell(LIST_KINDS);
    await until(() => expect(navigationNames().some((name) => name.startsWith("Work"))).toBe(true));

    const trigger = createListTrigger();
    expect(trigger?.disabled).toBe(false);
    expect(trigger?.title).toBe("Create a List");
    await submitNewList("Errands");

    await until(() => {
      expect(queuedListKinds(replica)).toEqual(["list-create"]);
      expect(navigationNames().some((entry) => entry.startsWith("Errands"))).toBe(true);
    });

    // The new List is open; Archive saves on this device, and Delete needs a connection.
    const item = await openMenu();
    await until(() => expect(item("Archive List")).toBeDefined());
    expect(item("Delete List")?.getAttribute("aria-disabled")).toBe("true");
    // Delete List stays reachable from the keyboard and says why it is unavailable.
    const removeList = item("Delete List")!;
    expect(removeList.getAttribute("aria-label")).toBe("Delete List");
    expect(
      document.getElementById(removeList.getAttribute("aria-describedby") ?? "")?.textContent
    ).toBe("Needs a connection");
    await until(() => expect(document.activeElement?.getAttribute("role")).toBe("menuitem"));
    expect(document.activeElement).not.toBe(removeList);
    for (let step = 0; step < 20 && document.activeElement !== removeList; step += 1) {
      await act(async () => {
        document.activeElement!.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })
        );
      });
    }
    expect(document.activeElement).toBe(removeList);
    expect(item("Archive List")?.getAttribute("aria-disabled")).not.toBe("true");
    await act(async () => item("Archive List")!.click());

    await until(() =>
      expect(queuedListKinds(replica)).toEqual(["list-create", "list-set-archived"])
    );
    await until(() =>
      expect(navigationNames().some((entry) => entry.startsWith("Errands"))).toBe(false)
    );
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("keeps today's offline state until the server advertises every List kind", async () => {
    const replica = await openOfflineShell(["mutation:list-create", "mutation:list-update"]);
    await until(() => expect(createListTrigger()).not.toBeNull());

    expect(createListTrigger()?.disabled).toBe(true);
    expect(createListTrigger()?.title).toBe("Connect to the internet to change Lists.");
    // The sidebar keeps the Lists it reads today, which the shell has none of here.
    expect(navigationNames().some((name) => name.startsWith("Work"))).toBe(false);
    expect(queuedListKinds(replica)).toEqual([]);
  });

  it("keeps the server request online until the server advertises every List kind", async () => {
    // A rollout that turns List kinds on one at a time: the sidebar shows the server's Lists, so
    // Create keeps its request even though the replica holds the Lists and list-create is on.
    const replica = await openOnlineShell(["mutation:list-create", "mutation:list-set-archived"]);
    await until(() => expect(navigationNames().some((name) => name.startsWith("Work"))).toBe(true));
    expect(createListTrigger()?.disabled).toBe(false);

    await submitNewList("Errands");

    await until(() =>
      expect(navigationNames().some((entry) => entry.startsWith("Errands"))).toBe(true)
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/task-system/lists",
      expect.objectContaining({ method: "POST" })
    );
    expect(queuedListKinds(replica)).toEqual([]);
  });
});
