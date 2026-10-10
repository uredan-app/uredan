import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { ExternalIssueResult } from "./external-issue-result";

const meta = {
  title: "Product/ExternalIssueResult",
  component: ExternalIssueResult,
  args: { providerName: "Linear", status: "checking_creation", onRefresh: fn(), onRecover: fn() },
  decorators: [
    (Story) => (
      <div className="w-full max-w-md">
        <Story />
      </div>
    )
  ]
} satisfies Meta<typeof ExternalIssueResult>;
export default meta;
type Story = StoryObj<typeof meta>;
export const CheckingCreation: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const button = canvas.getByRole("button", { name: "Check creation" });
    button.focus();
    await expect(button).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onRecover).toHaveBeenCalledOnce();
    await expect(args.onRefresh).not.toHaveBeenCalled();
  }
};
export const LinkingPending: Story = {
  args: { status: "link_pending", issueIdentifier: "SYN-23" }
};
export const Linked: Story = { args: { status: "linked", issueIdentifier: "SYN-23" } };
export const NotCreated: Story = { args: { status: "not_created" } };
export const Loading: Story = {
  args: { loading: true },
  play: async ({ canvasElement, args }) => {
    const button = within(canvasElement).getByRole("button", { name: "Checking status…" });
    button.focus();
    await expect(button).toHaveFocus();
    await expect(button).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Enter}");
    await expect(args.onRecover).not.toHaveBeenCalled();
  }
};
export const Offline: Story = {
  args: { online: false, status: "link_pending", issueIdentifier: "SYN-23" }
};
export const ReadOnly: Story = {
  args: { readOnly: true },
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Refresh status" }));
    await expect(args.onRefresh).toHaveBeenCalledOnce();
    await expect(args.onRecover).not.toHaveBeenCalled();
  }
};
export const Error: Story = {
  args: { error: "Status could not be checked. The previous result is preserved." }
};
export const Narrow: Story = {
  args: { status: "link_pending", issueIdentifier: `SYN${"X".repeat(80)}-23` },
  decorators: [
    (Story) => (
      <div style={{ width: 343 }}>
        <Story />
      </div>
    )
  ]
};
