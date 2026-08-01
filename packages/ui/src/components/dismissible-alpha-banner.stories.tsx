import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";

import { ALPHA_NOTICE_STORAGE_KEY } from "./alpha-banner";
import { DismissibleAlphaBanner } from "./dismissible-alpha-banner";

const focusTargetId = "alpha-notice-story-focus-target";

const meta = {
  title: "Product/DismissibleAlphaBanner",
  component: DismissibleAlphaBanner,
  decorators: [
    (Story) => (
      <div className="w-[48rem] max-w-full">
        <button id={focusTargetId} type="button" className="mb-3 rounded-md px-2 py-1">
          Uredan identity
        </button>
        <Story />
      </div>
    )
  ],
  args: { focusTargetId },
  beforeEach: () => {
    window.localStorage.removeItem(ALPHA_NOTICE_STORAGE_KEY);
    document.documentElement.removeAttribute("data-alpha-notice-dismissed");
    return () => {
      window.localStorage.removeItem(ALPHA_NOTICE_STORAGE_KEY);
      document.documentElement.removeAttribute("data-alpha-notice-dismissed");
    };
  }
} satisfies Meta<typeof DismissibleAlphaBanner>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const DismissesAndReturnsKeyboardFocus: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const dismiss = canvas.getByRole("button", { name: "Dismiss alpha notice" });
    dismiss.focus();
    await userEvent.keyboard("{Enter}");

    await waitFor(() => expect(canvas.queryByLabelText("Alpha notice")).not.toBeInTheDocument());
    await expect(window.localStorage.getItem(ALPHA_NOTICE_STORAGE_KEY)).toBe("true");
    await expect(document.documentElement).toHaveAttribute("data-alpha-notice-dismissed", "true");
    await waitFor(() => expect(document.getElementById(focusTargetId)).toHaveFocus());
  }
};

export const Narrow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } }
};
