import type { PlannerTaskStatus } from "./planner";

type TaskStatusSelection = {
  status?: PlannerTaskStatus | null;
  statusOptions?: readonly PlannerTaskStatus[] | null;
};

function statusAssignmentKey(status: Pick<PlannerTaskStatus, "category" | "name">): string {
  return `${status.category}:${status.name}`;
}

export function matchingTaskStatus(
  task: TaskStatusSelection,
  selected: PlannerTaskStatus
): PlannerTaskStatus | undefined {
  const options = task.statusOptions ?? [];
  return (
    options.find((option) => option.id === selected.id) ??
    options.find((option) => statusAssignmentKey(option) === statusAssignmentKey(selected))
  );
}

export function sharedTaskStatusOptions(
  tasks: readonly TaskStatusSelection[]
): PlannerTaskStatus[] {
  if (tasks.length === 0) return [];
  const catalogs = tasks.map((task) => [...(task.statusOptions ?? [])]);
  if (catalogs.some((options) => options.length === 0)) return [];
  const [firstCatalog, ...otherCatalogs] = catalogs;
  if (!firstCatalog) return [];
  return firstCatalog.filter((option) =>
    otherCatalogs.every((catalog) =>
      Boolean(matchingTaskStatus({ statusOptions: catalog }, option))
    )
  );
}

export function sharedTaskStatusValue(
  tasks: readonly TaskStatusSelection[],
  options: readonly PlannerTaskStatus[]
): PlannerTaskStatus | null {
  if (tasks.length === 0 || options.length === 0) return null;
  const first = tasks[0]?.status;
  if (!first) return null;
  const allMatch = tasks.every((task) => {
    const status = task.status;
    if (!status) return false;
    return status.id === first.id || statusAssignmentKey(status) === statusAssignmentKey(first);
  });
  if (!allMatch) return null;
  return matchingTaskStatus({ statusOptions: options }, first) ?? null;
}
