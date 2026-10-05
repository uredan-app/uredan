import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { Button } from "./button";
import { NotificationToaster, notifications } from "./notification-toaster";

const undoMove = fn();
const timedUndoMove = fn();
const retrySync = fn();
const retrySyncNarrow = fn();

const meta = {
  title: "Primitives/NotificationToaster",
  component: NotificationToaster,
  parameters: { layout: "centered" },
  beforeEach: () => {
    notifications.dismiss();
    return () => notifications.dismiss();
  }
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

export const SeverityVariants: Story = {
  render: () => (
    <>
      <NotificationToaster />
      <div className="flex gap-3">
        <Button
          type="button"
          onClick={() =>
            notifications.warning("A filter is unavailable", {
              id: "storybook-warning"
            })
          }
        >
          Show warning
        </Button>
        <Button
          type="button"
          onClick={() =>
            notifications.success("Import is ready", {
              id: "storybook-success"
            })
          }
        >
          Show success
        </Button>
      </div>
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);

    await userEvent.click(canvas.getByRole("button", { name: "Show warning" }));
    const warning = await documentBody.findByText("A filter is unavailable");
    await waitFor(() => expect(warning).toBeVisible());
    await userEvent.click(canvas.getByRole("button", { name: "Show success" }));
    const success = await documentBody.findByText("Import is ready");
    await waitFor(() => expect(success).toBeVisible());
  }
};

export const SyncFailureRecovery: Story = {
  render: () => (
    <>
      <NotificationToaster />
      <Button
        type="button"
        onClick={() => {
          notifications.error("1 change could not sync yet", {
            id: "storybook-sync-failure-recovery",
            description: "Your changes are still saved on this device.",
            duration: Number.POSITIVE_INFINITY,
            action: {
              label: "Retry",
              onClick: retrySync
            }
          });
        }}
      >
        Show sync failure
      </Button>
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);

    await userEvent.click(canvas.getByRole("button", { name: "Show sync failure" }));
    const title = await documentBody.findByText("1 change could not sync yet");
    const notification = title.closest<HTMLElement>("[data-sonner-toast]");
    const icon = notification?.querySelector<HTMLElement>("[data-icon]");
    const content = notification?.querySelector<HTMLElement>("[data-content]");
    const retry = await documentBody.findByRole("button", { name: "Retry" });

    await waitFor(() => expect(notification).toBeVisible());
    await expect(notification).toHaveStyle({ display: "grid" });
    await expect(getComputedStyle(icon!).gridColumnStart).toBe("1");
    await expect(getComputedStyle(content!).gridColumnStart).toBe("2");
    await expect(getComputedStyle(retry).gridColumnStart).toBe("2");
    await expect(getComputedStyle(icon!).gridRowStart).toBe("1");
    await expect(getComputedStyle(content!).gridRowStart).toBe("1");
    await expect(getComputedStyle(retry).gridRowStart).toBe("2");
    await expect(
      Math.abs(icon!.getBoundingClientRect().top - content!.getBoundingClientRect().top)
    ).toBeLessThanOrEqual(2);
    await expect(retry.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      content!.getBoundingClientRect().bottom
    );
    await userEvent.click(retry);
    await expect(retrySync).toHaveBeenCalledTimes(1);
  }
};

export const UndoAction: Story = {
  render: () => (
    <>
      <NotificationToaster />
      <Button
        type="button"
        onClick={() => {
          notifications.action("Dismissed “Total Solar Eclipse Spain” from Planner", {
            id: "storybook-undo-action",
            description: "The Google Calendar event was not changed.",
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
    const title = await documentBody.findByText(
      "Dismissed “Total Solar Eclipse Spain” from Planner"
    );
    const notification = title.closest("[data-sonner-toast]");
    const content = notification?.querySelector<HTMLElement>("[data-content]");
    const undo = await documentBody.findByRole("button", { name: "Undo" });
    const dismiss = documentBody.getByRole("button", { name: "Dismiss notification" });
    await waitFor(() => expect(notification).toBeVisible());
    await expect(getComputedStyle(content!).gridRowStart).toBe("1");
    await expect(getComputedStyle(undo).gridRowStart).toBe("2");
    await expect(getComputedStyle(undo).justifySelf).toBe("end");
    await expect(undo.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      content!.getBoundingClientRect().bottom
    );
    await expect(dismiss).not.toBeVisible();
    await userEvent.keyboard("{Alt>}t{/Alt}");
    await expect(title.closest("[data-sonner-toaster]")).toHaveFocus();
    await userEvent.tab();
    await expect(notification).toHaveFocus();
    await userEvent.tab();
    await expect(dismiss).toHaveFocus();
    await waitFor(() => expect(dismiss).toBeVisible());
    await userEvent.tab();
    await expect(undo).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(undoMove).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(
        documentBody.queryByText("Dismissed “Total Solar Eclipse Spain” from Planner")
      ).not.toBeInTheDocument();
    });
    await waitFor(() => expect(trigger).toHaveFocus());
  }
};

export const AutoDismissAction: Story = {
  render: () => (
    <>
      <NotificationToaster />
      <Button
        type="button"
        onClick={() => {
          notifications.action("Moved “Review launch notes” to Trash", {
            id: "storybook-auto-dismiss-action",
            action: {
              label: "Undo",
              onClick: timedUndoMove
            }
          });
        }}
      >
        Move task to Trash
      </Button>
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);

    await userEvent.click(canvas.getByRole("button", { name: "Move task to Trash" }));
    const notificationTitle = await documentBody.findByText("Moved “Review launch notes” to Trash");
    await waitFor(() => expect(notificationTitle).toBeVisible());
    await waitFor(
      () => {
        expect(
          documentBody.queryByText("Moved “Review launch notes” to Trash")
        ).not.toBeInTheDocument();
      },
      { timeout: 6_000 }
    );
    await expect(timedUndoMove).not.toHaveBeenCalled();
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
    const undo = documentBody.getByRole("button", { name: "Undo" });
    const content = notification?.querySelector<HTMLElement>("[data-content]");
    await waitFor(() => expect(undo).toBeVisible());
    await expect(notification).toHaveStyle({ display: "grid" });
    await expect(getComputedStyle(content!).gridRowStart).toBe("1");
    await expect(getComputedStyle(undo).gridRowStart).toBe("2");
    await expect(getComputedStyle(undo).justifySelf).toBe("end");
    await expect(undo.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      content!.getBoundingClientRect().bottom
    );
    await expect(undo.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    const bounds = notification?.getBoundingClientRect();
    await expect(bounds?.left).toBeGreaterThanOrEqual(0);
    await expect(bounds?.right).toBeLessThanOrEqual(
      canvasElement.ownerDocument.defaultView!.innerWidth
    );
  }
};

export const NarrowSyncFailureRecovery: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  render: () => (
    <>
      <NotificationToaster />
      <Button
        type="button"
        onClick={() => {
          notifications.error("1 change could not sync yet", {
            id: "storybook-narrow-sync-failure-recovery",
            description: "Your changes are still saved on this device.",
            duration: Number.POSITIVE_INFINITY,
            action: {
              label: "Retry",
              onClick: retrySyncNarrow
            }
          });
        }}
      >
        Show sync failure
      </Button>
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);

    await userEvent.click(canvas.getByRole("button", { name: "Show sync failure" }));
    const title = await documentBody.findByText("1 change could not sync yet");
    const notification = title.closest<HTMLElement>("[data-sonner-toast]");
    const icon = notification?.querySelector<HTMLElement>("[data-icon]");
    const content = notification?.querySelector<HTMLElement>("[data-content]");
    const retry = await documentBody.findByRole("button", { name: "Retry" });

    await waitFor(() => expect(notification).toBeVisible());
    await expect(getComputedStyle(icon!).gridColumnStart).toBe("1");
    await expect(getComputedStyle(content!).gridColumnStart).toBe("2");
    await expect(getComputedStyle(retry).gridColumnStart).toBe("2");
    await expect(getComputedStyle(icon!).gridRowStart).toBe("1");
    await expect(getComputedStyle(content!).gridRowStart).toBe("1");
    await expect(getComputedStyle(retry).gridRowStart).toBe("2");
    await expect(
      Math.abs(icon!.getBoundingClientRect().top - content!.getBoundingClientRect().top)
    ).toBeLessThanOrEqual(2);
    await expect(retry.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      content!.getBoundingClientRect().bottom
    );
    await expect(retry.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    const bounds = notification?.getBoundingClientRect();
    await expect(bounds?.left).toBeGreaterThanOrEqual(0);
    await expect(bounds?.right).toBeLessThanOrEqual(
      canvasElement.ownerDocument.defaultView!.innerWidth
    );
    await userEvent.click(retry);
    await expect(retrySyncNarrow).toHaveBeenCalledTimes(1);
  }
};

export const RepeatedActionAfterDismissal: Story = {
  render: () => (
    <>
      <NotificationToaster />
      <Button
        type="button"
        onClick={() =>
          notifications.action("Archived List", {
            id: "storybook-repeated-action",
            duration: Number.POSITIVE_INFINITY,
            action: {
              label: "Undo",
              onClick: () => notifications.dismiss("storybook-repeated-action")
            }
          })
        }
      >
        Archive List
      </Button>
      <Button
        type="button"
        onClick={() => {
          notifications.dismiss("storybook-repeated-action");
          notifications.action("Archived again", {
            id: "storybook-repeated-action",
            duration: Number.POSITIVE_INFINITY,
            action: {
              label: "Undo",
              onClick: () => notifications.dismiss("storybook-repeated-action")
            }
          });
        }}
      >
        Undo and archive again
      </Button>
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Archive List" }));
    await waitFor(() => expect(body.getByText("Archived List", { exact: true })).toBeVisible());
    const previousToast = body
      .getByText("Archived List", { exact: true })
      .closest("[data-sonner-toast]");
    await userEvent.click(canvas.getByRole("button", { name: "Undo and archive again" }));
    await waitFor(() => expect(previousToast).not.toBeInTheDocument());
    await waitFor(() => expect(body.getByText("Archived again", { exact: true })).toBeVisible());
    await userEvent.click(body.getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(body.queryByText("Archived again", { exact: true })).not.toBeInTheDocument()
    );
  }
};

export const DismissBeforeFirstPublication: Story = {
  render: () => (
    <>
      <NotificationToaster />
      <Button
        type="button"
        onClick={() => {
          notifications.dismiss("storybook-fresh-warning");
          notifications.warning("A filter is unavailable", {
            id: "storybook-fresh-warning",
            duration: Number.POSITIVE_INFINITY
          });
        }}
      >
        Show current warning
      </Button>
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Show current warning" }));
    await waitFor(() => expect(body.getByText("A filter is unavailable")).toBeVisible());
    await userEvent.keyboard("{Alt>}t{/Alt}");
    await userEvent.tab();
    await expect(
      body.getByText("A filter is unavailable").closest("[data-sonner-toast]")
    ).toHaveFocus();
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(body.queryByText("A filter is unavailable")).not.toBeInTheDocument()
    );
  }
};

function NotificationBeforeMountFixture() {
  const [mounted, setMounted] = useState(false);
  return (
    <>
      {mounted ? <NotificationToaster /> : null}
      <Button
        type="button"
        onClick={() => {
          notifications.info("Offline tasks remain available", {
            id: "storybook-early-status",
            duration: Number.POSITIVE_INFINITY
          });
          setMounted(true);
        }}
      >
        Show planner
      </Button>
    </>
  );
}

export const NotificationBeforeMount: Story = {
  render: () => <NotificationBeforeMountFixture />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const feedback = fn();
    const unsubscribe = notifications.subscribe(feedback);
    try {
      await userEvent.click(canvas.getByRole("button", { name: "Show planner" }));
      await waitFor(() => expect(body.getByText("Offline tasks remain available")).toBeVisible());
      await expect(feedback).toHaveBeenCalledTimes(1);
      notifications.dismiss("storybook-early-status");
      await waitFor(() =>
        expect(body.queryByText("Offline tasks remain available")).not.toBeInTheDocument()
      );
    } finally {
      unsubscribe();
    }
  }
};

export const NotificationBeforeMountNarrow: Story = {
  ...NotificationBeforeMount,
  parameters: { viewport: { defaultViewport: "mobile1" } }
};

function ScopedNotificationBeforeMountFixture() {
  const [mounted, setMounted] = useState(false);
  return (
    <>
      {mounted ? <NotificationToaster id="storybook-early-scope" /> : null}
      <Button
        type="button"
        onClick={() => {
          notifications.info("Global message", { id: "storybook-other-scope" });
          notifications.info("Dismissed scoped message", {
            id: "storybook-dismissed-scope",
            toasterId: "storybook-early-scope"
          });
          notifications.dismiss("storybook-dismissed-scope");
          notifications.info("Current scoped message", {
            id: "storybook-current-scope",
            toasterId: "storybook-early-scope"
          });
          setMounted(true);
        }}
      >
        Open scoped recovery
      </Button>
    </>
  );
}

export const ScopedNotificationBeforeMount: Story = {
  render: () => <ScopedNotificationBeforeMountFixture />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Open scoped recovery" }));
    await waitFor(() => expect(body.getByText("Current scoped message")).toBeVisible());
    await expect(body.queryByText("Global message")).not.toBeInTheDocument();
    await expect(body.queryByText("Dismissed scoped message")).not.toBeInTheDocument();
    notifications.dismiss("storybook-current-scope");
    notifications.dismiss("storybook-other-scope");
  }
};
