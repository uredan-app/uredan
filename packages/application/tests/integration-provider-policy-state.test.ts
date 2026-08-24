import { describe, expect, it } from "vitest";

import {
  compareAndSwapIntegrationProviderPolicyState,
  createInitialConfirmedIntegrationProviderPolicy,
  githubProviderManifestV1,
  IntegrationProviderPolicyStateError,
  parseIntegrationProviderManifest,
  planIntegrationProviderPolicyChange,
  settleIntegrationProviderPolicyAuthorization,
  type ConfirmedIntegrationProviderPolicy,
  type IntegrationProviderCapabilitySelection,
  type IntegrationProviderPolicyCommitSource,
  type IntegrationProviderPolicyIntent
} from "../src";

const scopeA = "policy_scope_account_a_repository_a";
const scopeB = "policy_scope_account_b_repository_a";
const maximumPolicyVersion = 2_147_483_647;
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
const unsupported = { support: "unsupported" } as const;
const outboundPolicyManifest = parseIntegrationProviderManifest({
  ...githubProviderManifestV1,
  provider: "fixture_policy_state",
  displayName: "Policy state fixture",
  capabilities: [
    {
      ...githubProviderManifestV1.capabilities[0],
      id: "reviewed_items",
      directions: {
        ...githubProviderManifestV1.capabilities[0]?.directions,
        publish_after_review: {
          support: "supported",
          minimumScopes: [],
          escalatedScopes: ["fixture:item:write"],
          providerAccess: "provider_write",
          activation: "explicit",
          confirmation: "preview_and_confirm",
          disableBehavior: "stop_future_work"
        }
      },
      fields: [
        ...(githubProviderManifestV1.capabilities[0]?.fields ?? []),
        {
          field: "task.reviewed_payload",
          authority: "uredan",
          directions: ["publish_after_review"]
        }
      ]
    }
  ],
  delivery: {
    ...githubProviderManifestV1.delivery,
    outbound: {
      idempotency: "required",
      conflictBehavior: "stop_and_review",
      defaultEnabled: false
    }
  },
  lifecycle: {
    ...githubProviderManifestV1.lifecycle,
    create: {
      observation: unsupported,
      command: {
        support: "supported",
        direction: "publish_after_review",
        confirmation: "preview_and_confirm",
        idempotency: "required",
        conflictBehavior: "stop_and_review"
      }
    }
  }
});
const outboundSelection: IntegrationProviderCapabilitySelection = {
  capabilityId: "reviewed_items",
  resourceType: "issue",
  direction: "publish_after_review",
  selectedFields: []
};
const broadPolicyManifest = parseIntegrationProviderManifest({
  ...githubProviderManifestV1,
  provider: "broad_policy_state",
  displayName: "Broad policy state fixture",
  capabilities: Array.from({ length: 60 }, (_, index) => ({
    ...githubProviderManifestV1.capabilities[0],
    id: `available_work_${index}`,
    directions: {
      ...githubProviderManifestV1.capabilities[0]?.directions,
      observe: {
        ...githubProviderManifestV1.capabilities[0]?.directions.observe,
        minimumScopes: [`fixture:item:${index}:read`]
      },
      capture_link: {
        ...githubProviderManifestV1.capabilities[0]?.directions.capture_link,
        minimumScopes: [`fixture:item:${index}:read`]
      }
    }
  }))
});

function allDeclaredScopes(): string[] {
  return [
    ...new Set(
      githubProviderManifestV1.capabilities.flatMap(({ directions }) =>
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
  enabledCapabilities: readonly IntegrationProviderCapabilitySelection[] = []
): IntegrationProviderPolicyIntent {
  return {
    provider: githubProviderManifestV1.provider,
    manifestVersion: githubProviderManifestV1.manifestVersion,
    enabledCapabilities
  };
}

function confirmed(
  enabledCapabilities: readonly IntegrationProviderCapabilitySelection[] = [],
  version = 0,
  policyScopeId = scopeA
): ConfirmedIntegrationProviderPolicy {
  return { policyScopeId, version, intent: intent(enabledCapabilities) };
}

function readyCommit(
  current: ConfirmedIntegrationProviderPolicy,
  candidate: IntegrationProviderPolicyIntent,
  transitionId = `transition_${current.version}`
): IntegrationProviderPolicyCommitSource {
  const plan = planIntegrationProviderPolicyChange({
    manifest: githubProviderManifestV1,
    confirmed: current,
    grantedScopes: allDeclaredScopes(),
    requestedIntent: candidate,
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

function expectStateError(
  callback: () => unknown,
  code: IntegrationProviderPolicyStateError["code"],
  privateValue?: string
): void {
  try {
    callback();
    throw new Error("Expected policy state transition to fail.");
  } catch (error) {
    expect(error).toBeInstanceOf(IntegrationProviderPolicyStateError);
    expect(error).toMatchObject({
      code,
      message: "Integration provider policy state transition failed."
    });
    if (privateValue) expect(String(error)).not.toContain(privateValue);
  }
}

describe("integration provider confirmed-policy state", () => {
  it("initializes an explicit, deeply frozen Off policy at version zero", () => {
    const initial = createInitialConfirmedIntegrationProviderPolicy({
      manifest: githubProviderManifestV1,
      policyScopeId: scopeA
    });

    expect(initial).toEqual(confirmed());
    expect(initial.intent.enabledCapabilities).toEqual([]);
    expectDeepFrozen(initial);
    expect(JSON.stringify(initial)).not.toMatch(
      /presetId|grantedScopes|receipt|token|payload|ownerId|connectionId/u
    );
  });

  it("commits only a ready planner candidate and increments the version once", () => {
    const current = confirmed([], 7);
    const result = compareAndSwapIntegrationProviderPolicyState({
      manifest: githubProviderManifestV1,
      currentConfirmed: current,
      commit: readyCommit(current, intent([captureIssue, observeIssue]))
    });

    expect(result).toEqual({
      outcome: "committed",
      previousConfirmed: confirmed([], 7),
      confirmed: confirmed([observeIssue, captureIssue], 8)
    });
    expectDeepFrozen(result);
    expect(current).toEqual(confirmed([], 7));
    expect(result.confirmed).not.toBe(current);
  });

  it("validates only scopes required by the selected intent in a broad manifest", () => {
    const current = createInitialConfirmedIntegrationProviderPolicy({
      manifest: broadPolicyManifest,
      policyScopeId: scopeA
    });
    const selection: IntegrationProviderCapabilitySelection = {
      capabilityId: "available_work_0",
      resourceType: "issue",
      direction: "observe",
      selectedFields: []
    };
    const candidate: IntegrationProviderPolicyIntent = {
      provider: broadPolicyManifest.provider,
      manifestVersion: broadPolicyManifest.manifestVersion,
      enabledCapabilities: [selection]
    };
    const plan = planIntegrationProviderPolicyChange({
      manifest: broadPolicyManifest,
      confirmed: current,
      grantedScopes: ["fixture:item:0:read"],
      requestedIntent: candidate,
      transitionId: "transition_broad_manifest",
      trustedConfirmationReceipts: []
    });
    if (plan.outcome !== "ready") throw new Error(`Expected ready, received ${plan.outcome}.`);

    expect(
      compareAndSwapIntegrationProviderPolicyState({
        manifest: broadPolicyManifest,
        currentConfirmed: current,
        commit: plan
      })
    ).toMatchObject({
      outcome: "committed",
      confirmed: { version: 1, intent: candidate }
    });
  });

  it("accepts a ready authorization settlement without persisting its authorization context", () => {
    const current = confirmed([], 2);
    const pending = planIntegrationProviderPolicyChange({
      manifest: githubProviderManifestV1,
      confirmed: current,
      grantedScopes: [],
      requestedIntent: intent([observeIssue]),
      transitionId: "transition_authorization",
      trustedConfirmationReceipts: []
    });
    if (pending.outcome !== "permission_required") {
      throw new Error(`Expected permission_required, received ${pending.outcome}.`);
    }
    const settlement = settleIntegrationProviderPolicyAuthorization({
      manifest: githubProviderManifestV1,
      pendingAuthorization: pending.authorizationContext,
      currentConfirmed: current,
      currentGrantedScopes: allDeclaredScopes(),
      authorization: {
        kind: "granted",
        transitionId: pending.transitionId,
        policyScopeId: current.policyScopeId,
        grantedScopes: allDeclaredScopes()
      }
    });
    if (settlement.outcome !== "ready_to_commit") {
      throw new Error(`Expected ready_to_commit, received ${settlement.outcome}.`);
    }

    const result = compareAndSwapIntegrationProviderPolicyState({
      manifest: githubProviderManifestV1,
      currentConfirmed: current,
      commit: settlement
    });

    expect(result).toMatchObject({
      outcome: "committed",
      confirmed: confirmed([observeIssue], 3)
    });
    expect(JSON.stringify(result)).not.toMatch(
      /transition_authorization|grantedScopes|missingScopes|authorization|receipt/u
    );
  });

  it("treats canonical no-ops and same-candidate retries as already confirmed", () => {
    const nonCanonicalCurrent = confirmed([captureIssue, observeIssue], 4);
    const noOpCommit = readyCommit(
      nonCanonicalCurrent,
      intent([observeIssue, captureIssue]),
      "transition_noop"
    );
    const noOp = compareAndSwapIntegrationProviderPolicyState({
      manifest: githubProviderManifestV1,
      currentConfirmed: nonCanonicalCurrent,
      commit: noOpCommit
    });

    expect(noOp).toEqual({
      outcome: "unchanged",
      reasonCode: "already_confirmed",
      confirmed: confirmed([observeIssue, captureIssue], 4)
    });

    const initial = confirmed([], 0);
    const firstCommit = readyCommit(initial, intent([observeIssue]), "transition_retry");
    const first = compareAndSwapIntegrationProviderPolicyState({
      manifest: githubProviderManifestV1,
      currentConfirmed: initial,
      commit: firstCommit
    });
    if (first.outcome !== "committed") throw new Error("Expected the first CAS to commit.");
    const retry = compareAndSwapIntegrationProviderPolicyState({
      manifest: githubProviderManifestV1,
      currentConfirmed: first.confirmed,
      commit: firstCommit
    });

    expect(retry).toEqual({
      outcome: "unchanged",
      reasonCode: "already_confirmed",
      confirmed: first.confirmed
    });
  });

  it("rejects a different candidate after the authoritative state advances", () => {
    const initial = confirmed([], 11);
    const observeCommit = readyCommit(initial, intent([observeIssue]), "transition_observe");
    const captureCommit = readyCommit(initial, intent([captureIssue]), "transition_capture");
    const winner = compareAndSwapIntegrationProviderPolicyState({
      manifest: githubProviderManifestV1,
      currentConfirmed: initial,
      commit: observeCommit
    });
    if (winner.outcome !== "committed") throw new Error("Expected one CAS winner.");
    const loser = compareAndSwapIntegrationProviderPolicyState({
      manifest: githubProviderManifestV1,
      currentConfirmed: winner.confirmed,
      commit: captureCommit
    });

    expect(winner.confirmed.version).toBe(12);
    expect(loser).toEqual({
      outcome: "conflict",
      reasonCode: "confirmed_policy_changed",
      confirmed: winner.confirmed
    });
  });

  it("rejects a same-version commit whose expected canonical intent is no longer current", () => {
    const staleExpected = confirmed([], 12);
    const current = confirmed([observeIssue], 12);
    const result = compareAndSwapIntegrationProviderPolicyState({
      manifest: githubProviderManifestV1,
      currentConfirmed: current,
      commit: readyCommit(staleExpected, intent([captureIssue]), "transition_same_version_race")
    });

    expect(result).toEqual({
      outcome: "conflict",
      reasonCode: "confirmed_policy_changed",
      confirmed: current
    });
  });

  it("rejects stale ABA and commits rollback as a new forward version", () => {
    const oldOff = confirmed([], 5);
    const currentOff = confirmed([], 7);
    const stale = compareAndSwapIntegrationProviderPolicyState({
      manifest: githubProviderManifestV1,
      currentConfirmed: currentOff,
      commit: readyCommit(oldOff, intent([captureIssue]), "transition_stale_aba")
    });

    expect(stale).toEqual({
      outcome: "conflict",
      reasonCode: "confirmed_policy_changed",
      confirmed: currentOff
    });

    const currentObserved = confirmed([observeIssue], 9);
    const rollback = compareAndSwapIntegrationProviderPolicyState({
      manifest: githubProviderManifestV1,
      currentConfirmed: currentObserved,
      commit: readyCommit(currentObserved, intent([]), "transition_rollback")
    });

    expect(rollback).toEqual({
      outcome: "committed",
      previousConfirmed: currentObserved,
      confirmed: confirmed([], 10)
    });
  });

  it("isolates opaque policy scopes and exact manifest versions", () => {
    const expected = confirmed([], 3, scopeA);
    const commit = readyCommit(expected, intent([observeIssue]), "transition_scope");
    const crossScope = compareAndSwapIntegrationProviderPolicyState({
      manifest: githubProviderManifestV1,
      currentConfirmed: confirmed([], 3, scopeB),
      commit
    });

    expect(crossScope).toEqual({
      outcome: "conflict",
      reasonCode: "policy_scope_mismatch",
      confirmed: confirmed([], 3, scopeB)
    });

    expectStateError(
      () =>
        compareAndSwapIntegrationProviderPolicyState({
          manifest: { ...githubProviderManifestV1, displayName: "Altered same-version manifest" },
          currentConfirmed: expected,
          commit
        }),
      "invalid_request"
    );

    const mismatchedCurrent = {
      ...expected,
      intent: { ...expected.intent, manifestVersion: 2 }
    };
    expect(
      compareAndSwapIntegrationProviderPolicyState({
        manifest: githubProviderManifestV1,
        currentConfirmed: mismatchedCurrent,
        commit
      })
    ).toEqual({
      outcome: "conflict",
      reasonCode: "provider_manifest_mismatch",
      confirmed: mismatchedCurrent
    });

    const nextManifest = { ...githubProviderManifestV1, manifestVersion: 2 };
    expectStateError(
      () =>
        compareAndSwapIntegrationProviderPolicyState({
          manifest: nextManifest,
          currentConfirmed: expected,
          commit
        }),
      "invalid_request"
    );
  });

  it("keeps permission downgrade and non-ready planner or settlement outcomes outside commit", () => {
    const current = confirmed([observeIssue], 6);
    const permissionRequired = planIntegrationProviderPolicyChange({
      manifest: githubProviderManifestV1,
      confirmed: current,
      grantedScopes: [],
      requestedIntent: intent([observeIssue, captureIssue]),
      transitionId: "transition_permission_downgrade",
      trustedConfirmationReceipts: []
    });
    expect(permissionRequired).toMatchObject({
      outcome: "permission_required",
      confirmed: current,
      currentPermissionSatisfiedIntent: intent([]),
      candidateIntent: null
    });
    if (permissionRequired.outcome !== "permission_required") {
      throw new Error(`Expected permission_required, received ${permissionRequired.outcome}.`);
    }

    const blocked = planIntegrationProviderPolicyChange({
      manifest: githubProviderManifestV1,
      confirmed: current,
      grantedScopes: allDeclaredScopes(),
      requestedIntent: intent([observeIssue, observeIssue]),
      transitionId: "transition_blocked",
      trustedConfirmationReceipts: []
    });
    expect(blocked.outcome).toBe("blocked");

    const outboundCurrent = createInitialConfirmedIntegrationProviderPolicy({
      manifest: outboundPolicyManifest,
      policyScopeId: scopeA
    });
    const outboundIntent: IntegrationProviderPolicyIntent = {
      provider: outboundPolicyManifest.provider,
      manifestVersion: outboundPolicyManifest.manifestVersion,
      enabledCapabilities: [outboundSelection]
    };
    const confirmationRequired = planIntegrationProviderPolicyChange({
      manifest: outboundPolicyManifest,
      confirmed: outboundCurrent,
      grantedScopes: [...allDeclaredScopes(), "fixture:item:write"],
      requestedIntent: outboundIntent,
      transitionId: "transition_confirmation",
      trustedConfirmationReceipts: []
    });
    expect(confirmationRequired.outcome).toBe("confirmation_required");

    const cancelled = settleIntegrationProviderPolicyAuthorization({
      manifest: githubProviderManifestV1,
      pendingAuthorization: permissionRequired.authorizationContext,
      currentConfirmed: current,
      currentGrantedScopes: [],
      authorization: {
        kind: "cancelled",
        transitionId: permissionRequired.transitionId,
        policyScopeId: current.policyScopeId
      }
    });
    const denied = settleIntegrationProviderPolicyAuthorization({
      manifest: githubProviderManifestV1,
      pendingAuthorization: permissionRequired.authorizationContext,
      currentConfirmed: current,
      currentGrantedScopes: [],
      authorization: {
        kind: "failed",
        transitionId: permissionRequired.transitionId,
        policyScopeId: current.policyScopeId,
        reasonCode: "authorization_denied"
      }
    });
    const incomplete = settleIntegrationProviderPolicyAuthorization({
      manifest: githubProviderManifestV1,
      pendingAuthorization: permissionRequired.authorizationContext,
      currentConfirmed: current,
      currentGrantedScopes: [],
      authorization: {
        kind: "granted",
        transitionId: permissionRequired.transitionId,
        policyScopeId: current.policyScopeId,
        grantedScopes: []
      }
    });
    const staleCurrent = confirmed([observeIssue], 7);
    const stale = settleIntegrationProviderPolicyAuthorization({
      manifest: githubProviderManifestV1,
      pendingAuthorization: permissionRequired.authorizationContext,
      currentConfirmed: staleCurrent,
      currentGrantedScopes: [],
      authorization: {
        kind: "granted",
        transitionId: permissionRequired.transitionId,
        policyScopeId: current.policyScopeId,
        grantedScopes: []
      }
    });
    expect([cancelled, denied, incomplete, stale].map(({ outcome }) => outcome)).toEqual([
      "unchanged",
      "unchanged",
      "unchanged",
      "unchanged"
    ]);

    const cases = [
      { manifest: githubProviderManifestV1, current, source: permissionRequired },
      { manifest: githubProviderManifestV1, current, source: blocked },
      { manifest: outboundPolicyManifest, current: outboundCurrent, source: confirmationRequired },
      { manifest: githubProviderManifestV1, current, source: cancelled },
      { manifest: githubProviderManifestV1, current, source: denied },
      { manifest: githubProviderManifestV1, current, source: incomplete },
      { manifest: githubProviderManifestV1, current: staleCurrent, source: stale }
    ];
    for (const testCase of cases) {
      const before = JSON.stringify(testCase.current);
      expectStateError(
        () =>
          compareAndSwapIntegrationProviderPolicyState({
            manifest: testCase.manifest,
            currentConfirmed: testCase.current,
            commit: testCase.source as never
          }),
        "invalid_request"
      );
      expect(JSON.stringify(testCase.current)).toBe(before);
    }
  });

  it("rejects clones, supported fabricated candidates, and private-shaped input", () => {
    const privateValue = "private task note from provider";
    const current = confirmed([], 1);
    const genuine = readyCommit(current, intent([observeIssue]), "transition_genuine");
    const clonedCommit = { ...genuine };
    const supportedObserveCommit = {
      outcome: "ready",
      basedOnConfirmedVersion: 1,
      confirmed: current,
      candidateIntent: intent([observeIssue])
    };
    const privateShapedCommit = {
      outcome: "ready",
      basedOnConfirmedVersion: 1,
      confirmed: current,
      candidateIntent: { ...intent([observeIssue]), taskNotes: privateValue }
    };
    const outboundCurrent = createInitialConfirmedIntegrationProviderPolicy({
      manifest: outboundPolicyManifest,
      policyScopeId: scopeA
    });
    const supportedOutboundCommit = {
      outcome: "ready",
      basedOnConfirmedVersion: 0,
      confirmed: outboundCurrent,
      candidateIntent: {
        provider: outboundPolicyManifest.provider,
        manifestVersion: outboundPolicyManifest.manifestVersion,
        enabledCapabilities: [outboundSelection]
      }
    };
    const cases = [
      {
        manifest: githubProviderManifestV1,
        current,
        source: clonedCommit,
        privateValue: undefined
      },
      {
        manifest: githubProviderManifestV1,
        current,
        source: supportedObserveCommit,
        privateValue: undefined
      },
      {
        manifest: outboundPolicyManifest,
        current: outboundCurrent,
        source: supportedOutboundCommit,
        privateValue: undefined
      },
      {
        manifest: githubProviderManifestV1,
        current,
        source: privateShapedCommit,
        privateValue
      }
    ];
    for (const testCase of cases) {
      expectStateError(
        () =>
          compareAndSwapIntegrationProviderPolicyState({
            manifest: testCase.manifest,
            currentConfirmed: testCase.current,
            commit: testCase.source as never
          }),
        "invalid_request",
        testCase.privateValue
      );
    }
  });

  it("guards version exhaustion while allowing an exact no-op at the maximum", () => {
    const current = confirmed([], maximumPolicyVersion);
    const changedCommit = readyCommit(current, intent([observeIssue]), "transition_exhausted");
    expectStateError(
      () =>
        compareAndSwapIntegrationProviderPolicyState({
          manifest: githubProviderManifestV1,
          currentConfirmed: current,
          commit: changedCommit
        }),
      "version_exhausted"
    );

    const noOp = compareAndSwapIntegrationProviderPolicyState({
      manifest: githubProviderManifestV1,
      currentConfirmed: current,
      commit: readyCommit(current, intent([]), "transition_maximum_noop")
    });
    expect(noOp).toEqual({
      outcome: "unchanged",
      reasonCode: "already_confirmed",
      confirmed: current
    });
  });
});
