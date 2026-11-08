import type { Metadata } from "next";
import { Suspense } from "react";

import { OfflineTasks } from "@/components/offline-tasks";
import { TasksLoadingSkeleton } from "@/components/tasks-loading-skeleton";

export const metadata: Metadata = {
  title: "Offline tasks"
};

/**
 * Data-free shell cached by the service worker. It reads the saved Tasks projection
 * from IndexedDB on the device and never renders customer data on the server.
 */
export default function OfflineTasksPage() {
  return (
    <Suspense fallback={<TasksLoadingSkeleton />}>
      <OfflineTasks />
    </Suspense>
  );
}
