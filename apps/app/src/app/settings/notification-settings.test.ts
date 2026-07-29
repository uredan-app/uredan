import { describe, expect, it, vi } from "vitest";

import { removePushSubscriptionEverywhere } from "./notification-settings";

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
