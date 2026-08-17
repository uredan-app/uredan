import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";

import { TaskOriginLink } from "./task-origin-link";

const meta = {
  title: "Product/TaskOriginLink",
  component: TaskOriginLink,
  decorators: [
    (Story) => (
      <div className="w-64 rounded-lg bg-card p-2">
        <Story />
      </div>
    )
  ],
  args: {
    taskTitle: "Weekly product review",
    origin: {
      kind: "google_calendar",
      externalHref: "https://calendar.google.com/calendar/event?eid=opaque"
    }
  }
} satisfies Meta<typeof TaskOriginLink>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Linked: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const link = canvas.getByRole("link", {
      name: "Open source event for Weekly product review in Google Calendar"
    });
    await expect(canvas.getByText("Google Calendar")).not.toBeVisible();
    await expect(
      link.querySelector('img[src="/providers/google-calendar.svg"]')
    ).toBeInTheDocument();
    await expect(link).toHaveAttribute(
      "href",
      "https://calendar.google.com/calendar/event?eid=opaque"
    );
    await userEvent.tab();
    await expect(link).toHaveFocus();
    await expect(link.getBoundingClientRect().width).toBeGreaterThanOrEqual(32);
    await expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(32);
  }
};

export const NarrowTouchTarget: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const link = within(canvasElement).getByRole("link");
    await expect(link.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
    await expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
  }
};

export const MissingOrUnsafeLink: Story = {
  args: {
    origin: { kind: "google_calendar", externalHref: "https://example.com/calendar/event" }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("link")).not.toBeInTheDocument();
    await expect(
      canvas.getByRole("img", { name: "Created from Google Calendar: Weekly product review" })
    ).toBeVisible();
    await expect(canvas.getByText("Google Calendar")).not.toBeVisible();
  }
};
