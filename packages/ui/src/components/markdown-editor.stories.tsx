import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { useState } from "react";

import { MarkdownEditor, type MarkdownEditorProps } from "./markdown-editor";

function ControlledEditor(props: MarkdownEditorProps) {
  const [value, setValue] = useState(props.value);
  return (
    <div>
      <MarkdownEditor {...props} value={value} onValueChange={setValue} />
      <output data-testid="markdown-value" className="sr-only">
        {value}
      </output>
    </div>
  );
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

export const DirectFormatting: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const toolbar = canvas.getByRole("toolbar", { name: "Notes formatting" });
    await expect(toolbar).toBeVisible();
    const bold = within(toolbar).getByRole("button", { name: /bold/i });
    await expect(bold).toBeVisible();
    const editor = await canvas.findByRole("textbox", { name: "Notes" });
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    );
    await userEvent.click(editor);
    await expect(editor).toHaveFocus();
    await userEvent.keyboard("{Control>}a{/Control}");
    await userEvent.click(bold);
    await waitFor(() =>
      expect(canvas.getByTestId("markdown-value")).toHaveTextContent(
        "**Remember the launch brief.**"
      )
    );
    await expect(canvas.getByText("Remember the launch brief.").tagName).toBe("STRONG");
  }
};

export const BlockToolbarControls: Story = {
  args: { value: "Prepare the launch notes." },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);
    const toolbar = canvas.getByRole("toolbar", { name: "Notes formatting" });
    const blockType = within(toolbar).getByRole("combobox", { name: "Block type" });
    const bulletedList = within(toolbar).getByRole("button", { name: "Bulleted list" });
    const insertBlock = within(toolbar).getByRole("button", { name: "Insert block" });

    await expect(blockType).toBeVisible();
    await expect(getComputedStyle(blockType).boxShadow).toBe("none");
    blockType.focus();
    await expect(blockType).toHaveFocus();
    await expect(getComputedStyle(blockType).outlineWidth).toBe("2px");
    await expect(bulletedList).toBeVisible();
    await expect(insertBlock).toBeVisible();
    await expect(
      within(toolbar).queryByRole("button", { name: /indent/i })
    ).not.toBeInTheDocument();
    for (const button of within(toolbar).getAllByRole("button")) {
      await expect(getComputedStyle(button).borderWidth).toBe("0px");
      await expect(getComputedStyle(button).boxShadow).toBe("none");
    }

    const editor = await canvas.findByRole("textbox", { name: "Notes" });
    await userEvent.click(editor);
    await userEvent.keyboard("{Control>}a{/Control}");
    await userEvent.click(bulletedList);
    await waitFor(() =>
      expect(canvas.getByTestId("markdown-value")).toHaveTextContent("* Prepare the launch notes.")
    );
    await expect(bulletedList).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(insertBlock);
    const divider = await documentBody.findByRole("menuitem", { name: "Divider" });
    await userEvent.click(divider);
    await waitFor(() => expect(canvas.getByTestId("markdown-value")).toHaveTextContent("***"));
  }
};

export const NarrowViewport: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  args: {
    value:
      "## Next step\n\n- Review the plan\n- Open https://example.com/launch/readiness/checklist"
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const editor = await canvas.findByRole("textbox", { name: "Notes" });
    const editorContainer = editor.closest("[data-slot='markdown-editor']");
    const toolbar = canvas.getByRole("toolbar", { name: "Notes formatting" });
    await expect(editorContainer?.scrollWidth).toBeLessThanOrEqual(
      (editorContainer?.clientWidth ?? 0) + 1
    );
    await expect(toolbar.scrollWidth).toBeLessThanOrEqual(toolbar.clientWidth + 1);
  }
};

export const GitHubFlavoredBlocks: Story = {
  args: {
    value:
      "## Launch readiness\n\n- [ ] Review the **plan**\n- [x] Link the [brief](https://example.com/brief)\n\n| Owner | Status |\n| --- | --- |\n| Ana | Ready |\n\n> Keep the handoff concise.\n\n---\n\n```ts\nconst ready = true;\n```"
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const checklistItem = await canvas.findByRole("checkbox", {
      name: "Mark complete: Review the plan"
    });
    await userEvent.click(checklistItem);
    await waitFor(() =>
      expect(canvas.getByTestId("markdown-value")).toHaveTextContent("* [x] Review the **plan**")
    );
  }
};

export const ReadOnly: Story = {
  args: { value: "Read the **saved** [brief](https://example.com/brief).", disabled: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("textbox")).not.toBeInTheDocument();
    await expect(canvas.getByRole("link", { name: "brief" })).toBeVisible();
    await expect(canvas.queryByRole("button")).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("toolbar", { name: "Notes formatting" })
    ).not.toBeInTheDocument();
  }
};
