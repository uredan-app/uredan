import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ComponentProps } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { Button } from "./button";
import { TaskCard } from "./task-card";
import { TaskChecklist, type TaskChecklistItem } from "./task-checklist";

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

    const composer = canvas.getByRole("textbox", { name: "Add a task to checklist" });
    await userEvent.type(composer, "First{Enter}");
    await expect(args.onAdd).toHaveBeenCalledWith(["First"]);
    await waitFor(() => expect(composer).toHaveFocus());
    await expect(composer).toHaveValue("");

    await userEvent.click(canvas.getByRole("button", { name: "Copy" }));
    await expect(args.onCopy).toHaveBeenCalledWith(items);

    await userEvent.click(canvas.getByRole("button", { name: "More actions for Share the notes" }));
    const menu = within(canvasElement.ownerDocument.body);
    await userEvent.click(await menu.findByRole("menuitem", { name: "Convert to task" }));
    await expect(args.onConvert).toHaveBeenCalledWith(items[1]);
  }
};

export const Empty: Story = {
  args: { items: [] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("textbox", { name: "Add a task to checklist" })).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Add item" })).toBeNull();
  }
};

export const MultilinePaste: Story = {
  args: { items: [] },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const composer = canvas.getByRole("textbox", { name: "Add a task to checklist" });
    await userEvent.type(composer, "First{shift>}{enter}{/shift}Second");
    await userEvent.click(canvas.getByRole("button", { name: "Add 2 checklist tasks" }));
    await expect(args.onAdd).toHaveBeenCalledWith(["First", "Second"]);
  }
};

export const FailedAddPreservesDraft: Story = {
  args: {
    items: [],
    error: "The checklist could not be saved.",
    onAdd: fn(async () => {
      throw new globalThis.Error("Save failed");
    })
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const composer = canvas.getByRole("textbox", { name: "Add a task to checklist" });
    await userEvent.type(composer, "Keep this draft{Enter}");
    await expect(composer).toHaveValue("Keep this draft");
  }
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
    const details = canvas.getByRole("button", { name: "View details for Share the notes" });
    await expect(label).not.toBeVisible();
    details.focus();
    await waitFor(() => expect(details).toHaveFocus());
    await expect(label).not.toBeVisible();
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

type UndoRoundTripOptions = {
  undoFails?: boolean;
  /** Renders task cards; a restored card renders while its details load, then is replaced. */
  cards?: boolean;
  detailsLoad?: boolean;
  /** How long Undo saves. */
  saveMs?: number;
  /** Undo resolves while the checklist is still pending, which clears a moment later. */
  pendingAfterResolve?: boolean;
  /** A control outside the checklist, as task details has around it. */
  outsideControl?: boolean;
};

/**
 * Delete, then Undo, as the details panel runs them: the checklist is pending while Undo or a
 * completion saves, which disables its controls, and Undo resolves once the item is back.
 */
function UndoRoundTripStory({
  undoFails = false,
  cards = false,
  detailsLoad = false,
  saveMs = 50,
  pendingAfterResolve = false,
  outsideControl = false,
  ...props
}: ComponentProps<typeof TaskChecklist> & UndoRoundTripOptions) {
  const [currentItems, setCurrentItems] = useState<readonly TaskChecklistItem[]>(props.items);
  const [removed, setRemoved] = useState<{ item: TaskChecklistItem; index: number } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);

  async function toggle(item: TaskChecklistItem, completed: boolean) {
    await props.onToggle(item, completed);
    setPending(true);
    await new Promise((resolve) => setTimeout(resolve, 50));
    setCurrentItems((current) =>
      current.map((candidate) =>
        candidate.id === item.id ? { ...candidate, completed } : candidate
      )
    );
    setPending(false);
  }

  const checklist = (
    <TaskChecklist
      {...props}
      items={currentItems}
      pending={pending}
      error={error}
      undoLabel={removed?.item.title}
      onToggle={toggle}
      renderItem={
        cards || detailsLoad
          ? (item, { disabled, reorderControl, actionsControl }) => {
              const card = (readOnly: boolean) => (
                <TaskCard
                  task={{
                    id: item.taskId ?? item.id,
                    title: item.title,
                    priority: "none",
                    completed: item.completed,
                    rolloverCount: 0
                  }}
                  readOnly={readOnly}
                  className="border-border shadow-none"
                  onToggle={() => toggle(item, !item.completed)}
                  planningControl={
                    <div className="flex items-center gap-0.5">
                      {reorderControl}
                      {actionsControl}
                    </div>
                  }
                />
              );
              return item.id === loadingId ? (
                <div role="status" aria-label={`Loading task details for ${item.title}`}>
                  {card(true)}
                </div>
              ) : (
                card(disabled)
              );
            }
          : undefined
      }
      onDelete={async (item) => {
        await props.onDelete(item);
        setRemoved({ item, index: currentItems.findIndex(({ id }) => id === item.id) });
        setCurrentItems((current) => current.filter(({ id }) => id !== item.id));
      }}
      onUndo={async () => {
        await props.onUndo?.();
        if (!removed) return;
        setPending(true);
        setError(null);
        await new Promise((resolve) => setTimeout(resolve, saveMs));
        if (!pendingAfterResolve) setPending(false);
        if (undoFails) {
          setError("The checklist could not be changed. Try again.");
          throw new globalThis.Error("The restore failed.");
        }
        setCurrentItems((current) => [
          ...current.slice(0, removed.index),
          removed.item,
          ...current.slice(removed.index)
        ]);
        setRemoved(null);
        if (pendingAfterResolve) setTimeout(() => setPending(false), 150);
        if (detailsLoad) {
          setLoadingId(removed.item.id);
          setTimeout(() => setLoadingId(null), 500);
        }
      }}
    />
  );
  return outsideControl ? (
    <div className="space-y-3">
      <Button type="button" variant="outline" size="sm">
        Close details
      </Button>
      {checklist}
    </div>
  ) : (
    checklist
  );
}

async function deleteThenUndo(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  await userEvent.click(canvas.getByRole("button", { name: "More actions for Share the notes" }));
  const menu = within(canvasElement.ownerDocument.body);
  await userEvent.click(await menu.findByRole("menuitem", { name: "Delete" }));
  const undo = await canvas.findByRole("button", { name: "Undo" });
  // Delete focuses the row that took the item's place.
  const remaining = canvas.getByRole("listitem");
  await waitFor(() =>
    expect(remaining.contains(canvasElement.ownerDocument.activeElement)).toBe(true)
  );
  await waitFor(() =>
    expect(
      canvasElement.ownerDocument.querySelectorAll('[data-base-ui-focus-guard=""]')
    ).toHaveLength(0)
  );
  // By keyboard, as a screen-reader user reaches the Undo row.
  undo.focus();
  await userEvent.keyboard("{Enter}");
  return undo;
}

export const UndoRestoresFocus: Story = {
  render: (args) => <UndoRoundTripStory {...args} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const politeStatus = canvasElement.querySelector('[role="status"][aria-live="polite"]');
    await deleteThenUndo(canvasElement);
    await expect(args.onDelete).toHaveBeenCalledWith(items[1]);
    await expect(args.onUndo).toHaveBeenCalledTimes(1);

    // Focus lands on the restored item, where Delete left it, and the restore is announced.
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "Reorder Share the notes" })).toHaveFocus()
    );
    await expect(politeStatus).toHaveTextContent("Restored “Share the notes”.");
    await expect(canvas.queryByRole("button", { name: "Undo" })).toBeNull();
    await expect(canvas.getAllByRole("listitem")).toHaveLength(2);
  }
};

export const UndoKeepsFocusWhileDetailsLoad: Story = {
  args: { items: items.map((item) => ({ ...item, taskId: `task-${item.id}` })) },
  render: (args) => <UndoRoundTripStory {...args} detailsLoad />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await deleteThenUndo(canvasElement);

    // The loading card's Complete is disabled, so focus takes the row's reorder control; the
    // loaded card replaces that control, and focus moves to its Complete instead of the page.
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "Reorder Share the notes" })).toHaveFocus()
    );
    await expect(
      canvas.getByRole("status", { name: "Loading task details for Share the notes" })
    ).toBeVisible();
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "Complete: Share the notes" })).toHaveFocus()
    );
    await expect(
      canvas.queryByRole("status", { name: "Loading task details for Share the notes" })
    ).toBeNull();
  }
};

// Focus the user moves to another control while Undo saves stays there: Copy in the checklist,
// then a control outside it. Only focus that was lost, or is still on Undo, moves.
export const UndoKeepsFocusMovedAway: Story = {
  render: (args) => <UndoRoundTripStory {...args} saveMs={600} outsideControl />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const politeStatus = canvasElement.querySelector('[role="status"][aria-live="polite"]');

    for (const name of ["Copy", "Close details"]) {
      const undo = await deleteThenUndo(canvasElement);
      await waitFor(() => expect(undo).toBeDisabled());
      const elsewhere = canvas.getByRole("button", { name });
      elsewhere.focus();
      await expect(elsewhere).toHaveFocus();

      await waitFor(() => expect(politeStatus).toHaveTextContent("Restored “Share the notes”."));
      await expect(canvas.getAllByRole("listitem")).toHaveLength(2);
      await expect(elsewhere).toHaveFocus();
    }
  }
};

// The restored row keeps focus only until focus leaves it. Completing another item disables its
// control while it saves, which drops focus to the page; focus is not pulled back to the restored
// row.
export const UndoHoldEndsWhenFocusMoves: Story = {
  args: { items: items.map((item) => ({ ...item, taskId: `task-${item.id}` })) },
  render: (args) => <UndoRoundTripStory {...args} cards />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await deleteThenUndo(canvasElement);
    const restoredRow = () =>
      canvasElement.querySelector<HTMLElement>('[data-checklist-item-id="item-2"]');
    await waitFor(() =>
      expect(restoredRow()?.contains(canvasElement.ownerDocument.activeElement)).toBe(true)
    );

    const reopen = canvas.getByRole("button", { name: "Reopen: Confirm the agenda" });
    reopen.focus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onToggle).toHaveBeenCalledWith({ ...items[0], taskId: "task-item-1" }, false);
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "Complete: Confirm the agenda" })).toBeEnabled()
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect(restoredRow()?.contains(canvasElement.ownerDocument.activeElement)).toBe(false);
  }
};

// Undo resolves before the checklist stops being pending, so its controls are still disabled;
// focus waits for them instead of being lost.
export const UndoWaitsForPendingToClear: Story = {
  render: (args) => <UndoRoundTripStory {...args} pendingAfterResolve />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await deleteThenUndo(canvasElement);
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "Reorder Share the notes" })).toHaveFocus()
    );
  }
};

export const UndoFailureKeepsFocus: Story = {
  render: (args) => <UndoRoundTripStory {...args} undoFails />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const politeStatus = canvasElement.querySelector('[role="status"][aria-live="polite"]');
    const undo = await deleteThenUndo(canvasElement);
    await expect(args.onUndo).toHaveBeenCalledTimes(1);

    // The error explains the failure, and focus returns to Undo to try again.
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "The checklist could not be changed. Try again."
    );
    await waitFor(() => expect(undo).toBeEnabled());
    await waitFor(() => expect(undo).toHaveFocus());
    await expect(politeStatus).toHaveTextContent("Deleted Share the notes.");
    await expect(canvas.getAllByRole("listitem")).toHaveLength(1);
  }
};

export const ReadOnly: Story = {
  args: { readOnly: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("textbox", { name: "Add a task to checklist" })).toBeDisabled();
  }
};

export const Offline: Story = {
  args: { offline: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("textbox", { name: "Add a task to checklist" })).toBeDisabled();
    await expect(
      canvas.getByRole("checkbox", { name: "Complete: Share the notes" })
    ).toHaveAttribute("aria-disabled", "true");
    await expect(
      canvas.getByText("Connect to the internet to change checklist items.")
    ).toBeVisible();
  }
};

export const OfflineLinkedTasks: Story = {
  args: {
    offline: true,
    items: [
      {
        id: "item-1",
        taskId: "task-1",
        title: "Confirm the agenda",
        completed: false,
        version: 1
      },
      {
        id: "item-2",
        taskId: "task-2",
        title: "Share the notes",
        completed: false,
        version: 1
      }
    ]
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("textbox", { name: "Add a task to checklist" })).toBeDisabled();
    const toggle = canvas.getByRole("checkbox", { name: "Complete: Confirm the agenda" });
    await expect(toggle).not.toHaveAttribute("aria-disabled", "true");
    await userEvent.click(toggle);
    await expect(args.onToggle).toHaveBeenCalled();
    await expect(canvas.getByRole("button", { name: "Reorder Confirm the agenda" })).toBeDisabled();
    await expect(
      canvas.getByText("Connect to the internet to change checklist items.")
    ).toBeVisible();
  }
};

const linkedItems = [
  { id: "item-1", taskId: "task-1", title: "Confirm the agenda", completed: false, version: 1 },
  { id: "item-2", taskId: "task-2", title: "Share the notes", completed: false, version: 1 }
];

export const OfflineSavesOnDevice: Story = {
  args: {
    offline: true,
    savesOffline: true,
    items: linkedItems,
    undoLabel: "Book the room"
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add a task to checklist" });
    await expect(input).toBeEnabled();
    await userEvent.type(input, "Send the invite{Enter}");
    await expect(args.onAdd).toHaveBeenCalledWith(["Send the invite"]);
    await expect(canvas.getByRole("button", { name: "Reorder Confirm the agenda" })).toBeEnabled();

    await userEvent.click(
      canvas.getByRole("button", { name: "More actions for Confirm the agenda" })
    );
    const menu = within(canvasElement.ownerDocument.body);
    await userEvent.click(await menu.findByRole("menuitem", { name: "Move down" }));
    await expect(args.onMove).toHaveBeenCalledWith(linkedItems[0], 1);

    await userEvent.click(canvas.getByRole("button", { name: "More actions for Share the notes" }));
    await userEvent.click(await menu.findByRole("menuitem", { name: "Delete" }));
    await expect(args.onDelete).toHaveBeenCalledWith(linkedItems[1]);
    await userEvent.click(canvas.getByRole("button", { name: "Undo" }));
    await expect(args.onUndo).toHaveBeenCalled();
    await expect(canvas.queryByText("Connect to the internet to undo.")).toBeNull();
    await expect(
      canvas.queryByText("Connect to the internet to change checklist items.")
    ).toBeNull();
    await expect(
      canvas.queryByText("Connect to the internet to change items created before task cards.")
    ).toBeNull();
    await waitFor(() =>
      expect(
        canvasElement.ownerDocument.querySelectorAll('[data-base-ui-focus-guard=""]')
      ).toHaveLength(0)
    );
  }
};

export const OfflineSavesOnDeviceWithLegacyItems: Story = {
  args: {
    offline: true,
    savesOffline: true,
    onUpgradeLegacy: fn(),
    items: [linkedItems[0]!, { ...items[1]!, taskId: null }]
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("textbox", { name: "Add a task to checklist" })).toBeEnabled();
    await expect(canvas.getByRole("button", { name: "Reorder Confirm the agenda" })).toBeEnabled();
    await expect(canvas.getByRole("button", { name: "Reorder Share the notes" })).toBeDisabled();
    await expect(
      canvas.getByRole("checkbox", { name: "Complete: Share the notes" })
    ).toHaveAttribute("aria-disabled", "true");
    await expect(canvas.getByRole("textbox", { name: "Checklist item 2" })).toBeDisabled();
    await expect(canvas.getByRole("button", { name: "Upgrade 1 item" })).toBeDisabled();
    await expect(
      canvas.getByText("Connect to the internet to change items created before task cards.")
    ).toBeVisible();
  }
};

/** Linked and legacy rows: a linked item moves past a legacy row; the legacy row never moves. */
const mixedItems = [linkedItems[0]!, { ...items[1]!, taskId: null }];

export const OfflineSavesOnDeviceKeyboardReorder: Story = {
  args: { offline: true, savesOffline: true, items: mixedItems },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    // The menu follows the same rule as the handle.
    const menu = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      canvas.getByRole("button", { name: "More actions for Confirm the agenda" })
    );
    await expect(await menu.findByRole("menuitem", { name: "Move down" })).not.toHaveAttribute(
      "aria-disabled",
      "true"
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(menu.queryByRole("menu")).toBeNull());
    // The legacy row's handle and actions are unavailable, so it never moves on its own.
    await expect(canvas.getByRole("button", { name: "Reorder Share the notes" })).toBeDisabled();
    await expect(
      canvas.getByRole("button", { name: "More actions for Share the notes" })
    ).toBeDisabled();
    await waitFor(() =>
      expect(
        canvasElement.ownerDocument.querySelectorAll('[data-base-ui-focus-guard=""]')
      ).toHaveLength(0)
    );

    // The linked item moves past the legacy row by keyboard.
    canvas.getByRole("button", { name: "Reorder Confirm the agenda" }).focus();
    await userEvent.keyboard(" ");
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard(" ");
    await waitFor(() => expect(args.onMove).toHaveBeenCalledWith(linkedItems[0], 1));
    await expect(
      await canvas.findByText("Confirm the agenda moved to position 2.")
    ).toBeInTheDocument();
  }
};

export const OfflineSavesOnDeviceTaskCards: Story = {
  args: { offline: true, savesOffline: true, items: linkedItems },
  render: (args) => (
    <TaskChecklist
      {...args}
      renderItem={(item, { reorderControl, actionsControl }) => (
        <TaskCard
          task={{
            id: item.taskId!,
            title: item.title,
            plannedMinutes: null,
            priority: "none",
            completed: item.completed,
            rolloverCount: 0,
            labels: []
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
    await expect(canvas.getByRole("button", { name: "Reorder Share the notes" })).toBeEnabled();
    await userEvent.click(canvas.getByRole("button", { name: "More actions for Share the notes" }));
    const menu = within(canvasElement.ownerDocument.body);
    await userEvent.click(await menu.findByRole("menuitem", { name: "Delete" }));
    await expect(args.onDelete).toHaveBeenCalledWith(linkedItems[1]);
    await expect(
      canvas.queryByText("Connect to the internet to change checklist items.")
    ).toBeNull();
    await waitFor(() =>
      expect(
        canvasElement.ownerDocument.querySelectorAll('[data-base-ui-focus-guard=""]')
      ).toHaveLength(0)
    );
  }
};

export const OfflineSavesOnDeviceNarrow: Story = {
  args: { offline: true, savesOffline: true, onUpgradeLegacy: fn(), items: mixedItems },
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("textbox", { name: "Add a task to checklist" })).toBeEnabled();
    await expect(canvas.getByRole("button", { name: "Reorder Confirm the agenda" })).toBeEnabled();
    await expect(canvas.getByRole("button", { name: "Reorder Share the notes" })).toBeDisabled();
    await expect(
      canvas.getByText("Connect to the internet to change items created before task cards.")
    ).toBeVisible();
  }
};

export const OfflineUndoNeedsConnection: Story = {
  args: {
    offline: true,
    savesOffline: true,
    items: linkedItems,
    undoLabel: "Book the room",
    undoNeedsConnection: true
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const undo = canvas.getByRole("button", { name: "Undo" });
    await expect(undo).toBeDisabled();
    await expect(undo).toHaveAccessibleDescription("Connect to the internet to undo.");
    await expect(canvas.getByText("Connect to the internet to undo.")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Reorder Confirm the agenda" })).toBeEnabled();
  }
};

export const AtLimit: Story = {
  args: {
    items: Array.from({ length: 100 }, (_, index) => ({
      id: `item-${index + 1}`,
      title: `Checklist task ${index + 1}`,
      completed: false,
      version: 1
    }))
  },
  render: (args) => (
    <TaskChecklist
      {...args}
      renderItem={(item, { reorderControl }) => (
        <div className="flex min-h-11 items-center gap-1 px-2 py-3">
          {reorderControl}
          <span>{item.title}</span>
        </div>
      )}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("textbox", { name: "Add a task to checklist" })).toBeDisabled();
    await expect(canvas.getByText("This checklist has reached its 100-item limit.")).toBeVisible();
  }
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
