import type { PlannerTask } from "@/lib/planner";
import { taskSystemTaskToPlannerTask, type TaskSystemTaskPayload } from "@/lib/task-system-client";
import {
  isTaskSystemConflict,
  taskSystemConflictMessage,
  taskSystemConflictTask
} from "@/lib/task-system-request";

export type TaskClientConflict = {
  task: PlannerTask | null;
  message: string;
};

export function taskClientConflict(
  error: unknown,
  options: { draftPreserved?: boolean } = {}
): TaskClientConflict | null {
  if (!isTaskSystemConflict(error)) return null;
  const payload = taskSystemConflictTask<TaskSystemTaskPayload>(error);
  return {
    task: payload ? taskSystemTaskToPlannerTask({ ...payload }) : null,
    message:
      taskSystemConflictMessage(error, options) ??
      "This item changed elsewhere. Review the latest version and try again."
  };
}
