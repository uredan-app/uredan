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
 * A List's labels in its List-label manager (ADR 0055, Track B, B2b2; offline catalog UX
 * amendment "label edits in the Tasks sidebar"): with every label kind advertised and the label
 * snapshot held, the manager shows the replica's labels for the List and saves its create,
 * rename, colour, icon, archive, and restore on this device; permanent deletion and custom icons
 * still need a connection. Without every label kind advertised the manager keeps today's
 * behaviour: offline it cannot change labels, and online every change keeps its request.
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

import { LIST_LABEL_GONE_MESSAGE } from "./tasks/task-library-catalog-labels";
import { TasksClient } from "./tasks-client";

const WORK = "a0000000-0000-4000-8000-000000000001";
const [DEEP_WORK, WAITING, ERRANDS] = [1, 2, 9].map(
  (suffix) => `b0000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`
) as [string, string, string];
const LIST_KINDS = [
  "mutation:list-create",
  "mutation:list-update",
  "mutation:list-move",
  "mutation:list-set-archived"
];
const LABEL_KINDS = [
  "mutation:label-create",
  "mutation:label-update",
  "mutation:label-move",
  "mutation:label-set-archived"
];

const WORK_LIST: SyncEntityPayloads["list"] = {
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

function label(
  id: string,
  name: string,
  overrides: Partial<SyncEntityPayloads["label"]> = {}
): SyncEntityPayloads["label"] {
  return {
    id,
    listId: WORK,
    name,
    normalizedName: name.toLocaleLowerCase("en-US"),
    icon: null,
    colorToken: "stone",
    sortKey: null,
    archivedAt: null,
    hasCustomIcon: false,
    version: 1,
    createdAt: instant,
    updatedAt: instant,
    ...overrides
  };
}

const LABELS = [label(DEEP_WORK, "Deep work"), label(WAITING, "Waiting", { archivedAt: instant })];

/** A label as the server's List-label routes return it. */
function serverLabel({
  id,
  name,
  normalizedName,
  colorToken,
  icon,
  archivedAt
}: SyncEntityPayloads["label"]) {
  return {
    id,
    name,
    normalizedName,
    colorToken,
    icon,
    listId: WORK,
    archived: archivedAt !== null,
    version: 1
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

/**
 * A `/api/sync` that advertises `advertised` and sends the List and label snapshots when asked.
 * Any other sync receives the changes waiting in `pending`, and the server holds every uploaded
 * change, as a closed gate does (ADR 0055, "Rollback"), so the device keeps it queued.
 */
function advertisingSync(advertised: string[], pending: { changes: unknown[] } = { changes: [] }) {
  return vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string>;
    const body = headers["x-uredan-sync-entity-snapshot"]
      ? response({
          entitySnapshots: [
            {
              entityKind: "list",
              revision: "5",
              entities: [{ entityId: WORK, revision: "3", entity: WORK_LIST }],
              next: null
            },
            {
              entityKind: "label",
              revision: "5",
              entities: LABELS.map((entity) => ({ entityId: entity.id, revision: "3", entity })),
              next: null
            }
          ]
        } as never)
      : {
          ...response({ changes: pending.changes.splice(0) } as never),
          results: (
            (JSON.parse(String(init?.body ?? "{}")) as { mutations?: { mutationId: string }[] })
              .mutations ?? []
          ).map(({ mutationId }) => ({ mutationId, status: "deferred", reason: "gate-closed" }))
        };
    return new Response(JSON.stringify(body), {
      headers: {
        "content-type": "application/json",
        "x-uredan-sync-features": ["v1", "entity:list", "entity:label", ...advertised].join(", ")
      }
    });
  }) as typeof fetch;
}

/**
 * An earlier online session left a replica on this device whose server advertised `advertised`
 * and sent the List and label snapshots.
 */
async function seedReplica(advertised: string[]) {
  const databaseName = `task-library-list-label-manager-${crypto.randomUUID()}`;
  const { createPlannerReplica } =
    await vi.importActual<typeof import("@/lib/planner-replica")>("@/lib/planner-replica");
  const seed = createPlannerReplica(options(databaseName, { fetch: advertisingSync(advertised) }));
  await seed.initialize();
  await seed.sync();
  await seed.sync();
  expect(await seed.readProjectedEntities("list")).not.toBeNull();
  expect(await seed.readProjectedEntities("label")).not.toBeNull();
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

function renderTasks(props: Partial<Parameters<typeof TasksClient>[0]>) {
  return act(async () => {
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
        {...props}
      />
    );
  });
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
  await renderTasks({ offlineRestore: true });
  return await replicaInitialized();
}

/**
 * The seeded replica, opened by the online Tasks page, whose server serves Work's labels and
 * creates Errands in it. The page's read of Work's active labels waits for `activeRead`, and
 * counts in `activeReads` when it lands. The server serves `serverLabels` as Work's labels, which
 * the test may change, and the replica's next sync receives the changes in `pendingSync`.
 */
async function openOnlineShell(
  advertised: string[],
  hold: {
    activeRead?: Promise<void>;
    activeReads?: { landed: number };
    serverLabels?: ReturnType<typeof serverLabel>[];
    pendingSync?: { changes: unknown[] };
    /** Labels another device deleted permanently: reads leave them out, and changes get 404. */
    deletedElsewhere?: Set<string>;
    /**
     * The Lists the server holds besides Work, which have no labels. It answers 404 for the
     * labels of any other List, such as one whose create is still queued on this device.
     */
    serverLists?: Set<string>;
  } = {}
) {
  const databaseName = await seedReplica(advertised);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  injected.replicaOptions = options(databaseName, {
    fetch: advertisingSync(advertised, hold.pendingSync)
  });
  const serverListLabels = hold.serverLabels ?? LABELS.map(serverLabel);
  const deletedElsewhere = hold.deletedElsewhere ?? new Set<string>();
  const serverLists = hold.serverLists ?? new Set<string>();
  const notFound = () =>
    new Response(
      JSON.stringify({ error: "The requested item was not found.", code: "not_found" }),
      { status: 404, headers: { "content-type": "application/json" } }
    );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "https://app.uredan.test");
      const path = url.pathname;
      const listLabels = serverListLabels.filter(({ id }) => !deletedElsewhere.has(id));
      if (path.startsWith("/api/task-system/list-labels/") && init?.method === "DELETE") {
        const labelId = decodeURIComponent(path.slice("/api/task-system/list-labels/".length));
        return deletedElsewhere.has(labelId)
          ? notFound()
          : jsonResponse({ labelId, removed: true, version: 2 });
      }
      if (path === `/api/task-system/lists/${WORK}/labels`) {
        if (init?.method === "POST") {
          const { command } = JSON.parse(String(init.body)) as { command: { labelId?: string } };
          if (command.labelId && deletedElsewhere.has(command.labelId)) return notFound();
          const created = {
            ...listLabels[0]!,
            id: ERRANDS,
            name: "Errands",
            normalizedName: "errands"
          };
          serverListLabels.push(created);
          return jsonResponse({ label: created });
        }
        if (url.searchParams.get("archived") === "false") {
          await hold.activeRead;
          if (hold.activeReads) hold.activeReads.landed += 1;
          return jsonResponse({ labels: listLabels.filter(({ archived }) => !archived) });
        }
        return jsonResponse({ labels: listLabels });
      }
      const otherListLabels = /^\/api\/task-system\/lists\/([^/]+)\/labels$/.exec(path);
      if (otherListLabels) {
        return serverLists.has(decodeURIComponent(otherListLabels[1]!))
          ? jsonResponse({ labels: [] })
          : notFound();
      }
      if (path === "/api/task-system/labels") return jsonResponse({ labels: [] });
      if (path === "/api/task-system/lists") {
        return jsonResponse({
          lists: [
            {
              id: WORK,
              name: "Work",
              icon: null,
              colorToken: "teal",
              parentListId: null,
              archived: false,
              version: 1
            }
          ]
        });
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
      if (path === "/api/task-system/saved-views") return jsonResponse({ views: [] });
      if (path.startsWith("/api/task-system/statuses")) {
        return jsonResponse({ selections: [], statuses: [] });
      }
      throw new Error(`Unexpected client request: ${path}`);
    })
  );
  await renderTasks({ offlineReplicaSessionBinding: "a".repeat(64) });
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

function navigationButton(name: string) {
  const navigation = container.querySelector('[data-slot="task-library-navigation"]');
  return [...(navigation?.querySelectorAll("button") ?? [])].find((button) =>
    button.textContent?.startsWith(name)
  );
}

function queuedLabelChanges(replica: PlannerReplica) {
  return replica
    .getSnapshot()
    .queuedChanges.map(({ mutation }) => mutation as { kind: string; label?: { listId: string } })
    .filter(({ kind }) => kind.startsWith("label-"));
}

const queuedLabelKinds = (replica: PlannerReplica) =>
  queuedLabelChanges(replica).map(({ kind }) => kind);

async function openMenu(trigger: HTMLElement) {
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    trigger.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    trigger.click();
  });
  return (name: string) =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
      item.textContent?.includes(name)
    );
}

/** Opens the List `name`, then its List-label manager from the List menu. */
async function openListLabels(name: string) {
  await until(() => expect(navigationButton(name)).toBeDefined());
  await act(async () => navigationButton(name)!.click());
  const item = await openMenu(
    container.querySelector<HTMLElement>('[aria-label="More task view actions"]')!
  );
  await until(() => expect(item("Labels")).toBeDefined());
  await act(async () => item("Labels")!.click());
  await until(() => expect(manager(name)).not.toBeNull());
}

/** Opens Work, then its List-label manager from the List menu. */
async function openWorkLabels() {
  await openListLabels("Work");
}

function manager(name = "Work") {
  return (
    [...container.querySelectorAll<HTMLElement>("section, [role='dialog']")].find(
      (element) => element.querySelector("h2")?.textContent === `${name} labels`
    ) ?? null
  );
}

/** Creates a top-level List from the sidebar's Create a List form. */
async function createList(name: string) {
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Create a List"]');
  await until(() => expect(trigger?.disabled).toBe(false));
  await act(async () => trigger!.click());
  const form = [...document.querySelectorAll<HTMLFormElement>("form")].find((element) =>
    element.textContent?.includes("New List")
  );
  expect(form, "New List form").toBeDefined();
  const input = form!.querySelector<HTMLInputElement>("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, name);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

/** The ID of the List whose create this device has queued. */
async function queuedListCreate(replica: PlannerReplica) {
  let listId = "";
  await until(() => {
    const create = replica
      .getSnapshot()
      .queuedChanges.map(({ mutation }) => mutation as { kind: string; entityId: string })
      .find(({ kind }) => kind === "list-create");
    expect(create).toBeDefined();
    listId = create!.entityId;
  });
  return listId;
}

/** The page's requests for the labels of the List `listId`. */
function labelReadsOf(listId: string) {
  return vi
    .mocked(globalThis.fetch)
    .mock.calls.map(([input]) => String(input))
    .filter((url) => url.startsWith(`/api/task-system/lists/${listId}/labels`));
}

function managerButton(name: string) {
  return [...(manager()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(
    (button) => button.textContent?.trim() === name
  );
}

/**
 * Another device edits Work, and this device syncs: the page's Lists change, so it reads their
 * labels again. Resolves once that read lands.
 */
async function readListsAgain(
  replica: PlannerReplica,
  pendingSync: { changes: unknown[] },
  activeReads: { landed: number }
) {
  const landed = activeReads.landed;
  pendingSync.changes.push({
    kind: "entity-upsert",
    revision: "6",
    entityKind: "list",
    entityId: WORK,
    entity: { ...WORK_LIST, colorToken: "blue", version: 2 }
  });
  // A sync can join one already in flight, whose response predates the change, or wait out the
  // backoff after the last one; sync again, as a Retry does, until the change has gone out.
  for (let attempt = 0; pendingSync.changes.length > 0 && attempt < 40; attempt += 1) {
    await act(async () => {
      await replica.sync({ explicit: true });
    });
    if (pendingSync.changes.length > 0) {
      await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    }
  }
  expect(pendingSync.changes).toEqual([]);
  await until(() => expect(activeReads.landed).toBeGreaterThan(landed));
  for (let flush = 0; flush < 5; flush += 1) {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  }
}

/** The Restore button of the archived label `name` in the manager. */
function restoreFor(name: string) {
  const row = [...(manager()?.querySelectorAll<HTMLElement>("div") ?? [])].find(
    (element) =>
      element.querySelector(":scope > span")?.textContent === name &&
      [...element.querySelectorAll("button")].some(
        (button) => button.textContent?.trim() === "Restore"
      )
  );
  return [...(row?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(
    (button) => button.textContent?.trim() === "Restore"
  );
}

async function createListLabel(value: string, list = "Work") {
  const form = [...manager(list)!.querySelectorAll<HTMLFormElement>("form")].find((element) =>
    element.textContent?.includes("New label")
  )!;
  // The name field, not the colour and icon Selects' hidden inputs.
  const name = [...form.querySelectorAll<HTMLInputElement>("label input")].find((input) =>
    input.closest("label")?.textContent?.includes("Label name")
  )!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, value);
    name.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

describe("the List-label manager in the offline Tasks shell", () => {
  it("keeps the rename draft and reports only the current failure on retry", async () => {
    const replica = await openOfflineShell([...LIST_KINDS, ...LABEL_KINDS]);
    await openWorkLabels();
    await until(() => expect(manager()!.textContent).toContain("Deep work"));
    const item = await openMenu(
      manager()!.querySelector<HTMLElement>('[aria-label="Manage Deep work"]')!
    );
    await until(() => expect(item("Rename")).toBeDefined());
    await act(async () => item("Rename")!.click());

    await checkRenameRecovery(
      replica,
      manager()!.querySelector<HTMLInputElement>('input[aria-label="Rename Deep work"]')!
    );
    await until(() =>
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Manage Revised")
    );
  });

  it("shows the List's labels from the replica and saves their edits on this device", async () => {
    const replica = await openOfflineShell([...LIST_KINDS, ...LABEL_KINDS]);
    await openWorkLabels();
    await until(() => {
      expect(manager()!.textContent).toContain("Deep work");
      expect(manager()!.textContent).toContain("Waiting");
    });
    expect(manager()!.textContent).not.toContain("Connect to the internet to change List labels.");

    await createListLabel("Errands");
    await until(() => {
      expect(queuedLabelChanges(replica)).toEqual([
        expect.objectContaining({
          kind: "label-create",
          label: expect.objectContaining({ listId: WORK })
        })
      ]);
      expect(manager()!.textContent).toContain("Errands");
    });
    // Focus moves to the new label's row, as online; wait for it so it cannot close a menu.
    await until(() =>
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Manage Errands")
    );

    // Archive saves on this device.
    let item = await openMenu(
      manager()!.querySelector<HTMLElement>('[aria-label="Manage Deep work"]')!
    );
    await until(() => expect(item("Archive")).toBeDefined());
    await act(async () => item("Archive")!.click());
    await until(() =>
      expect(queuedLabelKinds(replica)).toEqual(["label-create", "label-set-archived"])
    );
    // Focus moves to the archived label's Restore, as online.
    await until(() => expect(document.activeElement).toBe(restoreFor("Deep work")));

    // A custom icon needs a connection, and says so.
    item = await openMenu(manager()!.querySelector<HTMLElement>('[aria-label="Manage Errands"]')!);
    await until(() => expect(item("Change icon")).toBeDefined());
    await act(async () => item("Change icon")!.click());
    await until(() =>
      expect(manager()!.textContent).toContain(
        "Connect to the internet to change a custom label icon."
      )
    );

    // Delete permanently needs a connection: it stays reachable and says why.
    await until(() => expect(managerButton("Delete permanently")).toBeDefined());
    const remove = managerButton("Delete permanently")!;
    expect(remove.getAttribute("aria-disabled")).toBe("true");
    expect(remove.tabIndex).toBe(0);
    await act(async () => remove.focus());
    expect(document.activeElement).toBe(remove);
    expect(
      document.getElementById(remove.getAttribute("aria-describedby") ?? "")?.textContent
    ).toBe("Deleting a label permanently needs a connection.");
    await act(async () => remove.click());
    expect(document.body.textContent).not.toContain("Permanently delete this List label?");

    const restore = managerButton("Restore")!;
    expect(restore.disabled).toBe(false);
    await act(async () => restore.click());
    await until(() =>
      expect(queuedLabelKinds(replica)).toEqual([
        "label-create",
        "label-set-archived",
        "label-set-archived"
      ])
    );
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("keeps today's offline state until the server advertises every label kind", async () => {
    const replica = await openOfflineShell([
      ...LIST_KINDS,
      "mutation:label-create",
      "mutation:label-update"
    ]);
    await openWorkLabels();

    expect(manager()!.textContent).toContain("Connect to the internet to change List labels.");
    expect(managerButton("Create label")?.disabled).toBe(true);
    // The manager keeps the labels it reads today, which the shell has none of here.
    expect(manager()!.textContent).not.toContain("Deep work");
    expect(queuedLabelKinds(replica)).toEqual([]);
  });
});

describe("the List-label manager online", () => {
  it("saves on this device once the server advertises every label kind", async () => {
    const replica = await openOnlineShell([...LIST_KINDS, ...LABEL_KINDS]);
    await openWorkLabels();
    await until(() => expect(manager()!.textContent).toContain("Deep work"));

    await createListLabel("Errands");

    await until(() => {
      expect(queuedLabelKinds(replica)).toEqual(["label-create"]);
      expect(manager()!.textContent).toContain("Errands");
    });
    expect(globalThis.fetch).not.toHaveBeenCalledWith(
      `/api/task-system/lists/${WORK}/labels`,
      expect.objectContaining({ method: "POST" })
    );
  });

  it("keeps the server request until the server advertises every label kind", async () => {
    // A rollout that turns label kinds on one at a time: Create keeps its request even though
    // the replica holds the labels and label-create is on.
    const replica = await openOnlineShell([
      ...LIST_KINDS,
      "mutation:label-create",
      "mutation:label-set-archived"
    ]);
    await openWorkLabels();
    await until(() => expect(manager()!.textContent).toContain("Deep work"));

    await createListLabel("Errands");

    await until(() => expect(manager()!.textContent).toContain("Errands"));
    expect(globalThis.fetch).toHaveBeenCalledWith(
      `/api/task-system/lists/${WORK}/labels`,
      expect.objectContaining({ method: "POST" })
    );
    expect(queuedLabelKinds(replica)).toEqual([]);
  });

  it("keeps a List's archived labels when the page reads only the active ones", async () => {
    // The page reads the active Lists' active labels after a sync; the manager still shows the
    // archived label the replica holds.
    let release!: () => void;
    const activeRead = new Promise<void>((resolve) => (release = resolve));
    const activeReads = { landed: 0 };
    await openOnlineShell([...LIST_KINDS, ...LABEL_KINDS], { activeRead, activeReads });
    await openWorkLabels();
    await until(() => expect(manager()!.textContent).toContain("Waiting"));

    release();
    await until(() => expect(activeReads.landed).toBeGreaterThan(0));
    for (let flush = 0; flush < 5; flush += 1) {
      await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
    }
    expect(manager()!.textContent).toContain("Deep work");
    expect(manager()!.textContent).toContain("Waiting");
  });

  it("drops a label another device deleted when the page reads its List again", async () => {
    // Until every label kind is advertised, each read of the active labels replaces the List's
    // labels, so one deleted on the server leaves the manager.
    const serverLabels = LABELS.map(serverLabel);
    const activeReads = { landed: 0 };
    const pendingSync = { changes: [] as unknown[] };
    const replica = await openOnlineShell(
      [...LIST_KINDS, "mutation:label-create", "mutation:label-set-archived"],
      { activeReads, serverLabels, pendingSync }
    );
    await openWorkLabels();
    await until(() => {
      expect(manager()!.textContent).toContain("Deep work");
      expect(activeReads.landed).toBeGreaterThan(0);
    });

    serverLabels.splice(
      serverLabels.findIndex(({ id }) => id === DEEP_WORK),
      1
    );
    await readListsAgain(replica, pendingSync, activeReads);
    expect(manager()).not.toBeNull();
    expect(manager()!.textContent).not.toContain("Deep work");
  });

  it("keeps the open manager's archived labels when the page reads its List again", async () => {
    // Until every label kind is advertised, a read of the active labels replaces the List's
    // active labels; its archived ones, which only the manager's own read loads, stay.
    const activeReads = { landed: 0 };
    const pendingSync = { changes: [] as unknown[] };
    const replica = await openOnlineShell(
      [...LIST_KINDS, "mutation:label-create", "mutation:label-set-archived"],
      { activeReads, pendingSync }
    );
    await openWorkLabels();
    await until(() => {
      expect(restoreFor("Waiting")).toBeDefined();
      expect(activeReads.landed).toBeGreaterThan(0);
    });

    await readListsAgain(replica, pendingSync, activeReads);
    expect(manager()).not.toBeNull();
    expect(manager()!.textContent).toContain("Deep work");
    expect(restoreFor("Waiting")).toBeDefined();
  });

  it("reloads the List's labels when Restore finds its label deleted elsewhere", async () => {
    // Another device deleted Waiting permanently after this manager listed it. Restore gets the
    // server's 404: the manager says what happened and reads the List's labels again.
    const deletedElsewhere = new Set<string>();
    await openOnlineShell([...LIST_KINDS], { deletedElsewhere });
    await openWorkLabels();
    await until(() => expect(restoreFor("Waiting")).toBeDefined());

    deletedElsewhere.add(WAITING);
    await act(async () => restoreFor("Waiting")!.click());

    await until(() => {
      expect(manager()!.textContent).toContain(LIST_LABEL_GONE_MESSAGE);
      expect(manager()!.textContent).not.toContain("Waiting");
    });
    expect(manager()!.textContent).toContain("Deep work");
  });

  it("reloads the List's labels when Delete permanently finds its label deleted elsewhere", async () => {
    const deletedElsewhere = new Set<string>();
    await openOnlineShell([...LIST_KINDS], { deletedElsewhere });
    await openWorkLabels();
    await until(() => expect(managerButton("Delete permanently")).toBeDefined());

    deletedElsewhere.add(WAITING);
    await act(async () => managerButton("Delete permanently")!.click());
    const form = await vi.waitFor(() => {
      const found = document.querySelector<HTMLFormElement>("[role='alertdialog'] form");
      expect(found).not.toBeNull();
      return found!;
    });
    const confirmation = form.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        confirmation,
        "Waiting"
      );
      confirmation.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    await until(() => {
      expect(form.textContent).toContain(LIST_LABEL_GONE_MESSAGE);
      expect(restoreFor("Waiting")).toBeUndefined();
    });
    expect(manager()!.textContent).toContain("Deep work");
  });

  it("drops a label only a page read showed once a later read leaves it out", async () => {
    // With label edits saving on this device, a read of the active labels merges, so the labels
    // the replica holds stay. Inbox reached the page before the replica, and another device
    // deleted it before the replica held it: the next read that leaves it out drops it. The read
    // does not cover Someday, an archived label only the manager's read showed, so it stays.
    const [INBOX, SOMEDAY] = [7, 8].map(
      (suffix) => `b0000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`
    ) as [string, string];
    const serverLabels = [
      ...LABELS,
      label(INBOX, "Inbox"),
      label(SOMEDAY, "Someday", { archivedAt: instant })
    ].map(serverLabel);
    const activeReads = { landed: 0 };
    const pendingSync = { changes: [] as unknown[] };
    const replica = await openOnlineShell([...LIST_KINDS, ...LABEL_KINDS], {
      activeReads,
      serverLabels,
      pendingSync
    });
    await openWorkLabels();
    await until(() => {
      for (const name of ["Deep work", "Waiting", "Inbox", "Someday"]) {
        expect(manager()!.textContent).toContain(name);
      }
      expect(activeReads.landed).toBeGreaterThan(0);
    });
    // A label created on this device is held, not yet on the server.
    await createListLabel("Errands");
    await until(() => expect(queuedLabelKinds(replica)).toEqual(["label-create"]));
    await until(() =>
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Manage Errands")
    );

    serverLabels.splice(
      serverLabels.findIndex(({ id }) => id === INBOX),
      1
    );
    // The replica holds Deep work, so it stays even when a read leaves it out: a read can start
    // before this device's change reaches the server, and the replica decides for what it holds.
    serverLabels.splice(
      serverLabels.findIndex(({ id }) => id === DEEP_WORK),
      1
    );
    await readListsAgain(replica, pendingSync, activeReads);
    expect(manager()).not.toBeNull();
    expect(manager()!.textContent).not.toContain("Inbox");
    for (const name of ["Deep work", "Waiting", "Someday", "Errands"]) {
      expect(manager()!.textContent).toContain(name);
    }
  });
});

describe("a List created on this device online, before its create syncs", () => {
  it("reads no labels for it, and reads them once it syncs", async () => {
    // With the List kinds on and the label kinds off, the order the turn-ons follow. The server
    // answers 404 for the new List's labels until its create syncs; a read that asked would fail
    // the other Lists' read too, and say the List labels could not be refreshed.
    const activeReads = { landed: 0 };
    const pendingSync = { changes: [] as unknown[] };
    const serverLists = new Set<string>();
    const replica = await openOnlineShell([...LIST_KINDS], {
      activeReads,
      pendingSync,
      serverLists
    });
    await until(() => expect(activeReads.landed).toBeGreaterThan(0));
    const landed = activeReads.landed;

    await createList("Garden");
    const garden = await queuedListCreate(replica);
    await until(() => expect(navigationButton("Garden")).toBeDefined());
    // The new List changes the page's Lists, so it reads their labels again: Work's only.
    await until(() => expect(activeReads.landed).toBeGreaterThan(landed));
    for (let flush = 0; flush < 5; flush += 1) {
      await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
    }
    expect(labelReadsOf(garden)).toEqual([]);
    expect(container.textContent).not.toContain("could not be refreshed");

    // The server now holds Garden, and this device syncs its copy: the next read covers it.
    serverLists.add(garden);
    pendingSync.changes.push({
      kind: "entity-upsert",
      revision: "6",
      entityKind: "list",
      entityId: garden,
      entity: { ...WORK_LIST, id: garden, name: "Garden", sortKey: 2048 }
    });
    for (let attempt = 0; pendingSync.changes.length > 0 && attempt < 40; attempt += 1) {
      await act(async () => {
        await replica.sync({ explicit: true });
      });
      if (pendingSync.changes.length > 0) {
        await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
      }
    }
    expect(pendingSync.changes).toEqual([]);
    await until(() =>
      expect(labelReadsOf(garden)).toContain(
        `/api/task-system/lists/${garden}/labels?archived=false`
      )
    );
    expect(container.textContent).not.toContain("could not be refreshed");
  });

  it("opens its List-label manager from the device while label edits save there", async () => {
    const replica = await openOnlineShell([...LIST_KINDS, ...LABEL_KINDS]);
    await createList("Garden");
    const garden = await queuedListCreate(replica);

    await openListLabels("Garden");
    await createListLabel("Seeds", "Garden");

    await until(() => {
      expect(queuedLabelChanges(replica)).toEqual([
        expect.objectContaining({
          kind: "label-create",
          label: expect.objectContaining({ listId: garden })
        })
      ]);
      expect(manager("Garden")!.textContent).toContain("Seeds");
    });
    expect(labelReadsOf(garden)).toEqual([]);
    expect(manager("Garden")!.textContent).not.toContain("not found");
  });

  it("keeps the manager's server read while label edits still use the server", async () => {
    // Until every label kind is advertised the manager changes labels through the server, which
    // has no labels for the new List yet; it keeps today's read, and its Retry, until it syncs.
    const replica = await openOnlineShell([...LIST_KINDS]);
    await createList("Garden");
    const garden = await queuedListCreate(replica);

    await openListLabels("Garden");

    await until(() =>
      expect(labelReadsOf(garden)).toContain(`/api/task-system/lists/${garden}/labels?archived=all`)
    );
  });
});
