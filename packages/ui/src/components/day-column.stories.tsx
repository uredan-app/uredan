import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fireEvent, fn, userEvent, waitFor, within } from "storybook/test";

import { DayColumn } from "./day-column";
import { RolloverCoachingNotice } from "./rollover-coaching-notice";

const tasks = [
  {
    id: "1",
    title: "Prepare weekly review",
    notes: "Bring the metrics",
    plannedMinutes: 45,
    priority: "high" as const,
    completed: false,
    rolloverCount: 1
  },
  {
    id: "2",
    title: "Reply to Maya",
    plannedMinutes: 15,
    priority: "none" as const,
    completed: true,
    rolloverCount: 0
  }
];

function firePointerSwipe(
  target: Element,
  start: { x: number; y: number },
  end: { x: number; y: number }
) {
  fireEvent.pointerDown(target, {
    pointerId: 1,
    pointerType: "touch",
    isPrimary: true,
    clientX: start.x,
    clientY: start.y
  });
  fireEvent.pointerUp(target, {
    pointerId: 1,
    pointerType: "touch",
    isPrimary: true,
    clientX: end.x,
    clientY: end.y
  });
}

const meta = {
  title: "Product/DayColumn",
  component: DayColumn,
  decorators: [
    (Story) => (
      <div className="w-80">
        <Story />
      </div>
    )
  ],
  args: {
    dateLabel: "Today",
    dateSubLabel: "July 27",
    dateAccessibleLabel: "Monday, July 27, 2026",
    destinationId: "2026-07-27",
    tasks,
    isToday: true,
    onAddTask: fn(),
    onSwipePrevious: fn(),
    onSwipeNext: fn()
  }
} satisfies Meta<typeof DayColumn>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Today: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("July 27")).toBeVisible();
    await expect(canvasElement.querySelector('[data-slot="day-column-content"]')).toHaveClass(
      "md:scroll-fade"
    );
    await expect(canvas.getByLabelText("45 minutes remaining planned time, 45m")).toHaveTextContent(
      "45m"
    );
    await userEvent.type(
      canvas.getByRole("textbox", { name: "Add task to Monday, July 27, 2026" }),
      "Call Ana"
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Add task to Monday, July 27, 2026" })
    );
    await expect(args.onAddTask).toHaveBeenCalledWith(
      "Call Ana",
      {
        openDetails: false,
        priority: "none",
        plannedMinutes: null,
        listId: null,
        dueDate: null,
        labelIds: [],
        attachments: []
      },
      expect.any(Object)
    );
    await expect(
      canvasElement.querySelector('[data-task-composer="2026-07-27"]')
    ).toBeInTheDocument();
    await expect(
      canvas.getByRole("textbox", { name: "Add task to Monday, July 27, 2026" })
    ).toHaveAttribute("placeholder", "Add a task");
    const completedDisclosure = canvas.getByRole("button", { name: "Completed, 1" });
    await expect(completedDisclosure).toHaveAttribute("aria-expanded", "false");
    await expect(canvas.queryByText("Reply to Maya")).not.toBeInTheDocument();
    await userEvent.click(completedDisclosure);
    await expect(canvas.getByText("Reply to Maya")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Completed, 1" }));
    await expect(canvas.queryByText("Reply to Maya")).not.toBeInTheDocument();
  }
};

export const Empty: Story = {
  args: { tasks: [] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("region", { name: "Monday, July 27, 2026 tasks" })
    ).toHaveAttribute("tabindex", "-1");
    await expect(canvas.getByLabelText("0 minutes remaining planned time, 0m")).toHaveTextContent(
      "0m"
    );
    await expect(canvas.getByRole("textbox", { name: /Add task to/ })).toBeVisible();
    await expect(canvas.queryByText("A clear day")).not.toBeInTheDocument();
    await expect(canvasElement.querySelector('[data-slot="empty-state"]')).not.toBeInTheDocument();
  }
};
export const UnavailablePlannedTime: Story = {
  args: { tasks: [], remainingMinutes: null },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByLabelText("Planned time unavailable")).toHaveTextContent("—");
  }
};

export const PlannedRepeatPreviews: Story = {
  args: {
    tasks: [tasks[0]!],
    emptyTitle: "A clear day",
    onDismissPlannedRepeat: fn(),
    plannedRepeatPreviews: [
      {
        key: "morning-review-2026-07-28",
        sourceTaskId: "11111111-1111-4111-8111-111111111111",
        date: "2026-07-28",
        dateLabel: "Tuesday, July 28, 2026",
        title: "Prepare the weekly review with a deliberately long title that wraps",
        notes: "Bring the metrics and decisions",
        plannedMinutes: 45,
        priority: "high",
        listName: "Work",
        listIcon: "briefcase",
        labels: [
          { name: "Focus", colorToken: "blue" },
          { name: "Review", colorToken: "violet" }
        ],
        checklistTotal: 3,
        reminderLabel: "Jul 28 · 09:00",
        reminderTimeZone: "Europe/Zagreb"
      }
    ]
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const preview = canvas.getByRole("note", {
      name: /Prepare the weekly review.*Planned repeat.*45 minutes.*High priority.*List Work.*Reminder Jul 28.*0 of 3 checklist items.*Labels Focus, Review/
    });

    await expect(preview).toBeVisible();
    await expect(preview).not.toHaveAttribute("tabindex");
    const dismiss = canvas.getByRole("button", {
      name: "Dismiss Prepare the weekly review with a deliberately long title that wraps on Tuesday, July 28, 2026"
    });
    await expect(preview.querySelector("[data-task-id]")).toBeNull();
    const previewWidth = preview.getBoundingClientRect().width;
    await waitFor(() => expect(getComputedStyle(dismiss).opacity).toBe("0"));
    dismiss.focus();
    await expect(dismiss).toHaveFocus();
    await waitFor(() => expect(getComputedStyle(dismiss).opacity).toBe("1"));
    await expect(preview.getBoundingClientRect().width).toBe(previewWidth);
    await userEvent.click(dismiss);
    await expect(args.onDismissPlannedRepeat).toHaveBeenCalledWith(
      expect.objectContaining({ date: "2026-07-28" })
    );
    const taskList = preview.closest<HTMLElement>('[data-slot="task-list"]')!;
    const canonicalTask = taskList.querySelector<HTMLElement>('[data-slot="task-card"]')!;
    await expect(getComputedStyle(taskList).rowGap).toBe("4px");
    await expect(
      preview.getBoundingClientRect().top - canonicalTask.getBoundingClientRect().bottom
    ).toBe(4);
    await expect(canvas.getByTitle("Planned repeat")).toBeVisible();
    await expect(canvas.queryByText("Planned repeat")).not.toBeInTheDocument();
    await expect(canvas.queryByText("A clear day")).not.toBeInTheDocument();
    await expect(
      canvas.getByLabelText("1 hour 30 minutes remaining planned time, 1h 30m")
    ).toHaveTextContent("1h 30m");
    firePointerSwipe(preview, { x: 260, y: 220 }, { x: 180, y: 220 });
    await expect(args.onSwipeNext).toHaveBeenCalledTimes(1);
  }
};

export const PlannedRepeatDismissPending: Story = {
  args: {
    tasks: [],
    onDismissPlannedRepeat: fn(),
    plannedRepeatPendingKeys: new Set(["morning-review-2026-07-28"]),
    plannedRepeatPreviews: [
      {
        key: "morning-review-2026-07-28",
        sourceTaskId: "11111111-1111-4111-8111-111111111111",
        date: "2026-07-28",
        dateLabel: "Tuesday, July 28, 2026",
        title: "Prepare weekly review",
        plannedMinutes: 45,
        priority: "high"
      }
    ]
  },
  play: async ({ canvasElement }) => {
    const dismiss = within(canvasElement).getByRole("button", {
      name: "Dismiss Prepare weekly review on Tuesday, July 28, 2026"
    });
    await expect(dismiss).toBeDisabled();
    await expect(dismiss).toHaveAttribute("aria-busy", "true");
    await waitFor(() => expect(getComputedStyle(dismiss).opacity).toBe("1"));
  }
};

export const PlannedRepeatDismissOffline: Story = {
  args: {
    ...PlannedRepeatDismissPending.args,
    plannedRepeatPendingKeys: new Set(),
    plannedRepeatDismissDisabled: true,
    plannedRepeatDismissDisabledReason: "Reconnect to dismiss this planned repeat"
  },
  play: async ({ canvasElement }) => {
    const dismiss = within(canvasElement).getByRole("button", {
      name: "Dismiss Prepare weekly review on Tuesday, July 28, 2026"
    });
    await expect(dismiss).toBeDisabled();
    await expect(dismiss).toHaveAttribute("title", "Reconnect to dismiss this planned repeat");
  }
};

export const WeeklyBacklog: Story = {
  args: {
    dateLabel: "Backlog",
    dateAccessibleLabel: "Weekly backlog for July 27, 2026",
    destinationId: "backlog:2026-07-27",
    tasks: [],
    isToday: false,
    emptyTitle: "Nothing waiting this week",
    emptyDescription: "Keep flexible work here until it belongs on a day."
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Nothing waiting this week")).toBeVisible();
    await expect(
      canvas.getByText("Keep flexible work here until it belongs on a day.")
    ).toBeVisible();
  }
};
export const ReadOnly: Story = { args: { readOnly: true } };
export const FutureDay: Story = {
  args: {
    dateLabel: "Tue",
    dateSubLabel: "July 28",
    dateAccessibleLabel: "Tuesday, July 28, 2026",
    destinationId: "2026-07-28",
    isToday: false
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Completed, 1" })).toHaveAttribute(
      "aria-expanded",
      "false"
    );
    await expect(canvas.queryByText("Reply to Maya")).not.toBeInTheDocument();
  }
};
export const PastDay: Story = {
  args: { isToday: false, isPast: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const day = canvas.getByRole("region", { name: "Monday, July 27, 2026 tasks" });
    const composer = day.querySelector<HTMLElement>('[data-slot="task-composer"]')!;
    const cards = Array.from(day.querySelectorAll<HTMLElement>('[data-slot="task-card"]'));
    const completedDisclosure = canvas.getByRole("button", { name: "Completed, 1" });

    await expect(day).toHaveAttribute("data-past", "true");
    await expect(canvas.getByLabelText("45 minutes remaining planned time, 45m")).toHaveTextContent(
      "45m"
    );
    await expect(getComputedStyle(completedDisclosure.parentElement!).borderTopWidth).toBe("0px");
    await expect(completedDisclosure).toHaveAttribute("aria-expanded", "true");
    await expect(getComputedStyle(composer).opacity).toBe("0.7");
    await expect(cards).toHaveLength(2);
    await expect(cards[0]).toHaveAttribute("data-deemphasized", "true");
    await expect(getComputedStyle(cards[0]!).opacity).toBe("0.7");

    canvas.getByRole("textbox", { name: /Add task to/ }).focus();
    await waitFor(() => expect(getComputedStyle(composer).opacity).toBe("1"));
  }
};
export const PastDayWithoutPlannedTime: Story = {
  args: { isToday: false, isPast: true, tasks: [] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("region", { name: "Monday, July 27, 2026 tasks" })
    ).toHaveAttribute("data-past", "true");
    await expect(canvasElement.querySelector('[data-slot="day-column-planned-time"]')).toBeNull();
  }
};
export const SwipeNavigation: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const day = canvas.getByRole("region", { name: "Monday, July 27, 2026 tasks" });
    const task = canvas.getAllByRole("article")[0];
    const composer = canvasElement.querySelector('[data-slot="task-composer"]');

    firePointerSwipe(day, { x: 260, y: 220 }, { x: 180, y: 225 });
    await expect(args.onSwipeNext).toHaveBeenCalledTimes(1);

    firePointerSwipe(day, { x: 180, y: 220 }, { x: 260, y: 218 });
    await expect(args.onSwipePrevious).toHaveBeenCalledTimes(1);

    firePointerSwipe(day, { x: 220, y: 200 }, { x: 230, y: 290 });
    await expect(args.onSwipeNext).toHaveBeenCalledTimes(1);

    if (task) {
      firePointerSwipe(task, { x: 260, y: 220 }, { x: 180, y: 220 });
    }
    await expect(args.onSwipeNext).toHaveBeenCalledTimes(1);

    if (composer) {
      firePointerSwipe(composer, { x: 260, y: 220 }, { x: 180, y: 220 });
    }
    await expect(args.onSwipeNext).toHaveBeenCalledTimes(1);
  }
};
export const Narrow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } }
};

export const ContextualPlanAction: Story = {
  args: {
    headerAction: (
      <button type="button" aria-label="Plan Monday, July 27, 2026">
        Plan
      </button>
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const header = canvasElement.querySelector<HTMLElement>('[data-slot="day-column-header"]');
    const action = canvasElement.querySelector<HTMLElement>(
      '[data-slot="day-column-header-action"]'
    );
    const plannedTime = canvasElement.querySelector<HTMLElement>(
      '[data-slot="day-column-planned-time"]'
    );
    const button = canvas.getByRole("button", { name: "Plan Monday, July 27, 2026" });
    await expect(header).not.toBeNull();
    await expect(action).not.toBeNull();
    await expect(plannedTime).not.toBeNull();
    await expect(
      Boolean(action!.compareDocumentPosition(plannedTime!) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true);
    await waitFor(() => expect(getComputedStyle(action!).opacity).toBe("0"));
    button.focus();
    await waitFor(() => expect(getComputedStyle(action!).opacity).toBe("1"));
    await expect(canvas.getByLabelText("45 minutes remaining planned time, 45m")).toBeVisible();
  }
};

export const WithRolloverCoachingNotice: Story = {
  args: {
    isToday: true,
    onAddTask: fn(),
    notice: (
      <RolloverCoachingNotice
        taskTitle="Prepare weekly review"
        currentDate="2026-07-27"
        rescheduleOptions={[{ value: "2026-07-28", label: "Tomorrow" }]}
        onKeep={fn()}
        onReschedule={fn()}
        onComplete={fn()}
        onReturnToBraindump={fn()}
      />
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const notice = canvas.getByRole("region", { name: "Still a fit for today?" });
    const composer = canvasElement.querySelector('[data-slot="task-composer"]');
    const firstTask = canvasElement.querySelector('[data-slot="task-card"]');
    await expect(notice).toBeVisible();
    await expect(firstTask).not.toBeNull();
    if (composer) {
      await expect(
        Boolean(composer.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING)
      ).toBe(true);
    }
    await expect(
      Boolean(notice.compareDocumentPosition(firstTask!) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true);
  }
};

async function pasteFile(input: HTMLElement, file: File) {
  const clipboard = new DataTransfer();
  clipboard.items.add(file);
  await userEvent.click(input);
  await userEvent.paste(clipboard);
}

/** Offline without queued attachments, the composer blocks files and still adds the task. */
export const OfflineAttachmentsBlocked: Story = {
  args: { composerAttachmentsOffline: true },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Monday, July 27, 2026" });
    await userEvent.type(input, "Plan the trip");

    await expect(canvas.getByRole("button", { name: "Attach files" })).toBeDisabled();
    await userEvent.keyboard("{Enter}");
    await expect(args.onAddTask).toHaveBeenCalledWith(
      "Plan the trip",
      expect.objectContaining({ attachments: [] }),
      expect.any(Object)
    );
  }
};

/** Offline with queued attachments (ADR 0056), a file is kept on this device to upload later. */
export const OfflineFilesSavedOnDevice: Story = {
  args: { composerAttachmentsOffline: true, composerAttachmentsSavedOnDevice: true },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Monday, July 27, 2026" });
    await pasteFile(input, new File(["image-data"], "receipt.png", { type: "image/png" }));

    await waitFor(() => expect(canvas.getByText("receipt.png")).toBeVisible());
    await expect(canvas.getByText("Uploads when online")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Attach files" })).toBeEnabled();
    await userEvent.type(input, "Plan the trip{Enter}");
    await expect(args.onAddTask).toHaveBeenCalledWith(
      "Plan the trip",
      expect.objectContaining({
        attachments: [expect.objectContaining({ kind: "file" })]
      }),
      expect.any(Object)
    );
  }
};
