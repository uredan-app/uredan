import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";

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
    priority: "high",
    listName: "Work",
    labels: [{ name: "Done", colorToken: "green" }],
    completed: true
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
      name: "2 hours 15 minutes remaining planned time"
    });

    await userEvent.hover(trigger);
    await waitFor(() => expect(body.getByRole("dialog", { name: "Time breakdown" })).toBeVisible());
    const hoverDialog = body.getByRole("dialog", { name: "Time breakdown" });
    const lists = within(within(hoverDialog).getByRole("region", { name: "Lists" }));
    await expect(lists.getByText("Work")).toBeVisible();
    await expect(lists.getByText("2 tasks · 1h 30m", { exact: true })).toBeVisible();
    await expect(lists.getByText("1 task · 0m", { exact: true })).toBeVisible();
    await expect(within(hoverDialog).getByText("Focus")).toBeVisible();
    await expect(within(hoverDialog).getByText("Client")).toBeVisible();
    await expect(within(hoverDialog).getByText("No labels")).toBeVisible();
    await expect(within(hoverDialog).getByText("High priority")).toBeVisible();
    await expect(within(hoverDialog).queryByText("Done")).not.toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(trigger);
    await expect(body.getByRole("dialog", { name: "Time breakdown" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  }
};

export const WithoutDurations: Story = {
  args: {
    items: [
      {
        plannedMinutes: null,
        priority: "none",
        listName: "Someday",
        labels: [{ name: "Waiting", colorToken: "stone" }]
      }
    ]
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "0 minutes remaining planned time" }));
    const dialog = body.getByRole("dialog", { name: "Time breakdown" });
    await expect(within(dialog).getAllByText("1 task · 0m", { exact: true })).toHaveLength(3);
    await expect(
      within(dialog).queryByText("No remaining planned time for this day.")
    ).not.toBeInTheDocument();
  }
};

export const Empty: Story = {
  args: { items: [] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "0 minutes remaining planned time" }));
    await waitFor(() =>
      expect(body.getByText("No remaining planned time for this day.")).toBeVisible()
    );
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
    triggerAriaDescription: "2 hours 15 minutes remaining planned time. Show time breakdown",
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
        within(canvasElement.ownerDocument.body).getByRole("dialog", { name: "Time breakdown" })
      ).toBeVisible()
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  }
};
