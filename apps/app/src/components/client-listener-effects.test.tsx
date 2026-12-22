// @vitest-environment happy-dom

/**
 * Planner's and Tasks' effects that listen on the document or publish a notification. They read
 * objects that are new on every render, so an effect that depends on one runs after every render:
 * together with a state change that is how Planner re-rendered without end (React #185). These
 * cases check that a render on its own repeats none of that work, and that the handlers still act
 * on the latest state.
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import {
  NotificationToaster,
  notifications,
  type ActionNotificationOptions,
  type OfflineCaptureStatusProps
} from "@uredan/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AVAILABLE_WORK_DRAG_TYPE } from "@/hooks/use-available-work";
import type { UseOfflineQuickAddResult } from "@/hooks/use-offline-quick-add";
import type { PlannerTask } from "@/lib/planner";
import type { PlannerShellControls } from "./planner/planner-shell-controls";
import { PlannerClient } from "./planner-client";
import { TasksClient } from "./tasks-client";

// Each case mounts a whole page over IndexedDB; a loaded runner needs the headroom.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

type OfflineCaptures = Pick<UseOfflineQuickAddResult, "items" | "deleteCapture" | "undoDelete">;

const injected = vi.hoisted(() => ({
  /** Replaces the device's captures, as Planner's sync popover and Tasks' status list them. */
  captures: null as OfflineCaptures | null,
  captureStatus: null as OfflineCaptureStatusProps | null,
  shellControls: null as Parameters<typeof PlannerShellControls>[0] | null
}));

vi.mock("@/lib/planner-replica", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/planner-replica")>();
  return {
    ...actual,
    createPlannerReplica(input: Parameters<typeof actual.createPlannerReplica>[0]) {
      return actual.createPlannerReplica({
        ...input,
        databaseName: `listener-effects-${crypto.randomUUID()}`,
        indexedDB: globalThis.indexedDB,
        IDBKeyRange
      });
    }
  };
});
vi.mock("@/hooks/use-offline-quick-add", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/use-offline-quick-add")>();
  // Upload has its own coverage, and a case may end while one runs.
  const drain = async () => undefined;
  const startDrain = () => undefined;
  return {
    ...actual,
    // A new object on every render, as the real hook returns.
    useOfflineQuickAdd: (options: Parameters<typeof actual.useOfflineQuickAdd>[0]) => ({
      ...actual.useOfflineQuickAdd(options),
      drain,
      startDrain,
      ...injected.captures
    })
  };
});
vi.mock("@uredan/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@uredan/ui")>()),
  OfflineCaptureStatus: (props: OfflineCaptureStatusProps) => {
    injected.captureStatus = props;
    return null;
  }
}));
vi.mock("./planner/planner-shell-controls", () => ({
  PlannerShellControls: (props: Parameters<typeof PlannerShellControls>[0]) => {
    injected.shellControls = props;
    return null;
  }
}));
vi.mock("next/navigation", () => {
  const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() };
  return { useRouter: () => router };
});
vi.mock("@/components/authenticated-product-shell", () => {
  const shell = {
    braindumpCollapsed: false,
    mobilePlannerView: "planner",
    initializeMobilePlannerView: vi.fn(),
    focusBraindumpToggle: vi.fn(),
    setBraindumpCollapsed: vi.fn(),
    setMobileNavigationHidden: vi.fn(),
    setMobilePlannerView: vi.fn()
  };
  return {
    AUTHENTICATED_PRODUCT_IDENTITY_ID: "test-product-identity",
    ProductShellActions: ({ children }: { children: ReactNode }) => children,
    ProductShellCenter: ({ children }: { children: ReactNode }) => children,
    useProductShellAccount: () => undefined,
    useProductShellQuickAdd: () => undefined,
    useAuthenticatedProductShell: () => shell
  };
});
vi.mock("./theme-runtime", () => ({
  ThemePreferenceSync: () => null,
  useThemeRuntime: () => ({
    appearance: { colorMode: "system", visualTheme: "neutral" },
    phase: "day"
  })
}));

type Host = "planner" | "tasks";
const owner = "d0000000-0000-4000-8000-000000000001";
const githubId = "d0000000-0000-4000-8000-000000000002";
const today = "2026-10-09";
const task: PlannerTask = {
  id: "d0000000-0000-4000-8000-000000000003",
  title: "Focused task",
  priority: "none",
  completed: false,
  plannedDate: today,
  backlogWeekStart: null,
  sortKey: 1024,
  rolloverCount: 0,
  version: 1
};
const wireTask = {
  ...task,
  notes: null,
  plannedMinutes: null,
  plannedStartMinutes: null,
  completedAt: null,
  listId: null,
  organizationSortKey: null,
  dueDate: null,
  dueTime: null,
  createdAt: "2026-10-09T03:00:00Z",
  labels: []
};
const githubPage = {
  items: [
    {
      id: githubId,
      provider: "github",
      title: "Synthetic GitHub issue",
      itemKind: "issue",
      lifecycleState: "open",
      relationship: "assigned",
      repository: { owner: "synthetic", name: "planner", number: 42 },
      accountLabels: ["Synthetic account"],
      externalUrl: "https://github.com/synthetic/planner/issues/42",
      providerUpdatedAt: "2026-10-09T03:00:00Z",
      lastConfirmedAt: "2026-10-09T03:00:00Z",
      stale: false
    }
  ],
  nextCursor: null,
  sourcesConfigured: true,
  facets: { organizations: [], repositories: [] }
};

let root: Root;
let container: HTMLDivElement;
/** Destinations of the GitHub items the page added. */
let added: unknown[];
/** Requests that would change a task. */
let taskChanges: string[];
let releaseGithubItems: () => void;
let addedListeners: string[];

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" }
  });

async function render(host: Host, { canWrite = true } = {}) {
  const common = {
    initialTasks: [task],
    mode: "live" as const,
    workSourcesEnabled: true,
    entitlement: { state: "active" as const, canWrite, writeEndsAt: null },
    user: { id: owner, name: "Test owner", email: "owner@example.test", timeZone: "Europe/Zagreb" }
  };
  await act(async () =>
    root.render(
      host === "planner" ? (
        <PlannerClient
          {...common}
          initialStartDate="2026-10-05"
          initialToday={today}
          initialSelectedDate={today}
          offlineEnabled={false}
          offlineAccessEndsAt="2099-01-01T00:00:00Z"
        />
      ) : (
        <TasksClient
          {...common}
          initialView="all"
          today={today}
          timeZone="Europe/Zagreb"
          offlineReplicaOwnerId={owner}
          // Tasks lists device captures only in a session it can save them for.
          offlineReplicaSessionBinding={injected.captures ? "a".repeat(64) : undefined}
        />
      )
    )
  );
}

/**
 * Waits inside `act`, so the state changes of answered requests are flushed as they happen. With
 * fake timers, each step moves them on instead.
 */
async function until(assertion: () => void) {
  const deadline = Date.now() + 10_000;
  for (;;) {
    await act(async () => {
      if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(10);
      else await new Promise((resolve) => setTimeout(resolve, 10));
    });
    try {
      assertion();
      return;
    } catch (error) {
      if (Date.now() > deadline) throw error;
    }
  }
}

function taskTrigger() {
  return container.querySelector<HTMLElement>(
    `[data-slot="context-menu-trigger"][data-task-selection-id="${task.id}"]`
  );
}

function dropTarget(host: Host) {
  return container.querySelector<HTMLElement>(
    host === "planner" ? `[data-task-group="${today}"]` : "[data-task-library-group]"
  );
}

async function mount(host: Host) {
  await render(host);
  await until(() => {
    expect(taskTrigger()).not.toBeNull();
    expect(dropTarget(host)).not.toBeNull();
  });
}

/** Loads the GitHub items, which a mounted page asks for after its listeners are added. */
async function loadGithubItems() {
  releaseGithubItems();
  await until(() =>
    expect(container.querySelector('[data-work-source-tab="github"]')).not.toBeNull()
  );
}

async function dragEvent(type: "dragover" | "drop", target: HTMLElement) {
  const transfer = new DataTransfer();
  transfer.setData(AVAILABLE_WORK_DRAG_TYPE, githubId);
  const event = new DragEvent(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: transfer });
  await act(async () => target.dispatchEvent(event));
  return event;
}

async function press(key: string) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  await act(async () => taskTrigger()!.dispatchEvent(event));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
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
  window.history.replaceState({}, "", "/tasks/all");
  injected.captures = null;
  injected.captureStatus = null;
  injected.shellControls = null;
  added = [];
  taskChanges = [];
  const githubItems = new Promise<void>((resolve) => {
    releaseGithubItems = resolve;
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const { pathname } = new URL(String(input), "https://app.uredan.test");
      const method = init?.method ?? "GET";
      if (pathname === "/api/work-sources/available/v2") {
        await githubItems;
        return json(githubPage);
      }
      if (pathname === `/api/work-sources/items/${githubId}/task`) {
        added.push(JSON.parse(String(init?.body)).destination);
        return json({ taskId: task.id, result: "created" }, 201);
      }
      // Tasks reads statuses with a POST; every other write to these paths changes a task.
      if (method !== "GET" && /\/(tasks|sync)\b/.test(pathname) && !pathname.includes("/statuses/"))
        taskChanges.push(`${method} ${pathname}`);
      if (pathname === `/api/task-system/tasks/${task.id}`) return json({ task: wireTask });
      if (pathname === "/api/task-system/tasks")
        return json({ tasks: [wireTask], total: 1, nextCursor: null });
      if (pathname === "/api/tasks") return json({ tasks: [task], nextCursor: null });
      if (pathname === "/api/task-system/lists") return json({ lists: [] });
      if (pathname === "/api/task-system/labels") return json({ labels: [] });
      if (pathname === "/api/task-system/saved-views") return json({ views: [] });
      if (pathname === "/api/preferences/daily-capacity")
        return json({ dailyCapacityMinutes: 360 });
      if (pathname === "/api/daily-planning") return json({ session: null });
      return json({}, 404);
    })
  );
  addedListeners = [];
  const addEventListener = document.addEventListener.bind(document);
  vi.spyOn(document, "addEventListener").mockImplementation(((
    type: string,
    listener: EventListener,
    options?: AddEventListenerOptions
  ) => {
    addedListeners.push(type);
    addEventListener(type, listener, options);
  }) as typeof document.addEventListener);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe.each<Host>(["planner", "tasks"])("document listeners in %s", (host) => {
  it("adds no listener when it only renders again", async () => {
    await mount(host);
    await loadGithubItems();
    expect(addedListeners).toEqual(expect.arrayContaining(["dragover", "drop", "keydown"]));
    addedListeners = [];
    await render(host);
    await render(host);

    expect(addedListeners).toEqual([]);
  });

  it("adds a dropped GitHub item that loaded after the listeners, to the day or view it is on", async () => {
    await mount(host);
    // Nothing is loaded yet, so there is no item to add.
    await dragEvent("drop", dropTarget(host)!);
    expect(added).toEqual([]);
    await loadGithubItems();

    expect((await dragEvent("dragover", dropTarget(host)!)).defaultPrevented).toBe(true);
    expect((await dragEvent("drop", dropTarget(host)!)).defaultPrevented).toBe(true);
    await until(() => expect(added).toHaveLength(1));
    expect(added).toEqual([
      host === "planner" ? { kind: "planner_date", plannedDate: today } : { kind: "all_tasks" }
    ]);
  });

  it("takes no drop and no task shortcut once access becomes read-only", async () => {
    await mount(host);
    await loadGithubItems();
    await render(host, { canWrite: false });

    expect((await dragEvent("dragover", dropTarget(host)!)).defaultPrevented).toBe(false);
    await dragEvent("drop", dropTarget(host)!);
    await press("e");
    expect(container.textContent).toContain(
      host === "planner"
        ? "Task changes are unavailable in read-only mode."
        : "Task changes are currently unavailable."
    );
    expect(added).toEqual([]);
    expect(taskChanges).toEqual([]);
    expect(container.textContent).not.toContain("marked complete");
  });

  it("applies a task shortcut after it renders again", async () => {
    await mount(host);
    await render(host);
    await press("e");

    // Planner sends the change here; Tasks saves it in this device's replica.
    await until(() => {
      if (host === "planner")
        expect(taskChanges).toEqual([`PATCH /api/task-system/tasks/${task.id}`]);
      else expect(container.textContent).toContain(`${task.title} marked complete.`);
    });
  });
});

const capture = (id: string, title: string): OfflineCaptures["items"][number] => ({
  id,
  mutationId: id,
  title,
  createdAt: "2026-10-09T03:00:00Z",
  attempts: 0,
  status: "waiting",
  attentionReason: null
});

async function deleteCapture(host: Host, id: string) {
  await act(async () => {
    if (host === "planner") injected.shellControls!.onDeleteOfflineItem(id);
    else injected.captureStatus!.onDelete!(id);
  });
}

describe("Planner's Undo for a capture deleted from this device", () => {
  it("notifies once for each deleted capture, and Undo restores the last one", async () => {
    const undoDelete = vi.fn(async () => undefined);
    injected.captures = {
      items: [capture("capture-1", "Order badges"), capture("capture-2", "Call the caterer")],
      deleteCapture: vi.fn(async () => undefined),
      undoDelete
    };
    const published: ActionNotificationOptions[] = [];
    vi.spyOn(notifications, "action").mockImplementation((_message, options) => {
      if (options.id === "planner-offline-delete-undo") published.push(options);
      return options.id ?? 0;
    });
    const dismiss = vi.spyOn(notifications, "dismiss");
    const dismissals = () =>
      dismiss.mock.calls.filter(([id]) => id === "planner-offline-delete-undo").length;
    await mount("planner");

    // Nothing was deleted, so a render has no notification to dismiss again.
    const mounted = dismissals();
    await render("planner");
    expect(dismissals()).toBe(mounted);

    await deleteCapture("planner", "capture-1");
    expect(published).toHaveLength(1);
    // Publishing again would bring back a notification that already closed.
    await render("planner");
    expect(published).toHaveLength(1);

    await deleteCapture("planner", "capture-2");
    expect(published).toHaveLength(2);
    await render("planner");
    await act(async () => published.at(-1)!.action.onClick({} as never));
    expect(undoDelete.mock.calls).toEqual([["capture-2"]]);
    expect(published).toHaveLength(2);
    // The click closes the notification, and so does the restored capture.
    expect(dismissals()).toBe(mounted + 2);
  });
});

describe.each<Host>(["planner", "tasks"])("Undo of a deleted capture in %s", (host) => {
  let toasterRoot: Root;
  let toasterContainer: HTMLDivElement;

  beforeEach(async () => {
    // Sonner starts a removal timer on the click and another when the dismissal arrives, and clears
    // neither. The first takes the notice off the page, so another can still be waiting when the
    // case ends, and would set state after the DOM is torn down. Fake timers end with the case.
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"]
    });
    toasterContainer = document.createElement("div");
    document.body.append(toasterContainer);
    toasterRoot = createRoot(toasterContainer);
    await act(async () => toasterRoot.render(<NotificationToaster />));
  });

  afterEach(async () => {
    notifications.dismiss();
    await act(async () => toasterRoot.unmount());
    toasterContainer.remove();
    vi.useRealTimers();
  });

  /** The Undo buttons on screen, without a notice that is on its way out. */
  const undoButtons = () =>
    [
      ...toasterContainer.querySelectorAll<HTMLButtonElement>(
        '[data-sonner-toast][data-removed="false"] [data-action]'
      )
    ].filter((button) => button.closest("li")?.textContent?.includes("Deleted “Order badges”"));

  /** Deletes a capture, and waits for the notification that offers Undo. */
  async function deleteWithUndo(undoDelete: OfflineCaptures["undoDelete"]) {
    injected.captures = {
      items: [capture("capture-1", "Order badges")],
      deleteCapture: vi.fn(async () => undefined),
      undoDelete
    };
    const action = vi.spyOn(notifications, "action");
    await render(host);
    await until(() => expect(injected.shellControls ?? injected.captureStatus).not.toBeNull());
    await deleteCapture(host, "capture-1");
    await until(() => expect(undoButtons()).toHaveLength(1));
    return action;
  }

  it("brings the notice back once after it fails, and the next Undo restores the capture", async () => {
    const undoDelete = vi
      .fn<(itemId: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error("Device storage is unavailable."))
      .mockResolvedValue(undefined);
    const action = await deleteWithUndo(undoDelete);

    const first = undoButtons()[0]!;
    await act(async () => first.click());
    // The notice that was clicked is gone, and another took its place.
    await until(() => {
      expect(first.isConnected).toBe(false);
      expect(undoButtons()).toHaveLength(1);
    });
    expect(undoDelete).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain("Device storage is unavailable.");
    await render(host);
    expect(action).toHaveBeenCalledTimes(2);

    await act(async () => undoButtons()[0]!.click());
    await until(() => {
      expect(undoButtons()).toEqual([]);
      expect(document.body.textContent).not.toContain("Device storage is unavailable.");
    });
    expect(undoDelete.mock.calls).toEqual([["capture-1"], ["capture-1"]]);
    await render(host);
    expect(action).toHaveBeenCalledTimes(2);
  });

  it("does not bring the notice back when a double-click restored the capture already", async () => {
    const undoDelete = vi
      .fn<(itemId: string) => Promise<void>>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValue(new Error("There is no deletion to undo."));
    const action = await deleteWithUndo(undoDelete);

    const button = undoButtons()[0]!;
    // The button is still on screen for the second click, while the notice closes.
    await act(async () => {
      button.click();
      button.click();
    });
    await until(() => expect(button.isConnected).toBe(false));
    await render(host);
    expect(undoButtons()).toEqual([]);
    expect(action).toHaveBeenCalledTimes(1);
  });
});
