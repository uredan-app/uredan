import { describe, expect, it } from "vitest";

import {
  githubProviderManifestV1,
  IntegrationProviderPolicyStateError,
  parseIntegrationProviderManifest,
  planIntegrationProviderPolicyChange,
  settleIntegrationProviderPolicyAuthorization,
  type ConfirmedIntegrationProviderPolicy,
  type IntegrationProviderCapabilitySelection,
  type IntegrationProviderPolicyCommitSource,
  type IntegrationProviderPolicyIntent,
  type ReadonlyIntegrationProviderManifest
} from "../src";
import {
  ReferenceIntegrationProviderPolicyStore,
  ReferenceIntegrationProviderPolicyStoreError,
  type ReferenceIntegrationProviderPolicyScopeAnchor
} from "./support/integration-provider-policy-conformance";

const ownerA = "11111111-1111-4111-8111-111111111111";
const ownerB = "22222222-2222-4222-8222-222222222222";
const mixedCaseOwner = "abcdefab-cdef-4abc-8def-abcdefabcdef";
const connectionA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const connectionB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const mixedCaseConnection = "cdefabcd-efab-4cde-8fab-cdefabcdefab";
const scopeA = "policy_account_a_repository_a";
const scopeB = "policy_account_a_repository_b";
const scopeC = "policy_account_b_repository_a";
const observeIssue: IntegrationProviderCapabilitySelection = {
  capabilityId: "available_work",
  resourceType: "issue",
  direction: "observe",
  selectedFields: []
};
const captureIssue: IntegrationProviderCapabilitySelection = {
  capabilityId: "available_work",
  resourceType: "issue",
  direction: "capture_link",
  selectedFields: []
};

function scopeAnchor(
  input: {
    ownerId?: string;
    connectionId?: string;
    policyScopeId?: string;
    resourceType?: string;
    resourceId?: string;
    connectionWide?: boolean;
  } = {}
): ReferenceIntegrationProviderPolicyScopeAnchor {
  return {
    ownerId: input.ownerId ?? ownerA,
    connectionId: input.connectionId ?? connectionA,
    selectedResource: input.connectionWide
      ? null
      : {
          resourceType: input.resourceType ?? "repository",
          resourceId: input.resourceId ?? "R_repository_a"
        },
    policyScopeId: input.policyScopeId ?? scopeA
  };
}

function allDeclaredScopes(manifest: ReadonlyIntegrationProviderManifest): string[] {
  return [
    ...new Set(
      manifest.capabilities.flatMap(({ directions }) =>
        Object.values(directions).flatMap((support) =>
          support.support === "supported"
            ? [...support.minimumScopes, ...support.escalatedScopes]
            : []
        )
      )
    )
  ];
}

function intent(
  enabledCapabilities: readonly IntegrationProviderCapabilitySelection[] = [],
  manifest: ReadonlyIntegrationProviderManifest = githubProviderManifestV1
): IntegrationProviderPolicyIntent {
  return {
    provider: manifest.provider,
    manifestVersion: manifest.manifestVersion,
    enabledCapabilities
  };
}

function readyCommit(
  confirmed: ConfirmedIntegrationProviderPolicy,
  requestedIntent: IntegrationProviderPolicyIntent,
  transitionId: string,
  manifest: ReadonlyIntegrationProviderManifest = githubProviderManifestV1
): IntegrationProviderPolicyCommitSource {
  const plan = planIntegrationProviderPolicyChange({
    manifest,
    confirmed,
    grantedScopes: allDeclaredScopes(manifest),
    requestedIntent,
    transitionId,
    trustedConfirmationReceipts: []
  });
  if (plan.outcome !== "ready") throw new Error(`Expected ready, received ${plan.outcome}.`);
  return plan;
}

function expectDeepFrozen(value: unknown): void {
  if (value === null || typeof value !== "object") return;
  expect(Object.isFrozen(value)).toBe(true);
  for (const nested of Object.values(value as Record<string, unknown>)) {
    expectDeepFrozen(nested);
  }
}

function expectStoreError(
  callback: () => unknown,
  code: ReferenceIntegrationProviderPolicyStoreError["code"],
  privateValue?: string
): void {
  try {
    callback();
    throw new Error("Expected reference policy storage to fail.");
  } catch (error) {
    expect(error).toBeInstanceOf(ReferenceIntegrationProviderPolicyStoreError);
    expect(error).toMatchObject({
      code,
      message: "Reference integration provider policy operation failed."
    });
    if (privateValue) expect(String(error)).not.toContain(privateValue);
  }
}

describe("reference integration provider policy conformance store", () => {
  it("initializes a provider-scoped, immutable owner/connection/resource policy at Off v0", () => {
    const store = new ReferenceIntegrationProviderPolicyStore(githubProviderManifestV1);
    const anchor = scopeAnchor();
    const created = store.initialize({ anchor });

    expect(created).toEqual({
      outcome: "created",
      confirmed: {
        policyScopeId: scopeA,
        version: 0,
        intent: intent()
      }
    });
    expect(store.initialize({ anchor })).toEqual({
      outcome: "existing",
      confirmed: created.confirmed
    });

    const snapshot = store.snapshot({ ownerId: ownerA });
    expect(snapshot).toEqual({
      counts: {
        policyScopes: 1,
        processedCommitAttempts: 0,
        committed: 0,
        unchanged: 0,
        conflicts: 0
      },
      policies: [
        {
          policyScopeId: scopeA,
          provider: "github",
          manifestVersion: 1,
          version: 0,
          enabledCapabilityCount: 0,
          processedCommitAttempts: 0,
          committed: 0,
          unchanged: 0,
          conflicts: 0
        }
      ]
    });
    expectDeepFrozen(created);
    expectDeepFrozen(snapshot);
    expect(JSON.stringify(snapshot)).not.toMatch(
      /ownerId|connectionId|resourceId|grantedScopes|authorization|receipt|token|payload|task|comment/u
    );
  });

  it("canonicalizes UUID anchor components before enforcing uniqueness and owner filtering", () => {
    const store = new ReferenceIntegrationProviderPolicyStore(githubProviderManifestV1);
    const canonicalAnchor = scopeAnchor({
      ownerId: mixedCaseOwner,
      connectionId: mixedCaseConnection,
      policyScopeId: "policy_mixed_case"
    });
    const uppercaseAnchor = {
      ...canonicalAnchor,
      ownerId: canonicalAnchor.ownerId.toUpperCase(),
      connectionId: canonicalAnchor.connectionId.toUpperCase()
    };
    const created = store.initialize({ anchor: uppercaseAnchor });

    expect(store.initialize({ anchor: canonicalAnchor })).toEqual({
      outcome: "existing",
      confirmed: created.confirmed
    });
    expect(store.read({ anchor: uppercaseAnchor })).toBe(created.confirmed);
    expect(store.read({ anchor: canonicalAnchor })).toBe(created.confirmed);
    expect(store.snapshot({ ownerId: mixedCaseOwner.toUpperCase() })).toEqual(
      store.snapshot({ ownerId: mixedCaseOwner })
    );
    expect(store.snapshot({ ownerId: mixedCaseOwner }).counts.policyScopes).toBe(1);
  });

  it("selects one winner and treats an independently planned same-candidate retry as unchanged", () => {
    const store = new ReferenceIntegrationProviderPolicyStore(githubProviderManifestV1);
    const anchor = scopeAnchor();
    const initial = store.initialize({ anchor }).confirmed;
    const first = readyCommit(initial, intent([observeIssue]), "transition_observe_first");
    const independentlyPlannedRetry = readyCommit(
      initial,
      intent([observeIssue]),
      "transition_observe_retry"
    );
    const distinctStaleCandidate = readyCommit(
      initial,
      intent([captureIssue]),
      "transition_capture_loser"
    );

    expect(store.commit({ anchor, commit: first })).toMatchObject({
      outcome: "committed",
      confirmed: { version: 1 }
    });
    expect(store.commit({ anchor, commit: independentlyPlannedRetry })).toMatchObject({
      outcome: "unchanged",
      reasonCode: "already_confirmed",
      confirmed: { version: 1 }
    });
    expect(store.commit({ anchor, commit: distinctStaleCandidate })).toMatchObject({
      outcome: "conflict",
      reasonCode: "confirmed_policy_changed",
      confirmed: { version: 1 }
    });
    expect(store.snapshot({ ownerId: ownerA }).counts).toEqual({
      policyScopes: 1,
      processedCommitAttempts: 3,
      committed: 1,
      unchanged: 1,
      conflicts: 1
    });
  });

  it("lets the opposite distinct candidate win on another scope and rejects the stale loser", () => {
    const store = new ReferenceIntegrationProviderPolicyStore(githubProviderManifestV1);
    const anchor = scopeAnchor({
      policyScopeId: scopeB,
      resourceId: "R_repository_b"
    });
    const initial = store.initialize({ anchor }).confirmed;
    const observe = readyCommit(initial, intent([observeIssue]), "transition_observe_loser");
    const capture = readyCommit(initial, intent([captureIssue]), "transition_capture_winner");

    expect(store.commit({ anchor, commit: capture })).toMatchObject({
      outcome: "committed",
      confirmed: { version: 1, intent: { enabledCapabilities: [captureIssue] } }
    });
    expect(store.commit({ anchor, commit: observe })).toMatchObject({
      outcome: "conflict",
      reasonCode: "confirmed_policy_changed"
    });
    expect(store.read({ anchor })).toMatchObject({
      version: 1,
      intent: { enabledCapabilities: [captureIssue] }
    });
  });

  it("rejects stale ABA and records rollback only as a later forward version", () => {
    const store = new ReferenceIntegrationProviderPolicyStore(githubProviderManifestV1);
    const anchor = scopeAnchor();
    const initial = store.initialize({ anchor }).confirmed;
    const firstObserve = readyCommit(initial, intent([observeIssue]), "transition_first");
    const observed = store.commit({ anchor, commit: firstObserve });
    if (observed.outcome !== "committed") throw new Error("Expected the first commit to win.");
    const off = store.commit({
      anchor,
      commit: readyCommit(observed.confirmed, intent(), "transition_off")
    });
    if (off.outcome !== "committed") throw new Error("Expected Off to commit.");

    expect(store.commit({ anchor, commit: firstObserve })).toMatchObject({
      outcome: "conflict",
      reasonCode: "confirmed_policy_changed",
      confirmed: { version: 2 }
    });
    expect(
      store.commit({
        anchor,
        commit: readyCommit(off.confirmed, intent([observeIssue]), "transition_forward_rollback")
      })
    ).toMatchObject({ outcome: "committed", confirmed: { version: 3 } });
    expect(store.snapshot({ ownerId: ownerA }).counts).toEqual({
      policyScopes: 1,
      processedCommitAttempts: 4,
      committed: 3,
      unchanged: 0,
      conflicts: 1
    });
  });

  it("makes wrong owner, connection, and selected-resource access indistinguishable", () => {
    const store = new ReferenceIntegrationProviderPolicyStore(githubProviderManifestV1);
    const anchor = scopeAnchor();
    const initial = store.initialize({ anchor }).confirmed;
    const commit = readyCommit(initial, intent([observeIssue]), "transition_exact_anchor");
    const wrongAnchors = [
      scopeAnchor({ ownerId: ownerB }),
      scopeAnchor({ connectionId: connectionB }),
      scopeAnchor({ resourceId: "R_repository_other" }),
      scopeAnchor({ resourceType: "installation", resourceId: "I_installation_a" }),
      scopeAnchor({ connectionWide: true })
    ];

    for (const wrongAnchor of wrongAnchors) {
      expectStoreError(() => store.read({ anchor: wrongAnchor }), "policy_not_found");
      expectStoreError(() => store.commit({ anchor: wrongAnchor, commit }), "policy_not_found");
      expectStoreError(() => store.initialize({ anchor: wrongAnchor }), "policy_scope_conflict");
    }
    const missingAnchor = scopeAnchor({
      policyScopeId: "policy_missing",
      resourceId: "R_repository_missing"
    });
    expectStoreError(() => store.read({ anchor: missingAnchor }), "policy_not_found");
    expectStoreError(() => store.commit({ anchor: missingAnchor, commit }), "policy_not_found");
    expect(store.read({ anchor })).toBe(initial);
    expect(store.snapshot({ ownerId: ownerA }).counts).toEqual({
      policyScopes: 1,
      processedCommitAttempts: 0,
      committed: 0,
      unchanged: 0,
      conflicts: 0
    });
    expect(store.snapshot({ ownerId: ownerB }).counts.policyScopes).toBe(0);

    expectStoreError(
      () =>
        store.initialize({
          anchor: scopeAnchor({ policyScopeId: scopeB })
        }),
      "policy_scope_conflict"
    );
  });

  it("rejects genuine commit evidence at another exact scope and preserves both scopes", () => {
    const store = new ReferenceIntegrationProviderPolicyStore(githubProviderManifestV1);
    const anchorA = scopeAnchor();
    const anchorB = scopeAnchor({
      connectionId: connectionB,
      policyScopeId: scopeB,
      resourceId: "R_repository_b"
    });
    const initialA = store.initialize({ anchor: anchorA }).confirmed;
    const initialB = store.initialize({ anchor: anchorB }).confirmed;
    const commitA = readyCommit(initialA, intent([observeIssue]), "transition_scope_a_only");

    expect(store.commit({ anchor: anchorB, commit: commitA })).toMatchObject({
      outcome: "conflict",
      reasonCode: "policy_scope_mismatch",
      confirmed: initialB
    });
    expect(store.read({ anchor: anchorA })).toBe(initialA);
    expect(store.read({ anchor: anchorB })).toBe(initialB);
    expect(store.snapshot({ ownerId: ownerA })).toMatchObject({
      counts: {
        policyScopes: 2,
        processedCommitAttempts: 1,
        committed: 0,
        unchanged: 0,
        conflicts: 1
      },
      policies: [
        { policyScopeId: scopeA, version: 0, processedCommitAttempts: 0 },
        { policyScopeId: scopeB, version: 0, processedCommitAttempts: 1, conflicts: 1 }
      ]
    });
  });

  it("rejects cloned, fabricated, non-ready, and altered-manifest evidence atomically", () => {
    const store = new ReferenceIntegrationProviderPolicyStore(githubProviderManifestV1);
    const anchor = scopeAnchor();
    const initial = store.initialize({ anchor }).confirmed;
    const genuine = readyCommit(initial, intent([observeIssue]), "transition_genuine");
    const cloned = { ...genuine } as unknown as IntegrationProviderPolicyCommitSource;
    const serializedClone = JSON.parse(
      JSON.stringify(genuine)
    ) as IntegrationProviderPolicyCommitSource;
    const fabricated = {
      outcome: "ready",
      basedOnConfirmedVersion: 0,
      confirmed: initial,
      candidateIntent: intent([observeIssue])
    } as unknown as IntegrationProviderPolicyCommitSource;
    const nonReady = planIntegrationProviderPolicyChange({
      manifest: githubProviderManifestV1,
      confirmed: initial,
      grantedScopes: [],
      requestedIntent: intent([observeIssue]),
      transitionId: "transition_permission_required",
      trustedConfirmationReceipts: []
    }) as unknown as IntegrationProviderPolicyCommitSource;
    const alteredManifest = parseIntegrationProviderManifest({
      ...githubProviderManifestV1,
      displayName: "Altered GitHub fixture"
    });
    const alteredManifestCommit = readyCommit(
      initial,
      intent([observeIssue], alteredManifest),
      "transition_altered_manifest",
      alteredManifest
    );

    for (const rejected of [cloned, serializedClone, fabricated, nonReady, alteredManifestCommit]) {
      expect(() => store.commit({ anchor, commit: rejected })).toThrowError(
        expect.objectContaining({
          name: "IntegrationProviderPolicyStateError",
          code: "invalid_request",
          message: "Integration provider policy state transition failed."
        })
      );
      expect(store.read({ anchor })).toBe(initial);
    }
    expect(store.snapshot({ ownerId: ownerA }).counts).toEqual({
      policyScopes: 1,
      processedCommitAttempts: 0,
      committed: 0,
      unchanged: 0,
      conflicts: 0
    });
    expect(store.commit({ anchor, commit: genuine })).toMatchObject({ outcome: "committed" });
  });

  it("preserves confirmed state across failed authorization and commits a genuine settlement", () => {
    const store = new ReferenceIntegrationProviderPolicyStore(githubProviderManifestV1);
    const anchor = scopeAnchor();
    const initial = store.initialize({ anchor }).confirmed;
    const enabled = store.commit({
      anchor,
      commit: readyCommit(initial, intent([observeIssue]), "transition_enable_observe")
    });
    if (enabled.outcome !== "committed") throw new Error("Expected observe to commit.");

    const permissionLost = planIntegrationProviderPolicyChange({
      manifest: githubProviderManifestV1,
      confirmed: enabled.confirmed,
      grantedScopes: [],
      requestedIntent: enabled.confirmed.intent,
      transitionId: "transition_permission_lost",
      trustedConfirmationReceipts: []
    });
    expect(permissionLost).toMatchObject({
      outcome: "permission_required",
      currentPermissionSatisfiedIntent: { enabledCapabilities: [] },
      confirmed: enabled.confirmed
    });
    expect(store.read({ anchor })).toBe(enabled.confirmed);

    const secondStore = new ReferenceIntegrationProviderPolicyStore(githubProviderManifestV1);
    const secondAnchor = scopeAnchor({
      ownerId: ownerB,
      connectionId: connectionB,
      policyScopeId: scopeC
    });
    const secondInitial = secondStore.initialize({ anchor: secondAnchor }).confirmed;
    const pending = planIntegrationProviderPolicyChange({
      manifest: githubProviderManifestV1,
      confirmed: secondInitial,
      grantedScopes: [],
      requestedIntent: intent([observeIssue]),
      transitionId: "transition_cancelled_authorization",
      trustedConfirmationReceipts: []
    });
    if (pending.outcome !== "permission_required") {
      throw new Error("Expected authorization to be required.");
    }
    const cancelled = settleIntegrationProviderPolicyAuthorization({
      manifest: githubProviderManifestV1,
      pendingAuthorization: pending.authorizationContext,
      currentConfirmed: secondInitial,
      currentGrantedScopes: [],
      authorization: {
        kind: "cancelled",
        transitionId: pending.transitionId,
        policyScopeId: secondInitial.policyScopeId
      }
    });
    expect(cancelled).toMatchObject({
      outcome: "unchanged",
      reasonCode: "authorization_cancelled",
      confirmed: secondInitial
    });
    const denied = settleIntegrationProviderPolicyAuthorization({
      manifest: githubProviderManifestV1,
      pendingAuthorization: pending.authorizationContext,
      currentConfirmed: secondInitial,
      currentGrantedScopes: [],
      authorization: {
        kind: "failed",
        transitionId: pending.transitionId,
        policyScopeId: secondInitial.policyScopeId,
        reasonCode: "authorization_denied"
      }
    });
    expect(denied).toMatchObject({
      outcome: "unchanged",
      reasonCode: "authorization_denied",
      confirmed: secondInitial
    });
    const incomplete = settleIntegrationProviderPolicyAuthorization({
      manifest: githubProviderManifestV1,
      pendingAuthorization: pending.authorizationContext,
      currentConfirmed: secondInitial,
      currentGrantedScopes: [],
      authorization: {
        kind: "granted",
        transitionId: pending.transitionId,
        policyScopeId: secondInitial.policyScopeId,
        grantedScopes: []
      }
    });
    expect(incomplete).toMatchObject({
      outcome: "unchanged",
      reasonCode: "authorization_grant_incomplete",
      confirmed: secondInitial
    });
    for (const rejected of [cancelled, denied, incomplete]) {
      expect(() =>
        secondStore.commit({
          anchor: secondAnchor,
          commit: rejected as unknown as IntegrationProviderPolicyCommitSource
        })
      ).toThrowError(
        expect.objectContaining({
          name: "IntegrationProviderPolicyStateError",
          code: "invalid_request",
          message: "Integration provider policy state transition failed."
        })
      );
      expect(secondStore.read({ anchor: secondAnchor })).toBe(secondInitial);
    }
    expect(secondStore.snapshot({ ownerId: ownerB }).counts).toEqual({
      policyScopes: 1,
      processedCommitAttempts: 0,
      committed: 0,
      unchanged: 0,
      conflicts: 0
    });
    expect(secondStore.read({ anchor: secondAnchor })).toBe(secondInitial);
    const grantedScopes = allDeclaredScopes(githubProviderManifestV1);
    const granted = settleIntegrationProviderPolicyAuthorization({
      manifest: githubProviderManifestV1,
      pendingAuthorization: pending.authorizationContext,
      currentConfirmed: secondInitial,
      currentGrantedScopes: grantedScopes,
      authorization: {
        kind: "granted",
        transitionId: pending.transitionId,
        policyScopeId: secondInitial.policyScopeId,
        grantedScopes
      }
    });
    if (granted.outcome !== "ready_to_commit") {
      throw new Error("Expected complete authorization to become commit-ready.");
    }
    expect(secondStore.commit({ anchor: secondAnchor, commit: granted })).toMatchObject({
      outcome: "committed",
      confirmed: { version: 1, intent: { enabledCapabilities: [observeIssue] } }
    });
    expect(secondStore.snapshot({ ownerId: ownerB }).counts).toEqual({
      policyScopes: 1,
      processedCommitAttempts: 1,
      committed: 1,
      unchanged: 0,
      conflicts: 0
    });
  });

  it("returns deterministic counts and ordering for many policy scopes", () => {
    const store = new ReferenceIntegrationProviderPolicyStore(githubProviderManifestV1);
    const connectionWideAnchor = scopeAnchor({
      connectionId: connectionB,
      policyScopeId: "policy_connection_wide",
      connectionWide: true
    });
    const anchors = [
      scopeAnchor({ policyScopeId: "policy_z", resourceId: "R_repository_z" }),
      scopeAnchor({ policyScopeId: "policy_a", resourceId: "R_repository_a" }),
      scopeAnchor({ policyScopeId: "policy_m", resourceId: "R_repository_m" }),
      connectionWideAnchor
    ];
    for (const anchor of anchors) store.initialize({ anchor });

    const snapshot = store.snapshot({ ownerId: ownerA });
    expect(store.read({ anchor: connectionWideAnchor })).toMatchObject({
      policyScopeId: "policy_connection_wide",
      version: 0,
      intent: { enabledCapabilities: [] }
    });
    expect(snapshot.counts).toEqual({
      policyScopes: 4,
      processedCommitAttempts: 0,
      committed: 0,
      unchanged: 0,
      conflicts: 0
    });
    expect(snapshot.policies.map(({ policyScopeId }) => policyScopeId)).toEqual([
      "policy_a",
      "policy_connection_wide",
      "policy_m",
      "policy_z"
    ]);
  });

  it("fails with static errors and accepts only declared selected-resource anchor types", () => {
    const privateValue = "private-provider-resource";
    const store = new ReferenceIntegrationProviderPolicyStore(githubProviderManifestV1);

    expectStoreError(
      () =>
        store.initialize({
          anchor: scopeAnchor({ ownerId: privateValue })
        }),
      "invalid_request",
      privateValue
    );
    expectStoreError(
      () =>
        store.initialize({
          anchor: scopeAnchor({ resourceType: "private_message", resourceId: privateValue })
        }),
      "invalid_request",
      privateValue
    );
    expect(() => new ReferenceIntegrationProviderPolicyStore({ privateValue })).toThrowError(
      expect.objectContaining({
        name: "ReferenceIntegrationProviderPolicyStoreError",
        code: "invalid_request",
        message: "Reference integration provider policy operation failed."
      })
    );
  });
});
