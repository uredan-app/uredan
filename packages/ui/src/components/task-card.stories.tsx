import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fireEvent, fn, userEvent, waitFor, within } from "storybook/test";

import { PlannedRepeatTaskCard, TaskCard } from "./task-card";
import { TaskChecklist } from "./task-checklist";
import { TaskListIcon } from "./task-list-icon";
import { Button } from "./button";
import { TaskDayPicker } from "./task-day-picker";
import { TaskLabelPickerPopover } from "./task-label-picker";
import { TaskDurationPicker, TaskPriorityPicker } from "./task-property-controls";
import { TaskRecurrencePopover } from "./task-recurrence-control";
import { TaskScheduledTimePicker } from "./task-scheduled-time-picker";
import { TaskStatusPicker } from "./task-status-picker";
import { TaskActionsDropdownMenu, TaskPlanDropdownMenuSubmenu } from "./task-context-menu-actions";

const task = {
  id: "task-1",
  title: "Prepare weekly review",
  notes: "Bring Q3 metrics and draft agenda",
  plannedMinutes: 45,
  priority: "high" as const,
  completed: false,
  rolloverCount: 2
};
const uploadedListIcon =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nE8AAAAASUVORK5CYII=";
const planTask = fn();
const updateDuration = fn();
const updateScheduledTime = fn();
const updatePriority = fn();
const updateDue = fn();
const updateLabels = fn();
const updateStatus = fn();
const statusOptions = [
  {
    id: "status-1",
    name: "In progress",
    colorToken: "blue" as const,
    category: "in_progress" as const,
    isDefault: false,
    position: 1
  }
];
const labels = [
  { id: "label-1", name: "Calls", version: 1, colorToken: "rose" as const },
  { id: "label-2", name: "Waiting", version: 1, colorToken: "amber" as const }
];

const meta = {
  title: "Product/TaskCard",
  component: TaskCard,
  decorators: [
    (Story) => (
      <div className="w-[22rem]">
        <Story />
      </div>
    )
  ],
  args: {
    task,
    onToggle: fn(),
    onEdit: fn(),
    keyboardShortcuts: ". Shift+F10 E T Shift+D Control+C Meta+C"
  }
} satisfies Meta<typeof TaskCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvasElement.querySelector("button")).toBe(
      canvas.getByRole("button", { name: `View details for ${task.title}` })
    );
    await expect(
      canvas.getByRole("button", { name: `View details for ${task.title}` })
    ).toHaveAttribute("aria-keyshortcuts", ". Shift+F10 E T Shift+D Control+C Meta+C");
    const completion = canvas.getByRole("button", { name: `Complete: ${task.title}` });
    const completionState = completion.querySelector<HTMLElement>(
      '[data-task-completion-state="active"]'
    )!;
    const title = canvas.getByText(task.title);
    await expect(getComputedStyle(completionState).color).toBe(getComputedStyle(title).color);
    await userEvent.click(completion);
    await expect(args.onToggle).toHaveBeenCalledTimes(1);
    await expect(args.onToggle!.mock.calls[0]?.[0]).toEqual(task);
    await expect(args.onToggle!.mock.calls[0]?.[1]?.x).toBeGreaterThan(0);
    await expect(args.onToggle!.mock.calls[0]?.[1]?.y).toBeGreaterThan(0);
    const priority = canvas.getByRole("img", { name: "High priority" });
    await expect(priority).toBeVisible();
    await expect(priority).toHaveClass("lucide-flag-triangle-right", "text-error-foreground");
    await expect(priority).not.toHaveClass("text-muted-foreground");
  }
};

export const UploadedListImage: Story = {
  args: {
    task: {
      ...task,
      listName: "Gredice",
      listIcon: "leaf",
      listColorToken: "green",
      listCustomIconUrl: uploadedListIcon
    }
  },
  play: async ({ canvasElement }) => {
    const customIcon = canvasElement.querySelector('[data-task-list-icon="custom"]');
    await expect(customIcon).toBeVisible();
    await expect(
      canvasElement.querySelector('[data-task-list-icon="leaf"]')
    ).not.toBeInTheDocument();
  }
};

export const MarkdownTitleAndLinks: Story = {
  args: {
    task: {
      ...task,
      title: "Review **launch** at https://example.com/a/very/long/path",
      notes: "Open the [brief](https://example.com/brief) before Friday"
    }
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("launch").tagName).toBe("STRONG");
    const bareLink = canvas.getByRole("link", { name: /example\.com\/a…/ });
    await expect(bareLink).toHaveTextContent("example.com/a…");
    await expect(bareLink).toHaveAttribute("target", "_blank");
    await expect(canvas.getByRole("link", { name: "brief" })).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: /View details for Review/ }));
    await expect(args.onEdit).toHaveBeenCalledTimes(1);
  }
};

export const FixedStart: Story = {
  decorators: [
    (Story) => (
      <div data-uredan-theme-scope data-visual-theme="ocean">
        <Story />
      </div>
    )
  ],
  args: {
    task: { ...task, plannedStartMinutes: 920 },
    showPlannedStart: true,
    plannedStartControl: (
      <TaskScheduledTimePicker value={920} taskTitle={task.title} onSelect={updateScheduledTime} />
    ),
    durationControl: (
      <TaskDurationPicker
        value={task.plannedMinutes}
        taskTitle={task.title}
        showIcon={false}
        onSelect={updateDuration}
      />
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const time = canvasElement.querySelector<HTMLElement>('[data-task-card-start-time="15:20"]')!;
    const title = canvas.getByText(task.title, { exact: true });
    const timeTrigger = canvas.getByRole("button", {
      name: `Scheduled time for ${task.title}: 15:20`
    });
    const duration = canvas.getByRole("button", {
      name: new RegExp(`^Planned time for ${task.title}: 45 minutes`)
    });
    const timeValue = timeTrigger.querySelector<HTMLElement>("span")!;
    const durationValue = duration.querySelector<HTMLElement>("span")!;
    const separator = canvasElement.querySelector<HTMLElement>(
      '[data-slot="task-card-time-separator"]'
    )!;

    await expect(time).toBeVisible();
    await expect(time).toHaveAttribute("data-state", "scheduled");
    await expect(getComputedStyle(time).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    await expect(time.contains(timeTrigger)).toBe(true);
    await expect(timeTrigger.compareDocumentPosition(separator)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    await expect(separator.compareDocumentPosition(duration)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    await expect(time.compareDocumentPosition(title)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await expect(time.getBoundingClientRect().top).toBeLessThan(title.getBoundingClientRect().top);
    await expect(duration.getBoundingClientRect().top).toBeLessThan(
      title.getBoundingClientRect().top
    );
    for (const value of [timeValue, durationValue]) {
      const visualGap = title.getBoundingClientRect().top - value.getBoundingClientRect().bottom;
      await expect(visualGap).toBeGreaterThanOrEqual(0);
      await expect(visualGap).toBeLessThanOrEqual(6);
    }
    await userEvent.click(timeTrigger);
    await expect(within(canvasElement.ownerDocument.body).getByLabelText("Time")).toHaveValue(
      "15:20"
    );
  }
};

export const DurationOnlyTimingRow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  args: {
    durationControl: (
      <TaskDurationPicker
        value={task.plannedMinutes}
        taskTitle={task.title}
        showIcon={false}
        onSelect={updateDuration}
      />
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const timeRow = canvasElement.querySelector<HTMLElement>('[data-slot="task-card-time-row"]')!;
    const title = canvas.getByText(task.title, { exact: true });
    const duration = canvas.getByRole("button", {
      name: new RegExp(`^Planned time for ${task.title}: 45 minutes`)
    });
    const durationValue = duration.querySelector<HTMLElement>("span")!;

    await expect(timeRow).toBeVisible();
    await expect(duration.querySelector("svg")).toBeNull();
    await expect(duration.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await expect(
      Math.abs(duration.getBoundingClientRect().x - title.getBoundingClientRect().x)
    ).toBeLessThanOrEqual(1);
    await expect(durationValue.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      title.getBoundingClientRect().top
    );
    await expect(title.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      durationValue.getBoundingClientRect().bottom
    );
  }
};

export const AutomaticDurationPending: Story = {
  args: {
    task: { ...task, plannedMinutes: null },
    durationPending: true,
    durationControl: (
      <TaskDurationPicker
        value={null}
        taskTitle={task.title}
        pending
        showIcon={false}
        onSelect={updateDuration}
      />
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const timeRow = canvasElement.querySelector<HTMLElement>('[data-slot="task-card-time-row"]')!;
    const duration = canvas.getByRole("button", {
      name: new RegExp(`^Planned time for ${task.title}: Estimating`)
    });

    await expect(timeRow).toBeVisible();
    await expect(timeRow.contains(duration)).toBe(true);
    await expect(duration).toHaveAttribute("aria-busy", "true");
    await expect(duration).toBeEnabled();
    await expect(duration.querySelector("[data-ai-progress-indicator]")).toBeVisible();
    await expect(
      canvasElement.querySelectorAll('[data-task-card-optional-control="duration"]')
    ).toHaveLength(1);
    await expect(duration.getBoundingClientRect().height).toBeGreaterThanOrEqual(32);
  }
};

export const AutomaticDurationPendingNarrow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  args: {
    task: { ...task, plannedMinutes: null },
    durationPending: true,
    durationControl: (
      <TaskDurationPicker
        value={null}
        taskTitle={task.title}
        pending
        showIcon={false}
        onSelect={updateDuration}
      />
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const title = canvas.getByText(task.title, { exact: true });
    const duration = canvas.getByRole("button", {
      name: new RegExp(`^Planned time for ${task.title}: Estimating`)
    });

    await expect(duration.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await expect(duration.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      title.getBoundingClientRect().top + 1
    );
    const card = canvasElement.querySelector<HTMLElement>('[data-slot="task-card"]')!;
    await expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth);
  }
};

export const LibraryDateAndChecklistDuration: Story = {
  args: {
    task: {
      ...task,
      plannedDateLabel: "Aug 19",
      plannedStartMinutes: 920,
      checklistPlannedMinutes: 65
    },
    showPlannedStart: true,
    plannedDateControl: (
      <TaskDayPicker
        value="2026-08-19"
        options={[
          { value: "2026-08-19", label: "Today" },
          { value: null, label: "Remove from plan" }
        ]}
        trigger="icon"
        triggerText="Aug 19"
        triggerLabel={`Planned date for ${task.title}: Wednesday, August 19, 2026`}
        title="Plan task"
        className="gap-1 px-0 text-muted-foreground [&>svg]:size-3"
        onSelect={planTask}
      />
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const date = canvas.getByRole("button", {
      name: new RegExp(`^Planned date for ${task.title}: Wednesday, August 19, 2026`)
    });
    const dateIcon = date.querySelector<SVGElement>("svg")!;
    const dateValue = date.querySelector<HTMLElement>("span")!;
    const start = canvasElement.querySelector<HTMLElement>('[data-task-card-start-time="15:20"]')!;
    const checklist = canvas.getByLabelText("Checklist tasks total 1 hour 5 minutes");
    const title = canvas.getByText(task.title, { exact: true });
    const center = (node: Element) => {
      const bounds = node.getBoundingClientRect();
      return (bounds.top + bounds.bottom) / 2;
    };

    await expect(date).toBeVisible();
    await expect(checklist).toHaveTextContent("1h 5m");
    await expect(date.compareDocumentPosition(start)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await expect(Math.abs(center(dateIcon) - center(dateValue))).toBeLessThanOrEqual(1);
    await expect(dateIcon.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      title.getBoundingClientRect().top
    );
  }
};

export const BraindumpPlacement: Story = {
  args: {
    task: { ...task, plannedMinutes: null, inBraindump: true }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const timeRow = canvasElement.querySelector<HTMLElement>('[data-slot="task-card-time-row"]')!;
    const braindump = canvas.getByRole("img", { name: "In Braindump" });
    const title = canvas.getByText(task.title, { exact: true });

    await expect(timeRow).toBeVisible();
    await expect(timeRow.contains(braindump)).toBe(true);
    await expect(braindump.querySelector(".lucide-inbox")).toBeVisible();
    await expect(braindump.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      title.getBoundingClientRect().top
    );
    await expect(
      canvasElement.querySelectorAll('[data-slot="task-card-time-separator"]')
    ).toHaveLength(0);
  }
};

export const BraindumpPlacementWithDuration: Story = {
  args: {
    task: { ...task, inBraindump: true }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const braindump = canvas.getByRole("img", { name: "In Braindump" });
    const separator = canvasElement.querySelector<HTMLElement>(
      '[data-slot="task-card-time-separator"]'
    )!;
    const duration = canvasElement.querySelector<HTMLElement>(
      '[data-task-card-optional-control="duration"]'
    )!;

    await expect(braindump.compareDocumentPosition(separator)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    await expect(separator.compareDocumentPosition(duration)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    await expect(duration).toHaveTextContent("45m");
  }
};

export const BraindumpProjectionWithoutPlacement: Story = {
  args: {
    task: { ...task, plannedMinutes: null }
  },
  play: async ({ canvasElement }) => {
    await expect(
      canvasElement.querySelector('[data-slot="task-card-time-row"]')
    ).not.toBeInTheDocument();
    await expect(canvasElement.querySelector("[data-task-card-braindump]")).not.toBeInTheDocument();
  }
};

export const PassivePlannedRepeat: Story = {
  render: () => (
    <PlannedRepeatTaskCard
      preview={{
        key: "weekly-review:2026-08-17",
        sourceTaskId: "11111111-1111-4111-8111-111111111111",
        date: "2026-08-17",
        dateLabel: "Monday, August 17, 2026",
        title: "Prepare the weekly review with a deliberately long title that wraps",
        notes:
          "Bring the metrics, open questions, decisions, launch risks, unresolved dependencies, and next steps so this complete note extends beyond the two-line preview.",
        plannedMinutes: 45,
        priority: "high",
        listName: "Work",
        listIcon: "briefcase",
        labels: [
          { name: "Focus", colorToken: "blue" },
          { name: "Review", colorToken: "violet" }
        ],
        checklistTotal: 3,
        reminderLabel: "Aug 17 · 09:00",
        reminderTimeZone: "Europe/Zagreb"
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const preview = canvas.getByRole("note", {
      name: /Prepare the weekly review.*Planned repeat.*45 minutes.*High priority.*List Work/
    });
    const duration = canvas.getByText("45m");
    const title = canvas.getByText(
      "Prepare the weekly review with a deliberately long title that wraps"
    );
    const notes = preview.querySelector<HTMLElement>('[data-slot="task-card-notes"]')!;
    const notesStyle = getComputedStyle(notes);
    const repeat = canvas.getByTitle("Planned repeat");

    await expect(preview.querySelector("button, a, input, [data-task-id]")).toBeNull();
    await expect(preview.querySelector(".lucide-clock-3")).toBeNull();
    await expect(
      Math.abs(duration.getBoundingClientRect().left - title.getBoundingClientRect().left)
    ).toBeLessThanOrEqual(1);
    await expect(
      title.getBoundingClientRect().top - duration.getBoundingClientRect().bottom
    ).toBeLessThanOrEqual(6);
    await expect(notesStyle.whiteSpace).toBe("normal");
    await expect(notesStyle.webkitLineClamp).toBe("2");
    await expect(notesStyle.overflow).toBe("hidden");
    await expect(notes.clientHeight).toBeLessThanOrEqual(33);
    await expect(notes.scrollHeight).toBeGreaterThan(notes.clientHeight);
    await expect(
      repeat.getBoundingClientRect().top - notes.getBoundingClientRect().bottom
    ).toBeLessThanOrEqual(10);
    await expect(preview.scrollWidth).toBeLessThanOrEqual(preview.clientWidth);
  }
};

export const PassedFixedStart: Story = {
  args: {
    task: { ...task, plannedStartMinutes: 920, plannedStartPassed: true },
    showPlannedStart: true
  },
  play: async ({ canvasElement }) => {
    const time = canvasElement.querySelector<HTMLElement>('[data-task-card-start-time="15:20"]')!;
    await expect(time).toHaveAttribute("data-state", "past");
    await expect(time).toHaveClass("text-warning-foreground");
    await expect(getComputedStyle(time).backgroundColor).toBe("rgba(0, 0, 0, 0)");
  }
};

export const WholeCardDetails: Story = {
  args: {
    onEdit: fn(),
    onToggle: fn()
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const card = canvas.getByRole("article");
    const details = canvas.getByRole("button", { name: `View details for ${task.title}` });
    const completion = canvas.getByRole("button", { name: `Complete: ${task.title}` });

    fireEvent.click(card);
    await expect(args.onEdit).toHaveBeenCalledTimes(1);

    await userEvent.click(details);
    await expect(args.onEdit).toHaveBeenCalledTimes(2);

    await userEvent.click(completion);
    await expect(args.onToggle).toHaveBeenCalledTimes(1);
    await expect(args.onToggle!.mock.calls[0]?.[0]).toEqual(task);
    await expect(args.onToggle!.mock.calls[0]?.[1]?.x).toBeGreaterThan(0);
    await expect(args.onToggle!.mock.calls[0]?.[1]?.y).toBeGreaterThan(0);
    await expect(args.onEdit).toHaveBeenCalledTimes(2);
  }
};

export const Completed: Story = {
  args: { task: { ...task, completed: true, priority: "none" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const card = canvas.getByRole("article");
    const reopen = canvas.getByRole("button", { name: `Reopen: ${task.title}` });
    const title = canvas.getByText(task.title);
    const completionState = reopen.querySelector<HTMLElement>(
      '[data-task-completion-state="completed"]'
    )!;

    await expect(reopen).toBeVisible();
    await expect(card).toHaveAttribute("data-completed", "true");
    await expect(card).not.toHaveAttribute("data-deemphasized");
    await expect(getComputedStyle(card).opacity).toBe("1");
    await expect(getComputedStyle(title).textDecorationLine).toBe("none");
    await expect(completionState).toHaveClass("bg-success", "text-background");

    const restingBackground = getComputedStyle(card).backgroundColor;
    reopen.focus();
    await waitFor(() => expect(getComputedStyle(card).backgroundColor).not.toBe(restingBackground));
  }
};

export const CompletedNarrowLongTitle: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  args: {
    task: {
      ...task,
      title: "Prepare the unusually detailed completed review with every decision recorded",
      completed: true,
      priority: "none"
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const card = canvas.getByRole("article");
    const title = canvas.getByText(
      "Prepare the unusually detailed completed review with every decision recorded"
    );

    await expect(getComputedStyle(card).opacity).toBe("1");
    await expect(getComputedStyle(title).textDecorationLine).toBe("none");
    await expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth);
  }
};

export const Deemphasized: Story = {
  args: { deemphasized: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const card = canvas.getByRole("article");
    await expect(card).toHaveAttribute("data-deemphasized", "true");
    await expect(getComputedStyle(card).opacity).toBe("0.7");
    canvas.getByRole("button", { name: `View details for ${task.title}` }).focus();
    await waitFor(() => expect(getComputedStyle(card).opacity).toBe("1"));
  }
};

export const ReadOnly: Story = {
  args: {
    readOnly: true
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: `Complete: ${task.title}` })).toBeDisabled();
  }
};

export const Selected: Story = {
  args: { selected: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const card = canvas.getByRole("article");
    await expect(card).toHaveAttribute("data-selected", "true");
    await expect(card).toHaveClass(
      "data-[selected]:border-selection-border",
      "data-[selected]:bg-selection-surface"
    );
    await expect(
      canvas.getByRole("button", { name: `View details for ${task.title}` })
    ).toHaveAttribute("aria-pressed", "true");
  }
};

export const SelectedLightAndDark: Story = {
  render: (args) => (
    <div className="grid gap-4">
      {(["light", "dark"] as const).map((colorMode) => (
        <div
          key={colorMode}
          data-color-mode={colorMode}
          data-uredan-theme-scope
          className="rounded-xl bg-background p-4 text-foreground"
        >
          <TaskCard {...args} selected />
        </div>
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const cards = within(canvasElement).getAllByRole("article");
    await expect(cards).toHaveLength(2);
    for (const card of cards) {
      const scope = card.closest<HTMLElement>("[data-color-mode]")!;
      const cardStyle = getComputedStyle(card);
      const scopeStyle = getComputedStyle(scope);
      await expect(cardStyle.backgroundColor).not.toBe(scopeStyle.backgroundColor);
      await expect(cardStyle.borderColor).not.toBe("rgba(0, 0, 0, 0)");
    }
  }
};

export const Minimal: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  args: {
    task: {
      id: "task-2",
      title: "Book dentist",
      priority: "none",
      completed: false,
      rolloverCount: 0
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const card = canvas.getByRole("article");
    const details = canvas.getByRole("button", { name: "View details for Book dentist" });
    const completion = canvas.getByRole("button", { name: "Complete: Book dentist" });
    const title = canvas.getByText("Book dentist", { exact: true });
    const completionIcon = completion.querySelector("svg")!;
    const cardBounds = card.getBoundingClientRect();
    const detailsBounds = details.getBoundingClientRect();
    const completionBounds = completion.getBoundingClientRect();
    const titleBounds = title.getBoundingClientRect();
    const completionIconBounds = completionIcon.getBoundingClientRect();
    const topVisualGap = titleBounds.top - cardBounds.top;
    const bottomVisualGap = cardBounds.bottom - completionIconBounds.bottom;

    await expect(detailsBounds.height).toBeGreaterThanOrEqual(44);
    await expect(completionBounds.height).toBeGreaterThanOrEqual(44);
    await expect(cardBounds.bottom - completionIconBounds.bottom).toBeLessThanOrEqual(16);
    await expect(Math.abs(topVisualGap - bottomVisualGap)).toBeLessThanOrEqual(4);
  }
};

export const ImageAttachmentPreview: Story = {
  args: {
    task: {
      ...task,
      attachmentPreview: {
        id: "11111111-1111-4111-8111-111111111111",
        filename: "garden.jpg",
        contentType: "image/jpeg"
      }
    }
  },
  play: async ({ canvasElement }) => {
    const preview = canvasElement.querySelector<HTMLImageElement>(
      '[data-slot="task-card-attachment-preview"]'
    )!;
    const title = within(canvasElement).getByText(task.title, { exact: true });
    await expect(preview).toBeInTheDocument();
    await expect(preview.getAttribute("src")).toContain(
      "/api/task-attachments/11111111-1111-4111-8111-111111111111/content?thumbnail=1"
    );
    await expect(preview.parentElement).toHaveClass("items-start");
    await expect(preview.parentElement).not.toHaveClass("items-center");
    await expect(preview.compareDocumentPosition(title)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    fireEvent.error(preview);
    await waitFor(() =>
      expect(
        canvasElement.querySelector('[data-slot="task-card-attachment-fallback"]')
      ).toBeInTheDocument()
    );
    await expect(within(canvasElement).getByText(task.title, { exact: true })).toBeVisible();
  }
};

export const CachedImageAttachmentPreview: Story = {
  args: {
    task: {
      ...task,
      attachmentPreview: {
        id: "11111111-1111-4111-8111-111111111111",
        filename: "garden.jpg",
        contentType: "image/jpeg",
        thumbnailDataUrl: uploadedListIcon
      }
    }
  },
  play: async ({ canvasElement }) => {
    const preview = canvasElement.querySelector<HTMLImageElement>(
      '[data-slot="task-card-attachment-preview"]'
    )!;
    await expect(preview.getAttribute("src")).toBe(uploadedListIcon);
    await expect(preview.parentElement).toHaveClass("items-start");
  }
};

export const OfflineImageAttachmentFallback: Story = {
  args: {
    task: {
      ...task,
      attachmentPreview: {
        id: "11111111-1111-4111-8111-111111111111",
        filename: "garden.jpg",
        contentType: "image/jpeg"
      }
    }
  },
  play: async ({ canvasElement }) => {
    const priorOnline = Object.getOwnPropertyDescriptor(navigator, "onLine");
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    try {
      fireEvent(window, new Event("offline"));
      const fallback = await waitFor(() => {
        const element = canvasElement.querySelector<HTMLElement>(
          '[data-slot="task-card-attachment-fallback"]'
        );
        expect(element).toBeInTheDocument();
        return element!;
      });
      await expect(fallback).toHaveAttribute("data-offline", "true");
      await expect(fallback.tabIndex).toBe(-1);
      await expect(within(canvasElement).getByText(task.title, { exact: true })).toBeVisible();
    } finally {
      if (priorOnline) Object.defineProperty(navigator, "onLine", priorOnline);
      else Reflect.deleteProperty(navigator, "onLine");
      fireEvent(window, new Event("online"));
    }
  }
};

export const OfflineShellImageAttachmentFallback: Story = {
  args: {
    offline: true,
    task: {
      ...task,
      attachmentPreview: {
        id: "11111111-1111-4111-8111-111111111111",
        filename: "garden.jpg",
        contentType: "image/jpeg"
      }
    }
  },
  play: async ({ canvasElement }) => {
    // The browser reports online, but an offline shell must not request the thumbnail.
    const fallback = await waitFor(() => {
      const element = canvasElement.querySelector<HTMLElement>(
        '[data-slot="task-card-attachment-fallback"]'
      );
      expect(element).toBeInTheDocument();
      return element!;
    });
    await expect(fallback).toHaveAttribute("data-offline", "true");
    await expect(
      canvasElement.querySelector('[data-slot="task-card-attachment-preview"]')
    ).not.toBeInTheDocument();
  }
};

export const PersonalTaskMetadata: Story = {
  args: {
    task: {
      ...task,
      listName: "Home",
      listIcon: "home",
      dueLabel: "Today, 16:30",
      dueState: "today",
      checklistProgress: { completed: 2, total: 5 },
      labels: ["Calls"],
      labelColorTokens: ["rose"],
      recurrenceStatus: "active",
      reminderLabel: "Jul 30 · 09:00",
      reminderStatus: "scheduled",
      reminderTimeZone: "Europe/Zagreb"
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const home = canvas.getByText("Home");
    const label = canvas.getByText("Calls");
    await expect(home).not.toBeVisible();
    await expect(label).not.toBeVisible();
    await expect(canvas.getByRole("img", { name: "List Home" })).toBeVisible();
    await expect(canvas.getByRole("img", { name: "Label Calls" })).toBeVisible();
    await expect(canvas.getByRole("img", { name: "Due today: Today, 16:30" })).toBeVisible();
    const checklist = canvas.getByLabelText("2 of 5 checklist items complete");
    await expect(checklist).toBeVisible();
    await expect(checklist).toHaveTextContent("2/5");
    await expect(canvas.getByRole("img", { name: "Repeating task" })).toBeVisible();
    await expect(
      canvas.getByRole("img", {
        name: "Reminder Jul 30 · 09:00 Europe/Zagreb"
      })
    ).toBeVisible();
  }
};

export const InteractiveChecklist: Story = {
  args: {
    task: { ...task, checklistProgress: { completed: 1, total: 2 } }
  },
  render: (args) => (
    <TaskCard
      {...args}
      checklistExpandedContent={
        <TaskChecklist
          items={[
            {
              id: "item-1",
              taskId: "task-item-1",
              title: "Gather metrics",
              completed: true,
              version: 1
            },
            {
              id: "item-2",
              taskId: "task-item-2",
              title: "Draft agenda",
              completed: false,
              version: 1
            }
          ]}
          onAdd={fn()}
          onToggle={fn()}
          onRename={fn()}
          onDelete={fn()}
          onMove={fn()}
          onOpenTask={fn()}
          onCopy={fn()}
        />
      }
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", {
      name: new RegExp(`^Expand checklist for ${task.title}: 1 of 2 complete`)
    });
    await expect(trigger).toBeVisible();
    await expect(trigger).toHaveTextContent("1/2");
    await userEvent.click(trigger);
    await expect(canvas.getByRole("region", { name: `Checklist for ${task.title}` })).toBeVisible();
    await expect(canvas.getByRole("checkbox", { name: "Complete: Draft agenda" })).toBeVisible();
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(trigger);
    await expect(
      canvas.queryByRole("region", { name: `Checklist for ${task.title}` })
    ).not.toBeInTheDocument();
  }
};

export const GoogleCalendarOrigin: Story = {
  args: {
    task: {
      ...task,
      completed: true,
      origin: {
        kind: "google_calendar",
        externalHref: "https://calendar.google.com/calendar/event?eid=opaque"
      }
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const link = canvas.getByRole("link", {
      name: `Open Google Calendar event for ${task.title}. From Google Calendar.`
    });
    const label = canvas.getByText("Google Calendar");
    await expect(link).toBeVisible();
    await expect(label).not.toBeVisible();
    await expect(
      link.querySelector('img[src="/providers/google-calendar.svg"]')
    ).toBeInTheDocument();
    const card = canvas.getByRole("article");
    await expect(card).toHaveAttribute("data-completed", "true");
  }
};

export const GmailOrigin: Story = {
  globals: { viewport: { value: "mobile2", isRotated: false } },
  args: {
    task: {
      ...task,
      origin: {
        kind: "gmail",
        linkId: "00000000-0000-4000-8000-000000000397",
        externalHref:
          "https://mail.google.com/mail/u/0/?view=pt&th=synthetic_thread_397&search=all&source=sync&tf=1",
        accountLabel: "work@example.com",
        connectionState: "connected",
        sourceState: "available",
        draftThreadAvailable: true,
        capturedAt: "2026-09-02T08:15:00.000Z",
        lastConfirmedAt: "2026-09-02T08:15:00.000Z",
        linkVersion: 1
      }
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const link = canvas.getByRole("link", {
      name: `Open Gmail message for ${task.title}. From Gmail.`
    });
    await expect(link).toBeVisible();
    // ADR 0047: source marks are icon-only on cards; the name carries the provider.
    await expect(canvas.getByText("Gmail", { exact: true })).not.toBeVisible();
    await expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
  }
};

export const SourceNeedsAttention: Story = {
  globals: { viewport: { value: "mobile2", isRotated: false } },
  args: {
    task: {
      ...task,
      origin: {
        kind: "gmail",
        linkId: "00000000-0000-4000-8000-000000000398",
        externalHref: null,
        accountLabel: "work@example.com",
        connectionState: "disconnected",
        sourceState: "unavailable",
        draftThreadAvailable: false,
        capturedAt: "2026-09-02T08:15:00.000Z",
        lastConfirmedAt: "2026-09-02T08:15:00.000Z",
        linkVersion: 2
      }
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("link", { name: /Gmail/ })).not.toBeInTheDocument();
    const mark = canvas.getByRole("img", {
      name: `Gmail message, disconnected for ${task.title}. From Gmail.`
    });
    await expect(
      mark.querySelector('[data-task-source-state-glyph="disconnected"]')
    ).not.toBeNull();
    // The state glyph sits inside the existing target and never widens the row.
    await expect(mark.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
    await expect(mark.getBoundingClientRect().width).toBeLessThanOrEqual(48);
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
  }
};

export const RolloverCounter: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  args: {
    task: {
      ...task,
      rolloverCount: 12,
      listName: "Home",
      listIcon: "home",
      dueLabel: "Today",
      dueState: "today",
      checklistProgress: { completed: 2, total: 5 },
      labels: ["Calls", "Waiting"],
      labelColorTokens: ["rose", "amber"]
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const card = canvas.getByRole("article");
    const actions = card.querySelector<HTMLElement>('[data-slot="task-card-actions"]')!;
    const rollover = canvas.getByRole("img", { name: "Rolled over 12 times" });
    const value = rollover.querySelector<HTMLElement>('[data-slot="task-card-rollover-value"]')!;

    await expect(rollover).toBeVisible();
    await expect(getComputedStyle(rollover).opacity).toBe("1");
    await expect(actions.lastElementChild).toBe(rollover);
    await expect(rollover.querySelector("svg")).toBeInTheDocument();
    await expect(value).toHaveTextContent("12");
    await expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth);
  }
};

export const PausedRepeating: Story = {
  args: {
    task: {
      ...task,
      recurrenceStatus: "paused"
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const label = canvas.getByText("Paused");
    await expect(canvas.getByRole("img", { name: "Repeating task, paused" })).toBeVisible();
    await expect(label).not.toBeVisible();
  }
};

export const InteractiveRepeating: Story = {
  args: {
    task: { ...task, recurrenceStatus: "active" }
  },
  render: (args) => (
    <TaskCard
      {...args}
      recurrenceControl={
        <TaskRecurrencePopover taskTitle={task.title} status="active">
          <div>Repeat settings</div>
        </TaskRecurrencePopover>
      }
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const screen = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", {
      name: `Repeat for ${task.title}: Repeating task`
    });
    const icon = trigger.querySelector("svg")!;

    await expect(icon.getBoundingClientRect().width).toBe(16);
    await userEvent.click(trigger);
    await waitFor(async () => {
      await expect(
        screen.getByRole("dialog", { name: `Repeat settings for ${task.title}` })
      ).toBeVisible();
      await expect(screen.getByText("Repeat settings")).toBeVisible();
    });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(canvasElement.ownerDocument.activeElement).toBe(trigger));
  }
};

export const SuspendedReminder: Story = {
  args: {
    task: {
      ...task,
      reminderLabel: "Jul 30 · 09:00",
      reminderStatus: "suspended",
      reminderTimeZone: "Europe/Zagreb"
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const label = canvas.getByText("Jul 30 · 09:00 · Paused");
    await expect(
      canvas.getByRole("img", {
        name: "Reminder Jul 30 · 09:00 Europe/Zagreb. Notifications paused"
      })
    ).toBeVisible();
    await expect(label).not.toBeVisible();
  }
};

export const Overdue: Story = {
  args: {
    task: {
      ...task,
      dueLabel: "Yesterday",
      dueState: "overdue"
    }
  }
};

export const InlineControls: Story = {
  args: {
    task: { ...task, dueLabel: "Aug 1", dueState: "today" },
    durationControl: (
      <TaskDurationPicker
        value={task.plannedMinutes}
        taskTitle={task.title}
        showIcon={false}
        onSelect={updateDuration}
      />
    ),
    priorityControl: (
      <TaskPriorityPicker value={task.priority} taskTitle={task.title} onSelect={updatePriority} />
    ),
    dueControl: (
      <TaskDayPicker
        value="2026-08-01"
        options={[
          { value: "2026-08-01", label: "Today" },
          { value: null, label: "No due date" }
        ]}
        trigger="icon"
        triggerText="Aug 1"
        triggerLabel={`Due date for ${task.title}: Due today, Saturday, August 1, 2026`}
        title="Due date"
        onSelect={updateDue}
      />
    ),
    labelControl: (
      <TaskLabelPickerPopover
        taskTitle={task.title}
        labels={labels}
        selectedIds={["label-1"]}
        onToggle={updateLabels}
      />
    ),
    listControl: (
      <Button type="button" size="icon-sm" variant="ghost" aria-label="List for task: No list">
        <TaskListIcon />
      </Button>
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const list = canvasElement.querySelector<HTMLButtonElement>(
      'button[aria-label="List for task: No list"]'
    )!;
    const listSlot = list.closest<HTMLElement>('[data-task-card-optional-control="list"]')!;
    await expect(getComputedStyle(listSlot).opacity).toBe("0");
    await expect(listSlot.getBoundingClientRect().width).toBe(0);
    canvas.getByRole("button", { name: `Priority for ${task.title}: High priority` }).focus();
    await waitFor(async () => {
      await expect(list).toBeVisible();
    });
    await expect(
      canvasElement.querySelector('[data-task-list-icon="default"]')
    ).toBeInTheDocument();
    await expect(
      canvasElement.querySelector('[data-task-list-icon="none"]')
    ).not.toBeInTheDocument();
    await expect(
      canvasElement.querySelector('[data-task-card-optional-control="list"]')
    ).toBeInTheDocument();
  }
};

const valueAwareAssignedArgs = {
  task: {
    ...task,
    listName: "Planning",
    dueLabel: "Aug 1",
    dueState: "today" as const,
    checklistProgress: { completed: 2, total: 5 },
    labels: ["Calls"]
  },
  priorityControl: (
    <TaskPriorityPicker value="high" taskTitle={task.title} onSelect={updatePriority} />
  ),
  dueControl: (
    <TaskDayPicker
      value="2026-08-01"
      options={[
        { value: "2026-08-01", label: "Today" },
        { value: null, label: "No due date" }
      ]}
      trigger="icon"
      triggerText="Aug 1"
      triggerLabel={`Due date for ${task.title}: Due today, Saturday, August 1, 2026`}
      title="Due date"
      onSelect={updateDue}
    />
  ),
  labelControl: (
    <TaskLabelPickerPopover
      taskTitle={task.title}
      labels={labels}
      selectedIds={["label-1"]}
      onToggle={updateLabels}
    />
  ),
  listControl: (
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      aria-label={`List for ${task.title}: Planning`}
      className="uredan-task-card-expandable-action gap-1 text-muted-foreground"
    >
      <TaskListIcon icon="briefcase" />
      <span className="uredan-task-card-action-text hidden text-[0.6875rem]">Planning</span>
    </Button>
  )
};

export const ValueAwareAssignedActions: Story = {
  args: valueAwareAssignedArgs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const card = canvas.getByRole("article");
    const details = canvas.getByRole("button", { name: `View details for ${task.title}` });
    const iconOnlyTexts = ["Planning", "Calls", "High priority", "Aug 1"].map((label) =>
      canvas.getByText(label, { exact: true })
    );

    await expect(canvas.queryByText("Complete", { exact: true })).not.toBeInTheDocument();
    for (const label of iconOnlyTexts) await expect(label).not.toBeVisible();

    const checklist = canvas.getByRole("img", { name: "2 of 5 checklist items complete" });
    await expect(checklist).toBeVisible();
    await expect(checklist).toHaveTextContent("2/5");

    details.focus();
    await waitFor(() => expect(details).toHaveFocus());
    for (const label of iconOnlyTexts) await expect(label).not.toBeVisible();
    await expect(checklist).toBeVisible();
    await expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth);

    details.blur();
    for (const label of iconOnlyTexts) await expect(label).not.toBeVisible();
    await expect(checklist).toBeVisible();
  }
};

export const SelectedKeepsIconOnlyActions: Story = {
  args: { ...valueAwareAssignedArgs, selected: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("article")).toHaveAttribute("data-selected", "true");
    await expect(canvas.queryByText("Complete", { exact: true })).not.toBeInTheDocument();
    for (const label of ["Planning", "Calls", "High priority", "Aug 1"]) {
      await expect(canvas.getByText(label, { exact: true })).not.toBeVisible();
    }
    await expect(
      canvas.getByRole("img", { name: "2 of 5 checklist items complete" })
    ).toBeVisible();
  }
};

export const MobileValueAwareActions: Story = {
  args: valueAwareAssignedArgs,
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const card = canvas.getByRole("article");
    await expect(canvas.queryByText("Complete", { exact: true })).not.toBeInTheDocument();
    for (const label of ["Planning", "Calls", "High priority", "Aug 1"]) {
      await expect(canvas.getByText(label, { exact: true })).not.toBeVisible();
    }
    await expect(
      canvas.getByRole("img", { name: "2 of 5 checklist items complete" })
    ).toBeVisible();
    for (const control of [
      canvas.getByRole("button", { name: `Complete: ${task.title}` }),
      canvas.getByRole("button", { name: `Priority for ${task.title}: High priority` }),
      canvas.getByRole("button", { name: `List for ${task.title}: Planning` }),
      canvas.getByRole("button", { name: /Due date for Prepare weekly review/ }),
      canvas.getByRole("button", { name: `Labels for ${task.title}: Calls` })
    ]) {
      await expect(control).toBeVisible();
      await expect(control.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      await expect(control.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
    }
    await expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth);
  }
};

export const UnsetControlsKeepStableOrder: Story = {
  args: {
    task: { ...task, plannedMinutes: null, priority: "none", dueLabel: null },
    statusControl: (
      <TaskStatusPicker
        taskTitle={task.title}
        value={null}
        options={statusOptions}
        onSelect={updateStatus}
      />
    ),
    durationControl: (
      <TaskDurationPicker value={null} taskTitle={task.title} onSelect={updateDuration} />
    ),
    priorityControl: (
      <TaskPriorityPicker value="none" taskTitle={task.title} onSelect={updatePriority} />
    ),
    dueControl: (
      <TaskDayPicker
        value={null}
        options={[{ value: "2026-08-01", label: "Today" }]}
        trigger="icon"
        triggerLabel={`Due date for ${task.title}: Not set`}
        title="Due date"
        onSelect={updateDue}
      />
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const card = canvas.getByRole("article");
    const priority = card.querySelector<HTMLElement>('[data-task-priority-trigger="true"]')!;
    const details = canvas.getByRole("button", { name: `View details for ${task.title}` });
    const status = card.querySelector<HTMLElement>('[data-task-card-property-control="status"]')!;
    const prioritySlot = card.querySelector<HTMLElement>(
      '[data-task-card-optional-control="priority"]'
    )!;
    const duration = card.querySelector<HTMLElement>(
      '[data-task-card-optional-control="duration"]'
    )!;
    const due = card.querySelector<HTMLElement>('[data-task-card-optional-control="due"]')!;
    await expect(getComputedStyle(status).opacity).toBe("0");
    await expect(status.getBoundingClientRect().width).toBe(0);
    await expect(getComputedStyle(duration).opacity).toBe("0");
    await expect(getComputedStyle(due).opacity).toBe("0");
    await expect(getComputedStyle(prioritySlot).opacity).toBe("0");
    await expect(prioritySlot.getBoundingClientRect().width).toBe(0);
    await expect(duration.getBoundingClientRect().width).toBe(0);
    await expect(due.getBoundingClientRect().width).toBe(0);
    await expect(priority.compareDocumentPosition(duration)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await expect(duration.compareDocumentPosition(due)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    details.focus();
    await waitFor(async () => {
      await expect(getComputedStyle(status).opacity).toBe("1");
      await expect(status.getBoundingClientRect().width).toBeGreaterThan(0);
      await expect(getComputedStyle(prioritySlot).opacity).toBe("1");
      await expect(prioritySlot.getBoundingClientRect().width).toBeGreaterThan(0);
      await expect(getComputedStyle(duration).opacity).toBe("1");
      await expect(getComputedStyle(due).opacity).toBe("1");
      await expect(duration.getBoundingClientRect().width).toBeGreaterThan(0);
      await expect(due.getBoundingClientRect().width).toBeGreaterThan(0);
      await expect(canvas.getByText("No priority", { exact: true })).not.toBeVisible();
      await expect(canvas.getByText("No planned time", { exact: true })).not.toBeVisible();
    });
    await expect(canvas.queryByText("No due date", { exact: true })).not.toBeInTheDocument();
  }
};

export const UnsetControlsStayVisibleWithOpenPicker: Story = {
  ...UnsetControlsKeepStableOrder,
  decorators: [
    (Story) => (
      <div className="w-[18rem]">
        <Story />
      </div>
    )
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const card = canvas.getByRole("article");
    canvas.getByRole("button", { name: `View details for ${task.title}` }).focus();
    const duration = await canvas.findByRole("button", {
      name: new RegExp(`^Planned time for ${task.title}: Not set`)
    });
    const before = duration.getBoundingClientRect();
    await userEvent.click(duration);
    const dialog = await body.findByRole("dialog", { name: "Planned time" });
    const input = within(dialog).getByRole("textbox", { name: "Duration" });
    await userEvent.hover(input);
    await waitFor(() => expect(input).toHaveFocus());
    for (const property of ["status", "priority", "duration", "due"]) {
      const slot = card.querySelector<HTMLElement>(
        `[data-task-card-${property === "status" ? "property" : "optional"}-control="${property}"]`
      )!;
      await expect(getComputedStyle(slot).opacity).toBe("1");
      await expect(slot.getBoundingClientRect().width).toBeGreaterThan(0);
    }
    const after = duration.getBoundingClientRect();
    await expect(after.x).toBe(before.x);
    await expect(after.y).toBe(before.y);
    await userEvent.type(input, "30m");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await expect(updateDuration).toHaveBeenCalledWith(30);
    await waitFor(() => expect(body.queryByRole("dialog", { name: "Planned time" })).toBeNull());
    await waitFor(() => expect(duration).toHaveFocus());
  }
};

export const NestedPickerKeepsAncestorControlsVisible: Story = {
  ...UnsetControlsKeepStableOrder,
  args: {
    ...UnsetControlsKeepStableOrder.args,
    task: {
      ...task,
      plannedMinutes: null,
      priority: "none",
      dueLabel: null,
      checklistProgress: { completed: 0, total: 2 }
    },
    checklistExpandedContent: (
      <>
        <TaskCard
          task={{
            ...task,
            id: "sibling-1",
            title: "Other checklist task",
            plannedMinutes: null,
            priority: "none"
          }}
          onToggle={fn()}
          onEdit={fn()}
          durationControl={
            <TaskDurationPicker
              value={null}
              taskTitle="Other checklist task"
              onSelect={updateDuration}
            />
          }
        />
        <TaskCard
          task={{
            ...task,
            id: "child-1",
            title: "Draft outline",
            plannedMinutes: null,
            priority: "none"
          }}
          onToggle={fn()}
          onEdit={fn()}
          durationControl={
            <TaskDurationPicker value={null} taskTitle="Draft outline" onSelect={updateDuration} />
          }
        />
      </>
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      canvas.getByRole("button", {
        name: new RegExp(`^Expand checklist for ${task.title}: 0 of 2 complete`)
      })
    );
    canvas.getByRole("button", { name: "View details for Draft outline" }).focus();
    const duration = await canvas.findByRole("button", {
      name: /^Planned time for Draft outline: Not set/
    });
    const before = duration.getBoundingClientRect();
    await userEvent.hover(duration);
    const sibling = canvas
      .getByRole("button", { name: "View details for Other checklist task" })
      .closest("article")!;
    const siblingDuration = sibling.querySelector<HTMLElement>(
      '[data-task-card-optional-control="duration"]'
    )!;
    await expect(siblingDuration.getBoundingClientRect().width).toBe(0);
    await userEvent.click(duration);
    const dialog = await body.findByRole("dialog", { name: "Planned time" });
    const input = within(dialog).getByRole("textbox", { name: "Duration" });
    await userEvent.hover(input);
    await waitFor(() => expect(input).toHaveFocus());
    const parent = canvas.getAllByRole("article")[0]!;
    const status = parent.querySelector<HTMLElement>(
      ':scope > [data-slot="task-card-action-row"] [data-task-card-property-control="status"]'
    )!;
    await expect(getComputedStyle(status).opacity).toBe("1");
    const after = duration.getBoundingClientRect();
    await expect(after.x).toBe(before.x);
    await expect(after.y).toBe(before.y);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(duration).toHaveFocus());
  }
};

export const MobileUnsetControlsStayVisible: Story = {
  ...UnsetControlsKeepStableOrder,
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const card = within(canvasElement).getByRole("article");
    const status = card.querySelector<HTMLElement>('[data-task-card-property-control="status"]')!;
    const priority = card.querySelector<HTMLElement>(
      '[data-task-card-optional-control="priority"]'
    )!;
    const duration = card.querySelector<HTMLElement>(
      '[data-task-card-optional-control="duration"]'
    )!;
    const due = card.querySelector<HTMLElement>('[data-task-card-optional-control="due"]')!;
    await expect(getComputedStyle(status).opacity).toBe("1");
    await expect(status.getBoundingClientRect().width).toBeGreaterThan(0);
    await expect(getComputedStyle(priority).opacity).toBe("1");
    await expect(priority.getBoundingClientRect().width).toBeGreaterThan(0);
    await expect(getComputedStyle(duration).opacity).toBe("1");
    await expect(getComputedStyle(due).opacity).toBe("1");
    await expect(duration.getBoundingClientRect().width).toBeGreaterThan(0);
    await expect(due.getBoundingClientRect().width).toBeGreaterThan(0);
    await expect(within(canvasElement).getByText("No priority", { exact: true })).not.toBeVisible();
    await expect(
      within(canvasElement).getByText("No planned time", { exact: true })
    ).not.toBeVisible();
    await expect(
      within(canvasElement).queryByText("No due date", { exact: true })
    ).not.toBeInTheDocument();
  }
};

export const MobileActionsMenu: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  args: {
    planningControl: (
      <TaskActionsDropdownMenu
        taskTitle={task.title}
        completed={false}
        mutationDisabled={false}
        duplicate={{ onSelect: fn() }}
        onCopyForAssistant={fn()}
        onOpenInCodex={fn()}
        onOpenDetails={fn()}
        onToggleCompletion={fn()}
        onCopy={fn()}
      >
        <TaskPlanDropdownMenuSubmenu
          options={[
            { value: "2026-08-01", label: "Today" },
            { value: null, label: "No planned day" }
          ]}
          onSelect={planTask}
        />
      </TaskActionsDropdownMenu>
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", { name: `More actions for ${task.title}` });
    trigger.focus();
    await userEvent.keyboard("{Enter}");
    const menuElement = await body.findByRole("menu", { name: `Actions for ${task.title}` });
    const menu = within(menuElement);
    await waitFor(() => expect(menuElement).toBeVisible());
    await expect(menu.getByRole("menuitem", { name: "Copy for assistant" })).toBeEnabled();
    await expect(menu.getByRole("menuitem", { name: "Open in Codex" })).toBeEnabled();
    await expect(menu.getByRole("menuitem", { name: "Copy as Markdown" })).toBeEnabled();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(body.queryByRole("menu")).not.toBeInTheDocument());
  }
};

export const NarrowLongTitle: Story = {
  decorators: [
    (Story) => (
      <div className="w-[18rem]">
        <Story />
      </div>
    )
  ],
  args: {
    task: {
      ...task,
      title: "Prepare the unusually detailed weekly review with every open question and decision",
      notes:
        "This should keep the first two lines of the visible task note readable while longer context stays in task details without creating page-level overflow.",
      listName: "Work",
      dueLabel: "Tomorrow",
      checklistProgress: { completed: 2, total: 5 },
      labels: ["Calls", "Waiting"],
      labelColorTokens: ["rose", "amber"]
    },
    durationControl: (
      <TaskDurationPicker
        value={task.plannedMinutes}
        taskTitle="Prepare the unusually detailed weekly review with every open question and decision"
        showIcon={false}
        onSelect={updateDuration}
      />
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const card = canvas.getByRole("article");
    const title = canvas.getByText(
      "Prepare the unusually detailed weekly review with every open question and decision"
    );
    const details = canvas.getByRole("button", {
      name: "View details for Prepare the unusually detailed weekly review with every open question and decision"
    });
    const duration = canvas.getByRole("button", {
      name: /^Planned time for Prepare the unusually detailed weekly review with every open question and decision: 45 minutes/
    });
    const durationValue = duration.querySelector<HTMLElement>("span")!;
    const completion = canvas.getByRole("button", {
      name: "Complete: Prepare the unusually detailed weekly review with every open question and decision"
    });
    const actionRow = card.querySelector<HTMLElement>('[data-slot="task-card-action-row"]')!;
    const actions = card.querySelector<HTMLElement>('[data-slot="task-card-actions"]')!;
    const notes = card.querySelector<HTMLElement>('[data-slot="task-card-notes"]')!;
    const titleStyle = getComputedStyle(title);
    const notesStyle = getComputedStyle(notes);
    const detailsStyle = getComputedStyle(details);
    await expect(canvas.queryByText("Complete", { exact: true })).not.toBeInTheDocument();
    const [durationBox, completionBox, actionRowBox] = [duration, completion, actionRow].map(
      (element) => element.getBoundingClientRect()
    );

    await expect(titleStyle.whiteSpace).not.toBe("nowrap");
    await expect(title.scrollHeight).toBeGreaterThan(20);
    await expect(notesStyle.whiteSpace).toBe("normal");
    await expect(notesStyle.webkitLineClamp).toBe("2");
    await expect(notesStyle.overflow).toBe("hidden");
    await expect(notes.clientHeight).toBeLessThanOrEqual(33);
    await expect(notes.scrollHeight).toBeGreaterThan(notes.clientHeight);
    await expect(detailsStyle.paddingTop).toBe("0px");
    await expect(detailsStyle.paddingBottom).toBe("0px");
    await expect(
      Math.abs(durationValue.getBoundingClientRect().left - title.getBoundingClientRect().left)
    ).toBeLessThanOrEqual(1);
    await expect(durationBox.bottom).toBeLessThanOrEqual(title.getBoundingClientRect().top);
    await expect(
      title.getBoundingClientRect().top - durationValue.getBoundingClientRect().bottom
    ).toBeLessThanOrEqual(6);
    await expect(completionBox.height).toBeLessThanOrEqual(44);
    await expect(Math.abs(completionBox.top - actionRowBox.top)).toBeLessThanOrEqual(1);
    await expect(actions.firstElementChild).toBe(completion);
    await expect(canvas.getByText("Work")).not.toBeVisible();
    await expect(canvas.getByText("Calls")).not.toBeVisible();
    await expect(
      canvas.getByRole("img", { name: "2 of 5 checklist items complete" })
    ).toBeVisible();
    const restingActions = [...actions.children]
      .map((element) => (element as HTMLElement).getBoundingClientRect())
      .filter((bounds) => bounds.top >= completionBox.bottom - 1);
    await expect(restingActions).toHaveLength(0);
    await expect(actions.scrollWidth).toBeLessThanOrEqual(actions.clientWidth);
    const layoutHost = card.parentElement!;
    await expect(layoutHost.scrollWidth).toBeLessThanOrEqual(layoutHost.clientWidth);
  }
};

export const NarrowLongTitleSelectedKeepsIcons: Story = {
  ...NarrowLongTitle,
  args: { ...NarrowLongTitle.args, selected: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const card = canvas.getByRole("article");
    const actions = card.querySelector<HTMLElement>('[data-slot="task-card-actions"]')!;

    await expect(card).toHaveAttribute("data-selected", "true");
    for (const name of ["Work", "Calls", "Waiting"]) {
      await expect(canvas.getByText(name, { exact: true })).not.toBeVisible();
    }
    const checklist = canvas.getByRole("img", { name: "2 of 5 checklist items complete" });
    await expect(checklist).toBeVisible();
    await expect(checklist).toHaveTextContent("2/5");
    await expect(actions.scrollWidth).toBeLessThanOrEqual(actions.clientWidth);
    const layoutHost = card.parentElement!;
    await expect(layoutHost.scrollWidth).toBeLessThanOrEqual(layoutHost.clientWidth);
  }
};

export const WithoutHandlers: Story = {
  args: {
    onToggle: undefined,
    onEdit: undefined,
    planningControl: undefined
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByRole("button", { name: `Complete: ${task.title}` })).toBeDisabled();
    await expect(
      canvas.getByRole("button", { name: `View details for ${task.title}` })
    ).toBeDisabled();
    await expect(
      canvas.queryByRole("button", { name: `Change date for ${task.title}` })
    ).not.toBeInTheDocument();
  }
};
