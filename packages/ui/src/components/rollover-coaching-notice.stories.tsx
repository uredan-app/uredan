import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { ROLLOVER_COACHING_COPY, RolloverCoachingNotice } from "./rollover-coaching-notice";

const rescheduleOptions = [
  { value: "2026-07-27", label: "Today" },
  { value: "2026-07-28", label: "Tomorrow" },
  { value: "backlog:2026-07-27", label: "This week’s backlog" },
  { value: "backlog:2026-08-03", label: "Next week’s backlog" }
];

const meta = {
  title: "Product/RolloverCoachingNotice",
  component: RolloverCoachingNotice,
  decorators: [
    (Story) => (
      <div className="w-72 max-w-full">
        <Story />
      </div>
    )
  ],
  args: {
    taskTitle: "Draft the quarterly letter",
    currentDate: "2026-07-27",
    rescheduleOptions,
    onKeep: fn(),
    onReschedule: fn(),
    onComplete: fn(),
    onReturnToBraindump: fn()
  }
} satisfies Meta<typeof RolloverCoachingNotice>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const region = canvas.getByRole("region", { name: ROLLOVER_COACHING_COPY.heading });
    await expect(region).toHaveAccessibleDescription(
      ROLLOVER_COACHING_COPY.body("Draft the quarterly letter")
    );
    for (const name of [
      ROLLOVER_COACHING_COPY.keep,
      ROLLOVER_COACHING_COPY.reschedule,
      ROLLOVER_COACHING_COPY.complete,
      ROLLOVER_COACHING_COPY.braindump
    ]) {
      await expect(canvas.getByRole("button", { name })).toBeEnabled();
    }
  }
};

export const KeyboardActions: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.tab();
    await expect(canvas.getByRole("button", { name: ROLLOVER_COACHING_COPY.keep })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(args.onKeep).toHaveBeenCalledTimes(1));

    // Pending actions keep focus on the pressed control instead of dropping it.
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: ROLLOVER_COACHING_COPY.keep })).toHaveFocus()
    );

    await userEvent.tab();
    await userEvent.tab();
    await expect(
      canvas.getByRole("button", { name: ROLLOVER_COACHING_COPY.complete })
    ).toHaveFocus();
    await userEvent.keyboard(" ");
    await waitFor(() => expect(args.onComplete).toHaveBeenCalledTimes(1));

    await waitFor(() =>
      expect(canvas.getByRole("button", { name: ROLLOVER_COACHING_COPY.complete })).toBeEnabled()
    );
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(args.onReturnToBraindump).toHaveBeenCalledTimes(1));
  }
};

export const RescheduleWithDayPicker: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const reschedule = canvas.getByRole("button", { name: ROLLOVER_COACHING_COPY.reschedule });

    await userEvent.click(reschedule);
    await expect(reschedule).toHaveAttribute("aria-expanded", "true");
    const picker = await body.findByRole("dialog", { name: "Reschedule task" });
    // Today and Braindump are separate choices, so the picker offers neither.
    await expect(within(picker).queryByRole("button", { name: "Today" })).toBeNull();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(reschedule).toHaveFocus());

    await userEvent.click(reschedule);
    await userEvent.click(await body.findByRole("button", { name: "Tomorrow" }));
    await waitFor(() => expect(args.onReschedule).toHaveBeenCalledWith("2026-07-28"));
  }
};

export const ActionFailureKeepsNotice: Story = {
  args: {
    onReturnToBraindump: fn(async () => {
      throw new Error("Rejected");
    })
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const braindump = canvas.getByRole("button", { name: ROLLOVER_COACHING_COPY.braindump });
    await userEvent.click(braindump);
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      ROLLOVER_COACHING_COPY.failure
    );
    await expect(braindump).toBeEnabled();
    await expect(
      canvas.getByRole("region", { name: ROLLOVER_COACHING_COPY.heading })
    ).toBeVisible();
  }
};

export const Pending: Story = {
  args: {
    onComplete: fn(() => new Promise<void>(() => undefined))
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: ROLLOVER_COACHING_COPY.complete }));
    const region = canvas.getByRole("region", { name: ROLLOVER_COACHING_COPY.heading });
    await waitFor(() => expect(region).toHaveAttribute("aria-busy", "true"));
    await expect(canvas.getByRole("status")).toHaveTextContent("Saving…");
    await expect(canvas.getByRole("button", { name: ROLLOVER_COACHING_COPY.keep })).toHaveAttribute(
      "aria-disabled",
      "true"
    );
  }
};

export const Disabled: Story = {
  args: {
    disabled: true,
    disabledReason: "Task planning actions are temporarily unavailable."
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: ROLLOVER_COACHING_COPY.keep })).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    await expect(
      canvas.getByText("Task planning actions are temporarily unavailable.")
    ).toBeVisible();
  }
};

export const LongTitleNarrow: Story = {
  args: {
    taskTitle:
      "Write the onboarding guide for the new planning workspace including every keyboard shortcut"
  },
  decorators: [
    (Story) => (
      <div className="w-[343px]">
        <Story />
      </div>
    )
  ],
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const region = canvasElement.querySelector<HTMLElement>(
      '[data-slot="rollover-coaching-notice"]'
    );
    await expect(region).not.toBeNull();
    await expect(region!.scrollWidth).toBeLessThanOrEqual(region!.clientWidth);
  }
};

export const ReducedMotion: Story = {
  parameters: { reducedMotion: "reduce" },
  args: {
    onKeep: fn(() => new Promise<void>(() => undefined))
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const region = canvas.getByRole("region", { name: ROLLOVER_COACHING_COPY.heading });
    await expect(getComputedStyle(region).animationName).toBe("none");
    await userEvent.click(canvas.getByRole("button", { name: ROLLOVER_COACHING_COPY.keep }));
    await expect(canvas.getByRole("status").querySelector("svg")).toHaveClass(
      "motion-reduce:animate-none"
    );
  }
};
