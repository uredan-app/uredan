/**
 * Browser storage durability for the offline replica.
 *
 * IndexedDB is best-effort by default: browsers may evict it under storage
 * pressure, and Safari can delete script-writable storage of a site that has not
 * been used for seven days. `navigator.storage.persist()` asks the browser to keep
 * it. Chromium and WebKit decide without UI, but Firefox shows a permission prompt,
 * so Uredan never calls it where it could prompt (see docs/pwa.md).
 */

export type PersistentStorageResult =
  "persisted" | "granted" | "denied" | "deferred" | "unsupported";

export type StorageEstimateDiagnostics = {
  usageBytes: number | null;
  quotaBytes: number | null;
};

export type StorageDurabilityEnvironment = {
  storage?: Pick<StorageManager, "persist" | "persisted" | "estimate">;
  permissions?: Pick<Permissions, "query">;
  userAgent?: string;
};

/** Estimates are rounded so diagnostics never carry exact per-origin byte counts. */
export const STORAGE_ESTIMATE_GRANULARITY_BYTES = 64 * 1024;

function browserEnvironment(): StorageDurabilityEnvironment {
  if (typeof navigator === "undefined") return {};
  return {
    storage: navigator.storage,
    permissions: navigator.permissions,
    userAgent: navigator.userAgent
  };
}

/** Firefox asks the user for persistent storage; other engines decide silently. */
export function persistRequestMayPrompt(userAgent: string | undefined): boolean {
  return typeof userAgent === "string" && /\bFirefox\/\d/.test(userAgent);
}

async function persistentStoragePermission(
  permissions: StorageDurabilityEnvironment["permissions"]
): Promise<PermissionState | null> {
  if (!permissions?.query) return null;
  try {
    const status = await permissions.query({ name: "persistent-storage" as PermissionName });
    return status.state;
  } catch {
    return null;
  }
}

/**
 * Asks the browser to keep this origin's storage. It never calls `persist()` when
 * storage is already persisted, the permission was denied, or the browser could
 * show a prompt that the user did not ask for.
 */
export async function requestPersistentStorage(
  environment: StorageDurabilityEnvironment = browserEnvironment()
): Promise<PersistentStorageResult> {
  const storage = environment.storage;
  if (!storage?.persist || !storage.persisted) return "unsupported";
  try {
    if (await storage.persisted()) return "persisted";
    const permission = await persistentStoragePermission(environment.permissions);
    if (permission === "denied") return "denied";
    if (permission !== "granted" && persistRequestMayPrompt(environment.userAgent)) {
      return "deferred";
    }
    return (await storage.persist()) ? "granted" : "denied";
  } catch {
    return "unsupported";
  }
}

export async function readPersistedStorage(
  environment: StorageDurabilityEnvironment = browserEnvironment()
): Promise<boolean | null> {
  if (!environment.storage?.persisted) return null;
  try {
    return await environment.storage.persisted();
  } catch {
    return null;
  }
}

export function roundStorageBytes(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return Math.ceil(value / STORAGE_ESTIMATE_GRANULARITY_BYTES) * STORAGE_ESTIMATE_GRANULARITY_BYTES;
}

export async function readStorageEstimate(
  environment: StorageDurabilityEnvironment = browserEnvironment()
): Promise<StorageEstimateDiagnostics | null> {
  if (!environment.storage?.estimate) return null;
  try {
    const estimate = await environment.storage.estimate();
    return {
      usageBytes: roundStorageBytes(estimate.usage),
      quotaBytes: roundStorageBytes(estimate.quota)
    };
  } catch {
    return null;
  }
}
