import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sonner = vi.hoisted(() => {
  const toast = Object.assign(vi.fn(), {
    dismiss: vi.fn(),
    error: vi.fn(),
    info: vi.fn()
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

  it("uses the same default for notifications called outside the helper", () => {
    renderToStaticMarkup(<NotificationToaster />);

    expect(sonner.toaster.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ duration: DEFAULT_NOTIFICATION_DURATION })
    );
  });
});
