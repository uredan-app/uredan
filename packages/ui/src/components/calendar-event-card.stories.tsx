import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";

import { CalendarEventCard } from "./calendar-event-card";

const event = {
  id: "748af630-a21e-4cea-bb2d-563d56a0e8fd",
  title: "Weekly product review",
  kind: "timed" as const,
  startMinutes: 600,
  endMinutes: 645,
  providerLabel: "Google Calendar",
  calendarLabel: "Work",
  calendarColor: "#8B5CF6",
  accountLabel: "alex@example.com",
  availability: "busy" as const,
  externalHref: "https://calendar.google.com/calendar/event?eid=opaque"
};

const meta = {
  title: "Product/CalendarEventCard",
  component: CalendarEventCard,
  decorators: [
    (Story) => (
      <div className="w-80">
        <Story />
      </div>
    )
  ],
  args: { event, onCreateTask: fn(), onDismiss: fn() }
} satisfies Meta<typeof CalendarEventCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const TimedBusy: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("10:00–10:45")).toBeVisible();
    await expect(canvas.getByText("Work · Busy")).toBeVisible();
    await expect(
      canvasElement.querySelector<HTMLElement>('[data-slot="calendar-event-card"]')
    ).toHaveStyle({ borderLeftColor: "#8B5CF6" });
    await userEvent.tab();
    await expect(canvas.getByRole("link", { name: /Open Weekly product review/ })).toHaveFocus();
    await userEvent.tab();
    await expect(
      canvas.getByRole("button", { name: /Dismiss Weekly product review/ })
    ).toHaveFocus();
    const dismissButton = canvas.getByRole("button", { name: /Dismiss Weekly product review/ });
    const createButton = canvas.getByRole("button", { name: /Create task from/ });
    await expect(dismissButton).toHaveAttribute(
      "title",
      "Dismiss Weekly product review from Planner"
    );
    await expect(createButton).toHaveAttribute("title", "Create task from Weekly product review");
    await expect(dismissButton).toHaveClass("size-8", "text-muted-foreground");
    await expect(createButton).toHaveClass("size-8", "text-muted-foreground");
    await expect(canvas.queryByText("Dismiss")).not.toBeInTheDocument();
    await expect(canvas.queryByText("Create task")).not.toBeInTheDocument();
    await userEvent.click(createButton);
    await expect(args.onCreateTask).toHaveBeenCalledWith(event);
  }
};

export const AllDayFree: Story = {
  args: {
    event: { ...event, kind: "all-day", title: "Team offsite", availability: "free" }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("All day")).toBeVisible();
    await expect(canvas.getByText("Work · Free")).toBeVisible();
  }
};

export const LastConfirmedDisabled: Story = {
  args: {
    event: { ...event, stale: true, staleLabel: "Last confirmed Aug 10, 10:00" },
    disabled: true
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/Last confirmed Aug 10/)).toBeVisible();
    await expect(canvas.getByRole("button", { name: /Create task from/ })).toBeDisabled();
    await expect(canvas.getByRole("button", { name: /Dismiss/ })).toBeDisabled();
  }
};

export const Pending: Story = {
  args: { pending: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const createButton = canvas.getByRole("button", { name: /Create task from/ });
    await expect(createButton).toBeDisabled();
    await expect(createButton).toHaveAttribute("aria-busy", "true");
    await expect(createButton.querySelector(".animate-spin")).toBeInTheDocument();
  }
};
