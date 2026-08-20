import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ComponentProps } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { TaskCard } from "./task-card";
import { TaskChecklist } from "./task-checklist";

const items = [
  { id: "item-1", title: "Confirm the agenda", completed: true, version: 2 },
  { id: "item-2", title: "Share the notes", completed: false, version: 1 }
];

const meta = {
  title: "Product/TaskChecklist",
  component: TaskChecklist,
  args: {
    items,
    onAdd: fn(),
    onToggle: fn(),
    onRename: fn(),
    onDelete: fn(),
    onMove: fn(),
    onOpenTask: fn(),
    onConvert: fn(),
    onCopy: fn(),
    onUndo: fn()
  }
} satisfies Meta<typeof TaskChecklist>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("checkbox", { name: "Complete: Share the notes" }));
    await expect(args.onToggle).toHaveBeenCalledWith(items[1], true);

    await userEvent.click(canvas.getByRole("button", { name: "Add item" }));
    await userEvent.type(canvas.getByRole("textbox", { name: "New checklist items" }), "First");
    await userEvent.click(canvas.getByRole("button", { name: "Add 1 item" }));
    await expect(args.onAdd).toHaveBeenCalledWith(["First"]);

    await userEvent.click(canvas.getByRole("button", { name: "Copy" }));
    await expect(args.onCopy).toHaveBeenCalledWith(items);

    await userEvent.click(canvas.getByRole("button", { name: "More actions for Share the notes" }));
    const menu = within(canvasElement.ownerDocument.body);
    await userEvent.click(await menu.findByRole("menuitem", { name: "Convert to task" }));
    await expect(args.onConvert).toHaveBeenCalledWith(items[1]);
  }
};

export const Empty: Story = {
  args: { items: [] }
};

export const CanonicalTaskItems: Story = {
  args: {
    items: items.map((item) => ({ ...item, taskId: `task-${item.id}` }))
  },
  render: (args) => (
    <TaskChecklist
      {...args}
      renderItem={(item, { reorderControl, actionsControl }) => (
        <TaskCard
          task={{
            id: item.taskId!,
            title: item.title,
            plannedMinutes: item.id === "item-2" ? 30 : null,
            priority: item.id === "item-2" ? "medium" : "none",
            completed: item.completed,
            rolloverCount: 0,
            listName: "Planning",
            labels: item.id === "item-2" ? ["Deep work"] : []
          }}
          className="border-border shadow-none"
          onEdit={() => args.onOpenTask?.(item)}
          onToggle={() => args.onToggle(item, !item.completed)}
          planningControl={
            <div className="flex items-center gap-0.5">
              {reorderControl}
              {actionsControl}
            </div>
          }
        />
      )}
    />
  ),
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getAllByRole("article")).toHaveLength(2);
    await expect(canvas.queryByRole("textbox", { name: "Checklist item 2" })).toBeNull();
    await expect(canvas.getByText("30m")).toBeVisible();
    const label = canvas.getByText("Deep work");
    await expect(label).not.toBeVisible();
    canvas.getByRole("button", { name: "View details for Share the notes" }).focus();
    await waitFor(async () => {
      await expect(label).toBeVisible();
    });
    await userEvent.click(canvas.getByRole("button", { name: "Complete: Share the notes" }));
    await expect(args.onToggle).toHaveBeenCalledWith({ ...items[1], taskId: "task-item-2" }, true);

    await userEvent.click(canvas.getByRole("button", { name: "More actions for Share the notes" }));
    const menu = within(canvasElement.ownerDocument.body);
    await userEvent.click(await menu.findByRole("menuitem", { name: "Open task details" }));
    await expect(args.onOpenTask).toHaveBeenCalledWith({
      ...items[1],
      taskId: "task-item-2"
    });

    await userEvent.click(canvas.getByRole("button", { name: "More actions for Share the notes" }));
    await userEvent.click(await menu.findByRole("menuitem", { name: "Move up" }));
    await expect(args.onMove).toHaveBeenCalledWith({ ...items[1], taskId: "task-item-2" }, 0);
    await waitFor(() =>
      expect(
        canvasElement.ownerDocument.querySelectorAll('[data-base-ui-focus-guard=""]')
      ).toHaveLength(0)
    );
  }
};

function LegacyUpgradeStory(props: ComponentProps<typeof TaskChecklist>) {
  const [currentItems, setCurrentItems] = useState(items);
  return (
    <TaskChecklist
      {...props}
      items={currentItems}
      onUpgradeLegacy={async (legacyItems) => {
        await props.onUpgradeLegacy?.(legacyItems);
        setCurrentItems((current) =>
          current.map((item) => ({ ...item, taskId: `task-${item.id}`, version: item.version + 1 }))
        );
      }}
      renderItem={(item, { reorderControl, actionsControl }) =>
        item.taskId ? (
          <TaskCard
            task={{
              id: item.taskId,
              title: item.title,
              priority: "none",
              completed: item.completed,
              rolloverCount: 0,
              listName: "Planning"
            }}
            onEdit={() => props.onOpenTask?.(item)}
            onToggle={() => props.onToggle(item, !item.completed)}
            planningControl={
              <div className="flex items-center gap-0.5">
                {reorderControl}
                {actionsControl}
              </div>
            }
          />
        ) : null
      }
    />
  );
}

export const LegacyUpgrade: Story = {
  args: { onUpgradeLegacy: fn() },
  render: (args) => <LegacyUpgradeStory {...args} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const upgrade = canvas.getByRole("button", { name: "Upgrade 2 items" });
    await expect(upgrade).toBeVisible();
    await userEvent.click(upgrade);
    await expect(args.onUpgradeLegacy).toHaveBeenCalledWith(items);
    await expect(canvas.queryByRole("button", { name: "Upgrade 2 items" })).toBeNull();
    await expect(canvas.getAllByRole("article")).toHaveLength(2);
    await expect(canvas.queryByRole("textbox", { name: /Checklist item/ })).toBeNull();
    await expect(
      canvas.getByRole("button", { name: "View details for Confirm the agenda" })
    ).toHaveFocus();
  }
};

export const Loading: Story = {
  args: { items: [], loading: true }
};

export const Error: Story = {
  args: { error: "The checklist could not be saved." }
};

export const Undo: Story = {
  args: { items: [items[0]!], undoLabel: "Share the notes" }
};

export const ReadOnly: Story = {
  args: { readOnly: true }
};

export const Offline: Story = {
  args: { offline: true }
};

export const Narrow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } }
};

export const LongWrappedItem: Story = {
  args: {
    items: [
      {
        id: "item-long",
        title:
          "Review the complete customer context, verify every linked requirement, and share the final decision with everyone involved",
        completed: false,
        version: 1
      }
    ]
  },
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Checklist item 1" });
    await expect(input.scrollHeight).toBeLessThanOrEqual(input.clientHeight + 2);
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
  }
};
