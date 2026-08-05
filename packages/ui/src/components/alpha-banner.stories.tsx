import type { Meta, StoryObj } from "@storybook/react-vite";

import { AlphaBanner, AlphaIdentity, AlphaNoticeBootScript } from "./alpha-banner";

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

export const HeaderIdentityOverlay: Story = {
  render: () => (
    <AlphaIdentity>
      <span
        role="img"
        aria-label="Example product identity"
        className="grid size-9 place-items-center rounded-full bg-foreground text-sm font-semibold text-background"
      >
        U
      </span>
    </AlphaIdentity>
  )
};

export const HeaderIdentityOverlayNarrow: Story = {
  ...HeaderIdentityOverlay,
  parameters: { viewport: { defaultViewport: "mobile1" } }
};

export const BootScript: Story = {
  render: () => <AlphaNoticeBootScript />
};
