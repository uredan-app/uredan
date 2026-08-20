import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { useState } from "react";

import { BraindumpToggle } from "./braindump-toggle";

function ToggleDemo({
  count = 0,
  initialExpanded = true
}: {
  count?: number;
  initialExpanded?: boolean;
}) {
  const [expanded, setExpanded] = useState(initialExpanded);

  return (
    <>
      <BraindumpToggle
        expanded={expanded}
        count={count}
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
    await userEvent.click(toggle);
    await expect(canvas.getByRole("button", { name: "Show Braindump" })).toHaveAttribute(
      "aria-expanded",
      "false"
    );
    await expect(toggle).toHaveFocus();
  }
};

export const Collapsed: Story = {
  render: () => <ToggleDemo initialExpanded={false} />
};

export const WithCount: Story = {
  render: () => <ToggleDemo count={12} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Hide Braindump, 12 tasks" })).toBeVisible();
    await expect(canvasElement.querySelector("[data-braindump-toggle-count]")).toHaveTextContent(
      "12"
    );
  }
};
