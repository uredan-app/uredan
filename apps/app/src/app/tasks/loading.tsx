import { OfflineTasks } from "@/components/offline-tasks";
import { TasksLoadingSkeleton } from "@/components/tasks-loading-skeleton";
import { Suspense } from "react";

export default function TasksLoading() {
  return (
    <Suspense fallback={<TasksLoadingSkeleton />}>
      <OfflineTasks />
    </Suspense>
  );
}
