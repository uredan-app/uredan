import { z } from "zod";

import {
  assertIntegrationProviderPolicy,
  integrationProviderManifestSchema,
  integrationProviderPolicySchema,
  type ReadonlyIntegrationProviderManifest
} from "./provider-manifest";
import {
  canonicalizeIntegrationProviderPolicyIntent,
  isTrustedIntegrationProviderPolicyCommitSource,
  type ConfirmedIntegrationProviderPolicy,
  type IntegrationProviderPolicyChangePlan,
  type IntegrationProviderPolicyIntent,
  type IntegrationProviderPolicySettlement
} from "./provider-policy";

const maximumPolicyVersion = 2_147_483_647;

export const integrationProviderPolicyStateConflictReasonCodes = [
  "policy_scope_mismatch",
  "provider_manifest_mismatch",
  "confirmed_policy_changed"
] as const;

export type IntegrationProviderPolicyStateConflictReasonCode =
  (typeof integrationProviderPolicyStateConflictReasonCodes)[number];

export const integrationProviderPolicyStateErrorCodes = [
  "invalid_request",
  "invalid_confirmed_policy",
  "invalid_candidate_policy",
  "version_exhausted"
] as const;

export type IntegrationProviderPolicyStateErrorCode =
  (typeof integrationProviderPolicyStateErrorCodes)[number];

export class IntegrationProviderPolicyStateError extends Error {
  readonly code: IntegrationProviderPolicyStateErrorCode;

  constructor(code: IntegrationProviderPolicyStateErrorCode) {
    super("Integration provider policy state transition failed.");
    this.name = "IntegrationProviderPolicyStateError";
    this.code = code;
  }
}

export type IntegrationProviderPolicyCommitSource =
  | Extract<IntegrationProviderPolicyChangePlan, { outcome: "ready" }>
  | Extract<IntegrationProviderPolicySettlement, { outcome: "ready_to_commit" }>;

export type IntegrationProviderPolicyCompareAndSwapResult =
  | {
      readonly outcome: "committed";
      readonly previousConfirmed: ConfirmedIntegrationProviderPolicy;
      readonly confirmed: ConfirmedIntegrationProviderPolicy;
    }
  | {
      readonly outcome: "unchanged";
      readonly reasonCode: "already_confirmed";
      readonly confirmed: ConfirmedIntegrationProviderPolicy;
    }
  | {
      readonly outcome: "conflict";
      readonly reasonCode: IntegrationProviderPolicyStateConflictReasonCode;
      readonly confirmed: ConfirmedIntegrationProviderPolicy;
    };

function deepFreeze<Value>(value: Value): Value {
  if (value !== null && typeof value === "object") {
    for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}

const opaquePolicyIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/);
const policyVersionSchema = z.number().int().nonnegative().max(maximumPolicyVersion);
const policyIntentEnvelopeSchema = z
  .object({
    provider: z.unknown(),
    manifestVersion: z.unknown(),
    enabledCapabilities: z.unknown()
  })
  .strict();
const confirmedPolicyEnvelopeSchema = z
  .object({
    policyScopeId: opaquePolicyIdSchema,
    version: policyVersionSchema,
    intent: z.unknown()
  })
  .strict();
const initialStateInputSchema = z
  .object({
    manifest: z.unknown(),
    policyScopeId: opaquePolicyIdSchema
  })
  .strict();
const compareAndSwapInputSchema = z
  .object({
    manifest: z.unknown(),
    currentConfirmed: z.unknown(),
    commit: z.unknown()
  })
  .strict();
const commitSourceEnvelopeSchema = z.discriminatedUnion("outcome", [
  z
    .object({
      outcome: z.literal("ready"),
      basedOnConfirmedVersion: policyVersionSchema,
      confirmed: z.unknown(),
      candidateIntent: z.unknown()
    })
    .passthrough(),
  z
    .object({
      outcome: z.literal("ready_to_commit"),
      expectedConfirmedVersion: policyVersionSchema,
      confirmed: z.unknown(),
      candidateIntent: z.unknown()
    })
    .passthrough()
]);

function fail(code: IntegrationProviderPolicyStateErrorCode): never {
  throw new IntegrationProviderPolicyStateError(code);
}

function requiredScopesForIntent(
  manifest: ReadonlyIntegrationProviderManifest,
  intent: IntegrationProviderPolicyIntent
): string[] {
  return [
    ...new Set(
      intent.enabledCapabilities.flatMap((selection) => {
        const capability = manifest.capabilities.find(({ id }) => id === selection.capabilityId);
        if (!capability) return [];
        const support = capability.directions[selection.direction];
        return support.support === "supported"
          ? [...support.minimumScopes, ...support.escalatedScopes]
          : [];
      })
    )
  ];
}

function parseIntentShape(
  input: unknown,
  errorCode: "invalid_confirmed_policy" | "invalid_candidate_policy"
): IntegrationProviderPolicyIntent {
  const envelope = policyIntentEnvelopeSchema.safeParse(input);
  if (!envelope.success) return fail(errorCode);
  const parsed = integrationProviderPolicySchema.safeParse({
    ...envelope.data,
    grantedScopes: []
  });
  if (!parsed.success) return fail(errorCode);
  return {
    provider: parsed.data.provider,
    manifestVersion: parsed.data.manifestVersion,
    enabledCapabilities: parsed.data.enabledCapabilities
  };
}

function parseConfirmed(
  input: unknown,
  errorCode: "invalid_confirmed_policy"
): ConfirmedIntegrationProviderPolicy {
  const envelope = confirmedPolicyEnvelopeSchema.safeParse(input);
  if (!envelope.success) return fail(errorCode);
  return {
    policyScopeId: envelope.data.policyScopeId,
    version: envelope.data.version,
    intent: parseIntentShape(envelope.data.intent, errorCode)
  };
}

function validateAndCanonicalizeIntent(
  manifest: ReadonlyIntegrationProviderManifest,
  intent: IntegrationProviderPolicyIntent,
  errorCode: "invalid_confirmed_policy" | "invalid_candidate_policy"
): IntegrationProviderPolicyIntent {
  try {
    assertIntegrationProviderPolicy(manifest, {
      provider: intent.provider,
      manifestVersion: intent.manifestVersion,
      grantedScopes: requiredScopesForIntent(manifest, intent),
      enabledCapabilities: intent.enabledCapabilities
    });
  } catch {
    return fail(errorCode);
  }
  return canonicalizeIntegrationProviderPolicyIntent(manifest, intent);
}

function canonicalConfirmed(
  manifest: ReadonlyIntegrationProviderManifest,
  confirmed: ConfirmedIntegrationProviderPolicy
): ConfirmedIntegrationProviderPolicy {
  return {
    policyScopeId: confirmed.policyScopeId,
    version: confirmed.version,
    intent: validateAndCanonicalizeIntent(manifest, confirmed.intent, "invalid_confirmed_policy")
  };
}

function sameIntent(
  left: IntegrationProviderPolicyIntent,
  right: IntegrationProviderPolicyIntent
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function conflict(
  reasonCode: IntegrationProviderPolicyStateConflictReasonCode,
  confirmed: ConfirmedIntegrationProviderPolicy
): IntegrationProviderPolicyCompareAndSwapResult {
  return deepFreeze({ outcome: "conflict", reasonCode, confirmed });
}

export function createInitialConfirmedIntegrationProviderPolicy(input: {
  readonly manifest: ReadonlyIntegrationProviderManifest;
  readonly policyScopeId: string;
}): ConfirmedIntegrationProviderPolicy;
export function createInitialConfirmedIntegrationProviderPolicy(
  input: unknown
): ConfirmedIntegrationProviderPolicy;
export function createInitialConfirmedIntegrationProviderPolicy(
  input: unknown
): ConfirmedIntegrationProviderPolicy {
  const envelope = initialStateInputSchema.safeParse(input);
  if (!envelope.success) return fail("invalid_request");
  const manifest = integrationProviderManifestSchema.safeParse(envelope.data.manifest);
  if (!manifest.success) return fail("invalid_request");

  return deepFreeze({
    policyScopeId: envelope.data.policyScopeId,
    version: 0,
    intent: {
      provider: manifest.data.provider,
      manifestVersion: manifest.data.manifestVersion,
      enabledCapabilities: []
    }
  });
}

/**
 * Plans one deterministic product-state compare-and-swap decision. The caller remains
 * responsible for resolving the trusted owner scope and applying it atomically.
 */
export function compareAndSwapIntegrationProviderPolicyState(input: {
  readonly manifest: ReadonlyIntegrationProviderManifest;
  readonly currentConfirmed: ConfirmedIntegrationProviderPolicy;
  readonly commit: IntegrationProviderPolicyCommitSource;
}): IntegrationProviderPolicyCompareAndSwapResult;
export function compareAndSwapIntegrationProviderPolicyState(
  input: unknown
): IntegrationProviderPolicyCompareAndSwapResult;
export function compareAndSwapIntegrationProviderPolicyState(
  input: unknown
): IntegrationProviderPolicyCompareAndSwapResult {
  const envelope = compareAndSwapInputSchema.safeParse(input);
  if (!envelope.success) return fail("invalid_request");
  const manifestResult = integrationProviderManifestSchema.safeParse(envelope.data.manifest);
  if (!manifestResult.success) return fail("invalid_request");
  if (!isTrustedIntegrationProviderPolicyCommitSource(envelope.data.commit, manifestResult.data))
    return fail("invalid_request");
  const source = commitSourceEnvelopeSchema.safeParse(envelope.data.commit);
  if (!source.success) return fail("invalid_request");
  const manifest = manifestResult.data;
  const current = parseConfirmed(envelope.data.currentConfirmed, "invalid_confirmed_policy");
  const expected = parseConfirmed(source.data.confirmed, "invalid_confirmed_policy");
  const candidateIntent = parseIntentShape(source.data.candidateIntent, "invalid_candidate_policy");
  const expectedVersion =
    source.data.outcome === "ready"
      ? source.data.basedOnConfirmedVersion
      : source.data.expectedConfirmedVersion;
  if (expectedVersion !== expected.version) return fail("invalid_request");

  const currentMatchesManifest =
    current.intent.provider === manifest.provider &&
    current.intent.manifestVersion === manifest.manifestVersion;
  const expectedMatchesManifest =
    expected.intent.provider === manifest.provider &&
    expected.intent.manifestVersion === manifest.manifestVersion;
  const candidateMatchesManifest =
    candidateIntent.provider === manifest.provider &&
    candidateIntent.manifestVersion === manifest.manifestVersion;
  const canonicalCurrent = currentMatchesManifest
    ? canonicalConfirmed(manifest, current)
    : deepFreeze(current);
  if (!currentMatchesManifest || !expectedMatchesManifest || !candidateMatchesManifest) {
    return conflict("provider_manifest_mismatch", canonicalCurrent);
  }

  const canonicalExpected = canonicalConfirmed(manifest, expected);
  const canonicalCandidateIntent = validateAndCanonicalizeIntent(
    manifest,
    candidateIntent,
    "invalid_candidate_policy"
  );

  if (canonicalCurrent.policyScopeId !== canonicalExpected.policyScopeId) {
    return conflict("policy_scope_mismatch", canonicalCurrent);
  }

  if (sameIntent(canonicalCurrent.intent, canonicalCandidateIntent)) {
    return deepFreeze({
      outcome: "unchanged",
      reasonCode: "already_confirmed",
      confirmed: canonicalCurrent
    });
  }
  if (
    canonicalCurrent.version !== canonicalExpected.version ||
    !sameIntent(canonicalCurrent.intent, canonicalExpected.intent)
  ) {
    return conflict("confirmed_policy_changed", canonicalCurrent);
  }
  if (canonicalCurrent.version === maximumPolicyVersion) return fail("version_exhausted");

  return deepFreeze({
    outcome: "committed",
    previousConfirmed: canonicalCurrent,
    confirmed: {
      policyScopeId: canonicalCurrent.policyScopeId,
      version: canonicalCurrent.version + 1,
      intent: canonicalCandidateIntent
    }
  });
}
