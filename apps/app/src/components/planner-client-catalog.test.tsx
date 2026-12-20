// @vitest-environment happy-dom

/**
 * Planner's List and label pickers from the replica (ADR 0055, Track B step B7; offline catalog
 * UX amendment "Planner's List and label pickers"): while List and label edits save on this
 * device, as the Tasks sidebar's do, Planner's pickers show the replica's Lists and labels over
 * its server reads, offline too: a List or label created on the device at once, the newer
 * version of each, and no label read for a List the server does not hold yet. Until then they
 * show the server reads as before. A List or label archived on the device leaves the pickers,
 * also when Planner opens with the archive still queued. The day column's composer is the seam: it
 * receives the Lists and labels every Planner picker offers.
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notifications } from "@uredan/ui";
import type {
  PlannerReplica,
  PlannerReplicaOptions,
  PlannerReplicaTaskMetadataCatalogUpdate
} from "@/lib/planner-replica";
import {
  entitlement,
  IDBKeyRange,
  instant,
  jsonResponse,
  options,
  syncTasksToPlannerTasks
} from "@/lib/planner-replica-test-support";
import { createListCommand, setListArchivedCommand } from "@/lib/task-commands/catalog";
import { createLabelCommand, setLabelArchivedCommand } from "@/lib/task-commands/label-catalog";
import {
  catalogResponse,
  FakeTaskServer,
  fixtureGlobalLabels,
  fixtureIds,
  fixtureListLabels,
  fixtureLists,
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
// The day column is the seam: its composer receives the Lists and labels Planner's pickers offer.
vi.mock("@uredan/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@uredan/ui")>()),
  QuickAddPopup: ({ children }: { children: ReactNode }) => children,
  QuickAddPanel: () => null,
  DayTimeline: () => null,
  DayColumn: ({
    destinationId,
    composerListOptions,
    composerLabelOptions
  }: {
    destinationId: string;
    composerListOptions?: Array<{ name: string }>;
    composerLabelOptions?: Array<{ name: string }>;
  }) => (
    <section
      data-day={destinationId}
      data-lists={(composerListOptions ?? []).map(({ name }) => name).join("|")}
      data-labels={(composerLabelOptions ?? []).map(({ name }) => name).join("|")}
    />
  )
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
let server: FakeTaskServer;
let notices: ReturnType<typeof recordNotifications>;
/** `/api/sync` answers 503, as when the server is unavailable. */
let syncFails: boolean;

function replica(): PlannerReplica {
  return injected.replicas[0]!;
}

const LIST_AND_LABEL_ENTITIES = "v1, entity:list, entity:label";
const LIST_AND_LABEL_EDITS = [
  LIST_AND_LABEL_ENTITIES,
  ...["list-create", "list-update", "list-move", "list-set-archived"].map(
    (kind) => `mutation:${kind}`
  ),
  ...["label-create", "label-update", "label-move", "label-set-archived"].map(
    (kind) => `mutation:${kind}`
  )
].join(", ");
const seed = () => [fixtureSourceTask(), fixtureOtherTask()];

/** A List the server archived, with an active label of its own. */
const OLD_LIST = "00000000-0000-4000-8000-0000000000b9";
const OLD_LIST_LABEL = "00000000-0000-4000-8000-0000000000d8";
/** A label of Work's that the server archived. */
const RETIRED_LABEL = "00000000-0000-4000-8000-0000000000d7";
/** Home's own label, which Planner's server read of Home's labels returns too. */
const HOME_LABEL = "00000000-0000-4000-8000-0000000000d9";
const homeChoresRead = {
  id: HOME_LABEL,
  name: "Home chores",
  version: 1,
  listId: fixtureIds.otherList,
  colorToken: "teal" as const,
  archived: false
};

function listEntity(
  id: string,
  name: string,
  version: number,
  sortKey: number,
  archivedAt: string | null = null
) {
  return {
    entityId: id,
    revision: "2",
    entity: {
      id,
      name,
      icon: null,
      colorToken: null,
      parentListId: null,
      sortKey,
      archivedAt,
      hasCustomIcon: false,
      version,
      createdAt: instant,
      updatedAt: instant
    }
  };
}

function labelEntity(
  id: string,
  listId: string | null,
  name: string,
  version: number,
  archivedAt: string | null = null
) {
  return {
    entityId: id,
    revision: "2",
    entity: {
      id,
      listId,
      name,
      normalizedName: name.toLowerCase(),
      icon: null,
      colorToken: "teal",
      sortKey: null,
      archivedAt,
      hasCustomIcon: false,
      version,
      createdAt: instant,
      updatedAt: instant
    }
  };
}

/**
 * The server's Lists and labels as the replica's snapshot holds them. Planner's server reads
 * (`catalogResponse`) show Work at version 3 and Home at version 5; here Work is newer, at
 * version 9 and renamed, and Home older, at version 1. Old is archived, so neither it nor its
 * active label is offered, and nor is Work's archived label, Retired.
 */
function catalogSnapshots(): unknown[] {
  return [
    {
      entityKind: "list",
      revision: "2",
      entities: [
        listEntity(fixtureIds.list, "Work (renamed)", 9, 1024),
        listEntity(fixtureIds.otherList, "Home (older)", 1, 2048),
        listEntity(OLD_LIST, "Old", 1, 3072, instant)
      ],
      next: null
    },
    {
      entityKind: "label",
      revision: "2",
      entities: [
        labelEntity(fixtureIds.globalLabel, null, "Focus", 1),
        labelEntity(fixtureIds.otherGlobalLabel, null, "Errand", 1),
        labelEntity(fixtureIds.listLabel, fixtureIds.list, "Client (renamed)", 4),
        labelEntity(HOME_LABEL, fixtureIds.otherList, "Home chores", 1),
        labelEntity(OLD_LIST_LABEL, OLD_LIST, "Old project", 1),
        labelEntity(RETIRED_LABEL, fixtureIds.list, "Retired", 1, instant)
      ],
      next: null
    }
  ];
}

/** The Lists and labels today's column offers, in order. */
function shown(): { lists: string[]; labels: string[] } {
  const column = container.querySelector(`[data-day="${TODAY}"]`);
  const split = (value: string | null | undefined) => (value ? value.split("|") : []);
  return {
    lists: split(column?.getAttribute("data-lists")),
    labels: split(column?.getAttribute("data-labels"))
  };
}

/** The List-label reads Planner sent, by List. */
function listLabelReads(): string[] {
  return requests
    .map(({ path }) => path)
    .filter((path) => path.startsWith("/api/task-system/lists/") && path.endsWith("/labels"))
    .map((path) => path.split("/")[4]!);
}

/** The replica takes its first List and label snapshots. */
async function syncCatalog() {
  server.entitySnapshots = catalogSnapshots();
  await act(async () => {
    await replica().sync();
  });
}

async function goOffline() {
  online = false;
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
  await act(async () => {
    await replica()
      .sync()
      .catch(() => undefined);
  });
  await until(() => expect(replica().getSnapshot().phase).toBe("offline"));
}

type Device = { databaseName: string; owner: string };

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
    databaseName: `planner-catalog-${crypto.randomUUID()}`,
    owner: `owner-${crypto.randomUUID()}`
  };
  injected.replicaOptions = options(databaseName, {
    ownerId: owner,
    initialTasks: seed(),
    fetch: (input: RequestInfo | URL, init?: RequestInit) =>
      syncFails
        ? Promise.resolve(new Response("Unavailable", { status: 503 }))
        : server.fetch(input, init),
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
  syncFails = false;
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
  notices = recordNotifications();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "https://app.uredan.test");
      const method = init?.method ?? "GET";
      const path = url.pathname;
      requests.push({ method, path, body: parseRequestBody(init) });
      if (!online) throw new TypeError("Failed to fetch");
      // As the server answers, a List it does not hold has no labels to read.
      if (path.startsWith("/api/task-system/lists/") && path.endsWith("/labels")) {
        const listId = path.split("/")[4];
        if (listId !== fixtureIds.list && listId !== fixtureIds.otherList) {
          return new Response(JSON.stringify({ error: "The List was not found." }), {
            status: 404,
            headers: { "content-type": "application/json" }
          });
        }
      }
      if (path === `/api/task-system/lists/${fixtureIds.otherList}/labels`) {
        const archived = url.searchParams.get("archived") === "true";
        return jsonResponse({ labels: archived ? [] : [homeChoresRead] });
      }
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

/** Lets Planner's projected reads and effects run after a sync. */
async function settle() {
  for (let round = 0; round < 5; round += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
}

describe("Planner's List and label pickers from the replica (ADR 0055, B7)", () => {
  it("keep today's server reads while List and label edits do not save on this device", async () => {
    await mount(LIST_AND_LABEL_ENTITIES);
    await syncCatalog();
    expect(await replica().readProjectedEntities("list")).toHaveLength(3);
    expect(await replica().readProjectedEntities("label")).toHaveLength(6);
    await settle();
    expect(shown()).toEqual({
      lists: ["Work", "Home"],
      labels: ["Focus", "Errand", "Client", "Home chores"]
    });
  });

  it("show the replica's Lists and labels where they are newer than the server reads", async () => {
    await mount(LIST_AND_LABEL_EDITS);
    await syncCatalog();
    // Work and Client are newer in the replica; Home is newer in Planner's server read. Old is
    // archived, and its active label is not offered either.
    await until(() =>
      expect(shown()).toEqual({
        lists: ["Work (renamed)", "Home"],
        labels: ["Errand", "Focus", "Client (renamed)", "Home chores"]
      })
    );
    // No catalog notice. (The harness answers no quick-links save, so that notice always shows.)
    expect(
      notices.records
        .map(({ title }) => title)
        .filter((title) => /List|label|catalog|could not be loaded/i.test(title))
    ).toEqual([]);
  });

  it("show a List and labels created on this device offline, and read no labels of that List", async () => {
    await mount(LIST_AND_LABEL_EDITS);
    await syncCatalog();
    await until(() => expect(shown().lists).toEqual(["Work (renamed)", "Home"]));
    await goOffline();
    requests.length = 0;
    const context = { replica: replica(), online: false };
    const errandsId = crypto.randomUUID();
    await act(async () => {
      const results = [
        await createListCommand(context, {
          id: errandsId,
          name: "Errands",
          icon: null,
          colorToken: null,
          parentListId: null
        }),
        await createLabelCommand(context, {
          id: crypto.randomUUID(),
          listId: null,
          name: "Deep work",
          icon: null,
          colorToken: "teal"
        }),
        await createLabelCommand(context, {
          id: crypto.randomUUID(),
          listId: errandsId,
          name: "Shop",
          icon: null,
          colorToken: "teal"
        }),
        await setListArchivedCommand(context, fixtureIds.otherList, true)
      ];
      expect(results.map(({ route }) => route)).toEqual(["outbox", "outbox", "outbox", "outbox"]);
    });
    // The new List shows, the archived one leaves, and so does its label, Home chores.
    await until(() => expect(shown().lists).toEqual(["Work (renamed)", "Errands"]));
    await until(() =>
      expect(shown().labels.toSorted()).toEqual(
        ["Client (renamed)", "Deep work", "Errand", "Focus", "Shop"].toSorted()
      )
    );
    // Planner read Work's labels again for its new Lists, and never the queued List's.
    expect(listLabelReads()).toContain(fixtureIds.list);
    expect(listLabelReads()).not.toContain(errandsId);
  });

  describe("a List and a label archived on this device before Planner opens", () => {
    /**
     * A device whose earlier visit synced the catalog and saved Planner's server reads, then
     * archived Home and Errand offline: both changes are still queued, and its replica is closed.
     */
    async function archivedOnDevice(): Promise<Device> {
      const device = {
        databaseName: `planner-catalog-${crypto.randomUUID()}`,
        owner: `owner-${crypto.randomUUID()}`
      };
      server = new FakeTaskServer(seed(), { features: LIST_AND_LABEL_EDITS });
      let earlierOnline = true;
      const { createPlannerReplica } =
        await vi.importActual<typeof import("@/lib/planner-replica")>("@/lib/planner-replica");
      const earlier = createPlannerReplica(
        options(device.databaseName, {
          ownerId: device.owner,
          initialTasks: seed(),
          fetch: server.fetch,
          online: () => earlierOnline
        })
      );
      await earlier.initialize();
      await earlier.sync();
      server.entitySnapshots = catalogSnapshots();
      await earlier.sync();
      // The catalog Planner's online reads saved in that visit.
      await earlier.updateTaskMetadataCatalog({
        lists: fixtureLists,
        globalLabels: fixtureGlobalLabels,
        listLabels: [...fixtureListLabels, homeChoresRead]
      } as PlannerReplicaTaskMetadataCatalogUpdate);
      earlierOnline = false;
      const context = { replica: earlier, online: false };
      const results = [
        await setListArchivedCommand(context, fixtureIds.otherList, true),
        await setLabelArchivedCommand(context, fixtureIds.otherGlobalLabel, true)
      ];
      expect(results.map(({ route }) => route)).toEqual(["outbox", "outbox"]);
      earlier.close();
      return device;
    }

    /** Opens Planner on `device` and lets its reads and the replica's start settle. */
    async function reopen(device: Device) {
      await renderPlanner(undefined, device);
      await act(async () => {
        await replicaReaches(
          replica(),
          (snapshot) => snapshot.initialized || !!snapshot.storageError
        );
      });
      expect(queuedKinds()).toEqual(["list-set-archived", "label-set-archived"]);
      await until(() =>
        expect(requests.some(({ path }) => path === "/api/task-system/lists")).toBe(true)
      );
      await settle();
    }

    function queuedKinds(): string[] {
      return replica()
        .getSnapshot()
        .queuedChanges.map(({ mutation }) => (mutation as { kind: string }).kind);
    }

    const stillOffered = {
      lists: ["Work (renamed)"],
      labels: ["Focus", "Client (renamed)"]
    };

    it("are not offered when Planner opens online with sync failing", async () => {
      const device = await archivedOnDevice();
      syncFails = true;

      await reopen(device);

      // Planner's server reads still list Home, Errand, and Home's label; the queued archives
      // hide them.
      expect(listLabelReads()).toContain(fixtureIds.list);
      expect(shown()).toEqual(stillOffered);
    });

    it("are not offered when Planner opens offline from its saved catalog", async () => {
      const device = await archivedOnDevice();
      online = false;

      await reopen(device);

      expect(replica().getSnapshot().phase).toBe("offline");
      expect(shown()).toEqual(stillOffered);
    });
  });
});
