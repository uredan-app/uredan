import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { useState } from "react";

import { BraindumpToggle } from "./braindump-toggle";

function ToggleDemo({ initialExpanded = true }: { initialExpanded?: boolean }) {
  const [expanded, setExpanded] = useState(initialExpanded);

  return (
    <>
      <BraindumpToggle
        expanded={expanded}
        panelId="storybook-braindump"
        onClick={() => setExpanded((current) => !current)}
      />
      <div id="storybook-braindump" hidden={!expanded}>
        Braindump panel
      </div>
    </>
  );
}

const meta = {
  title: "Product/BraindumpToggle",
  component: BraindumpToggle,
  args: {
    expanded: true,
    panelId: "storybook-braindump"
  },
  render: () => <ToggleDemo />
} satisfies Meta<typeof BraindumpToggle>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Expanded: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const toggle = canvas.getByRole("button", { name: "Hide Braindump" });
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(canvasElement.querySelector("[data-braindump-toggle-icon]")).toBeVisible();
    await expect(canvasElement.querySelector("[data-braindump-toggle-count]")).toBeNull();
    await userEvent.click(toggle);
    await expect(canvas.getByRole("button", { name: "Show Braindump" })).toHaveAttribute(
      "aria-expanded",
      "false"
    );
    await expect(toggle).toHaveFocus();
  }
};

export const Collapsed: Story = {
  render: () => <ToggleDemo initialExpanded={false} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Show Braindump" })).toBeVisible();
    await expect(canvasElement.querySelector("[data-braindump-toggle-count]")).toBeNull();
  }
};
