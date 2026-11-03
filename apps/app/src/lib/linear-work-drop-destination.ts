import type { AvailableWorkDestinationInput } from "@/hooks/use-available-work";
import { BRAINDUMP_GROUP, taskGroup, type PlannerTask } from "./planner";

export type LinearWorkDropPlacement = Readonly<{
  key: string;
  label: string;
  destination: AvailableWorkDestinationInput;
}>;

type DropTask = Pick<PlannerTask, "id" | "completed" | "plannedDate" | "backlogWeekStart">;
const CONTROLS =
  'a, button, input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="link"], [data-no-drag]';

function rendered(element: Element): boolean {
  return (
    element.isConnected &&
    !element.closest(
      '[hidden], [aria-hidden="true"], [data-planner-virtual-state="placeholder"]'
    ) &&
    Array.from(element.getClientRects()).some((rect) => rect.width > 0 && rect.height > 0)
  );
}

function braindumpTab(target: Element, root: HTMLElement): LinearWorkDropPlacement | null {
  const tab = target.closest<HTMLElement>('[data-work-source-drop-destination="braindump"]');
  return tab &&
    root.contains(tab) &&
    rendered(tab) &&
    !tab.matches(':disabled, [aria-disabled="true"]')
    ? { key: "braindump", label: "Braindump", destination: { kind: "braindump" } }
    : null;
}

function allowedTarget(target: Element, root: HTMLElement): boolean {
  return (
    root.contains(target) &&
    rendered(target) &&
    !target.closest(CONTROLS) &&
    !target.closest(
      "#planner-linear-available-work, #planner-azure-devops-available-work, #planner-available-work, #tasks-linear-available-work, #tasks-azure-devops-available-work, #tasks-available-work"
    )
  );
}

function dateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

/** Select a presentation destination; capture authority and ordering stay on the server. */
export function linearPlannerDropDestination(input: {
  target: Element;
  root: HTMLElement;
  groups: Readonly<Record<string, readonly DropTask[]>>;
}): LinearWorkDropPlacement | null {
  const { target, root, groups } = input;
  const tab = braindumpTab(target, root);
  if (tab) return tab;
  if (!allowedTarget(target, root)) return null;
  const element = target.closest<HTMLElement>("[data-work-source-drop-group]");
  if (!element || !root.contains(element) || !rendered(element)) return null;
  const group = element.dataset.workSourceDropGroup;
  if (!group || !Object.hasOwn(groups, group)) return null;

  let destination: AvailableWorkDestinationInput;
  if (group === BRAINDUMP_GROUP) {
    // The source panel shares this group wrapper. Only the actual Braindump
    // panel, or its explicit source tab above, supplies this destination.
    if (!target.closest("#planner-desktop-braindump")) return null;
    destination = { kind: "braindump" };
  } else if (group.startsWith("backlog:")) {
    const week = group.slice("backlog:".length);
    if (!dateOnly(week) || new Date(`${week}T00:00:00Z`).getUTCDay() !== 1) return null;
    destination = { kind: "weekly_backlog", backlogWeekStart: week };
  } else {
    if (!dateOnly(group)) return null;
    destination = { kind: "planner_date", plannedDate: group };
  }

  const row = target.closest<HTMLElement>('[data-slot="planner-task-row"]');
  if (row) {
    if (row.closest("[data-work-source-drop-group]") !== element || !rendered(row)) return null;
    const id = row.querySelector<HTMLElement>("[data-task-id]")?.dataset.taskId;
    const task = groups[group]?.find((candidate) => candidate.id === id);
    if (!task || task.completed || taskGroup(task) !== group) return null;
    destination = { ...destination, beforeTaskId: task.id };
  }

  return {
    key: group,
    label: element.dataset.workSourceDropLabel ?? group,
    destination
  };
}

export function linearTasksDropDestination(input: {
  target: Element;
  root: HTMLElement;
  destination: AvailableWorkDestinationInput | null;
  destinationLabel: string;
  tasks: readonly DropTask[];
}): LinearWorkDropPlacement | null {
  const { target, root, destination, destinationLabel, tasks } = input;
  const tab = braindumpTab(target, root);
  if (tab) return tab;
  if (
    !destination ||
    !["today", "all_tasks", "important", "list"].includes(destination.kind) ||
    !allowedTarget(target, root)
  )
    return null;
  const element = target.closest<HTMLElement>("[data-work-source-drop-view]");
  if (!element || !root.contains(element) || !rendered(element)) return null;
  const group = target.closest<HTMLElement>("[data-task-library-group]");
  if (group && !["tasks", "active", "planned-today"].includes(group.dataset.taskLibraryGroup ?? ""))
    return null;
  const row = target.closest<HTMLElement>("[data-task-library-task]");
  if (row) {
    const task = tasks.find((candidate) => candidate.id === row.dataset.taskLibraryTask);
    if (!rendered(row) || !task || task.completed) return null;
  }
  // These frozen v2 destinations use canonical default order; they do not
  // accept row anchors. A view drop cannot imply before-row placement.
  return { key: "tasks-view", label: destinationLabel, destination: { ...destination } };
}
