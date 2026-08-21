import type { Meta, StoryObj } from "@storybook/react-vite";

import { GitHubIcon } from "./github-icon";

const meta = {
  title: "Identity/GitHubIcon",
  component: GitHubIcon,
  parameters: { layout: "centered" },
  args: { className: "size-6" }
} satisfies Meta<typeof GitHubIcon>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
