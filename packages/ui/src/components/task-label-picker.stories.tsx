import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import {
  TASK_LABEL_COLOR_TOKENS,
  TaskLabelPicker,
  TaskLabelPickerPopover,
  type TaskLabelOption
} from "./task-label-picker";

const labels = [
  { id: "label-1", name: "Deep work", version: 1, colorToken: "blue" },
  { id: "label-2", name: "Waiting", version: 2, colorToken: "amber" }
] satisfies TaskLabelOption[];

const meta = {
  title: "Product/TaskLabelPicker",
  component: TaskLabelPicker,
  args: {
    labels,
    selectedIds: ["label-1"],
    onToggle: fn(),
    onCreate: fn()
  }
} satisfies Meta<typeof TaskLabelPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const waiting = canvas.getByRole("checkbox", { name: "Apply Waiting" });
    await expect(waiting.closest("label")?.getBoundingClientRect().height).toBe(32);
    await userEvent.click(waiting);
    await expect(args.onToggle).toHaveBeenCalledWith(labels[1], true);
  }
};

const suggestLabels = fn(async () => ["label-2"]);

function BackgroundAssignmentExample() {
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);

  return (
    <div className="flex min-h-64 w-[20rem] items-start p-8">
      <TaskLabelPickerPopover
        taskTitle="Prepare weekly review"
        labels={labels}
        selectedIds={selectedIds}
        allowCreate={false}
        onToggle={(label, selected) => {
          setSelectedIds((current) =>
            selected
              ? [...new Set([...current, label.id])]
              : current.filter((id) => id !== label.id)
          );
          return new Promise<void>(() => undefined);
        }}
      />
    </div>
  );
}

export const SuggestionsRequireManualApply: Story = {
  args: { selectedIds: [], onSuggest: suggestLabels },
  play: async ({ canvasElement, args }) => {
    suggestLabels.mockClear();
    args.onToggle.mockClear();
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Suggest labels" }));
    await waitFor(async () => {
      await expect(canvas.getByText("Suggested")).toBeVisible();
    });
    await expect(canvas.getByRole("checkbox", { name: /Apply Waiting/ })).not.toBeChecked();
    await expect(args.onToggle).not.toHaveBeenCalled();
    await userEvent.click(canvas.getByRole("checkbox", { name: /Apply Waiting/ }));
    await expect(args.onToggle).toHaveBeenCalledWith(labels[1], true);
  }
};

export const Create: Story = {
  args: { labels: [], selectedIds: [] },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Create" }));
    await userEvent.click(canvas.getByRole("combobox", { name: "Label color" }));
    await userEvent.click(documentBody.getByRole("option", { name: "Rose" }));
    const colorTrigger = canvas.getByRole("combobox", { name: "Label color" });
    await expect(
      colorTrigger.querySelector('[data-label-color="rose"][data-label-indicator="tag"]')
    ).toBeInTheDocument();
    await expect(colorTrigger).not.toHaveTextContent("Rose");
    await userEvent.type(canvas.getByRole("textbox", { name: "Label name" }), "Home");
    await userEvent.click(canvas.getByRole("button", { name: "Create and apply" }));
    await expect(args.onCreate).toHaveBeenCalledWith("Home", "rose", null);
  }
};

export const ListScoped: Story = {
  args: {
    labels: [
      ...labels,
      {
        id: "list-label-1",
        listId: "list-1",
        name: "Client follow-up",
        version: 1,
        colorToken: "teal"
      }
    ],
    list: { id: "list-1", name: "Client launch" },
    selectedIds: ["list-label-1"]
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await expect(canvas.getByText("Global labels")).toBeVisible();
    await expect(canvas.getByText("Client launch labels")).toBeVisible();
    await expect(canvas.getByRole("checkbox", { name: "Apply Client follow-up" })).toBeChecked();

    await userEvent.click(canvas.getByRole("button", { name: "Create" }));
    await userEvent.click(canvas.getByRole("combobox", { name: "Label scope" }));
    await userEvent.click(await body.findByRole("option", { name: "Only in Client launch" }));
    await userEvent.type(canvas.getByRole("textbox", { name: "Label name" }), "Approval");
    await userEvent.click(canvas.getByRole("button", { name: "Create and apply" }));
    await expect(args.onCreate).toHaveBeenCalledWith("Approval", "stone", "list-1");
  }
};

export const ListScopedOffline: Story = {
  args: {
    labels: [
      ...labels,
      {
        id: "list-label-1",
        listId: "list-1",
        name: "Client follow-up",
        version: 1,
        colorToken: "teal"
      }
    ],
    list: { id: "list-1", name: "Client launch" },
    selectedIds: [],
    listLabelsOffline: true
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("checkbox", { name: "Apply Deep work" })).toBeEnabled();
    await expect(canvas.getByRole("checkbox", { name: "Apply Client follow-up" })).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    await expect(
      canvas.getByText(
        "Connect to the internet to change Client launch labels. Global labels remain available offline."
      )
    ).toBeVisible();
  }
};

export const ColorTokens: Story = {
  args: {
    labels: TASK_LABEL_COLOR_TOKENS.map((colorToken, index) => ({
      id: `label-${index + 1}`,
      name: `${colorToken[0]!.toUpperCase()}${colorToken.slice(1)} label`,
      version: 1,
      colorToken
    })),
    selectedIds: []
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const colorToken of TASK_LABEL_COLOR_TOKENS) {
      const name = `${colorToken[0]!.toUpperCase()}${colorToken.slice(1)} label`;
      await expect(canvas.getByText(name)).toBeVisible();
      await expect(
        canvasElement.querySelector(
          `[data-label-color="${colorToken}"][data-label-indicator="tag"]`
        )
      ).toBeInTheDocument();
    }
  }
};

export const Search: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const search = canvas.getByRole("searchbox", { name: "Search labels" });
    await userEvent.type(search, "wait");
    await expect(canvas.getByRole("checkbox", { name: "Apply Waiting" })).toBeVisible();
    await expect(
      canvas.queryByRole("checkbox", { name: "Apply Deep work" })
    ).not.toBeInTheDocument();
    await userEvent.clear(search);
    await userEvent.type(search, "missing");
    await expect(canvas.getByText(/No labels match/)).toBeVisible();
  }
};

export const Loading: Story = {
  args: { loading: true }
};

export const Error: Story = {
  args: { error: "Labels could not be loaded." }
};

export const ReadOnly: Story = {
  args: { readOnly: true }
};

export const Offline: Story = {
  args: { offline: true }
};

export const Narrow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const waiting = within(canvasElement).getByRole("checkbox", { name: "Apply Waiting" });
    await expect(waiting.closest("label")?.getBoundingClientRect().height).toBeGreaterThanOrEqual(
      44
    );
  }
};

export const CompactTaskCardAction: Story = {
  render: (args) => (
    <div className="flex min-h-64 w-[20rem] items-start p-8">
      <TaskLabelPickerPopover {...args} taskTitle="Prepare weekly review" allowCreate={false} />
    </div>
  ),
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", {
      name: "Labels for Prepare weekly review: Deep work"
    });
    await expect(trigger).toHaveTextContent("Deep work");
    await expect(
      trigger.querySelector('[data-label-color="blue"][data-label-indicator="tag"]')
    ).toBeInTheDocument();
    await userEvent.click(trigger);
    await userEvent.click(body.getByRole("checkbox", { name: "Apply Waiting" }));
    await expect(args.onToggle).toHaveBeenCalledWith(labels[1], true);
    await userEvent.keyboard("{Escape}");
    await waitFor(async () => {
      await expect(body.queryByRole("checkbox", { name: "Apply Waiting" })).not.toBeInTheDocument();
    });
  }
};

export const BackgroundAssignmentKeepsPickerUsable: Story = {
  render: () => <BackgroundAssignmentExample />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      canvas.getByRole("button", { name: "Labels for Prepare weekly review: No labels" })
    );
    await userEvent.click(body.getByRole("checkbox", { name: "Apply Deep work" }));
    await expect(body.getByRole("checkbox", { name: "Apply Deep work" })).toBeChecked();
    await expect(body.getByRole("checkbox", { name: "Apply Waiting" })).toBeEnabled();
  }
};

export const DetailsFieldAction: Story = {
  args: { onSuggest: suggestLabels },
  render: (args) => (
    <div className="w-[24rem] p-8">
      <TaskLabelPickerPopover
        {...args}
        taskTitle="Prepare weekly review"
        trigger="field"
        allowCreate
      />
    </div>
  ),
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", {
      name: "Labels for Prepare weekly review: Deep work"
    });
    await expect(trigger).toHaveTextContent("Deep work");
    await expect(
      trigger.querySelector('[data-label-color="blue"][data-label-indicator="tag"]')
    ).toBeInTheDocument();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(trigger);
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    const suggestionButton = body.getByRole("button", { name: "Suggest labels" });
    await expect(suggestionButton).not.toHaveTextContent("Suggest labels");
    await expect(suggestionButton).not.toHaveClass("border");
    await userEvent.click(suggestionButton);
    await waitFor(async () => {
      await expect(body.getByText("Suggested")).toBeVisible();
    });
    await userEvent.click(body.getByRole("checkbox", { name: "Apply Waiting Suggested" }));
    await expect(args.onToggle).toHaveBeenCalledWith(labels[1], true);
    await userEvent.keyboard("{Escape}");
    await waitFor(async () => {
      await expect(canvasElement.ownerDocument.activeElement).toBe(trigger);
    });
  }
};
