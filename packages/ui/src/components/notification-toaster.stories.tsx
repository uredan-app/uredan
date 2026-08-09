import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { Button } from "./button";
import { NotificationToaster, notifications } from "./notification-toaster";

const undoMove = fn();

const meta = {
  title: "Primitives/NotificationToaster",
  component: NotificationToaster,
  parameters: { layout: "centered" }
} satisfies Meta<typeof NotificationToaster>;

export default meta;
type Story = StoryObj<typeof meta>;

export const FailedAction: Story = {
  render: () => (
    <>
      <NotificationToaster />
      <Button
        type="button"
        onClick={() => {
          notifications.error("Task wasn’t completed", {
            id: "storybook-failed-action",
            description: "Your task was restored. Try again."
          });
        }}
      >
        Complete task
      </Button>
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", { name: "Complete task" });

    await userEvent.click(trigger);
    await expect(trigger).toHaveFocus();
    const notificationTitle = await documentBody.findByText("Task wasn’t completed");
    await waitFor(() => expect(notificationTitle).toBeVisible());
    await waitFor(() =>
      expect(documentBody.getByText("Your task was restored. Try again.")).toBeVisible()
    );
    await userEvent.keyboard("{Alt>}t{/Alt}");
    await expect(notificationTitle.closest("[data-sonner-toaster]")).toHaveFocus();
    await userEvent.tab();
    await expect(notificationTitle.closest("[data-sonner-toast]")).toHaveFocus();
    await userEvent.tab();
    await expect(documentBody.getByRole("button", { name: "Dismiss notification" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => {
      expect(documentBody.queryByText("Task wasn’t completed")).not.toBeInTheDocument();
    });
    await waitFor(() => expect(trigger).toHaveFocus());
  }
};

export const UndoAction: Story = {
  render: () => (
    <>
      <NotificationToaster />
      <Button
        type="button"
        onClick={() => {
          notifications.action("Moved Prepare weekly review", {
            id: "storybook-undo-action",
            description: "Undo returns it to its previous position.",
            action: {
              label: "Undo",
              onClick: undoMove
            }
          });
        }}
      >
        Move task
      </Button>
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);

    const trigger = canvas.getByRole("button", { name: "Move task" });
    await userEvent.click(trigger);
    const undo = await documentBody.findByRole("button", { name: "Undo" });
    const dismiss = documentBody.getByRole("button", { name: "Dismiss notification" });
    await expect(dismiss).not.toBeVisible();
    await userEvent.keyboard("{Alt>}t{/Alt}");
    await expect(
      documentBody.getByText("Moved Prepare weekly review").closest("[data-sonner-toaster]")
    ).toHaveFocus();
    await userEvent.tab();
    await expect(
      documentBody.getByText("Moved Prepare weekly review").closest("[data-sonner-toast]")
    ).toHaveFocus();
    await userEvent.tab();
    await expect(dismiss).toHaveFocus();
    await waitFor(() => expect(dismiss).toBeVisible());
    await userEvent.tab();
    await expect(undo).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(undoMove).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(documentBody.queryByText("Moved Prepare weekly review")).not.toBeInTheDocument();
    });
    await waitFor(() => expect(trigger).toHaveFocus());
  }
};

export const DeduplicatedFailure: Story = {
  render: () => (
    <>
      <NotificationToaster />
      <Button
        type="button"
        onClick={() => {
          notifications.error("Task still wasn’t completed", {
            id: "storybook-deduplicated-failure",
            description: "The newest failure replaced the previous notification."
          });
        }}
      >
        Retry twice
      </Button>
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", { name: "Retry twice" });

    await userEvent.dblClick(trigger);
    await expect(await documentBody.findAllByText("Task still wasn’t completed")).toHaveLength(1);
  }
};

export const DarkTheme: Story = {
  globals: { colorMode: "dark" },
  render: () => (
    <>
      <NotificationToaster theme="dark" />
      <Button
        type="button"
        onClick={() => {
          notifications.error("Task wasn’t saved", {
            id: "storybook-dark-failure",
            description: "Your previous task details were restored."
          });
        }}
      >
        Save task
      </Button>
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);

    await userEvent.click(canvas.getByRole("button", { name: "Save task" }));
    const title = await documentBody.findByText("Task wasn’t saved");
    await waitFor(() => expect(title).toBeVisible());
    await waitFor(() =>
      expect(documentBody.getByText("Your previous task details were restored.")).toBeVisible()
    );
    const backgroundColor = getComputedStyle(title.closest("[data-sonner-toast]")!).backgroundColor;
    const alpha =
      backgroundColor.match(/\/\s*([\d.]+)\s*\)?$/)?.[1] ??
      backgroundColor.match(/^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)$/)?.[1] ??
      "1";
    await expect(Number(alpha)).toBe(1);
    const channels =
      backgroundColor
        .match(/[\d.]+/g)
        ?.slice(0, 3)
        .map(Number) ?? [];
    const scale = backgroundColor.startsWith("color(srgb") ? 255 : 1;
    const chroma =
      channels.length === 3 ? (Math.max(...channels) - Math.min(...channels)) * scale : 0;
    await expect(chroma).toBeGreaterThan(24);
  }
};

export const Narrow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  render: () => (
    <>
      <NotificationToaster />
      <Button
        type="button"
        onClick={() => {
          notifications.action("Moved a task with a title that wraps on a narrow screen", {
            id: "storybook-narrow-action",
            description: "Undo returns it to its previous position.",
            action: {
              label: "Undo",
              onClick: undoMove
            }
          });
        }}
      >
        Show notification
      </Button>
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);

    await userEvent.click(canvas.getByRole("button", { name: "Show notification" }));
    const notification = (
      await documentBody.findByText("Moved a task with a title that wraps on a narrow screen")
    ).closest("[data-sonner-toast]");
    await waitFor(() => expect(notification).toBeVisible());
    await expect(notification).toHaveAttribute("data-y-position", "bottom");
    await waitFor(() => expect(documentBody.getByRole("button", { name: "Undo" })).toBeVisible());
    await expect(notification).toHaveStyle({ display: "grid" });
    const bounds = notification?.getBoundingClientRect();
    await expect(bounds?.left).toBeGreaterThanOrEqual(0);
    await expect(bounds?.right).toBeLessThanOrEqual(
      canvasElement.ownerDocument.defaultView!.innerWidth
    );
  }
};
