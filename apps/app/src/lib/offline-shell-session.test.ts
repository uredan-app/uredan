import { afterEach, describe, expect, it, vi } from "vitest";

import { OFFLINE_SHELL_SESSION_PATH, checkOfflineShellSession } from "./offline-shell-session";

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" }
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("offline shell session check", () => {
  it("does not touch the network while offline", async () => {
    const fetcher = vi.fn();
    await expect(
      checkOfflineShellSession("owner-one", { online: false, fetch: fetcher })
    ).resolves.toBe("unavailable");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("verifies the replica owner with an uncached same-origin request", async () => {
    const fetcher = vi.fn(async () => json({ ownerId: "owner-one" }));
    await expect(
      checkOfflineShellSession("owner-one", { online: true, fetch: fetcher })
    ).resolves.toBe("verified");
    expect(fetcher).toHaveBeenCalledWith(
      OFFLINE_SHELL_SESSION_PATH,
      expect.objectContaining({ cache: "no-store", credentials: "same-origin" })
    );
  });

  it("sends a revoked or different account to sign-in", async () => {
    await expect(
      checkOfflineShellSession("owner-one", {
        online: true,
        fetch: vi.fn(async () => json({ ownerId: null }, 401))
      })
    ).resolves.toBe("signed-out");
    await expect(
      checkOfflineShellSession("owner-one", {
        online: true,
        fetch: vi.fn(async () => json({ ownerId: "owner-two" }))
      })
    ).resolves.toBe("signed-out");
  });

  it("behaves as offline when the server fails or the check fails", async () => {
    await expect(
      checkOfflineShellSession("owner-one", {
        online: true,
        fetch: vi.fn(async () => json({ error: "unavailable" }, 503))
      })
    ).resolves.toBe("unavailable");
    await expect(
      checkOfflineShellSession("owner-one", {
        online: true,
        fetch: vi.fn(async () => {
          throw new TypeError("Failed to fetch");
        })
      })
    ).resolves.toBe("unavailable");
  });

  it("behaves as offline when the check does not answer in time", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError"))
          );
        })
    );
    const result = checkOfflineShellSession("owner-one", {
      online: true,
      fetch: fetcher as unknown as typeof fetch,
      timeoutMs: 3_000
    });
    await vi.advanceTimersByTimeAsync(3_000);
    await expect(result).resolves.toBe("unavailable");
  });
});
