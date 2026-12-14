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

const listLabelsOfflineReason =
  "Connect to the internet to change Client launch labels. Global labels remain available offline.";
const listScopedLabels = [
  ...labels,
  {
    id: "list-label-1",
    listId: "list-1",
    name: "Client follow-up",
    version: 1,
    colorToken: "teal"
  }
] satisfies TaskLabelOption[];

/**
 * While only the List's labels need a connection, the card trigger stays available for the
 * global labels and is described by the reason. It opens with the List's labels disabled and the
 * same reason as the popover's description.
 */
export const ListLabelsOfflinePopover: Story = {
  args: {
    labels: listScopedLabels,
    list: { id: "list-1", name: "Client launch" },
    selectedIds: []
  },
  render: (args) => (
    <div className="flex min-h-72 w-[20rem] items-start p-8">
      <TaskLabelPickerPopover
        {...args}
        taskTitle="Prepare weekly review"
        allowCreate={false}
        listLabelsOffline
      />
    </div>
  ),
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", {
      name: "Labels for Prepare weekly review: No labels"
    });
    await expect(trigger).toBeEnabled();
    await expect(trigger).toHaveAccessibleDescription(listLabelsOfflineReason);
    await userEvent.click(trigger);
    const popover = await body.findByRole("dialog", { name: "Labels for Prepare weekly review" });
    await expect(popover).toHaveAccessibleDescription(listLabelsOfflineReason);
    await expect(body.getByRole("checkbox", { name: "Apply Client follow-up" })).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    await userEvent.click(body.getByRole("checkbox", { name: "Apply Client follow-up" }));
    await expect(args.onToggle).not.toHaveBeenCalled();
    await userEvent.click(body.getByRole("checkbox", { name: "Apply Waiting" }));
    await expect(args.onToggle).toHaveBeenCalledWith(labels[1], true);
  }
};

/**
 * The same by keyboard: Tab reaches the described trigger, Enter opens the popover, and the
 * List's labels stay disabled while a global label still toggles with Space.
 */
export const ListLabelsOfflineKeyboard: Story = {
  args: {
    labels: listScopedLabels,
    list: { id: "list-1", name: "Client launch" },
    selectedIds: []
  },
  render: ListLabelsOfflinePopover.render,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", {
      name: "Labels for Prepare weekly review: No labels"
    });
    await userEvent.tab();
    await expect(trigger).toHaveFocus();
    await expect(trigger).toHaveAccessibleDescription(listLabelsOfflineReason);
    await userEvent.keyboard("{Enter}");
    const popover = await body.findByRole("dialog", { name: "Labels for Prepare weekly review" });
    await expect(popover).toHaveAccessibleDescription(listLabelsOfflineReason);
    const listLabel = body.getByRole("checkbox", { name: "Apply Client follow-up" });
    await expect(listLabel).toHaveAttribute("aria-disabled", "true");
    listLabel.focus();
    await userEvent.keyboard(" ");
    await expect(args.onToggle).not.toHaveBeenCalled();
    body.getByRole("checkbox", { name: "Apply Waiting" }).focus();
    await userEvent.keyboard(" ");
    await expect(args.onToggle).toHaveBeenCalledWith(labels[1], true);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  }
};

/** At a phone width the described trigger opens to touch-sized choices, the List's disabled. */
export const ListLabelsOfflineNarrow: Story = {
  args: {
    labels: listScopedLabels,
    list: { id: "list-1", name: "Client launch" },
    selectedIds: []
  },
  parameters: { viewport: { defaultViewport: "mobile1" } },
  render: (args) => (
    <div className="p-4">
      <TaskLabelPickerPopover
        {...args}
        taskTitle="Prepare weekly review"
        allowCreate={false}
        listLabelsOffline
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", {
      name: "Labels for Prepare weekly review: No labels"
    });
    await expect(trigger).toHaveAccessibleDescription(listLabelsOfflineReason);
    await userEvent.click(trigger);
    const popover = await body.findByRole("dialog", { name: "Labels for Prepare weekly review" });
    await expect(popover).toHaveAccessibleDescription(listLabelsOfflineReason);
    const listLabel = body.getByRole("checkbox", { name: "Apply Client follow-up" });
    await expect(listLabel).toHaveAttribute("aria-disabled", "true");
    await waitFor(() =>
      expect(listLabel.closest("label")?.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    );
    const view = canvasElement.ownerDocument.documentElement.clientWidth;
    await expect(popover.getBoundingClientRect().right).toBeLessThanOrEqual(view);
  }
};

export const ListLabelsOfflineField: Story = {
  args: { labels: listScopedLabels, list: { id: "list-1", name: "Client launch" } },
  render: (args) => (
    <div className="w-[24rem] p-8">
      <TaskLabelPickerPopover
        {...args}
        taskTitle="Prepare weekly review"
        trigger="field"
        listLabelsOffline
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole("button", {
      name: "Labels for Prepare weekly review: Deep work"
    });
    await expect(trigger).toBeEnabled();
    await expect(trigger).toHaveAccessibleDescription(listLabelsOfflineReason);
  }
};

/**
 * Read-only, and offline for every label, the trigger is disabled as before and gives no List
 * reason; with every List label available it is not described either.
 */
export const ListLabelsOfflineTriggerStates: Story = {
  args: { labels: listScopedLabels, list: { id: "list-1", name: "Client launch" } },
  render: (args) => (
    <div className="grid w-[20rem] gap-2 p-8">
      <TaskLabelPickerPopover {...args} taskTitle="Read-only task" readOnly listLabelsOffline />
      <TaskLabelPickerPopover {...args} taskTitle="Offline task" offline listLabelsOffline />
      <TaskLabelPickerPopover {...args} taskTitle="Online task" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const title of ["Read-only task", "Offline task"]) {
      const trigger = canvas.getByRole("button", { name: `Labels for ${title}: Deep work` });
      await expect(trigger).toBeDisabled();
      await expect(trigger).not.toHaveAttribute("aria-describedby");
    }
    const online = canvas.getByRole("button", { name: "Labels for Online task: Deep work" });
    await expect(online).toBeEnabled();
    await expect(online).not.toHaveAttribute("aria-describedby");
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

/**
 * While only the List's labels need a connection, a new label can still be global. "Only in
 * {List}" stays in the scope menu, reachable with the arrow keys, disabled and described by the
 * same reason, as is the scope field.
 */
export const CreateWhileListLabelsOffline: Story = {
  args: {
    labels: listScopedLabels,
    list: { id: "list-1", name: "Client launch" },
    selectedIds: [],
    listLabelsOffline: true
  },
  play: async ({ canvasElement, args }) => {
    args.onCreate?.mockClear?.();
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Create" }));
    const scope = canvas.getByRole("combobox", { name: "Label scope" });
    await expect(scope).toHaveAccessibleDescription(listLabelsOfflineReason);
    scope.focus();
    await userEvent.keyboard("{ArrowDown}");
    const listScope = await body.findByRole("option", { name: "Only in Client launch" });
    await expect(listScope).toHaveAttribute("aria-disabled", "true");
    await expect(listScope).toHaveAccessibleDescription(listLabelsOfflineReason);
    await userEvent.keyboard("{ArrowDown}");
    await waitFor(() => expect(listScope).toHaveFocus());
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(scope).toHaveTextContent("Available everywhere"));
    await userEvent.type(canvas.getByRole("textbox", { name: "Label name" }), "Errands");
    await userEvent.click(canvas.getByRole("button", { name: "Create and apply" }));
    await expect(args.onCreate).toHaveBeenCalledWith("Errands", "stone", null);
  }
};

/** After a label is created and applied, focus returns to **Create** and the status names it. */
export const CreateReturnsFocus: Story = {
  args: { labels: [], selectedIds: [] },
  render: (args) => (
    <div className="flex min-h-96 w-[20rem] items-start p-8">
      <TaskLabelPickerPopover {...args} taskTitle="Prepare weekly review" allowCreate />
    </div>
  ),
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      canvas.getByRole("button", { name: /^Labels for Prepare weekly review/ })
    );
    await userEvent.click(await body.findByRole("button", { name: "Create" }));
    await userEvent.type(body.getByRole("textbox", { name: "Label name" }), "Home");
    await userEvent.keyboard("{Enter}");
    await expect(args.onCreate).toHaveBeenCalledWith("Home", "stone", null);
    await waitFor(() => expect(body.getByRole("button", { name: "Create" })).toHaveFocus());
    await expect(body.getByRole("status")).toHaveTextContent("Created and applied “Home”.");
    await expect(body.queryByRole("textbox", { name: "Label name" })).not.toBeInTheDocument();
  }
};

function CreateRefusalExample() {
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex min-h-96 w-[20rem] items-start p-8">
      <TaskLabelPickerPopover
        taskTitle="Prepare weekly review"
        labels={labels}
        selectedIds={[]}
        allowCreate
        error={error}
        onToggle={() => undefined}
        onCreate={async () => {
          setError(null);
          await new Promise((resolve) => setTimeout(resolve, 50));
          setError("A label with that name already exists.");
          throw new globalThis.Error("refused");
        }}
      />
    </div>
  );
}

/**
 * A refused create keeps the form and its name, keeps focus on **Create and apply** while it saves
 * and after, and announces the caller's reason rather than a general failure.
 */
export const CreateRefusalKeepsFocus: Story = {
  render: () => <CreateRefusalExample />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      canvas.getByRole("button", { name: /^Labels for Prepare weekly review/ })
    );
    await userEvent.click(await body.findByRole("button", { name: "Create" }));
    await userEvent.type(body.getByRole("textbox", { name: "Label name" }), "Waiting");
    const submit = body.getByRole("button", { name: "Create and apply" });
    await userEvent.click(submit);
    await expect(submit).toHaveFocus();
    await expect(await body.findByRole("alert")).toHaveTextContent(
      "A label with that name already exists."
    );
    await expect(submit).toHaveFocus();
    await expect(body.getByRole("textbox", { name: "Label name" })).toHaveValue("Waiting");
  }
};
