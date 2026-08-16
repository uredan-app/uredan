import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sonner = vi.hoisted(() => {
  const toast = Object.assign(vi.fn(), {
    dismiss: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
    warning: vi.fn()
  });

  return {
    toast,
    toaster: vi.fn((_props: unknown) => null)
  };
});

vi.mock("sonner", () => ({
  toast: sonner.toast,
  Toaster: sonner.toaster
}));

import {
  DEFAULT_NOTIFICATION_DURATION,
  NotificationToaster,
  notifications
} from "./notification-toaster";

describe("NotificationToaster", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("auto-dismisses passive and actionable notifications after five seconds", () => {
    notifications.message("Saved");
    notifications.info("Updated");
    notifications.success("Imported");
    notifications.warning("Needs attention");
    notifications.error("Failed");
    notifications.action("Moved", {
      action: { label: "Undo", onClick: vi.fn() }
    });

    expect(DEFAULT_NOTIFICATION_DURATION).toBe(5_000);
    expect(sonner.toast).toHaveBeenNthCalledWith(
      1,
      "Saved",
      expect.objectContaining({ duration: 5_000 })
    );
    expect(sonner.toast.info).toHaveBeenCalledWith(
      "Updated",
      expect.objectContaining({ duration: 5_000 })
    );
    expect(sonner.toast.error).toHaveBeenCalledWith(
      "Failed",
      expect.objectContaining({ duration: 5_000 })
    );
    expect(sonner.toast.success).toHaveBeenCalledWith(
      "Imported",
      expect.objectContaining({ duration: 5_000 })
    );
    expect(sonner.toast.warning).toHaveBeenCalledWith(
      "Needs attention",
      expect.objectContaining({ duration: 5_000 })
    );
    expect(sonner.toast).toHaveBeenNthCalledWith(
      2,
      "Moved",
      expect.objectContaining({ duration: 5_000 })
    );
  });

  it("preserves explicit durations for unresolved conditions", () => {
    notifications.error("Waiting for sync", { duration: Number.POSITIVE_INFINITY });

    expect(sonner.toast.error).toHaveBeenCalledWith(
      "Waiting for sync",
      expect.objectContaining({ duration: Number.POSITIVE_INFINITY })
    );
  });

  it("publishes one typed feedback event per notification and none for dismissal", () => {
    sonner.toast.mockReturnValueOnce("message-id").mockReturnValueOnce("action-id");
    sonner.toast.info.mockReturnValueOnce("info-id");
    sonner.toast.success.mockReturnValueOnce("success-id");
    sonner.toast.warning.mockReturnValueOnce("warning-id");
    sonner.toast.error.mockReturnValueOnce("error-id");
    const listener = vi.fn();
    const unsubscribe = notifications.subscribe(listener);

    notifications.message("Saved");
    notifications.info("Updated");
    notifications.success("Imported");
    notifications.warning("Needs attention");
    notifications.error("Failed");
    notifications.action("Moved", { action: { label: "Undo", onClick: vi.fn() } });
    notifications.dismiss("error-id");

    expect(listener.mock.calls.map(([event]) => event)).toEqual([
      { id: "message-id", kind: "standard" },
      { id: "info-id", kind: "standard" },
      { id: "success-id", kind: "standard" },
      { id: "warning-id", kind: "warning" },
      { id: "error-id", kind: "error" },
      { id: "action-id", kind: "standard" }
    ]);
    unsubscribe();
    notifications.error("Silent listener");
    expect(listener).toHaveBeenCalledTimes(6);
  });

  it("uses the same default for notifications called outside the helper", () => {
    renderToStaticMarkup(<NotificationToaster />);

    expect(sonner.toaster.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ duration: DEFAULT_NOTIFICATION_DURATION })
    );
  });
});
