import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";

import { CustomIconField } from "./custom-icon-field";
import { LabelColorIcon } from "./task-label-picker";

const uploadedIcon =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nE8AAAAASUVORK5CYII=";

const meta = {
  title: "Product/CustomIconField",
  component: CustomIconField,
  args: {
    subject: "label",
    preview: <LabelColorIcon colorToken="blue" icon="flag" className="size-8" />,
    hasCustomIcon: false,
    onSelect: fn(),
    onRemove: fn()
  },
  decorators: [
    (Story) => (
      <div className="w-[min(24rem,calc(100vw-2rem))]">
        <Story />
      </div>
    )
  ],
  tags: ["autodocs"]
} satisfies Meta<typeof CustomIconField>;

export default meta;
type Story = StoryObj<typeof meta>;

export const StandardIcon: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByLabelText("Upload icon: custom label icon")).toBeEnabled();
    // Nothing is stored yet, so removal would be a pointless write.
    await expect(
      canvas.getByRole("button", { name: "Use standard icon: remove the custom label icon" })
    ).toBeDisabled();
  }
};

export const UploadedIcon: Story = {
  args: {
    hasCustomIcon: true,
    preview: (
      <LabelColorIcon
        colorToken="blue"
        icon="flag"
        customIconUrl={uploadedIcon}
        className="size-8"
      />
    )
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Use standard icon: remove the custom label icon" })
    );
    await expect(args.onRemove).toHaveBeenCalled();
  }
};

export const Saving: Story = {
  args: { saving: true, hasCustomIcon: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Saving…")).toBeVisible();
    await expect(canvas.getByLabelText("Saving…: custom label icon")).toBeDisabled();
  }
};

export const KeyboardFocus: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByLabelText("Upload icon: custom label icon");
    // The input is visually hidden, so its styled label must carry the focus ring.
    input.focus();
    await expect(input).toHaveFocus();
    await expect(input.closest("label")).toHaveClass(/has-\[:focus-visible\]:ring-2/);
  }
};

export const Offline: Story = {
  args: {
    disabled: true,
    note: "Connect to the internet to change a custom label icon."
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByLabelText("Upload icon: custom label icon")).toBeDisabled();
    await expect(
      canvas.getByText("Connect to the internet to change a custom label icon.")
    ).toBeVisible();
  }
};
