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
 * The Tasks sidebar's global label edits (ADR 0055, Track B; offline catalog UX amendment "label
 * edits in the Tasks sidebar"): with every label kind advertised and the label snapshot held, the
 * Labels section shows the replica's labels and saves label edits on this device; permanent
 * deletion and custom icons still need a connection. Without every label kind advertised the
 * section keeps today's behaviour: offline it cannot change labels, and online every label edit
 * keeps its request.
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

const [HOME, URGENT, SOMEDAY] = [1, 2, 3].map(
  (suffix) => `b0000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`
) as [string, string, string];
const LABEL_KINDS = [
  "mutation:label-create",
  "mutation:label-update",
  "mutation:label-move",
  "mutation:label-set-archived"
];

function label(
  id: string,
  name: string,
  overrides: Partial<SyncEntityPayloads["label"]> = {}
): SyncEntityPayloads["label"] {
  return {
    id,
    listId: null,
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

const LABELS = [
  label(HOME, "Home"),
  label(URGENT, "Urgent"),
  label(SOMEDAY, "Someday", { archivedAt: instant })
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

/** A `/api/sync` that advertises `advertised` and sends the label snapshot when asked. */
function advertisingSync(advertised: string[]) {
  return vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string>;
    const body = headers["x-uredan-sync-entity-snapshot"]
      ? response({
          entitySnapshots: [
            {
              entityKind: "label",
              revision: "5",
              entities: LABELS.map((entity) => ({ entityId: entity.id, revision: "3", entity })),
              next: null
            }
          ]
        } as never)
      : response();
    return new Response(JSON.stringify(body), {
      headers: {
        "content-type": "application/json",
        "x-uredan-sync-features": ["v1", "entity:label", ...advertised].join(", ")
      }
    });
  }) as typeof fetch;
}

/**
 * An earlier online session left a replica on this device whose server advertised `advertised`
 * and sent the label snapshot.
 */
async function seedReplica(advertised: string[]) {
  const databaseName = `task-library-label-edits-${crypto.randomUUID()}`;
  const { createPlannerReplica } =
    await vi.importActual<typeof import("@/lib/planner-replica")>("@/lib/planner-replica");
  const seed = createPlannerReplica(options(databaseName, { fetch: advertisingSync(advertised) }));
  await seed.initialize();
  await seed.sync();
  await seed.sync();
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

/** The seeded replica, opened by the offline Tasks shell in `view`. */
async function openOfflineShell(advertised: string[], view: "all" | "archived" = "all") {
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

const ERRANDS = "b0000000-0000-4000-8000-000000000009";

/**
 * The seeded replica, opened by the online Tasks page, whose server serves the active labels
 * and creates Errands.
 */
async function openOnlineShell(advertised: string[]) {
  const databaseName = await seedReplica(advertised);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  injected.replicaOptions = options(databaseName, { fetch: advertisingSync(advertised) });
  const labels = LABELS.filter(({ archivedAt }) => archivedAt === null).map(
    ({ id, name, normalizedName, colorToken, icon, version }) => ({
      id,
      name,
      normalizedName,
      colorToken,
      icon,
      archived: false,
      version
    })
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "https://app.uredan.test");
      const path = url.pathname;
      if (path === "/api/task-system/labels") {
        if (init?.method === "POST") {
          const created = {
            ...labels[0]!,
            id: ERRANDS,
            name: "Errands",
            normalizedName: "errands"
          };
          labels.push(created);
          return jsonResponse({ label: created });
        }
        return jsonResponse({ labels: url.searchParams.get("archived") === "true" ? [] : labels });
      }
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

const shows = (name: string) => navigationNames().some((entry) => entry.startsWith(name));

function createLabelTrigger() {
  return container.querySelector<HTMLButtonElement>('button[aria-label="Create a label"]');
}

function queuedLabelKinds(replica: PlannerReplica) {
  return replica
    .getSnapshot()
    .queuedChanges.map(({ mutation }) => (mutation as { kind: string }).kind)
    .filter((kind) => kind.startsWith("label-"));
}

async function submitNewLabel(value: string) {
  await act(async () => createLabelTrigger()!.click());
  const form = [...document.querySelectorAll<HTMLFormElement>("form")].find((element) =>
    element.textContent?.includes("New label")
  );
  expect(form, "New label form").toBeDefined();
  // The name field, not the colour and icon Selects' hidden inputs.
  const name = [...form!.querySelectorAll<HTMLInputElement>("label input")].find((input) =>
    input.closest("label")?.textContent?.includes("Label name")
  )!;
  expect(name, "Label name field").toBeDefined();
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

function buttonNamed(name: string) {
  return [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (button) => button.textContent?.trim() === name
  );
}

describe("label edits in the offline Tasks shell", () => {
  it("keeps the rename draft and reports only the current failure on retry", async () => {
    const replica = await openOfflineShell(LABEL_KINDS);
    await until(() => expect(shows("Home")).toBe(true));
    await submitNewLabel("Errands");
    await until(() => expect(shows("Errands")).toBe(true));
    const item = await openMenu();
    await until(() => expect(item("Rename label")).toBeDefined());
    await act(async () => item("Rename label")!.click());

    await checkRenameRecovery(
      replica,
      document.querySelector<HTMLInputElement>('form[aria-label="Rename Errands"] input')!
    );
    await until(() => expect(shows("Revised")).toBe(true));
  });

  it("shows the replica's labels and saves label edits on this device", async () => {
    const replica = await openOfflineShell(LABEL_KINDS);
    await until(() => expect(shows("Home") && shows("Urgent")).toBe(true));

    const trigger = createLabelTrigger();
    expect(trigger?.disabled).toBe(false);
    expect(trigger?.title).toBe("Create a label");
    await submitNewLabel("Errands");

    await until(() => {
      expect(queuedLabelKinds(replica)).toEqual(["label-create"]);
      expect(shows("Errands")).toBe(true);
    });

    // The new label is selected; Move down and Archive save on this device.
    let item = await openMenu();
    await until(() => expect(item("Move down")).toBeDefined());
    expect(item("Move down")?.getAttribute("aria-disabled")).not.toBe("true");
    await act(async () => item("Move down")!.click());
    await until(() => expect(queuedLabelKinds(replica)).toEqual(["label-create", "label-move"]));

    // The move is queued before it finishes saving, and label changes stay disabled until it does.
    item = await openMenu();
    await until(() => {
      expect(item("Archive label")).toBeDefined();
      expect(item("Archive label")?.getAttribute("aria-disabled")).not.toBe("true");
    });
    await act(async () => item("Archive label")!.click());
    await until(() =>
      expect(queuedLabelKinds(replica)).toEqual([
        "label-create",
        "label-move",
        "label-set-archived"
      ])
    );
    await until(() => expect(shows("Errands")).toBe(false));
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("restores an archived label on this device, and keeps permanent deletion online", async () => {
    const replica = await openOfflineShell(LABEL_KINDS, "archived");
    await until(() => expect(container.textContent).toContain("Someday"));

    // Delete permanently needs a connection: it stays reachable and says why.
    const remove = buttonNamed("Delete permanently")!;
    expect(remove.getAttribute("aria-disabled")).toBe("true");
    expect(remove.tabIndex).toBe(0);
    await act(async () => remove.focus());
    expect(document.activeElement).toBe(remove);
    const reason = document.getElementById(remove.getAttribute("aria-describedby") ?? "");
    expect(reason?.textContent).toBe("Deleting a label permanently needs a connection.");
    await act(async () => remove.click());
    expect(document.body.textContent).not.toContain("Permanently delete this label?");
    const restore = buttonNamed("Restore");
    expect(restore?.disabled).toBe(false);
    await act(async () => restore!.click());

    await until(() => expect(queuedLabelKinds(replica)).toEqual(["label-set-archived"]));
    await until(() => expect(shows("Someday")).toBe(true));
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("keeps today's offline state until the server advertises every label kind", async () => {
    const replica = await openOfflineShell(["mutation:label-create", "mutation:label-update"]);
    await until(() => expect(createLabelTrigger()).not.toBeNull());

    expect(createLabelTrigger()?.disabled).toBe(true);
    expect(createLabelTrigger()?.title).toBe("Labels are unavailable for editing");
    // The section keeps the labels it reads today, which the shell has none of here.
    expect(shows("Home")).toBe(false);
    expect(queuedLabelKinds(replica)).toEqual([]);
  });

  it("keeps the server request online until the server advertises every label kind", async () => {
    // A rollout that turns label kinds on one at a time: the section shows the server's labels,
    // so Create keeps its request even though the replica holds the labels and label-create is on.
    const replica = await openOnlineShell(["mutation:label-create", "mutation:label-set-archived"]);
    await until(() => expect(shows("Home")).toBe(true));
    expect(createLabelTrigger()?.disabled).toBe(false);

    await submitNewLabel("Errands");

    await until(() => expect(shows("Errands")).toBe(true));
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/task-system/labels",
      expect.objectContaining({ method: "POST" })
    );
    expect(queuedLabelKinds(replica)).toEqual([]);
  });
});
