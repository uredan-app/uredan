// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlannerTask } from "@/lib/planner";

import { TaskAdvancedProperties } from "./task-advanced-properties";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// Task details' reminder and repeat summaries (offline checklist operations UX amendment "reminder
// and repeat summaries in task details"), rendered through the real controls: until the panel has
// read a task's reminder or series, it shows the projected summary, and every change waits for the
// read.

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
  rolloverCount: 0,
  sortKey: 0,
  version: 3,
  dueDate: "2026-08-10",
  dueTime: "09:30",
  recurrenceStatus: "paused",
  reminder: {
    localDate: "2026-08-10",
    localTime: "09:00",
    timezone: "Europe/Zagreb",
    status: "scheduled"
  }
};

const series = {
  id: seriesId,
  version: 2,
  status: "paused",
  timezone: "Europe/Zagreb",
  anchorKind: "planned_date",
  rule: { kind: "daily", interval: 1, endsOn: null, occurrenceCount: null },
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
};

// The server's reminder carries what the projection does not: its relative schedule.
const reminder = {
  id: reminderId,
  taskId,
  version: 1,
  localDate: "2026-08-10",
  localTime: "09:00",
  timezone: "Europe/Zagreb",
  schedule: { kind: "relative_to_due", minutesBeforeDue: 30 },
  resolved: { instant: "2026-08-10T07:00:00.000Z", resolution: "exact" },
  status: "scheduled",
  deliveryKey: "reminder-v1",
  deliveredAt: null,
  suspensionReason: null,
  cancellationReason: null
};

const offlineReminderReason = "Connect to the internet to create or change a reminder.";
const offlineRepeatReason = "Connect to the internet to change recurrence.";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

type Reply = () => Response | Promise<Response>;

let container: HTMLDivElement;
let root: Root;
let replies: { reminder: Reply[]; recurrence: Reply[] };
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  replies = { reminder: [], recurrence: [] };
  const answer = (queue: Reply[], fallback: () => Response) => (queue.shift() ?? fallback)();
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    if ((init?.method ?? "GET") !== "GET") return json({}, 405);
    if (url.pathname === "/api/task-system/recurrence") {
      return answer(replies.recurrence, () => json({ series, futureDates: [] }));
    }
    if (url.pathname === `/api/task-system/tasks/${taskId}/reminder`) {
      return answer(replies.reminder, () => json({ reminder }));
    }
    if (url.pathname === `/api/task-system/tasks/${taskId}/checklist-tasks`) {
      return json({ taskId, taskVersion: 3, items: [], undo: null });
    }
    if (url.pathname === `/api/task-system/tasks/${taskId}/labels`) {
      return json({ taskId, taskVersion: 3, labels: [] });
    }
    if (url.pathname === "/api/task-system/labels") return json({ labels: [] });
    if (url.pathname === `/api/task-system/tasks/${taskId}`) {
      return json({ task: { id: taskId, version: 3 } });
    }
    return json({}, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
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

/** A reply the test answers later, to hold a read in flight. */
function deferred() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { reply: () => promise, resolve };
}

type MountOptions = {
  online?: boolean;
  mode?: "live" | "mock";
  display?: "all" | "recurrence";
  value?: PlannerTask;
};

function render({
  online = true,
  mode = "live",
  display = "all",
  value = task
}: MountOptions = {}) {
  root.render(
    <TaskAdvancedProperties
      task={value}
      today="2026-08-10"
      timeZone="Europe/Zagreb"
      mode={mode}
      readOnly={false}
      online={online}
      display={display}
      recurrenceInitiallyEditing={display === "recurrence"}
      onTaskMetadataChange={() => undefined}
    />
  );
}

async function mount(options: MountOptions = {}) {
  await act(async () => render(options));
}

function section(heading: "Reminder" | "Repeat"): HTMLElement {
  const title = [...container.querySelectorAll("h3")].find(
    (element) => element.textContent === heading
  );
  if (!title) throw new Error(`No ${heading} section.`);
  return title.closest("section")!;
}

function button(within: HTMLElement, name: string): HTMLButtonElement {
  const found = [...within.querySelectorAll("button")].find(
    (element) => element.textContent?.trim() === name
  );
  if (!found) throw new Error(`No ${name} button.`);
  return found;
}

function description(element: HTMLElement): string {
  return (element.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");
}

function requested(path: string): number {
  return fetchMock.mock.calls.filter(([input]) => String(input).includes(path)).length;
}

describe("reminder and repeat summaries in task details", () => {
  it("opened offline, shows each projected summary and the reason editing waits", async () => {
    await mount({ online: false });

    const reminderSection = section("Reminder");
    expect(reminderSection.textContent).toContain("2026-08-10 at 09:00 (Europe/Zagreb)");
    const editReminder = button(reminderSection, "Edit reminder");
    expect(editReminder.getAttribute("aria-disabled")).toBe("true");
    expect(description(editReminder)).toBe(offlineReminderReason);

    const repeatSection = section("Repeat");
    expect(repeatSection.textContent).toContain("Repeats · Paused");
    const editRepeat = button(repeatSection, "Edit repeat");
    expect(editRepeat.getAttribute("aria-disabled")).toBe("true");
    expect(description(editRepeat)).toBe(offlineRepeatReason);
    // Reachable by keyboard, so the reason can be heard.
    editRepeat.focus();
    expect(document.activeElement).toBe(editRepeat);

    expect(requested("/reminder")).toBe(0);
    expect(requested("/recurrence")).toBe(0);
  });

  it("offline, says no reminder is upcoming and the task does not repeat when none is projected", async () => {
    await mount({ online: false, value: { ...task, reminder: null, recurrenceStatus: null } });

    expect(section("Reminder").textContent).toContain("No upcoming reminder");
    expect(description(button(section("Reminder"), "Add reminder"))).toBe(offlineReminderReason);
    expect(section("Repeat").textContent).toContain("Does not repeat");
    expect(description(button(section("Repeat"), "Add repeat"))).toBe(offlineRepeatReason);
  });

  it("offline, follows the projection as it changes", async () => {
    await mount({ online: false });
    await act(async () =>
      render({
        online: false,
        value: {
          ...task,
          recurrenceStatus: "active",
          reminder: { ...task.reminder!, localTime: "18:00", status: "suspended" }
        }
      })
    );

    expect(section("Reminder").textContent).toContain(
      "2026-08-10 at 18:00 (Europe/Zagreb) · Suspended"
    );
    expect(section("Repeat").textContent).toContain("Repeats · One task at a time");
  });

  it("online, shows the summary until each read lands, then the full control in place with focus kept", async () => {
    const reminderRead = deferred();
    const recurrenceRead = deferred();
    replies.reminder.push(reminderRead.reply);
    replies.recurrence.push(recurrenceRead.reply);
    await mount();

    await settle(() => expect(requested("/reminder")).toBe(1));
    const reminderSection = section("Reminder");
    expect(reminderSection.getAttribute("aria-busy")).toBe("true");
    expect(reminderSection.textContent).toContain("2026-08-10 at 09:00 (Europe/Zagreb)");
    const editReminder = button(reminderSection, "Edit reminder");
    expect(editReminder.getAttribute("aria-disabled")).toBe("true");
    // Online, nothing says to connect: the read is on its way.
    expect(reminderSection.textContent).not.toContain(offlineReminderReason);
    editReminder.focus();

    await act(async () => reminderRead.resolve(json({ reminder })));
    await settle(() =>
      expect(section("Reminder").textContent).toContain("· 30 minutes before due")
    );
    expect(button(section("Reminder"), "Edit reminder")).toBe(editReminder);
    expect(editReminder.hasAttribute("aria-disabled")).toBe(false);
    expect(document.activeElement).toBe(editReminder);

    const editRepeat = button(section("Repeat"), "Edit repeat");
    expect(section("Repeat").textContent).toContain("Repeats · Paused");
    editRepeat.focus();
    await act(async () => recurrenceRead.resolve(json({ series, futureDates: [] })));
    await settle(() => expect(section("Repeat").textContent).toContain("Every day · Paused"));
    expect(button(section("Repeat"), "Edit repeat")).toBe(editRepeat);
    expect(editRepeat.hasAttribute("aria-disabled")).toBe(false);
    expect(document.activeElement).toBe(editRepeat);
  });

  it("after a failed reminder read, Try again reads it again and makes it editable", async () => {
    replies.reminder.push(() => json({}, 503));
    await mount({ value: { ...task, reminder: null } });

    await settle(() => expect(section("Reminder").querySelector("[role=alert]")).not.toBeNull());
    const add = button(section("Reminder"), "Add reminder");
    expect(add.getAttribute("aria-disabled")).toBe("true");
    expect(description(add)).toBe(section("Reminder").querySelector("[role=alert]")!.textContent);

    await act(async () => button(section("Reminder"), "Try again").click());
    await settle(() =>
      expect(section("Reminder").textContent).toContain("· 30 minutes before due")
    );
    expect(requested("/reminder")).toBe(2);
    expect(section("Reminder").querySelector("[role=alert]")).toBeNull();
    const edit = button(section("Reminder"), "Edit reminder");
    expect(edit.hasAttribute("aria-disabled")).toBe(false);
    expect(edit.disabled).toBe(false);

    await act(async () => edit.click());
    expect(section("Reminder").querySelector('input[type="date"]')).not.toBeNull();
  });

  it("after a failed repeat read, Try again reads it again and makes it editable", async () => {
    replies.recurrence.push(() => json({}, 503));
    await mount();

    await settle(() => expect(section("Repeat").querySelector("[role=alert]")).not.toBeNull());
    expect(button(section("Repeat"), "Edit repeat").getAttribute("aria-disabled")).toBe("true");

    await act(async () => button(section("Repeat"), "Try again").click());
    await settle(() => expect(section("Repeat").textContent).toContain("Every day · Paused"));
    expect(requested("/recurrence")).toBe(2);
    const edit = button(section("Repeat"), "Edit repeat");
    expect(edit.disabled).toBe(false);
    await act(async () => edit.click());
    expect(button(section("Repeat"), "Save repeat")).toBeTruthy();
  });

  it("reads again on reconnect, replacing the summary", async () => {
    await mount({ online: false });
    expect(section("Reminder").textContent).toContain(offlineReminderReason);

    await act(async () => render({ online: true }));
    await settle(() =>
      expect(section("Reminder").textContent).toContain("· 30 minutes before due")
    );
    expect(section("Reminder").textContent).not.toContain(offlineReminderReason);
    expect(button(section("Reminder"), "Edit reminder").disabled).toBe(false);
    await settle(() => expect(section("Repeat").textContent).toContain("Every day · Paused"));
  });

  it("in a card's repeat editor offline, shows the summary and keeps the editor closed", async () => {
    await mount({ online: false, display: "recurrence" });

    const repeatSection = section("Repeat");
    expect(repeatSection.textContent).toContain("Repeats · Paused");
    expect(repeatSection.querySelector("form")).toBeNull();
    expect(description(button(repeatSection, "Edit repeat"))).toBe(offlineRepeatReason);
  });

  it("in a card's repeat editor online, opens the editor on the series it read", async () => {
    const recurrenceRead = deferred();
    replies.recurrence.push(recurrenceRead.reply);
    await mount({ display: "recurrence" });

    await settle(() => expect(requested("/recurrence")).toBe(1));
    expect(section("Repeat").querySelector("form")).toBeNull();
    const weekly = {
      ...series,
      rule: { kind: "weekly", interval: 2, weekdays: [1, 3], endsOn: null, occurrenceCount: null }
    };
    await act(async () => recurrenceRead.resolve(json({ series: weekly, futureDates: [] })));
    await settle(() => expect(section("Repeat").querySelector("form")).not.toBeNull());
    expect(section("Repeat").textContent).toContain("Every 2 weeks · Paused");
    // The draft is the series read, not the daily default the summary started from.
    expect(section("Repeat").querySelector("form")!.textContent).toContain("Selected weekdays");
  });

  it("mock mode keeps the full controls", async () => {
    await mount({ mode: "mock", online: false });

    expect(section("Reminder").textContent).not.toContain("No upcoming reminder");
    expect(section("Reminder").textContent).not.toContain(offlineReminderReason);
    expect(section("Repeat").textContent).not.toContain("Repeats ·");
  });
});
