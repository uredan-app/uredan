// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { TaskChecklistProps } from "@uredan/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlannerTask } from "@/lib/planner";
import type { SyncFeatures } from "@/lib/planner-sync-protocol";
import type { ChecklistCommandReplica } from "@/lib/task-commands/checklist";
import { TaskCommandNeedsConnectionError } from "@/lib/task-commands/context";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const controls = vi.hoisted(() => ({
  checklist: null as TaskChecklistProps | null,
  /** Renders the real checklist, for its focus and announcements. */
  real: false
}));
const commands = vi.hoisted(() => ({
  add: vi.fn(),
  reorder: vi.fn(),
  remove: vi.fn(),
  restore: vi.fn(),
  undo: vi.fn()
}));

// The checklist primitive has its own stories; most tests read its props and drive its callbacks.
vi.mock("@uredan/ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@uredan/ui")>();
  const { createElement } = await import("react");
  return {
    ...actual,
    TaskChecklist: (props: TaskChecklistProps) => {
      controls.checklist = props;
      return controls.real ? createElement(actual.TaskChecklist, props) : null;
    }
  };
});

// The commands have their own replica tests; the real `checklistItemsSaveLocally` decides the mode.
vi.mock("@/lib/task-commands/checklist", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/task-commands/checklist")>();
  return {
    ...actual,
    addChecklistItemsCommand: commands.add,
    reorderChecklistItemCommand: commands.reorder,
    removeChecklistItemCommand: commands.remove,
    restoreChecklistItemCommand: commands.restore,
    undoChecklistRemoveCommand: commands.undo
  };
});

import { TaskAdvancedProperties } from "./task-advanced-properties";

/**
 * The details panel's checklist (ADR 0034, 2026-11-08 amendment): while the server advertises
 * every checklist item kind and the replica holds the task, it reads the replica and saves add,
 * reorder, delete, and Undo there; otherwise it keeps the online checklist commands.
 */

const id = (suffix: number) => `00000000-0000-4000-8000-${String(suffix).padStart(12, "0")}`;
const parentId = id(10);
const ALL_KINDS: SyncFeatures = {
  entityKinds: [],
  mutationKinds: ["checklist-add", "checklist-reorder", "checklist-remove", "checklist-restore"]
};

const pack = { id: id(20), taskId: id(30), title: "Pack", completed: false, version: 1 };
const book = { id: id(21), taskId: id(31), title: "Book", completed: true, version: 1 };

function child(item: typeof pack): PlannerTask {
  return {
    id: item.taskId,
    parentTaskId: parentId,
    title: item.title,
    priority: "none",
    plannedDate: null,
    backlogWeekStart: null,
    completed: item.completed,
    sortKey: 0,
    version: 1
  } as PlannerTask;
}

function parent(items = [pack, book]): PlannerTask {
  return {
    id: parentId,
    title: "Trip",
    priority: "none",
    plannedDate: "2026-12-14",
    backlogWeekStart: null,
    completed: false,
    sortKey: 0,
    version: 4,
    checklistItems: items,
    checklistProgress: {
      completed: items.filter(({ completed }) => completed).length,
      total: items.length
    },
    checklistTasks: items.map(child)
  } as PlannerTask;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

/** A replica stand-in: its advertisement and projected parent, and a way to announce a change. */
function stubReplica(features: SyncFeatures | null, held: PlannerTask | undefined) {
  const listeners = new Set<() => void>();
  const state = { features, held };
  const replica = {
    getSnapshot: () => ({ syncFeatures: state.features, queuedChanges: [] }),
    getTask: (taskId: string) => (taskId === parentId ? state.held : undefined),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    write: vi.fn(),
    readProjectedEntities: vi.fn()
  } as unknown as ChecklistCommandReplica;
  return {
    replica,
    update(next: PlannerTask) {
      state.held = next;
      for (const listener of listeners) listener();
    }
  };
}

let container: HTMLDivElement;
let root: Root;
let fetcher: ReturnType<typeof vi.fn>;

beforeEach(() => {
  controls.checklist = null;
  controls.real = false;
  for (const command of Object.values(commands)) command.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === `/api/task-system/tasks/${parentId}/checklist-tasks`) {
      return init?.method === "PATCH"
        ? json({
            items: [pack, book, { ...pack, id: id(22), taskId: id(32), title: "Charge" }],
            taskVersion: 5,
            undo: null
          })
        : json({ items: [pack, book], taskVersion: 4, undo: null });
    }
    if (url.pathname === "/api/task-system/statuses/tasks") return json({ selections: [] });
    if (url.pathname.startsWith("/api/task-system/tasks/")) return json({}, 404);
    return json({}, 404);
  });
  vi.stubGlobal("fetch", fetcher);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function settle(assertion: () => void) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      assertion();
      return;
    } catch {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }
  assertion();
}

function render(input: {
  replica?: ChecklistCommandReplica;
  online?: boolean;
  onChecklistTaskChange?: (task: PlannerTask) => void;
  onTaskMetadataChange?: (taskId: string, values: Partial<PlannerTask>) => void;
}) {
  return act(async () => {
    root.render(
      <TaskAdvancedProperties
        task={parent()}
        today="2026-12-12"
        timeZone="Europe/Zagreb"
        mode="live"
        readOnly={false}
        online={input.online ?? true}
        display="checklist"
        checklistReplica={input.replica}
        onChecklistTaskChange={input.onChecklistTaskChange}
        onTaskMetadataChange={input.onTaskMetadataChange ?? vi.fn()}
      />
    );
  });
}

function checklistRequests() {
  return fetcher.mock.calls.filter(([input]) => String(input).includes("/checklist-tasks"));
}

describe("the details checklist with the replica", () => {
  it("keeps the online checklist while the kinds are not advertised", async () => {
    const { replica } = stubReplica(null, parent());
    // Unadvertised, the command sends the panel to the online command.
    commands.add.mockResolvedValue({ route: "online" });
    await render({ replica });
    await settle(() => expect(controls.checklist?.loading).toBe(false));
    expect(controls.checklist?.savesOffline).toBe(false);
    expect(checklistRequests()).toHaveLength(1);

    await act(async () => {
      await controls.checklist?.onAdd(["Charge"]);
    });
    expect(commands.add).toHaveBeenCalledTimes(1);
    expect(checklistRequests().map(([, init]) => init?.method ?? "GET")).toEqual(["GET", "PATCH"]);
  });

  // The item kinds queue only together. With a subset, the panel reads the server, so an add
  // queued on this device would be fetched from the server before it synced.
  it("keeps the online checklist while only checklist-add is advertised", async () => {
    const actual = await vi.importActual<typeof import("@/lib/task-commands/checklist")>(
      "@/lib/task-commands/checklist"
    );
    commands.add.mockImplementation(actual.addChecklistItemsCommand);
    const { replica } = stubReplica(
      { entityKinds: [], mutationKinds: ["checklist-add"] },
      parent()
    );
    await render({ replica });
    await settle(() => expect(controls.checklist?.loading).toBe(false));
    expect(controls.checklist?.savesOffline).toBe(false);

    await act(async () => {
      await controls.checklist?.onAdd(["Charge"]);
    });
    await expect(commands.add.mock.results[0]?.value).resolves.toEqual({ route: "online" });
    // Nothing is written to the replica, so no outbox record exists; the server route saves it.
    expect(replica.write).not.toHaveBeenCalled();
    expect(checklistRequests().map(([, init]) => init?.method ?? "GET")).toEqual(["GET", "PATCH"]);
    expect(controls.checklist?.items.map(({ title }) => title)).toEqual(["Pack", "Book", "Charge"]);
  });

  it("reads the replica and saves an add there while every kind is advertised", async () => {
    const { replica } = stubReplica(ALL_KINDS, parent());
    const onChecklistTaskChange = vi.fn();
    const onTaskMetadataChange = vi.fn();
    const charge = { id: id(22), taskId: id(32), title: "Charge", completed: false, version: 1 };
    commands.add.mockResolvedValue({ route: "outbox", parent: parent([pack, book, charge]) });
    await render({ replica, onChecklistTaskChange, onTaskMetadataChange });
    await settle(() => expect(controls.checklist?.loading).toBe(false));
    expect(controls.checklist?.savesOffline).toBe(true);
    expect(controls.checklist?.items).toEqual([pack, book]);

    await act(async () => {
      await controls.checklist?.onAdd(["Charge"]);
    });
    expect(commands.add).toHaveBeenCalledWith(
      { replica, online: true },
      expect.objectContaining({ parentId, titles: ["Charge"] })
    );
    expect(controls.checklist?.items).toEqual([pack, book, charge]);
    expect(onChecklistTaskChange).toHaveBeenCalledWith(
      expect.objectContaining({
        id: parentId,
        checklistItems: [pack, book, charge],
        checklistProgress: { completed: 1, total: 3 }
      })
    );
    // The replica already holds the change, so it is never reported as server state.
    expect(onTaskMetadataChange).not.toHaveBeenCalled();
    // Neither the checklist nor a child is read from the server.
    expect(checklistRequests()).toHaveLength(0);
    expect(
      fetcher.mock.calls.filter(([input]) => String(input).includes(`/tasks/${id(30)}`))
    ).toHaveLength(0);
  });

  it("keeps structural changes available offline and shows replica changes at once", async () => {
    const { replica, update } = stubReplica(ALL_KINDS, parent());
    await render({ replica, online: false });
    await settle(() => expect(controls.checklist?.items).toEqual([pack, book]));
    expect(controls.checklist).toMatchObject({ offline: true, savesOffline: true });

    await act(async () => update(parent([book])));
    expect(controls.checklist?.items).toEqual([book]);
  });

  // Undo cancels the unsent removal on this device, or queues a restore once it may have been
  // sent (`undoChecklistRemoveCommand`); either way the panel shows the same result.
  it.each([
    ["cancelled on this device", parent()],
    ["restored through the queue", parent([{ ...pack, version: 2 }, book])]
  ])("deletes and undoes through the replica: %s", async (_route, undone) => {
    const { replica } = stubReplica(ALL_KINDS, parent());
    const undo = {
      item: pack,
      anchor: { afterItemId: null, beforeItemId: book.id },
      removalMutationId: id(90)
    };
    commands.remove.mockResolvedValue({ route: "outbox", parent: parent([book]), undo });
    commands.undo.mockResolvedValue({ route: "outbox", parent: undone });
    await render({ replica });
    await settle(() => expect(controls.checklist?.items).toEqual([pack, book]));

    await act(async () => {
      await controls.checklist?.onDelete(pack);
    });
    expect(commands.remove).toHaveBeenCalledWith(expect.anything(), {
      parentId,
      childTaskId: pack.taskId
    });
    expect(controls.checklist?.undoLabel).toBe("Pack");
    // A locally saved delete restores locally, so its Undo works offline.
    expect(controls.checklist?.undoNeedsConnection).toBe(false);

    await act(async () => {
      await controls.checklist?.onUndo?.();
    });
    expect(commands.undo).toHaveBeenCalledWith(expect.anything(), { parentId, undo });
    expect(commands.restore).not.toHaveBeenCalled();
    expect(controls.checklist?.items).toEqual(undone.checklistItems);
    expect(controls.checklist?.undoLabel).toBeUndefined();
    expect(controls.checklist?.error).toBeFalsy();
    expect(checklistRequests().filter(([, init]) => init?.method === "PATCH")).toEqual([]);
  });

  it("without a replica, deletes and undoes through the server, as before", async () => {
    const bodies: Array<{ command: { kind: string; undo?: unknown } }> = [];
    fetcher.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname !== `/api/task-system/tasks/${parentId}/checklist-tasks`) {
        return json({}, 404);
      }
      if (init?.method !== "PATCH")
        return json({ items: [pack, book], taskVersion: 4, undo: null });
      const body = JSON.parse(String(init.body)) as (typeof bodies)[number];
      bodies.push(body);
      return body.command.kind === "delete"
        ? json({ items: [book], taskVersion: 5, undo: { item: pack, index: 0 } })
        : json({ items: [{ ...pack, version: 2 }, book], taskVersion: 6, undo: null });
    });
    await render({});
    await settle(() => expect(controls.checklist?.items).toEqual([pack, book]));

    await act(async () => {
      await controls.checklist?.onDelete(pack);
    });
    expect(controls.checklist?.undoLabel).toBe("Pack");
    await act(async () => {
      await controls.checklist?.onUndo?.();
    });
    expect(bodies.map(({ command }) => command.kind)).toEqual(["delete", "restore"]);
    expect(bodies[1]?.command.undo).toEqual({ item: pack, index: 0 });
    expect(commands.undo).not.toHaveBeenCalled();
    expect(controls.checklist?.items).toEqual([{ ...pack, version: 2 }, book]);
    expect(controls.checklist?.undoLabel).toBeUndefined();
  });

  // The real checklist, on each Undo route: the cancel, the queued restore it falls back to, and the
  // server route without a replica. Undo announces the restore and focuses the restored item's
  // first control, as Delete focuses the row that took its place; the three routes stay alike.
  it.each([
    ["cancelled on this device", "replica", parent()],
    ["restored through the queue", "replica", parent([{ ...pack, version: 2 }, book])],
    ["restored through the server", "server", parent([{ ...pack, version: 2 }, book])]
  ] as const)("focuses and announces Undo's item: %s", async (_route, source, undone) => {
    controls.real = true;
    let replica: ChecklistCommandReplica | undefined;
    let releaseDetails = () => {};
    const detailsReleased = new Promise<void>((resolve) => {
      releaseDetails = resolve;
    });
    if (source === "replica") {
      replica = stubReplica(ALL_KINDS, parent()).replica;
      const undo = {
        item: pack,
        anchor: { afterItemId: null, beforeItemId: book.id },
        removalMutationId: id(90)
      };
      commands.remove.mockResolvedValue({ route: "outbox", parent: parent([book]), undo });
      commands.undo.mockResolvedValue({ route: "outbox", parent: undone });
    } else {
      // The server route reads each item's task details again after a change, so the restored
      // card renders while Pack's details load and is replaced once they arrive.
      const packPath = `/api/task-system/tasks/${pack.taskId}`;
      fetcher.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), "http://localhost");
        if (url.pathname === packPath) {
          await detailsReleased;
          return json({
            task: {
              id: pack.taskId,
              parentTaskId: parentId,
              title: pack.title,
              notes: null,
              plannedMinutes: null,
              plannedStartMinutes: null,
              priority: "none",
              plannedDate: null,
              backlogWeekStart: null,
              completedAt: null,
              rolloverCount: 0,
              sortKey: 0,
              version: 2,
              listId: null,
              organizationSortKey: 0,
              dueDate: null,
              dueTime: null
            }
          });
        }
        if (url.pathname === `${packPath}/labels`) return json({ labels: [], taskVersion: 2 });
        if (url.pathname === `${packPath}/reminder`) return json({ reminder: null });
        if (url.pathname === "/api/task-system/statuses/tasks") return json({ selections: [] });
        if (url.pathname !== `/api/task-system/tasks/${parentId}/checklist-tasks`) {
          return json({}, 404);
        }
        if (init?.method !== "PATCH")
          return json({ items: [pack, book], taskVersion: 4, undo: null });
        const { command } = JSON.parse(String(init.body)) as { command: { kind: string } };
        return command.kind === "delete"
          ? json({ items: [book], taskVersion: 5, undo: { item: pack, index: 0 } })
          : json({ items: undone.checklistItems, taskVersion: 6, undo: null });
      });
    }
    await render({ replica });
    const menuTrigger = () =>
      container.querySelector<HTMLElement>('[title="More actions for Pack"]');
    await settle(() => expect(menuTrigger()).not.toBeNull());
    const politeStatus = () =>
      container.querySelector('[role="status"][aria-live="polite"]')?.textContent;
    const undoButton = () =>
      [...container.querySelectorAll<HTMLElement>("button")].find(
        (button) => button.textContent === "Undo"
      );

    await act(async () => {
      const trigger = menuTrigger()!;
      trigger.focus();
      trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      trigger.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      trigger.click();
    });
    await settle(() => expect(document.querySelector('[role="menuitem"]')).not.toBeNull());
    await act(async () => {
      [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
        .find((item) => item.textContent?.includes("Delete"))!
        .click();
    });
    await settle(() => expect(undoButton()).toBeDefined());
    // Delete announces itself and moves focus to the row that took the item's place.
    await settle(() => expect(document.activeElement?.getAttribute("title")).toBe("Reopen: Book"));
    expect(politeStatus()).toBe("Deleted Pack.");

    await act(async () => {
      const button = undoButton()!;
      button.focus();
      button.click();
    });
    await settle(() => expect(undoButton()).toBeUndefined());
    await settle(() => expect(menuTrigger()).not.toBeNull());
    const focusTitle = () => document.activeElement?.getAttribute("title");
    if (source === "server") {
      // While Pack's details load, its card's Complete is disabled, so focus takes the row's
      // first control; the loaded card then replaces that control, and focus stays in the row.
      await settle(() => expect(focusTitle()).toBe("Reorder Pack"));
      expect(politeStatus()).toBe("Restored “Pack”.");
      await act(async () => releaseDetails());
    }
    await settle(() => expect(focusTitle()).toBe("Complete: Pack"));
    expect(
      document.activeElement
        ?.closest("[data-checklist-item-id]")
        ?.getAttribute("data-checklist-item-id")
    ).toBe(pack.id);
    expect(politeStatus()).toBe("Restored “Pack”.");
    expect(container.querySelector('[role="status"][aria-live="assertive"]')?.textContent).toBe("");
    expect(controls.checklist?.items).toEqual(undone.checklistItems);
    expect(controls.checklist?.error).toBeFalsy();
    if (source === "replica") expect(commands.restore).not.toHaveBeenCalled();
  });

  it("keeps Undo, its focus, and the error when Undo fails", async () => {
    controls.real = true;
    const { replica } = stubReplica(ALL_KINDS, parent());
    const undo = {
      item: pack,
      anchor: { afterItemId: null, beforeItemId: book.id },
      removalMutationId: id(90)
    };
    commands.remove.mockResolvedValue({ route: "outbox", parent: parent([book]), undo });
    commands.undo.mockRejectedValue(new TaskCommandNeedsConnectionError("checklist-restore"));
    await render({ replica });
    await settle(() => expect(controls.checklist?.items).toEqual([pack, book]));
    await act(async () => {
      await controls.checklist?.onDelete(pack);
    });
    const undoButton = () =>
      [...container.querySelectorAll<HTMLElement>("button")].find(
        (button) => button.textContent === "Undo"
      );
    await settle(() => expect(undoButton()).toBeDefined());

    await act(async () => {
      const button = undoButton()!;
      button.focus();
      button.click();
    });
    await settle(() => expect(container.querySelector('[role="alert"]')).not.toBeNull());
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "This change needs a connection."
    );
    await settle(() => expect(document.activeElement).toBe(undoButton()));
    expect(controls.checklist?.undoLabel).toBe("Pack");
    expect(controls.checklist?.items).toEqual([book]);
    expect(
      container.querySelector('[role="status"][aria-live="polite"]')?.textContent
    ).not.toContain("Restored");
  });

  it("moves a linked item by the index the control reports", async () => {
    const { replica } = stubReplica(ALL_KINDS, parent());
    commands.reorder.mockResolvedValue({ route: "outbox", parent: parent([book, pack]) });
    await render({ replica });
    await settle(() => expect(controls.checklist?.items).toEqual([pack, book]));
    await act(async () => {
      await controls.checklist?.onMove(pack, 1);
    });
    expect(commands.reorder).toHaveBeenCalledWith(expect.anything(), {
      parentId,
      childTaskId: pack.taskId,
      targetIndex: 1
    });
    expect(controls.checklist?.items).toEqual([book, pack]);
  });

  it("shows a change that needs a connection as the section error", async () => {
    const { replica } = stubReplica(ALL_KINDS, parent());
    commands.add.mockRejectedValue(new TaskCommandNeedsConnectionError("checklist-add"));
    await render({ replica, online: false });
    await settle(() => expect(controls.checklist?.items).toEqual([pack, book]));
    await act(async () => {
      await Promise.resolve(controls.checklist?.onAdd(["Charge"])).catch(() => undefined);
    });
    expect(controls.checklist?.error).toBe("This change needs a connection.");
    expect(controls.checklist?.items).toEqual([pack, book]);
  });
});
