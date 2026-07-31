import type { Meta, StoryObj } from "@storybook/react-vite";

import { AlphaBanner } from "./alpha-banner";

const meta = {
  title: "Product/AlphaBanner",
  component: AlphaBanner,
  decorators: [
    (Story) => (
      <div className="w-[48rem] max-w-full">
        <Story />
      </div>
    )
  ]
} satisfies Meta<typeof AlphaBanner>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Narrow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } }
};
