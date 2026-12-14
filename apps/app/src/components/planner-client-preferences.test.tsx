// @vitest-environment happy-dom

/**
 * Planner preferences from the replica (ADR 0055, Track B step B6; offline catalog UX amendment
 * "Planner preference reads"): once the server advertises `planner-preferences`, the day columns
 * use the owner's daily capacity from the replica, offline too, with no preference request and
 * no "could not be loaded" notice, from the first open on; until then Planner reads
 * `/api/preferences/daily-capacity` as before. Notices are toasts, so they are read from the
 * recorded notifications.
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notifications } from "@uredan/ui";
import { PLANNER_PREFERENCES_REPLICA_WAIT_MS } from "@/hooks/use-projected-planner-preferences";
import type { PlannerReplica, PlannerReplicaOptions } from "@/lib/planner-replica";
import {
  entitlement,
  IDBKeyRange,
  instant,
  jsonResponse,
  options,
  syncTasksToPlannerTasks
} from "@/lib/planner-replica-test-support";
import { SYNC_SINGLETON_ENTITY_ID } from "@/lib/planner-sync-protocol";
import {
  catalogResponse,
  FakeTaskServer,
  fixtureOtherTask,
  fixtureSourceTask,
  parseRequestBody,
  recordNotifications,
  type RecordedRequest
} from "./page-client-commands-test-support";

// Each case mounts the whole Planner over IndexedDB; a loaded runner needs the headroom.
vi.setConfig({ testTimeout: 180_000, hookTimeout: 60_000 });

const injected = vi.hoisted(() => ({
  replicaOptions: {} as Partial<PlannerReplicaOptions>,
  replicas: [] as PlannerReplica[],
  /** While set, the replica's start waits for it: a start blocked, for example, by an upgrade. */
  startup: null as Promise<void> | null,
  /**
   * How long Planner waits for the replica. Far beyond any case by default, so a loaded runner's
   * slow start never sends a request a case does not expect; the bounded-wait cases use the real
   * limit.
   */
  waitLimitMs: 600_000
}));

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
vi.mock("@/hooks/use-projected-planner-preferences", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/use-projected-planner-preferences")>();
  return {
    ...actual,
    useProjectedPlannerPreferences: (
      ...[replica, snapshot, settled]: Parameters<typeof actual.useProjectedPlannerPreferences>
    ) => actual.useProjectedPlannerPreferences(replica, snapshot, settled, injected.waitLimitMs)
  };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() })
}));
vi.mock("@/components/authenticated-product-shell", () => ({
  AUTHENTICATED_PRODUCT_IDENTITY_ID: "test-product-identity",
  ProductShellActions: ({ children }: { children: ReactNode }) => children,
  ProductShellCenter: ({ children }: { children: ReactNode }) => children,
  useProductShellAccount: () => undefined,
  useProductShellQuickAdd: () => undefined,
  useAuthenticatedProductShell: () => ({
    braindumpCollapsed: false,
    mobilePlannerView: "planner",
    initializeMobilePlannerView: vi.fn(),
    focusBraindumpToggle: vi.fn(),
    setBraindumpCollapsed: vi.fn(),
    setMobileNavigationHidden: vi.fn(),
    setMobilePlannerView: vi.fn()
  })
}));
vi.mock("./theme-runtime", () => ({
  ThemePreferenceSync: () => null,
  useThemeRuntime: () => ({
    appearance: { colorMode: "system", visualTheme: "neutral" },
    phase: "day"
  })
}));
vi.mock("@/lib/task-completion-sound", () => ({
  playTaskCompletionSound: vi.fn(),
  prepareTaskCompletionSound: vi.fn()
}));
// The day column is the seam: it receives the capacity Planner shows for each date.
vi.mock("@uredan/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@uredan/ui")>()),
  QuickAddPopup: ({ children }: { children: ReactNode }) => children,
  QuickAddPanel: () => null,
  DayTimeline: () => null,
  DayColumn: ({
    destinationId,
    dailyCapacityMinutes
  }: {
    destinationId: string;
    dailyCapacityMinutes?: number;
  }) => <section data-day={destinationId} data-capacity={dailyCapacityMinutes ?? ""} />
}));
vi.mock("@/hooks/use-desktop-fine-pointer", () => ({ useDesktopFinePointer: () => false }));

import { PlannerClient } from "./planner-client";

const TODAY = "2026-07-28";

type ReplicaSnapshot = ReturnType<PlannerReplica["getSnapshot"]>;

function replicaReaches(
  replica: PlannerReplica,
  ready: (snapshot: ReplicaSnapshot) => boolean
): Promise<void> {
  return new Promise((resolve) => {
    const unsubscribe = replica.subscribe(() => {
      if (!ready(replica.getSnapshot())) return;
      unsubscribe();
      resolve();
    });
    if (ready(replica.getSnapshot())) {
      unsubscribe();
      resolve();
    }
  });
}

async function until(assertion: () => void): Promise<void> {
  await vi.waitFor(
    async () => {
      await act(async () => undefined);
      assertion();
    },
    { timeout: 60_000, interval: 25 }
  );
}

let container: HTMLDivElement;
let root: Root;
let online: boolean;
let requests: RecordedRequest[];
/** When each planning-preference request went out, by `performance.now()`. */
let preferenceRequestTimes: number[];
let releaseStartup: () => void;
let server: FakeTaskServer;
let notices: ReturnType<typeof recordNotifications>;

function replica(): PlannerReplica {
  return injected.replicas[0]!;
}

const PREFERENCES_FEATURES = "v1, entity:planner-preferences";
const CAPACITY_NOTICE =
  "Daily capacity could not be loaded. Planner is showing the default 6 hours.";
const seed = () => [fixtureSourceTask(), fixtureOtherTask()];

function preferencesSnapshots(): unknown[] {
  return [
    {
      entityKind: "planner-preferences",
      revision: "5",
      entities: [
        {
          entityId: SYNC_SINGLETON_ENTITY_ID,
          revision: "4",
          entity: {
            dailyCapacityMinutes: 300,
            workingHoursStartMinutes: 480,
            workingHoursEndMinutes: 960,
            planningIncrementMinutes: 15
          }
        }
      ],
      next: null
    }
  ];
}

/** Titles of the toasts Planner showed. */
function noticeTitles(): string[] {
  return notices.records.map(({ title }) => title);
}

const PLANNING_PREFERENCE_ROUTES = new Set([
  "/api/preferences/daily-capacity",
  "/api/preferences/working-hours",
  "/api/preferences/planning-increment"
]);

/** Requests for the three planning preferences the replica replaces. */
function preferenceRequests(): string[] {
  return requests.map(({ path }) => path).filter((path) => PLANNING_PREFERENCE_ROUTES.has(path));
}

/** The capacity today's column shows, in minutes. */
function todayCapacity(): string | null {
  return container.querySelector(`[data-day="${TODAY}"]`)?.getAttribute("data-capacity") ?? null;
}

type Device = { databaseName: string; owner: string };

/**
 * A device that synced in an earlier visit against a server advertising `features`: its replica
 * database, closed again. With the kind advertised, the `planner-preferences` row is stored.
 */
async function syncedDevice(features?: string): Promise<Device> {
  const device = {
    databaseName: `planner-preferences-${crypto.randomUUID()}`,
    owner: `owner-${crypto.randomUUID()}`
  };
  server = new FakeTaskServer(seed(), { features });
  const { createPlannerReplica } =
    await vi.importActual<typeof import("@/lib/planner-replica")>("@/lib/planner-replica");
  const earlier = createPlannerReplica(
    options(device.databaseName, {
      ownerId: device.owner,
      initialTasks: seed(),
      fetch: server.fetch
    })
  );
  await earlier.initialize();
  await earlier.sync();
  if (features) server.entitySnapshots = preferencesSnapshots();
  await earlier.sync();
  expect(await earlier.readProjectedEntities("planner-preferences")).toEqual(
    features ? [expect.objectContaining({ id: SYNC_SINGLETON_ENTITY_ID })] : null
  );
  earlier.close();
  return device;
}

/**
 * Planner on `device`, or on a new device whose server advertises `features`. Online, it waits
 * for the first sync; offline, for the replica to settle offline.
 */
async function mount(features?: string, device?: Device) {
  await renderPlanner(features, device);
  await act(async () => {
    await replicaReaches(replica(), (snapshot) => snapshot.initialized || !!snapshot.storageError);
  });
  expect(replica().getSnapshot().storageError).toBeNull();
  await until(() => expect(replica().getSnapshot().lastSyncedAt).toBe(instant));
  await act(async () => {
    await replicaReaches(replica(), (snapshot) =>
      online ? snapshot.phase === "idle" : snapshot.phase === "offline"
    );
  });
}

/** Renders Planner as `mount` does, without waiting for its replica. */
async function renderPlanner(features?: string, device?: Device) {
  injected.replicas = [];
  if (!device) server = new FakeTaskServer(seed(), { features });
  const { databaseName, owner } = device ?? {
    databaseName: `planner-preferences-${crypto.randomUUID()}`,
    owner: `owner-${crypto.randomUUID()}`
  };
  injected.replicaOptions = options(databaseName, {
    ownerId: owner,
    initialTasks: seed(),
    fetch: server.fetch,
    online: () => online,
    retryDelaysMs: [0]
  });
  await act(async () => {
    root.render(
      <PlannerClient
        initialTasks={syncTasksToPlannerTasks(seed())}
        initialStartDate="2026-07-27"
        initialToday={TODAY}
        initialSelectedDate={TODAY}
        offlineAccessEndsAt="2099-01-01T00:00:00.000Z"
        syncScopeToken={"a".repeat(64)}
        entitlement={entitlement}
        user={{
          id: owner,
          name: "Test owner",
          email: "owner@example.test",
          timeZone: "Europe/Zagreb"
        }}
        mode="live"
      />
    );
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  online = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  vi.spyOn(window, "matchMedia").mockImplementation((media) => ({
    matches: false,
    media,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: () => true
  }));
  window.localStorage.clear();
  window.history.replaceState({}, "", "/planner");
  requests = [];
  preferenceRequestTimes = [];
  releaseStartup = () => undefined;
  injected.startup = null;
  injected.waitLimitMs = 600_000;
  notices = recordNotifications();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "https://app.uredan.test");
      const method = init?.method ?? "GET";
      const path = url.pathname;
      requests.push({ method, path, body: parseRequestBody(init) });
      if (PLANNING_PREFERENCE_ROUTES.has(path)) preferenceRequestTimes.push(performance.now());
      if (!online) throw new TypeError("Failed to fetch");
      const catalog = catalogResponse(url);
      if (catalog) return catalog;
      if (path === "/api/preferences/daily-capacity") {
        return jsonResponse({ dailyCapacityMinutes: 420 });
      }
      if (path === "/api/daily-planning") return jsonResponse({ session: null });
      if (path === "/api/preferences/planner-quick-links") {
        return new Response(JSON.stringify({}), { status: 404 });
      }
      throw new Error(`Unexpected Planner request: ${method} ${path}`);
    })
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  releaseStartup();
  await act(async () => {
    for (const replica of injected.replicas) {
      await replicaReaches(replica, (snapshot) => snapshot.initialized || !!snapshot.storageError);
      await replicaReaches(replica, (snapshot) => snapshot.phase !== "syncing");
      await replica.purge();
    }
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Planner preferences from the replica (ADR 0055, B6)", () => {
  it("shows the owner's daily capacity from the replica, offline too", async () => {
    await mount("v1, entity:planner-preferences");
    server.entitySnapshots = preferencesSnapshots();
    await act(async () => {
      await replica().sync();
    });
    await until(() => expect(todayCapacity()).toBe("300"));

    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
    requests.length = 0;
    await act(async () => {
      await replica()
        .sync()
        .catch(() => undefined);
    });
    await until(() => expect(replica().getSnapshot().phase).toBe("offline"));
    expect(todayCapacity()).toBe("300");
    expect(noticeTitles().filter((title) => title.includes("could not be loaded"))).toEqual([]);
    expect(preferenceRequests()).toEqual([]);
  });

  it("opens offline with the stored preferences: no request, no notice, the replica's values", async () => {
    const device = await syncedDevice(PREFERENCES_FEATURES);
    online = false;
    await mount(undefined, device);
    await until(() => expect(todayCapacity()).toBe("300"));
    // Settle every effect and read before checking that nothing was asked or reported.
    await act(async () => undefined);
    expect(noticeTitles().filter((title) => title.includes("could not be loaded"))).toEqual([]);
    expect(preferenceRequests()).toEqual([]);
  });

  it("opens offline without the kind: today's request fails and its notice shows", async () => {
    const device = await syncedDevice();
    online = false;
    await mount(undefined, device);
    await until(() => expect(noticeTitles()).toContain(CAPACITY_NOTICE));
    expect(preferenceRequests()).toEqual(["/api/preferences/daily-capacity"]);
    expect(todayCapacity()).toBe("360");
  });

  it("reads the server's daily capacity as before while the kind is not advertised", async () => {
    // The wait is far longer than the test: the request goes out as the start settles.
    await mount();
    await until(() => expect(todayCapacity()).toBe("420"));
    expect(preferenceRequests()).toEqual(["/api/preferences/daily-capacity"]);
  });

  it("waits at most a second for a start that never settles, then reads the server, and its failure shows today's notice", async () => {
    const device = await syncedDevice();
    online = false;
    injected.waitLimitMs = PLANNER_PREFERENCES_REPLICA_WAIT_MS;
    injected.startup = new Promise((resolve) => (releaseStartup = resolve));
    const renderedAt = performance.now();
    await renderPlanner(undefined, device);
    await until(() => expect(noticeTitles()).toContain(CAPACITY_NOTICE));
    expect(preferenceRequests()).toEqual(["/api/preferences/daily-capacity"]);
    // A timer may fire a millisecond early; the wait began after this render.
    expect(preferenceRequestTimes[0]! - renderedAt).toBeGreaterThanOrEqual(
      PLANNER_PREFERENCES_REPLICA_WAIT_MS - 2
    );
    expect(replica().getSnapshot().initialized).toBe(false);
  });

  it("takes the stored values when the start settles after the limit, and withdraws the notice", async () => {
    const device = await syncedDevice(PREFERENCES_FEATURES);
    online = false;
    injected.waitLimitMs = PLANNER_PREFERENCES_REPLICA_WAIT_MS;
    injected.startup = new Promise((resolve) => (releaseStartup = resolve));
    await renderPlanner(undefined, device);
    await until(() => expect(noticeTitles()).toContain(CAPACITY_NOTICE));
    const dismissed = vi.mocked(notifications.dismiss).mock.calls.length;
    releaseStartup();
    await until(() => expect(todayCapacity()).toBe("300"));
    expect(vi.mocked(notifications.dismiss).mock.calls.slice(dismissed)).toContainEqual([
      "planner-notice"
    ]);
    expect(noticeTitles().filter((title) => title === CAPACITY_NOTICE)).toHaveLength(1);
    expect(preferenceRequests()).toEqual(["/api/preferences/daily-capacity"]);
  });
});
