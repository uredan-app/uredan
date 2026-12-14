// @vitest-environment happy-dom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLANNER_PREFERENCES_REPLICA_WAIT_MS } from "@/hooks/use-projected-planner-preferences";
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
import { SYNC_SINGLETON_ENTITY_ID, type SyncEntityPayloads } from "@/lib/planner-sync-protocol";

/**
 * Moving a task to tomorrow in the offline Tasks shell (ADR 0055, Track B step B6; offline
 * catalog UX amendment "Planner preference reads"): while the replica holds the planning
 * preferences, tomorrow's first scheduled start is kept reachable from the owner's working-hours
 * start; until then Tasks uses today's defaults (09:00, 5 minutes).
 */

const injected = vi.hoisted(() => ({
  replicaOptions: {} as Partial<PlannerReplicaOptions>,
  replicas: [] as PlannerReplica[],
  /** While set, the replica's start waits for it: a start blocked, for example, by an upgrade. */
  startup: null as Promise<void> | null,
  /**
   * How long Tasks waits for the replica. Far beyond any case by default, so a loaded runner's
   * slow start never sends a request a case does not expect; the bounded-wait case uses the real
   * limit.
   */
  waitLimitMs: 600_000
}));

vi.mock("@/hooks/use-projected-planner-preferences", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/use-projected-planner-preferences")>();
  return {
    ...actual,
    useProjectedPlannerPreferences: (
      ...[replica, snapshot, settled]: Parameters<typeof actual.useProjectedPlannerPreferences>
    ) => actual.useProjectedPlannerPreferences(replica, snapshot, settled, injected.waitLimitMs)
  };
});

vi.mock("@/lib/planner-replica", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/planner-replica")>();
  return {
    ...actual,
    createPlannerReplica(input: PlannerReplicaOptions) {
      const replica = actual.createPlannerReplica({ ...input, ...injected.replicaOptions });
      const startup = injected.startup;
      if (startup) {
        const initialize = replica.initialize.bind(replica);
        replica.initialize = () => startup.then(initialize);
      }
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
vi.mock("@/components/task-card", () => ({
  TaskThumbnailCacheProvider: ({ children }: { children: ReactNode }) => children,
  TaskCard: ({ task }: { task: PlannerTask }) => <p data-preferences-card={task.id}>{task.title}</p>
}));
vi.mock("@uredan/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@uredan/ui")>()),
  TaskComposer: () => null
}));

import { TasksClient } from "./tasks-client";

const WORK = "a0000000-0000-4000-8000-000000000001";
const [DRAFT, STANDUP] = [21, 22].map(
  (suffix) => `a0000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`
) as [string, string];
const TODAY = "2026-07-28";
const TOMORROW = "2026-07-29";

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

/** Working hours from 08:00, so a 30-minute task fits before a fixed 08:30 start. */
const preferences: SyncEntityPayloads["planner-preferences"] = {
  dailyCapacityMinutes: 300,
  workingHoursStartMinutes: 480,
  workingHoursEndMinutes: 960,
  planningIncrementMinutes: 15
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("indexedDB", indexedDB);
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  window.history.replaceState({}, "", `/tasks/list:${WORK}`);
  injected.replicas = [];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  releaseStartup();
  injected.startup = null;
  injected.waitLimitMs = 600_000;
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/**
 * A `/api/sync` that advertises `advertised` and serves Work, the owner's preferences, a
 * 30-minute Braindump task, and tomorrow's task fixed at 08:30.
 */
function advertisingSync(advertised: string[]) {
  return vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string>;
    const requested = headers["x-uredan-sync-entity-snapshot"] ?? "";
    const body = requested
      ? response({
          entitySnapshots: [
            {
              entityKind: "list",
              revision: "5",
              entities: [{ entityId: WORK, revision: "3", entity: work() }],
              next: null
            },
            ...(requested.includes("planner-preferences")
              ? [
                  {
                    entityKind: "planner-preferences",
                    revision: "5",
                    entities: [
                      { entityId: SYNC_SINGLETON_ENTITY_ID, revision: "3", entity: preferences }
                    ],
                    next: null
                  }
                ]
              : [])
          ]
        } as never)
      : response({
          changes: [
            task({
              id: DRAFT,
              title: "Draft",
              listId: WORK,
              plannedMinutes: 30,
              organizationSortKey: 1024,
              revision: "4"
            }),
            task({
              id: STANDUP,
              title: "Standup",
              listId: WORK,
              plannedDate: TOMORROW,
              plannedStartMinutes: 510,
              plannedMinutes: 30,
              organizationSortKey: 2048,
              revision: "4"
            })
          ].map((synced) => ({ kind: "upsert", revision: "4", task: synced }))
        } as never);
    return new Response(JSON.stringify(body), {
      headers: {
        "content-type": "application/json",
        "x-uredan-sync-features": ["v1", "entity:list", ...advertised].join(", ")
      }
    });
  }) as typeof fetch;
}

/** A device that synced in an earlier visit against a server advertising `advertised`. */
async function syncedDevice(advertised: string[]): Promise<string> {
  const databaseName = `task-library-preferences-${crypto.randomUUID()}`;
  const { createPlannerReplica } =
    await vi.importActual<typeof import("@/lib/planner-replica")>("@/lib/planner-replica");
  const seed = createPlannerReplica(options(databaseName, { fetch: advertisingSync(advertised) }));
  await seed.initialize();
  await seed.sync();
  await seed.sync();
  await seed.updateTaskMetadataCatalog({
    lists: [{ id: WORK, name: "Work", icon: null, colorToken: "teal", version: 1 }]
  });
  seed.close();
  return databaseName;
}

/** The seeded replica, opened by the offline Tasks shell on Work's List view. */
async function openOfflineList(advertised: string[]) {
  const databaseName = await syncedDevice(advertised);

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
        initialView={`list:${WORK}`}
        initialCompletion="any"
        today={TODAY}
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
  await until(() => expect(card(DRAFT)).not.toBeNull());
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

/**
 * The same device opened online in Tasks, after a first sync. Returns the paths of every request
 * the page sent besides `/api/sync`.
 */
let releaseStartup: () => void = () => undefined;
/** When each planning-preference request went out, by `performance.now()`. */
let preferenceRequestTimes: number[] = [];
let renderedAt = 0;

async function openOnline(advertised: string[], held = false): Promise<string[]> {
  const databaseName = await syncedDevice(advertised);
  preferenceRequestTimes = [];
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  injected.replicaOptions = options(databaseName, { fetch: advertisingSync(advertised) });
  const paths: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "https://app.uredan.test");
      paths.push(url.pathname);
      if (PLANNING_ROUTES.includes(url.pathname)) preferenceRequestTimes.push(performance.now());
      const json = (body: unknown) =>
        new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
      switch (url.pathname) {
        case "/api/preferences/working-hours":
          return json({ workingHours: { startMinutes: 540, endMinutes: 1020 } });
        case "/api/preferences/planning-increment":
          return json({ planningIncrementMinutes: 5 });
        case "/api/task-system/lists":
          return json({ lists: url.searchParams.get("archived") === "true" ? [] : [work()] });
        case "/api/task-system/tasks":
          return json({ tasks: [], nextCursor: null, total: 0 });
        case "/api/task-system/labels":
          return json({ labels: [] });
        case "/api/task-system/saved-views":
          return json({ views: [] });
        case "/api/task-system/statuses/tasks":
          return json({ selections: [] });
      }
      if (/^\/api\/task-system\/lists\/[^/]+\/labels$/.test(url.pathname)) {
        return json({ labels: [] });
      }
      throw new Error(`Unexpected client request: ${url.pathname}`);
    })
  );
  renderedAt = performance.now();
  await act(async () => {
    root.render(
      <TasksClient
        initialTasks={[]}
        initialView="all"
        initialCompletion="active"
        today={TODAY}
        timeZone="Europe/Zagreb"
        mode="live"
        entitlement={entitlement}
        user={{ id: ownerId, name: "Test owner", email: "owner@example.test" }}
        offlineReplicaOwnerId={ownerId}
        offlineReplicaSessionBinding={"a".repeat(64)}
      />
    );
  });
  if (held) return paths;
  const replica = injected.replicas[0]!;
  await until(() => expect(replica.getSnapshot().initialized).toBe(true));
  await until(() => expect(replica.getSnapshot().lastSyncedAt).toBe(instant));
  await until(() => expect(paths).toContain("/api/task-system/tasks"));
  return paths;
}

const PLANNING_ROUTES = ["/api/preferences/working-hours", "/api/preferences/planning-increment"];

async function until(check: () => void) {
  await vi.waitFor(
    async () => {
      await act(async () => undefined);
      check();
    },
    { timeout: 10_000, interval: 25 }
  );
}

function card(id: string): HTMLElement | null {
  return container.querySelector(`[data-preferences-card="${id}"]`);
}

/** Tomorrow's tasks in the replica's day order (its sort keys). */
function tomorrowOrder(replica: PlannerReplica): string[] {
  return replica
    .getSnapshot()
    .tasks.filter(({ plannedDate }) => plannedDate === TOMORROW)
    .toSorted((left, right) => left.sortKey - right.sortKey)
    .map(({ title }) => title);
}

/** The `t` shortcut on Draft's card: move it to tomorrow. */
async function moveDraftToTomorrow(replica: PlannerReplica) {
  await act(async () => {
    card(DRAFT)!.dispatchEvent(new KeyboardEvent("keydown", { key: "t", bubbles: true }));
  });
  await until(() => expect(tomorrowOrder(replica)).toContain("Draft"));
}

describe("moving a task to tomorrow in the offline Tasks shell", () => {
  it("keeps a fixed 08:30 start reachable from the owner's 08:00 working-hours start", async () => {
    const replica = await openOfflineList(["entity:planner-preferences"]);
    await until(() =>
      expect(replica.readProjectedEntities("planner-preferences")).resolves.not.toBeNull()
    );

    await moveDraftToTomorrow(replica);

    expect(tomorrowOrder(replica)).toEqual(["Draft", "Standup"]);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("uses today's 09:00 default until the server advertises the preferences", async () => {
    const replica = await openOfflineList([]);

    await moveDraftToTomorrow(replica);

    expect(tomorrowOrder(replica)).toEqual(["Standup", "Draft"]);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe("Tasks' planning-preference request online", () => {
  it("is never sent while the replica holds the preferences, from the first open on", async () => {
    const paths = await openOnline(["entity:planner-preferences"]);
    await act(async () => undefined);
    expect(paths.filter((path) => PLANNING_ROUTES.includes(path))).toEqual([]);
  });

  it("is sent in the background, as before, while the kind is not advertised", async () => {
    const paths = await openOnline([]);
    await until(() =>
      expect(paths.filter((path) => PLANNING_ROUTES.includes(path)).toSorted()).toEqual(
        PLANNING_ROUTES.toSorted()
      )
    );
  });

  it("waits at most a second for a start that never settles, then is sent as before", async () => {
    injected.waitLimitMs = PLANNER_PREFERENCES_REPLICA_WAIT_MS;
    injected.startup = new Promise((resolve) => (releaseStartup = resolve));
    const paths = await openOnline([], true);
    await until(() =>
      expect(paths.filter((path) => PLANNING_ROUTES.includes(path)).toSorted()).toEqual(
        PLANNING_ROUTES.toSorted()
      )
    );
    // A timer may fire a millisecond early; the wait began after this render.
    expect(Math.min(...preferenceRequestTimes) - renderedAt).toBeGreaterThanOrEqual(
      PLANNER_PREFERENCES_REPLICA_WAIT_MS - 2
    );
    expect(injected.replicas[0]!.getSnapshot().initialized).toBe(false);
  });
});
