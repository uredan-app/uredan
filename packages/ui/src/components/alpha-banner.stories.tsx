import type { Meta, StoryObj } from "@storybook/react-vite";

import { AlphaBanner, AlphaFlag, AlphaNoticeBootScript } from "./alpha-banner";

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

export const HeaderFlag: Story = {
  render: () => (
    <div className="flex items-center gap-2">
      <span className="text-xl font-semibold">uredan</span>
      <AlphaFlag />
    </div>
  )
};

export const BootScript: Story = {
  render: () => <AlphaNoticeBootScript />
};
