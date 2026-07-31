type StorageAdapter = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type StorageNamespaceMigration = {
  value: string | null;
  migrationFailed: boolean;
};

export function readAndMigrateStorageValue(
  storage: StorageAdapter,
  canonicalKey: string,
  transitionalKey: string
): StorageNamespaceMigration {
  const canonicalValue = storage.getItem(canonicalKey);
  const transitionalValue = storage.getItem(transitionalKey);
  if (transitionalValue === null) return { value: canonicalValue, migrationFailed: false };

  if (canonicalValue !== null) {
    try {
      storage.removeItem(transitionalKey);
      return { value: canonicalValue, migrationFailed: false };
    } catch {
      return { value: canonicalValue, migrationFailed: true };
    }
  }

  try {
    storage.setItem(canonicalKey, transitionalValue);
    storage.removeItem(transitionalKey);
    return { value: transitionalValue, migrationFailed: false };
  } catch {
    return { value: transitionalValue, migrationFailed: true };
  }
}
