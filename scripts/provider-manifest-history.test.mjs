import { describe, expect, it } from "vitest";

import {
  assertAppendOnlyProviderManifestHistory,
  assertProviderManifestHistory,
  ProviderManifestHistoryError,
  providerManifestFingerprintAlgorithm
} from "./provider-manifest-history.mjs";

const digestA = "a".repeat(64);
const digestB = "b".repeat(64);
const digestC = "c".repeat(64);

function history() {
  return {
    fingerprintAlgorithm: providerManifestFingerprintAlgorithm,
    historyVersion: 1,
    providers: {
      github: [{ manifestVersion: 1, sha256: digestA }],
      google_calendar: [{ manifestVersion: 1, sha256: digestB }]
    }
  };
}

function expectHistoryError(action, code) {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(ProviderManifestHistoryError);
    expect(error).toMatchObject({
      name: "ProviderManifestHistoryError",
      message: "Provider manifest history validation failed.",
      code
    });
    return;
  }
  throw new Error(`Expected provider manifest history validation to fail with ${code}.`);
}

describe("provider manifest history", () => {
  it("accepts canonical contiguous provider histories", () => {
    expect(assertProviderManifestHistory(history())).toStrictEqual(history());
  });

  it("rejects malformed, reordered, and non-contiguous ledgers", () => {
    const reordered = history();
    reordered.providers = {
      google_calendar: reordered.providers.google_calendar,
      github: reordered.providers.github
    };
    const gap = history();
    gap.providers.github.push({ manifestVersion: 3, sha256: digestC });
    const malformed = history();
    malformed.providers.github[0].sha256 = "not-a-digest";

    for (const value of [
      null,
      {},
      { ...history(), fingerprintAlgorithm: "sha256-json-v0" },
      reordered,
      gap,
      malformed
    ]) {
      expectHistoryError(() => assertProviderManifestHistory(value), "invalid_history");
    }
  });

  it("allows only appended versions and newly registered providers", () => {
    const base = history();
    const appended = history();
    appended.providers.github.push({ manifestVersion: 2, sha256: digestC });
    const withEarlierSortingProvider = {
      ...history(),
      providers: {
        azure_devops: [{ manifestVersion: 1, sha256: digestC }],
        ...history().providers
      }
    };

    expect(() =>
      assertAppendOnlyProviderManifestHistory({ base, current: appended })
    ).not.toThrow();
    expect(() =>
      assertAppendOnlyProviderManifestHistory({
        base,
        current: withEarlierSortingProvider
      })
    ).not.toThrow();
  });

  it("rejects historical mutation and provider or version removal", () => {
    const base = history();
    base.providers.github.push({ manifestVersion: 2, sha256: digestC });
    const mutated = structuredClone(base);
    mutated.providers.github[0].sha256 = digestB;
    const providerRemoved = structuredClone(base);
    delete providerRemoved.providers.github;
    const tailRemoved = history();

    expectHistoryError(
      () => assertAppendOnlyProviderManifestHistory({ base, current: mutated }),
      "provider_history_changed"
    );
    expectHistoryError(
      () => assertAppendOnlyProviderManifestHistory({ base, current: providerRemoved }),
      "provider_history_removed"
    );
    expectHistoryError(
      () => assertAppendOnlyProviderManifestHistory({ base, current: tailRemoved }),
      "provider_history_changed"
    );
  });

  it("fails closed on a missing base except for the explicit bootstrap", () => {
    expectHistoryError(
      () => assertAppendOnlyProviderManifestHistory({ base: null, current: history() }),
      "base_history_missing"
    );
    expect(() =>
      assertAppendOnlyProviderManifestHistory({
        base: null,
        current: history(),
        allowBootstrap: true
      })
    ).not.toThrow();
  });
});
