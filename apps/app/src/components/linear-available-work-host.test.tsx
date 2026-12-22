// @vitest-environment happy-dom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { notifications } from "@uredan/ui";
import { setImmediate as yieldEventLoop } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import {
  linearAvailableFixture,
  linearAvailableIds as f
} from "../../test-fixtures/linear-available";
import { taskSourceUnlinks } from "@/lib/task-source-unlink-runtime";
import {
  taskIntegrationSourceDetachV2ClientInputSchema,
  type TaskIntegrationSourceDetachV2Intent
} from "@/lib/task-integration-source-detach-client";
import type { LinearCaptureRequest } from "@/lib/linear-available-work-client";
import type { LinearTaskIntegrationSource } from "@/lib/task-integration-sources-client";
import { linearTaskSourceFixture } from "../../test-fixtures/linear-task-sources";
import { LINEAR_WORK_DRAG_TYPE } from "@/hooks/use-linear-work-drag";
import type { PlannerTask } from "@/lib/planner";
import type { TasksClientProps } from "./tasks/task-library-core";
import { PlannerClient } from "./planner-client";
import { TasksClient } from "./tasks-client";

// Each case mounts a whole page over IndexedDB; a loaded runner needs the headroom. A case that
// times out keeps running and leaves its `act` open, which fails every later case in this file.
vi.setConfig({ testTimeout: 180_000, hookTimeout: 60_000 });

// Keep both product hosts, source hooks, transport parsers, tabs and panel real.
// Only surrounding navigation/theme are fixtures. The offline replica initializes
// in its normal mock mode against a fresh IndexedDB factory for each case.
vi.mock("@/lib/planner-replica", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/planner-replica")>();
  return {
    ...actual,
    createPlannerReplica(input: Parameters<typeof actual.createPlannerReplica>[0]) {
      return actual.createPlannerReplica({
        ...input,
        databaseName: `linear-host-${crypto.randomUUID()}`,
        indexedDB: globalThis.indexedDB,
        IDBKeyRange
      });
    }
  };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() })
}));
vi.mock("@/components/authenticated-product-shell", () => ({
  AUTHENTICATED_PRODUCT_IDENTITY_ID: "synthetic-product-identity",
  ProductShellActions: ({ children }: { children: ReactNode }) => children,
  ProductShellCenter: ({ children }: { children: ReactNode }) => children,
  useProductShellAccount: () => undefined,
  useProductShellQuickAdd: () => undefined,
  useAuthenticatedProductShell: () => ({
    braindumpCollapsed: false,
    mobilePlannerView: "braindump",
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

const owner = "b0000000-0000-4000-8000-000000000001";
const githubId = "c0000000-0000-4000-8000-000000000001";
const today = "2026-10-09";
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
  facets: {
    organizations: ["synthetic"],
    repositories: [{ owner: "synthetic", name: "planner", sourceContainer: "synthetic/planner" }]
  }
};
type Host = "planner" | "tasks";
let root: Root;
let container: HTMLDivElement;
let requests: { url: URL; init?: RequestInit }[];
let captures: LinearCaptureRequest[];
let detaches: TaskIntegrationSourceDetachV2Intent[];
let available: ReturnType<typeof linearAvailableFixture>;
let outcome: "created" | "already_linked" | "unknown";
let canonical: PlannerTask[];
let canonicalReads: number;
let canonicalReadFailure: boolean;
let notices: MockInstance<typeof notifications.action>;
let trashed: boolean;
let browseFailure: boolean;
let linearEnabled: boolean;
let writable: boolean;
let view: TasksClientProps["initialView"];
let finePointer: boolean;
let retainedSources: LinearTaskIntegrationSource[];

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" }
  });
function createdTask(): PlannerTask {
  const destination = captures.at(-1)?.destination;
  return {
    id: f.task,
    title: "Canonical captured task",
    priority: "none",
    completed: false,
    plannedDate: destination?.kind === "planner_date" ? destination.plannedDate : null,
    backlogWeekStart: destination?.kind === "weekly_backlog" ? destination.backlogWeekStart : null,
    sortKey: 1024,
    rolloverCount: 0,
    version: 1,
    ...(trashed ? { trashed: true } : {})
  };
}
function wireTask(task: PlannerTask) {
  return {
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
    labels: [],
    ...(task.trashed ? { deletedAt: "2026-10-09T04:00:00Z" } : {})
  };
}
async function render(host: Host) {
  const common = {
    initialTasks: canonical,
    mode: "live" as const,
    workSourcesEnabled: true,
    linearWorkSourcesEnabled: linearEnabled,
    entitlement: { state: "active" as const, canWrite: writable, writeEndsAt: null },
    user: {
      id: owner,
      name: "Synthetic owner",
      email: "owner@example.test",
      timeZone: "Europe/Zagreb"
    }
  };
  await act(async () =>
    root.render(
      host === "planner" ? (
        <PlannerClient
          {...common}
          initialStartDate="2026-10-05"
          initialToday={today}
          initialSelectedDate={today}
          initialMobileView="braindump"
          offlineEnabled={false}
          offlineAccessEndsAt="2099-01-01T00:00:00Z"
        />
      ) : (
        <TasksClient
          {...common}
          initialView={view}
          today={today}
          timeZone="Europe/Zagreb"
          offlineReplicaOwnerId={owner}
        />
      )
    )
  );
}
async function settle(assertion: () => void) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(25);
      // Streams and IndexedDB complete on native event-loop turns, independently
      // of the presentation debounce clock controlled by this test.
      await yieldEventLoop();
    });
    try {
      assertion();
      return;
    } catch (error) {
      if (attempt === 99) throw error;
    }
  }
}
function tab(provider: string) {
  return container.querySelector<HTMLButtonElement>(`[data-work-source-tab="${provider}"]`);
}
async function select(provider: string) {
  expect(tab(provider)).not.toBeNull();
  await act(async () => tab(provider)!.click());
}
function panel(host: Host) {
  return container.querySelector<HTMLElement>(`#${host}-linear-available-work`)!;
}
function buttonWithin(element: Element, label: string) {
  const button = [...element.querySelectorAll<HTMLButtonElement>("button")].find(
    (button) => button.textContent?.trim() === label
  );
  expect(button, `Button ${label}`).toBeDefined();
  return button!;
}
function add(host: Host, id = f.issue) {
  const row = panel(host).querySelector<HTMLElement>(`[data-available-work-item="${id}"]`)!;
  expect(row).not.toBeNull();
  return buttonWithin(row, "Add");
}
async function mount(host: Host) {
  await render(host);
  await settle(() => expect(tab("linear"), container.textContent ?? "Host text").not.toBeNull());
  await select("linear");
  await settle(() =>
    expect(panel(host)?.querySelector(`[data-available-work-item="${f.issue}"]`)).not.toBeNull()
  );
}

async function startDrag(host: Host, id = f.issue, pointerType = "mouse") {
  const row = panel(host).querySelector<HTMLElement>(`[data-available-work-item="${id}"]`)!;
  expect(row).not.toBeNull();
  const transfer = new DataTransfer();
  const event = new DragEvent("dragstart", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: transfer });
  await act(async () => {
    row.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType }));
    row.dispatchEvent(event);
  });
  return { transfer, event };
}
async function dragEvent(target: HTMLElement, transfer: DataTransfer, type = "drop") {
  const event = new DragEvent(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: transfer });
  await act(async () => target.dispatchEvent(event));
  return event;
}
function dragTarget(host: Host) {
  const target = container.querySelector<HTMLElement>(
    host === "planner" ? `[data-work-source-drop-group="${today}"]` : "[data-work-source-drop-view]"
  );
  expect(target).not.toBeNull();
  return target!;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // DOM tests exercise the components' unvirtualized fallback. Viewport geometry
  // and actual observer behavior are verified by Storybook/browser regression gates.
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  finePointer = false;
  vi.spyOn(window, "matchMedia").mockImplementation((media) => ({
    matches: finePointer && media.includes("pointer: fine"),
    media,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: () => true
  }));
  // Positive rectangles expose real host destination markers to this DOM test.
  // Browser verification separately exercises actual layout and native gestures.
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (this: Element) {
    const rectangle = this.closest('[hidden], [aria-hidden="true"]')
      ? new DOMRect(0, 0, 0, 0)
      : new DOMRect(0, 0, 100, 100);
    return Object.assign([rectangle], { item: () => rectangle });
  });
  window.localStorage.clear();
  window.history.replaceState({}, "", "/tasks/all");
  requests = [];
  captures = [];
  detaches = [];
  taskSourceUnlinks.activateOwner(null);
  canonical = [];
  canonicalReads = 0;
  canonicalReadFailure = false;
  retainedSources = [];
  notices = vi.spyOn(notifications, "action").mockReturnValue(1);
  available = linearAvailableFixture();
  outcome = "created";
  trashed = false;
  browseFailure = false;
  linearEnabled = true;
  writable = true;
  view = "all";
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "https://app.uredan.test");
      requests.push({ url, init });
      if (url.pathname === "/api/work-sources/available/v2") return json(githubPage);
      if (url.pathname === "/api/work-sources/available/v3") {
        if (browseFailure) return json({}, 503);
        const kind = url.searchParams.get("itemKind");
        return json({
          ...available,
          items: available.items.filter((item) => !kind || item.itemKind === kind),
          ...(url.searchParams.has("cursor") ? { nextCursor: null } : {})
        });
      }
      if (url.pathname === "/api/work-sources/items/v2/task") {
        const request = JSON.parse(String(init?.body)) as LinearCaptureRequest;
        captures.push(request);
        if (outcome === "unknown") return json({}, 503);
        const itemId =
          request.captureHandle === linearAvailableFixture().items[1]!.captureHandle
            ? f.project
            : f.issue;
        if (outcome === "created") canonical = [createdTask()];
        return json(
          {
            provider: "linear",
            itemId,
            taskId: f.task,
            linkId: f.link,
            result: outcome,
            requestedDestination: request.destination
          },
          outcome === "created" ? 201 : 200
        );
      }
      if (url.pathname === `/api/task-system/tasks/${f.task}`) {
        canonicalReads += 1;
        if (canonicalReadFailure) return json({}, 503);
        return json({ task: wireTask(canonical.find(({ id }) => id === f.task) ?? createdTask()) });
      }
      if (url.pathname === `/api/task-system/tasks/${f.task}/external-source/v2`) {
        if (init?.method === "DELETE") {
          const intent = taskIntegrationSourceDetachV2ClientInputSchema.parse({
            taskId: f.task,
            ...JSON.parse(String(init.body))
          });
          detaches.push(intent);
          retainedSources = retainedSources.filter(({ linkId }) => linkId !== intent.linkId);
          canonical = canonical.map((task) => ({ ...task, version: (task.version ?? 1) + 1 }));
          return json({ taskId: f.task, linkId: intent.linkId, detached: true });
        }
        return json({ taskId: f.task, sources: retainedSources });
      }
      if (url.pathname === "/api/task-attachments") return json({ attachments: [] });
      if (url.pathname === `/api/task-system/tasks/${f.task}/checklist-tasks`)
        return json({ items: [], taskVersion: 1 });
      if (url.pathname === `/api/task-system/tasks/${f.task}/reminder`)
        return json({ reminder: null });
      if (url.pathname === "/api/task-system/recurrence")
        return json({ series: null, futureDates: [] });
      if (url.pathname === "/api/integrations/gmail/accounts")
        return json({
          enabled: false,
          available: false,
          readOnly: !writable,
          captureEnabled: false,
          draftRolloutEnabled: false,
          accounts: []
        });
      if (url.pathname === "/api/task-system/tasks")
        return json({ tasks: canonical.map(wireTask), total: canonical.length, nextCursor: null });
      if (url.pathname === "/api/tasks") return json({ tasks: canonical, nextCursor: null });
      if (url.pathname === "/api/task-system/lists") return json({ lists: [] });
      if (url.pathname === "/api/task-system/labels") return json({ labels: [] });
      if (url.pathname === "/api/task-system/saved-views") return json({ views: [] });
      if (url.pathname === "/api/task-system/statuses/tasks") return json({ selections: [] });
      if (url.pathname === "/api/preferences/daily-capacity")
        return json({ dailyCapacityMinutes: 360 });
      if (url.pathname === "/api/daily-planning") return json({ session: null });
      if (url.pathname === "/api/preferences/planner-quick-links") return json({}, 404);
      throw new Error(`Unexpected host request: ${url.pathname}`);
    })
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  taskSourceUnlinks.activateOwner(null);
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe.each<Host>(["planner", "tasks"])("Linear Available work in %s", (host) => {
  it("captures a native drop into the actual writable host once, without pickup or hover writes", async () => {
    finePointer = true;
    await mount(host);
    await settle(() => expect(dragTarget(host)).not.toBeNull());
    const { transfer } = await startDrag(host);
    expect(transfer.getData(LINEAR_WORK_DRAG_TYPE)).not.toBe("");
    expect(transfer.getData(LINEAR_WORK_DRAG_TYPE)).not.toContain("synthetic.issue.handle");
    expect(tab("braindump")?.dataset.workSourceDropDestination).toBe("braindump");
    expect(captures).toEqual([]);
    const target = dragTarget(host);
    expect((await dragEvent(target, transfer, "dragover")).defaultPrevented).toBe(true);
    expect(captures).toEqual([]);
    expect(target.dataset.dropTarget ?? target.dataset.workSourceDropTarget).toBe("true");
    expect((await dragEvent(target, transfer)).defaultPrevented).toBe(true);
    await settle(() => expect(canonicalReads).toBe(1));
    expect(captures).toHaveLength(1);
    expect(captures[0]!.destination).toEqual(
      host === "planner" ? { kind: "planner_date", plannedDate: today } : { kind: "all_tasks" }
    );
    await dragEvent(target, transfer);
    expect(captures).toHaveLength(1);
    expect(tab("braindump")?.dataset.workSourceDropDestination).toBeUndefined();
  });
  it("uses the explicit Braindump tab without switching or unmounting Linear during hover", async () => {
    finePointer = true;
    await mount(host);
    const { transfer } = await startDrag(host, f.project);
    expect(transfer.getData(LINEAR_WORK_DRAG_TYPE)).not.toBe("");
    const target = tab("braindump")!;
    expect((await dragEvent(target, transfer, "dragover")).defaultPrevented).toBe(true);
    expect(target.dataset.workSourceDropTarget).toBe("true");
    expect(tab("linear")?.getAttribute("aria-selected")).toBe("true");
    expect(panel(host).querySelector(`[data-available-work-item="${f.project}"]`)).not.toBeNull();
    expect(captures).toEqual([]);
    await dragEvent(target, transfer);
    await settle(() => expect(canonicalReads).toBe(1));
    expect(captures).toHaveLength(1);
    expect(captures[0]!.destination).toEqual({ kind: "braindump" });
    expect(captures[0]!.captureHandle).toBe("synthetic.project.handle");
    expect(tab("linear")?.getAttribute("aria-selected")).toBe("true");
  });
  it("preserves the exact dropped destination and receipt after an uncertain result", async () => {
    finePointer = true;
    outcome = "unknown";
    await mount(host);
    const { transfer } = await startDrag(host);
    expect(transfer.getData(LINEAR_WORK_DRAG_TYPE)).not.toBe("");
    await dragEvent(tab("braindump")!, transfer);
    await settle(() => expect(panel(host).textContent).toContain("Retry capture"));
    expect(captures).toHaveLength(1);
    const original = captures[0];
    expect(original?.destination).toEqual({ kind: "braindump" });
    await act(async () => buttonWithin(panel(host), "Projects").click());
    await settle(() =>
      expect(buttonWithin(panel(host), "Projects").getAttribute("aria-selected")).toBe("true")
    );
    outcome = "already_linked";
    await act(async () => buttonWithin(panel(host), "Retry capture").click());
    await settle(() => expect(captures).toHaveLength(2));
    expect(captures[1]).toEqual(original);
    expect(canonicalReads).toBe(0);
  });
  it("clears a real host gesture on source switch and rejects its delayed drop", async () => {
    finePointer = true;
    await mount(host);
    const target = dragTarget(host);
    const { transfer } = await startDrag(host);
    expect(transfer.getData(LINEAR_WORK_DRAG_TYPE)).not.toBe("");
    await select("github");
    await dragEvent(target, transfer);
    expect(captures).toEqual([]);
    expect(tab("braindump")?.dataset.workSourceDropDestination).toBeUndefined();
    expect(tab("github")?.getAttribute("aria-selected")).toBe("true");
  });
  it.each(["narrow", "touch", "read-only"])(
    "retains manual capture without enabling a %s drag",
    async (kind) => {
      finePointer = kind !== "narrow";
      writable = kind !== "read-only";
      await mount(host);
      const { transfer } = await startDrag(host, f.issue, kind === "touch" ? "touch" : "mouse");
      expect(transfer.getData(LINEAR_WORK_DRAG_TYPE)).toBe("");
      expect(captures).toEqual([]);
      expect(tab("braindump")?.dataset.workSourceDropDestination).toBeUndefined();
      expect(add(host).disabled).toBe(kind === "read-only");
    }
  );
  async function viewConfirmedTask() {
    const action = notices.mock.calls.at(-1)![1].action;
    expect(action.label).toBe("View task");
    await act(async () =>
      action.onClick({
        preventDefault: vi.fn(),
        currentTarget: tab("linear")!
      } as unknown as Parameters<typeof action.onClick>[0])
    );
  }
  it("releases only a confirmed captured association and requests canonical host refresh", async () => {
    retainedSources = [linearTaskSourceFixture()];
    await mount(host);
    await act(async () => add(host).click());
    await settle(() => expect(canonicalReads).toBe(1));
    await viewConfirmedTask();
    await settle(() =>
      expect(document.querySelector("[data-linear-source-unlink]")).not.toBeNull()
    );
    const readPath = host === "planner" ? "/api/tasks" : "/api/task-system/tasks";
    const readsBefore = requests.filter(
      ({ url, init }) => url.pathname === readPath && init?.method !== "POST"
    ).length;
    await act(async () => buttonWithin(document.body, "Unlink").click());
    await act(async () => buttonWithin(document.body, "Unlink task").click());
    expect(panel(host).querySelector(`[data-available-work-item="${f.issue}"]`)).toBeNull();
    expect(detaches).toEqual([]);
    await act(async () => vi.advanceTimersByTimeAsync(5_500));
    await settle(() => {
      expect(detaches).toHaveLength(1);
      expect(panel(host).querySelector(`[data-available-work-item="${f.issue}"]`)).not.toBeNull();
      expect(
        requests.filter(({ url, init }) => url.pathname === readPath && init?.method !== "POST")
          .length
      ).toBeGreaterThan(readsBefore);
      expect(document.querySelector("[data-task-integration-sources]")).toBeNull();
    });
    expect(canonical[0]?.version).toBe(2);
    expect(document.querySelector("[data-task-details-dialog]")?.textContent).toContain(
      "Canonical captured task"
    );
    expect(captures).toHaveLength(1);
  });
  it("Undo after closing details retains captured suppression and never changes canonical task version", async () => {
    retainedSources = [linearTaskSourceFixture()];
    await mount(host);
    await act(async () => add(host).click());
    await settle(() => expect(canonicalReads).toBe(1));
    await viewConfirmedTask();
    await settle(() =>
      expect(document.querySelector("[data-linear-source-unlink]")).not.toBeNull()
    );
    await act(async () => buttonWithin(document.body, "Unlink").click());
    await act(async () => buttonWithin(document.body, "Unlink task").click());
    const undo = notices.mock.calls.at(-1)![1].action;
    expect(undo.label).toBe("Undo");
    await act(async () =>
      document.querySelector<HTMLButtonElement>("[data-task-inspector-close]")!.click()
    );
    await act(async () => undo.onClick({ preventDefault: vi.fn() } as never));
    await act(async () => vi.advanceTimersByTimeAsync(6_000));
    expect(detaches).toEqual([]);
    expect(canonical[0]?.version).toBe(1);
    expect(panel(host).querySelector(`[data-available-work-item="${f.issue}"]`)).toBeNull();
    expect(document.querySelector("[data-task-details-dialog]")).toBeNull();
  });
  it("opens the confirmed task on request after switching source, without another capture", async () => {
    retainedSources = [linearTaskSourceFixture()];
    await mount(host);
    await act(async () => add(host).click());
    await settle(() => expect(canonicalReads).toBe(1));
    await select("github");
    await viewConfirmedTask();
    await settle(() =>
      expect(document.querySelector("[data-task-details-dialog]")?.textContent).toContain(
        "Canonical captured task"
      )
    );
    expect(captures).toHaveLength(1);
    expect(canonicalReads).toBeGreaterThanOrEqual(2);
    expect(tab("github")?.getAttribute("aria-selected")).toBe("true");
    await settle(() =>
      expect(document.querySelector('[aria-label="Linear sources"]')?.textContent).toContain(
        "owner@example.test · work@example.test"
      )
    );
    expect(document.querySelector('[aria-label="Linear sources"] a')?.getAttribute("href")).toBe(
      "https://linear.app/synthetic/issue/SYN-42"
    );
    expect(requests.filter(({ url }) => url.pathname.endsWith("/external-source/v2"))).toHaveLength(
      1
    );
    await act(async () =>
      document.querySelector<HTMLButtonElement>("[data-task-inspector-close]")!.click()
    );
    await settle(() => expect(document.querySelector("[data-task-details-dialog]")).toBeNull());
  });
  it("retries a failed canonical refresh by reading the confirmed task without recreating it", async () => {
    canonicalReadFailure = true;
    await mount(host);
    await act(async () => add(host).click());
    await settle(() =>
      expect(notices.mock.calls.at(-1)![1].description).toContain("Capture confirmed")
    );
    expect(panel(host).querySelector(`[data-available-work-item="${f.issue}"]`)).toBeNull();
    canonicalReadFailure = false;
    await viewConfirmedTask();
    await settle(() => expect(document.querySelector("[data-task-details-dialog]")).not.toBeNull());
    expect(captures).toHaveLength(1);
  });
  it("views an existing association without reapplying the requested destination", async () => {
    outcome = "already_linked";
    await mount(host);
    await act(async () => add(host).click());
    await settle(() => expect(notices).toHaveBeenCalled());
    expect(canonicalReads).toBe(0);
    await viewConfirmedTask();
    await settle(() => expect(document.querySelector("[data-task-details-dialog]")).not.toBeNull());
    expect(captures).toHaveLength(1);
    expect(canonical).toEqual([]);
    expect(
      requests
        .filter(
          ({ url, init }) =>
            init?.method &&
            init.method !== "GET" &&
            (url.pathname.startsWith("/api/task-system/") ||
              url.pathname.startsWith("/api/work-sources/")) &&
            url.pathname !== "/api/task-system/statuses/tasks"
        )
        .map(({ url, init }) => `${init!.method} ${url.pathname}`)
    ).toEqual(["POST /api/work-sources/items/v2/task"]);
  });
  it("keeps provider tabs, filters, paging and seen ledgers independent", async () => {
    await mount(host);
    expect(panel(host).textContent).toContain("Add creates one linked planning task.");
    await act(async () => buttonWithin(panel(host), "Projects").click());
    await settle(() =>
      expect(panel(host).querySelector(`[data-available-work-item="${f.issue}"]`)).toBeNull()
    );
    await settle(() =>
      expect(panel(host).querySelector(`[data-available-work-item="${f.project}"]`)).not.toBeNull()
    );
    await act(async () => buttonWithin(panel(host), "Load more").click());
    await settle(() =>
      expect(
        requests.some(
          ({ url }) =>
            url.pathname.endsWith("/v3") && url.searchParams.get("cursor") === "synthetic.cursor"
        )
      ).toBe(true)
    );
    const browseCount = requests.filter(({ url }) => url.pathname.endsWith("/v3")).length;
    await select("github");
    expect(container.querySelector(`[data-available-work-item="${githubId}"]`)).not.toBeNull();
    expect(
      [...container.querySelectorAll<HTMLInputElement>("input")].some((input) => input.value === "")
    ).toBe(true);
    await select("linear");
    expect(buttonWithin(panel(host), "Projects").getAttribute("aria-selected")).toBe("true");
    expect(panel(host).querySelector(`[data-available-work-item="${f.project}"]`)).not.toBeNull();
    expect(requests.filter(({ url }) => url.pathname.endsWith("/v3"))).toHaveLength(browseCount);
    const linearSeen = window.localStorage.getItem(`uredan:work-source-seen:v1:${owner}:linear`)!;
    expect(linearSeen).toContain(f.issue);
    expect(linearSeen).not.toContain(githubId);
    expect(linearSeen).not.toContain("synthetic.issue.handle");
  });
  it("keeps ordinary live task details readable with bounded section reads", async () => {
    canonical = [{ ...createdTask(), plannedDate: today }];
    await mount(host);
    await select("braindump");
    const detail = container.querySelector<HTMLButtonElement>(
      'button[aria-label="View details for Canonical captured task"]'
    );
    expect(detail, container.textContent ?? "Host content").not.toBeNull();
    await act(async () => detail!.click());
    await settle(() => expect(document.querySelector("[data-task-details-dialog]")).not.toBeNull());
    await settle(() =>
      expect(requests.filter(({ url }) => url.pathname.endsWith("/checklist-tasks"))).toHaveLength(
        1
      )
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
      await yieldEventLoop();
    });
    expect(requests.filter(({ url }) => url.pathname.endsWith("/checklist-tasks"))).toHaveLength(1);
    expect(captures).toEqual([]);
    expect(document.querySelector("[data-task-integration-sources]")).toBeNull();
    expect(requests.filter(({ url }) => url.pathname.endsWith("/external-source/v2"))).toHaveLength(
      1
    );
  });
  it("uses the actual host destination and loads only a confirmed canonical task", async () => {
    await mount(host);
    await act(async () => add(host).click());
    await settle(() => expect(canonicalReads).toBe(1));
    expect(captures[0]!.destination).toEqual(
      host === "planner" ? { kind: "planner_date", plannedDate: today } : { kind: "all_tasks" }
    );
    await settle(() =>
      expect(container.textContent).toContain("Added Canonical captured task from Linear to ")
    );
    expect(panel(host).querySelector(`[data-available-work-item="${f.issue}"]`)).toBeNull();
    await settle(() =>
      expect(
        container.querySelector(`[data-task-library-task="${f.task}"]`) ??
          container.querySelector('[data-slot="planner-task-row"]'),
        container.textContent ?? "Host text"
      ).not.toBeNull()
    );
  });
  it("does not load, move, insert or restore an existing linked task", async () => {
    outcome = "already_linked";
    await mount(host);
    await act(async () => add(host).click());
    await settle(() => expect(container.textContent).toContain("already linked to a Uredan task"));
    expect(canonicalReads).toBe(0);
    expect(canonical).toEqual([]);
    expect(captures).toHaveLength(1);
    expect(panel(host).querySelector(`[data-available-work-item="${f.issue}"]`)).toBeNull();
  });
  it("captures a project as exactly one task without child or List creation", async () => {
    await mount(host);
    await act(async () => add(host, f.project).click());
    await settle(() => expect(canonicalReads).toBe(1));
    expect(captures).toHaveLength(1);
    expect(captures[0]!.captureHandle).toBe(linearAvailableFixture().items[1]!.captureHandle);
    expect(Object.keys(captures[0]!).sort()).toEqual([
      "captureHandle",
      "destination",
      "idempotencyKey",
      "provider"
    ]);
    // Bulk status reads and preference synchronization are normal host traffic.
    // Capture may issue only its one canonical write, with no task/List import.
    const captureWrites = requests.filter(
      ({ url, init }) =>
        init?.method === "POST" && url.pathname === "/api/work-sources/items/v2/task"
    );
    expect(captureWrites).toHaveLength(1);
    expect(
      requests.filter(
        ({ url, init }) =>
          init?.method === "POST" &&
          /^\/api\/task-system\/(?:tasks|lists)(?:\/|$)/.test(url.pathname)
      )
    ).toEqual([]);
    expect(panel(host).querySelector(`[data-available-work-item="${f.project}"]`)).toBeNull();
  });
  it("does not reinsert a captured task that was moved to Trash before recovery", async () => {
    trashed = true;
    await mount(host);
    await act(async () => add(host).click());
    await settle(() => expect(container.textContent).toContain("The linked task is in Trash."));
    expect(canonicalReads).toBe(1);
    expect(container.querySelector(`[data-task-library-task="${f.task}"]`)).toBeNull();
    expect(container.querySelector('[data-slot="planner-task-row"]')).toBeNull();
    expect(
      requests.filter(
        ({ url, init }) =>
          /^\/api\/task-system\/tasks(?:\/|$)/.test(url.pathname) &&
          ["POST", "PATCH", "PUT", "DELETE"].includes(init?.method ?? "GET")
      )
    ).toEqual([]);
  });
  it("keeps an uncertain capture recoverable after filtering and source loss", async () => {
    outcome = "unknown";
    await mount(host);
    await act(async () => add(host).click());
    await settle(() => expect(panel(host).textContent).toContain("Retry capture"));
    const original = captures[0];
    available = { ...available, items: [], sourcesConfigured: false };
    await act(async () => buttonWithin(panel(host), "Projects").click());
    await settle(() =>
      expect(panel(host).querySelector('section[aria-label="Capture status"]')).not.toBeNull()
    );
    expect(tab("linear")).not.toBeNull();
    outcome = "already_linked";
    await act(async () => {
      const retry = buttonWithin(panel(host), "Retry capture");
      retry.focus();
      retry.click();
    });
    await settle(() => expect(captures).toHaveLength(2));
    expect(captures[1]).toEqual(original);
    expect(canonicalReads).toBe(0);
    await settle(() => expect(tab("linear")).toBeNull());
    expect(tab("braindump")?.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tab("braindump"));
  });
  it("keeps read-only source context and disables all capture controls", async () => {
    writable = false;
    await mount(host);
    expect(add(host).disabled).toBe(true);
    const destinationButton = panel(host).querySelector<HTMLButtonElement>(
      'button[aria-label^="Add to another destination for "]'
    );
    expect(destinationButton?.disabled).toBe(true);
    await act(async () => add(host).click());
    expect(captures).toEqual([]);
  });
  it("retains the configured tab and safe retry when browsing fails", async () => {
    await mount(host);
    browseFailure = true;
    await act(async () => buttonWithin(panel(host), "Projects").click());
    await settle(() => expect(panel(host).textContent).toContain("could not be loaded"));
    expect(tab("linear")?.getAttribute("aria-selected")).toBe("true");
    browseFailure = false;
    await act(async () => buttonWithin(panel(host), "Retry").click());
    await settle(() =>
      expect(panel(host).querySelector(`[data-available-work-item="${f.project}"]`)).not.toBeNull()
    );
  });
  it("does not read or expose Linear when its independent flag is disabled", async () => {
    linearEnabled = false;
    await render(host);
    await settle(() => expect(tab("github")).not.toBeNull());
    expect(tab("linear")).toBeNull();
    expect(requests.some(({ url }) => url.pathname.endsWith("/v3"))).toBe(false);
  });
});

it("shows and submits the actual Planner row anchor without inferring a display index", async () => {
  finePointer = true;
  const seed = {
    ...createdTask(),
    id: githubId,
    title: "Existing canonical row",
    plannedDate: today
  };
  canonical = [seed];
  await mount("planner");
  await settle(() =>
    expect(container.querySelector(`[data-task-id="${githubId}"]`)).not.toBeNull()
  );
  const row = container
    .querySelector<HTMLElement>(`[data-task-id="${githubId}"]`)!
    .closest<HTMLElement>('[data-slot="planner-task-row"]')!;
  const { transfer } = await startDrag("planner");
  expect(transfer.getData(LINEAR_WORK_DRAG_TYPE)).not.toBe("");
  await dragEvent(row, transfer, "dragover");
  expect(row.dataset.workSourceInsertion).toBe("true");
  expect(captures).toEqual([]);
  await dragEvent(row, transfer);
  await settle(() => expect(captures).toHaveLength(1));
  expect(captures[0]!.destination).toEqual({
    kind: "planner_date",
    plannedDate: today,
    beforeTaskId: githubId
  });
});

it("uses Tasks default ordering when dropped on an existing row", async () => {
  finePointer = true;
  canonical = [{ ...createdTask(), id: githubId, title: "Existing canonical row" }];
  await mount("tasks");
  await settle(() =>
    expect(container.querySelector(`[data-task-library-task="${githubId}"]`)).not.toBeNull()
  );
  const row = container.querySelector<HTMLElement>(`[data-task-library-task="${githubId}"]`)!;
  const { transfer } = await startDrag("tasks");
  expect(transfer.getData(LINEAR_WORK_DRAG_TYPE)).not.toBe("");
  await dragEvent(row, transfer, "dragover");
  expect(row.dataset.workSourceInsertion).toBeUndefined();
  await dragEvent(row, transfer);
  await settle(() => expect(captures).toHaveLength(1));
  expect(captures[0]!.destination).toEqual({ kind: "all_tasks" });
});

it("requires an explicit destination in an ambiguous Tasks view without a Braindump fallback", async () => {
  view = "upcoming";
  await mount("tasks");
  expect(add("tasks").disabled).toBe(true);
  expect(panel("tasks").textContent).toContain("Choose Add to… to select a destination");
  expect(
    panel("tasks").querySelector<HTMLButtonElement>(
      'button[aria-label^="Add to another destination for "]'
    )?.disabled
  ).toBe(false);
  await act(async () => add("tasks").click());
  expect(captures).toEqual([]);
  await act(async () =>
    panel("tasks")
      .querySelector<HTMLButtonElement>('button[aria-label^="Add to another destination for "]')!
      .click()
  );
  await settle(() =>
    expect(document.querySelector('[role="dialog"][aria-labelledby]')).not.toBeNull()
  );
  const picker = document.querySelector('[role="dialog"]')!;
  await act(async () => buttonWithin(picker, "Important").click());
  await settle(() => expect(captures).toHaveLength(1));
  expect(captures[0]!.destination).toEqual({ kind: "important" });
});
