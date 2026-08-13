import type { Meta, StoryObj } from "@storybook/react-vite";

import { TASK_NOTES_MAX_LENGTH, TASK_TITLE_MAX_LENGTH } from "./task-content-limits";

function TaskContentLimitsExample() {
  return (
    <dl className="grid gap-3 rounded-md border border-border bg-background p-4 text-sm">
      <div className="flex items-center justify-between gap-8">
        <dt className="text-muted-foreground">Task title</dt>
        <dd className="font-medium">{TASK_TITLE_MAX_LENGTH} characters</dd>
      </div>
      <div className="flex items-center justify-between gap-8">
        <dt className="text-muted-foreground">Task notes</dt>
        <dd className="font-medium">{TASK_NOTES_MAX_LENGTH.toLocaleString()} characters</dd>
      </div>
    </dl>
  );
}

const meta = {
  title: "Utilities/TaskContentLimits",
  component: TaskContentLimitsExample,
  parameters: { layout: "centered" }
} satisfies Meta<typeof TaskContentLimitsExample>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
