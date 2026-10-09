import "@fontsource-variable/figtree";
import "../../src/app/globals.css";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { NotificationToaster } from "@uredan/ui";
import { PlannerClient } from "../../src/components/planner-client";
import { TasksClient } from "../../src/components/tasks-client";
import type { TasksClientProps } from "../../src/components/tasks/task-library-core";
import { linearHostSeed } from "./seeds";
import {
  taskSystemTaskToPlannerTask,
  type TaskSystemTaskPayload
} from "../../src/lib/task-system-client";
import type { PlannerTask } from "../../src/lib/planner";
import { configuredQuickLinks } from "./quick-links";

const parameters = new URLSearchParams(window.location.search);
const initialSeed = linearHostSeed(parameters.get("seed"));
const seed =
  initialSeed && parameters.get("view") === "trash"
    ? { ...initialSeed, trashed: true }
    : initialSeed;
const common = {
  initialTasks: seed ? [seed] : [],
  mode: "live" as const,
  workSourcesEnabled: true,
  linearWorkSourcesEnabled: parameters.get("linearEnabled") !== "false",
  entitlement: {
    state: "active" as const,
    canWrite: parameters.get("readOnly") !== "true",
    writeEndsAt: null
  },
  user: {
    id: "b0000000-0000-4000-8000-000000000001",
    name: "Synthetic owner",
    email: "owner@example.test",
    timeZone: "Europe/Zagreb"
  }
};
const today = "2026-10-09";
document.documentElement.dataset.colorMode =
  parameters.get("appearance") === "dark" ? "dark" : "light";
if (parameters.get("appearance") === "dark") document.documentElement.classList.add("dark");
function SyntheticHostApp() {
  const [host, setHost] = useState(parameters.get("host") === "tasks" ? "tasks" : "planner");
  const [routeTasks, setRouteTasks] = useState<PlannerTask[]>(common.initialTasks);
  useEffect(() => {
    const change = (event: Event) => {
      const next = (
        event as CustomEvent<{ host: "planner" | "tasks"; tasks: TaskSystemTaskPayload[] }>
      ).detail;
      if (next.host === "planner" || next.host === "tasks") {
        setRouteTasks(next.tasks.map(taskSystemTaskToPlannerTask));
        setHost(next.host);
      }
    };
    window.addEventListener("synthetic-host-route", change);
    return () => window.removeEventListener("synthetic-host-route", change);
  }, []);
  return (
    <>
      {host === "tasks" ? (
        <TasksClient
          {...common}
          initialTasks={routeTasks}
          offlineReplicaOwnerId={common.user.id}
          initialView={(parameters.get("view") ?? "all") as TasksClientProps["initialView"]}
          today={today}
          timeZone="Europe/Zagreb"
        />
      ) : (
        <PlannerClient
          {...common}
          initialTasks={routeTasks}
          initialStartDate="2026-10-05"
          initialToday={today}
          initialSelectedDate={seed?.backlogWeekStart ?? today}
          initialMobileView="braindump"
          offlineEnabled={false}
          offlineAccessEndsAt="2099-01-01T00:00:00Z"
          initialPlannerQuickLinks={configuredQuickLinks}
        />
      )}
      <NotificationToaster theme={parameters.get("appearance") === "dark" ? "dark" : "light"} />
    </>
  );
}
createRoot(document.getElementById("root")!).render(<SyntheticHostApp />);
