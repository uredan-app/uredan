import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fireEvent, fn, userEvent, waitFor, within } from "storybook/test";

import { DayTimeline, type DayTimelineEvent, type DayTimelineTask } from "./day-timeline";
import { TaskCard } from "./task-card";

const onChangeStart = fn();
const onChangeDuration = fn();
const onCorrectCompletedTiming = fn();
const onOpenTask = fn();
const onCreateTaskFromEvent = fn();
const onCreateScheduledTask = fn();
const uploadedListIcon =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nE8AAAAASUVORK5CYII=";
const tasks: DayTimelineTask[] = [
  {
    id: "brief",
    title: "Prepare the launch brief",
    plannedMinutes: 60,
    plannedStartMinutes: 540,
    dueTime: "12:00",
    priority: "high",
    listName: "Launch",
    listIcon: "briefcase",
    listCustomIconUrl: uploadedListIcon,
    labels: ["Focus", "Waiting", "Customer"],
    labelColorTokens: ["blue", "amber", "violet"]
  },
  {
    id: "review",
    title: "Review a long set of customer notes before the afternoon call",
    plannedMinutes: 45,
    plannedStartMinutes: null
  }
];

const calendarEvents: DayTimelineEvent[] = [
  {
    id: "planning-call",
    kind: "timed",
    title: "Weekly planning call",
    startMinutes: 570,
    endMinutes: 630,
    providerLabel: "Google Calendar",
    calendarLabel: "Work",
    calendarColor: "#8B5CF6",
    accountLabel: "work@example.com",
    externalHref: "https://calendar.google.com/calendar/event?eid=planning-call"
  },
  {
    id: "offsite",
    kind: "all-day",
    title: "Company offsite",
    providerLabel: "Google Calendar",
    calendarLabel: "Work",
    calendarColor: "#8B5CF6",
    accountLabel: "work@example.com",
    sourceCount: 2,
    continuesAfter: true,
    externalHref: "https://calendar.google.com/calendar/event?eid=offsite"
  }
];

function dragTimelineCanvas(
  canvasElement: HTMLElement,
  fromMinutes: number,
  toMinutes: number,
  pointerType: "mouse" | "touch" | "pen" = "mouse"
) {
  const timelineCanvas = canvasElement.querySelector<HTMLElement>("[data-timeline-canvas]")!;
  const rect = timelineCanvas.getBoundingClientRect();
  const hourHeight = rect.height / 24;
  const clientX = rect.left + Math.min(48, Math.max(8, rect.width / 2));
  const fromY = rect.top + (fromMinutes / 60) * hourHeight;
  const toY = rect.top + (toMinutes / 60) * hourHeight;
  fireEvent.pointerDown(timelineCanvas, {
    pointerId: 1,
    pointerType,
    button: 0,
    clientX,
    clientY: fromY,
    bubbles: true
  });
  if (fromMinutes !== toMinutes) {
    fireEvent.pointerMove(document, {
      pointerId: 1,
      pointerType,
      clientX,
      clientY: toY,
      bubbles: true
    });
  }
  fireEvent.pointerUp(document, {
    pointerId: 1,
    pointerType,
    button: 0,
    clientX,
    clientY: toY,
    bubbles: true
  });
}

const meta = {
  title: "Product/DayTimeline",
  component: DayTimeline,
  args: {
    tasks,
    workingHours: { startMinutes: 540, endMinutes: 1020 },
    currentMinutes: 615,
    heading: "Today timeline",
    description: "August 7",
    planningIncrementMinutes: 5,
    onChangeStart,
    onChangeDuration,
    onCorrectCompletedTiming,
    onOpenTask,
    onCreateTaskFromEvent,
    onCreateScheduledTask
  }
} satisfies Meta<typeof DayTimeline>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    onOpenTask.mockClear();
    onCorrectCompletedTiming.mockClear();
    const canvas = within(canvasElement);
    const block = canvas.getByRole("button", {
      name: /09:00.*Prepare the launch brief/
    });
    await expect(block).toHaveAttribute("data-timeline-fixed", "true");
    await expect(block).toHaveAttribute("data-timeline-tone", "theme");
    await expect(block).toHaveAccessibleDescription(
      /High priority, List Launch, Labels Focus, Waiting, Customer/
    );
    const metadata = block.querySelector<HTMLElement>("[data-timeline-task-metadata]")!;
    await expect(metadata).toHaveTextContent("High");
    await expect(metadata).toHaveTextContent("Launch");
    await expect(metadata.querySelector('[data-task-list-icon="custom"]')).toBeVisible();
    await expect(
      metadata.querySelector('[data-task-list-icon="briefcase"]')
    ).not.toBeInTheDocument();
    await expect(metadata).toHaveTextContent("Focus");
    await expect(metadata).toHaveTextContent("Waiting");
    await expect(metadata).toHaveTextContent("+1");
    await expect(canvas.getByText("60 min · Scheduled").closest("li")).toHaveAttribute(
      "data-timeline-fixed",
      "true"
    );
    await expect(canvas.getByText("45 min · Automatic")).toBeVisible();
    await expect(
      canvas.queryByText("Flexible tasks follow list order. Move one to schedule its time.")
    ).not.toBeInTheDocument();
    await expect(canvas.getByRole("heading", { name: "Today timeline" })).toBeVisible();
    await expect(canvas.getByText("August 7", { exact: true })).toBeVisible();
    await expect(canvasElement.querySelector("[data-timeline-header-icon]")).toBeVisible();
    const currentTime = canvasElement.querySelector<HTMLElement>("[data-timeline-current-time]")!;
    await expect(currentTime).toBeInTheDocument();
    await expect(currentTime).toHaveClass("bg-destructive");
    await expect(currentTime).toBeEmptyDOMElement();
    block.focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect(onChangeStart).toHaveBeenCalledWith("brief", 545);
    const resize = canvas.getByRole("button", { name: /Resize Prepare the launch brief/ });
    resize.focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect(onChangeDuration).toHaveBeenCalledWith("brief", 65);
    fireEvent.click(block);
    await expect(onOpenTask).toHaveBeenCalledWith("brief");
    onOpenTask.mockClear();
    block.focus();
    await userEvent.keyboard("{Enter}");
    await expect(onOpenTask).toHaveBeenCalledWith("brief");
    const reviewTitles = canvas.getAllByText(
      "Review a long set of customer notes before the afternoon call"
    );
    await expect(reviewTitles).toHaveLength(2);
    await expect(reviewTitles[1]).toBeVisible();
    const dueTimeLabels = canvas.getAllByText(/Due 12:00/);
    await expect(dueTimeLabels).toHaveLength(2);
    await expect(dueTimeLabels[0]).toBeVisible();
    await expect(dueTimeLabels[1]).toBeVisible();
    await expect(canvas.getByLabelText("Timeline zoom 1 times")).toHaveTextContent("1×");
    await expect(canvas.getByRole("region", { name: "24-hour day plan" })).toHaveClass(
      "scroll-fade"
    );
    const zoomControls = canvasElement.querySelector<HTMLElement>("[data-timeline-zoom-controls]")!;
    await expect(getComputedStyle(zoomControls).borderTopWidth).toBe("0px");
    await expect(getComputedStyle(zoomControls).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    await expect(getComputedStyle(zoomControls).boxShadow).toBe("none");
    const fixedTimes = canvasElement.querySelectorAll<HTMLElement>(
      '[data-timeline-start-time="09:00"]'
    );
    await expect(fixedTimes).toHaveLength(2);
    await expect(fixedTimes[0]).toHaveAttribute("data-state", "past");
    await expect(fixedTimes[1]).toHaveAttribute("data-state", "past");
    const blockTitle = within(block).getByText("Prepare the launch brief", { exact: true });
    await expect(fixedTimes[1]!.getBoundingClientRect().top).toBeLessThan(
      blockTitle.getBoundingClientRect().top
    );
    await userEvent.click(canvas.getByRole("button", { name: "Zoom in timeline" }));
    await expect(canvas.getByLabelText("Timeline zoom 1.25 times")).toHaveTextContent("1.25×");
    await expect(canvasElement.querySelector<HTMLElement>("[data-timeline-canvas]")).toHaveStyle({
      height: "2880px"
    });
  }
};

export const ThemedFixedStart: Story = {
  decorators: [
    (Story) => (
      <div data-uredan-theme-scope data-visual-theme="ocean">
        <Story />
      </div>
    )
  ],
  play: async ({ canvasElement }) => {
    const fixed = canvasElement.querySelector<HTMLElement>(
      '[role="button"][data-timeline-tone="theme"]'
    )!;
    const automatic = canvasElement.querySelector<HTMLElement>(
      '[role="button"][data-timeline-tone="neutral"]'
    )!;
    await expect(getComputedStyle(fixed).backgroundColor).not.toBe(
      getComputedStyle(automatic).backgroundColor
    );
  }
};

export const ListOrderAroundLateScheduledStart: Story = {
  args: {
    currentMinutes: null,
    workingHours: { startMinutes: 760, endMinutes: 1020 },
    tasks: [
      { id: "first", title: "First automatic task", plannedMinutes: 30 },
      {
        id: "scheduled-late",
        title: "Late scheduled task",
        plannedMinutes: 5,
        plannedStartMinutes: 1320
      },
      { id: "after", title: "Automatic task after scheduled work", plannedMinutes: 15 }
    ]
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", {
        name: /22:05.*Automatic task after scheduled work/
      })
    ).toBeVisible();
  }
};

export const CompletedHistory: Story = {
  args: {
    currentMinutes: 720,
    tasks: [
      ...tasks,
      {
        id: "completed",
        title: "Send the signed agreement",
        plannedMinutes: 30,
        completed: true,
        completedAtMinutes: 690
      }
    ]
  },
  play: async ({ canvasElement }) => {
    onOpenTask.mockClear();
    const canvas = within(canvasElement);
    const completed = canvas.getByRole("button", {
      name: /Completed.*Send the signed agreement/
    });
    await expect(completed).toHaveAccessibleDescription(
      /Send the signed agreement, completed.*estimated duration 30 minutes/
    );
    await expect(completed).toHaveAttribute("data-timeline-completed", "true");
    await expect(completed).toHaveAttribute("data-timeline-tone", "muted");
    await expect(completed).toHaveAttribute(
      "aria-keyshortcuts",
      "Enter Space ArrowUp ArrowDown Shift+ArrowUp Shift+ArrowDown"
    );
    fireEvent.click(completed);
    await expect(onOpenTask).toHaveBeenCalledWith("completed");
    completed.focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect(onCorrectCompletedTiming).toHaveBeenCalledWith("completed", 665, 30);
    const resize = canvas.getByRole("button", { name: /Resize Send the signed agreement/ });
    resize.focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect(onCorrectCompletedTiming).toHaveBeenCalledWith("completed", 660, 35);
  }
};

export const CompletedScheduledHistory: Story = {
  args: {
    currentMinutes: 720,
    tasks: [
      ...tasks,
      {
        id: "completed-scheduled",
        title: "Send the signed agreement",
        plannedMinutes: 30,
        plannedStartMinutes: 600,
        completed: true,
        completedAtMinutes: 690
      }
    ]
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const completed = canvas.getByRole("button", {
      name: /10:00.*Completed.*Send the signed agreement/
    });
    await expect(completed).toHaveAccessibleDescription(
      /Send the signed agreement, completed.*estimated duration 30 minutes/
    );
    await expect(completed).toHaveAttribute("data-timeline-completed", "true");
    await expect(within(completed).getByText("10:00–10:30 · Completed")).toBeVisible();
  }
};

export const LinkedCalendarTask: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  args: {
    currentMinutes: null,
    tasks: [
      {
        id: "linked-task",
        title: "Weekly planning call",
        plannedMinutes: 60,
        plannedStartMinutes: 570,
        originLabel: "Google Calendar"
      }
    ],
    events: [
      {
        ...calendarEvents[0]!,
        plannerDisposition: "task_created"
      }
    ]
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const linkedTask = canvas.getByRole("button", {
      name: /09:30.*Weekly planning call.*Google Calendar/
    });
    await expect(linkedTask).toBeVisible();
    await expect(within(linkedTask).getByText("Google Calendar")).toBeVisible();
    await expect(canvasElement.querySelectorAll("[data-calendar-event]")).toHaveLength(0);
  }
};

export const Panel: Story = {
  decorators: [
    (Story) => (
      <div className="h-[42rem] w-[22rem]">
        <Story />
      </div>
    )
  ],
  args: { variant: "panel" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const timelineSurface = canvasElement.querySelector<HTMLElement>("[data-timeline-surface]")!;
    await expect(canvas.getByRole("region", { name: "24-hour day plan" })).toBeVisible();
    await expect(canvas.queryByRole("heading", { name: "Day plan" })).not.toBeInTheDocument();
    await expect(canvas.getByRole("button", { name: "Zoom out timeline" })).toBeEnabled();
    await expect(getComputedStyle(timelineSurface).borderTopWidth).toBe("0px");
    await expect(getComputedStyle(timelineSurface).backgroundColor).toBe("rgba(0, 0, 0, 0)");
  }
};

export const Narrow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  args: { className: "max-w-[23rem]" }
};

export const CanonicalTaskList: Story = {
  args: {
    headerAction: <button type="button">Done</button>,
    taskList: (
      <div className="grid gap-2">
        {tasks.map((task) => (
          <TaskCard
            key={task.id}
            task={{ ...task, completed: false, priority: "none", rolloverCount: 0 }}
            showPlannedStart
          />
        ))}
      </div>
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Done" })).toBeVisible();
    await expect(canvasElement.querySelectorAll('[data-slot="task-card"]')).toHaveLength(2);
    await expect(canvasElement.querySelector("[data-day-plan-task-list]")).toBeVisible();
  }
};

export const Empty: Story = {
  args: { tasks: [] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByText("Drag empty time to add a scheduled task, or add one to the day first.")
    ).toBeVisible();
    const overlay = canvas.getByText(
      "Drag empty time to add a scheduled task, or add one to the day first."
    );
    await expect(overlay).toHaveClass("pointer-events-none");
  }
};

export const ReadOnly: Story = {
  args: { readOnly: true },
  play: async ({ canvasElement }) => {
    dragTimelineCanvas(canvasElement, 840, 900);
    await expect(within(canvasElement).queryByLabelText("New task title")).not.toBeInTheDocument();
  }
};

export const Overlapping: Story = {
  args: {
    tasks: [
      ...tasks,
      {
        id: "call",
        title: "Customer call",
        plannedMinutes: 45,
        plannedStartMinutes: 570,
        dueTime: "10:30"
      }
    ]
  }
};

export const CalendarEvents: Story = {
  args: { events: calendarEvents },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const event = canvas.getByRole("group", {
      name: /Weekly planning call, 09:30 to 10:30, Work · work@example.com, Busy, overlaps another planned item/
    });
    await expect(event).toHaveAttribute("data-calendar-event-kind", "timed");
    await expect(event).not.toHaveAttribute("tabindex");
    const eventSource = event.querySelector<HTMLElement>("[data-calendar-event-source]");
    await expect(eventSource).toBeVisible();
    await expect(eventSource).toHaveTextContent("Work · work@example.com");
    const eventLink = canvas.getByRole("link", {
      name: "Open Weekly planning call in Google Calendar"
    });
    await expect(eventLink).toHaveAttribute("target", "_blank");
    await expect(eventLink).toHaveAttribute("rel", "noreferrer");
    const createEventTask = canvas.getByRole("button", {
      name: "Create task from Weekly planning call"
    });
    await expect(createEventTask).toBeVisible();
    await userEvent.click(createEventTask);
    await expect(onCreateTaskFromEvent).toHaveBeenCalledWith(calendarEvents[0]);
    const allDay = canvas.getByRole("group", {
      name: /Company offsite, all day, Work · work@example.com, Busy, Available via 2 accounts/
    });
    await expect(allDay).toHaveAttribute("data-calendar-event-kind", "all-day");
    await expect(canvasElement.querySelector("[data-timeline-all-day-strip]")).toBeVisible();
  }
};

export const CalendarEventsPanel: Story = {
  decorators: [
    (Story) => (
      <div className="h-[42rem] w-[22rem]">
        <Story />
      </div>
    )
  ],
  args: { variant: "panel", events: calendarEvents },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Weekly planning call", { exact: true })).toBeVisible();
    await expect(canvasElement.querySelector("[data-timeline-all-day-strip]")).toBeVisible();
    await expect(canvas.getByRole("region", { name: "24-hour day plan" })).toBeVisible();
  }
};

export const EventOnly: Story = {
  args: { tasks: [], events: calendarEvents },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Weekly planning call", { exact: true })).toBeVisible();
    const timelineCanvas = canvasElement.querySelector<HTMLElement>("[data-timeline-canvas]");
    await expect(timelineCanvas).not.toBeNull();
    if (!timelineCanvas) return;
    await expect(
      within(timelineCanvas).queryByText("Add a task to this day before planning it.")
    ).not.toBeInTheDocument();
  }
};

export const StaleAndRedactedEvent: Story = {
  args: {
    tasks: [],
    events: [
      {
        id: "busy",
        kind: "timed",
        title: "Busy",
        startMinutes: 780,
        endMinutes: 840,
        providerLabel: "Google Calendar",
        calendarLabel: "Personal",
        accountLabel: "personal@example.com",
        stale: true,
        staleLabel: "Last confirmed yesterday",
        externalHref: "javascript:alert('unsafe')"
      }
    ]
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("group", {
        name: /Busy, 13:00 to 14:00, Personal · personal@example.com, Busy, Last confirmed yesterday/
      })
    ).toHaveAttribute("data-calendar-event-stale", "true");
    await expect(canvas.queryByRole("link")).not.toBeInTheDocument();
    await expect(
      canvasElement.querySelector("[data-timeline-all-day-strip]")
    ).not.toBeInTheDocument();
  }
};

export const CalendarEventsLoading: Story = {
  args: {
    events: [],
    eventStatus: {
      state: "loading",
      message: "Loading calendar events…"
    }
  },
  play: async ({ canvasElement }) => {
    const status = canvasElement.querySelector("[data-calendar-events-status='loading']");
    await expect(status).toHaveTextContent("Loading calendar events");
    // A transient load is announced only, so the timeline does not shift while it resolves.
    await expect(status).toHaveClass("sr-only");
    await expect(
      canvasElement.querySelector("[role='button'][data-timeline-fixed='true']")
    ).toHaveAttribute("aria-disabled", "false");
  }
};

export const CalendarRefreshFailure: Story = {
  args: {
    events: calendarEvents,
    eventStatus: {
      state: "error",
      message: "Calendar events could not be refreshed. Last-confirmed events remain visible."
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const status = canvasElement.querySelector("[data-calendar-events-status='error']");
    await expect(status).toHaveTextContent("Calendar events could not be refreshed");
    // A terminal failure has to stay readable, not announced-only.
    await expect(status).not.toHaveClass("sr-only");
    await expect(status).toHaveClass("bg-error-surface");
    await expect(canvas.getByText("Weekly planning call", { exact: true })).toBeVisible();
    await expect(
      canvasElement.querySelector("[role='button'][data-timeline-fixed='true']")
    ).toHaveAttribute("aria-disabled", "false");
  }
};

export const CalendarEventsNarrow: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  args: { className: "max-w-[23rem]", events: calendarEvents },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Zoom out timeline" }));
    await expect(canvas.getByLabelText("Timeline zoom 0.75 times")).toHaveTextContent("0.75×");
    const eventLink = within(canvasElement).getByRole("link", {
      name: "Open Weekly planning call in Google Calendar"
    });
    eventLink.scrollIntoView({ block: "center", inline: "center" });
    const bounds = eventLink.getBoundingClientRect();
    await expect(bounds.width).toBeGreaterThanOrEqual(44);
    await expect(bounds.height).toBeGreaterThanOrEqual(44);
    const hit = canvasElement.ownerDocument.elementFromPoint(
      bounds.left + bounds.width / 2,
      bounds.top + bounds.height / 2
    );
    await expect(hit === eventLink || eventLink.contains(hit)).toBe(true);
  }
};

export const CompactDenseCalendarEvents: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  args: {
    className: "max-w-[23rem]",
    tasks: [
      {
        id: "dense-task",
        title: "Task remains actionable",
        plannedMinutes: 5,
        plannedStartMinutes: 570
      }
    ],
    events: Array.from({ length: 6 }, (_, index) => ({
      id: `dense-event-${index}`,
      kind: "timed" as const,
      title: `Dense event ${index + 1}`,
      startMinutes: 570,
      endMinutes: 575,
      providerLabel: "Google Calendar",
      calendarLabel: "Work",
      accountLabel: "work@example.com",
      sourceCount: 2,
      stale: true,
      staleLabel: "Last confirmed yesterday",
      continuesAfter: true,
      externalHref: `https://calendar.google.com/calendar/event?eid=dense-event-${index}`
    }))
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Zoom out timeline" }));
    const links = canvas.getAllByRole("link", { name: /Open Dense event \d in Google Calendar/ });
    await expect(links).toHaveLength(6);
    links[0]?.scrollIntoView({ block: "center", inline: "center" });
    for (const link of links) {
      const bounds = link.getBoundingClientRect();
      await expect(bounds.width).toBeGreaterThanOrEqual(44);
      await expect(bounds.height).toBeGreaterThanOrEqual(44);
      const hit = canvasElement.ownerDocument.elementFromPoint(
        bounds.left + bounds.width / 2,
        bounds.top + bounds.height / 2
      );
      await expect(hit === link || link.contains(hit)).toBe(true);
    }
    const firstEvent = canvas.getByRole("group", {
      name: /Dense event 1, 09:30 to 09:35, Work · work@example.com, Busy, Available via 2 accounts, Last confirmed yesterday, Continues into the next day/
    });
    const compactSource = firstEvent.querySelector<HTMLElement>("[data-calendar-event-source]");
    await expect(compactSource).toHaveClass("sr-only");
  }
};

export const OutsideWorkingHours: Story = {
  args: {
    tasks: [
      {
        id: "early",
        title: "Early release check with a deliberately long title that needs to wrap",
        plannedMinutes: 60,
        plannedStartMinutes: 420,
        dueTime: "08:30"
      }
    ]
  }
};

export const Pending: Story = {
  args: { pendingTaskIds: new Set(["brief"]) }
};

export const ReducedMotion: Story = {
  parameters: { reducedMotion: "reduce" }
};

export const MinimumZoomFitsWholeDay: Story = {
  decorators: [
    (Story) => (
      <div className="h-[40rem] w-[22rem]">
        <Story />
      </div>
    )
  ],
  args: { variant: "panel" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const zoomOut = canvas.getByRole("button", { name: "Zoom out timeline" });
    await userEvent.click(zoomOut);
    await expect(canvas.getByLabelText("Timeline zoom 0.75 times")).toHaveTextContent("0.75×");
    await userEvent.click(zoomOut);
    await expect(canvas.getByLabelText("Timeline zoom 0.5 times")).toHaveTextContent("0.5×");
    await userEvent.click(zoomOut);
    await expect(
      canvas.getByLabelText("Timeline zoom minimum, whole day visible")
    ).toHaveTextContent("min");

    // "min" is the smallest scale, so the whole day is on screen without scrolling.
    const viewport = canvas.getByRole("region", { name: "24-hour day plan" });
    await expect(zoomOut).toBeDisabled();
    await expect(viewport.scrollHeight).toBeLessThanOrEqual(viewport.clientHeight);
    await expect(canvas.getByText("23:00", { exact: true })).toBeVisible();

    await userEvent.click(canvas.getByRole("button", { name: "Zoom in timeline" }));
    await expect(canvas.getByLabelText("Timeline zoom 0.5 times")).toHaveTextContent("0.5×");
  }
};

export const MinimumZoomOnAShortViewport: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  decorators: [
    (Story) => (
      <div className="h-[24rem] w-[21rem]">
        <Story />
      </div>
    )
  ],
  args: { variant: "panel" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const zoomOut = canvas.getByRole("button", { name: "Zoom out timeline" });
    while (!(zoomOut as HTMLButtonElement).disabled) await userEvent.click(zoomOut);
    await expect(
      canvas.getByLabelText("Timeline zoom minimum, whole day visible")
    ).toHaveTextContent("min");

    // Hour labels thin out instead of stacking on each other at the smallest scale.
    const viewport = canvas.getByRole("region", { name: "24-hour day plan" });
    await expect(viewport.scrollHeight).toBeLessThanOrEqual(viewport.clientHeight);
    await expect(canvas.getByText("22:00", { exact: true })).toBeVisible();
    await expect(canvas.queryByText("23:00", { exact: true })).not.toBeInTheDocument();
  }
};

export const DragEmptySpaceCreatesScheduledTask: Story = {
  play: async ({ canvasElement }) => {
    onCreateScheduledTask.mockClear();
    dragTimelineCanvas(canvasElement, 840, 900);
    const canvas = within(canvasElement);
    const title = canvas.getByLabelText("New task title");
    await expect(title).toBeVisible();
    await waitFor(() => expect(title).toHaveFocus());
    await expect(title).toHaveAccessibleName("New task title");
    await userEvent.type(title, "Deep work");
    await userEvent.keyboard("{Enter}");
    await expect(onCreateScheduledTask).toHaveBeenCalledWith({
      startMinutes: 840,
      durationMinutes: 60,
      title: "Deep work"
    });
  }
};

export const ClickWithoutDragDoesNotCreate: Story = {
  play: async ({ canvasElement }) => {
    onCreateScheduledTask.mockClear();
    dragTimelineCanvas(canvasElement, 840, 840);
    await expect(within(canvasElement).queryByLabelText("New task title")).not.toBeInTheDocument();
    await expect(onCreateScheduledTask).not.toHaveBeenCalled();
  }
};

export const TouchDragDoesNotCreate: Story = {
  play: async ({ canvasElement }) => {
    onCreateScheduledTask.mockClear();
    dragTimelineCanvas(canvasElement, 840, 900, "touch");
    await expect(within(canvasElement).queryByLabelText("New task title")).not.toBeInTheDocument();
    await expect(onCreateScheduledTask).not.toHaveBeenCalled();
  }
};

export const EscapeCancelsTimelineCreateDraft: Story = {
  play: async ({ canvasElement }) => {
    onCreateScheduledTask.mockClear();
    dragTimelineCanvas(canvasElement, 840, 900);
    const canvas = within(canvasElement);
    const title = canvas.getByLabelText("New task title");
    await waitFor(() => expect(title).toHaveFocus());
    await userEvent.keyboard("{Escape}");
    await expect(canvas.queryByLabelText("New task title")).not.toBeInTheDocument();
    await expect(onCreateScheduledTask).not.toHaveBeenCalled();
  }
};

export const EmptyTitleDoesNotCreate: Story = {
  play: async ({ canvasElement }) => {
    onCreateScheduledTask.mockClear();
    dragTimelineCanvas(canvasElement, 840, 900);
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByLabelText("New task title")).toHaveFocus());
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByRole("alert")).toHaveTextContent("Enter a task title.");
    await expect(onCreateScheduledTask).not.toHaveBeenCalled();
  }
};

export const FailedTimelineCreateKeepsDraft: Story = {
  args: {
    onCreateScheduledTask: fn(async () => {
      throw new Error("offline");
    })
  },
  play: async ({ canvasElement }) => {
    dragTimelineCanvas(canvasElement, 840, 900);
    const canvas = within(canvasElement);
    const title = canvas.getByLabelText("New task title");
    await waitFor(() => expect(title).toHaveFocus());
    await userEvent.type(title, "Deep work");
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByRole("alert")).toHaveTextContent(
      "The task was not created. Try again."
    );
    await expect(title).toBeVisible();
  }
};
