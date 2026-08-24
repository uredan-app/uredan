import { describe, expect, it } from "vitest";

import {
  assertIntegrationProviderPolicy,
  assertIntegrationProviderUrl,
  createIntegrationProviderRegistry,
  githubProviderManifestV1,
  googleCalendarProviderManifestV1,
  integrationDirections,
  integrationProviderRegistry,
  integrationProviderManifestSchema,
  IntegrationProviderPolicyError,
  IntegrationProviderUrlError
} from "../src";

const githubReadPermissions = [
  "github-app:repository-metadata:read",
  "github-app:issues:read",
  "github-app:pull-requests:read"
];

describe("integration provider manifests", () => {
  it("registers only exact, unique provider manifest versions", () => {
    expect(integrationProviderRegistry.manifests.map(({ provider }) => provider)).toEqual([
      "github",
      "google_calendar"
    ]);
    expect(integrationProviderRegistry.getExact("github", 1)).toStrictEqual(
      githubProviderManifestV1
    );
    expect(integrationProviderRegistry.getExact("github", 2)).toBeNull();
    expect(() =>
      createIntegrationProviderRegistry([githubProviderManifestV1, githubProviderManifestV1])
    ).toThrow("duplicated");
    expect(Object.isFrozen(githubProviderManifestV1)).toBe(true);
    expect(Object.isFrozen(githubProviderManifestV1.capabilities[0])).toBe(true);
    expect(Reflect.set(githubProviderManifestV1, "displayName", "Mutated provider")).toBe(false);
    expect(githubProviderManifestV1.displayName).toBe("GitHub");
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
