// @vitest-environment happy-dom
import { DragDropProvider } from "@dnd-kit/react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_PLANNER_TASK_STATUSES, type PlannerTask } from "@/lib/planner";
import { SortableTask, type SortableTaskProps } from "./planner-task-item";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/**
 * The real Planner card's Status entry points: its picker and its context menu ask the page's
 * `statusChoiceNeedsConnection` (ADR 0032, 2026-11-08 amendment). The page's own cases mock the
 * card, so these pin the card's side.
 */

function plannerTask(id: string, title: string): PlannerTask {
  return {
    id,
    title,
    notes: "",
    plannedMinutes: 30,
    priority: "none",
    plannedDate: "2026-08-08",
    backlogWeekStart: null,
    completed: false,
    rolloverCount: 0,
    sortKey: 1,
    version: 1,
    listId: null,
    dueDate: null,
    dueTime: null,
    labelIds: [],
    labels: [],
    status: DEFAULT_PLANNER_TASK_STATUSES[0],
    statusOptions: DEFAULT_PLANNER_TASK_STATUSES
  };
}

const first = plannerTask("11111111-1111-4111-8111-111111111111", "Prepare weekly review");
const second = plannerTask("11111111-1111-4111-8111-111111111112", "Book the venue");

function props(overrides: Partial<SortableTaskProps> = {}): SortableTaskProps {
  const action = () => vi.fn(async () => undefined);
  return {
    task: first,
    aiSuggestionsEnabled: false,
    today: "2026-08-08",
    currentMinutes: 600,
    index: 0,
    group: "2026-08-08",
    readOnly: false,
    selected: false,
    bulkSelected: false,
    selectionTaskIds: [],
    selectionTasks: [],
    contextMenuEnabled: true,
    contextSelectionCount: 0,
    contextSelectionAllCompleted: false,
    placementPending: false,
    keyboardDragActive: false,
    dayOptions: [],
    dueOptions: [],
    labelOptions: [],
    listOptions: [],
    labelsById: new Map(),
    labelsLoading: false,
    labelsOffline: false,
    listLabelsOffline: true,
    statusChoiceNeedsConnection: () => false,
    statusPickerTask: (task) => task,
    instructionsId: "planner-instructions",
    onToggle: vi.fn(),
    onEdit: vi.fn(),
    onContextMenuOpen: vi.fn(),
    onCopyForAssistant: action(),
    onOpenInCodex: action(),
    onCopyTask: action(),
    onCopySelection: action(),
    onDuplicate: action(),
    duplicateDisabled: false,
    onGroupSelection: vi.fn(),
    groupingUnavailable: false,
    groupingNeedsConnection: false,
    onToggleSelectionCompletion: action(),
    onToggleFromMenu: action(),
    onMoveSelection: action(),
    onAssignSelectionList: action(),
    onToggleSelectionLabel: action(),
    onSetSelectionPriority: action(),
    onSetSelectionStatus: action(),
    onSetSelectionDue: action(),
    onUpdate: action(),
    onSetDue: action(),
    onSetStatus: action(),
    onToggleLabel: action(),
    onAssignList: action(),
    onMove: action(),
    ...overrides
  };
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
});

async function render(cardProps: SortableTaskProps) {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <DragDropProvider>
        <SortableTask {...cardProps} />
      </DragDropProvider>
    );
  });
}

/** Whether the card's Status trigger says a choice needs a connection, with the reason. */
function pickerNeedsConnection(): boolean {
  const trigger = container!.querySelector<HTMLButtonElement>("[data-task-status-trigger]");
  expect(trigger, "the card's Status trigger").not.toBeNull();
  expect(trigger!.disabled).toBe(false);
  const described = trigger!.getAttribute("aria-describedby");
  if (!described) return false;
  expect(document.getElementById(described)?.textContent).toBe(
    "Connect to the internet to change status."
  );
  return true;
}

/** Opens the card's context menu and reports whether its Status entry is disabled. */
async function contextStatusDisabled(): Promise<boolean> {
  const card = container!.querySelector(`[data-task-selection-id="${first.id}"]`);
  expect(card, "the card").not.toBeNull();
  await act(async () => {
    card!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 8, clientY: 8 })
    );
  });
  const status = [...document.body.querySelectorAll('[role="menuitem"]')].find(
    (item) => item.textContent?.trim() === "Status"
  );
  expect(status, "the context menu's Status entry").toBeDefined();
  return status!.hasAttribute("data-disabled") || status!.getAttribute("aria-disabled") === "true";
}

/** Opens the card's More actions menu, shown on narrow screens, and reports its Status entry. */
async function actionsStatusDisabled(): Promise<boolean> {
  const trigger = container!.querySelector<HTMLButtonElement>(
    `[aria-label="More actions for ${first.title}"]`
  );
  expect(trigger, "the More actions trigger").not.toBeNull();
  await act(async () => {
    trigger!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    trigger!.click();
  });
  const status = [...document.body.querySelectorAll('[role="menuitem"]')].find(
    (item) => item.textContent?.trim() === "Status"
  );
  expect(status, "the More actions menu's Status entry").toBeDefined();
  return status!.hasAttribute("data-disabled") || status!.getAttribute("aria-disabled") === "true";
}

describe("Planner card Status offline", () => {
  it("asks the page's check for its task, not the List-label offline flag", async () => {
    const check = vi.fn((_task: PlannerTask) => false);
    await render(props({ statusChoiceNeedsConnection: check, listLabelsOffline: true }));
    expect(pickerNeedsConnection()).toBe(false);
    expect(check).toHaveBeenCalledWith(first);
    expect(await contextStatusDisabled()).toBe(false);
  });

  it("enables the More actions Status from the check, not the List-label offline flag", async () => {
    await render(props({ statusChoiceNeedsConnection: () => false, listLabelsOffline: true }));
    expect(await actionsStatusDisabled()).toBe(false);
  });

  it("disables the More actions Status when the check says a choice needs a connection", async () => {
    await render(props({ statusChoiceNeedsConnection: () => true, listLabelsOffline: false }));
    expect(await actionsStatusDisabled()).toBe(true);
  });

  it("says a choice needs a connection when the check does", async () => {
    await render(props({ statusChoiceNeedsConnection: () => true, listLabelsOffline: false }));
    expect(pickerNeedsConnection()).toBe(true);
    expect(await contextStatusDisabled()).toBe(true);
  });

  it("disables the context menu's Status for a selection when any task needs a connection", async () => {
    await render(
      props({
        bulkSelected: true,
        selectionTaskIds: [first.id, second.id],
        selectionTasks: [first, second],
        contextSelectionCount: 2,
        statusChoiceNeedsConnection: (task) => task.id === second.id
      })
    );
    // The card's own task can still change: only the selection's choice needs a connection.
    expect(pickerNeedsConnection()).toBe(false);
    expect(await contextStatusDisabled()).toBe(true);
  });
});

describe("Planner card Status for a capture", () => {
  // A capture's row has no options until its create syncs; the page supplies them from the cache.
  const capture = { ...first, status: undefined, statusOptions: undefined };
  const fromCache = (task: PlannerTask): PlannerTask =>
    task.statusOptions
      ? task
      : {
          ...task,
          status: DEFAULT_PLANNER_TASK_STATUSES[0],
          statusOptions: DEFAULT_PLANNER_TASK_STATUSES
        };

  it("shows no picker for a task without options", async () => {
    await render(props({ task: capture }));
    expect(container!.querySelector("[data-task-status-trigger]")).toBeNull();
  });

  it("shows the options and Status its controls get from the page", async () => {
    await render(props({ task: capture, statusPickerTask: fromCache }));
    const trigger = container!.querySelector<HTMLButtonElement>("[data-task-status-trigger]");
    expect(trigger?.getAttribute("aria-label")).toBe(
      `Status for ${first.title}: ${DEFAULT_PLANNER_TASK_STATUSES[0]!.name}`
    );
    expect(await contextStatusDisabled()).toBe(false);
  });

  it("offers the context menu's Status for a selection of captures", async () => {
    const other = { ...second, status: undefined, statusOptions: undefined };
    await render(
      props({
        task: capture,
        bulkSelected: true,
        selectionTaskIds: [capture.id, other.id],
        selectionTasks: [capture, other],
        contextSelectionCount: 2,
        statusPickerTask: fromCache
      })
    );
    expect(await contextStatusDisabled()).toBe(false);
  });
});
