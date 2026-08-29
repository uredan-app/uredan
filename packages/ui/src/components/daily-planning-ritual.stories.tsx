import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { DailyPlanningRitual } from "./daily-planning-ritual";

const tasks = [
  {
    id: "rolled",
    title: "Finish proposal",
    plannedMinutes: 90,
    rolloverCount: 2,
    source: "today" as const
  },
  {
    id: "today",
    title: "Reply to project notes",
    plannedMinutes: 30,
    rolloverCount: 0,
    source: "today" as const
  },
  {
    id: "braindump",
    title: "Book dentist appointment",
    plannedMinutes: null,
    rolloverCount: 0,
    source: "braindump" as const
  }
];

const meta = {
  title: "Product/DailyPlanningRitual",
  component: DailyPlanningRitual,
  args: {
    open: true,
    step: "review",
    completed: false,
    capacityMinutes: 360,
    tasks,
    onOpenChange: fn(),
    onChangeStep: fn(),
    onFinish: fn(),
    onAddToToday: fn(),
    onMoveToBraindump: fn(),
    onSetDuration: fn(),
    onMoveTask: fn()
  }
} satisfies Meta<typeof DailyPlanningRitual>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Review: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body);
    const heading = canvas.getByRole("heading", { name: "Start with what carried forward" });
    await expect(heading).toBeVisible();
    await waitFor(() => expect(heading).toHaveFocus());
    await userEvent.tab();
    await expect(canvas.getByRole("button", { name: "Exit" })).toHaveFocus();
    await userEvent.click(canvas.getByRole("button", { name: "Continue" }));
    await expect(args.onChangeStep).toHaveBeenCalledWith("choose");
  }
};

export const NarrowChoose: Story = {
  args: { step: "choose" },
  globals: { viewport: { value: "mobile1", isRotated: false } }
};

export const OverCapacity: Story = {
  args: { step: "balance", capacityMinutes: 90 }
};

export const ReadOnly: Story = {
  args: { step: "estimate", readOnly: true }
};

export const Loading: Story = {
  args: { step: "choose", busy: true }
};

export const ErrorAndPartialBraindump: Story = {
  args: {
    step: "choose",
    braindumpPartial: true,
    error: "Daily planning progress could not be saved. Try again."
  }
};

export const Empty: Story = {
  args: { tasks: [] }
};

export const Completed: Story = {
  args: { step: "order", completed: true }
};

export const ReducedMotion: Story = {
  args: { step: "order" },
  parameters: { reducedMotion: "reduce" }
};
