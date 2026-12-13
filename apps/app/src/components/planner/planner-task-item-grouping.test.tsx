// @vitest-environment happy-dom
import { DragDropProvider } from "@dnd-kit/react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_PLANNER_TASK_STATUSES, type PlannerTask } from "@/lib/planner";
import { SortableTask, type SortableTaskProps } from "./planner-task-item";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/**
 * The real Planner card's Group as checklist entry (ADR 0034, 2026-11-08 amendment): it adds its
 * selection to the page's `groupingUnavailable` and `groupingNeedsConnection` through
 * `groupMenuState`, so a checklist task in the selection keeps it plainly disabled, without the
 * connection reason. The page's own cases mock the card, so these pin the card's side.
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

/** Opens the card's context menu on a selection and reads its Group as checklist entry. */
async function groupEntry(): Promise<{ disabled: boolean; reason: string | null }> {
  const card = container!.querySelector(`[data-task-selection-id="${first.id}"]`);
  expect(card, "the card").not.toBeNull();
  await act(async () => {
    card!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 8, clientY: 8 })
    );
  });
  const group = [...document.body.querySelectorAll('[role="menuitem"]')].find((item) =>
    item.textContent?.trim().startsWith("Group as checklist")
  );
  expect(group, "the context menu's Group as checklist entry").toBeDefined();
  const described = group!.getAttribute("aria-describedby");
  return {
    disabled:
      group!.hasAttribute("data-disabled") || group!.getAttribute("aria-disabled") === "true",
    reason: described ? (document.getElementById(described)?.textContent ?? null) : null
  };
}

function selectionOf(tasks: PlannerTask[], overrides: Partial<SortableTaskProps> = {}) {
  return props({
    bulkSelected: true,
    selectionTaskIds: tasks.map(({ id }) => id),
    selectionTasks: tasks,
    contextSelectionCount: tasks.length,
    ...overrides
  });
}

// A scheduled checklist task shows on its day like any other card.
const checklistTask: PlannerTask = {
  ...second,
  parentTaskId: "11111111-1111-4111-8111-111111111119"
};

describe("Planner card Group as checklist", () => {
  it("is enabled for a selection of tasks while grouping is available", async () => {
    await render(selectionOf([first, second]));
    expect(await groupEntry()).toEqual({ disabled: false, reason: null });
  });

  it("says grouping needs a connection when that is all that stops it", async () => {
    await render(selectionOf([first, second], { groupingNeedsConnection: true }));
    expect(await groupEntry()).toEqual({
      disabled: true,
      reason: "Connect to the internet to group these tasks."
    });
  });

  it("stays plainly disabled offline when the selection holds a checklist task", async () => {
    await render(selectionOf([first, checklistTask], { groupingNeedsConnection: true }));
    expect(await groupEntry()).toEqual({ disabled: true, reason: null });
  });

  it("is disabled online when the selection holds a checklist task", async () => {
    await render(selectionOf([first, checklistTask]));
    expect(await groupEntry()).toEqual({ disabled: true, reason: null });
  });

  it("stays plainly disabled offline when grouping is unavailable", async () => {
    await render(
      selectionOf([first, second], { groupingUnavailable: true, groupingNeedsConnection: true })
    );
    expect(await groupEntry()).toEqual({ disabled: true, reason: null });
  });
});
