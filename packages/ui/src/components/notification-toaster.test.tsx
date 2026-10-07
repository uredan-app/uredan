import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sonner = vi.hoisted(() => {
  const toast = Object.assign(vi.fn(), {
    dismiss: vi.fn(),
    getToasts: vi.fn(() => [] as { id: string | number }[]),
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
  it("deduplicates active logical IDs but isolates replacement lifetimes", () => {
    const listener = vi.fn();
    const unsubscribe = notifications.subscribe(listener);
    const id = "unit-repeated-notification";
    expect(notifications.warning("First", { id })).toBe(id);
    notifications.warning("Updated", { id });
    const firstOptions = sonner.toast.warning.mock.calls[0]![1]!;
    expect(sonner.toast.warning.mock.calls[1]![1]!.id).toBe(firstOptions.id);
    notifications.dismiss(id);
    expect(sonner.toast.dismiss).toHaveBeenCalledWith(firstOptions.id);
    notifications.warning("Replacement", { id });
    const nextOptions = sonner.toast.warning.mock.calls[2]![1]!;
    expect(nextOptions.id).not.toBe(firstOptions.id);
    // The old toast's later callback must not release the new lifetime.
    firstOptions.onDismiss?.({ id: firstOptions.id! });
    notifications.warning("Updated replacement", { id });
    expect(sonner.toast.warning.mock.calls[3]![1]!.id).toBe(nextOptions.id);
    expect(listener.mock.calls.map(([event]) => event)).toEqual(
      Array.from({ length: 4 }, () => ({ id, kind: "warning" }))
    );
    notifications.dismiss(id);
    unsubscribe();
  });

  it("preserves logical IDs for native dismissal and auto-close callbacks", () => {
    const onDismiss = vi.fn();
    const onAutoClose = vi.fn();
    const id = "unit-native-dismissal";
    notifications.info("First", { id, onDismiss, onAutoClose });
    const options = sonner.toast.info.mock.calls[0]![1]!;
    options.onDismiss?.({ id: options.id! });
    expect(onDismiss).toHaveBeenCalledWith({ id });
    notifications.info("Next", { id });
    expect(sonner.toast.info.mock.calls[1]![1]!.id).not.toBe(options.id);
    notifications.dismiss(id);
    const autoId = "unit-auto-close";
    notifications.info("Timed", { id: autoId, onAutoClose });
    const timed = sonner.toast.info.mock.calls[2]![1]!;
    timed.onAutoClose?.({ id: timed.id! });
    expect(onAutoClose).toHaveBeenCalledWith({ id: autoId });
    notifications.info("New", { id: autoId });
    expect(sonner.toast.info.mock.calls[3]![1]!.id).not.toBe(timed.id);
    notifications.dismiss(autoId);
  });

  it("ignores missing messages while preserving native returned-ID dismissal", () => {
    notifications.dismiss("unit-never-published");
    expect(sonner.toast.dismiss).not.toHaveBeenCalled();

    sonner.toast.info.mockReturnValueOnce("unit-unkeyed-message");
    const id = notifications.info("Saved without a caller ID");
    sonner.toast.getToasts.mockReturnValueOnce([{ id }]);
    notifications.dismiss(id);
    expect(sonner.toast.dismiss).toHaveBeenCalledOnce();
    expect(sonner.toast.dismiss).toHaveBeenCalledWith(id);
  });

  it("gives messages after global dismissal a new lifetime", () => {
    notifications.error("First", { id: "unit-dismiss-all" });
    const first = sonner.toast.error.mock.calls[0]![1]!.id;
    sonner.toast.getToasts.mockReturnValueOnce([{ id: first! }, { id: "unkeyed-message" }]);
    notifications.dismiss();
    expect(sonner.toast.dismiss).toHaveBeenCalledWith(first);
    expect(sonner.toast.dismiss).toHaveBeenCalledWith("unkeyed-message");
    expect(sonner.toast.dismiss).toHaveBeenCalledWith();
    notifications.error("Next", { id: "unit-dismiss-all" });
    expect(sonner.toast.error.mock.calls[1]![1]!.id).not.toBe(first);
    notifications.dismiss("unit-dismiss-all");
  });
});
