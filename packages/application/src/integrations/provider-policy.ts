import { createHash } from "node:crypto";

import { z } from "zod";

import {
  assertIntegrationProviderPolicy,
  integrationDirections,
  integrationProviderManifestSchema,
  integrationProviderPolicySchema,
  type IntegrationDirection,
  type IntegrationProviderCapabilitySelection,
  type ReadonlyIntegrationProviderManifest
} from "./provider-manifest";

export const integrationProviderPolicyReasonCodes = [
  "provider_manifest_mismatch",
  "capability_unknown",
  "resource_type_unsupported",
  "direction_unsupported",
  "selected_fields_required",
  "selected_fields_not_allowed",
  "selected_field_unsupported",
  "duplicate_selected_field",
  "duplicate_capability_direction",
  "granted_scope_undeclared",
  "confirmation_context_mismatch",
  "additional_permission_required",
  "preview_confirmation_required",
  "authorization_cancelled",
  "authorization_denied",
  "authorization_unavailable",
  "authorization_state_expired",
  "authorization_grant_incomplete",
  "authorization_context_mismatch",
  "confirmed_policy_changed"
] as const;

export type IntegrationProviderPolicyReasonCode =
  (typeof integrationProviderPolicyReasonCodes)[number];

export const integrationProviderPolicyPlanningErrorCodes = [
  "invalid_manifest",
  "invalid_request",
  "invalid_confirmed_policy",
  "confirmed_manifest_mismatch",
  "safe_default_target_unavailable",
  "candidate_policy_invalid"
] as const;

export type IntegrationProviderPolicyPlanningErrorCode =
  (typeof integrationProviderPolicyPlanningErrorCodes)[number];

export class IntegrationProviderPolicyPlanningError extends Error {
  readonly code: IntegrationProviderPolicyPlanningErrorCode;

  constructor(code: IntegrationProviderPolicyPlanningErrorCode) {
    super("Integration provider policy planning failed.");
    this.name = "IntegrationProviderPolicyPlanningError";
    this.code = code;
  }
}

export const integrationProviderActivePolicyErrorCodes = [
  "invalid_manifest",
  "invalid_request",
  "invalid_confirmed_policy",
  "confirmed_manifest_mismatch",
  "granted_scope_undeclared"
] as const;

export type IntegrationProviderActivePolicyErrorCode =
  (typeof integrationProviderActivePolicyErrorCodes)[number];

export class IntegrationProviderActivePolicyError extends Error {
  readonly code: IntegrationProviderActivePolicyErrorCode;

  constructor(code: IntegrationProviderActivePolicyErrorCode) {
    super("Integration provider active policy materialization failed.");
    this.name = "IntegrationProviderActivePolicyError";
    this.code = code;
  }
}

export interface IntegrationProviderPolicyTarget {
  readonly capabilityId: string;
  readonly resourceType: string;
}

export const integrationProviderPolicyPresetIds = [
  "off",
  "link_only",
  "bring_into_uredan",
  "keep_selected_fields_in_sync"
] as const;

export type IntegrationProviderPolicyPresetId = (typeof integrationProviderPolicyPresetIds)[number];

export interface IntegrationProviderLinkOnlyPresetTarget {
  readonly capabilityId: string;
  readonly resourceType: string;
}

export interface IntegrationProviderBringIntoUredanPresetTarget {
  readonly observeCapabilityId: string;
  readonly captureLinkCapabilityId: string;
  readonly resourceType: string;
}

export interface IntegrationProviderSelectedFieldsSyncPresetTarget extends IntegrationProviderBringIntoUredanPresetTarget {
  readonly synchronizationCapabilityId: string;
  readonly selectedFields: readonly string[];
}

export type IntegrationProviderPolicyPresetInput =
  | {
      readonly manifest: ReadonlyIntegrationProviderManifest;
      readonly presetId: "off";
    }
  | {
      readonly manifest: ReadonlyIntegrationProviderManifest;
      readonly presetId: "link_only";
      readonly targets: readonly IntegrationProviderLinkOnlyPresetTarget[];
    }
  | {
      readonly manifest: ReadonlyIntegrationProviderManifest;
      readonly presetId: "bring_into_uredan";
      readonly targets: readonly IntegrationProviderBringIntoUredanPresetTarget[];
    }
  | {
      readonly manifest: ReadonlyIntegrationProviderManifest;
      readonly presetId: "keep_selected_fields_in_sync";
      readonly targets: readonly IntegrationProviderSelectedFieldsSyncPresetTarget[];
    };

export interface IntegrationProviderPolicyIntent {
  readonly provider: string;
  readonly manifestVersion: number;
  readonly enabledCapabilities: readonly IntegrationProviderCapabilitySelection[];
}

export interface ConfirmedIntegrationProviderPolicy {
  /** Application-owned opaque binding for one owner/connection/resource policy scope. */
  readonly policyScopeId: string;
  /** Persistence-owned optimistic concurrency version. */
  readonly version: number;
  readonly intent: IntegrationProviderPolicyIntent;
}

const trustedActivePolicyBrand: unique symbol = Symbol("uredan.integration-provider-active-policy");

interface TrustedIntegrationProviderActivePolicy {
  readonly [trustedActivePolicyBrand]: true;
}

/**
 * The only provider-adapter-facing policy representation. It is issued in process after
 * manifest, confirmed-state, and current-permission validation and cannot be reconstructed
 * from serialized data.
 */
export interface ActiveIntegrationProviderPolicy extends TrustedIntegrationProviderActivePolicy {
  readonly policyScopeId: string;
  readonly confirmedVersion: number;
  readonly provider: string;
  readonly manifestVersion: number;
  readonly enabledCapabilities: readonly IntegrationProviderCapabilitySelection[];
}

export interface IntegrationProviderActivePolicyBlockedSelection {
  readonly reasonCode: "additional_permission_required";
  /** Index in the canonical, manifest-first confirmed selection order. */
  readonly selectionIndex: number;
}

type NonEmptyIntegrationProviderActivePolicyBlockedSelections = readonly [
  IntegrationProviderActivePolicyBlockedSelection,
  ...IntegrationProviderActivePolicyBlockedSelection[]
];

export type IntegrationProviderActivePolicyMaterialization =
  | {
      readonly outcome: "off";
      readonly activePolicy: null;
      readonly blockedSelections: readonly [];
    }
  | {
      readonly outcome: "unavailable";
      readonly activePolicy: null;
      readonly blockedSelections: NonEmptyIntegrationProviderActivePolicyBlockedSelections;
    }
  | {
      readonly outcome: "active";
      readonly activePolicy: ActiveIntegrationProviderPolicy;
      readonly blockedSelections: readonly [];
    }
  | {
      readonly outcome: "degraded";
      readonly activePolicy: ActiveIntegrationProviderPolicy;
      readonly blockedSelections: NonEmptyIntegrationProviderActivePolicyBlockedSelections;
    };

export interface TrustedIntegrationProviderPolicyConfirmationReceipt {
  /** Opaque ID issued by the trusted server-side preview capability. */
  readonly receiptId: string;
  readonly transitionId: string;
  readonly policyScopeId: string;
  readonly basedOnConfirmedVersion: number;
  readonly previewRevision: number;
  readonly previewDigest: string;
  readonly selection: IntegrationProviderCapabilitySelection;
}

export interface IntegrationProviderCapabilityMatrixEntry {
  readonly capabilityId: string;
  readonly resourceType: string;
  readonly direction: IntegrationDirection;
  readonly permissionStatus: "satisfied" | "permission_required" | "unsupported";
  readonly reasonCode: "additional_permission_required" | "direction_unsupported" | null;
  readonly confirmation: "not_required" | "explicit_action" | "preview_and_confirm" | null;
  readonly providerAccess: "read_only" | "provider_write" | null;
  readonly disableBehavior: "stop_future_work" | null;
  readonly minimumScopes: readonly string[];
  readonly escalatedScopes: readonly string[];
  readonly requiredScopes: readonly string[];
  readonly missingScopes: readonly string[];
  readonly fields: readonly {
    readonly field: string;
    readonly authority: "provider" | "uredan";
  }[];
}

export interface IntegrationProviderCapabilityState {
  readonly selection: IntegrationProviderCapabilitySelection;
  readonly permissionStatus: "satisfied" | "permission_required";
  readonly confirmationStatus: "not_required" | "confirmed" | "confirmation_required";
  readonly requiredScopes: readonly string[];
  readonly missingScopes: readonly string[];
}

export interface IntegrationProviderPolicyIssue {
  readonly reasonCode: Exclude<
    IntegrationProviderPolicyReasonCode,
    | "additional_permission_required"
    | "preview_confirmation_required"
    | "authorization_cancelled"
    | "authorization_denied"
    | "authorization_unavailable"
    | "authorization_state_expired"
    | "authorization_grant_incomplete"
    | "authorization_context_mismatch"
    | "confirmed_policy_changed"
  >;
  /** Correlates an issue without echoing an untrusted identifier or provider value. */
  readonly selectionIndex: number | null;
}

export interface IntegrationProviderPolicyAuthorizationContext {
  readonly transitionId: string;
  readonly policyScopeId: string;
  readonly provider: string;
  readonly manifestVersion: number;
  readonly basedOnConfirmedVersion: number;
  readonly confirmedIntentDigest: string;
  readonly requestedIntentDigest: string;
  readonly requestedIntent: IntegrationProviderPolicyIntent;
  readonly trustedConfirmationReceipts: readonly TrustedIntegrationProviderPolicyConfirmationReceipt[];
  readonly grantedScopesBeforeAuthorization: readonly string[];
  readonly missingScopes: readonly string[];
}

const trustedPolicyCommitSourceBrand: unique symbol = Symbol(
  "uredan.integration-provider-policy-commit-source"
);
const trustedPolicyCommitSources = new WeakMap<object, string>();
const trustedActivePolicies = new WeakMap<object, string>();

interface TrustedIntegrationProviderPolicyCommitSource {
  readonly [trustedPolicyCommitSourceBrand]: true;
}

interface IntegrationProviderPolicyPlanBase {
  readonly transitionId: string;
  readonly basedOnConfirmedVersion: number;
  readonly confirmed: ConfirmedIntegrationProviderPolicy;
  /** Only directions whose declared permissions are satisfied; runtime gates still apply. */
  readonly currentPermissionSatisfiedIntent: IntegrationProviderPolicyIntent;
  readonly requestedIntent: IntegrationProviderPolicyIntent;
  readonly requiredScopes: readonly string[];
  readonly missingScopes: readonly string[];
  readonly capabilityStates: readonly IntegrationProviderCapabilityState[];
  readonly requiredConfirmations: readonly IntegrationProviderCapabilitySelection[];
}

export type IntegrationProviderPolicyChangePlan =
  | (IntegrationProviderPolicyPlanBase &
      TrustedIntegrationProviderPolicyCommitSource & {
        readonly outcome: "ready";
        readonly candidateIntent: IntegrationProviderPolicyIntent;
        readonly missingScopes: readonly [];
        readonly requiredConfirmations: readonly [];
      })
  | (IntegrationProviderPolicyPlanBase & {
      readonly outcome: "permission_required";
      readonly reasonCode: "additional_permission_required";
      readonly candidateIntent: null;
      /** Keep this exact, frozen context server-side across provider authorization. */
      readonly authorizationContext: IntegrationProviderPolicyAuthorizationContext;
    })
  | (IntegrationProviderPolicyPlanBase & {
      readonly outcome: "confirmation_required";
      readonly reasonCode: "preview_confirmation_required";
      readonly candidateIntent: null;
      readonly missingScopes: readonly [];
    })
  | {
      readonly outcome: "blocked";
      readonly transitionId: string;
      readonly basedOnConfirmedVersion: number;
      readonly confirmed: ConfirmedIntegrationProviderPolicy;
      readonly currentPermissionSatisfiedIntent: IntegrationProviderPolicyIntent;
      readonly candidateIntent: null;
      readonly issues: readonly IntegrationProviderPolicyIssue[];
    };

export type IntegrationProviderAuthorizationOutcome =
  | {
      readonly kind: "granted";
      readonly transitionId: string;
      readonly policyScopeId: string;
      readonly grantedScopes: readonly string[];
    }
  | {
      readonly kind: "cancelled";
      readonly transitionId: string;
      readonly policyScopeId: string;
    }
  | {
      readonly kind: "failed";
      readonly transitionId: string;
      readonly policyScopeId: string;
      readonly reasonCode:
        "authorization_denied" | "authorization_unavailable" | "authorization_state_expired";
    };

interface IntegrationProviderPolicySettlementBase {
  readonly confirmed: ConfirmedIntegrationProviderPolicy;
  readonly currentPermissionSatisfiedIntent: IntegrationProviderPolicyIntent;
  readonly candidateIntent: IntegrationProviderPolicyIntent | null;
}

export type IntegrationProviderPolicySettlement =
  | (IntegrationProviderPolicySettlementBase &
      TrustedIntegrationProviderPolicyCommitSource & {
        readonly outcome: "ready_to_commit";
        readonly expectedConfirmedVersion: number;
        readonly candidateIntent: IntegrationProviderPolicyIntent;
      })
  | (IntegrationProviderPolicySettlementBase & {
      readonly outcome: "confirmation_required";
      readonly reasonCode: "preview_confirmation_required";
      readonly candidateIntent: null;
      readonly transitionId: string;
      readonly requestedIntent: IntegrationProviderPolicyIntent;
      readonly requiredConfirmations: readonly IntegrationProviderCapabilitySelection[];
    })
  | (IntegrationProviderPolicySettlementBase & {
      readonly outcome: "unchanged";
      readonly reasonCode:
        | "authorization_cancelled"
        | "authorization_denied"
        | "authorization_unavailable"
        | "authorization_state_expired"
        | "authorization_grant_incomplete"
        | "authorization_context_mismatch"
        | "confirmed_policy_changed";
      readonly candidateIntent: null;
    });

function deepFreeze<Value>(value: Value): Value {
  if (value !== null && typeof value === "object") {
    for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}

function manifestDigest(manifest: ReadonlyIntegrationProviderManifest): string {
  return createHash("sha256").update(JSON.stringify(manifest)).digest("hex");
}

function markTrustedPolicyCommitSource<Value extends object>(
  value: Value,
  manifest: ReadonlyIntegrationProviderManifest
): Value & TrustedIntegrationProviderPolicyCommitSource {
  Object.defineProperty(value, trustedPolicyCommitSourceBrand, {
    value: true,
    configurable: false,
    enumerable: false,
    writable: false
  });
  trustedPolicyCommitSources.set(value, manifestDigest(manifest));
  return deepFreeze(value) as Value & TrustedIntegrationProviderPolicyCommitSource;
}

function markTrustedActivePolicy<Value extends object>(
  value: Value,
  manifest: ReadonlyIntegrationProviderManifest
): Value & TrustedIntegrationProviderActivePolicy {
  Object.defineProperty(value, trustedActivePolicyBrand, {
    value: true,
    configurable: false,
    enumerable: false,
    writable: false
  });
  trustedActivePolicies.set(value, manifestDigest(manifest));
  return deepFreeze(value) as Value & TrustedIntegrationProviderActivePolicy;
}

/** @internal Commit adapters require the exact planner-issued object and immutable manifest. */
export function isTrustedIntegrationProviderPolicyCommitSource(
  input: unknown,
  manifest: ReadonlyIntegrationProviderManifest
): boolean {
  return (
    typeof input === "object" &&
    input !== null &&
    trustedPolicyCommitSources.get(input) === manifestDigest(manifest)
  );
}

/** @internal Provider adapters require the exact materializer-issued object and manifest. */
export function isTrustedIntegrationProviderActivePolicy(
  input: unknown,
  manifest: ReadonlyIntegrationProviderManifest
): input is ActiveIntegrationProviderPolicy {
  return (
    typeof input === "object" &&
    input !== null &&
    trustedActivePolicies.get(input) === manifestDigest(manifest)
  );
}

const opaquePolicyIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/);
const digestSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const targetSchema = z
  .object({
    capabilityId: z.string().min(1).max(100),
    resourceType: z.string().min(1).max(100)
  })
  .strict();
const relaxedSelectionSchema = z
  .object({
    capabilityId: z.string().min(1).max(100),
    resourceType: z.string().min(1).max(100),
    direction: z.enum(integrationDirections),
    selectedFields: z.array(z.string().min(1).max(120)).max(100).optional().default([])
  })
  .strict();
const policyIntentSchema = z
  .object({
    provider: z.string().min(1).max(100),
    manifestVersion: z.number().int().positive(),
    enabledCapabilities: z.array(relaxedSelectionSchema).max(100)
  })
  .strict();
const confirmedPolicySchema = z
  .object({
    policyScopeId: opaquePolicyIdSchema,
    version: z.number().int().nonnegative(),
    intent: policyIntentSchema
  })
  .strict();
const activePolicyInputSchema = z
  .object({
    manifest: z.unknown(),
    confirmed: z.unknown(),
    grantedScopes: z.unknown()
  })
  .strict();
const confirmationReceiptSchema = z
  .object({
    receiptId: opaquePolicyIdSchema,
    transitionId: opaquePolicyIdSchema,
    policyScopeId: opaquePolicyIdSchema,
    basedOnConfirmedVersion: z.number().int().nonnegative(),
    previewRevision: z.number().int().positive(),
    previewDigest: digestSchema,
    selection: relaxedSelectionSchema
  })
  .strict();
const authorizationContextSchema = z
  .object({
    transitionId: opaquePolicyIdSchema,
    policyScopeId: opaquePolicyIdSchema,
    provider: z.string().min(1).max(100),
    manifestVersion: z.number().int().positive(),
    basedOnConfirmedVersion: z.number().int().nonnegative(),
    confirmedIntentDigest: digestSchema,
    requestedIntentDigest: digestSchema,
    requestedIntent: policyIntentSchema,
    trustedConfirmationReceipts: z.array(confirmationReceiptSchema).max(100),
    grantedScopesBeforeAuthorization: z.array(z.string()).max(50),
    missingScopes: z.array(z.string()).min(1).max(50)
  })
  .strict();
const authorizationOutcomeSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("granted"),
      transitionId: opaquePolicyIdSchema,
      policyScopeId: opaquePolicyIdSchema,
      grantedScopes: z.array(z.string()).max(50)
    })
    .strict(),
  z
    .object({
      kind: z.literal("cancelled"),
      transitionId: opaquePolicyIdSchema,
      policyScopeId: opaquePolicyIdSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("failed"),
      transitionId: opaquePolicyIdSchema,
      policyScopeId: opaquePolicyIdSchema,
      reasonCode: z.enum([
        "authorization_denied",
        "authorization_unavailable",
        "authorization_state_expired"
      ])
    })
    .strict()
]);
const matrixInputSchema = z
  .object({
    manifest: integrationProviderManifestSchema,
    grantedScopes: z.unknown()
  })
  .strict();
const safeDefaultInputSchema = z
  .object({
    manifest: integrationProviderManifestSchema,
    targets: z.array(targetSchema).max(100)
  })
  .strict();
const presetCapabilityIdSchema = z.string().min(1).max(100);
const presetResourceTypeSchema = z.string().min(1).max(100);
const presetSelectedFieldsSchema = z
  .array(z.string().min(1).max(120))
  .min(1)
  .max(100)
  .superRefine((fields, context) => {
    if (new Set(fields).size !== fields.length) {
      context.addIssue({ code: "custom", message: "Selected fields must be unique." });
    }
  });
const linkOnlyPresetTargetSchema = z
  .object({
    capabilityId: presetCapabilityIdSchema,
    resourceType: presetResourceTypeSchema
  })
  .strict();
const bringIntoUredanPresetTargetSchema = z
  .object({
    observeCapabilityId: presetCapabilityIdSchema,
    captureLinkCapabilityId: presetCapabilityIdSchema,
    resourceType: presetResourceTypeSchema
  })
  .strict();
const selectedFieldsSyncPresetTargetSchema = bringIntoUredanPresetTargetSchema
  .extend({
    synchronizationCapabilityId: presetCapabilityIdSchema,
    selectedFields: presetSelectedFieldsSchema
  })
  .strict();
const policyPresetInputSchema = z.discriminatedUnion("presetId", [
  z
    .object({
      manifest: integrationProviderManifestSchema,
      presetId: z.literal("off")
    })
    .strict(),
  z
    .object({
      manifest: integrationProviderManifestSchema,
      presetId: z.literal("link_only"),
      targets: z.array(linkOnlyPresetTargetSchema).min(1).max(100)
    })
    .strict(),
  z
    .object({
      manifest: integrationProviderManifestSchema,
      presetId: z.literal("bring_into_uredan"),
      targets: z.array(bringIntoUredanPresetTargetSchema).min(1).max(50)
    })
    .strict(),
  z
    .object({
      manifest: integrationProviderManifestSchema,
      presetId: z.literal("keep_selected_fields_in_sync"),
      targets: z.array(selectedFieldsSyncPresetTargetSchema).min(1).max(33)
    })
    .strict()
]);
const planInputSchema = z
  .object({
    manifest: integrationProviderManifestSchema,
    confirmed: confirmedPolicySchema,
    grantedScopes: z.unknown(),
    requestedIntent: policyIntentSchema,
    transitionId: opaquePolicyIdSchema,
    trustedConfirmationReceipts: z.array(confirmationReceiptSchema).max(100)
  })
  .strict();
const settlementInputSchema = z
  .object({
    manifest: integrationProviderManifestSchema,
    pendingAuthorization: authorizationContextSchema,
    currentConfirmed: confirmedPolicySchema,
    currentGrantedScopes: z.unknown(),
    authorization: authorizationOutcomeSchema
  })
  .strict();

function invalidRequest(): never {
  throw new IntegrationProviderPolicyPlanningError("invalid_request");
}

function uniqueInOrder(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function allDeclaredScopes(manifest: ReadonlyIntegrationProviderManifest): string[] {
  return uniqueInOrder(
    manifest.capabilities.flatMap(({ directions }) =>
      integrationDirections.flatMap((direction) => {
        const support = directions[direction];
        return support.support === "supported"
          ? [...support.minimumScopes, ...support.escalatedScopes]
          : [];
      })
    )
  );
}

function canonicalizeGrantedScopes(
  manifest: ReadonlyIntegrationProviderManifest,
  scopes: readonly string[]
): string[] {
  const order = new Map(allDeclaredScopes(manifest).map((scope, index) => [scope, index] as const));
  return [...scopes].sort((left, right) => {
    const orderDelta = (order.get(left) ?? 1_000) - (order.get(right) ?? 1_000);
    return orderDelta === 0 ? left.localeCompare(right) : orderDelta;
  });
}

function parseGrantedScopes(
  manifest: ReadonlyIntegrationProviderManifest,
  input: unknown
): { grantedScopes: string[]; declaredGrantedScopes: string[]; undeclared: boolean } {
  const result = integrationProviderPolicySchema.safeParse({
    provider: manifest.provider,
    manifestVersion: manifest.manifestVersion,
    grantedScopes: input,
    enabledCapabilities: []
  });
  if (!result.success) return invalidRequest();
  const declared = new Set(allDeclaredScopes(manifest));
  const grantedScopes = canonicalizeGrantedScopes(manifest, result.data.grantedScopes);
  return {
    grantedScopes,
    declaredGrantedScopes: grantedScopes.filter((scope) => declared.has(scope)),
    undeclared: grantedScopes.some((scope) => !declared.has(scope))
  };
}

function selectionKey(selection: IntegrationProviderCapabilitySelection): string {
  return `${selection.capabilityId}\u0000${selection.resourceType}\u0000${selection.direction}`;
}

function selectionFingerprint(selection: IntegrationProviderCapabilitySelection): string {
  return `${selectionKey(selection)}\u0000${selection.selectedFields.join("\u0000")}`;
}

function canonicalizeSelections(
  manifest: ReadonlyIntegrationProviderManifest,
  selections: readonly IntegrationProviderCapabilitySelection[]
): IntegrationProviderCapabilitySelection[] {
  const capabilityOrder = new Map(
    manifest.capabilities.map(({ id }, index) => [id, index] as const)
  );
  const resourceOrder = new Map(
    manifest.capabilities.flatMap(({ id, resourceTypes }) =>
      resourceTypes.map((resourceType, index) => [`${id}\u0000${resourceType}`, index] as const)
    )
  );
  const directionOrder = new Map(
    integrationDirections.map((direction, index) => [direction, index] as const)
  );

  return selections
    .map((selection) => {
      const capability = manifest.capabilities.find(({ id }) => id === selection.capabilityId);
      const fieldOrder = new Map(
        capability?.fields.map(({ field }, index) => [field, index] as const) ?? []
      );
      return {
        ...selection,
        selectedFields: [...selection.selectedFields].sort((left, right) => {
          const orderDelta = (fieldOrder.get(left) ?? 1_000) - (fieldOrder.get(right) ?? 1_000);
          return orderDelta === 0 ? left.localeCompare(right) : orderDelta;
        })
      };
    })
    .sort((left, right) => {
      const capabilityDelta =
        (capabilityOrder.get(left.capabilityId) ?? 1_000) -
        (capabilityOrder.get(right.capabilityId) ?? 1_000);
      if (capabilityDelta !== 0) return capabilityDelta;
      const capabilityIdDelta = left.capabilityId.localeCompare(right.capabilityId);
      if (capabilityIdDelta !== 0) return capabilityIdDelta;
      const resourceDelta =
        (resourceOrder.get(`${left.capabilityId}\u0000${left.resourceType}`) ?? 1_000) -
        (resourceOrder.get(`${right.capabilityId}\u0000${right.resourceType}`) ?? 1_000);
      if (resourceDelta !== 0) return resourceDelta;
      const resourceTypeDelta = left.resourceType.localeCompare(right.resourceType);
      if (resourceTypeDelta !== 0) return resourceTypeDelta;
      return (
        (directionOrder.get(left.direction) ?? 1_000) -
        (directionOrder.get(right.direction) ?? 1_000)
      );
    });
}

function canonicalizeIntent(
  manifest: ReadonlyIntegrationProviderManifest,
  intent: IntegrationProviderPolicyIntent
): IntegrationProviderPolicyIntent {
  return {
    provider: intent.provider,
    manifestVersion: intent.manifestVersion,
    enabledCapabilities: canonicalizeSelections(manifest, intent.enabledCapabilities)
  };
}

/** @internal Shared with the deterministic confirmed-policy state reducer. */
export function canonicalizeIntegrationProviderPolicyIntent(
  manifest: ReadonlyIntegrationProviderManifest,
  intent: IntegrationProviderPolicyIntent
): IntegrationProviderPolicyIntent {
  return canonicalizeIntent(manifest, intent);
}

function intentDigest(
  manifest: ReadonlyIntegrationProviderManifest,
  intent: IntegrationProviderPolicyIntent
): string {
  return `sha256:${createHash("sha256")
    .update(JSON.stringify(canonicalizeIntent(manifest, intent)))
    .digest("hex")}`;
}

function policyIssue(
  reasonCode: IntegrationProviderPolicyIssue["reasonCode"],
  selectionIndex: number | null
): IntegrationProviderPolicyIssue {
  return { reasonCode, selectionIndex };
}

function selectionState(
  manifest: ReadonlyIntegrationProviderManifest,
  grantedScopes: ReadonlySet<string>,
  selection: IntegrationProviderCapabilitySelection,
  selectionIndex: number
):
  | {
      state: Omit<IntegrationProviderCapabilityState, "confirmationStatus">;
      confirmation: "not_required" | "explicit_action" | "preview_and_confirm";
      issue: null;
    }
  | { state: null; confirmation: null; issue: IntegrationProviderPolicyIssue } {
  const capability = manifest.capabilities.find(({ id }) => id === selection.capabilityId);
  if (!capability) {
    return {
      state: null,
      confirmation: null,
      issue: policyIssue("capability_unknown", selectionIndex)
    };
  }
  if (!capability.resourceTypes.includes(selection.resourceType)) {
    return {
      state: null,
      confirmation: null,
      issue: policyIssue("resource_type_unsupported", selectionIndex)
    };
  }
  const support = capability.directions[selection.direction];
  if (support.support === "unsupported") {
    return {
      state: null,
      confirmation: null,
      issue: policyIssue("direction_unsupported", selectionIndex)
    };
  }
  if (
    selection.direction === "keep_selected_fields_in_sync" &&
    selection.selectedFields.length === 0
  ) {
    return {
      state: null,
      confirmation: null,
      issue: policyIssue("selected_fields_required", selectionIndex)
    };
  }
  if (
    selection.direction !== "keep_selected_fields_in_sync" &&
    selection.selectedFields.length > 0
  ) {
    return {
      state: null,
      confirmation: null,
      issue: policyIssue("selected_fields_not_allowed", selectionIndex)
    };
  }
  if (new Set(selection.selectedFields).size !== selection.selectedFields.length) {
    return {
      state: null,
      confirmation: null,
      issue: policyIssue("duplicate_selected_field", selectionIndex)
    };
  }
  if (
    selection.selectedFields.some((field) => {
      const declared = capability.fields.find((candidate) => candidate.field === field);
      return !declared?.directions.includes(selection.direction);
    })
  ) {
    return {
      state: null,
      confirmation: null,
      issue: policyIssue("selected_field_unsupported", selectionIndex)
    };
  }
  const requiredScopes = uniqueInOrder([...support.minimumScopes, ...support.escalatedScopes]);
  const missingScopes = requiredScopes.filter((scope) => !grantedScopes.has(scope));
  return {
    state: {
      selection,
      permissionStatus: missingScopes.length === 0 ? "satisfied" : "permission_required",
      requiredScopes,
      missingScopes
    },
    confirmation: support.confirmation,
    issue: null
  };
}

function validateConfirmed(
  manifest: ReadonlyIntegrationProviderManifest,
  confirmed: ConfirmedIntegrationProviderPolicy
): ConfirmedIntegrationProviderPolicy {
  if (
    confirmed.intent.provider !== manifest.provider ||
    confirmed.intent.manifestVersion !== manifest.manifestVersion
  ) {
    throw new IntegrationProviderPolicyPlanningError("confirmed_manifest_mismatch");
  }
  const declaredScopeSet = new Set(allDeclaredScopes(manifest));
  const selectionKeys = confirmed.intent.enabledCapabilities.map(selectionKey);
  if (new Set(selectionKeys).size !== selectionKeys.length) {
    throw new IntegrationProviderPolicyPlanningError("invalid_confirmed_policy");
  }
  const evaluations = confirmed.intent.enabledCapabilities.map((selection, selectionIndex) =>
    selectionState(manifest, declaredScopeSet, selection, selectionIndex)
  );
  if (evaluations.some(({ issue }) => issue !== null)) {
    throw new IntegrationProviderPolicyPlanningError("invalid_confirmed_policy");
  }
  const requiredScopes = uniqueInOrder(
    evaluations.flatMap(({ state }) => state?.requiredScopes ?? [])
  );
  try {
    assertIntegrationProviderPolicy(manifest, {
      provider: confirmed.intent.provider,
      manifestVersion: confirmed.intent.manifestVersion,
      grantedScopes: requiredScopes,
      enabledCapabilities: confirmed.intent.enabledCapabilities
    });
  } catch {
    throw new IntegrationProviderPolicyPlanningError("invalid_confirmed_policy");
  }
  return confirmed;
}

function permissionSatisfiedIntent(
  manifest: ReadonlyIntegrationProviderManifest,
  confirmed: ConfirmedIntegrationProviderPolicy,
  grantedScopes: readonly string[]
): IntegrationProviderPolicyIntent {
  const grants = new Set(grantedScopes);
  const enabledCapabilities = canonicalizeSelections(
    manifest,
    confirmed.intent.enabledCapabilities
  ).filter((selection, selectionIndex) => {
    const result = selectionState(manifest, grants, selection, selectionIndex);
    return result.state?.permissionStatus === "satisfied";
  });
  return {
    provider: manifest.provider,
    manifestVersion: manifest.manifestVersion,
    enabledCapabilities
  };
}

function activePolicyError(code: IntegrationProviderActivePolicyErrorCode): never {
  throw new IntegrationProviderActivePolicyError(code);
}

function requireBlockedSelections(
  blockedSelections: readonly IntegrationProviderActivePolicyBlockedSelection[]
): NonEmptyIntegrationProviderActivePolicyBlockedSelections {
  const [first, ...remaining] = blockedSelections;
  if (!first) return activePolicyError("invalid_confirmed_policy");
  return [first, ...remaining];
}

/**
 * Materializes the exact permission-satisfied subset that provider adapters may execute.
 * Confirmed intent remains unchanged when a current permission is unavailable.
 */
export function materializeIntegrationProviderActivePolicy(input: {
  readonly manifest: ReadonlyIntegrationProviderManifest;
  readonly confirmed: ConfirmedIntegrationProviderPolicy;
  readonly grantedScopes: readonly string[];
}): IntegrationProviderActivePolicyMaterialization;
export function materializeIntegrationProviderActivePolicy(
  input: unknown
): IntegrationProviderActivePolicyMaterialization;
export function materializeIntegrationProviderActivePolicy(
  input: unknown
): IntegrationProviderActivePolicyMaterialization {
  const envelope = activePolicyInputSchema.safeParse(input);
  if (!envelope.success) return activePolicyError("invalid_request");

  const parsedManifest = integrationProviderManifestSchema.safeParse(envelope.data.manifest);
  if (!parsedManifest.success) return activePolicyError("invalid_manifest");
  const manifest = parsedManifest.data;

  const parsedConfirmed = confirmedPolicySchema.safeParse(envelope.data.confirmed);
  if (!parsedConfirmed.success) return activePolicyError("invalid_confirmed_policy");

  let confirmed: ConfirmedIntegrationProviderPolicy;
  try {
    confirmed = validateConfirmed(manifest, parsedConfirmed.data);
  } catch (error) {
    if (
      error instanceof IntegrationProviderPolicyPlanningError &&
      error.code === "confirmed_manifest_mismatch"
    ) {
      return activePolicyError("confirmed_manifest_mismatch");
    }
    return activePolicyError("invalid_confirmed_policy");
  }

  let grants: ReturnType<typeof parseGrantedScopes>;
  try {
    grants = parseGrantedScopes(manifest, envelope.data.grantedScopes);
  } catch {
    return activePolicyError("invalid_request");
  }
  if (grants.undeclared) return activePolicyError("granted_scope_undeclared");

  const canonicalIntent = canonicalizeIntent(manifest, confirmed.intent);
  if (canonicalIntent.enabledCapabilities.length === 0) {
    return deepFreeze({ outcome: "off", activePolicy: null, blockedSelections: [] });
  }

  const grantedScopeSet = new Set(grants.declaredGrantedScopes);
  const permittedSelections: IntegrationProviderCapabilitySelection[] = [];
  const blockedSelections: IntegrationProviderActivePolicyBlockedSelection[] = [];
  for (const [selectionIndex, selection] of canonicalIntent.enabledCapabilities.entries()) {
    const result = selectionState(manifest, grantedScopeSet, selection, selectionIndex);
    if (!result.state || result.issue) return activePolicyError("invalid_confirmed_policy");
    if (result.state.permissionStatus === "permission_required") {
      blockedSelections.push({ reasonCode: "additional_permission_required", selectionIndex });
    } else {
      permittedSelections.push(selection);
    }
  }

  if (permittedSelections.length === 0) {
    return deepFreeze({
      outcome: "unavailable",
      activePolicy: null,
      blockedSelections: requireBlockedSelections(blockedSelections)
    });
  }

  try {
    assertIntegrationProviderPolicy(manifest, {
      provider: manifest.provider,
      manifestVersion: manifest.manifestVersion,
      grantedScopes: grants.declaredGrantedScopes,
      enabledCapabilities: permittedSelections
    });
  } catch {
    return activePolicyError("invalid_confirmed_policy");
  }

  const activePolicy = markTrustedActivePolicy(
    {
      policyScopeId: confirmed.policyScopeId,
      confirmedVersion: confirmed.version,
      provider: manifest.provider,
      manifestVersion: manifest.manifestVersion,
      enabledCapabilities: permittedSelections
    },
    manifest
  );
  return deepFreeze(
    blockedSelections.length === 0
      ? { outcome: "active", activePolicy, blockedSelections: [] }
      : {
          outcome: "degraded",
          activePolicy,
          blockedSelections: requireBlockedSelections(blockedSelections)
        }
  );
}

export function describeIntegrationProviderCapabilityMatrix(input: {
  readonly manifest: ReadonlyIntegrationProviderManifest;
  readonly grantedScopes: readonly string[];
}): readonly IntegrationProviderCapabilityMatrixEntry[];
export function describeIntegrationProviderCapabilityMatrix(
  input: unknown
): readonly IntegrationProviderCapabilityMatrixEntry[];
export function describeIntegrationProviderCapabilityMatrix(
  input: unknown
): readonly IntegrationProviderCapabilityMatrixEntry[] {
  const parsed = matrixInputSchema.safeParse(input);
  if (!parsed.success) return invalidRequest();
  const manifest = parsed.data.manifest;
  const grants = parseGrantedScopes(manifest, parsed.data.grantedScopes);
  if (grants.undeclared) return invalidRequest();
  const grantedScopeSet = new Set(grants.grantedScopes);

  return deepFreeze(
    manifest.capabilities.flatMap((capability) =>
      capability.resourceTypes.flatMap((resourceType) =>
        integrationDirections.map((direction): IntegrationProviderCapabilityMatrixEntry => {
          const support = capability.directions[direction];
          const fields = capability.fields
            .filter(({ directions }) => directions.includes(direction))
            .map(({ field, authority }) => ({ field, authority }));
          if (support.support === "unsupported") {
            return {
              capabilityId: capability.id,
              resourceType,
              direction,
              permissionStatus: "unsupported",
              reasonCode: "direction_unsupported",
              confirmation: null,
              providerAccess: null,
              disableBehavior: null,
              minimumScopes: [],
              escalatedScopes: [],
              requiredScopes: [],
              missingScopes: [],
              fields
            };
          }
          const requiredScopes = uniqueInOrder([
            ...support.minimumScopes,
            ...support.escalatedScopes
          ]);
          const missingScopes = requiredScopes.filter((scope) => !grantedScopeSet.has(scope));
          return {
            capabilityId: capability.id,
            resourceType,
            direction,
            permissionStatus: missingScopes.length === 0 ? "satisfied" : "permission_required",
            reasonCode: missingScopes.length === 0 ? null : "additional_permission_required",
            confirmation: support.confirmation,
            providerAccess: support.providerAccess,
            disableBehavior: support.disableBehavior,
            minimumScopes: [...support.minimumScopes],
            escalatedScopes: [...support.escalatedScopes],
            requiredScopes,
            missingScopes,
            fields
          };
        })
      )
    )
  );
}

export function createIntegrationProviderSafeDefaultIntent(input: {
  readonly manifest: ReadonlyIntegrationProviderManifest;
  readonly targets: readonly IntegrationProviderPolicyTarget[];
}): IntegrationProviderPolicyIntent;
export function createIntegrationProviderSafeDefaultIntent(
  input: unknown
): IntegrationProviderPolicyIntent;
export function createIntegrationProviderSafeDefaultIntent(
  input: unknown
): IntegrationProviderPolicyIntent {
  const parsed = safeDefaultInputSchema.safeParse(input);
  if (!parsed.success) return invalidRequest();
  const manifest = parsed.data.manifest;
  const targets = new Set(
    parsed.data.targets.map(
      ({ capabilityId, resourceType }) => `${capabilityId}\u0000${resourceType}`
    )
  );
  for (const target of parsed.data.targets) {
    const capability = manifest.capabilities.find(({ id }) => id === target.capabilityId);
    if (!capability?.resourceTypes.includes(target.resourceType)) {
      throw new IntegrationProviderPolicyPlanningError("safe_default_target_unavailable");
    }
    if (
      capability.directions.observe.support === "unsupported" &&
      capability.directions.capture_link.support === "unsupported"
    ) {
      throw new IntegrationProviderPolicyPlanningError("safe_default_target_unavailable");
    }
  }

  const enabledCapabilities = manifest.capabilities.flatMap((capability) =>
    capability.resourceTypes.flatMap((resourceType) => {
      if (!targets.has(`${capability.id}\u0000${resourceType}`)) return [];
      return (["observe", "capture_link"] as const).flatMap((direction) =>
        capability.directions[direction].support === "supported" &&
        capability.directions[direction].providerAccess === "read_only"
          ? [
              {
                capabilityId: capability.id,
                resourceType,
                direction,
                selectedFields: []
              }
            ]
          : []
      );
    })
  );

  return deepFreeze({
    provider: manifest.provider,
    manifestVersion: manifest.manifestVersion,
    enabledCapabilities
  });
}

/**
 * Compiles a human-readable preset into the one canonical, explicit policy-intent model.
 * Capability support, permissions, and confirmations remain the strict planner's concern;
 * this compiler never removes an unsupported selection or silently weakens a preset.
 */
export function compileIntegrationProviderPolicyPresetIntent(
  input: IntegrationProviderPolicyPresetInput
): IntegrationProviderPolicyIntent;
export function compileIntegrationProviderPolicyPresetIntent(
  input: unknown
): IntegrationProviderPolicyIntent;
export function compileIntegrationProviderPolicyPresetIntent(
  input: unknown
): IntegrationProviderPolicyIntent {
  const parsed = policyPresetInputSchema.safeParse(input);
  if (!parsed.success) return invalidRequest();
  const manifest = parsed.data.manifest;
  const enabledCapabilities: IntegrationProviderCapabilitySelection[] = [];

  switch (parsed.data.presetId) {
    case "off":
      break;
    case "link_only":
      for (const target of parsed.data.targets) {
        enabledCapabilities.push({
          capabilityId: target.capabilityId,
          resourceType: target.resourceType,
          direction: "capture_link",
          selectedFields: []
        });
      }
      break;
    case "bring_into_uredan":
      for (const target of parsed.data.targets) {
        enabledCapabilities.push(
          {
            capabilityId: target.observeCapabilityId,
            resourceType: target.resourceType,
            direction: "observe",
            selectedFields: []
          },
          {
            capabilityId: target.captureLinkCapabilityId,
            resourceType: target.resourceType,
            direction: "capture_link",
            selectedFields: []
          }
        );
      }
      break;
    case "keep_selected_fields_in_sync":
      for (const target of parsed.data.targets) {
        enabledCapabilities.push(
          {
            capabilityId: target.observeCapabilityId,
            resourceType: target.resourceType,
            direction: "observe",
            selectedFields: []
          },
          {
            capabilityId: target.captureLinkCapabilityId,
            resourceType: target.resourceType,
            direction: "capture_link",
            selectedFields: []
          },
          {
            capabilityId: target.synchronizationCapabilityId,
            resourceType: target.resourceType,
            direction: "keep_selected_fields_in_sync",
            selectedFields: [...target.selectedFields]
          }
        );
      }
      break;
  }

  const canonicalSelections = canonicalizeSelections(manifest, enabledCapabilities);
  const selectionKeys = canonicalSelections.map(selectionKey);
  if (new Set(selectionKeys).size !== selectionKeys.length) return invalidRequest();

  return deepFreeze({
    provider: manifest.provider,
    manifestVersion: manifest.manifestVersion,
    enabledCapabilities: canonicalSelections
  });
}

function planBlocked(
  input: {
    transitionId: string;
    confirmed: ConfirmedIntegrationProviderPolicy;
    currentPermissionSatisfiedIntent: IntegrationProviderPolicyIntent;
  },
  issues: readonly IntegrationProviderPolicyIssue[]
): IntegrationProviderPolicyChangePlan {
  return deepFreeze({
    outcome: "blocked",
    transitionId: input.transitionId,
    basedOnConfirmedVersion: input.confirmed.version,
    confirmed: input.confirmed,
    currentPermissionSatisfiedIntent: input.currentPermissionSatisfiedIntent,
    candidateIntent: null,
    issues
  });
}

export function planIntegrationProviderPolicyChange(input: {
  readonly manifest: ReadonlyIntegrationProviderManifest;
  readonly confirmed: ConfirmedIntegrationProviderPolicy;
  readonly grantedScopes: readonly string[];
  readonly requestedIntent: IntegrationProviderPolicyIntent;
  readonly transitionId: string;
  /** Already verified by the trusted server-side preview capability. */
  readonly trustedConfirmationReceipts: readonly TrustedIntegrationProviderPolicyConfirmationReceipt[];
}): IntegrationProviderPolicyChangePlan;
export function planIntegrationProviderPolicyChange(
  input: unknown
): IntegrationProviderPolicyChangePlan;
export function planIntegrationProviderPolicyChange(
  input: unknown
): IntegrationProviderPolicyChangePlan {
  const parsed = planInputSchema.safeParse(input);
  if (!parsed.success) return invalidRequest();
  const manifest = parsed.data.manifest;
  const confirmed = validateConfirmed(manifest, parsed.data.confirmed);
  const intent = parsed.data.requestedIntent;
  const grants = parseGrantedScopes(manifest, parsed.data.grantedScopes);
  const currentPermissionSatisfiedIntent = permissionSatisfiedIntent(
    manifest,
    confirmed,
    grants.declaredGrantedScopes
  );
  const blockedIssues: IntegrationProviderPolicyIssue[] = [];
  if (
    intent.provider !== manifest.provider ||
    intent.manifestVersion !== manifest.manifestVersion
  ) {
    blockedIssues.push(policyIssue("provider_manifest_mismatch", null));
  }
  if (grants.undeclared) blockedIssues.push(policyIssue("granted_scope_undeclared", null));

  const seenSelections = new Map<string, number>();
  for (const [selectionIndex, selection] of intent.enabledCapabilities.entries()) {
    const key = selectionKey(selection);
    if (seenSelections.has(key)) {
      blockedIssues.push(policyIssue("duplicate_capability_direction", selectionIndex));
    } else {
      seenSelections.set(key, selectionIndex);
    }
  }
  const grantedScopeSet = new Set(grants.declaredGrantedScopes);
  const requestedEvaluations = intent.enabledCapabilities.map((selection, selectionIndex) =>
    selectionState(manifest, grantedScopeSet, selection, selectionIndex)
  );
  for (const result of requestedEvaluations) {
    if (result.issue) blockedIssues.push(result.issue);
  }

  const canonicalIntent = canonicalizeIntent(manifest, intent);
  const requestedFingerprints = new Set(
    canonicalIntent.enabledCapabilities.map(selectionFingerprint)
  );
  const receiptFingerprints = new Set<string>();
  for (const receipt of parsed.data.trustedConfirmationReceipts) {
    const canonicalReceiptSelection = canonicalizeSelections(manifest, [receipt.selection])[0];
    if (
      receipt.transitionId !== parsed.data.transitionId ||
      receipt.policyScopeId !== confirmed.policyScopeId ||
      receipt.basedOnConfirmedVersion !== confirmed.version ||
      !canonicalReceiptSelection ||
      !requestedFingerprints.has(selectionFingerprint(canonicalReceiptSelection))
    ) {
      blockedIssues.push(policyIssue("confirmation_context_mismatch", null));
      continue;
    }
    const evaluation = selectionState(manifest, grantedScopeSet, canonicalReceiptSelection, 0);
    if (evaluation.issue || evaluation.confirmation !== "preview_and_confirm") {
      blockedIssues.push(policyIssue("confirmation_context_mismatch", null));
      continue;
    }
    receiptFingerprints.add(selectionFingerprint(canonicalReceiptSelection));
  }
  if (blockedIssues.length > 0) {
    return planBlocked(
      { transitionId: parsed.data.transitionId, confirmed, currentPermissionSatisfiedIntent },
      blockedIssues
    );
  }

  const canonicalEvaluations = canonicalIntent.enabledCapabilities.map(
    (selection, selectionIndex) => {
      const result = selectionState(manifest, grantedScopeSet, selection, selectionIndex);
      if (!result.state || !result.confirmation) {
        throw new IntegrationProviderPolicyPlanningError("candidate_policy_invalid");
      }
      return { ...result, state: result.state };
    }
  );
  const confirmedSelections = new Set(
    canonicalizeSelections(manifest, confirmed.intent.enabledCapabilities).map(selectionFingerprint)
  );
  const requiredConfirmations = canonicalEvaluations.flatMap(({ state, confirmation }) =>
    confirmation === "preview_and_confirm" &&
    !confirmedSelections.has(selectionFingerprint(state.selection)) &&
    !receiptFingerprints.has(selectionFingerprint(state.selection))
      ? [state.selection]
      : []
  );
  const capabilityStates = canonicalEvaluations.map(
    ({ state, confirmation }): IntegrationProviderCapabilityState => ({
      ...state,
      confirmationStatus:
        confirmation !== "preview_and_confirm" ||
        confirmedSelections.has(selectionFingerprint(state.selection))
          ? "not_required"
          : receiptFingerprints.has(selectionFingerprint(state.selection))
            ? "confirmed"
            : "confirmation_required"
    })
  );
  const requiredScopes = uniqueInOrder(
    capabilityStates.flatMap(({ requiredScopes }) => requiredScopes)
  );
  const missingScopes = uniqueInOrder(
    capabilityStates.flatMap(({ missingScopes }) => missingScopes)
  );
  const base = {
    transitionId: parsed.data.transitionId,
    basedOnConfirmedVersion: confirmed.version,
    confirmed,
    currentPermissionSatisfiedIntent,
    requestedIntent: canonicalIntent,
    requiredScopes,
    capabilityStates
  };
  if (missingScopes.length > 0) {
    const authorizationContext: IntegrationProviderPolicyAuthorizationContext = {
      transitionId: parsed.data.transitionId,
      policyScopeId: confirmed.policyScopeId,
      provider: manifest.provider,
      manifestVersion: manifest.manifestVersion,
      basedOnConfirmedVersion: confirmed.version,
      confirmedIntentDigest: intentDigest(manifest, confirmed.intent),
      requestedIntentDigest: intentDigest(manifest, canonicalIntent),
      requestedIntent: canonicalIntent,
      trustedConfirmationReceipts: parsed.data.trustedConfirmationReceipts,
      grantedScopesBeforeAuthorization: grants.declaredGrantedScopes,
      missingScopes
    };
    return deepFreeze({
      ...base,
      outcome: "permission_required",
      reasonCode: "additional_permission_required",
      missingScopes,
      requiredConfirmations,
      candidateIntent: null,
      authorizationContext
    });
  }
  if (requiredConfirmations.length > 0) {
    return deepFreeze({
      ...base,
      outcome: "confirmation_required",
      reasonCode: "preview_confirmation_required",
      missingScopes: [],
      requiredConfirmations,
      candidateIntent: null
    });
  }

  try {
    assertIntegrationProviderPolicy(manifest, {
      provider: manifest.provider,
      manifestVersion: manifest.manifestVersion,
      grantedScopes: grants.grantedScopes,
      enabledCapabilities: canonicalIntent.enabledCapabilities
    });
  } catch {
    throw new IntegrationProviderPolicyPlanningError("candidate_policy_invalid");
  }
  return markTrustedPolicyCommitSource(
    {
      ...base,
      outcome: "ready",
      missingScopes: [],
      requiredConfirmations: [],
      candidateIntent: canonicalIntent
    },
    manifest
  );
}

function confirmedIntentChanged(
  manifest: ReadonlyIntegrationProviderManifest,
  context: IntegrationProviderPolicyAuthorizationContext,
  confirmed: ConfirmedIntegrationProviderPolicy
): boolean {
  return (
    context.policyScopeId !== confirmed.policyScopeId ||
    context.basedOnConfirmedVersion !== confirmed.version ||
    context.confirmedIntentDigest !== intentDigest(manifest, confirmed.intent)
  );
}

function settlementUnchanged(
  reasonCode: Extract<IntegrationProviderPolicySettlement, { outcome: "unchanged" }>["reasonCode"],
  confirmed: ConfirmedIntegrationProviderPolicy,
  currentPermissionSatisfiedIntent: IntegrationProviderPolicyIntent
): IntegrationProviderPolicySettlement {
  return deepFreeze({
    outcome: "unchanged",
    reasonCode,
    confirmed,
    currentPermissionSatisfiedIntent,
    candidateIntent: null
  });
}

export function settleIntegrationProviderPolicyAuthorization(input: {
  readonly manifest: ReadonlyIntegrationProviderManifest;
  readonly pendingAuthorization: IntegrationProviderPolicyAuthorizationContext;
  readonly currentConfirmed: ConfirmedIntegrationProviderPolicy;
  readonly currentGrantedScopes: readonly string[];
  readonly authorization: IntegrationProviderAuthorizationOutcome;
}): IntegrationProviderPolicySettlement;
export function settleIntegrationProviderPolicyAuthorization(
  input: unknown
): IntegrationProviderPolicySettlement;
export function settleIntegrationProviderPolicyAuthorization(
  input: unknown
): IntegrationProviderPolicySettlement {
  const parsed = settlementInputSchema.safeParse(input);
  if (!parsed.success) return invalidRequest();
  const manifest = parsed.data.manifest;
  const context = parsed.data.pendingAuthorization;
  const currentConfirmed = validateConfirmed(manifest, parsed.data.currentConfirmed);
  const currentGrants = parseGrantedScopes(manifest, parsed.data.currentGrantedScopes);
  const currentPermissionSatisfiedIntent = permissionSatisfiedIntent(
    manifest,
    currentConfirmed,
    currentGrants.declaredGrantedScopes
  );
  if (
    context.provider !== manifest.provider ||
    context.manifestVersion !== manifest.manifestVersion ||
    context.requestedIntentDigest !== intentDigest(manifest, context.requestedIntent) ||
    context.missingScopes.length === 0
  ) {
    return invalidRequest();
  }
  if (confirmedIntentChanged(manifest, context, currentConfirmed)) {
    return settlementUnchanged(
      "confirmed_policy_changed",
      currentConfirmed,
      currentPermissionSatisfiedIntent
    );
  }
  const reconstructed = planIntegrationProviderPolicyChange({
    manifest,
    confirmed: currentConfirmed,
    grantedScopes: context.grantedScopesBeforeAuthorization,
    requestedIntent: context.requestedIntent,
    transitionId: context.transitionId,
    trustedConfirmationReceipts: context.trustedConfirmationReceipts
  });
  if (
    reconstructed.outcome !== "permission_required" ||
    JSON.stringify(reconstructed.authorizationContext) !== JSON.stringify(context)
  ) {
    return invalidRequest();
  }
  if (
    parsed.data.authorization.transitionId !== context.transitionId ||
    parsed.data.authorization.policyScopeId !== context.policyScopeId
  ) {
    return settlementUnchanged(
      "authorization_context_mismatch",
      currentConfirmed,
      currentPermissionSatisfiedIntent
    );
  }
  if (parsed.data.authorization.kind === "cancelled") {
    return settlementUnchanged(
      "authorization_cancelled",
      currentConfirmed,
      currentPermissionSatisfiedIntent
    );
  }
  if (parsed.data.authorization.kind === "failed") {
    return settlementUnchanged(
      parsed.data.authorization.reasonCode,
      currentConfirmed,
      currentPermissionSatisfiedIntent
    );
  }

  const authorizationGrants = parseGrantedScopes(manifest, parsed.data.authorization.grantedScopes);
  if (
    authorizationGrants.undeclared ||
    currentGrants.undeclared ||
    JSON.stringify(authorizationGrants.declaredGrantedScopes) !==
      JSON.stringify(currentGrants.declaredGrantedScopes)
  ) {
    return settlementUnchanged(
      "authorization_grant_incomplete",
      currentConfirmed,
      currentPermissionSatisfiedIntent
    );
  }

  const replanned = planIntegrationProviderPolicyChange({
    manifest,
    confirmed: currentConfirmed,
    grantedScopes: currentGrants.declaredGrantedScopes,
    requestedIntent: context.requestedIntent,
    transitionId: context.transitionId,
    trustedConfirmationReceipts: context.trustedConfirmationReceipts
  });
  if (replanned.outcome === "ready") {
    return markTrustedPolicyCommitSource(
      {
        outcome: "ready_to_commit",
        expectedConfirmedVersion: currentConfirmed.version,
        confirmed: currentConfirmed,
        currentPermissionSatisfiedIntent: replanned.currentPermissionSatisfiedIntent,
        candidateIntent: replanned.candidateIntent
      },
      manifest
    );
  }
  if (replanned.outcome === "confirmation_required") {
    return deepFreeze({
      outcome: "confirmation_required",
      reasonCode: "preview_confirmation_required",
      confirmed: currentConfirmed,
      currentPermissionSatisfiedIntent: replanned.currentPermissionSatisfiedIntent,
      candidateIntent: null,
      transitionId: context.transitionId,
      requestedIntent: replanned.requestedIntent,
      requiredConfirmations: replanned.requiredConfirmations
    });
  }
  return settlementUnchanged(
    "authorization_grant_incomplete",
    currentConfirmed,
    replanned.currentPermissionSatisfiedIntent
  );
}
