import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { useRef, useState } from "react";

import { Button } from "./button";
import { QuickAddPanel, type QuickAddValue } from "./quick-add-panel";
import { QuickAddPopup } from "./quick-add-popup";

const underlyingAction = fn();

function QuickAddPopupDemo() {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<QuickAddValue>();

  return (
    <div className="flex min-h-72 min-w-96 items-end justify-between gap-8">
      <Button ref={triggerRef} type="button" onClick={() => setOpen(true)}>
        Open Quick Add
      </Button>
      <Button type="button" variant="outline" onClick={underlyingAction}>
        Underlying action
      </Button>
      {open ? (
        <QuickAddPopup onOpenChange={setOpen} returnFocusRef={triggerRef}>
          <QuickAddPanel
            initialDraft={draft}
            onDraftChange={setDraft}
            listOptions={[{ id: "work", name: "Work", icon: "briefcase" }]}
            planningOptions={[
              { label: "Today", value: "2026-08-09" },
              { label: "No planned day", value: null }
            ]}
            dueOptions={[
              { label: "Today", value: "2026-08-09" },
              { label: "No due date", value: null }
            ]}
            onSubmit={fn()}
          />
        </QuickAddPopup>
      ) : null}
    </div>
  );
}

const meta = {
  title: "Product/QuickAddPopup",
  component: QuickAddPopup,
  parameters: { layout: "centered" },
  args: { children: null, onOpenChange: fn() },
  render: () => <QuickAddPopupDemo />
} satisfies Meta<typeof QuickAddPopup>;

export default meta;
type Story = StoryObj<typeof meta>;

export const DismissalAndNestedContent: Story = {
  play: async ({ canvasElement }) => {
    underlyingAction.mockClear();
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", { name: "Open Quick Add" });

    await userEvent.click(trigger);
    const title = body.getByRole("textbox", { name: "Task title" });
    await waitFor(() => expect(title).toHaveFocus());
    const popup = body.getByRole("dialog", { name: "Quick Add" });
    if (window.innerWidth >= 768) {
      await expect(
        Math.abs(popup.getBoundingClientRect().top - trigger.getBoundingClientRect().bottom - 8)
      ).toBeLessThanOrEqual(1);
      await expect(
        Math.abs(popup.getBoundingClientRect().right - trigger.getBoundingClientRect().right)
      ).toBeLessThanOrEqual(12);
    }
    await userEvent.type(title, "Retain this draft");

    await userEvent.click(body.getByRole("button", { name: "Add details" }));
    await userEvent.click(body.getByRole("combobox", { name: "List" }));
    await userEvent.click(await body.findByRole("option", { name: "Work" }));
    await expect(body.getByRole("dialog", { name: "Quick Add" })).toBeVisible();

    const backdrop = canvasElement.ownerDocument.querySelector<HTMLElement>(
      '[data-slot="quick-add-popup-backdrop"]'
    );
    await expect(backdrop).not.toBeNull();
    await userEvent.click(backdrop!);
    await waitFor(() =>
      expect(body.queryByRole("dialog", { name: "Quick Add" })).not.toBeInTheDocument()
    );
    await expect(underlyingAction).not.toHaveBeenCalled();

    await userEvent.click(trigger);
    await expect(body.getByRole("textbox", { name: "Task title" })).toHaveValue(
      "Retain this draft"
    );
    await expect(body.getByRole("button", { name: "Fewer details" })).toBeVisible();
    await expect(body.getByRole("combobox", { name: "List" })).toHaveTextContent("Work");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  }
};
