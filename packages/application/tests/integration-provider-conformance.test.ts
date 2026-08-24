import { describe, expect, it } from "vitest";

import {
  IntegrationProviderPolicyError,
  githubProviderManifestV1,
  parseIntegrationProviderManifest
} from "../src";
import {
  ReferenceIntegrationProviderHarness,
  ReferenceProviderConformanceError,
  type ReferenceObservedResource
} from "./support/integration-provider-conformance";

const ownerId = "owner-a";
const githubReadPermissions = [
  "github-app:repository-metadata:read",
  "github-app:issues:read",
  "github-app:pull-requests:read"
];
const sharedIssue: ReferenceObservedResource = {
  providerInstanceId: "github.com",
  immutableResourceId: "I_shared",
  resourceType: "issue",
  revision: "v1"
};
const sharedPullRequest: ReferenceObservedResource = {
  providerInstanceId: "github.com",
  immutableResourceId: "PR_shared",
  resourceType: "pull_request",
  revision: "v1"
};
const githubIssueObservationScope = {
  capabilityId: "available_work",
  resourceType: "issue"
} as const;
const githubPullRequestObservationScope = {
  capabilityId: "available_work",
  resourceType: "pull_request"
} as const;
const selectedWorkItemObservationScope = {
  capabilityId: "work_item_observation",
  resourceType: "work_item"
} as const;
const alternateWorkItemObservationScope = {
  capabilityId: "alternate_work_item_observation",
  resourceType: "work_item"
} as const;
const primaryIssueObservationScope = {
  capabilityId: "primary_work_observation",
  resourceType: "issue"
} as const;
const secondaryIssueObservationScope = {
  capabilityId: "secondary_work_observation",
  resourceType: "issue"
} as const;
const primaryMessagePublicationScope = {
  capabilityId: "primary_message_publication",
  resourceType: "message"
} as const;
const secondaryMessagePublicationScope = {
  capabilityId: "secondary_message_publication",
  resourceType: "message"
} as const;

const multiInstanceFixtureManifest = parseIntegrationProviderManifest({
  ...githubProviderManifestV1,
  provider: "fixture_work",
  displayName: "Multi-instance work fixture",
  gates: {
    platform: "UREDAN_FIXTURE_PLATFORM_ENABLED",
    provider: "UREDAN_FIXTURE_PROVIDER_ENABLED",
    disableSemantics: "stop_future_work_preserve_local_tasks"
  },
  accountIdentity: {
    ...githubProviderManifestV1.accountIdentity,
    issuerBasis: "Fixture-validated provider instance"
  },
  resourceIdentity: {
    ...githubProviderManifestV1.resourceIdentity,
    providerInstanceBasis: "Fixture-validated provider instance"
  },
  durableUrl: {
    kind: "unavailable",
    reason: "The identity-only multi-instance fixture does not render provider links."
  }
});

const githubAvailableWorkCapability = githubProviderManifestV1.capabilities[0];
if (!githubAvailableWorkCapability) throw new Error("GitHub fixture capability is missing.");
const sameResourceMultiCapabilityFixtureManifest = parseIntegrationProviderManifest({
  ...githubProviderManifestV1,
  provider: "fixture_same_resource",
  displayName: "Same-resource multi-capability fixture",
  gates: {
    platform: "UREDAN_FIXTURE_PLATFORM_ENABLED",
    provider: "UREDAN_FIXTURE_SAME_RESOURCE_ENABLED",
    disableSemantics: "stop_future_work_preserve_local_tasks"
  },
  limits: {
    ...githubProviderManifestV1.limits,
    itemsPerSynchronization: 1
  },
  capabilities: [
    { ...githubAvailableWorkCapability, id: primaryIssueObservationScope.capabilityId },
    { ...githubAvailableWorkCapability, id: secondaryIssueObservationScope.capabilityId }
  ]
});

const unsupportedDirection = { support: "unsupported" } as const;
const unsupportedOperation = {
  observation: unsupportedDirection,
  command: unsupportedDirection
} as const;
const outboundOnlyPermissions = ["fixture:message:publish"];
const selectedTwoWayPermissions = ["fixture:item:read", "fixture:item:write"];
const payloadFingerprints = {
  reviewed: `sha256:${"a".repeat(64)}`,
  lifecycleOpen: `sha256:${"b".repeat(64)}`,
  lifecycleClosed: `sha256:${"c".repeat(64)}`,
  lifecyclePending: `sha256:${"d".repeat(64)}`,
  ownerB: `sha256:${"e".repeat(64)}`
};

const outboundOnlyFixtureManifest = parseIntegrationProviderManifest({
  ...githubProviderManifestV1,
  provider: "fixture_outbound",
  displayName: "Outbound-only fixture",
  surfaces: ["messaging"],
  gates: {
    platform: "UREDAN_FIXTURE_PLATFORM_ENABLED",
    provider: "UREDAN_FIXTURE_OUTBOUND_ENABLED",
    disableSemantics: "stop_future_work_preserve_local_tasks"
  },
  accountIdentity: {
    issuerBasis: "Fixture-validated provider instance",
    tenantBasis: null,
    immutableSubjectBasis: "Fixture immutable account subject",
    emailIsIdentity: false,
    displayNameIsIdentity: false
  },
  resourceIdentity: {
    providerInstanceBasis: "Fixture-validated provider instance",
    immutableResourceIdBasis: "Fixture immutable message ID",
    connectionIndependent: true,
    contentIsIdentity: false
  },
  durableUrl: {
    kind: "unavailable",
    reason: "This command-only fixture does not expose source URLs."
  },
  selectableResources: [],
  recovery: {
    cursorExpiry: "not_applicable",
    watchExpiry: "not_applicable",
    maximumBackoffSeconds: 300,
    circuitBreakAfterFailures: 3,
    degradedModes: ["manual_refresh", "reconnect"]
  },
  capabilities: [
    {
      id: "message_publication",
      resourceTypes: ["message"],
      directions: {
        observe: unsupportedDirection,
        capture_link: unsupportedDirection,
        prepare_externally: unsupportedDirection,
        publish_after_review: {
          support: "supported",
          minimumScopes: [],
          escalatedScopes: outboundOnlyPermissions,
          providerAccess: "provider_write",
          activation: "explicit",
          confirmation: "preview_and_confirm",
          disableBehavior: "stop_future_work"
        },
        keep_selected_fields_in_sync: unsupportedDirection
      },
      fields: [
        {
          field: "task.reviewed_payload",
          authority: "uredan",
          directions: ["publish_after_review"]
        }
      ]
    }
  ],
  delivery: {
    inbound: {
      mechanisms: ["manual_refresh"],
      webhookVerification: "not_applicable",
      deliveryIdentity: "not_applicable",
      cursor: "not_applicable",
      eventsAreHints: true,
      authoritativeRefetch: true,
      replaySafe: true,
      outOfOrderSafe: true,
      rateLimitBehavior: "provider_backoff",
      retryBehavior: "bounded_backoff"
    },
    outbound: {
      idempotency: "required",
      conflictBehavior: "stop_and_review",
      defaultEnabled: false
    }
  },
  lifecycle: {
    create: {
      observation: unsupportedDirection,
      command: {
        support: "supported",
        direction: "publish_after_review",
        confirmation: "preview_and_confirm",
        idempotency: "required",
        conflictBehavior: "stop_and_review"
      }
    },
    update: unsupportedOperation,
    completeClose: unsupportedOperation,
    reopen: unsupportedOperation,
    transfer: unsupportedOperation,
    delete: unsupportedOperation,
    archive: unsupportedOperation,
    disconnect: githubProviderManifestV1.lifecycle.disconnect
  },
  privacy: {
    ...githubProviderManifestV1.privacy,
    unlinkedProjectionRetentionDays: null,
    deliveryReceiptRetentionDays: 30
  }
});

const outboundMessageCapability = outboundOnlyFixtureManifest.capabilities[0];
if (!outboundMessageCapability) throw new Error("Outbound fixture capability is missing.");
const sameResourceMultiOutboundFixtureManifest = parseIntegrationProviderManifest({
  ...outboundOnlyFixtureManifest,
  provider: "fixture_multi_outbound",
  displayName: "Same-resource multi-outbound fixture",
  gates: {
    platform: "UREDAN_FIXTURE_PLATFORM_ENABLED",
    provider: "UREDAN_FIXTURE_MULTI_OUTBOUND_ENABLED",
    disableSemantics: "stop_future_work_preserve_local_tasks"
  },
  capabilities: [
    { ...outboundMessageCapability, id: primaryMessagePublicationScope.capabilityId },
    { ...outboundMessageCapability, id: secondaryMessagePublicationScope.capabilityId }
  ]
});

const selectedTwoWayFixtureManifest = parseIntegrationProviderManifest({
  ...outboundOnlyFixtureManifest,
  provider: "fixture_selected_two_way",
  displayName: "Selected two-way fixture",
  surfaces: ["work"],
  gates: {
    platform: "UREDAN_FIXTURE_PLATFORM_ENABLED",
    provider: "UREDAN_FIXTURE_TWO_WAY_ENABLED",
    disableSemantics: "stop_future_work_preserve_local_tasks"
  },
  resourceIdentity: {
    providerInstanceBasis: "Fixture-validated provider instance",
    immutableResourceIdBasis: "Fixture immutable work-item ID",
    connectionIndependent: true,
    contentIsIdentity: false
  },
  recovery: {
    cursorExpiry: "restart_pagination",
    watchExpiry: "not_applicable",
    maximumBackoffSeconds: 300,
    circuitBreakAfterFailures: 3,
    degradedModes: ["last_confirmed_read_only", "manual_refresh", "reconnect"]
  },
  capabilities: [
    {
      id: selectedWorkItemObservationScope.capabilityId,
      resourceTypes: ["work_item"],
      directions: {
        observe: {
          support: "supported",
          minimumScopes: [selectedTwoWayPermissions[0]],
          escalatedScopes: [],
          providerAccess: "read_only",
          activation: "explicit",
          confirmation: "not_required",
          disableBehavior: "stop_future_work"
        },
        capture_link: unsupportedDirection,
        prepare_externally: unsupportedDirection,
        publish_after_review: unsupportedDirection,
        keep_selected_fields_in_sync: unsupportedDirection
      },
      fields: [
        {
          field: "source.revision",
          authority: "provider",
          directions: ["observe"]
        }
      ]
    },
    {
      id: "selected_work_item_sync",
      resourceTypes: ["work_item"],
      directions: {
        observe: unsupportedDirection,
        capture_link: unsupportedDirection,
        prepare_externally: unsupportedDirection,
        publish_after_review: unsupportedDirection,
        keep_selected_fields_in_sync: {
          support: "supported",
          minimumScopes: [selectedTwoWayPermissions[0]],
          escalatedScopes: [selectedTwoWayPermissions[1]],
          providerAccess: "provider_write",
          activation: "explicit",
          confirmation: "preview_and_confirm",
          disableBehavior: "stop_future_work"
        }
      },
      fields: [
        {
          field: "task.lifecycle",
          authority: "uredan",
          directions: ["keep_selected_fields_in_sync"]
        }
      ]
    }
  ],
  delivery: {
    inbound: {
      mechanisms: ["polling", "manual_refresh"],
      webhookVerification: "not_applicable",
      deliveryIdentity: "not_applicable",
      cursor: "provider",
      eventsAreHints: true,
      authoritativeRefetch: true,
      replaySafe: true,
      outOfOrderSafe: true,
      rateLimitBehavior: "provider_backoff",
      retryBehavior: "bounded_backoff"
    },
    outbound: {
      idempotency: "required",
      conflictBehavior: "stop_and_review",
      defaultEnabled: false
    }
  },
  lifecycle: {
    create: unsupportedOperation,
    update: {
      observation: {
        support: "supported",
        direction: "observe",
        authority: "provider_refetch"
      },
      command: {
        support: "supported",
        direction: "keep_selected_fields_in_sync",
        confirmation: "preview_and_confirm",
        idempotency: "required",
        conflictBehavior: "stop_and_review"
      }
    },
    completeClose: unsupportedOperation,
    reopen: unsupportedOperation,
    transfer: unsupportedOperation,
    delete: unsupportedOperation,
    archive: unsupportedOperation,
    disconnect: githubProviderManifestV1.lifecycle.disconnect
  }
});

const selectedObservationCapability = selectedTwoWayFixtureManifest.capabilities.find(
  ({ id }) => id === selectedWorkItemObservationScope.capabilityId
);
if (!selectedObservationCapability) throw new Error("Observation fixture capability is missing.");
const selectedSynchronizationCapability = selectedTwoWayFixtureManifest.capabilities.find(
  ({ id }) => id === "selected_work_item_sync"
);
if (!selectedSynchronizationCapability) {
  throw new Error("Synchronization fixture capability is missing.");
}
const exactObservationBindingFixtureManifest = parseIntegrationProviderManifest({
  ...selectedTwoWayFixtureManifest,
  provider: "fixture_exact_observation_binding",
  displayName: "Exact observation binding fixture",
  gates: {
    platform: "UREDAN_FIXTURE_PLATFORM_ENABLED",
    provider: "UREDAN_FIXTURE_EXACT_OBSERVATION_ENABLED",
    disableSemantics: "stop_future_work_preserve_local_tasks"
  },
  capabilities: [
    selectedObservationCapability,
    {
      ...selectedObservationCapability,
      id: alternateWorkItemObservationScope.capabilityId
    },
    selectedSynchronizationCapability
  ]
});
const mixedObservePublishFixtureManifest = parseIntegrationProviderManifest({
  ...selectedTwoWayFixtureManifest,
  provider: "fixture_mixed_observe_publish",
  displayName: "Mixed observe and publish fixture",
  gates: {
    platform: "UREDAN_FIXTURE_PLATFORM_ENABLED",
    provider: "UREDAN_FIXTURE_MIXED_ENABLED",
    disableSemantics: "stop_future_work_preserve_local_tasks"
  },
  capabilities: [selectedObservationCapability, outboundMessageCapability],
  lifecycle: {
    ...selectedTwoWayFixtureManifest.lifecycle,
    create: outboundOnlyFixtureManifest.lifecycle.create,
    update: {
      observation: selectedTwoWayFixtureManifest.lifecycle.update.observation,
      command: unsupportedDirection
    }
  }
});

function observedProviderPolicy(manifest = githubProviderManifestV1, captureLink = true) {
  return {
    provider: manifest.provider,
    manifestVersion: manifest.manifestVersion,
    grantedScopes: githubReadPermissions,
    enabledCapabilities: [
      {
        capabilityId: "available_work",
        resourceType: "issue",
        direction: "observe"
      },
      ...(captureLink
        ? [
            {
              capabilityId: "available_work",
              resourceType: "issue",
              direction: "capture_link" as const
            }
          ]
        : [])
    ]
  };
}

function outboundOnlyPolicy() {
  return {
    provider: outboundOnlyFixtureManifest.provider,
    manifestVersion: outboundOnlyFixtureManifest.manifestVersion,
    grantedScopes: outboundOnlyPermissions,
    enabledCapabilities: [
      {
        capabilityId: "message_publication",
        resourceType: "message",
        direction: "publish_after_review" as const
      }
    ]
  };
}

function sameResourceMultiOutboundPolicy() {
  return {
    provider: sameResourceMultiOutboundFixtureManifest.provider,
    manifestVersion: sameResourceMultiOutboundFixtureManifest.manifestVersion,
    grantedScopes: outboundOnlyPermissions,
    enabledCapabilities: [
      { ...primaryMessagePublicationScope, direction: "publish_after_review" as const },
      { ...secondaryMessagePublicationScope, direction: "publish_after_review" as const }
    ]
  };
}

function mixedObservePublishPolicy() {
  return {
    provider: mixedObservePublishFixtureManifest.provider,
    manifestVersion: mixedObservePublishFixtureManifest.manifestVersion,
    grantedScopes: [selectedTwoWayPermissions[0], ...outboundOnlyPermissions],
    enabledCapabilities: [
      { ...selectedWorkItemObservationScope, direction: "observe" as const },
      {
        capabilityId: "message_publication",
        resourceType: "message",
        direction: "publish_after_review" as const
      }
    ]
  };
}

function observedIssueAndPullRequestPolicy() {
  return {
    provider: githubProviderManifestV1.provider,
    manifestVersion: githubProviderManifestV1.manifestVersion,
    grantedScopes: githubReadPermissions,
    enabledCapabilities: [
      { ...githubIssueObservationScope, direction: "observe" as const },
      { ...githubPullRequestObservationScope, direction: "observe" as const }
    ]
  };
}

function observedSameResourceCapabilitiesPolicy() {
  return {
    provider: sameResourceMultiCapabilityFixtureManifest.provider,
    manifestVersion: sameResourceMultiCapabilityFixtureManifest.manifestVersion,
    grantedScopes: githubReadPermissions,
    enabledCapabilities: [
      { ...primaryIssueObservationScope, direction: "observe" as const },
      { ...secondaryIssueObservationScope, direction: "observe" as const }
    ]
  };
}

function observedPrimaryWithTwoCaptureCapabilitiesPolicy() {
  return {
    provider: sameResourceMultiCapabilityFixtureManifest.provider,
    manifestVersion: sameResourceMultiCapabilityFixtureManifest.manifestVersion,
    grantedScopes: githubReadPermissions,
    enabledCapabilities: [
      { ...primaryIssueObservationScope, direction: "observe" as const },
      { ...primaryIssueObservationScope, direction: "capture_link" as const },
      { ...secondaryIssueObservationScope, direction: "capture_link" as const }
    ]
  };
}

function selectedTwoWayPolicy() {
  return {
    provider: selectedTwoWayFixtureManifest.provider,
    manifestVersion: selectedTwoWayFixtureManifest.manifestVersion,
    grantedScopes: selectedTwoWayPermissions,
    enabledCapabilities: [
      {
        ...selectedWorkItemObservationScope,
        direction: "observe" as const
      },
      {
        capabilityId: "selected_work_item_sync",
        resourceType: "work_item",
        direction: "keep_selected_fields_in_sync" as const,
        selectedFields: ["task.lifecycle"]
      }
    ]
  };
}

function exactObservationBindingPolicy() {
  return {
    provider: exactObservationBindingFixtureManifest.provider,
    manifestVersion: exactObservationBindingFixtureManifest.manifestVersion,
    grantedScopes: selectedTwoWayPermissions,
    enabledCapabilities: [
      { ...selectedWorkItemObservationScope, direction: "observe" as const },
      { ...alternateWorkItemObservationScope, direction: "observe" as const },
      {
        capabilityId: "selected_work_item_sync",
        resourceType: "work_item",
        direction: "keep_selected_fields_in_sync" as const,
        selectedFields: ["task.lifecycle"]
      }
    ]
  };
}

function connectFixture(
  harness: ReferenceIntegrationProviderHarness,
  input: {
    ownerId: string;
    connectionId: string;
    providerInstanceId: string;
    stableSubject: string;
    policy: unknown;
  }
) {
  return harness.connect(input);
}

function enabledHarness() {
  const harness = new ReferenceIntegrationProviderHarness(githubProviderManifestV1, {
    isProviderInstanceId: (value) => value === "github.com"
  });
  harness.setGateState({ platformEnabled: true, providerEnabled: true });
  return harness;
}

function connect(
  harness: ReferenceIntegrationProviderHarness,
  connectionId: string,
  stableSubject: string,
  inputOwnerId = ownerId,
  providerInstanceId = "github.com"
) {
  return harness.connect({
    ownerId: inputOwnerId,
    connectionId,
    providerInstanceId,
    stableSubject,
    policy: observedProviderPolicy(harness.manifest)
  });
}

describe("reference integration provider conformance harness foundation", () => {
  it("starts with zero accounts and rejects work or unsupported directions behind default-off gates", () => {
    const harness = new ReferenceIntegrationProviderHarness(githubProviderManifestV1, {
      isProviderInstanceId: (value) => value === "github.com"
    });

    expect(harness.snapshot(ownerId).counts.connections).toBe(0);
    expect(() => connect(harness, "connection-a", "subject-a")).toThrow(
      ReferenceProviderConformanceError
    );
    expect(githubProviderManifestV1.delivery.outbound.defaultEnabled).toBe(false);

    harness.setGateState({ platformEnabled: true, providerEnabled: true });
    expect(() =>
      harness.connect({
        ownerId,
        connectionId: "connection-a",
        providerInstanceId: "github.com",
        stableSubject: "subject-a",
        policy: {
          ...observedProviderPolicy(),
          enabledCapabilities: [
            {
              capabilityId: "available_work",
              resourceType: "issue",
              direction: "publish_after_review"
            }
          ]
        }
      })
    ).toThrow(IntegrationProviderPolicyError);
    expect(harness.snapshot(ownerId).counts.connections).toBe(0);
  });

  it("requires both provider gates and an enabled capture-link policy", () => {
    const harness = enabledHarness();
    harness.connect({
      ownerId,
      connectionId: "connection-a",
      providerInstanceId: "github.com",
      stableSubject: "subject-a",
      policy: observedProviderPolicy(githubProviderManifestV1, false)
    });
    harness.authoritativeReconcile({
      ...githubIssueObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "full",
      cursor: "cursor-a",
      resources: [sharedIssue]
    });
    const link = () =>
      harness.linkSource({
        ownerId,
        connectionId: "connection-a",
        linkId: "link-a",
        taskId: "task-a",
        capabilityId: githubIssueObservationScope.capabilityId,
        resource: sharedIssue
      });

    harness.setGateState({ platformEnabled: false, providerEnabled: true });
    expect(link).toThrow("default-off gates");
    harness.setGateState({ platformEnabled: true, providerEnabled: true });
    expect(link).toThrow("does not enable capture and link");
    expect(harness.snapshot(ownerId).counts).toMatchObject({ localTasks: 0, sourceLinks: 0 });
  });

  it("supports one and many independent accounts while duplicate callbacks stay idempotent", () => {
    const harness = enabledHarness();

    expect(connect(harness, "connection-a", "subject-a")).toEqual({
      outcome: "created",
      connectionId: "connection-a"
    });
    expect(connect(harness, "discarded-callback-id", "subject-a")).toEqual({
      outcome: "existing",
      connectionId: "connection-a"
    });
    expect(harness.snapshot(ownerId).counts.connections).toBe(1);

    expect(connect(harness, "connection-b", "subject-b")).toEqual({
      outcome: "created",
      connectionId: "connection-b"
    });
    expect(harness.snapshot(ownerId)).toMatchObject({
      counts: { connections: 2, observationScopes: 2, pendingReconciliations: 2 },
      connections: [
        { connectionId: "connection-a", stableSubject: "subject-a", health: "stale" },
        { connectionId: "connection-b", stableSubject: "subject-b", health: "stale" }
      ]
    });
  });

  it("scopes the same immutable subject to its exact provider instance", () => {
    const githubHarness = enabledHarness();
    connect(githubHarness, "connection-public", "subject-a");
    expect(() =>
      connect(
        githubHarness,
        "connection-enterprise",
        "subject-a",
        ownerId,
        "github.enterprise.example"
      )
    ).toThrow("not declared by this fixture");

    const harness = new ReferenceIntegrationProviderHarness(multiInstanceFixtureManifest, {
      isProviderInstanceId: (value) =>
        value === "github.com" || value === "github.enterprise.example"
    });
    harness.setGateState({ platformEnabled: true, providerEnabled: true });

    expect(connect(harness, "connection-public", "subject-a")).toEqual({
      outcome: "created",
      connectionId: "connection-public"
    });
    expect(
      connect(harness, "connection-enterprise", "subject-a", ownerId, "github.enterprise.example")
    ).toEqual({ outcome: "created", connectionId: "connection-enterprise" });
    expect(connect(harness, "duplicate-public", "subject-a")).toEqual({
      outcome: "existing",
      connectionId: "connection-public"
    });

    expect(harness.snapshot(ownerId).connections).toMatchObject([
      {
        connectionId: "connection-enterprise",
        providerInstanceId: "github.enterprise.example",
        stableSubject: "subject-a"
      },
      {
        connectionId: "connection-public",
        providerInstanceId: "github.com",
        stableSubject: "subject-a"
      }
    ]);
    expect(() =>
      harness.authoritativeReconcile({
        ...githubIssueObservationScope,
        ownerId,
        connectionId: "connection-enterprise",
        mode: "full",
        cursor: "enterprise-cursor",
        resources: [sharedIssue]
      })
    ).toThrow("another provider instance");
    for (const connectionId of ["connection-public", "connection-enterprise"]) {
      expect(
        harness.receiveHint({
          ...githubIssueObservationScope,
          ownerId,
          connectionId,
          deliveryId: "same-provider-delivery-id",
          sequence: 1
        })
      ).toEqual({ outcome: "accepted", scheduled: false });
    }
    expect(harness.snapshot(ownerId).counts).toMatchObject({
      connections: 2,
      deliveryReceipts: 2,
      pendingReconciliations: 2
    });
    expect(() => connect(harness, "cross-owner", "subject-a", "owner-b", "github.com")).toThrow(
      "already owned by another owner"
    );
  });

  it("deduplicates one canonical resource observed through two connections", () => {
    const harness = enabledHarness();
    connect(harness, "connection-a", "subject-a");
    connect(harness, "connection-b", "subject-b");

    harness.authoritativeReconcile({
      ...githubIssueObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "full",
      cursor: "cursor-a",
      resources: [sharedIssue]
    });
    const snapshot = harness.authoritativeReconcile({
      ...githubIssueObservationScope,
      ownerId,
      connectionId: "connection-b",
      mode: "full",
      cursor: "cursor-b",
      resources: [{ ...sharedIssue, revision: "v2" }]
    });

    expect(snapshot.counts).toMatchObject({
      connections: 2,
      canonicalResources: 1,
      observations: 2
    });
    expect(snapshot.canonicalResources).toMatchObject([
      { immutableResourceId: "I_shared", observationCount: 2, linkedTaskCount: 0 }
    ]);
    expect(
      snapshot.observations.map(({ connectionId, revision }) => [connectionId, revision])
    ).toEqual([
      ["connection-a", "v1"],
      ["connection-b", "v2"]
    ]);
  });

  it("keeps task and source-link identities separate for several exact sources on one task", () => {
    const harness = enabledHarness();
    connect(harness, "connection-a", "subject-a");
    const secondIssue = {
      ...sharedIssue,
      immutableResourceId: "I_second"
    };
    harness.authoritativeReconcile({
      ...githubIssueObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "full",
      cursor: "cursor-a",
      resources: [sharedIssue, secondIssue]
    });

    expect(
      harness.linkSource({
        ownerId,
        connectionId: "connection-a",
        linkId: "link-shared",
        taskId: "task-one",
        capabilityId: githubIssueObservationScope.capabilityId,
        resource: sharedIssue
      })
    ).toEqual({ outcome: "created", linkId: "link-shared" });
    expect(
      harness.linkSource({
        ownerId,
        connectionId: "connection-a",
        linkId: "link-second",
        taskId: "task-one",
        capabilityId: githubIssueObservationScope.capabilityId,
        resource: secondIssue
      })
    ).toEqual({ outcome: "created", linkId: "link-second" });
    expect(
      harness.linkSource({
        ownerId,
        connectionId: "connection-a",
        linkId: "discarded-duplicate-link",
        taskId: "task-one",
        capabilityId: githubIssueObservationScope.capabilityId,
        resource: sharedIssue
      })
    ).toEqual({ outcome: "existing", linkId: "link-shared" });
    expect(() =>
      harness.linkSource({
        ownerId,
        connectionId: "connection-a",
        linkId: "conflicting-link",
        taskId: "task-two",
        capabilityId: githubIssueObservationScope.capabilityId,
        resource: sharedIssue
      })
    ).toThrow("already linked to an active task");

    const snapshot = harness.snapshot(ownerId);
    expect(snapshot.counts).toMatchObject({
      canonicalResources: 2,
      localTasks: 1,
      sourceLinks: 2
    });
    expect(snapshot.localTasks).toEqual([{ taskId: "task-one" }]);
    expect(snapshot.sourceLinks.map(({ linkId, taskId }) => [linkId, taskId])).toEqual([
      ["link-second", "task-one"],
      ["link-shared", "task-one"]
    ]);
    expect(snapshot.canonicalResources).toMatchObject([
      { linkedTaskCount: 1, sourceLinkCount: 1 },
      { linkedTaskCount: 1, sourceLinkCount: 1 }
    ]);
  });

  it("keeps provider subjects exclusive and canonical identity owner-scoped", () => {
    const harness = enabledHarness();
    connect(harness, "connection-a", "subject-a", "owner-a");
    connect(harness, "connection-b", "subject-b", "owner-b");
    for (const [inputOwnerId, connectionId] of [
      ["owner-a", "connection-a"],
      ["owner-b", "connection-b"]
    ] as const) {
      harness.authoritativeReconcile({
        ...githubIssueObservationScope,
        ownerId: inputOwnerId,
        connectionId,
        mode: "full",
        cursor: `${connectionId}-cursor`,
        resources: [sharedIssue]
      });
    }

    const ownerA = harness.snapshot("owner-a");
    const ownerB = harness.snapshot("owner-b");
    expect(ownerA.counts).toMatchObject({ connections: 1, canonicalResources: 1, observations: 1 });
    expect(ownerB.counts).toMatchObject({ connections: 1, canonicalResources: 1, observations: 1 });
    expect(ownerA.canonicalResources[0]?.key).not.toBe(ownerB.canonicalResources[0]?.key);
    expect(() => connect(harness, "conflicting-connection", "subject-a", "owner-b")).toThrow(
      "already owned by another owner"
    );
    expect(harness.snapshot("owner-a").counts.connections).toBe(1);
    expect(harness.snapshot("owner-b").counts.connections).toBe(1);
  });

  it("deduplicates replayed hints, coalesces out-of-order hints, and waits for refetch authority", () => {
    const harness = enabledHarness();
    connect(harness, "connection-a", "subject-a");
    harness.authoritativeReconcile({
      ...githubIssueObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "full",
      cursor: "cursor-1",
      resources: [sharedIssue]
    });

    expect(
      harness.receiveHint({
        ...githubIssueObservationScope,
        ownerId,
        connectionId: "connection-a",
        deliveryId: "delivery-20",
        sequence: 20
      })
    ).toEqual({ outcome: "accepted", scheduled: true });
    expect(
      harness.receiveHint({
        ...githubIssueObservationScope,
        ownerId,
        connectionId: "connection-a",
        deliveryId: "delivery-20",
        sequence: 20
      })
    ).toEqual({ outcome: "duplicate", scheduled: false });
    expect(
      harness.receiveHint({
        ...githubIssueObservationScope,
        ownerId,
        connectionId: "connection-a",
        deliveryId: "delivery-19",
        sequence: 19
      })
    ).toEqual({ outcome: "out_of_order", scheduled: false });

    const hinted = harness.snapshot(ownerId);
    expect(hinted.counts).toMatchObject({
      canonicalResources: 1,
      observations: 1,
      deliveryReceipts: 2,
      pendingReconciliations: 1
    });
    expect(hinted.observations[0]?.revision).toBe("v1");

    const reconciled = harness.authoritativeReconcile({
      ...githubIssueObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "incremental",
      cursor: "cursor-2",
      resources: [{ ...sharedIssue, revision: "v2" }]
    });
    expect(reconciled.counts.pendingReconciliations).toBe(0);
    expect(reconciled.observations[0]?.revision).toBe("v2");
    expect(
      harness.receiveHint({
        ...githubIssueObservationScope,
        ownerId,
        connectionId: "connection-a",
        deliveryId: "delivery-20",
        sequence: 20
      })
    ).toEqual({ outcome: "duplicate", scheduled: false });
    expect(harness.snapshot(ownerId).counts.pendingReconciliations).toBe(0);
  });

  it("requeues authoritative work when reconnect follows an unprocessed retained hint", () => {
    let nowMilliseconds = Date.UTC(2026, 0, 1);
    const harness = new ReferenceIntegrationProviderHarness(githubProviderManifestV1, {
      isProviderInstanceId: (value) => value === "github.com",
      nowMilliseconds: () => nowMilliseconds
    });
    harness.setGateState({ platformEnabled: true, providerEnabled: true });
    connect(harness, "connection-a", "subject-a");
    harness.authoritativeReconcile({
      ...githubIssueObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "full",
      cursor: "cursor-1",
      resources: [sharedIssue]
    });
    expect(
      harness.receiveHint({
        ...githubIssueObservationScope,
        ownerId,
        connectionId: "connection-a",
        deliveryId: "delivery-before-disconnect",
        sequence: 10
      })
    ).toEqual({ outcome: "accepted", scheduled: true });
    expect(
      harness.disconnect({
        ownerId,
        connectionId: "connection-a",
        remoteRevocation: "failed",
        localCleanup: "succeeded"
      })
    ).toEqual({ disconnected: true, remoteRevocation: "failed" });

    expect(connect(harness, "connection-b", "subject-a")).toEqual({
      outcome: "created",
      connectionId: "connection-b"
    });
    expect(() =>
      harness.authoritativeReconcile({
        ...githubIssueObservationScope,
        ownerId,
        connectionId: "connection-b",
        mode: "bogus" as never,
        cursor: "malformed-mode-cursor",
        resources: [sharedIssue]
      })
    ).toThrow("Reconciliation mode is invalid");
    expect(() =>
      harness.authoritativeReconcile({
        ...githubIssueObservationScope,
        ownerId,
        connectionId: "connection-b",
        mode: "full",
        cursor: "malformed-resources-cursor",
        resources: null as never
      })
    ).toThrow("Reconciliation resources are invalid");
    expect(() =>
      harness.authoritativeReconcile({
        ...githubIssueObservationScope,
        ownerId,
        connectionId: "connection-b",
        mode: "full",
        cursor: "malformed-resource-cursor",
        resources: [null as never]
      })
    ).toThrow("Observed resource is invalid");
    expect(() =>
      harness.authoritativeReconcile({
        ...githubIssueObservationScope,
        ownerId,
        connectionId: "connection-b",
        mode: "incremental",
        cursor: "partial-first-cursor",
        resources: [sharedIssue]
      })
    ).toThrow("requires an authoritative full baseline");
    expect(
      harness.receiveHint({
        ...githubIssueObservationScope,
        ownerId,
        connectionId: "connection-b",
        deliveryId: "delivery-before-disconnect",
        sequence: 10
      })
    ).toEqual({ outcome: "duplicate", scheduled: false });
    nowMilliseconds += 30 * 24 * 60 * 60 * 1_000;
    expect(
      harness.receiveHint({
        ...githubIssueObservationScope,
        ownerId,
        connectionId: "connection-b",
        deliveryId: "delivery-before-disconnect",
        sequence: 10
      })
    ).toEqual({ outcome: "accepted", scheduled: false });
    const reconnected = harness.snapshot(ownerId);
    expect(reconnected.connections).toMatchObject([
      { connectionId: "connection-b", health: "stale" }
    ]);
    expect(reconnected.counts).toMatchObject({
      observationScopes: 1,
      observations: 0,
      deliveryReceipts: 1,
      pendingReconciliations: 1
    });
    expect(reconnected.observationScopes).toMatchObject([
      {
        ...githubIssueObservationScope,
        cursor: null,
        hasAuthoritativeBaseline: false,
        requiresRevalidation: true
      }
    ]);
    const recovered = harness.authoritativeReconcile({
      ...githubIssueObservationScope,
      ownerId,
      connectionId: "connection-b",
      mode: "full",
      cursor: "reconnected-cursor",
      resources: [sharedIssue]
    });
    expect(recovered.connections[0]?.health).toBe("healthy");
    expect(recovered.counts.pendingReconciliations).toBe(0);
  });

  it("isolates permission loss and requires the manifest recovery mode after cursor expiry", () => {
    const harness = enabledHarness();
    connect(harness, "connection-a", "subject-a");
    connect(harness, "connection-b", "subject-b");
    for (const connectionId of ["connection-a", "connection-b"]) {
      harness.authoritativeReconcile({
        ...githubIssueObservationScope,
        ownerId,
        connectionId,
        mode: "full",
        cursor: `${connectionId}-cursor-1`,
        resources: [sharedIssue]
      });
    }

    const beforeMalformedScopes = harness.snapshot(ownerId);
    expect(() =>
      harness.replaceGrantedScopes({
        ownerId,
        connectionId: "connection-a",
        grantedScopes: null as never
      })
    ).toThrow("Granted scopes are invalid");
    expect(() =>
      harness.replaceGrantedScopes({
        ownerId,
        connectionId: "connection-a",
        grantedScopes: [null as never]
      })
    ).toThrow("Granted scopes are invalid");
    expect(harness.snapshot(ownerId)).toEqual(beforeMalformedScopes);

    expect(
      harness.replaceGrantedScopes({
        ownerId,
        connectionId: "connection-a",
        grantedScopes: githubReadPermissions.slice(0, 2)
      })
    ).toEqual({ accepted: false, health: "permission_required" });
    harness.expireCursor({
      ...githubIssueObservationScope,
      ownerId,
      connectionId: "connection-a"
    });
    expect(harness.snapshot(ownerId)).toMatchObject({
      counts: { canonicalResources: 1, observations: 2 },
      connections: [
        { connectionId: "connection-a", health: "permission_required" },
        { connectionId: "connection-b", health: "healthy" }
      ]
    });
    expect(() =>
      harness.authoritativeReconcile({
        ...githubIssueObservationScope,
        ownerId,
        connectionId: "connection-a",
        mode: "incremental",
        cursor: "blocked-cursor",
        resources: [sharedIssue]
      })
    ).toThrow("declared permissions");

    expect(
      harness.replaceGrantedScopes({
        ownerId,
        connectionId: "connection-a",
        grantedScopes: githubReadPermissions
      })
    ).toEqual({ accepted: true, health: "stale" });
    harness.expireCursor({
      ...githubIssueObservationScope,
      ownerId,
      connectionId: "connection-a"
    });
    expect(() =>
      harness.authoritativeReconcile({
        ...githubIssueObservationScope,
        ownerId,
        connectionId: "connection-a",
        mode: "incremental",
        cursor: "cursor-2",
        resources: [{ ...sharedIssue, revision: "v2" }]
      })
    ).toThrow("pagination restart");

    const recovered = harness.authoritativeReconcile({
      ...githubIssueObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "restart_pagination",
      cursor: "cursor-2",
      resources: [{ ...sharedIssue, revision: "v2" }]
    });
    expect(recovered.connections).toMatchObject([
      { connectionId: "connection-a", health: "healthy" },
      { connectionId: "connection-b", health: "healthy" }
    ]);
    expect(recovered.observationScopes).toContainEqual(
      expect.objectContaining({
        connectionId: "connection-a",
        ...githubIssueObservationScope,
        cursor: "cursor-2",
        requiresRevalidation: false,
        requiredRecoveryMode: null
      })
    );
    expect(recovered.counts).toMatchObject({
      canonicalResources: 1,
      observations: 2,
      pendingReconciliations: 0
    });
  });

  it("preserves state on local cleanup failure and purges locally despite failed revocation", () => {
    const harness = enabledHarness();
    connect(harness, "connection-a", "subject-a");
    connect(harness, "connection-b", "subject-b");
    harness.authoritativeReconcile({
      ...githubIssueObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "full",
      cursor: "cursor-a",
      resources: [
        sharedIssue,
        {
          providerInstanceId: "github.com",
          immutableResourceId: "I_unlinked_a",
          resourceType: "issue",
          revision: "v1"
        }
      ]
    });
    harness.authoritativeReconcile({
      ...githubIssueObservationScope,
      ownerId,
      connectionId: "connection-b",
      mode: "full",
      cursor: "cursor-b",
      resources: [sharedIssue]
    });
    harness.linkSource({
      ownerId,
      connectionId: "connection-a",
      linkId: "link-shared",
      taskId: "task-shared",
      capabilityId: githubIssueObservationScope.capabilityId,
      resource: sharedIssue
    });

    expect(() =>
      harness.disconnect({
        ownerId,
        connectionId: "connection-a",
        remoteRevocation: "failed",
        localCleanup: "unknown" as never
      })
    ).toThrow("Local cleanup outcome is invalid");
    expect(() =>
      harness.disconnect({
        ownerId,
        connectionId: "connection-a",
        remoteRevocation: "unknown" as never,
        localCleanup: "succeeded"
      })
    ).toThrow("Remote revocation outcome is invalid");
    expect(harness.snapshot(ownerId).counts).toMatchObject({
      connections: 2,
      observations: 3,
      disconnectReceipts: 0
    });

    expect(
      harness.disconnect({
        ownerId,
        connectionId: "connection-a",
        remoteRevocation: "failed",
        localCleanup: "failed"
      })
    ).toEqual({ disconnected: false, remoteRevocation: "failed" });
    const locallyPreserved = harness.snapshot(ownerId);
    expect(locallyPreserved.counts).toMatchObject({
      connections: 2,
      canonicalResources: 2,
      observations: 3,
      localTasks: 1,
      sourceLinks: 1,
      disconnectReceipts: 1
    });
    expect(locallyPreserved.connections[0]).toMatchObject({
      connectionId: "connection-a",
      health: "needs_attention"
    });

    expect(
      harness.disconnect({
        ownerId,
        connectionId: "connection-a",
        remoteRevocation: "failed",
        localCleanup: "succeeded"
      })
    ).toEqual({ disconnected: true, remoteRevocation: "failed" });
    expect(harness.snapshot(ownerId).counts).toMatchObject({
      connections: 1,
      canonicalResources: 1,
      observations: 1,
      localTasks: 1,
      sourceLinks: 1,
      disconnectReceipts: 2
    });

    expect(
      harness.disconnect({
        ownerId,
        connectionId: "connection-b",
        remoteRevocation: "failed",
        localCleanup: "succeeded"
      })
    ).toEqual({ disconnected: true, remoteRevocation: "failed" });
    const disconnected = harness.snapshot(ownerId);
    expect(disconnected.counts).toEqual({
      connections: 0,
      observationScopes: 0,
      canonicalResources: 1,
      observations: 0,
      localTasks: 1,
      sourceLinks: 1,
      deliveryReceipts: 0,
      pendingReconciliations: 0,
      disconnectReceipts: 3,
      outboundCommands: 0,
      pendingOutboundCommands: 0,
      outboundAcknowledgements: 0
    });
    expect(disconnected.canonicalResources[0]).toMatchObject({
      immutableResourceId: "I_shared",
      observationCount: 0,
      linkedTaskCount: 1,
      sourceLinkCount: 1
    });
    expect(disconnected.disconnectReceipts).toEqual([
      {
        connectionId: "connection-a",
        localCleanup: "failed",
        remoteRevocation: "failed"
      },
      {
        connectionId: "connection-a",
        localCleanup: "succeeded",
        remoteRevocation: "failed"
      },
      {
        connectionId: "connection-b",
        localCleanup: "succeeded",
        remoteRevocation: "failed"
      }
    ]);
  });

  it("models an outbound-only provider with default-off gates and account-scoped receipts", () => {
    const harness = new ReferenceIntegrationProviderHarness(outboundOnlyFixtureManifest, {
      isProviderInstanceId: (value) =>
        value === "commands.example" || value === "eu.commands.example"
    });
    harness.setGateState({ platformEnabled: true, providerEnabled: true });

    expect(() =>
      connectFixture(harness, {
        ownerId,
        connectionId: "unsupported-policy",
        providerInstanceId: "commands.example",
        stableSubject: "unsupported-subject",
        policy: {
          ...outboundOnlyPolicy(),
          enabledCapabilities: [
            {
              capabilityId: "message_publication",
              resourceType: "message",
              direction: "observe"
            }
          ]
        }
      })
    ).toThrow(IntegrationProviderPolicyError);

    for (const [connectionId, providerInstanceId] of [
      ["connection-public", "commands.example"],
      ["connection-eu", "eu.commands.example"]
    ] as const) {
      expect(
        connectFixture(harness, {
          ownerId,
          connectionId,
          providerInstanceId,
          stableSubject: "same-instance-scoped-subject",
          policy: outboundOnlyPolicy()
        })
      ).toEqual({ outcome: "created", connectionId });
    }

    const publicCommand = {
      ownerId,
      connectionId: "connection-public",
      commandId: "command-public",
      providerInstanceId: "commands.example",
      capabilityId: "message_publication",
      observationCapabilityId: null,
      idempotencyKey: "same-idempotency-key",
      payloadFingerprint: payloadFingerprints.reviewed,
      operation: "create" as const,
      resource: { immutableResourceId: "message-1", resourceType: "message" },
      expectedRevision: null
    };
    harness.setGateState({ platformEnabled: true, providerEnabled: false });
    expect(() => harness.submitOutboundCommand(publicCommand)).toThrow("default-off gates");
    expect(harness.snapshot(ownerId).counts.outboundCommands).toBe(0);

    harness.setGateState({ platformEnabled: true, providerEnabled: true });
    expect(() =>
      harness.submitOutboundCommand({
        ...publicCommand,
        payloadFingerprint: "sha256:reviewed-payload"
      })
    ).toThrow("content-free lowercase SHA-256 digest");
    expect(() =>
      harness.submitOutboundCommand({
        ...publicCommand,
        commandId: "malformed-operation-command",
        idempotencyKey: "malformed-operation-key",
        operation: "bogus" as typeof publicCommand.operation
      })
    ).toThrow("Outbound operation is invalid");
    expect(() =>
      harness.submitOutboundCommand({
        ...publicCommand,
        commandId: "malformed-resource-command",
        idempotencyKey: "malformed-resource-key",
        resource: null as never
      })
    ).toThrow("Command resource is invalid");
    expect(() =>
      harness.submitOutboundCommand({
        ...publicCommand,
        commandId: "malformed-idempotency-command",
        idempotencyKey: null as never
      })
    ).toThrow("Idempotency key is invalid");
    expect(() =>
      harness.submitOutboundCommand({
        ...publicCommand,
        commandId: `bad\u0000${"x".repeat(501)}`,
        idempotencyKey: "malformed-command-id-key"
      })
    ).toThrow("Command is invalid");
    expect(() =>
      harness.submitOutboundCommand({
        ...publicCommand,
        commandId: "unsupported-command",
        idempotencyKey: "unsupported-key",
        operation: "update"
      })
    ).toThrow("manifest does not support this outbound operation");
    expect(harness.submitOutboundCommand(publicCommand)).toEqual({
      outcome: "created",
      commandId: "command-public",
      status: "pending"
    });
    expect(
      harness.submitOutboundCommand({
        ...publicCommand,
        connectionId: "connection-eu",
        commandId: "command-eu",
        providerInstanceId: "eu.commands.example"
      })
    ).toEqual({ outcome: "created", commandId: "command-eu", status: "pending" });

    expect(outboundOnlyFixtureManifest.delivery.inbound).toMatchObject({
      mechanisms: ["manual_refresh"],
      webhookVerification: "not_applicable",
      deliveryIdentity: "not_applicable",
      cursor: "not_applicable"
    });
    const outboundSnapshot = harness.snapshot(ownerId);
    expect(outboundSnapshot.counts).toEqual({
      connections: 2,
      observationScopes: 0,
      canonicalResources: 0,
      observations: 0,
      localTasks: 0,
      sourceLinks: 0,
      deliveryReceipts: 0,
      pendingReconciliations: 0,
      disconnectReceipts: 0,
      outboundCommands: 2,
      pendingOutboundCommands: 2,
      outboundAcknowledgements: 0
    });
    expect(outboundSnapshot.outboundCommands).toEqual([
      {
        commandId: "command-eu",
        connectionId: "connection-eu",
        provider: "fixture_outbound",
        providerInstanceId: "eu.commands.example",
        capabilityId: "message_publication",
        observationCapabilityId: null,
        idempotencyKey: "same-idempotency-key",
        operation: "create",
        status: "pending"
      },
      {
        commandId: "command-public",
        connectionId: "connection-public",
        provider: "fixture_outbound",
        providerInstanceId: "commands.example",
        capabilityId: "message_publication",
        observationCapabilityId: null,
        idempotencyKey: "same-idempotency-key",
        operation: "create",
        status: "pending"
      }
    ]);
    expect(outboundSnapshot.outboundAcknowledgements).toEqual([]);
    expect(
      harness.disconnect({
        ownerId,
        connectionId: "connection-public",
        localCleanup: "succeeded",
        remoteRevocation: "failed"
      })
    ).toEqual({ disconnected: true, remoteRevocation: "failed" });
    const disconnectedSnapshot = harness.snapshot(ownerId);
    expect(disconnectedSnapshot.counts).toEqual({
      connections: 1,
      observationScopes: 0,
      canonicalResources: 0,
      observations: 0,
      localTasks: 0,
      sourceLinks: 0,
      deliveryReceipts: 0,
      pendingReconciliations: 0,
      disconnectReceipts: 1,
      outboundCommands: 2,
      pendingOutboundCommands: 1,
      outboundAcknowledgements: 0
    });
    expect(
      disconnectedSnapshot.outboundCommands.map(({ commandId, status }) => [commandId, status])
    ).toEqual([
      ["command-eu", "pending"],
      ["command-public", "cancelled"]
    ]);

    connectFixture(harness, {
      ownerId,
      connectionId: "connection-public-reconnected",
      providerInstanceId: "commands.example",
      stableSubject: "same-instance-scoped-subject",
      policy: outboundOnlyPolicy()
    });
    expect(
      harness.submitOutboundCommand({
        ...publicCommand,
        connectionId: "connection-public-reconnected",
        commandId: "discarded-reconnected-command"
      })
    ).toEqual({ outcome: "existing", commandId: "command-public", status: "cancelled" });
    expect(() =>
      harness.acknowledgeOutboundCommand({
        ownerId,
        connectionId: "connection-public-reconnected",
        providerInstanceId: "commands.example",
        idempotencyKey: publicCommand.idempotencyKey,
        acknowledgementId: "late-ack"
      })
    ).toThrow("cancelled outbound command cannot be acknowledged");

    connectFixture(harness, {
      ownerId,
      connectionId: "connection-public",
      providerInstanceId: "commands.example",
      stableSubject: "different-subject",
      policy: outboundOnlyPolicy()
    });
    expect(
      harness.submitOutboundCommand({
        ...publicCommand,
        connectionId: "connection-public",
        commandId: "command-different-account"
      })
    ).toEqual({ outcome: "created", commandId: "command-different-account", status: "pending" });
    expect(
      harness.acknowledgeOutboundCommand({
        ownerId,
        connectionId: "connection-public",
        providerInstanceId: "commands.example",
        idempotencyKey: publicCommand.idempotencyKey,
        acknowledgementId: "different-account-ack"
      })
    ).toEqual({
      outcome: "created",
      commandId: "command-different-account",
      status: "provider_acknowledged"
    });
  });

  it("records idempotent provider conflict and failure outcomes without payload content", () => {
    const harness = new ReferenceIntegrationProviderHarness(outboundOnlyFixtureManifest, {
      isProviderInstanceId: (value) => value === "commands.example"
    });
    harness.setGateState({ platformEnabled: true, providerEnabled: true });
    connectFixture(harness, {
      ownerId,
      connectionId: "connection-a",
      providerInstanceId: "commands.example",
      stableSubject: "subject-a",
      policy: outboundOnlyPolicy()
    });
    const conflictCommand = {
      ownerId,
      connectionId: "connection-a",
      commandId: "conflict-command",
      providerInstanceId: "commands.example",
      capabilityId: "message_publication",
      observationCapabilityId: null,
      idempotencyKey: "provider-conflict-key",
      payloadFingerprint: payloadFingerprints.reviewed,
      operation: "create" as const,
      resource: { immutableResourceId: "message-conflict", resourceType: "message" },
      expectedRevision: null
    };
    expect(harness.submitOutboundCommand(conflictCommand)).toEqual({
      outcome: "created",
      commandId: "conflict-command",
      status: "pending"
    });
    const conflictOutcome = {
      ownerId,
      connectionId: "connection-a",
      providerInstanceId: "commands.example",
      idempotencyKey: conflictCommand.idempotencyKey,
      outcome: "provider_conflict" as const
    };
    expect(harness.recordOutboundCommandOutcome(conflictOutcome)).toEqual({
      outcome: "created",
      commandId: "conflict-command",
      status: "provider_conflict"
    });
    expect(harness.recordOutboundCommandOutcome(conflictOutcome)).toEqual({
      outcome: "existing",
      commandId: "conflict-command",
      status: "provider_conflict"
    });
    expect(harness.submitOutboundCommand(conflictCommand)).toEqual({
      outcome: "existing",
      commandId: "conflict-command",
      status: "provider_conflict"
    });
    expect(() =>
      harness.recordOutboundCommandOutcome({ ...conflictOutcome, outcome: "provider_failed" })
    ).toThrow("already has another terminal outcome");
    expect(() =>
      harness.recordOutboundCommandOutcome({ ...conflictOutcome, outcome: "unknown" as never })
    ).toThrow("Provider command outcome is invalid");
    expect(() =>
      harness.acknowledgeOutboundCommand({
        ownerId,
        connectionId: "connection-a",
        providerInstanceId: "commands.example",
        idempotencyKey: conflictCommand.idempotencyKey,
        acknowledgementId: "late-success"
      })
    ).toThrow("terminal provider outcome cannot be acknowledged as success");

    const failedCommand = {
      ...conflictCommand,
      commandId: "failed-command",
      idempotencyKey: "provider-failed-key",
      payloadFingerprint: payloadFingerprints.lifecycleClosed,
      resource: { immutableResourceId: "message-failed", resourceType: "message" }
    };
    expect(harness.submitOutboundCommand(failedCommand).status).toBe("pending");
    expect(
      harness.recordOutboundCommandOutcome({
        ...conflictOutcome,
        idempotencyKey: failedCommand.idempotencyKey,
        outcome: "provider_failed"
      })
    ).toEqual({ outcome: "created", commandId: "failed-command", status: "provider_failed" });

    const snapshot = harness.snapshot(ownerId);
    expect(snapshot.counts).toMatchObject({
      outboundCommands: 2,
      pendingOutboundCommands: 0,
      outboundAcknowledgements: 0
    });
    expect(snapshot.outboundCommands.map(({ commandId, status }) => [commandId, status])).toEqual([
      ["conflict-command", "provider_conflict"],
      ["failed-command", "provider_failed"]
    ]);
    expect(snapshot.outboundCommands[0]).not.toHaveProperty("payloadFingerprint");
  });

  it("routes same-resource outbound commands by exact capability", () => {
    const harness = new ReferenceIntegrationProviderHarness(
      sameResourceMultiOutboundFixtureManifest,
      { isProviderInstanceId: (value) => value === "commands.example" }
    );
    harness.setGateState({ platformEnabled: true, providerEnabled: true });
    connectFixture(harness, {
      ownerId,
      connectionId: "connection-a",
      providerInstanceId: "commands.example",
      stableSubject: "subject-a",
      policy: sameResourceMultiOutboundPolicy()
    });
    harness.setCapabilityGateState({
      ...primaryMessagePublicationScope,
      direction: "publish_after_review",
      enabled: false
    });
    const secondaryCommand = {
      ownerId,
      connectionId: "connection-a",
      commandId: "secondary-command",
      providerInstanceId: "commands.example",
      capabilityId: secondaryMessagePublicationScope.capabilityId,
      observationCapabilityId: null,
      idempotencyKey: "exact-capability-key",
      payloadFingerprint: payloadFingerprints.reviewed,
      operation: "create" as const,
      resource: { immutableResourceId: "message-1", resourceType: "message" },
      expectedRevision: null
    };
    expect(harness.submitOutboundCommand(secondaryCommand)).toEqual({
      outcome: "created",
      commandId: "secondary-command",
      status: "pending"
    });
    expect(() =>
      harness.submitOutboundCommand({
        ...secondaryCommand,
        commandId: "blocked-primary-command",
        capabilityId: primaryMessagePublicationScope.capabilityId,
        idempotencyKey: "blocked-primary-key"
      })
    ).toThrow("capability direction is disabled");
    expect(() =>
      harness.submitOutboundCommand({
        ...secondaryCommand,
        commandId: "conflicting-capability-retry",
        capabilityId: primaryMessagePublicationScope.capabilityId
      })
    ).toThrow("already used for another command intent");
    expect(harness.snapshot(ownerId).outboundCommands).toMatchObject([
      {
        commandId: "secondary-command",
        capabilityId: secondaryMessagePublicationScope.capabilityId,
        status: "pending"
      }
    ]);
  });

  it("allows independent publishing while an observation scope is stale and disabled", () => {
    const harness = new ReferenceIntegrationProviderHarness(mixedObservePublishFixtureManifest, {
      isProviderInstanceId: (value) => value === "mixed.example"
    });
    harness.setGateState({ platformEnabled: true, providerEnabled: true });
    connectFixture(harness, {
      ownerId,
      connectionId: "connection-a",
      providerInstanceId: "mixed.example",
      stableSubject: "subject-a",
      policy: mixedObservePublishPolicy()
    });
    harness.setCapabilityGateState({
      ...selectedWorkItemObservationScope,
      direction: "observe",
      enabled: false
    });

    expect(
      harness.submitOutboundCommand({
        ownerId,
        connectionId: "connection-a",
        commandId: "independent-publish",
        providerInstanceId: "mixed.example",
        capabilityId: "message_publication",
        observationCapabilityId: null,
        idempotencyKey: "independent-publish-key",
        payloadFingerprint: payloadFingerprints.reviewed,
        operation: "create",
        resource: { immutableResourceId: "message-1", resourceType: "message" },
        expectedRevision: null
      })
    ).toEqual({ outcome: "created", commandId: "independent-publish", status: "pending" });
    expect(harness.snapshot(ownerId)).toMatchObject({
      connections: [{ connectionId: "connection-a", health: "stale" }],
      counts: { observationScopes: 1, pendingReconciliations: 0, outboundCommands: 1 }
    });
  });

  it("keeps failed disconnect cleanup sticky across refresh before outbound work", () => {
    const harness = new ReferenceIntegrationProviderHarness(mixedObservePublishFixtureManifest, {
      isProviderInstanceId: (value) => value === "mixed.example"
    });
    harness.setGateState({ platformEnabled: true, providerEnabled: true });
    connectFixture(harness, {
      ownerId,
      connectionId: "connection-a",
      providerInstanceId: "mixed.example",
      stableSubject: "subject-a",
      policy: mixedObservePublishPolicy()
    });
    const observedWorkItem = {
      providerInstanceId: "mixed.example",
      immutableResourceId: "work-item-1",
      resourceType: "work_item",
      revision: "v1"
    };
    harness.authoritativeReconcile({
      ...selectedWorkItemObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "full",
      cursor: "cursor-1",
      resources: [observedWorkItem]
    });
    expect(
      harness.disconnect({
        ownerId,
        connectionId: "connection-a",
        remoteRevocation: "failed",
        localCleanup: "failed"
      })
    ).toEqual({ disconnected: false, remoteRevocation: "failed" });
    expect(
      harness.replaceGrantedScopes({
        ownerId,
        connectionId: "connection-a",
        grantedScopes: [selectedTwoWayPermissions[0], ...outboundOnlyPermissions]
      })
    ).toEqual({ accepted: true, health: "needs_attention" });
    const refreshed = harness.authoritativeReconcile({
      ...selectedWorkItemObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "full",
      cursor: "cursor-2",
      resources: [{ ...observedWorkItem, revision: "v2" }]
    });
    expect(refreshed.connections[0]?.health).toBe("needs_attention");
    expect(() =>
      harness.submitOutboundCommand({
        ownerId,
        connectionId: "connection-a",
        commandId: "blocked-after-cleanup-failure",
        providerInstanceId: "mixed.example",
        capabilityId: "message_publication",
        observationCapabilityId: null,
        idempotencyKey: "blocked-after-cleanup-failure-key",
        payloadFingerprint: payloadFingerprints.reviewed,
        operation: "create",
        resource: { immutableResourceId: "message-1", resourceType: "message" },
        expectedRevision: null
      })
    ).toThrow("does not need cleanup attention");
    expect(harness.snapshot(ownerId).counts.outboundCommands).toBe(0);
    expect(
      harness.disconnect({
        ownerId,
        connectionId: "connection-a",
        remoteRevocation: "failed",
        localCleanup: "succeeded"
      })
    ).toEqual({ disconnected: true, remoteRevocation: "failed" });
  });

  it("preflights capability kill switches before connection or observation mutations", () => {
    const harness = new ReferenceIntegrationProviderHarness(githubProviderManifestV1, {
      isProviderInstanceId: (value) => value === "github.com"
    });
    harness.setGateState({ platformEnabled: true, providerEnabled: true });
    const observeGate = {
      ...githubIssueObservationScope,
      direction: "observe" as const
    };
    harness.setCapabilityGateState({ ...observeGate, enabled: false });
    expect(() =>
      connectFixture(harness, {
        ownerId,
        connectionId: "blocked-connection",
        providerInstanceId: "github.com",
        stableSubject: "blocked-subject",
        policy: observedIssueAndPullRequestPolicy()
      })
    ).toThrow("capability direction is disabled");
    expect(harness.snapshot(ownerId).counts.connections).toBe(0);

    harness.setCapabilityGateState({ ...observeGate, enabled: true });
    connectFixture(harness, {
      ownerId,
      connectionId: "connection-a",
      providerInstanceId: "github.com",
      stableSubject: "subject-a",
      policy: observedIssueAndPullRequestPolicy()
    });
    harness.authoritativeReconcile({
      ...githubIssueObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "full",
      cursor: "issue-cursor-1",
      resources: [sharedIssue]
    });
    harness.authoritativeReconcile({
      ...githubPullRequestObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "full",
      cursor: "pull-request-cursor-1",
      resources: [sharedPullRequest]
    });
    const beforeDisable = harness.snapshot(ownerId);
    expect(beforeDisable.counts).toMatchObject({ canonicalResources: 2, observations: 2 });

    expect(
      harness.replaceGrantedScopes({
        ownerId,
        connectionId: "connection-a",
        grantedScopes: githubReadPermissions.slice(0, 2)
      })
    ).toEqual({ accepted: false, health: "permission_required" });
    expect(
      harness.replaceGrantedScopes({
        ownerId,
        connectionId: "connection-a",
        grantedScopes: githubReadPermissions
      })
    ).toEqual({ accepted: true, health: "stale" });
    expect(harness.snapshot(ownerId).counts.pendingReconciliations).toBe(2);
    const partiallyRevalidated = harness.authoritativeReconcile({
      ...githubPullRequestObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "incremental",
      cursor: "pull-request-revalidated-cursor",
      resources: [sharedPullRequest]
    });
    expect(partiallyRevalidated.connections[0]?.health).toBe("stale");
    expect(partiallyRevalidated.counts.pendingReconciliations).toBe(1);
    const fullyRevalidated = harness.authoritativeReconcile({
      ...githubIssueObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "incremental",
      cursor: "issue-revalidated-cursor",
      resources: [sharedIssue]
    });
    expect(fullyRevalidated.connections[0]?.health).toBe("healthy");
    expect(fullyRevalidated.counts.pendingReconciliations).toBe(0);

    harness.setCapabilityGateState({ ...observeGate, enabled: false });
    expect(() =>
      harness.receiveHint({
        ...githubIssueObservationScope,
        ownerId,
        connectionId: "connection-a",
        deliveryId: "blocked-delivery",
        sequence: 1
      })
    ).toThrow("capability direction is disabled");
    expect(() =>
      harness.authoritativeReconcile({
        ...githubIssueObservationScope,
        ownerId,
        connectionId: "connection-a",
        mode: "full",
        cursor: "blocked-empty-cursor",
        resources: []
      })
    ).toThrow("capability direction is disabled");
    expect(() =>
      harness.expireCursor({
        ...githubIssueObservationScope,
        ownerId,
        connectionId: "connection-a"
      })
    ).toThrow("capability direction is disabled");

    expect(
      harness.receiveHint({
        ...githubPullRequestObservationScope,
        ownerId,
        connectionId: "connection-a",
        deliveryId: "pull-request-delivery",
        sequence: 2
      })
    ).toEqual({ outcome: "accepted", scheduled: true });
    harness.expireCursor({
      ...githubPullRequestObservationScope,
      ownerId,
      connectionId: "connection-a"
    });
    const recovered = harness.authoritativeReconcile({
      ...githubPullRequestObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "restart_pagination",
      cursor: "pull-request-recovered-cursor",
      resources: []
    });
    expect(recovered.counts).toMatchObject({
      canonicalResources: 1,
      observations: 1,
      deliveryReceipts: 1,
      pendingReconciliations: 0
    });
    expect(recovered.connections).toMatchObject([
      { connectionId: "connection-a", health: "stale" }
    ]);
    expect(recovered.observationScopes).toContainEqual(
      expect.objectContaining({
        connectionId: "connection-a",
        ...githubPullRequestObservationScope,
        cursor: "pull-request-recovered-cursor",
        requiresRevalidation: false,
        requiredRecoveryMode: null
      })
    );
    expect(recovered.canonicalResources).toMatchObject([{ resourceType: "issue" }]);
    expect(recovered.observations.map(({ revision }) => revision)).toEqual(["v1"]);
  });

  it("queues revalidation only while every effective gate and permission allows work", () => {
    const harness = enabledHarness();
    connect(harness, "connection-a", "subject-a");
    harness.authoritativeReconcile({
      ...githubIssueObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "full",
      cursor: "baseline-cursor",
      resources: [sharedIssue]
    });
    const observeGate = {
      ...githubIssueObservationScope,
      direction: "observe" as const
    };

    harness.setCapabilityGateState({ ...observeGate, enabled: false });
    harness.setGateState({ platformEnabled: true, providerEnabled: false });
    harness.setGateState({ platformEnabled: true, providerEnabled: true });
    expect(harness.snapshot(ownerId).counts.pendingReconciliations).toBe(0);
    harness.setCapabilityGateState({ ...observeGate, enabled: true });
    expect(harness.snapshot(ownerId).counts.pendingReconciliations).toBe(1);
    harness.authoritativeReconcile({
      ...githubIssueObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "incremental",
      cursor: "capability-restored-cursor",
      resources: [sharedIssue]
    });

    harness.setGateState({ platformEnabled: true, providerEnabled: false });
    harness.setCapabilityGateState({ ...observeGate, enabled: false });
    harness.setCapabilityGateState({ ...observeGate, enabled: true });
    harness.expireCursor({
      ...githubIssueObservationScope,
      ownerId,
      connectionId: "connection-a"
    });
    expect(harness.snapshot(ownerId).counts.pendingReconciliations).toBe(0);
    harness.setGateState({ platformEnabled: true, providerEnabled: true });
    expect(harness.snapshot(ownerId).counts.pendingReconciliations).toBe(1);

    expect(
      harness.replaceGrantedScopes({
        ownerId,
        connectionId: "connection-a",
        grantedScopes: githubReadPermissions.slice(0, 2)
      })
    ).toEqual({ accepted: false, health: "permission_required" });
    expect(harness.snapshot(ownerId).counts.pendingReconciliations).toBe(0);
    harness.setGateState({ platformEnabled: false, providerEnabled: true });
    harness.setGateState({ platformEnabled: true, providerEnabled: true });
    expect(harness.snapshot(ownerId).counts.pendingReconciliations).toBe(0);
    harness.setGateState({ platformEnabled: false, providerEnabled: true });
    expect(
      harness.replaceGrantedScopes({
        ownerId,
        connectionId: "connection-a",
        grantedScopes: githubReadPermissions
      })
    ).toEqual({ accepted: true, health: "stale" });
    expect(harness.snapshot(ownerId).counts.pendingReconciliations).toBe(0);
    harness.setGateState({ platformEnabled: true, providerEnabled: true });
    expect(harness.snapshot(ownerId).counts.pendingReconciliations).toBe(1);
    const recovered = harness.authoritativeReconcile({
      ...githubIssueObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "restart_pagination",
      cursor: "permission-restored-cursor",
      resources: [{ ...sharedIssue, revision: "v2" }]
    });
    expect(recovered.connections).toMatchObject([
      { connectionId: "connection-a", health: "healthy" }
    ]);
    expect(recovered.counts.pendingReconciliations).toBe(0);
  });

  it("keeps same-resource observation capabilities independently scoped", () => {
    const harness = new ReferenceIntegrationProviderHarness(
      sameResourceMultiCapabilityFixtureManifest,
      { isProviderInstanceId: (value) => value === "github.com" }
    );
    harness.setGateState({ platformEnabled: true, providerEnabled: true });
    connectFixture(harness, {
      ownerId,
      connectionId: "connection-a",
      providerInstanceId: "github.com",
      stableSubject: "subject-a",
      policy: observedSameResourceCapabilitiesPolicy()
    });
    expect(() =>
      harness.authoritativeReconcile({
        ...primaryIssueObservationScope,
        ownerId,
        connectionId: "connection-a",
        mode: "full",
        cursor: "over-limit-cursor",
        resources: [
          sharedIssue,
          { ...sharedIssue, immutableResourceId: "I_over_limit", revision: "other-v1" }
        ]
      })
    ).toThrow("synchronization item limit has been exceeded");
    expect(harness.snapshot(ownerId).counts).toMatchObject({
      canonicalResources: 0,
      observations: 0,
      pendingReconciliations: 2
    });
    harness.authoritativeReconcile({
      ...primaryIssueObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "full",
      cursor: "primary-cursor-1",
      resources: [{ ...sharedIssue, revision: "primary-v1" }]
    });
    harness.authoritativeReconcile({
      ...secondaryIssueObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "full",
      cursor: "secondary-cursor-1",
      resources: [{ ...sharedIssue, revision: "secondary-v1" }]
    });
    const beforeSparseResponse = harness.snapshot(ownerId);
    expect(() =>
      harness.authoritativeReconcile({
        ...primaryIssueObservationScope,
        ownerId,
        connectionId: "connection-a",
        mode: "full",
        cursor: "sparse-response-cursor",
        resources: Array(1) as ReferenceObservedResource[]
      })
    ).toThrow("Observed resource is invalid");
    expect(harness.snapshot(ownerId)).toEqual(beforeSparseResponse);

    expect(
      harness.receiveHint({
        ...primaryIssueObservationScope,
        ownerId,
        connectionId: "connection-a",
        deliveryId: "shared-delivery",
        sequence: 20
      })
    ).toEqual({ outcome: "accepted", scheduled: true });
    expect(
      harness.receiveHint({
        ...secondaryIssueObservationScope,
        ownerId,
        connectionId: "connection-a",
        deliveryId: "shared-delivery",
        sequence: 5
      })
    ).toEqual({ outcome: "accepted", scheduled: true });
    const interleaved = harness.snapshot(ownerId);
    expect(interleaved.counts).toMatchObject({
      canonicalResources: 1,
      observations: 2,
      deliveryReceipts: 2,
      pendingReconciliations: 2
    });
    expect(interleaved.observationScopes).toMatchObject([
      {
        ...primaryIssueObservationScope,
        cursor: "primary-cursor-1",
        lastHintSequence: 20
      },
      {
        ...secondaryIssueObservationScope,
        cursor: "secondary-cursor-1",
        lastHintSequence: 5
      }
    ]);

    harness.authoritativeReconcile({
      ...primaryIssueObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "incremental",
      cursor: "primary-cursor-2",
      resources: [{ ...sharedIssue, revision: "primary-v2" }]
    });
    harness.authoritativeReconcile({
      ...secondaryIssueObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "incremental",
      cursor: "secondary-cursor-2",
      resources: [{ ...sharedIssue, revision: "secondary-v2" }]
    });
    harness.setCapabilityGateState({
      ...primaryIssueObservationScope,
      direction: "observe",
      enabled: false
    });
    expect(() =>
      harness.authoritativeReconcile({
        ...primaryIssueObservationScope,
        ownerId,
        connectionId: "connection-a",
        mode: "full",
        cursor: "blocked-primary-empty-cursor",
        resources: []
      })
    ).toThrow("capability direction is disabled");

    const secondaryContinues = harness.authoritativeReconcile({
      ...secondaryIssueObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "full",
      cursor: "secondary-cursor-3",
      resources: []
    });
    expect(secondaryContinues.counts).toMatchObject({
      canonicalResources: 1,
      observations: 1,
      deliveryReceipts: 2,
      pendingReconciliations: 0
    });
    expect(secondaryContinues.observations).toMatchObject([
      {
        ...primaryIssueObservationScope,
        revision: "primary-v2"
      }
    ]);
    expect(secondaryContinues.observationScopes).toMatchObject([
      { ...primaryIssueObservationScope, cursor: "primary-cursor-2", lastHintSequence: 20 },
      { ...secondaryIssueObservationScope, cursor: "secondary-cursor-3", lastHintSequence: 5 }
    ]);
  });

  it("binds revision-dependent commands to the exact observation capability", () => {
    const harness = new ReferenceIntegrationProviderHarness(
      exactObservationBindingFixtureManifest,
      { isProviderInstanceId: (value) => value === "sync.example" }
    );
    harness.setGateState({ platformEnabled: true, providerEnabled: true });
    connectFixture(harness, {
      ownerId,
      connectionId: "connection-a",
      providerInstanceId: "sync.example",
      stableSubject: "subject-a",
      policy: exactObservationBindingPolicy()
    });
    const workItem = {
      providerInstanceId: "sync.example",
      immutableResourceId: "work-item-1",
      resourceType: "work_item"
    };
    harness.authoritativeReconcile({
      ...selectedWorkItemObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "full",
      cursor: "primary-cursor",
      resources: [{ ...workItem, revision: "primary-revision" }]
    });
    harness.authoritativeReconcile({
      ...alternateWorkItemObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "full",
      cursor: "alternate-cursor",
      resources: [{ ...workItem, revision: "alternate-revision" }]
    });
    harness.expireCursor({
      ...selectedWorkItemObservationScope,
      ownerId,
      connectionId: "connection-a"
    });

    const alternateCommand = {
      ownerId,
      connectionId: "connection-a",
      commandId: "alternate-observation-command",
      providerInstanceId: "sync.example",
      capabilityId: "selected_work_item_sync",
      observationCapabilityId: alternateWorkItemObservationScope.capabilityId,
      idempotencyKey: "alternate-observation-key",
      payloadFingerprint: payloadFingerprints.lifecycleOpen,
      operation: "update" as const,
      resource: {
        immutableResourceId: workItem.immutableResourceId,
        resourceType: workItem.resourceType
      },
      expectedRevision: "alternate-revision"
    };
    expect(harness.submitOutboundCommand(alternateCommand)).toEqual({
      outcome: "created",
      commandId: "alternate-observation-command",
      status: "pending"
    });
    expect(() =>
      harness.submitOutboundCommand({
        ...alternateCommand,
        commandId: "stale-primary-command",
        observationCapabilityId: selectedWorkItemObservationScope.capabilityId,
        idempotencyKey: "stale-primary-key",
        expectedRevision: "primary-revision"
      })
    ).toThrow("healthy, authoritatively reconciled observation scope");
    expect(() =>
      harness.submitOutboundCommand({
        ...alternateCommand,
        commandId: "wrong-alternate-revision-command",
        idempotencyKey: "wrong-alternate-revision-key",
        expectedRevision: "primary-revision"
      })
    ).toThrow("does not match this connection's observation");
    expect(harness.snapshot(ownerId)).toMatchObject({
      connections: [{ connectionId: "connection-a", health: "stale" }],
      counts: { observations: 2, pendingReconciliations: 1, outboundCommands: 1 },
      outboundCommands: [
        {
          commandId: "alternate-observation-command",
          observationCapabilityId: alternateWorkItemObservationScope.capabilityId,
          status: "pending"
        }
      ]
    });
  });

  it("requires source capture to use its exact observed capability", () => {
    const harness = new ReferenceIntegrationProviderHarness(
      sameResourceMultiCapabilityFixtureManifest,
      { isProviderInstanceId: (value) => value === "github.com" }
    );
    harness.setGateState({ platformEnabled: true, providerEnabled: true });
    connectFixture(harness, {
      ownerId,
      connectionId: "connection-a",
      providerInstanceId: "github.com",
      stableSubject: "subject-a",
      policy: observedPrimaryWithTwoCaptureCapabilitiesPolicy()
    });
    harness.authoritativeReconcile({
      ...primaryIssueObservationScope,
      ownerId,
      connectionId: "connection-a",
      mode: "full",
      cursor: "primary-cursor",
      resources: [sharedIssue]
    });
    expect(() =>
      harness.linkSource({
        ownerId,
        connectionId: "connection-a",
        linkId: "malformed-resource-link",
        taskId: "task-a",
        capabilityId: primaryIssueObservationScope.capabilityId,
        resource: null as never
      })
    ).toThrow("Source resource is invalid");
    expect(() =>
      harness.linkSource({
        ownerId,
        connectionId: "connection-a",
        linkId: "wrong-capability-link",
        taskId: "task-a",
        capabilityId: secondaryIssueObservationScope.capabilityId,
        resource: sharedIssue
      })
    ).toThrow("has not observed this source resource");
    expect(harness.snapshot(ownerId).counts).toMatchObject({ localTasks: 0, sourceLinks: 0 });

    expect(
      harness.linkSource({
        ownerId,
        connectionId: "connection-a",
        linkId: "primary-link",
        taskId: "task-a",
        capabilityId: primaryIssueObservationScope.capabilityId,
        resource: sharedIssue
      })
    ).toEqual({ outcome: "created", linkId: "primary-link" });
    expect(harness.snapshot(ownerId).sourceLinks).toMatchObject([
      {
        linkId: "primary-link",
        capabilityId: primaryIssueObservationScope.capabilityId,
        resourceType: primaryIssueObservationScope.resourceType
      }
    ]);
  });

  it("uses connection-exact revisions and idempotent provider acknowledgements", () => {
    const harness = new ReferenceIntegrationProviderHarness(selectedTwoWayFixtureManifest, {
      isProviderInstanceId: (value) => value === "sync.example" || value === "eu.sync.example"
    });
    harness.setGateState({ platformEnabled: true, providerEnabled: true });
    for (const [inputOwnerId, connectionId, stableSubject] of [
      ["owner-a", "connection-a", "subject-a"],
      ["owner-a", "connection-b", "subject-b"],
      ["owner-b", "connection-a", "subject-c"]
    ] as const) {
      connectFixture(harness, {
        ownerId: inputOwnerId,
        connectionId,
        providerInstanceId: "sync.example",
        stableSubject,
        policy: selectedTwoWayPolicy()
      });
    }
    const resource = {
      providerInstanceId: "sync.example",
      immutableResourceId: "work-item-1",
      resourceType: "work_item"
    };
    for (const [inputOwnerId, connectionId, revision] of [
      ["owner-a", "connection-a", "etag-owner-a-1"],
      ["owner-a", "connection-b", "etag-owner-a-2"],
      ["owner-b", "connection-a", "etag-owner-b-7"]
    ] as const) {
      harness.authoritativeReconcile({
        ...selectedWorkItemObservationScope,
        ownerId: inputOwnerId,
        connectionId,
        mode: "full",
        cursor: `${inputOwnerId}-${connectionId}-cursor`,
        resources: [{ ...resource, revision }]
      });
    }

    const firstCommand = {
      ownerId: "owner-a",
      connectionId: "connection-a",
      commandId: "command-1",
      providerInstanceId: "sync.example",
      capabilityId: "selected_work_item_sync",
      observationCapabilityId: selectedWorkItemObservationScope.capabilityId,
      idempotencyKey: "retry-key",
      payloadFingerprint: payloadFingerprints.lifecycleOpen,
      operation: "update" as const,
      resource: {
        immutableResourceId: resource.immutableResourceId,
        resourceType: resource.resourceType
      },
      expectedRevision: "etag-owner-a-1"
    };
    harness.setCapabilityGateState({
      ...selectedWorkItemObservationScope,
      direction: "observe",
      enabled: false
    });
    expect(() => harness.submitOutboundCommand(firstCommand)).toThrow(
      "healthy, authoritatively reconciled observation scope"
    );
    harness.setCapabilityGateState({
      ...selectedWorkItemObservationScope,
      direction: "observe",
      enabled: true
    });
    expect(() => harness.submitOutboundCommand(firstCommand)).toThrow(
      "healthy, authoritatively reconciled observation scope"
    );
    expect(harness.snapshot("owner-a").counts.pendingReconciliations).toBe(2);
    harness.authoritativeReconcile({
      ...selectedWorkItemObservationScope,
      ownerId: "owner-a",
      connectionId: "connection-a",
      mode: "incremental",
      cursor: "owner-a-capability-reenabled-cursor",
      resources: [{ ...resource, revision: "etag-owner-a-1" }]
    });

    harness.setGateState({ platformEnabled: true, providerEnabled: false });
    expect(() => harness.submitOutboundCommand(firstCommand)).toThrow("default-off gates");
    harness.setGateState({ platformEnabled: true, providerEnabled: true });
    expect(() => harness.submitOutboundCommand(firstCommand)).toThrow(
      "healthy, authoritatively reconciled observation scope"
    );
    harness.authoritativeReconcile({
      ...selectedWorkItemObservationScope,
      ownerId: "owner-a",
      connectionId: "connection-a",
      mode: "incremental",
      cursor: "owner-a-provider-reenabled-cursor",
      resources: [{ ...resource, revision: "etag-owner-a-1" }]
    });
    for (const [inputOwnerId, connectionId, revision] of [
      ["owner-a", "connection-b", "etag-owner-a-2"],
      ["owner-b", "connection-a", "etag-owner-b-7"]
    ] as const) {
      harness.authoritativeReconcile({
        ...selectedWorkItemObservationScope,
        ownerId: inputOwnerId,
        connectionId,
        mode: "incremental",
        cursor: `${inputOwnerId}-${connectionId}-provider-reenabled-cursor`,
        resources: [{ ...resource, revision }]
      });
    }

    harness.setCapabilityGateState({
      capabilityId: "selected_work_item_sync",
      resourceType: "work_item",
      direction: "keep_selected_fields_in_sync",
      enabled: false
    });
    harness.authoritativeReconcile({
      ...selectedWorkItemObservationScope,
      ownerId: "owner-a",
      connectionId: "connection-a",
      mode: "incremental",
      cursor: "owner-a-connection-a-observe-only-cursor",
      resources: [{ ...resource, revision: "etag-owner-a-1" }]
    });
    expect(() => harness.submitOutboundCommand(firstCommand)).toThrow(
      "capability direction is disabled"
    );
    expect(harness.snapshot("owner-a").counts.outboundCommands).toBe(0);
    harness.setCapabilityGateState({
      capabilityId: "selected_work_item_sync",
      resourceType: "work_item",
      direction: "keep_selected_fields_in_sync",
      enabled: true
    });
    harness.expireCursor({
      ...selectedWorkItemObservationScope,
      ownerId: "owner-a",
      connectionId: "connection-a"
    });
    expect(() => harness.submitOutboundCommand(firstCommand)).toThrow(
      "healthy, authoritatively reconciled observation scope"
    );
    expect(harness.snapshot("owner-a").counts.outboundCommands).toBe(0);
    harness.authoritativeReconcile({
      ...selectedWorkItemObservationScope,
      ownerId: "owner-a",
      connectionId: "connection-a",
      mode: "restart_pagination",
      cursor: "owner-a-connection-a-recovered-cursor",
      resources: [{ ...resource, revision: "etag-owner-a-1" }]
    });
    expect(harness.submitOutboundCommand(firstCommand)).toEqual({
      outcome: "created",
      commandId: "command-1",
      status: "pending"
    });
    expect(() =>
      harness.submitOutboundCommand({
        ...firstCommand,
        commandId: "wrong-revision-command",
        idempotencyKey: "wrong-revision-key",
        expectedRevision: "etag-owner-a-2"
      })
    ).toThrow("does not match this connection's observation");
    expect(() =>
      harness.submitOutboundCommand({
        ...firstCommand,
        commandId: "unsafe-revision-command",
        idempotencyKey: "unsafe-revision-key",
        expectedRevision: Number.NaN as never
      })
    ).toThrow("Provider revision is invalid");
    expect(harness.snapshot("owner-a").counts.outboundCommands).toBe(1);

    harness.authoritativeReconcile({
      ...selectedWorkItemObservationScope,
      ownerId: "owner-a",
      connectionId: "connection-a",
      mode: "incremental",
      cursor: "owner-a-connection-a-cursor-2",
      resources: [{ ...resource, revision: "etag-owner-a-3" }]
    });
    expect(
      harness.submitOutboundCommand({ ...firstCommand, commandId: "discarded-retry-command" })
    ).toEqual({ outcome: "existing", commandId: "command-1", status: "pending" });
    expect(() =>
      harness.submitOutboundCommand({
        ...firstCommand,
        commandId: "conflicting-retry-command",
        payloadFingerprint: payloadFingerprints.lifecycleClosed
      })
    ).toThrow("already used for another command intent");
    expect(() =>
      harness.submitOutboundCommand({
        ...firstCommand,
        commandId: "different-resource-retry-command",
        resource: { ...firstCommand.resource, immutableResourceId: "work-item-2" }
      })
    ).toThrow("already used for another command intent");
    expect(harness.snapshot("owner-a").counts).toMatchObject({
      outboundCommands: 1,
      pendingOutboundCommands: 1,
      outboundAcknowledgements: 0
    });

    expect(() =>
      harness.acknowledgeOutboundCommand({
        ownerId: firstCommand.ownerId,
        connectionId: "connection-b",
        providerInstanceId: firstCommand.providerInstanceId,
        idempotencyKey: firstCommand.idempotencyKey,
        acknowledgementId: "ack-1"
      })
    ).toThrow("does not exist");
    expect(() =>
      harness.acknowledgeOutboundCommand({
        ownerId: firstCommand.ownerId,
        connectionId: firstCommand.connectionId,
        providerInstanceId: "eu.sync.example",
        idempotencyKey: firstCommand.idempotencyKey,
        acknowledgementId: "ack-1"
      })
    ).toThrow("cannot acknowledge a command from another provider instance");
    expect(() =>
      harness.acknowledgeOutboundCommand({
        ownerId: "owner-b",
        connectionId: "connection-a",
        providerInstanceId: "sync.example",
        idempotencyKey: firstCommand.idempotencyKey,
        acknowledgementId: "ack-1"
      })
    ).toThrow("does not exist");

    const acknowledgement = {
      ownerId: firstCommand.ownerId,
      connectionId: firstCommand.connectionId,
      providerInstanceId: firstCommand.providerInstanceId,
      idempotencyKey: firstCommand.idempotencyKey,
      acknowledgementId: "ack-1"
    };
    expect(harness.acknowledgeOutboundCommand(acknowledgement)).toEqual({
      outcome: "created",
      commandId: "command-1",
      status: "provider_acknowledged"
    });
    expect(harness.acknowledgeOutboundCommand(acknowledgement)).toEqual({
      outcome: "existing",
      commandId: "command-1",
      status: "provider_acknowledged"
    });
    expect(() =>
      harness.acknowledgeOutboundCommand({ ...acknowledgement, acknowledgementId: "ack-2" })
    ).toThrow("already has another provider acknowledgement");
    expect(harness.snapshot("owner-a").observations.map(({ revision }) => revision)).toEqual([
      "etag-owner-a-3",
      "etag-owner-a-2"
    ]);
    expect(
      harness.submitOutboundCommand({ ...firstCommand, commandId: "discarded-acknowledged-retry" })
    ).toEqual({
      outcome: "existing",
      commandId: "command-1",
      status: "provider_acknowledged"
    });

    expect(
      harness.submitOutboundCommand({
        ...firstCommand,
        commandId: "command-2",
        idempotencyKey: "pending-key",
        payloadFingerprint: payloadFingerprints.lifecyclePending,
        expectedRevision: "etag-owner-a-3"
      })
    ).toEqual({ outcome: "created", commandId: "command-2", status: "pending" });
    expect(
      harness.submitOutboundCommand({
        ...firstCommand,
        connectionId: "connection-b",
        commandId: "command-second-account",
        expectedRevision: "etag-owner-a-2"
      })
    ).toEqual({ outcome: "created", commandId: "command-second-account", status: "pending" });
    expect(
      harness.submitOutboundCommand({
        ...firstCommand,
        ownerId: "owner-b",
        commandId: "command-owner-b",
        idempotencyKey: firstCommand.idempotencyKey,
        payloadFingerprint: payloadFingerprints.ownerB,
        expectedRevision: "etag-owner-b-7"
      })
    ).toEqual({ outcome: "created", commandId: "command-owner-b", status: "pending" });

    const ownerA = harness.snapshot("owner-a");
    expect(ownerA.counts).toMatchObject({
      outboundCommands: 3,
      pendingOutboundCommands: 2,
      outboundAcknowledgements: 1
    });
    expect(ownerA.outboundCommands.map(({ commandId, status }) => [commandId, status])).toEqual([
      ["command-1", "provider_acknowledged"],
      ["command-2", "pending"],
      ["command-second-account", "pending"]
    ]);
    expect(ownerA.outboundAcknowledgements).toEqual([
      {
        commandId: "command-1",
        connectionId: "connection-a",
        providerInstanceId: "sync.example",
        idempotencyKey: "retry-key",
        acknowledgementId: "ack-1"
      }
    ]);

    expect(harness.deleteOwner("owner-a")).toEqual({
      connections: 2,
      observationScopes: 2,
      subjects: 2,
      canonicalResources: 1,
      observations: 2,
      localTasks: 0,
      sourceLinks: 0,
      deliveryReceipts: 0,
      pendingReconciliations: 0,
      disconnectReceipts: 0,
      outboundCommands: 3,
      pendingOutboundCommands: 2,
      outboundAcknowledgements: 1
    });
    expect(harness.snapshot("owner-a").counts).toEqual({
      connections: 0,
      observationScopes: 0,
      canonicalResources: 0,
      observations: 0,
      localTasks: 0,
      sourceLinks: 0,
      deliveryReceipts: 0,
      pendingReconciliations: 0,
      disconnectReceipts: 0,
      outboundCommands: 0,
      pendingOutboundCommands: 0,
      outboundAcknowledgements: 0
    });
    expect(harness.snapshot("owner-b").counts).toEqual({
      connections: 1,
      observationScopes: 1,
      canonicalResources: 1,
      observations: 1,
      localTasks: 0,
      sourceLinks: 0,
      deliveryReceipts: 0,
      pendingReconciliations: 0,
      disconnectReceipts: 0,
      outboundCommands: 1,
      pendingOutboundCommands: 1,
      outboundAcknowledgements: 0
    });
  });

  it("deletes every integration record for one owner without touching another owner", () => {
    const harness = enabledHarness();
    connect(harness, "shared-connection-id", "subject-a", "owner-a");
    connect(harness, "shared-connection-id", "subject-b", "owner-b");
    for (const inputOwnerId of ["owner-a", "owner-b"]) {
      harness.authoritativeReconcile({
        ...githubIssueObservationScope,
        ownerId: inputOwnerId,
        connectionId: "shared-connection-id",
        mode: "full",
        cursor: `${inputOwnerId}-cursor`,
        resources: [sharedIssue]
      });
      harness.linkSource({
        ownerId: inputOwnerId,
        connectionId: "shared-connection-id",
        linkId: "shared-link-id",
        taskId: "shared-task-id",
        capabilityId: githubIssueObservationScope.capabilityId,
        resource: sharedIssue
      });
      expect(
        harness.receiveHint({
          ...githubIssueObservationScope,
          ownerId: inputOwnerId,
          connectionId: "shared-connection-id",
          deliveryId: "shared-delivery-id",
          sequence: 1
        })
      ).toEqual({ outcome: "accepted", scheduled: true });
    }
    harness.disconnect({
      ownerId: "owner-a",
      connectionId: "shared-connection-id",
      remoteRevocation: "failed",
      localCleanup: "failed"
    });

    expect(harness.deleteOwner("owner-a")).toEqual({
      connections: 1,
      observationScopes: 1,
      subjects: 1,
      canonicalResources: 1,
      observations: 1,
      localTasks: 1,
      sourceLinks: 1,
      deliveryReceipts: 1,
      pendingReconciliations: 0,
      disconnectReceipts: 1,
      outboundCommands: 0,
      pendingOutboundCommands: 0,
      outboundAcknowledgements: 0
    });
    expect(harness.snapshot("owner-a").counts).toEqual({
      connections: 0,
      observationScopes: 0,
      canonicalResources: 0,
      observations: 0,
      localTasks: 0,
      sourceLinks: 0,
      deliveryReceipts: 0,
      pendingReconciliations: 0,
      disconnectReceipts: 0,
      outboundCommands: 0,
      pendingOutboundCommands: 0,
      outboundAcknowledgements: 0
    });
    expect(harness.snapshot("owner-b").counts).toEqual({
      connections: 1,
      observationScopes: 1,
      canonicalResources: 1,
      observations: 1,
      localTasks: 1,
      sourceLinks: 1,
      deliveryReceipts: 1,
      pendingReconciliations: 1,
      disconnectReceipts: 0,
      outboundCommands: 0,
      pendingOutboundCommands: 0,
      outboundAcknowledgements: 0
    });
    expect(connect(harness, "released-subject", "subject-a", "owner-b")).toEqual({
      outcome: "created",
      connectionId: "released-subject"
    });
  });
});
