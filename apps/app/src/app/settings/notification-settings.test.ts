import { describe, expect, it, vi } from "vitest";

import { notificationDescription, removePushSubscriptionEverywhere } from "./notification-settings";

describe("notification subscription removal", () => {
  it("still removes the local browser subscription when server cleanup is unavailable", async () => {
    const removeServer = vi.fn().mockRejectedValue(new Error("rate limit store unavailable"));
    const removeBrowser = vi.fn().mockResolvedValue(true);

    await expect(removePushSubscriptionEverywhere(removeServer, removeBrowser)).resolves.toEqual({
      serverRemoved: false,
      browserRemoved: true,
      serverResult: null
    });
    expect(removeServer).toHaveBeenCalledOnce();
    expect(removeBrowser).toHaveBeenCalledOnce();
  });

  it("reports partial browser cleanup while preserving successful server removal", async () => {
    const serverResult = { available: false, subscribed: false, removed: true };
    const removeServer = vi.fn().mockResolvedValue(serverResult);
    const removeBrowser = vi.fn().mockResolvedValue(false);

    await expect(removePushSubscriptionEverywhere(removeServer, removeBrowser)).resolves.toEqual({
      serverRemoved: true,
      browserRemoved: false,
      serverResult
    });
    expect(removeServer).toHaveBeenCalledOnce();
    expect(removeBrowser).toHaveBeenCalledOnce();
  });
});

describe("notification deployment descriptions", () => {
  it("identifies Preview manual delivery without implying background scheduling", () => {
    const status = {
      available: true,
      deliveryMode: "manual_preview" as const,
      subscribed: false,
      subscriptionCount: 0
    };

    expect(
      notificationDescription({ cleanupPending: false, status, viewState: "not_enabled" })
    ).toBe(
      "Preview testing is available. Delivery runs only when the authorized Preview reminder check is invoked."
    );
    expect(notificationDescription({ cleanupPending: false, status, viewState: "enabled" })).toBe(
      "Enabled on this Preview browser. Delivery runs only when the authorized Preview reminder check is invoked."
    );
  });
});
