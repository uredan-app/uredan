import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, userEvent, within } from "storybook/test";

import { ColorPicker } from "./color-picker";

const swatches = [
  { label: "Stone", value: "#78716C" },
  { label: "Blue", value: "#3B82F6" },
  { label: "Teal", value: "#14B8A6" },
  { label: "Green", value: "#22C55E" },
  { label: "Amber", value: "#F59E0B" },
  { label: "Orange", value: "#F97316" },
  { label: "Rose", value: "#F43F5E" },
  { label: "Violet", value: "#8B5CF6" }
] as const;

function ColorPickerExample({ disabled = false }: { disabled?: boolean }) {
  const [value, setValue] = useState("#3B82F6");
  return (
    <div className="w-80 rounded-lg border bg-popover p-4">
      <ColorPicker
        value={value}
        onValueChange={setValue}
        swatches={swatches}
        allowCustom
        disabled={disabled}
        label="Calendar color"
      />
    </div>
  );
}

const meta = {
  title: "Primitives/ColorPicker",
  component: ColorPickerExample,
  parameters: { layout: "centered" }
} satisfies Meta<typeof ColorPickerExample>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const amber = canvas.getByRole("button", { name: "Amber, #F59E0B" });
    await userEvent.click(amber);
    await expect(amber).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(canvas.getByRole("button", { name: /Custom color/ }));
    const hex = canvas.getByRole("textbox", { name: "Hex color" });
    await userEvent.clear(hex);
    await userEvent.type(hex, "#336699{Enter}");
    await expect(canvas.getByText("Selected custom color, #336699")).toBeVisible();
  }
};

export const Keyboard: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: /Custom color/ }));
    const spectrum = canvas.getByRole("slider", { name: "Color saturation and brightness" });
    spectrum.focus();
    await userEvent.keyboard("{ArrowLeft}{ArrowUp}");
    await expect(spectrum).toHaveFocus();
  }
};

export const Disabled: Story = { render: () => <ColorPickerExample disabled /> };

export const Narrow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  render: () => (
    <div className="w-[19rem]">
      <ColorPickerExample />
    </div>
  )
};
