import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { PlannerTask } from "@/lib/planner";

vi.mock("@uredan/ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@uredan/ui")>();
  return {
    ...actual,
    TaskDurationPicker: ({ onSuggest }: { onSuggest?: () => Promise<number> }) => (
      <div data-test-duration-suggestion={onSuggest ? "available" : "unavailable"} />
    ),
    TaskDayPicker: ({
      options
    }: {
      options: ReadonlyArray<{ label: string; value: string | null }>;
    }) => <div data-test-planning-options={options.map((option) => option.label).join("|")} />,
    TaskLabelPickerPopover: ({ onSuggest }: { onSuggest?: () => Promise<readonly string[]> }) => (
      <div data-test-label-suggestion={onSuggest ? "available" : "unavailable"} />
    )
  };
});

import { TaskInspector } from "./task-inspector";

const task: PlannerTask = {
  id: "11111111-1111-4111-8111-111111111111",
  title: "Prepare weekly review",
  notes: "Keep the review concise.",
  plannedMinutes: 45,
  plannedStartMinutes: 570,
  priority: "none",
  plannedDate: "2026-08-08",
  backlogWeekStart: null,
  completed: false,
  rolloverCount: 0,
  sortKey: 1,
  version: 3,
  listId: null,
  dueDate: null,
  dueTime: null,
  labelIds: [],
  labels: []
};

function renderInspector(suggestions: boolean, inspectedTask = task, readOnly = false): string {
  return renderToStaticMarkup(
    <TaskInspector
      task={inspectedTask}
      today="2026-08-08"
      timeZone="Europe/Zagreb"
      mode="mock"
      online
      dayOptions={[
        { label: "Today", value: "2026-08-08" },
        { label: "Tomorrow", value: "2026-08-09" },
        { label: "This week’s backlog", value: "backlog:2026-08-03" },
        { label: "Remove from plan", value: null }
      ]}
      dueDayOptions={[]}
      listOptions={[]}
      readOnly={readOnly}
      onSuggestDuration={suggestions ? async () => 60 : undefined}
      onSuggestLabels={suggestions ? async () => [] : undefined}
      onClose={vi.fn()}
      onUpdate={vi.fn(async () => undefined)}
      onMove={vi.fn(async () => undefined)}
      onSetScheduledTime={vi.fn(async () => undefined)}
      onSetDue={vi.fn(async () => undefined)}
      onSetStatus={vi.fn(async () => undefined)}
      onAssignList={vi.fn(async () => undefined)}
      onAdvancedMetadataChange={vi.fn()}
      onToggleComplete={vi.fn(async () => true)}
      onDelete={vi.fn()}
    />
  );
}

describe("TaskInspector AI suggestions", () => {
  it("exposes duration and label suggestions only when their callbacks are available", () => {
    const available = renderInspector(true);
    expect(available).toContain('data-test-duration-suggestion="available"');
    expect(available).toContain('data-test-label-suggestion="available"');

    const unavailable = renderInspector(false);
    expect(unavailable).toContain('data-test-duration-suggestion="unavailable"');
    expect(unavailable).toContain('data-test-label-suggestion="unavailable"');
  });

  it("keeps a long task title in the editable field without a duplicate header subtitle", () => {
    const longTitle =
      "Prepare the unusually detailed weekly review with every open question and decision";
    const html = renderInspector(false, { ...task, title: longTitle });

    const header = html.match(/<header[^>]*>[\s\S]*?<\/header>/)?.[0];
    expect(header).toContain("Task details");
    expect(header).not.toContain(longTitle);
    expect(html).toContain(`>${longTitle}</textarea>`);
    expect(html).toContain("whitespace-pre-wrap break-words");
    expect(html).toContain(`<textarea data-slot="textarea"`);
    expect(html).toContain(`rows="2"`);
    expect(html).toContain(`maxLength="360"`);
    expect(html).toContain(`maxLength="4000"`);
  });

  it("places Open in Codex in the header before the close action", () => {
    const html = renderInspector(false);
    const header = html.match(/<header[^>]*>[\s\S]*?<\/header>/)?.[0] ?? "";
    const codexIndex = header.indexOf("data-task-inspector-open-codex");
    const closeIndex = header.indexOf("data-task-inspector-close");

    expect(codexIndex).toBeGreaterThan(-1);
    expect(codexIndex).toBeLessThan(closeIndex);
    expect(header).toContain('aria-label="Open in Codex"');
    expect(header).toContain("Open in Codex");
  });

  it("keeps Open in Codex available when task details are read only", () => {
    const html = renderInspector(false, task, true);
    const codexButton = html.match(/<button[^>]*data-task-inspector-open-codex[^>]*>/)?.[0];

    expect(codexButton).toBeDefined();
    expect(codexButton).not.toMatch(/\sdisabled(?:=|\s|>)/);
  });

  it("explains and links the source of a Google Calendar task", () => {
    const html = renderInspector(false, {
      ...task,
      origin: {
        kind: "google_calendar",
        externalHref: "https://calendar.google.com/calendar/event?eid=weekly-review"
      }
    });

    expect(html).toContain("Created from");
    expect(html).toContain("Google Calendar");
    expect(html).toContain("Task changes do not update Google Calendar.");
    expect(html).toContain('href="https://calendar.google.com/calendar/event?eid=weekly-review"');
  });

  it("keeps scheduled time visible and disables it until the task has a planned day", () => {
    const scheduled = renderInspector(false);
    expect(scheduled).toContain("Scheduled time");
    expect(scheduled).toContain('type="time"');
    expect(scheduled).toContain('value="09:30"');
    expect(scheduled).not.toContain("Plan this task for a day to set its scheduled time.");

    const unplanned = renderInspector(false, {
      ...task,
      plannedDate: null,
      plannedStartMinutes: null
    });
    expect(unplanned).toContain("Scheduled time");
    expect(unplanned).toContain("Plan this task for a day to set its scheduled time.");
    expect(unplanned).toContain('type="time"');
    expect(unplanned).toContain("disabled");
  });

  it("offers Remove from plan only when task details has an existing placement", () => {
    const planned = renderInspector(false);
    expect(planned).toContain(
      'data-test-planning-options="Today|Tomorrow|This week’s backlog|Remove from plan"'
    );

    const backlog = renderInspector(false, {
      ...task,
      plannedDate: null,
      backlogWeekStart: "2026-08-03",
      plannedStartMinutes: null
    });
    expect(backlog).toContain(
      'data-test-planning-options="Today|Tomorrow|This week’s backlog|Remove from plan"'
    );

    const unplanned = renderInspector(false, {
      ...task,
      plannedDate: null,
      backlogWeekStart: null,
      plannedStartMinutes: null
    });
    expect(unplanned).toContain('data-test-planning-options="Today|Tomorrow|This week’s backlog"');
    expect(unplanned).not.toContain("Remove from plan");
  });

  it("places the task completion action before Trash and adapts it to task state", () => {
    const active = renderInspector(false);
    const completionIndex = active.indexOf("data-task-inspector-completion");
    const trashIndex = active.indexOf("data-task-inspector-trash");

    expect(completionIndex).toBeGreaterThan(-1);
    expect(completionIndex).toBeLessThan(trashIndex);
    expect(active).toContain("Complete task");
    expect(renderInspector(false, { ...task, completed: true })).toContain("Reopen task");
  });

  it("disables task completion in read-only details", () => {
    const html = renderInspector(false, task, true);
    const completion = html.match(/<button[^>]*data-task-inspector-completion[^>]*>/)?.[0];

    expect(completion).toContain("disabled");
  });

  it("uses a native button for the attachment file picker", () => {
    const html = renderInspector(false);
    const addFilesIndex = html.indexOf("Add files");
    const triggerStart = html.lastIndexOf("<button", addFilesIndex);
    const triggerEnd = html.indexOf(">", triggerStart);
    const trigger = html.slice(triggerStart, triggerEnd + 1);

    expect(addFilesIndex).toBeGreaterThan(-1);
    expect(triggerStart).toBeGreaterThan(-1);
    expect(trigger).toContain('type="button"');
    expect(html).toContain('aria-label="Choose files to attach"');
    expect(html).toContain('tabindex="-1"');
  });
});
