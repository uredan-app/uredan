import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { DayTimeBreakdown, type DayTimeBreakdownItem } from "./day-time-breakdown";

const items = [
  {
    plannedMinutes: 60,
    priority: "high",
    listName: "Work",
    labels: [
      { name: "Focus", colorToken: "blue" },
      { name: "Client", colorToken: "violet" }
    ]
  },
  {
    plannedMinutes: 30,
    priority: "medium",
    listName: "Work",
    labels: [{ name: "Focus", colorToken: "blue" }]
  },
  {
    plannedMinutes: 45,
    priority: "low",
    listName: "Personal",
    labels: []
  },
  {
    plannedMinutes: 20,
    completed: true,
    priority: "high",
    listName: "Work",
    labels: [{ name: "Done", colorToken: "green" }]
  },
  { plannedMinutes: null, priority: "none", listName: null, labels: [] }
] satisfies DayTimeBreakdownItem[];

const meta = {
  title: "Product/DayTimeBreakdown",
  component: DayTimeBreakdown,
  parameters: { layout: "centered" },
  args: {
    dateLabel: "Monday, July 27, 2026",
    items,
    triggerClassName: "min-h-8 px-2 text-xs text-muted-foreground"
  }
} satisfies Meta<typeof DayTimeBreakdown>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", {
      name: "2 hours 15 minutes remaining planned time, 2h 15m"
    });

    await userEvent.hover(trigger);
    await waitFor(() => expect(body.getByRole("dialog", { name: "Task progress" })).toBeVisible());
    const hoverDialog = body.getByRole("dialog", { name: "Task progress" });
    const overall = within(within(hoverDialog).getByRole("region", { name: "Overall progress" }));
    await expect(overall.getByText("1 of 5 tasks completed")).toBeVisible();
    await expect(overall.getByText("2h 15m remaining")).toBeVisible();
    await expect(
      within(hoverDialog)
        .getByRole("region", { name: "Overall progress" })
        .querySelector("[data-overall-progress]")
    ).toHaveAttribute("style", "width: 20%;");

    const lists = within(within(hoverDialog).getByRole("region", { name: "Lists" }));
    const work = lists.getByText("Work").closest("li");
    await expect(work).toHaveTextContent("Work1/3 completed1h 30m remaining");
    await expect(work?.querySelector('[data-segment-progress="Work"]')).toHaveAttribute(
      "style",
      "width: 33.3333%;"
    );
    await expect(lists.getByText("Personal").closest("li")).toHaveTextContent(
      "Personal0/1 completed45m remaining"
    );
    await expect(lists.getByText("No list").closest("li")).toHaveTextContent(
      "No list0/1 completed0m remaining"
    );

    const labels = within(within(hoverDialog).getByRole("region", { name: "Labels" }));
    await expect(labels.getByText("Focus").closest("li")).toHaveTextContent(
      "Focus0/2 completed1h 30m remaining"
    );
    await expect(labels.getByText("Done").closest("li")).toHaveTextContent(
      "Done1/1 completed0m remaining"
    );

    const priority = within(within(hoverDialog).getByRole("region", { name: "Priority" }));
    await expect(priority.getByText("High priority").closest("li")).toHaveTextContent(
      "High priority1/2 completed1h remaining"
    );

    await userEvent.keyboard("{Escape}");
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(trigger);
    await waitFor(() => expect(body.getByRole("dialog", { name: "Task progress" })).toBeVisible());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  }
};

export const BelowCapacity: Story = {
  args: {
    dailyCapacityMinutes: 180,
    planningAction: { label: "Plan today", onSelect: fn() }
  }
};

export const EqualCapacity: Story = {
  args: { dailyCapacityMinutes: 135 }
};

export const BeyondCapacity: Story = {
  args: { dailyCapacityMinutes: 90 }
};

export const WithoutDurations: Story = {
  args: {
    items: [
      {
        plannedMinutes: null,
        priority: "none"
      }
    ]
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      canvas.getByRole("button", { name: "0 minutes remaining planned time, 0m" })
    );
    const dialog = body.getByRole("dialog", { name: "Task progress" });
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(within(dialog).getByText("0 of 1 task completed", { exact: true })).toBeVisible();
    await expect(within(dialog).getAllByText("0/1 completed", { exact: true })).toHaveLength(3);
    await expect(within(dialog).getAllByText("0m remaining", { exact: true })).toHaveLength(4);
    await expect(
      within(dialog).queryByText("No tasks to summarize for this day.")
    ).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
  }
};

export const CompletedOnly: Story = {
  args: {
    items: [
      {
        plannedMinutes: 30,
        completed: true,
        priority: "high",
        listName: "Done",
        labels: [{ name: "Finished", colorToken: "green" }]
      }
    ]
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      canvas.getByRole("button", { name: "0 minutes remaining planned time, 0m" })
    );
    const dialog = body.getByRole("dialog", { name: "Task progress" });
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(within(dialog).getByText("1 of 1 task completed", { exact: true })).toBeVisible();
    await expect(within(dialog).getAllByText("1/1 completed", { exact: true })).toHaveLength(3);
    await expect(within(dialog).getAllByText("0m remaining", { exact: true })).toHaveLength(4);
    await userEvent.keyboard("{Escape}");
  }
};

export const Empty: Story = {
  args: { items: [] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      canvas.getByRole("button", { name: "0 minutes remaining planned time, 0m" })
    );
    await waitFor(() =>
      expect(body.getByText("No tasks to summarize for this day.")).toBeVisible()
    );
    await userEvent.keyboard("{Escape}");
  }
};

export const Unavailable: Story = {
  args: { items: [], totalMinutes: null },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByLabelText("Planned time unavailable")).toHaveTextContent("—");
    await expect(canvas.queryByRole("button")).not.toBeInTheDocument();
  }
};

export const NarrowTouchTarget: Story = {
  args: {
    triggerContent: (
      <>
        <span className="block text-xs font-semibold">Today</span>{" "}
        <span aria-hidden="true" className="mt-0.5 block text-[0.6875rem] font-normal">
          2h 15m
        </span>
      </>
    ),
    triggerAriaLabel: "Monday, July 27, 2026: Today 2h 15m",
    triggerAriaDescription: "2 hours 15 minutes remaining planned time. Show task progress",
    triggerAriaCurrent: "date",
    openOnHover: false,
    triggerClassName: "min-h-11 min-w-28 flex-col bg-primary px-2 text-primary-foreground"
  },
  parameters: {
    viewport: { defaultViewport: "mobile1" },
    chromatic: { prefersReducedMotion: "reduce" }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", {
      name: "Monday, July 27, 2026: Today 2h 15m"
    });
    await expect(trigger).toHaveAttribute("aria-current", "date");
    await expect(trigger).toHaveTextContent("Today 2h 15m");
    const bounds = trigger.getBoundingClientRect();
    expect(bounds.width).toBeGreaterThanOrEqual(44);
    expect(bounds.height).toBeGreaterThanOrEqual(44);
    await userEvent.click(trigger);
    await waitFor(() =>
      expect(
        within(canvasElement.ownerDocument.body).getByRole("dialog", { name: "Task progress" })
      ).toBeVisible()
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  }
};
