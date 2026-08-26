import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { TaskGroupingDialog } from "./task-grouping-dialog";

const submit = fn();

const meta = {
  title: "Product/TaskGroupingDialog",
  component: TaskGroupingDialog,
  args: {
    count: 3,
    onOpenChange: fn(),
    onSubmit: submit,
    open: true
  }
} satisfies Meta<typeof TaskGroupingDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async () => {
    submit.mockClear();
    const body = within(document.body);
    const title = body.getByRole("textbox", { name: "Parent task title" });
    await expect(
      body.getByText(/move inside its checklist and keep their task details/)
    ).toBeVisible();
    await expect(title).toHaveFocus();
    await userEvent.type(title, "Prepare launch{Enter}");
    await expect(submit).toHaveBeenCalledWith("Prepare launch");
  }
};

export const Pending: Story = {
  args: { saving: true }
};

export const Error: Story = {
  args: { error: "A selected task changed. Refresh and try again." }
};

let resolveDelayedSuggestion: ((title: string) => void) | null = null;
const delayedSuggestion = fn(
  () =>
    new Promise<string>((resolve) => {
      resolveDelayedSuggestion = resolve;
    })
);

export const SuggestionNeverOverwritesTyping: Story = {
  args: { onSuggestTitle: delayedSuggestion },
  play: async ({ args }) => {
    const body = within(document.body);
    const title = body.getByRole("textbox", { name: "Parent task title" });
    await userEvent.type(title, "My launch plan");
    await waitFor(async () => {
      await expect(args.onSuggestTitle).toHaveBeenCalledOnce();
    });
    resolveDelayedSuggestion?.("AI launch plan");
    await waitFor(async () => {
      await expect(title).toHaveValue("My launch plan");
    });
  }
};
