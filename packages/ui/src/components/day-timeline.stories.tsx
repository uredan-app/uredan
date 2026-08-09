import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";

import { DayTimeline, type DayTimelineTask } from "./day-timeline";
import { TaskCard } from "./task-card";

const onChangeStart = fn();
const onChangeDuration = fn();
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
    onChangeDuration
  }
} satisfies Meta<typeof DayTimeline>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const block = canvas.getByRole("button", {
      name: /Prepare the launch brief, scheduled at 09:00/
    });
    await expect(block).toHaveAttribute("data-timeline-fixed", "true");
    await expect(block).toHaveAttribute("data-timeline-tone", "theme");
    await expect(block).toHaveAccessibleName(
      /High priority, List Launch, Labels Focus, Waiting, Customer/
    );
    const metadata = block.querySelector<HTMLElement>("[data-timeline-task-metadata]")!;
    await expect(metadata).toHaveTextContent("High");
    await expect(metadata).toHaveTextContent("Launch");
    await expect(metadata).toHaveTextContent("Focus");
    await expect(metadata).toHaveTextContent("Waiting");
    await expect(metadata).toHaveTextContent("+1");
    await expect(canvas.getByText("60 min · Scheduled").closest("li")).toHaveAttribute(
      "data-timeline-fixed",
      "true"
    );
    await expect(canvas.getByText("45 min · Automatic")).toBeVisible();
    await expect(canvas.getByRole("heading", { name: "Today timeline" })).toBeVisible();
    await expect(canvas.getByText("August 7", { exact: true })).toBeVisible();
    await expect(canvasElement.querySelector("[data-timeline-header-icon]")).toBeVisible();
    block.focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect(onChangeStart).toHaveBeenCalledWith("brief", 545);
    const resize = canvas.getByRole("button", { name: /Resize Prepare the launch brief/ });
    resize.focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect(onChangeDuration).toHaveBeenCalledWith("brief", 65);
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
        name: /Automatic task after scheduled work, automatic at 22:05/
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
    const canvas = within(canvasElement);
    const completed = canvas.getByRole("group", {
      name: /Send the signed agreement, completed at 11:30, estimated duration 30 minutes/
    });
    await expect(completed).toHaveAttribute("data-timeline-completed", "true");
    await expect(completed).toHaveAttribute("data-timeline-tone", "muted");
    await expect(completed).not.toHaveAttribute("aria-keyshortcuts");
    await expect(
      canvas.queryByRole("button", { name: /Resize Send the signed agreement/ })
    ).not.toBeInTheDocument();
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

export const Empty: Story = { args: { tasks: [] } };

export const ReadOnly: Story = { args: { readOnly: true } };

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
