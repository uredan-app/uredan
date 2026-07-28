import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";

import { Calendar } from "./calendar";

const selectedDate = new Date(2026, 6, 28);
const onSelect = fn();

const meta = {
  title: "Primitives/Calendar",
  component: Calendar,
  parameters: { layout: "centered" },
  args: {
    mode: "single",
    defaultMonth: selectedDate,
    selected: selectedDate,
    onSelect
  }
} satisfies Meta<typeof Calendar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SingleDate: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const day = canvas.getByRole("button", {
      name: /Thursday, July 30/
    });

    await expect(day.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
    await expect(day.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await userEvent.click(day);

    await expect(onSelect).toHaveBeenCalled();
    await expect(onSelect.mock.calls.at(-1)?.[0]).toEqual(new Date(2026, 6, 30));
  }
};

export const BoundedRange: Story = {
  args: {
    disabled: [{ before: new Date(2026, 6, 28) }, { after: new Date(2026, 7, 3) }]
  },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("button", {
        name: /Monday, July 27/
      })
    ).toBeDisabled();
  }
};

export const Narrow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  args: {
    className: "max-w-full [--cell-size:2.5rem]"
  }
};
