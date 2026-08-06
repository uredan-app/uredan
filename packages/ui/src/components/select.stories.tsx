import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue
} from "./select";

const meta = {
  title: "Primitives/Select",
  component: Select,
  parameters: { layout: "centered" }
} satisfies Meta<typeof Select>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Priority: Story = {
  render: () => (
    <Select defaultValue="none">
      <SelectTrigger aria-label="Task priority">
        <SelectValue placeholder="Priority" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectLabel>Priority</SelectLabel>
          <SelectItem value="none">No priority</SelectItem>
          <SelectItem value="low">Low</SelectItem>
          <SelectItem value="medium">Medium</SelectItem>
          <SelectItem value="high">High</SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
  )
};

export const Disabled: Story = {
  render: () => (
    <Select defaultValue="none" disabled>
      <SelectTrigger aria-label="Task priority">
        <SelectValue />
      </SelectTrigger>
    </Select>
  )
};

export const WithoutChevron: Story = {
  render: () => (
    <Select defaultValue="none">
      <SelectTrigger showChevron={false} aria-label="Compact List action">
        Compact action
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="none">No list</SelectItem>
      </SelectContent>
    </Select>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("combobox", { name: "Compact List action" });

    await expect(
      trigger.querySelector('[data-slot="select-trigger-chevron"]')
    ).not.toBeInTheDocument();
    await userEvent.click(trigger);
    const option = await within(canvasElement.ownerDocument.body).findByRole("option", {
      name: "No list"
    });
    await waitFor(() => expect(option).toBeVisible());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  }
};
