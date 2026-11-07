import { describe, expect, it, vi } from "vitest";

import {
  STORAGE_ESTIMATE_GRANULARITY_BYTES,
  persistRequestMayPrompt,
  readStorageEstimate,
  requestPersistentStorage,
  roundStorageBytes,
  type StorageDurabilityEnvironment
} from "./storage-durability";

const CHROME = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36";
const SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Version/19.0 Safari/605.1.15";
const FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0";

function environment(
  overrides: {
    persisted?: boolean;
    permission?: PermissionState | "throws";
    persistResult?: boolean;
    userAgent?: string;
  } = {}
) {
  const persist = vi.fn(async () => overrides.persistResult ?? true);
  const value: StorageDurabilityEnvironment = {
    storage: {
      persist,
      persisted: vi.fn(async () => overrides.persisted ?? false),
      estimate: vi.fn(async () => ({ usage: 1, quota: 2 }))
    },
    permissions:
      overrides.permission === undefined
        ? undefined
        : {
            query: vi.fn(async () => {
              if (overrides.permission === "throws") throw new TypeError("unsupported");
              return { state: overrides.permission } as PermissionStatus;
            })
          },
    userAgent: overrides.userAgent ?? CHROME
  };
  return { value, persist };
}

describe("persistent storage requests", () => {
  it("asks engines that decide without UI", async () => {
    for (const userAgent of [CHROME, SAFARI]) {
      const { value, persist } = environment({ permission: "prompt", userAgent });
      await expect(requestPersistentStorage(value)).resolves.toBe("granted");
      expect(persist).toHaveBeenCalledTimes(1);
    }
  });

  it("never triggers Firefox's permission prompt", async () => {
    const prompt = environment({ permission: "prompt", userAgent: FIREFOX });
    await expect(requestPersistentStorage(prompt.value)).resolves.toBe("deferred");
    expect(prompt.persist).not.toHaveBeenCalled();

    const unknown = environment({ permission: "throws", userAgent: FIREFOX });
    await expect(requestPersistentStorage(unknown.value)).resolves.toBe("deferred");
    expect(unknown.persist).not.toHaveBeenCalled();

    const granted = environment({ permission: "granted", userAgent: FIREFOX });
    await expect(requestPersistentStorage(granted.value)).resolves.toBe("granted");
    expect(granted.persist).toHaveBeenCalledTimes(1);
  });

  it("skips the request when already persisted or denied", async () => {
    const persisted = environment({ persisted: true });
    await expect(requestPersistentStorage(persisted.value)).resolves.toBe("persisted");
    expect(persisted.persist).not.toHaveBeenCalled();

    const denied = environment({ permission: "denied" });
    await expect(requestPersistentStorage(denied.value)).resolves.toBe("denied");
    expect(denied.persist).not.toHaveBeenCalled();

    const refused = environment({ persistResult: false });
    await expect(requestPersistentStorage(refused.value)).resolves.toBe("denied");
  });

  it("reports unsupported browsers without throwing", async () => {
    await expect(requestPersistentStorage({})).resolves.toBe("unsupported");
    await expect(
      requestPersistentStorage({
        storage: {
          persist: vi.fn(async () => {
            throw new Error("blocked");
          }),
          persisted: vi.fn(async () => false),
          estimate: vi.fn()
        }
      })
    ).resolves.toBe("unsupported");
  });

  it("recognizes only Firefox as a prompting engine", () => {
    expect(persistRequestMayPrompt(FIREFOX)).toBe(true);
    expect(persistRequestMayPrompt(CHROME)).toBe(false);
    expect(persistRequestMayPrompt(SAFARI)).toBe(false);
    expect(persistRequestMayPrompt(undefined)).toBe(false);
  });
});

describe("storage estimates", () => {
  it("rounds usage and quota up to a coarse granularity", async () => {
    expect(roundStorageBytes(0)).toBe(0);
    expect(roundStorageBytes(1)).toBe(STORAGE_ESTIMATE_GRANULARITY_BYTES);
    expect(roundStorageBytes(STORAGE_ESTIMATE_GRANULARITY_BYTES)).toBe(
      STORAGE_ESTIMATE_GRANULARITY_BYTES
    );
    expect(roundStorageBytes(Number.NaN)).toBeNull();
    expect(roundStorageBytes(-1)).toBeNull();
    expect(roundStorageBytes(undefined)).toBeNull();

    await expect(
      readStorageEstimate({
        storage: {
          persist: vi.fn(),
          persisted: vi.fn(),
          estimate: vi.fn(async () => ({ usage: 100_000, quota: 3_000_000 }))
        }
      })
    ).resolves.toEqual({ usageBytes: 131_072, quotaBytes: 3_014_656 });
    await expect(readStorageEstimate({})).resolves.toBeNull();
  });
});
