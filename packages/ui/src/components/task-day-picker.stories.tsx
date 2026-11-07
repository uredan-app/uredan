import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { TaskDayPicker, type TaskDayOption } from "./task-day-picker";

const options: TaskDayOption[] = [
  { label: "Today", value: "2026-07-28" },
  { label: "Tomorrow", value: "2026-07-29" },
  { label: "In one week", value: "2026-08-04" },
  { label: "This week’s backlog", value: "backlog:2026-07-27" },
  { label: "Braindump", value: null }
];

const meta = {
  title: "Product/TaskDayPicker",
  component: TaskDayPicker,
  parameters: { layout: "centered" },
  decorators: [
    (Story) => (
      <div className="w-[min(18rem,calc(100vw-2rem))]">
        <Story />
      </div>
    )
  ],
  args: {
    value: "2026-07-28",
    options,
    triggerLabel: "Change date for Prepare weekly review",
    onSelect: fn()
  }
} satisfies Meta<typeof TaskDayPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Field: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);

    await userEvent.click(
      canvas.getByRole("button", {
        name: /^Change date for Prepare weekly review/
      })
    );
    await waitFor(() => {
      expect(documentBody.getByRole("dialog", { name: "Move task" })).toBeVisible();
    });
    const tomorrow = documentBody.getByRole("button", { name: /^Tomorrow/ });
    await expect(tomorrow.getBoundingClientRect().height).toBe(32);
    await userEvent.click(tomorrow);

    await expect(args.onSelect).toHaveBeenCalledWith("2026-07-29");
    await waitFor(() => {
      expect(documentBody.queryByRole("dialog", { name: "Move task" })).not.toBeInTheDocument();
    });
  }
};

export const CustomDate: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);

    await userEvent.click(
      canvas.getByRole("button", {
        name: /^Change date for Prepare weekly review/
      })
    );
    const calendar = documentBody.getByRole("group", { name: "Choose a date" });
    await userEvent.click(
      within(calendar).getByRole("button", {
        name: /Thursday, July 30/
      })
    );

    await expect(args.onSelect).toHaveBeenCalledWith("2026-07-30");
    await waitFor(() => {
      expect(documentBody.queryByRole("dialog", { name: "Move task" })).not.toBeInTheDocument();
    });
  }
};

export const WeeklyBacklog: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);

    await userEvent.click(
      canvas.getByRole("button", {
        name: /^Change date for Prepare weekly review/
      })
    );
    await userEvent.click(documentBody.getByRole("button", { name: "This week’s backlog" }));

    await expect(args.onSelect).toHaveBeenCalledWith("backlog:2026-07-27");
    await waitFor(() => {
      expect(documentBody.queryByRole("dialog", { name: "Move task" })).not.toBeInTheDocument();
    });
  }
};

export const CompactIcon: Story = {
  args: {
    trigger: "icon",
    triggerLabel: "Plan Prepare weekly review"
  }
};

export const CompactDate: Story = {
  args: {
    trigger: "icon",
    triggerText: "Jul 28",
    triggerLabel: "Due date for Prepare weekly review: Due today, Tuesday, July 28, 2026",
    title: "Due date"
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", {
        name: "Due date for Prepare weekly review: Due today, Tuesday, July 28, 2026: Jul 28"
      })
    ).toHaveTextContent("Jul 28");
  }
};

export const RejectedSelection: Story = {
  args: {
    onSelect: fn(() => Promise.reject(new Error("Offline")))
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);

    await userEvent.click(
      canvas.getByRole("button", {
        name: /^Change date for Prepare weekly review/
      })
    );
    const dialog = await documentBody.findByRole("dialog", { name: "Move task" });
    await waitFor(() => {
      expect(dialog).toBeVisible();
    });
    await userEvent.click(documentBody.getByRole("button", { name: /^Tomorrow/ }));

    await expect(await documentBody.findByRole("alert")).toHaveTextContent(
      "Task date could not be changed. Try again."
    );
    await waitFor(() => {
      expect(dialog).toBeVisible();
    });
  }
};

export const PendingSelection: Story = {
  args: {
    onSelect: fn(() => new Promise<void>(() => undefined))
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);

    await userEvent.click(
      canvas.getByRole("button", {
        name: /^Change date for Prepare weekly review/
      })
    );
    const dialog = await documentBody.findByRole("dialog", { name: "Move task" });
    await waitFor(() => {
      expect(dialog).toBeVisible();
    });
    await userEvent.click(documentBody.getByRole("button", { name: /^Tomorrow/ }));

    await expect(args.onSelect).toHaveBeenCalledWith("2026-07-29");
    await expect(documentBody.getByText("Saving date…")).toBeVisible();
    await expect(dialog).toBeVisible();
    await expect(documentBody.getByRole("button", { name: "Tomorrow" })).toBeDisabled();
  }
};

export const KeyboardFocusReturn: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", {
      name: /^Change date for Prepare weekly review/
    });

    trigger.focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => {
      expect(documentBody.getByRole("dialog", { name: "Move task" })).toBeVisible();
    });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => {
      expect(documentBody.queryByRole("dialog", { name: "Move task" })).not.toBeInTheDocument();
    });
    await expect(trigger).toHaveFocus();
  }
};

export const ReadOnly: Story = {
  args: { disabled: true },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("button", {
        name: /^Change date for Prepare weekly review/
      })
    ).toBeDisabled();
  }
};

export const Narrow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      canvas.getByRole("button", { name: /^Change date for Prepare weekly review/ })
    );
    const tomorrow = documentBody.getByRole("button", { name: /^Tomorrow/ });
    await expect(tomorrow.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  }
};
