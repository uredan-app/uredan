import type { Meta, StoryObj } from "@storybook/react-vite";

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
