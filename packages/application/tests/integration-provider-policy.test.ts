import { describe, expect, it } from "vitest";

import {
  assertIntegrationProviderPolicy,
  compileIntegrationProviderPolicyPresetIntent,
  createIntegrationProviderSafeDefaultIntent,
  describeIntegrationProviderCapabilityMatrix,
  githubProviderManifestV1,
  googleCalendarProviderManifestV1,
  IntegrationProviderActivePolicyError,
  integrationProviderPolicyPresetIds,
  IntegrationProviderPolicyPlanningError,
  isTrustedIntegrationProviderActivePolicy,
  materializeIntegrationProviderActivePolicy,
  parseIntegrationProviderManifest,
  planIntegrationProviderPolicyChange,
  settleIntegrationProviderPolicyAuthorization,
  type ConfirmedIntegrationProviderPolicy,
  type IntegrationProviderCapabilitySelection,
  type IntegrationProviderPolicyIntent,
  type ReadonlyIntegrationProviderManifest,
  type TrustedIntegrationProviderPolicyConfirmationReceipt
} from "../src";

const unsupported = { support: "unsupported" } as const;
const unsupportedOperation = { observation: unsupported, command: unsupported } as const;
const readScope = "fixture:item:read";
const writeScope = "fixture:item:write";
const policyScopeId = "policy_scope_account_a";
const transitionId = "policy_transition_1";

const policyFixtureManifest = parseIntegrationProviderManifest({
  ...githubProviderManifestV1,
  provider: "fixture_policy",
  displayName: "Policy fixture",
  surfaces: ["work", "messaging"],
  gates: {
    platform: "UREDAN_FIXTURE_PLATFORM_ENABLED",
    provider: "UREDAN_FIXTURE_POLICY_ENABLED",
    disableSemantics: "stop_future_work_preserve_local_tasks"
  },
  durableUrl: {
    kind: "unavailable",
    reason: "This policy-only fixture does not expose source URLs."
  },
  capabilities: [
    {
      id: "work_items",
      resourceTypes: ["work_item"],
      directions: {
        observe: {
          support: "supported",
          minimumScopes: [readScope],
          escalatedScopes: [],
          providerAccess: "read_only",
          activation: "explicit",
          confirmation: "not_required",
          disableBehavior: "stop_future_work"
        },
        capture_link: {
          support: "supported",
          minimumScopes: [readScope],
          escalatedScopes: [],
          providerAccess: "read_only",
          activation: "explicit",
          confirmation: "explicit_action",
          disableBehavior: "stop_future_work"
        },
        prepare_externally: unsupported,
        publish_after_review: unsupported,
        keep_selected_fields_in_sync: unsupported
      },
      fields: [
        {
          field: "source.title",
          authority: "provider",
          directions: ["observe", "capture_link"]
        },
        {
          field: "task.lifecycle",
          authority: "uredan",
          directions: ["capture_link"]
        }
      ]
    },
    {
      id: "selected_work_item_sync",
      resourceTypes: ["work_item"],
      directions: {
        observe: unsupported,
        capture_link: unsupported,
        prepare_externally: unsupported,
        publish_after_review: unsupported,
        keep_selected_fields_in_sync: {
          support: "supported",
          minimumScopes: [readScope],
          escalatedScopes: [writeScope],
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
        },
        {
          field: "task.planning",
          authority: "uredan",
          directions: ["keep_selected_fields_in_sync"]
        }
      ]
    },
    {
      id: "message_publication",
      resourceTypes: ["message"],
      directions: {
        observe: unsupported,
        capture_link: unsupported,
        prepare_externally: unsupported,
        publish_after_review: {
          support: "supported",
          minimumScopes: [],
          escalatedScopes: [writeScope],
          providerAccess: "provider_write",
          activation: "explicit",
          confirmation: "preview_and_confirm",
          disableBehavior: "stop_future_work"
        },
        keep_selected_fields_in_sync: unsupported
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
    ...githubProviderManifestV1.delivery,
    outbound: {
      idempotency: "required",
      conflictBehavior: "stop_and_review",
      defaultEnabled: false
    }
  },
  lifecycle: {
    create: {
      observation: unsupported,
      command: {
        support: "supported",
        direction: "publish_after_review",
        confirmation: "preview_and_confirm",
        idempotency: "required",
        conflictBehavior: "stop_and_review"
      }
    },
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

const observeSelection: IntegrationProviderCapabilitySelection = {
  capabilityId: "work_items",
  resourceType: "work_item",
  direction: "observe",
  selectedFields: []
};
const publishSelection: IntegrationProviderCapabilitySelection = {
  capabilityId: "message_publication",
  resourceType: "message",
  direction: "publish_after_review",
  selectedFields: []
};
const synchronizeSelection: IntegrationProviderCapabilitySelection = {
  capabilityId: "selected_work_item_sync",
  resourceType: "work_item",
  direction: "keep_selected_fields_in_sync",
  selectedFields: ["task.lifecycle"]
};

function intent(
  enabledCapabilities: IntegrationProviderCapabilitySelection[] = [
    publishSelection,
    observeSelection
  ]
): IntegrationProviderPolicyIntent {
  return {
    provider: policyFixtureManifest.provider,
    manifestVersion: policyFixtureManifest.manifestVersion,
    enabledCapabilities
  };
}

function confirmedPolicy(
  enabledCapabilities: IntegrationProviderCapabilitySelection[] = [
    publishSelection,
    observeSelection
  ],
  scopeId = policyScopeId
): ConfirmedIntegrationProviderPolicy {
  return {
    policyScopeId: scopeId,
    version: 7,
    intent: intent(enabledCapabilities)
  };
}

function confirmationReceipt(
  selection = publishSelection,
  input: Partial<TrustedIntegrationProviderPolicyConfirmationReceipt> = {}
): TrustedIntegrationProviderPolicyConfirmationReceipt {
  return {
    receiptId: "preview_receipt_1",
    transitionId,
    policyScopeId,
    basedOnConfirmedVersion: 7,
    previewRevision: 1,
    previewDigest: `sha256:${"a".repeat(64)}`,
    selection,
    ...input
  };
}

function plan(
  input: {
    confirmed?: ConfirmedIntegrationProviderPolicy;
    grantedScopes?: string[];
    requestedIntent?: IntegrationProviderPolicyIntent;
    transitionId?: string;
    trustedConfirmationReceipts?: TrustedIntegrationProviderPolicyConfirmationReceipt[];
  } = {}
) {
  return planIntegrationProviderPolicyChange({
    manifest: policyFixtureManifest,
    confirmed: input.confirmed ?? confirmedPolicy([observeSelection]),
    grantedScopes: input.grantedScopes ?? [readScope],
    requestedIntent: input.requestedIntent ?? intent(),
    transitionId: input.transitionId ?? transitionId,
    trustedConfirmationReceipts: input.trustedConfirmationReceipts ?? []
  });
}

function declaredScopes(manifest: ReadonlyIntegrationProviderManifest): string[] {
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

describe("integration provider active policy materialization", () => {
  it("issues one canonical, deeply frozen active policy for fully granted intent", () => {
    const result = materializeIntegrationProviderActivePolicy({
      manifest: policyFixtureManifest,
      confirmed: confirmedPolicy(),
      grantedScopes: [writeScope, readScope]
    });

    expect(result).toMatchObject({ outcome: "active", blockedSelections: [] });
    if (result.outcome !== "active") throw new Error("Expected an active policy.");
    expect(result.activePolicy).toMatchObject({
      policyScopeId,
      confirmedVersion: 7,
      provider: policyFixtureManifest.provider,
      manifestVersion: policyFixtureManifest.manifestVersion,
      enabledCapabilities: [observeSelection, publishSelection]
    });
    expect(
      isTrustedIntegrationProviderActivePolicy(result.activePolicy, policyFixtureManifest)
    ).toBe(true);
    expect(
      isTrustedIntegrationProviderActivePolicy(
        JSON.parse(JSON.stringify(result.activePolicy)),
        policyFixtureManifest
      )
    ).toBe(false);

    const alteredManifest = parseIntegrationProviderManifest({
      ...policyFixtureManifest,
      displayName: "Altered policy fixture"
    });
    expect(isTrustedIntegrationProviderActivePolicy(result.activePolicy, alteredManifest)).toBe(
      false
    );
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.activePolicy)).toBe(true);
    expect(Object.isFrozen(result.activePolicy.enabledCapabilities)).toBe(true);
    expect(Object.isFrozen(result.activePolicy.enabledCapabilities[0])).toBe(true);
  });

  it("keeps explicit off intent out of the adapter boundary", () => {
    const result = materializeIntegrationProviderActivePolicy({
      manifest: policyFixtureManifest,
      confirmed: confirmedPolicy([]),
      grantedScopes: []
    });

    expect(result).toEqual({ outcome: "off", activePolicy: null, blockedSelections: [] });
    expect(Object.isFrozen(result)).toBe(true);
  });

  it("degrades to the permitted inbound subset without rewriting confirmed intent", () => {
    const confirmed = confirmedPolicy();
    const originalIntent = structuredClone(confirmed.intent);
    const result = materializeIntegrationProviderActivePolicy({
      manifest: policyFixtureManifest,
      confirmed,
      grantedScopes: [readScope]
    });

    expect(result).toMatchObject({
      outcome: "degraded",
      blockedSelections: [{ reasonCode: "additional_permission_required", selectionIndex: 1 }]
    });
    if (result.outcome !== "degraded") throw new Error("Expected a degraded policy.");
    expect(result.activePolicy.enabledCapabilities).toEqual([observeSelection]);
    expect(
      isTrustedIntegrationProviderActivePolicy(result.activePolicy, policyFixtureManifest)
    ).toBe(true);
    expect(confirmed.intent).toEqual(originalIntent);
  });

  it("withholds an active object when every confirmed selection lacks permission", () => {
    const result = materializeIntegrationProviderActivePolicy({
      manifest: policyFixtureManifest,
      confirmed: confirmedPolicy(),
      grantedScopes: []
    });

    expect(result).toEqual({
      outcome: "unavailable",
      activePolicy: null,
      blockedSelections: [
        { reasonCode: "additional_permission_required", selectionIndex: 0 },
        { reasonCode: "additional_permission_required", selectionIndex: 1 }
      ]
    });
    expect(Object.isFrozen(result.blockedSelections)).toBe(true);
  });

  it("requires both minimum and escalated permissions for an outbound direction", () => {
    const confirmed = confirmedPolicy([synchronizeSelection]);

    for (const grantedScopes of [[readScope], [writeScope], []]) {
      expect(
        materializeIntegrationProviderActivePolicy({
          manifest: policyFixtureManifest,
          confirmed,
          grantedScopes
        })
      ).toEqual({
        outcome: "unavailable",
        activePolicy: null,
        blockedSelections: [{ reasonCode: "additional_permission_required", selectionIndex: 0 }]
      });
    }

    const active = materializeIntegrationProviderActivePolicy({
      manifest: policyFixtureManifest,
      confirmed,
      grantedScopes: [writeScope, readScope]
    });
    expect(active).toMatchObject({
      outcome: "active",
      activePolicy: { enabledCapabilities: [synchronizeSelection] }
    });
  });

  it("fails closed with typed, content-free errors for untrusted state", () => {
    const invalidConfirmedCases: ConfirmedIntegrationProviderPolicy[] = [
      confirmedPolicy([
        { ...observeSelection, direction: "prepare_externally", selectedFields: [] }
      ]),
      confirmedPolicy([{ ...observeSelection, capabilityId: "secret_unknown_capability" }]),
      confirmedPolicy([observeSelection, { ...observeSelection }]),
      confirmedPolicy([
        {
          ...synchronizeSelection,
          selectedFields: ["secret_unsupported_field"]
        }
      ])
    ];
    const cases: Array<{
      input: unknown;
      code:
        | "invalid_manifest"
        | "invalid_request"
        | "invalid_confirmed_policy"
        | "confirmed_manifest_mismatch"
        | "granted_scope_undeclared";
    }> = [
      {
        input: {
          manifest: { provider: "secret_invalid_manifest" },
          confirmed: {},
          grantedScopes: []
        },
        code: "invalid_manifest"
      },
      {
        input: {
          manifest: policyFixtureManifest,
          confirmed: confirmedPolicy(),
          grantedScopes: "secret_invalid_grants"
        },
        code: "invalid_request"
      },
      {
        input: {
          manifest: policyFixtureManifest,
          confirmed: {
            ...confirmedPolicy(),
            policyScopeId: "secret invalid scope"
          },
          grantedScopes: []
        },
        code: "invalid_confirmed_policy"
      },
      ...invalidConfirmedCases.map((confirmed) => ({
        input: {
          manifest: policyFixtureManifest,
          confirmed,
          grantedScopes: [readScope, writeScope]
        },
        code: "invalid_confirmed_policy" as const
      })),
      {
        input: {
          manifest: policyFixtureManifest,
          confirmed: {
            ...confirmedPolicy(),
            intent: { ...confirmedPolicy().intent, provider: "secret_wrong_provider" }
          },
          grantedScopes: []
        },
        code: "confirmed_manifest_mismatch"
      },
      {
        input: {
          manifest: policyFixtureManifest,
          confirmed: confirmedPolicy(),
          grantedScopes: [readScope, "secret:undeclared"]
        },
        code: "granted_scope_undeclared"
      }
    ];

    for (const testCase of cases) {
      let thrown: unknown;
      try {
        materializeIntegrationProviderActivePolicy(testCase.input);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(IntegrationProviderActivePolicyError);
      expect(thrown).toMatchObject({
        code: testCase.code,
        message: "Integration provider active policy materialization failed."
      });
      expect(String(thrown)).not.toContain("secret");
    }
  });
});

describe("integration provider policy planning", () => {
  it("builds a permission and field-authority matrix without claiming runtime availability", () => {
    const matrix = describeIntegrationProviderCapabilityMatrix({
      manifest: policyFixtureManifest,
      grantedScopes: [readScope]
    });

    expect(matrix).toHaveLength(15);
    expect(
      matrix.find((entry) => entry.capabilityId === "work_items" && entry.direction === "observe")
    ).toMatchObject({
      permissionStatus: "satisfied",
      reasonCode: null,
      confirmation: "not_required",
      providerAccess: "read_only",
      requiredScopes: [readScope],
      missingScopes: [],
      fields: [{ field: "source.title", authority: "provider" }]
    });
    expect(
      matrix.find(
        (entry) =>
          entry.capabilityId === "message_publication" && entry.direction === "publish_after_review"
      )
    ).toMatchObject({
      permissionStatus: "permission_required",
      reasonCode: "additional_permission_required",
      providerAccess: "provider_write",
      minimumScopes: [],
      escalatedScopes: [writeScope],
      missingScopes: [writeScope]
    });
    expect(
      matrix.find(
        (entry) => entry.capabilityId === "work_items" && entry.direction === "publish_after_review"
      )
    ).toMatchObject({ permissionStatus: "unsupported", reasonCode: "direction_unsupported" });
    expect(Object.isFrozen(matrix)).toBe(true);
    expect(Object.isFrozen(matrix[0])).toBe(true);
  });

  it("creates explicit read-and-capture defaults and rejects outbound-only targets", () => {
    expect(
      createIntegrationProviderSafeDefaultIntent({
        manifest: githubProviderManifestV1,
        targets: [{ capabilityId: "available_work", resourceType: "issue" }]
      }).enabledCapabilities.map(({ direction }) => direction)
    ).toEqual(["observe", "capture_link"]);
    expect(
      createIntegrationProviderSafeDefaultIntent({
        manifest: googleCalendarProviderManifestV1,
        targets: [{ capabilityId: "calendar_events", resourceType: "event" }]
      }).enabledCapabilities.map(({ direction }) => direction)
    ).toEqual(["observe", "capture_link"]);
    expect(
      createIntegrationProviderSafeDefaultIntent({
        manifest: googleCalendarProviderManifestV1,
        targets: []
      })
    ).toMatchObject({ enabledCapabilities: [] });
    expect(() =>
      createIntegrationProviderSafeDefaultIntent({
        manifest: policyFixtureManifest,
        targets: [{ capabilityId: "message_publication", resourceType: "message" }]
      })
    ).toThrow(expect.objectContaining({ code: "safe_default_target_unavailable" }));
  });

  it("forbids escalated or provider-write access in observe and capture manifests", () => {
    const workCapability = policyFixtureManifest.capabilities[0]!;
    expect(() =>
      parseIntegrationProviderManifest({
        ...policyFixtureManifest,
        capabilities: [
          {
            ...workCapability,
            directions: {
              ...workCapability.directions,
              capture_link: {
                ...workCapability.directions.capture_link,
                escalatedScopes: [writeScope]
              }
            }
          },
          ...policyFixtureManifest.capabilities.slice(1)
        ]
      })
    ).toThrow("cannot request escalated permissions");
    expect(() =>
      parseIntegrationProviderManifest({
        ...policyFixtureManifest,
        capabilities: [
          {
            ...workCapability,
            directions: {
              ...workCapability.directions,
              observe: {
                ...workCapability.directions.observe,
                providerAccess: "provider_write"
              }
            }
          },
          ...policyFixtureManifest.capabilities.slice(1)
        ]
      })
    ).toThrow("require read-only provider access");
  });

  it("round-trips every registered provider safe default through the strict policy validator", () => {
    for (const manifest of [githubProviderManifestV1, googleCalendarProviderManifestV1]) {
      const targets = manifest.capabilities.flatMap(({ id, resourceTypes }) =>
        resourceTypes.map((resourceType) => ({ capabilityId: id, resourceType }))
      );
      const safeIntent = createIntegrationProviderSafeDefaultIntent({ manifest, targets });
      const grants = declaredScopes(manifest).reverse();
      const result = planIntegrationProviderPolicyChange({
        manifest,
        confirmed: {
          policyScopeId: `production_${manifest.provider}`,
          version: 0,
          intent: { provider: manifest.provider, manifestVersion: 1, enabledCapabilities: [] }
        },
        grantedScopes: grants,
        requestedIntent: safeIntent,
        transitionId: `transition_${manifest.provider}`,
        trustedConfirmationReceipts: []
      });
      expect(result.outcome).toBe("ready");
      if (result.outcome !== "ready") throw new Error("Expected production intent to be ready.");
      expect(() =>
        assertIntegrationProviderPolicy(manifest, {
          provider: manifest.provider,
          manifestVersion: manifest.manifestVersion,
          grantedScopes: declaredScopes(manifest),
          enabledCapabilities: result.candidateIntent.enabledCapabilities
        })
      ).not.toThrow();
    }
  });

  it("validates confirmed intent with only its required scopes", () => {
    const broadManifest = parseIntegrationProviderManifest({
      ...policyFixtureManifest,
      provider: "fixture_many_scopes",
      displayName: "Many-scope fixture",
      gates: {
        platform: "UREDAN_FIXTURE_PLATFORM_ENABLED",
        provider: "UREDAN_FIXTURE_MANY_SCOPES_ENABLED",
        disableSemantics: "stop_future_work_preserve_local_tasks"
      },
      capabilities: [
        ...policyFixtureManifest.capabilities,
        ...Array.from({ length: 51 }, (_, index) => ({
          id: `extra_${index}`,
          resourceTypes: [`extra_${index}`],
          directions: {
            observe: {
              support: "supported" as const,
              minimumScopes: [`fixture:extra:${index}`],
              escalatedScopes: [],
              providerAccess: "read_only" as const,
              activation: "explicit" as const,
              confirmation: "not_required" as const,
              disableBehavior: "stop_future_work" as const
            },
            capture_link: unsupported,
            prepare_externally: unsupported,
            publish_after_review: unsupported,
            keep_selected_fields_in_sync: unsupported
          },
          fields: [
            {
              field: "source.revision",
              authority: "provider" as const,
              directions: ["observe" as const]
            }
          ]
        }))
      ]
    });
    const confirmed: ConfirmedIntegrationProviderPolicy = {
      policyScopeId: "many_scope_policy",
      version: 1,
      intent: {
        provider: broadManifest.provider,
        manifestVersion: broadManifest.manifestVersion,
        enabledCapabilities: [observeSelection]
      }
    };
    expect(
      planIntegrationProviderPolicyChange({
        manifest: broadManifest,
        confirmed,
        grantedScopes: [readScope],
        requestedIntent: confirmed.intent,
        transitionId: "many_scope_transition",
        trustedConfirmationReceipts: []
      })
    ).toMatchObject({ outcome: "ready", candidateIntent: confirmed.intent });
  });

  it("plans deterministic permission and confirmation requirements", () => {
    const result = plan();

    expect(result).toMatchObject({
      outcome: "permission_required",
      transitionId,
      reasonCode: "additional_permission_required",
      basedOnConfirmedVersion: 7,
      requiredScopes: [readScope, writeScope],
      missingScopes: [writeScope],
      requiredConfirmations: [publishSelection],
      candidateIntent: null
    });
    if (result.outcome !== "permission_required") throw new Error("Expected permission plan.");
    expect(result.requestedIntent.enabledCapabilities).toEqual([
      observeSelection,
      publishSelection
    ]);
    expect(result.capabilityStates.map(({ permissionStatus }) => permissionStatus)).toEqual([
      "satisfied",
      "permission_required"
    ]);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.authorizationContext.requestedIntent)).toBe(true);
  });

  it("preserves confirmed intent while permission loss narrows only the satisfied subset", () => {
    const confirmed = confirmedPolicy();
    const result = plan({ confirmed, requestedIntent: confirmed.intent });

    expect(result.outcome).toBe("permission_required");
    expect(result.confirmed).toEqual(confirmed);
    expect(result.currentPermissionSatisfiedIntent.enabledCapabilities).toEqual([observeSelection]);
  });

  it("requires exact preview confirmation even when outbound permission is already granted", () => {
    const awaitingReview = plan({ grantedScopes: [writeScope, readScope] });
    expect(awaitingReview).toMatchObject({
      outcome: "confirmation_required",
      reasonCode: "preview_confirmation_required",
      requiredConfirmations: [publishSelection],
      candidateIntent: null
    });

    const ready = plan({
      grantedScopes: [writeScope, readScope],
      trustedConfirmationReceipts: [confirmationReceipt()]
    });
    expect(ready).toMatchObject({
      outcome: "ready",
      candidateIntent: { enabledCapabilities: [observeSelection, publishSelection] }
    });
    const wrongTransition = plan({
      grantedScopes: [readScope, writeScope],
      trustedConfirmationReceipts: [
        confirmationReceipt(publishSelection, { transitionId: "other" })
      ]
    });
    expect(wrongTransition).toMatchObject({
      outcome: "blocked",
      issues: [{ reasonCode: "confirmation_context_mismatch", selectionIndex: null }]
    });
  });

  it("settles one account-bound authorization without bypassing review", () => {
    const pendingWithoutReview = plan();
    if (pendingWithoutReview.outcome !== "permission_required") {
      throw new Error("Expected permission plan.");
    }
    expect(
      settleIntegrationProviderPolicyAuthorization({
        manifest: policyFixtureManifest,
        pendingAuthorization: pendingWithoutReview.authorizationContext,
        currentConfirmed: pendingWithoutReview.confirmed,
        currentGrantedScopes: [readScope, writeScope],
        authorization: {
          kind: "granted",
          transitionId,
          policyScopeId,
          grantedScopes: [readScope, writeScope]
        }
      })
    ).toMatchObject({
      outcome: "confirmation_required",
      reasonCode: "preview_confirmation_required",
      requiredConfirmations: [publishSelection],
      candidateIntent: null
    });

    const pendingReviewed = plan({
      trustedConfirmationReceipts: [confirmationReceipt()]
    });
    if (pendingReviewed.outcome !== "permission_required") {
      throw new Error("Expected permission plan.");
    }
    expect(
      settleIntegrationProviderPolicyAuthorization({
        manifest: policyFixtureManifest,
        pendingAuthorization: pendingReviewed.authorizationContext,
        currentConfirmed: pendingReviewed.confirmed,
        currentGrantedScopes: [readScope, writeScope],
        authorization: {
          kind: "granted",
          transitionId,
          policyScopeId,
          grantedScopes: [writeScope, readScope]
        }
      })
    ).toMatchObject({
      outcome: "ready_to_commit",
      expectedConfirmedVersion: 7,
      candidateIntent: { enabledCapabilities: [observeSelection, publishSelection] }
    });

    expect(
      settleIntegrationProviderPolicyAuthorization({
        manifest: policyFixtureManifest,
        pendingAuthorization: pendingReviewed.authorizationContext,
        currentConfirmed: pendingReviewed.confirmed,
        currentGrantedScopes: [readScope],
        authorization: {
          kind: "granted",
          transitionId,
          policyScopeId,
          grantedScopes: [readScope, writeScope]
        }
      })
    ).toMatchObject({
      outcome: "unchanged",
      reasonCode: "authorization_grant_incomplete",
      currentPermissionSatisfiedIntent: { enabledCapabilities: [observeSelection] },
      candidateIntent: null
    });
  });

  it("preserves the exact re-read confirmed intent on cancel, failure, or partial grant", () => {
    const confirmed = confirmedPolicy([publishSelection, observeSelection]);
    const pending = plan({ confirmed, requestedIntent: confirmed.intent });
    if (pending.outcome !== "permission_required") throw new Error("Expected permission plan.");

    for (const [authorization, reasonCode] of [
      [{ kind: "cancelled" as const, transitionId, policyScopeId }, "authorization_cancelled"],
      [
        {
          kind: "failed" as const,
          transitionId,
          policyScopeId,
          reasonCode: "authorization_denied" as const
        },
        "authorization_denied"
      ],
      [
        { kind: "granted" as const, transitionId, policyScopeId, grantedScopes: [readScope] },
        "authorization_grant_incomplete"
      ]
    ] as const) {
      const settled = settleIntegrationProviderPolicyAuthorization({
        manifest: policyFixtureManifest,
        pendingAuthorization: pending.authorizationContext,
        currentConfirmed: confirmed,
        currentGrantedScopes: [readScope],
        authorization
      });
      expect(settled.outcome).toBe("unchanged");
      expect(settled).toMatchObject({ reasonCode });
      expect(settled.confirmed.intent.enabledCapabilities).toEqual([
        publishSelection,
        observeSelection
      ]);
      expect(settled.currentPermissionSatisfiedIntent.enabledCapabilities).toEqual([
        observeSelection
      ]);
      expect(settled.candidateIntent).toBeNull();
    }
  });

  it("rejects cross-account, stale, and mutated authorization contexts", () => {
    const pending = plan();
    if (pending.outcome !== "permission_required") throw new Error("Expected permission plan.");
    const mismatch = settleIntegrationProviderPolicyAuthorization({
      manifest: policyFixtureManifest,
      pendingAuthorization: pending.authorizationContext,
      currentConfirmed: pending.confirmed,
      currentGrantedScopes: [readScope],
      authorization: {
        kind: "granted",
        transitionId,
        policyScopeId: "policy_scope_account_b",
        grantedScopes: [readScope, writeScope]
      }
    });
    expect(mismatch).toMatchObject({
      outcome: "unchanged",
      reasonCode: "authorization_context_mismatch"
    });

    const stale = settleIntegrationProviderPolicyAuthorization({
      manifest: policyFixtureManifest,
      pendingAuthorization: pending.authorizationContext,
      currentConfirmed: { ...pending.confirmed, version: 8 },
      currentGrantedScopes: [readScope],
      authorization: {
        kind: "granted",
        transitionId,
        policyScopeId,
        grantedScopes: [readScope, writeScope]
      }
    });
    expect(stale).toMatchObject({ outcome: "unchanged", reasonCode: "confirmed_policy_changed" });

    expect(
      settleIntegrationProviderPolicyAuthorization({
        manifest: policyFixtureManifest,
        pendingAuthorization: { ...pending.authorizationContext, basedOnConfirmedVersion: 6 },
        currentConfirmed: pending.confirmed,
        currentGrantedScopes: [readScope],
        authorization: {
          kind: "granted",
          transitionId,
          policyScopeId,
          grantedScopes: [readScope, writeScope]
        }
      })
    ).toMatchObject({ outcome: "unchanged", reasonCode: "confirmed_policy_changed" });

    expect(() =>
      settleIntegrationProviderPolicyAuthorization({
        manifest: policyFixtureManifest,
        pendingAuthorization: {
          ...pending.authorizationContext,
          requestedIntent: intent([observeSelection])
        },
        currentConfirmed: pending.confirmed,
        currentGrantedScopes: [readScope],
        authorization: {
          kind: "granted",
          transitionId,
          policyScopeId,
          grantedScopes: [readScope, writeScope]
        }
      })
    ).toThrow(expect.objectContaining({ code: "invalid_request" }));
  });

  it("returns content-free blocked codes for unavailable and malformed policy choices", () => {
    const cases: Array<{
      selection: IntegrationProviderCapabilitySelection;
      reasonCode: string;
    }> = [
      {
        selection: { ...observeSelection, capabilityId: "private_message_body" },
        reasonCode: "capability_unknown"
      },
      {
        selection: { ...observeSelection, resourceType: "private_message_body" },
        reasonCode: "resource_type_unsupported"
      },
      {
        selection: { ...observeSelection, direction: "publish_after_review" },
        reasonCode: "direction_unsupported"
      },
      {
        selection: {
          capabilityId: "selected_work_item_sync",
          resourceType: "work_item",
          direction: "keep_selected_fields_in_sync",
          selectedFields: []
        },
        reasonCode: "selected_fields_required"
      },
      {
        selection: { ...observeSelection, selectedFields: ["source.title"] },
        reasonCode: "selected_fields_not_allowed"
      },
      {
        selection: {
          capabilityId: "selected_work_item_sync",
          resourceType: "work_item",
          direction: "keep_selected_fields_in_sync",
          selectedFields: ["source.private_message_body"]
        },
        reasonCode: "selected_field_unsupported"
      },
      {
        selection: {
          capabilityId: "selected_work_item_sync",
          resourceType: "work_item",
          direction: "keep_selected_fields_in_sync",
          selectedFields: ["task.lifecycle", "task.lifecycle"]
        },
        reasonCode: "duplicate_selected_field"
      }
    ];

    for (const testCase of cases) {
      const result = plan({ requestedIntent: intent([testCase.selection]) });
      expect(result).toMatchObject({
        outcome: "blocked",
        candidateIntent: null,
        issues: [{ reasonCode: testCase.reasonCode, selectionIndex: 0 }]
      });
      expect(JSON.stringify(result)).not.toContain("private_message_body");
      expect(result.currentPermissionSatisfiedIntent.enabledCapabilities).toEqual([
        observeSelection
      ]);
    }
  });

  it("blocks duplicate directions and undeclared grants before authorization", () => {
    expect(plan({ requestedIntent: intent([observeSelection, observeSelection]) })).toMatchObject({
      outcome: "blocked",
      candidateIntent: null,
      issues: [{ reasonCode: "duplicate_capability_direction", selectionIndex: 1 }]
    });
    expect(plan({ grantedScopes: [readScope, "fixture:private-payload"] })).toMatchObject({
      outcome: "blocked",
      candidateIntent: null,
      issues: [{ reasonCode: "granted_scope_undeclared", selectionIndex: null }],
      currentPermissionSatisfiedIntent: { enabledCapabilities: [observeSelection] }
    });
  });

  it("isolates two account grant snapshots and supports prospective downgrade", () => {
    expect(plan({ grantedScopes: [readScope] }).outcome).toBe("permission_required");
    expect(plan({ grantedScopes: [readScope, writeScope] }).outcome).toBe("confirmation_required");
    const downgrade = plan({
      confirmed: confirmedPolicy(),
      grantedScopes: [writeScope, readScope],
      requestedIntent: intent([observeSelection])
    });
    expect(downgrade).toMatchObject({
      outcome: "ready",
      missingScopes: [],
      candidateIntent: { enabledCapabilities: [observeSelection] }
    });
  });

  it("uses exact manifest versions and typed content-free outer input errors", () => {
    expect(
      plan({ requestedIntent: { ...intent([observeSelection]), manifestVersion: 2 } })
    ).toMatchObject({
      outcome: "blocked",
      issues: [{ reasonCode: "provider_manifest_mismatch", selectionIndex: null }]
    });
    for (const invoke of [
      () => describeIntegrationProviderCapabilityMatrix(null),
      () => createIntegrationProviderSafeDefaultIntent("private_message_body"),
      () => planIntegrationProviderPolicyChange({ manifest: null }),
      () => settleIntegrationProviderPolicyAuthorization(null)
    ]) {
      let caught: unknown;
      try {
        invoke();
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(IntegrationProviderPolicyPlanningError);
      expect(caught).toMatchObject({ code: "invalid_request" });
      expect(String(caught)).not.toContain("private_message_body");
    }
  });
});

describe("integration provider policy preset compilation", () => {
  function expectDeepFrozenIntent(compiled: IntegrationProviderPolicyIntent) {
    expect(Object.isFrozen(compiled)).toBe(true);
    expect(Object.isFrozen(compiled.enabledCapabilities)).toBe(true);
    for (const selection of compiled.enabledCapabilities) {
      expect(Object.isFrozen(selection)).toBe(true);
      expect(Object.isFrozen(selection.selectedFields)).toBe(true);
    }
  }

  it("publishes the four stable preset identifiers and compiles off to an empty policy", () => {
    expect(integrationProviderPolicyPresetIds).toEqual([
      "off",
      "link_only",
      "bring_into_uredan",
      "keep_selected_fields_in_sync"
    ]);

    const compiled = compileIntegrationProviderPolicyPresetIntent({
      manifest: githubProviderManifestV1,
      presetId: "off"
    });
    expect(compiled).toEqual({
      provider: "github",
      manifestVersion: 1,
      enabledCapabilities: []
    });
    expectDeepFrozenIntent(compiled);
  });

  it("compiles link-only targets to capture_link and canonicalizes reversed target order", () => {
    const reversed = compileIntegrationProviderPolicyPresetIntent({
      manifest: githubProviderManifestV1,
      presetId: "link_only",
      targets: [
        { capabilityId: "available_work", resourceType: "pull_request" },
        { capabilityId: "available_work", resourceType: "issue" }
      ]
    });
    const forward = compileIntegrationProviderPolicyPresetIntent({
      manifest: githubProviderManifestV1,
      presetId: "link_only",
      targets: [
        { capabilityId: "available_work", resourceType: "issue" },
        { capabilityId: "available_work", resourceType: "pull_request" }
      ]
    });

    expect(reversed).toEqual(forward);
    expect(reversed.enabledCapabilities).toEqual([
      {
        capabilityId: "available_work",
        resourceType: "issue",
        direction: "capture_link",
        selectedFields: []
      },
      {
        capabilityId: "available_work",
        resourceType: "pull_request",
        direction: "capture_link",
        selectedFields: []
      }
    ]);
    expectDeepFrozenIntent(reversed);
  });

  it("canonicalizes unavailable targets before strict planning blocks them", () => {
    const unavailableTargets = [
      { capabilityId: "z_unknown", resourceType: "z_item" },
      { capabilityId: "a_unknown", resourceType: "z_item" },
      { capabilityId: "a_unknown", resourceType: "a_item" }
    ] as const;
    const reversed = compileIntegrationProviderPolicyPresetIntent({
      manifest: githubProviderManifestV1,
      presetId: "link_only",
      targets: [...unavailableTargets].reverse()
    });
    const forward = compileIntegrationProviderPolicyPresetIntent({
      manifest: githubProviderManifestV1,
      presetId: "link_only",
      targets: unavailableTargets
    });

    expect(reversed).toEqual(forward);
    expect(reversed.enabledCapabilities).toEqual([
      {
        capabilityId: "a_unknown",
        resourceType: "a_item",
        direction: "capture_link",
        selectedFields: []
      },
      {
        capabilityId: "a_unknown",
        resourceType: "z_item",
        direction: "capture_link",
        selectedFields: []
      },
      {
        capabilityId: "z_unknown",
        resourceType: "z_item",
        direction: "capture_link",
        selectedFields: []
      }
    ]);

    expect(
      planIntegrationProviderPolicyChange({
        manifest: githubProviderManifestV1,
        confirmed: {
          policyScopeId: "unavailable_targets",
          version: 0,
          intent: {
            provider: "github",
            manifestVersion: 1,
            enabledCapabilities: []
          }
        },
        grantedScopes: declaredScopes(githubProviderManifestV1),
        requestedIntent: reversed,
        transitionId: "unavailable_targets_transition",
        trustedConfirmationReceipts: []
      })
    ).toMatchObject({
      outcome: "blocked",
      candidateIntent: null,
      issues: [
        { reasonCode: "capability_unknown", selectionIndex: 0 },
        { reasonCode: "capability_unknown", selectionIndex: 1 },
        { reasonCode: "capability_unknown", selectionIndex: 2 }
      ]
    });
  });

  it("keeps bring-into-Uredan exactly equivalent to the current safe default", () => {
    for (const manifest of [githubProviderManifestV1, googleCalendarProviderManifestV1]) {
      const targets = manifest.capabilities
        .flatMap(({ id, resourceTypes }) =>
          resourceTypes.map((resourceType) => ({
            capabilityId: id,
            resourceType
          }))
        )
        .reverse();
      const compiled = compileIntegrationProviderPolicyPresetIntent({
        manifest,
        presetId: "bring_into_uredan",
        targets: targets.map(({ capabilityId, resourceType }) => ({
          observeCapabilityId: capabilityId,
          captureLinkCapabilityId: capabilityId,
          resourceType
        }))
      });
      const safeDefault = createIntegrationProviderSafeDefaultIntent({ manifest, targets });

      expect(compiled).toEqual(safeDefault);
      expect(compiled.enabledCapabilities.map(({ direction }) => direction)).not.toContain(
        "prepare_externally"
      );
      expect(compiled.enabledCapabilities.map(({ direction }) => direction)).not.toContain(
        "publish_after_review"
      );
      expect(compiled.enabledCapabilities.map(({ direction }) => direction)).not.toContain(
        "keep_selected_fields_in_sync"
      );

      const planned = planIntegrationProviderPolicyChange({
        manifest,
        confirmed: {
          policyScopeId: `preset_${manifest.provider}`,
          version: 0,
          intent: {
            provider: manifest.provider,
            manifestVersion: manifest.manifestVersion,
            enabledCapabilities: []
          }
        },
        grantedScopes: declaredScopes(manifest),
        requestedIntent: compiled,
        transitionId: `preset_transition_${manifest.provider}`,
        trustedConfirmationReceipts: []
      });
      expect(planned).toMatchObject({
        outcome: "ready",
        missingScopes: [],
        requiredConfirmations: []
      });
      expectDeepFrozenIntent(compiled);
    }
  });

  it("emits exact synchronization intent for current providers and lets planning fail closed", () => {
    for (const [manifest, capabilityId, resourceType] of [
      [githubProviderManifestV1, "available_work", "issue"],
      [googleCalendarProviderManifestV1, "calendar_events", "event"]
    ] as const) {
      const compiled = compileIntegrationProviderPolicyPresetIntent({
        manifest,
        presetId: "keep_selected_fields_in_sync",
        targets: [
          {
            observeCapabilityId: capabilityId,
            captureLinkCapabilityId: capabilityId,
            synchronizationCapabilityId: capabilityId,
            resourceType,
            selectedFields: ["task.lifecycle"]
          }
        ]
      });

      expect(compiled.enabledCapabilities).toEqual([
        { capabilityId, resourceType, direction: "observe", selectedFields: [] },
        { capabilityId, resourceType, direction: "capture_link", selectedFields: [] },
        {
          capabilityId,
          resourceType,
          direction: "keep_selected_fields_in_sync",
          selectedFields: ["task.lifecycle"]
        }
      ]);

      const planned = planIntegrationProviderPolicyChange({
        manifest,
        confirmed: {
          policyScopeId: `sync_${manifest.provider}`,
          version: 0,
          intent: {
            provider: manifest.provider,
            manifestVersion: manifest.manifestVersion,
            enabledCapabilities: []
          }
        },
        grantedScopes: declaredScopes(manifest),
        requestedIntent: compiled,
        transitionId: `sync_transition_${manifest.provider}`,
        trustedConfirmationReceipts: []
      });
      expect(planned).toMatchObject({
        outcome: "blocked",
        candidateIntent: null,
        issues: [{ reasonCode: "direction_unsupported", selectionIndex: 2 }]
      });
      expectDeepFrozenIntent(compiled);
    }
  });

  it("does not silently omit one unsupported direction from a partially supported preset", () => {
    const compiled = compileIntegrationProviderPolicyPresetIntent({
      manifest: policyFixtureManifest,
      presetId: "bring_into_uredan",
      targets: [
        {
          observeCapabilityId: "work_items",
          captureLinkCapabilityId: "selected_work_item_sync",
          resourceType: "work_item"
        }
      ]
    });

    expect(compiled.enabledCapabilities).toEqual([
      {
        capabilityId: "work_items",
        resourceType: "work_item",
        direction: "observe",
        selectedFields: []
      },
      {
        capabilityId: "selected_work_item_sync",
        resourceType: "work_item",
        direction: "capture_link",
        selectedFields: []
      }
    ]);
    expect(
      plan({
        confirmed: confirmedPolicy([]),
        requestedIntent: compiled,
        grantedScopes: [readScope, writeScope]
      })
    ).toMatchObject({
      outcome: "blocked",
      candidateIntent: null,
      issues: [{ reasonCode: "direction_unsupported", selectionIndex: 1 }]
    });
  });

  it("canonicalizes synchronization fields and preserves permission plus confirmation gates", () => {
    const compiled = compileIntegrationProviderPolicyPresetIntent({
      manifest: policyFixtureManifest,
      presetId: "keep_selected_fields_in_sync",
      targets: [
        {
          observeCapabilityId: "work_items",
          captureLinkCapabilityId: "work_items",
          synchronizationCapabilityId: "selected_work_item_sync",
          resourceType: "work_item",
          selectedFields: ["task.planning", "task.lifecycle"]
        }
      ]
    });
    const synchronizationSelection: IntegrationProviderCapabilitySelection = {
      capabilityId: "selected_work_item_sync",
      resourceType: "work_item",
      direction: "keep_selected_fields_in_sync",
      selectedFields: ["task.lifecycle", "task.planning"]
    };

    expect(compiled.enabledCapabilities).toEqual([
      {
        capabilityId: "work_items",
        resourceType: "work_item",
        direction: "observe",
        selectedFields: []
      },
      {
        capabilityId: "work_items",
        resourceType: "work_item",
        direction: "capture_link",
        selectedFields: []
      },
      synchronizationSelection
    ]);
    expect(
      plan({
        confirmed: confirmedPolicy([]),
        requestedIntent: compiled,
        grantedScopes: [readScope]
      })
    ).toMatchObject({
      outcome: "permission_required",
      missingScopes: [writeScope],
      requiredConfirmations: [synchronizationSelection]
    });
    expect(
      plan({
        confirmed: confirmedPolicy([]),
        requestedIntent: compiled,
        grantedScopes: [writeScope, readScope]
      })
    ).toMatchObject({
      outcome: "confirmation_required",
      missingScopes: [],
      requiredConfirmations: [synchronizationSelection]
    });
    expect(
      plan({
        confirmed: confirmedPolicy([]),
        requestedIntent: compiled,
        grantedScopes: [writeScope, readScope],
        trustedConfirmationReceipts: [confirmationReceipt(synchronizationSelection)]
      })
    ).toMatchObject({ outcome: "ready", candidateIntent: compiled });
    expectDeepFrozenIntent(compiled);
  });

  it("rejects malformed and duplicate preset requests with static content-free errors", () => {
    const privateValue = "private_message_body";
    const duplicateLinkTarget = {
      capabilityId: "available_work",
      resourceType: "issue"
    } as const;
    const cases: unknown[] = [
      privateValue,
      null,
      { manifest: githubProviderManifestV1, presetId: "off", targets: [] },
      {
        manifest: githubProviderManifestV1,
        presetId: "link_only",
        targets: [duplicateLinkTarget, duplicateLinkTarget]
      },
      {
        manifest: policyFixtureManifest,
        presetId: "keep_selected_fields_in_sync",
        targets: [
          {
            observeCapabilityId: "work_items",
            captureLinkCapabilityId: "work_items",
            synchronizationCapabilityId: "selected_work_item_sync",
            resourceType: "work_item",
            selectedFields: []
          }
        ]
      },
      {
        manifest: policyFixtureManifest,
        presetId: "keep_selected_fields_in_sync",
        targets: [
          {
            observeCapabilityId: "work_items",
            captureLinkCapabilityId: "work_items",
            synchronizationCapabilityId: "selected_work_item_sync",
            resourceType: "work_item",
            selectedFields: [privateValue, privateValue]
          }
        ]
      }
    ];

    for (const testCase of cases) {
      let caught: unknown;
      try {
        compileIntegrationProviderPolicyPresetIntent(testCase as never);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(IntegrationProviderPolicyPlanningError);
      expect(caught).toMatchObject({ code: "invalid_request" });
      expect(String(caught)).toBe(
        "IntegrationProviderPolicyPlanningError: Integration provider policy planning failed."
      );
      expect(String(caught)).not.toContain(privateValue);
    }
  });
});
