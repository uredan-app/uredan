import type {
  ApplicationPrincipal,
  UredanApplicationService,
  TaskPlacement
} from "@uredan/application";
import { describe, expect, it, vi } from "vitest";

import { applyBrowserExactReorder } from "./application-server";

const firstTaskId = "11111111-1111-4111-8111-111111111111";
const secondTaskId = "22222222-2222-4222-8222-222222222222";
const placement: TaskPlacement = { kind: "date", plannedDate: "2026-07-29" };

describe("browser exact-reorder compatibility", () => {
  it("treats replaying the authoritative exact order as an idempotent success", async () => {
    const listTasks = vi.fn(async () => ({
      tasks: [{ id: firstTaskId }, { id: secondTaskId }],
      nextCursor: null
    }));
    const reorderTask = vi.fn();
    const moveTask = vi.fn();
    const application = {
      listTasks,
      reorderTask,
      moveTask
    } as unknown as UredanApplicationService;

    await applyBrowserExactReorder(application, {} as ApplicationPrincipal, [
      { placement, taskIds: [firstTaskId, secondTaskId] }
    ]);

    expect(listTasks).toHaveBeenCalledTimes(1);
    expect(reorderTask).not.toHaveBeenCalled();
    expect(moveTask).not.toHaveBeenCalled();
  });
});
