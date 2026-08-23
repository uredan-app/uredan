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
  revision: 1
};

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
      counts: { connections: 2 },
      connections: [
        { connectionId: "connection-a", stableSubject: "subject-a", health: "healthy" },
        { connectionId: "connection-b", stableSubject: "subject-b", health: "healthy" }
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
          ownerId,
          connectionId,
          deliveryId: "same-provider-delivery-id",
          sequence: 1
        })
      ).toEqual({ outcome: "accepted", scheduled: true });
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
      ownerId,
      connectionId: "connection-a",
      mode: "full",
      cursor: "cursor-a",
      resources: [sharedIssue]
    });
    const snapshot = harness.authoritativeReconcile({
      ownerId,
      connectionId: "connection-b",
      mode: "full",
      cursor: "cursor-b",
      resources: [{ ...sharedIssue, revision: 2 }]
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
      ["connection-a", 1],
      ["connection-b", 2]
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
        resource: sharedIssue
      })
    ).toEqual({ outcome: "created", linkId: "link-shared" });
    expect(
      harness.linkSource({
        ownerId,
        connectionId: "connection-a",
        linkId: "link-second",
        taskId: "task-one",
        resource: secondIssue
      })
    ).toEqual({ outcome: "created", linkId: "link-second" });
    expect(
      harness.linkSource({
        ownerId,
        connectionId: "connection-a",
        linkId: "discarded-duplicate-link",
        taskId: "task-one",
        resource: sharedIssue
      })
    ).toEqual({ outcome: "existing", linkId: "link-shared" });
    expect(() =>
      harness.linkSource({
        ownerId,
        connectionId: "connection-a",
        linkId: "conflicting-link",
        taskId: "task-two",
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
      ownerId,
      connectionId: "connection-a",
      mode: "full",
      cursor: "cursor-1",
      resources: [sharedIssue]
    });

    expect(
      harness.receiveHint({
        ownerId,
        connectionId: "connection-a",
        deliveryId: "delivery-20",
        sequence: 20
      })
    ).toEqual({ outcome: "accepted", scheduled: true });
    expect(
      harness.receiveHint({
        ownerId,
        connectionId: "connection-a",
        deliveryId: "delivery-20",
        sequence: 20
      })
    ).toEqual({ outcome: "duplicate", scheduled: false });
    expect(
      harness.receiveHint({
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
    expect(hinted.observations[0]?.revision).toBe(1);

    const reconciled = harness.authoritativeReconcile({
      ownerId,
      connectionId: "connection-a",
      mode: "incremental",
      cursor: "cursor-2",
      resources: [{ ...sharedIssue, revision: 2 }]
    });
    expect(reconciled.counts.pendingReconciliations).toBe(0);
    expect(reconciled.observations[0]?.revision).toBe(2);
    expect(
      harness.receiveHint({
        ownerId,
        connectionId: "connection-a",
        deliveryId: "delivery-20",
        sequence: 20
      })
    ).toEqual({ outcome: "duplicate", scheduled: false });
    expect(harness.snapshot(ownerId).counts.pendingReconciliations).toBe(0);
  });

  it("isolates permission loss and requires the manifest recovery mode after cursor expiry", () => {
    const harness = enabledHarness();
    connect(harness, "connection-a", "subject-a");
    connect(harness, "connection-b", "subject-b");
    for (const connectionId of ["connection-a", "connection-b"]) {
      harness.authoritativeReconcile({
        ownerId,
        connectionId,
        mode: "full",
        cursor: `${connectionId}-cursor-1`,
        resources: [sharedIssue]
      });
    }

    expect(
      harness.replaceGrantedScopes({
        ownerId,
        connectionId: "connection-a",
        grantedScopes: githubReadPermissions.slice(0, 2)
      })
    ).toEqual({ accepted: false, health: "permission_required" });
    expect(harness.snapshot(ownerId)).toMatchObject({
      counts: { canonicalResources: 1, observations: 2 },
      connections: [
        { connectionId: "connection-a", health: "permission_required" },
        { connectionId: "connection-b", health: "healthy" }
      ]
    });
    expect(() =>
      harness.authoritativeReconcile({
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
    harness.expireCursor({ ownerId, connectionId: "connection-a" });
    expect(() =>
      harness.authoritativeReconcile({
        ownerId,
        connectionId: "connection-a",
        mode: "incremental",
        cursor: "cursor-2",
        resources: [{ ...sharedIssue, revision: 2 }]
      })
    ).toThrow("pagination restart");

    const recovered = harness.authoritativeReconcile({
      ownerId,
      connectionId: "connection-a",
      mode: "restart_pagination",
      cursor: "cursor-2",
      resources: [{ ...sharedIssue, revision: 2 }]
    });
    expect(recovered.connections).toMatchObject([
      { connectionId: "connection-a", health: "healthy", cursor: "cursor-2" },
      { connectionId: "connection-b", health: "healthy" }
    ]);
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
          revision: 1
        }
      ]
    });
    harness.authoritativeReconcile({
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
      resource: sharedIssue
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
      canonicalResources: 1,
      observations: 0,
      localTasks: 1,
      sourceLinks: 1,
      deliveryReceipts: 0,
      pendingReconciliations: 0,
      disconnectReceipts: 3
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

  it("deletes every integration record for one owner without touching another owner", () => {
    const harness = enabledHarness();
    connect(harness, "shared-connection-id", "subject-a", "owner-a");
    connect(harness, "shared-connection-id", "subject-b", "owner-b");
    for (const inputOwnerId of ["owner-a", "owner-b"]) {
      harness.authoritativeReconcile({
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
        resource: sharedIssue
      });
      expect(
        harness.receiveHint({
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
      subjects: 1,
      canonicalResources: 1,
      observations: 1,
      localTasks: 1,
      sourceLinks: 1,
      deliveryReceipts: 1,
      pendingReconciliations: 1,
      disconnectReceipts: 1
    });
    expect(harness.snapshot("owner-a").counts).toEqual({
      connections: 0,
      canonicalResources: 0,
      observations: 0,
      localTasks: 0,
      sourceLinks: 0,
      deliveryReceipts: 0,
      pendingReconciliations: 0,
      disconnectReceipts: 0
    });
    expect(harness.snapshot("owner-b").counts).toEqual({
      connections: 1,
      canonicalResources: 1,
      observations: 1,
      localTasks: 1,
      sourceLinks: 1,
      deliveryReceipts: 1,
      pendingReconciliations: 1,
      disconnectReceipts: 0
    });
    expect(connect(harness, "released-subject", "subject-a", "owner-b")).toEqual({
      outcome: "created",
      connectionId: "released-subject"
    });
  });
});
