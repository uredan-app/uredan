import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";

import { DayTimeBreakdown, type DayTimeBreakdownItem } from "./day-time-breakdown";

const items = [
  {
    plannedMinutes: 60
  },
  {
    plannedMinutes: 30
  },
  {
    plannedMinutes: 45
  },
  {
    plannedMinutes: 20,
    completed: true
  },
  { plannedMinutes: null }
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
      name: "2 hours 15 minutes remaining planned time"
    });

    await userEvent.hover(trigger);
    await waitFor(() =>
      expect(body.getByRole("dialog", { name: "Task completion" })).toBeVisible()
    );
    const hoverDialog = body.getByRole("dialog", { name: "Task completion" });
    const completion = within(within(hoverDialog).getByRole("region", { name: "Completion" }));
    await expect(completion.getByText("Completed")).toBeVisible();
    await expect(completion.getByText("1 task · 20m", { exact: true })).toBeVisible();
    await expect(completion.getByText("Remaining")).toBeVisible();
    await expect(completion.getByText("4 tasks · 2h 15m", { exact: true })).toBeVisible();
    await expect(within(hoverDialog).getByText(/1 of 5 tasks completed/)).toBeVisible();
    await expect(
      completion
        .getByText("Completed")
        .closest("li")
        ?.querySelector('[data-segment-bar="completed"]')
    ).toHaveAttribute("style", "width: 20%;");
    await expect(
      completion
        .getByText("Remaining")
        .closest("li")
        ?.querySelector('[data-segment-bar="remaining"]')
    ).toHaveAttribute("style", "width: 80%;");
    await expect(within(hoverDialog).queryByText("Lists")).not.toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(trigger);
    await expect(body.getByRole("dialog", { name: "Task completion" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  }
};

export const WithoutDurations: Story = {
  args: {
    items: [
      {
        plannedMinutes: null
      }
    ]
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "0 minutes remaining planned time" }));
    const dialog = body.getByRole("dialog", { name: "Task completion" });
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(within(dialog).getByText("0 tasks · 0m", { exact: true })).toBeVisible();
    await expect(within(dialog).getByText("1 task · 0m", { exact: true })).toBeVisible();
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
        completed: true
      }
    ]
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "0 minutes remaining planned time" }));
    const dialog = body.getByRole("dialog", { name: "Task completion" });
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(within(dialog).getByText("1 task · 30m", { exact: true })).toBeVisible();
    await expect(within(dialog).getByText("0 tasks · 0m", { exact: true })).toBeVisible();
    await expect(within(dialog).getByText(/1 of 1 task completed/)).toBeVisible();
    await userEvent.keyboard("{Escape}");
  }
};

export const Empty: Story = {
  args: { items: [] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "0 minutes remaining planned time" }));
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
        <span className="block text-xs font-semibold">Today</span>
        <span aria-hidden="true" className="mt-0.5 block text-[0.6875rem] font-normal">
          2h 15m
        </span>
      </>
    ),
    triggerAriaLabel: "Monday, July 27, 2026",
    triggerAriaDescription: "2 hours 15 minutes remaining planned time. Show task completion",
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
      name: "Monday, July 27, 2026"
    });
    await expect(trigger).toHaveAttribute("aria-current", "date");
    await expect(trigger).toHaveTextContent("Today2h 15m");
    const bounds = trigger.getBoundingClientRect();
    expect(bounds.width).toBeGreaterThanOrEqual(44);
    expect(bounds.height).toBeGreaterThanOrEqual(44);
    await userEvent.click(trigger);
    await waitFor(() =>
      expect(
        within(canvasElement.ownerDocument.body).getByRole("dialog", { name: "Task completion" })
      ).toBeVisible()
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  }
};
