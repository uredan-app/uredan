import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { DayTaskSortMenu } from "./day-task-sort-menu";

const meta = {
  title: "Product/DayTaskSortMenu",
  component: DayTaskSortMenu,
  parameters: { layout: "centered" },
  args: {
    dateLabel: "Monday, July 27, 2026",
    onSort: fn()
  }
} satisfies Meta<typeof DayTaskSortMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Header: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", {
      name: "Sort tasks for Monday, July 27, 2026"
    });

    await userEvent.click(trigger);
    const menu = await documentBody.findByRole("menu", {
      name: "Sort tasks for Monday, July 27, 2026"
    });
    await waitFor(() => expect(menu).toBeVisible());
    await expect(
      documentBody.getByRole("menuitem", { name: "Priority" }).querySelector("svg")
    ).toBeVisible();
    await userEvent.click(documentBody.getByRole("menuitem", { name: "Shortest" }));
    await expect(args.onSort).toHaveBeenCalledWith("shortest");
    await waitFor(() => expect(trigger).toHaveFocus());
  }
};

export const Mobile: Story = {
  args: { variant: "mobile" },
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole("button", {
      name: "Sort tasks for Monday, July 27, 2026"
    });
    await expect(trigger).toHaveClass("size-10", "rounded-full");
    await expect(trigger).not.toHaveTextContent("Sort");
  }
};

export const HeaderIconOnly: Story = {
  args: { dateLabel: "Braindump", iconOnly: true },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole("button", {
      name: "Sort tasks for Braindump"
    });
    await expect(trigger).toHaveClass("size-8");
    await expect(trigger).not.toHaveTextContent("Sort");
    await expect(trigger).toHaveAttribute("title", "Sort tasks for Braindump");
  }
};

export const Disabled: Story = {
  args: { disabled: true },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("button", {
        name: "Sort tasks for Monday, July 27, 2026"
      })
    ).toBeDisabled();
  }
};

export const ListOrderUnavailable: Story = {
  args: { listSortAvailable: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      canvas.getByRole("button", { name: "Sort tasks for Monday, July 27, 2026" })
    );
    const menu = await documentBody.findByRole("menu", {
      name: "Sort tasks for Monday, July 27, 2026"
    });
    await waitFor(() => expect(menu).toBeVisible());
    await expect(documentBody.getByRole("menuitem", { name: "List" })).toHaveAttribute(
      "data-disabled"
    );
  }
};

export const BusyReducedMotion: Story = {
  args: { busy: true },
  parameters: { reducedMotion: "reduce" },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole("button", {
      name: "Sorting tasks for Monday, July 27, 2026"
    });
    await expect(trigger).toHaveAttribute("aria-disabled", "true");
    await expect(trigger).not.toBeDisabled();
    await expect(trigger.querySelector("svg")).toHaveClass("motion-reduce:animate-none");
    await userEvent.click(trigger);
    await expect(
      within(canvasElement.ownerDocument.body).queryByRole("menu")
    ).not.toBeInTheDocument();
  }
};
