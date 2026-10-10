import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import providerManifestHistory from "../src/integrations/provider-manifest-history.json";
import {
  assertIntegrationProviderPolicy,
  assertIntegrationProviderUrl,
  createIntegrationProviderRegistry,
  gmailProviderManifestV1,
  githubProviderManifestV1,
  githubProviderManifestV2,
  googleCalendarProviderManifestV1,
  integrationDirections,
  integrationProviderRegistry,
  IntegrationProviderRegistryError,
  integrationProviderManifestSchema,
  IntegrationProviderPolicyError,
  IntegrationProviderUrlError
} from "../src";
import type { IntegrationProviderRegistry, ReadonlyIntegrationProviderManifest } from "../src";

type ProviderManifestHistoryLedger = {
  fingerprintAlgorithm: string;
  historyVersion: number;
  providers: Record<string, { manifestVersion: number; sha256: string }[]>;
};

const pinnedProviderManifestHistory = providerManifestHistory as ProviderManifestHistoryLedger;

const githubReadPermissions = [
  "github-app:repository-metadata:read",
  "github-app:issues:read",
  "github-app:pull-requests:read"
];

function expectRegistryConstructionError(
  manifests: readonly unknown[],
  code: IntegrationProviderRegistryError["code"]
): void {
  try {
    createIntegrationProviderRegistry(manifests);
  } catch (error) {
    expect(error).toBeInstanceOf(IntegrationProviderRegistryError);
    expect(error).toMatchObject({
      name: "IntegrationProviderRegistryError",
      message: "Integration provider registry construction failed.",
      code
    });
    return;
  }
  throw new Error(`Expected provider registry construction to fail with ${code}.`);
}

function canonicalJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, canonicalJson(record[key])])
    );
  }
  return value;
}

function manifestFingerprint(manifest: ReadonlyIntegrationProviderManifest): string {
  return createHash("sha256")
    .update(JSON.stringify(canonicalJson(manifest)), "utf8")
    .digest("hex");
}

function describeManifestHistory(
  manifests: IntegrationProviderRegistry["manifests"]
): ProviderManifestHistoryLedger {
  const providers: Record<string, { manifestVersion: number; sha256: string }[]> = {};
  for (const manifest of manifests) {
    (providers[manifest.provider] ??= []).push({
      manifestVersion: manifest.manifestVersion,
      sha256: manifestFingerprint(manifest)
    });
  }
  return {
    fingerprintAlgorithm: "sha256-canonical-json-v1",
    historyVersion: 1,
    providers
  };
}

function assertPinnedManifestHistory(
  registry: IntegrationProviderRegistry,
  history: ProviderManifestHistoryLedger = pinnedProviderManifestHistory
): void {
  if (JSON.stringify(describeManifestHistory(registry.manifests)) !== JSON.stringify(history)) {
    throw new Error("Provider manifest history does not match its immutable baseline.");
  }
}

describe("integration provider manifests", () => {
  it("registers only exact, unique provider manifest versions", () => {
    expect(integrationProviderRegistry.manifests.map(({ provider }) => provider)).toEqual([
      "github",
      "github",
      "gmail",
      "google_calendar",
      "linear"
    ]);
    expect(integrationProviderRegistry.getExact("github", 1)).toStrictEqual(
      githubProviderManifestV1
    );
    expect(integrationProviderRegistry.getExact("gmail", 1)).toStrictEqual(gmailProviderManifestV1);
    expect(integrationProviderRegistry.getExact("github", 2)).toStrictEqual(
      githubProviderManifestV2
    );
    expectRegistryConstructionError(
      [githubProviderManifestV1, githubProviderManifestV1],
      "duplicate_manifest_version"
    );
    expect(Object.isFrozen(githubProviderManifestV1)).toBe(true);
    expect(Object.isFrozen(githubProviderManifestV1.capabilities[0])).toBe(true);
    expect(Reflect.set(githubProviderManifestV1, "displayName", "Mutated provider")).toBe(false);
    expect(githubProviderManifestV1.displayName).toBe("GitHub");
  });

  it("retains contiguous manifest history in canonical provider and version order", () => {
    const githubV2 = { ...githubProviderManifestV1, manifestVersion: 2 };
    const googleCalendarV2 = { ...googleCalendarProviderManifestV1, manifestVersion: 2 };
    const registry = createIntegrationProviderRegistry([
      googleCalendarV2,
      githubV2,
      googleCalendarProviderManifestV1,
      githubProviderManifestV1
    ]);

    expect(
      registry.manifests.map(({ provider, manifestVersion }) => [provider, manifestVersion])
    ).toEqual([
      ["github", 1],
      ["github", 2],
      ["google_calendar", 1],
      ["google_calendar", 2]
    ]);
    expect(registry.getExact("github", 1)).toStrictEqual(githubProviderManifestV1);
    expect(registry.getExact("github", 2)).toMatchObject({
      provider: "github",
      manifestVersion: 2
    });
    expect(registry.getExact("github", 3)).toBeNull();
    expect(registry.getExact("github", "1" as unknown as number)).toBeNull();
    expect(registry.getExact("github", Number.NaN)).toBeNull();
    expect(registry.getExact("unknown", 1)).toBeNull();
    expect(Object.isFrozen(registry)).toBe(true);
    expect(Object.isFrozen(registry.manifests)).toBe(true);
    expect(Object.isFrozen(registry.getExact("github", 2))).toBe(true);
  });

  it("rejects provider histories that do not begin at v1 or skip a version", () => {
    expectRegistryConstructionError(
      [{ ...githubProviderManifestV1, manifestVersion: 2 }],
      "initial_manifest_version_missing"
    );
    expectRegistryConstructionError(
      [githubProviderManifestV1, { ...githubProviderManifestV1, manifestVersion: 3 }],
      "manifest_version_gap"
    );
  });

  it("reports duplicate history before other history defects regardless of input order", () => {
    const githubV2 = { ...githubProviderManifestV1, manifestVersion: 2 };
    const githubV3 = { ...githubProviderManifestV1, manifestVersion: 3 };
    for (const manifests of [
      [githubV2, githubV2],
      [githubV2, githubV2].reverse(),
      [githubProviderManifestV1, githubV3, githubV3],
      [githubProviderManifestV1, githubV3, githubV3].reverse()
    ]) {
      expectRegistryConstructionError(manifests, "duplicate_manifest_version");
    }
  });

  it("matches every production manifest to the checked-in immutable history", () => {
    expect(describeManifestHistory(integrationProviderRegistry.manifests)).toStrictEqual(
      pinnedProviderManifestHistory
    );
    expect(() => assertPinnedManifestHistory(integrationProviderRegistry)).not.toThrow();
  });

  it("detects historical mutation, provider or tail removal, and an unpinned addition", () => {
    const mutated = createIntegrationProviderRegistry([
      { ...githubProviderManifestV1, displayName: "Changed historical provider" },
      googleCalendarProviderManifestV1
    ]);
    const providerRemoved = createIntegrationProviderRegistry([githubProviderManifestV1]);
    const githubV2 = { ...githubProviderManifestV1, manifestVersion: 2 };
    const unpinnedAddition = createIntegrationProviderRegistry([
      githubProviderManifestV1,
      githubV2,
      googleCalendarProviderManifestV1
    ]);
    const futureHistory = {
      ...pinnedProviderManifestHistory,
      providers: {
        ...pinnedProviderManifestHistory.providers,
        github: [
          ...pinnedProviderManifestHistory.providers.github,
          { manifestVersion: 2, sha256: manifestFingerprint(githubV2) }
        ]
      }
    };

    expect(() => assertPinnedManifestHistory(mutated)).toThrow("immutable baseline");
    expect(() => assertPinnedManifestHistory(providerRemoved)).toThrow("immutable baseline");
    expect(() => assertPinnedManifestHistory(unpinnedAddition)).toThrow("immutable baseline");
    expect(() => assertPinnedManifestHistory(integrationProviderRegistry, futureHistory)).toThrow(
      "immutable baseline"
    );
  });

  it("records the shipped GitHub boundary without implying write-back", () => {
    expect(githubProviderManifestV1).toMatchObject({
      schemaVersion: 1,
      provider: "github",
      manifestVersion: 1,
      connections: { cardinality: "zero_to_many" },
      resourceIdentity: { connectionIndependent: true, contentIsIdentity: false },
      gates: {
        platform: "UREDAN_WORK_SOURCES_ENABLED",
        provider: "UREDAN_GITHUB_ENABLED"
      },
      limits: {
        connectionsPerOwner: null,
        selectableResourcesPerConnection: null,
        itemsPerSynchronization: null
      },
      privacy: {
        rawPayloadRetention: "none",
        tokenLogging: false,
        taskContentLogging: false,
        providerContentLogging: false
      }
    });

    const directions = githubProviderManifestV1.capabilities[0]!.directions;
    expect(integrationDirections.map((direction) => directions[direction].support)).toEqual([
      "supported",
      "supported",
      "unsupported",
      "unsupported",
      "unsupported"
    ]);
    expect(githubProviderManifestV1.delivery.outbound).toEqual({
      idempotency: "not_applicable",
      conflictBehavior: "not_applicable",
      defaultEnabled: false
    });
  });

  it("records Google Calendar channel-token hints without claiming signed webhooks", () => {
    expect(googleCalendarProviderManifestV1).toMatchObject({
      provider: "google_calendar",
      connections: { cardinality: "zero_to_many" },
      limits: {
        connectionsPerOwner: 25,
        selectableResourcesPerConnection: 100,
        itemsPerSynchronization: 7_500
      },
      delivery: {
        inbound: {
          webhookVerification: "channel_token",
          deliveryIdentity: "derived_hint_identity",
          eventsAreHints: true,
          authoritativeRefetch: true
        },
        outbound: {
          idempotency: "not_applicable",
          conflictBehavior: "not_applicable",
          defaultEnabled: false
        }
      }
    });
    expect(
      googleCalendarProviderManifestV1.capabilities[0]!.directions.publish_after_review.support
    ).toBe("unsupported");
  });

  it("validates exact provider resource paths before a source URL can be rendered", () => {
    expect(
      assertIntegrationProviderUrl(githubProviderManifestV1, {
        resourceType: "issue",
        url: "https://github.com/uredan-app/uredan/issues/193"
      })
    ).toBe("https://github.com/uredan-app/uredan/issues/193");
    expect(
      assertIntegrationProviderUrl(githubProviderManifestV2, {
        resourceType: "discussion",
        url: "https://github.com/uredan-app/uredan/discussions/524"
      })
    ).toBe("https://github.com/uredan-app/uredan/discussions/524");
    expect(
      assertIntegrationProviderUrl(googleCalendarProviderManifestV1, {
        resourceType: "event",
        url: "https://calendar.google.com/calendar/event?eid=opaque-provider-value"
      })
    ).toBe("https://calendar.google.com/calendar/event?eid=opaque-provider-value");

    for (const input of [
      { resourceType: "issue", url: "https://github.com/uredan-app/uredan/actions/193" },
      {
        resourceType: "issue",
        url: "https://github.com/uredan-app/uredan/issues/193?write=admin"
      },
      { resourceType: "issue", url: "https://github.com/%2F/uredan/issues/193" },
      { resourceType: "issue", url: "https://evil.example/uredan-app/uredan/issues/193" }
    ]) {
      expect(() => assertIntegrationProviderUrl(githubProviderManifestV1, input)).toThrow(
        IntegrationProviderUrlError
      );
    }
    expect(() =>
      assertIntegrationProviderUrl(googleCalendarProviderManifestV1, {
        resourceType: "event",
        url: "https://www.google.com/url?q=https://evil.example"
      })
    ).toThrow(IntegrationProviderUrlError);
  });

  it("accepts an exact supported policy with its declared permissions", () => {
    expect(
      assertIntegrationProviderPolicy(githubProviderManifestV1, {
        provider: "github",
        manifestVersion: 1,
        grantedScopes: githubReadPermissions,
        enabledCapabilities: [
          {
            capabilityId: "available_work",
            resourceType: "issue",
            direction: "observe"
          },
          {
            capabilityId: "available_work",
            resourceType: "pull_request",
            direction: "capture_link"
          }
        ]
      }).enabledCapabilities
    ).toEqual([
      {
        capabilityId: "available_work",
        resourceType: "issue",
        direction: "observe",
        selectedFields: []
      },
      {
        capabilityId: "available_work",
        resourceType: "pull_request",
        direction: "capture_link",
        selectedFields: []
      }
    ]);
  });

  it("cannot activate an unsupported direction or an undeclared item type", () => {
    for (const enabledCapability of [
      {
        capabilityId: "available_work",
        resourceType: "issue",
        direction: "publish_after_review"
      },
      {
        capabilityId: "available_work",
        resourceType: "discussion",
        direction: "observe"
      }
    ]) {
      expect(() =>
        assertIntegrationProviderPolicy(githubProviderManifestV1, {
          provider: "github",
          manifestVersion: 1,
          grantedScopes: githubReadPermissions,
          enabledCapabilities: [enabledCapability]
        })
      ).toThrow(IntegrationProviderPolicyError);
    }
  });

  it("activates Discussions only with the independent Discussions-read permission", () => {
    expect(
      assertIntegrationProviderPolicy(githubProviderManifestV2, {
        provider: "github",
        manifestVersion: 2,
        grantedScopes: ["github-app:repository-metadata:read", "github-app:discussions:read"],
        enabledCapabilities: [
          {
            capabilityId: "available_discussions_work",
            resourceType: "discussion",
            direction: "observe"
          }
        ]
      }).enabledCapabilities
    ).toEqual([
      {
        capabilityId: "available_discussions_work",
        resourceType: "discussion",
        direction: "observe",
        selectedFields: []
      }
    ]);
    expect(() =>
      assertIntegrationProviderPolicy(githubProviderManifestV2, {
        provider: "github",
        manifestVersion: 2,
        grantedScopes: githubReadPermissions,
        enabledCapabilities: [
          {
            capabilityId: "available_discussions_work",
            resourceType: "discussion",
            direction: "observe"
          }
        ]
      })
    ).toThrow("missing a declared permission");
  });

  it("requires the exact manifest version and every minimum or escalated permission", () => {
    expect(() =>
      assertIntegrationProviderPolicy(githubProviderManifestV1, {
        provider: "github",
        manifestVersion: 2,
        grantedScopes: githubReadPermissions,
        enabledCapabilities: []
      })
    ).toThrow("exact manifest");

    expect(() =>
      assertIntegrationProviderPolicy(githubProviderManifestV1, {
        provider: "github",
        manifestVersion: 1,
        grantedScopes: ["github-app:repository-metadata:read"],
        enabledCapabilities: [
          {
            capabilityId: "available_work",
            resourceType: "issue",
            direction: "observe"
          }
        ]
      })
    ).toThrow("missing a declared permission");

    expect(() =>
      assertIntegrationProviderPolicy(githubProviderManifestV1, {
        provider: "github",
        manifestVersion: 1,
        grantedScopes: [...githubReadPermissions, "github-app:administration:write"],
        enabledCapabilities: []
      })
    ).toThrow("undeclared permission");
  });

  it("rejects manifests that weaken identity, privacy, confirmation, or uniqueness", () => {
    const capability = githubProviderManifestV1.capabilities[0]!;
    const invalidManifests = [
      {
        ...githubProviderManifestV1,
        accountIdentity: {
          ...githubProviderManifestV1.accountIdentity,
          emailIsIdentity: true
        }
      },
      {
        ...githubProviderManifestV1,
        privacy: {
          ...githubProviderManifestV1.privacy,
          rawPayloadRetention: "encrypted_for_debugging"
        }
      },
      {
        ...githubProviderManifestV1,
        capabilities: [capability, capability]
      },
      {
        ...githubProviderManifestV1,
        capabilities: [
          {
            ...capability,
            directions: {
              ...capability.directions,
              capture_link: {
                support: "supported",
                minimumScopes: githubReadPermissions,
                escalatedScopes: [],
                providerAccess: "read_only",
                activation: "explicit",
                confirmation: "not_required",
                disableBehavior: "stop_future_work"
              }
            }
          }
        ]
      }
    ];

    for (const manifest of invalidManifests) {
      expect(integrationProviderManifestSchema.safeParse(manifest).success).toBe(false);
    }
  });

  it("keeps selected-field sync explicit and bounded to declared fields", () => {
    expect(() =>
      assertIntegrationProviderPolicy(githubProviderManifestV1, {
        provider: "github",
        manifestVersion: 1,
        grantedScopes: githubReadPermissions,
        enabledCapabilities: [
          {
            capabilityId: "available_work",
            resourceType: "issue",
            direction: "observe",
            selectedFields: ["source.title"]
          }
        ]
      })
    ).toThrow();
  });
});
