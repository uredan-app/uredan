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
 * Tasks' saved-view edits (ADR 0055, Track B step B3; offline catalog UX amendment "saved-view
 * edits"): with every saved-view kind advertised and the saved-view snapshot held, Tasks shows the
 * replica's saved views and saves Save view, Move up and down, Archive, and Restore on this
 * device. Without every saved-view kind advertised it keeps today's behaviour: offline it cannot
 * change saved views, and online every saved-view edit keeps its request.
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

const [FOCUS, DUE, GONE] = [1, 2, 3].map(
  (suffix) => `c0000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`
) as [string, string, string];
const SAVED_VIEW_KINDS = [
  "mutation:saved-view-create",
  "mutation:saved-view-update",
  "mutation:saved-view-move",
  "mutation:saved-view-set-archived"
];
const definition = { base: "all", filters: [], sort: "due_asc" };

function view(
  id: string,
  name: string,
  sortKey: number,
  overrides: Partial<SyncEntityPayloads["saved-view"]> = {}
): SyncEntityPayloads["saved-view"] {
  return {
    id,
    name,
    definition,
    sortKey,
    archivedAt: null,
    version: 1,
    createdAt: instant,
    updatedAt: instant,
    ...overrides
  };
}

const VIEWS = [
  view(FOCUS, "Focus", 1024),
  view(DUE, "Due soon", 2048),
  view(GONE, "Gone", 3072, { archivedAt: instant })
];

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

/** A `/api/sync` that advertises `advertised` and sends the saved-view snapshot when asked. */
function advertisingSync(advertised: string[]) {
  return vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string>;
    const body = headers["x-uredan-sync-entity-snapshot"]
      ? response({
          entitySnapshots: [
            {
              entityKind: "saved-view",
              revision: "5",
              entities: VIEWS.map((entity) => ({ entityId: entity.id, revision: "3", entity })),
              next: null
            }
          ]
        } as never)
      : response();
    return new Response(JSON.stringify(body), {
      headers: {
        "content-type": "application/json",
        "x-uredan-sync-features": ["v1", "entity:saved-view", ...advertised].join(", ")
      }
    });
  }) as typeof fetch;
}

/**
 * An earlier online session left a replica on this device whose server advertised `advertised`
 * and sent the saved-view snapshot.
 */
async function seedReplica(advertised: string[]) {
  const databaseName = `task-library-saved-view-edits-${crypto.randomUUID()}`;
  const { createPlannerReplica } =
    await vi.importActual<typeof import("@/lib/planner-replica")>("@/lib/planner-replica");
  const seed = createPlannerReplica(options(databaseName, { fetch: advertisingSync(advertised) }));
  await seed.initialize();
  await seed.sync();
  await seed.sync();
  expect(await seed.readProjectedEntities("saved-view")).not.toBeNull();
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

/** The seeded replica, opened by the offline Tasks shell in `view`, sorted by `sort`. */
async function openOfflineShell(
  advertised: string[],
  { view = "all", sort = "default" }: { view?: "all" | "archived"; sort?: string } = {}
) {
  const databaseName = await seedReplica(advertised);
  window.history.replaceState({}, "", `/tasks/${view}`);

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
        initialView={view}
        initialCompletion="active"
        initialSort={sort as never}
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

/**
 * The seeded replica, opened by the online Tasks page, whose server serves the active saved views
 * and archives one.
 */
async function openOnlineShell(advertised: string[]) {
  const databaseName = await seedReplica(advertised);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  injected.replicaOptions = options(databaseName, { fetch: advertisingSync(advertised) });
  const views = VIEWS.filter(({ archivedAt }) => archivedAt === null).map(
    ({ id, name, version }) => ({
      id,
      name,
      normalizedName: name.toLocaleLowerCase("en-US"),
      definition,
      archived: false,
      version
    })
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "https://app.uredan.test");
      const path = url.pathname;
      if (path === "/api/task-system/saved-views") {
        if (init?.method === "POST") {
          const { command } = JSON.parse(String(init.body)) as {
            command: { kind: string; viewId: string };
          };
          const index = views.findIndex(({ id }) => id === command.viewId);
          const archived = { ...views[index]!, archived: true, version: 2 };
          views.splice(index, 1);
          return jsonResponse({ view: archived });
        }
        return jsonResponse({ views: url.searchParams.get("archived") === "true" ? [] : views });
      }
      if (path === "/api/task-system/labels") return jsonResponse({ labels: [] });
      if (path === "/api/task-system/lists") return jsonResponse({ lists: [] });
      if (path === "/api/preferences/working-hours") {
        return jsonResponse({ workingHours: { startMinutes: 540, endMinutes: 1020 } });
      }
      if (path === "/api/preferences/planning-increment") {
        return jsonResponse({ planningIncrementMinutes: 5 });
      }
      if (path === "/api/task-system/tasks") {
        return jsonResponse({ tasks: [], nextCursor: null, total: 0 });
      }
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

function navigationButtons(): HTMLButtonElement[] {
  const navigation = container.querySelector('[data-slot="task-library-navigation"]');
  return [...(navigation?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
}

/** The saved views the navigation lists, in order. */
function savedViewNames(): string[] {
  const names = new Set(VIEWS.map(({ name }) => name).concat("Work focus", "Revised"));
  return navigationButtons()
    .map((button) => button.textContent ?? "")
    .filter((name) => names.has(name));
}

function queuedSavedViewKinds(replica: PlannerReplica) {
  return replica
    .getSnapshot()
    .queuedChanges.map(({ mutation }) => (mutation as { kind: string }).kind)
    .filter((kind) => kind.startsWith("saved-view-"));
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

function buttonNamed(name: string) {
  return [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (button) => button.textContent?.trim() === name
  );
}

async function openSavedView(name: string) {
  const button = navigationButtons().find((entry) => entry.textContent === name)!;
  await act(async () => button.click());
}

async function saveCurrentView(name: string) {
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Save view"]')!;
  expect(trigger.disabled).toBe(false);
  await act(async () => trigger.click());
  const form = document.querySelector<HTMLFormElement>('form[aria-label="Save view"]')!;
  const field = [...form.querySelectorAll<HTMLInputElement>("label input")].find((input) =>
    input.closest("label")?.textContent?.includes("Saved view name")
  )!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, name);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

describe("saved-view edits in the offline Tasks shell", () => {
  it("keeps the rename draft and reports only the current failure on retry", async () => {
    const replica = await openOfflineShell(SAVED_VIEW_KINDS);
    await until(() => expect(savedViewNames()).toEqual(["Focus", "Due soon"]));
    await openSavedView("Focus");
    const item = await openMenu();
    await until(() => expect(item("Rename saved view")).toBeDefined());
    await act(async () => item("Rename saved view")!.click());

    await checkRenameRecovery(
      replica,
      document.querySelector<HTMLInputElement>('form[aria-label="Rename Focus"] input')!
    );
    await until(() => expect(savedViewNames()).toEqual(["Revised", "Due soon"]));
  });

  it("shows the replica's views and saves Move down and Archive on this device", async () => {
    const replica = await openOfflineShell(SAVED_VIEW_KINDS);
    await until(() => expect(savedViewNames()).toEqual(["Focus", "Due soon"]));

    await openSavedView("Focus");
    let item = await openMenu();
    await until(() => expect(item("Move down")).toBeDefined());
    expect(item("Move down")?.getAttribute("aria-disabled")).not.toBe("true");
    await act(async () => item("Move down")!.click());
    await until(() => {
      expect(queuedSavedViewKinds(replica)).toEqual(["saved-view-move"]);
      expect(savedViewNames()).toEqual(["Due soon", "Focus"]);
    });

    item = await openMenu();
    await until(() => expect(item("Archive saved view")).toBeDefined());
    await act(async () => item("Archive saved view")!.click());
    await until(() => {
      expect(queuedSavedViewKinds(replica)).toEqual(["saved-view-move", "saved-view-set-archived"]);
      expect(savedViewNames()).toEqual(["Due soon"]);
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("saves the current filters as a new view on this device and opens it", async () => {
    const replica = await openOfflineShell(SAVED_VIEW_KINDS, { sort: "title_asc" });
    await until(() => expect(savedViewNames()).toEqual(["Focus", "Due soon"]));

    await saveCurrentView("Work focus");
    await until(() => {
      expect(queuedSavedViewKinds(replica)).toEqual(["saved-view-create"]);
      expect(savedViewNames()).toEqual(["Focus", "Due soon", "Work focus"]);
    });
    const created = replica.getSnapshot().queuedChanges[0]!.mutation as unknown as {
      entityId: string;
      view: { name: string; definition: { sort: string }; sortKey: number };
    };
    expect(created.view).toMatchObject({
      name: "Work focus",
      definition: { sort: "title_asc" },
      sortKey: 3072
    });
    // Tasks opens the new view.
    await until(() => expect(container.querySelector("h1")?.textContent).toBe("Work focus"));
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("restores an archived view on this device", async () => {
    const replica = await openOfflineShell(SAVED_VIEW_KINDS, { view: "archived" });
    await until(() => expect(container.textContent).toContain("Gone"));
    const restore = buttonNamed("Restore");
    expect(restore?.disabled).toBe(false);
    await act(async () => restore!.click());

    await until(() => expect(queuedSavedViewKinds(replica)).toEqual(["saved-view-set-archived"]));
    await until(() => expect(savedViewNames()).toEqual(["Focus", "Due soon", "Gone"]));
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("keeps today's offline state until the server advertises every saved-view kind", async () => {
    const replica = await openOfflineShell(
      ["mutation:saved-view-create", "mutation:saved-view-move"],
      { sort: "title_asc" }
    );
    await until(() =>
      expect(container.querySelector('button[aria-label="Save view"]')).not.toBeNull()
    );
    expect(
      container.querySelector<HTMLButtonElement>('button[aria-label="Save view"]')?.disabled
    ).toBe(true);
    // Tasks keeps the views it reads today, which the shell has none of here.
    expect(savedViewNames()).toEqual([]);
    expect(queuedSavedViewKinds(replica)).toEqual([]);
  });
});

describe("saved-view edits online", () => {
  it("keeps the server request until the server advertises every saved-view kind", async () => {
    const replica = await openOnlineShell([
      "mutation:saved-view-create",
      "mutation:saved-view-set-archived"
    ]);
    await until(() => expect(savedViewNames()).toEqual(["Focus", "Due soon"]));

    await openSavedView("Focus");
    const item = await openMenu();
    await until(() => expect(item("Archive saved view")).toBeDefined());
    await act(async () => item("Archive saved view")!.click());

    await until(() => expect(savedViewNames()).toEqual(["Due soon"]));
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/task-system/saved-views",
      expect.objectContaining({ method: "POST" })
    );
    expect(queuedSavedViewKinds(replica)).toEqual([]);
  });
});
