import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { Globe2Icon } from "lucide-react";
import { TaskListIcon } from "./task-list-icon";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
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
      <SelectContent listLabel="Task priority choices">
        <SelectGroup>
          <SelectLabel>Priority</SelectLabel>
          <SelectItem value="none">No priority</SelectItem>
          <SelectItem value="low">Low</SelectItem>
          <SelectItem value="medium">Medium</SelectItem>
          <SelectItem value="high">High</SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("combobox", { name: "Task priority" });
    await userEvent.click(trigger);
    await body.findByRole("listbox", { name: "Task priority choices" });
    const option = await body.findByRole("option", { name: "Low" });
    await waitFor(() => expect(option.getBoundingClientRect().height).toBe(32));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  }
};

export const NarrowTouchTargets: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  render: () => (
    <Select defaultValue="none">
      <SelectTrigger aria-label="Mobile task priority">
        <SelectValue placeholder="Priority" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="none">No priority</SelectItem>
        <SelectItem value="high">High</SelectItem>
      </SelectContent>
    </Select>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("combobox", { name: "Mobile task priority" }));
    const option = await body.findByRole("option", { name: "High" });
    await waitFor(() => expect(option.getBoundingClientRect().height).toBeGreaterThanOrEqual(44));
  }
};

export const GroupedRichLists: Story = {
  render: () => (
    <Select defaultValue="global">
      <SelectTrigger aria-label="Status set">
        <span className="flex items-center gap-2">
          <Globe2Icon aria-hidden="true" /> Global statuses
        </span>
      </SelectTrigger>
      <SelectContent align="start">
        <SelectGroup>
          <SelectLabel>Global</SelectLabel>
          <SelectItem value="global">
            <span className="flex items-center gap-2">
              <Globe2Icon aria-hidden="true" /> Global statuses
            </span>
          </SelectItem>
        </SelectGroup>
        <SelectSeparator />
        <SelectGroup>
          <SelectLabel>Lists</SelectLabel>
          <SelectItem value="work">
            <span className="flex items-center gap-2">
              <TaskListIcon icon="briefcase" colorToken="blue" /> Work
            </span>
          </SelectItem>
          <SelectItem value="home">
            <span className="flex items-center gap-2">
              <TaskListIcon icon="home" colorToken="green" /> Home
            </span>
          </SelectItem>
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
