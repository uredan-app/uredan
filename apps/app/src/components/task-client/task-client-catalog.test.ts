import { afterEach, describe, expect, it, vi } from "vitest";

import { catalogRefreshFailureNotice, isOfflineCatalogFailure } from "./task-client-catalog";

describe("catalog refresh failure notices", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the existing message when no catalog is saved on this device", () => {
    expect(
      catalogRefreshFailureNotice({
        cached: false,
        offline: true,
        uncachedMessage: "Lists could not be loaded.",
        subject: "Lists"
      })
    ).toBe("Lists could not be loaded.");
  });

  it("stays silent offline and names the saved catalog online when one is cached", () => {
    const input = { cached: true, uncachedMessage: "Lists could not be loaded.", subject: "Lists" };
    expect(catalogRefreshFailureNotice({ ...input, offline: true })).toBeNull();
    expect(catalogRefreshFailureNotice({ ...input, offline: false })).toBe(
      "Lists could not be refreshed. Showing the lists saved on this device."
    );
  });

  it("treats a rejected fetch or an offline browser as an offline failure", () => {
    vi.stubGlobal("navigator", { onLine: true });
    expect(isOfflineCatalogFailure(new TypeError("Failed to fetch"))).toBe(true);
    expect(isOfflineCatalogFailure(new Error("Lists could not be loaded."))).toBe(false);
    vi.stubGlobal("navigator", { onLine: false });
    expect(isOfflineCatalogFailure(new Error("Lists could not be loaded."))).toBe(true);
  });
});
