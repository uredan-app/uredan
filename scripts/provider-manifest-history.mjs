export const providerManifestFingerprintAlgorithm = "sha256-canonical-json-v1";

export const providerManifestHistoryErrorCodes = [
  "invalid_history",
  "base_history_missing",
  "provider_history_removed",
  "provider_history_changed"
];

export class ProviderManifestHistoryError extends Error {
  constructor(code) {
    super("Provider manifest history validation failed.");
    this.name = "ProviderManifestHistoryError";
    this.code = code;
  }
}

function fail(code) {
  throw new ProviderManifestHistoryError(code);
}

function hasExactKeys(value, keys) {
  return JSON.stringify(Object.keys(value).sort()) === JSON.stringify(keys);
}

export function assertProviderManifestHistory(value) {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !hasExactKeys(value, ["fingerprintAlgorithm", "historyVersion", "providers"]) ||
    value.historyVersion !== 1 ||
    value.fingerprintAlgorithm !== providerManifestFingerprintAlgorithm ||
    value.providers === null ||
    typeof value.providers !== "object" ||
    Array.isArray(value.providers)
  ) {
    fail("invalid_history");
  }

  const providers = Object.keys(value.providers);
  if (
    providers.length === 0 ||
    JSON.stringify(providers) !== JSON.stringify([...providers].sort())
  ) {
    fail("invalid_history");
  }

  for (const provider of providers) {
    const entries = value.providers[provider];
    if (
      !/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(provider) ||
      !Array.isArray(entries) ||
      entries.length === 0
    ) {
      fail("invalid_history");
    }
    for (const [index, entry] of entries.entries()) {
      if (
        entry === null ||
        typeof entry !== "object" ||
        Array.isArray(entry) ||
        !hasExactKeys(entry, ["manifestVersion", "sha256"]) ||
        entry.manifestVersion !== index + 1 ||
        !/^[a-f0-9]{64}$/.test(entry.sha256 ?? "")
      ) {
        fail("invalid_history");
      }
    }
  }

  return value;
}

export function assertAppendOnlyProviderManifestHistory({ base, current, allowBootstrap = false }) {
  const currentHistory = assertProviderManifestHistory(current);
  if (base === null) {
    if (!allowBootstrap) fail("base_history_missing");
    return currentHistory;
  }

  const baseHistory = assertProviderManifestHistory(base);
  for (const [provider, baseEntries] of Object.entries(baseHistory.providers)) {
    const currentEntries = currentHistory.providers[provider];
    if (!Array.isArray(currentEntries)) fail("provider_history_removed");
    if (
      currentEntries.length < baseEntries.length ||
      JSON.stringify(currentEntries.slice(0, baseEntries.length)) !== JSON.stringify(baseEntries)
    ) {
      fail("provider_history_changed");
    }
  }
  return currentHistory;
}
