import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { useState } from "react";

import { MarkdownEditor, type MarkdownEditorProps } from "./markdown-editor";

function ControlledEditor(props: MarkdownEditorProps) {
  const [value, setValue] = useState(props.value);
  return <MarkdownEditor {...props} value={value} onValueChange={setValue} />;
}

const meta = {
  title: "Product/MarkdownEditor",
  component: MarkdownEditor,
  render: (args) => <ControlledEditor {...args} />,
  decorators: [
    (Story) => (
      <div className="w-[min(36rem,calc(100vw-1rem))]">
        <Story />
      </div>
    )
  ],
  args: {
    value: "Remember the launch brief.",
    onValueChange: () => undefined,
    label: "Notes",
    placeholder: "Add notes"
  }
} satisfies Meta<typeof MarkdownEditor>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WriteAndPreview: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const editor = canvas.getByRole("textbox");
    await userEvent.click(editor);
    await userEvent.keyboard("{Control>}a{/Control}");
    await userEvent.click(canvas.getByRole("button", { name: "Bold" }));
    await expect(editor).toHaveValue("**Remember the launch brief.**");
    await userEvent.click(canvas.getByRole("button", { name: "Preview" }));
    await expect(canvas.getByText("Remember the launch brief.").tagName).toBe("STRONG");
  }
};

export const NarrowViewport: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  args: {
    value:
      "## Next step\n\n- Review the plan\n- Open https://example.com/launch/readiness/checklist"
  },
  play: async ({ canvasElement }) => {
    const toolbar = within(canvasElement).getByRole("toolbar", {
      name: "Notes Markdown formatting"
    });
    await expect(toolbar.scrollWidth).toBeLessThanOrEqual(toolbar.clientWidth + 1);
  }
};

export const ReadOnly: Story = {
  args: { value: "Read the **saved** [brief](https://example.com/brief).", disabled: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("textbox")).not.toBeInTheDocument();
    await expect(canvas.getByRole("link", { name: "brief" })).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Write" })).toBeDisabled();
  }
};
