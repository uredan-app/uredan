import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";

import { MarkdownContent } from "./markdown-content";

const meta = {
  title: "Product/MarkdownContent",
  component: MarkdownContent,
  decorators: [
    (Story) => (
      <div className="w-[min(34rem,calc(100vw-2rem))] rounded-lg border border-border p-4">
        <Story />
      </div>
    )
  ],
  args: {
    children:
      "## Launch notes\n\n- [x] Review **scope**\n- [ ] Share [the brief](https://example.com/a/very/long/path)\n\n| Owner | State |\n| --- | --- |\n| Ana | Ready |",
    variant: "notes"
  }
} satisfies Meta<typeof MarkdownContent>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Notes: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("heading", { name: "Launch notes" })).toBeVisible();
    await expect(canvas.getAllByRole("checkbox")[0]).toBeChecked();
    await expect(canvas.getByRole("link", { name: "the brief" })).toHaveAttribute(
      "href",
      "https://example.com/a/very/long/path"
    );
    await expect(canvas.getByRole("table")).toBeVisible();
  }
};

export const CompactTitle: Story = {
  args: {
    children: "Review **launch** at https://example.com/a/very/long/path",
    variant: "title"
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("launch").tagName).toBe("STRONG");
    await expect(canvas.getByRole("link")).toHaveTextContent("example.com/a…");
  }
};
