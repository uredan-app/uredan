// @vitest-environment happy-dom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { PlannerTask } from "@/lib/planner";
import { ChecklistTaskCard, type ChecklistTaskPersistence } from "./checklist-task-card";

const statuses: NonNullable<PlannerTask["statusOptions"]> = [
  {
    id: "22222222-2222-4222-8222-222222222221",
    name: "To do",
    colorToken: "stone",
    category: "not_started",
    isDefault: true,
    position: 0
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    name: "Done",
    colorToken: "green",
    category: "complete",
    isDefault: true,
    position: 1
  }
];

const child: PlannerTask = {
  id: "11111111-1111-4111-8111-111111111111",
  title: "Pack the chargers",
  notes: "",
  plannedMinutes: 15,
  priority: "none",
  plannedDate: null,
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
  status: statuses[0],
  statusOptions: statuses
};

function persistence(
  statusChoiceNeedsConnection?: (task: PlannerTask) => boolean
): ChecklistTaskPersistence {
  return {
    update: vi.fn(async () => undefined),
    setDue: vi.fn(async () => undefined),
    move: vi.fn(async () => undefined),
    setScheduledTime: vi.fn(async () => undefined),
    setStatus: vi.fn(async () => undefined),
    toggleLabel: vi.fn(async () => undefined),
    toggleComplete: vi.fn(async () => undefined),
    ...(statusChoiceNeedsConnection ? { statusChoiceNeedsConnection } : {})
  };
}

/** Whether the checklist task's Status trigger is disabled on an offline page. */
function statusDisabled(saving: ChecklistTaskPersistence): boolean {
  const html = renderToStaticMarkup(
    <ChecklistTaskCard
      task={child}
      today="2026-08-08"
      mode="live"
      readOnly={false}
      online={false}
      planningOptions={[]}
      dueOptions={[]}
      labelOptions={[]}
      reorderControl={null}
      actionsControl={null}
      persistence={saving}
      onToggleComplete={vi.fn(async () => undefined)}
      onTaskChange={vi.fn()}
    />
  );
  const trigger = html.match(/<button[^>]*data-task-status-trigger[^>]*>/)?.[0];
  expect(trigger, "the Status trigger").toBeDefined();
  return / disabled=""/.test(trigger!);
}

describe("ChecklistTaskCard Status picker offline", () => {
  it("needs a connection offline without the page's check", () => {
    expect(statusDisabled(persistence())).toBe(true);
  });

  it("follows the page's check for the checklist task", () => {
    const check = vi.fn((_task: PlannerTask) => false);
    expect(statusDisabled(persistence(check))).toBe(false);
    expect(check).toHaveBeenCalledWith(child);
    expect(statusDisabled(persistence(() => true))).toBe(true);
  });
});
