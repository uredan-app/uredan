// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type {
  TaskRecurrenceControlProps,
  TaskReminderControlProps,
  TaskReminderScheduleInput
} from "@uredan/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlannerTask } from "@/lib/planner";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const controls = vi.hoisted(() => ({
  recurrence: null as TaskRecurrenceControlProps | null,
  reminder: null as TaskReminderControlProps | null
}));

// The controls are covered by their own stories; these tests drive their callbacks directly.
vi.mock("@uredan/ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@uredan/ui")>();
  return {
    ...actual,
    TaskRecurrenceControl: (props: TaskRecurrenceControlProps) => {
      controls.recurrence = props;
      return null;
    },
    TaskReminderControl: (props: TaskReminderControlProps) => {
      controls.reminder = props;
      return null;
    }
  };
});

import { TaskAdvancedProperties } from "./task-advanced-properties";

const taskId = "20000000-0000-4000-8000-000000000001";
const seriesId = "30000000-0000-4000-8000-000000000001";
const reminderId = "40000000-0000-4000-8000-000000000001";

const task: PlannerTask = {
  id: taskId,
  title: "Water the plants",
  priority: "none",
  plannedDate: "2026-08-10",
  backlogWeekStart: null,
  completed: false,
  sortKey: 0,
  version: 3,
  recurrenceStatus: "active"
} as PlannerTask;

const series = (status: "active" | "paused") => ({
  id: seriesId,
  version: status === "active" ? 1 : 2,
  status,
  timezone: "Europe/Zagreb",
  anchorKind: "planned_date",
  rule: { kind: "daily", interval: 1, endsOn: null },
  template: {
    title: task.title,
    notes: null,
    plannedMinutes: null,
    priority: "none",
    organization: { kind: "braindump" },
    labelIds: [],
    checklistTitles: [],
    reminder: null
  },
  currentOccurrence: { id: taskId, sequence: 1, anchorDate: "2026-08-10" }
});

const reminder = {
  id: reminderId,
  taskId,
  version: 1,
  localDate: "2026-08-10",
  localTime: "09:00",
  timezone: "Europe/Zagreb",
  schedule: { kind: "exact" },
  resolved: { instant: "2026-08-10T07:00:00.000Z", resolution: "exact" },
  status: "scheduled",
  deliveryKey: "reminder-v1",
  deliveredAt: null,
  suspensionReason: null,
  cancellationReason: null
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

let container: HTMLDivElement;
let root: Root;
let mutationResult: unknown;

beforeEach(() => {
  controls.recurrence = null;
  controls.reminder = null;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = init?.method ?? "GET";
      if (method !== "GET") return json(mutationResult);
      if (url.pathname === "/api/task-system/recurrence") {
        return json({ series: series("active"), futureDates: [] });
      }
      if (url.pathname === `/api/task-system/tasks/${taskId}`) {
        return json({ task: { id: taskId, version: 3 } });
      }
      if (url.pathname === `/api/task-system/tasks/${taskId}/reminder`) {
        return json({ reminder: null });
      }
      if (url.pathname === `/api/task-system/tasks/${taskId}/labels`) {
        return json({ taskId, taskVersion: 3, labels: [] });
      }
      if (url.pathname === "/api/task-system/statuses/tasks") return json({ selections: [] });
      return json({}, 404);
    })
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function settle(assertion: () => void) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      assertion();
      return;
    } catch {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }
  assertion();
}

async function mount(display: "all" | "recurrence") {
  const onTaskMetadataChange = vi.fn();
  await act(async () => {
    root.render(
      <TaskAdvancedProperties
        task={task}
        today="2026-08-10"
        timeZone="Europe/Zagreb"
        mode="live"
        readOnly={false}
        online
        display={display}
        onTaskMetadataChange={onTaskMetadataChange}
      />
    );
  });
  return onTaskMetadataChange;
}

describe("task versions from online reminder and recurrence results (ADR 0057 A.3)", () => {
  it("passes the version a recurrence change committed at for this task", async () => {
    const onTaskMetadataChange = await mount("recurrence");
    await settle(() => expect(controls.recurrence?.recurrence?.status).toBe("active"));
    mutationResult = {
      series: series("paused"),
      futureDates: [],
      taskVersions: { [taskId]: 4, "20000000-0000-4000-8000-000000000002": 1 }
    };

    await act(async () => {
      await controls.recurrence!.onPause!(controls.recurrence!.recurrence!);
    });

    expect(onTaskMetadataChange).toHaveBeenCalledWith(
      taskId,
      expect.objectContaining({ version: 4, recurrenceStatus: "paused" })
    );
  });

  it("passes the version a reminder change committed at", async () => {
    const onTaskMetadataChange = await mount("all");
    await settle(() => expect(controls.reminder?.loading).toBe(false));
    mutationResult = { reminder, taskVersion: 5 };
    const schedule: TaskReminderScheduleInput = {
      kind: "exact",
      localDate: "2026-08-10",
      localTime: "09:00"
    };

    await act(async () => {
      await controls.reminder!.onSet(schedule);
    });

    expect(onTaskMetadataChange).toHaveBeenCalledWith(
      taskId,
      expect.objectContaining({
        version: 5,
        reminder: expect.objectContaining({ localTime: "09:00", status: "scheduled" })
      })
    );
  });

  it("passes no version when an older replayed result has none", async () => {
    const onTaskMetadataChange = await mount("recurrence");
    await settle(() => expect(controls.recurrence?.recurrence?.status).toBe("active"));
    mutationResult = { series: series("paused"), futureDates: [] };

    await act(async () => {
      await controls.recurrence!.onPause!(controls.recurrence!.recurrence!);
    });

    expect(onTaskMetadataChange).toHaveBeenCalledWith(
      taskId,
      expect.objectContaining({ recurrenceStatus: "paused" })
    );
    for (const [, values] of onTaskMetadataChange.mock.calls) {
      expect(values).not.toHaveProperty("version");
    }
  });
});
