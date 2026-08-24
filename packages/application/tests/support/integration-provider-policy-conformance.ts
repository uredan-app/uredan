import { z } from "zod";

import {
  integrationProviderManifestSchema,
  type ReadonlyIntegrationProviderManifest
} from "../../src/integrations/provider-manifest";
import type { ConfirmedIntegrationProviderPolicy } from "../../src/integrations/provider-policy";
import {
  compareAndSwapIntegrationProviderPolicyState,
  createInitialConfirmedIntegrationProviderPolicy,
  type IntegrationProviderPolicyCommitSource,
  type IntegrationProviderPolicyCompareAndSwapResult
} from "../../src/integrations/provider-policy-state";

export const referenceIntegrationProviderPolicyStoreErrorCodes = [
  "invalid_request",
  "policy_scope_conflict",
  "policy_not_found"
] as const;

export type ReferenceIntegrationProviderPolicyStoreErrorCode =
  (typeof referenceIntegrationProviderPolicyStoreErrorCodes)[number];

export class ReferenceIntegrationProviderPolicyStoreError extends Error {
  readonly code: ReferenceIntegrationProviderPolicyStoreErrorCode;

  constructor(code: ReferenceIntegrationProviderPolicyStoreErrorCode) {
    super("Reference integration provider policy operation failed.");
    this.name = "ReferenceIntegrationProviderPolicyStoreError";
    this.code = code;
  }
}

export interface ReferenceIntegrationProviderPolicyScopeAnchor {
  readonly ownerId: string;
  readonly connectionId: string;
  readonly selectedResource: {
    readonly resourceType: string;
    readonly resourceId: string;
  } | null;
  readonly policyScopeId: string;
}

export interface ReferenceIntegrationProviderPolicyStoreSnapshot {
  readonly counts: {
    readonly policyScopes: number;
    /** Reducer outcomes only; malformed or untrusted calls are excluded. */
    readonly processedCommitAttempts: number;
    readonly committed: number;
    readonly unchanged: number;
    readonly conflicts: number;
  };
  readonly policies: readonly {
    readonly policyScopeId: string;
    readonly provider: string;
    readonly manifestVersion: number;
    readonly version: number;
    readonly enabledCapabilityCount: number;
    readonly processedCommitAttempts: number;
    readonly committed: number;
    readonly unchanged: number;
    readonly conflicts: number;
  }[];
}

type StoredPolicy = {
  readonly anchor: ReferenceIntegrationProviderPolicyScopeAnchor;
  confirmed: ConfirmedIntegrationProviderPolicy;
  processedCommitAttempts: number;
  committed: number;
  unchanged: number;
  conflicts: number;
};

const policyScopeIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/);
const canonicalUuidSchema = z.uuid().transform((value) => value.toLowerCase());
const integrationIdentifierSchema = z
  .string()
  .regex(/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/)
  .max(100);
const selectedResourceIdSchema = z
  .string()
  .min(1)
  .max(512)
  .refine((value) => value.trim() === value)
  .refine((value) => !value.includes("\u0000"));
const selectedResourceSchema = z
  .object({
    resourceType: integrationIdentifierSchema,
    resourceId: selectedResourceIdSchema
  })
  .strict();
const policyScopeAnchorSchema = z
  .object({
    ownerId: canonicalUuidSchema,
    connectionId: canonicalUuidSchema,
    selectedResource: selectedResourceSchema.nullable(),
    policyScopeId: policyScopeIdSchema
  })
  .strict();
const initializeInputSchema = z.object({ anchor: policyScopeAnchorSchema }).strict();
const commitInputSchema = z
  .object({
    anchor: policyScopeAnchorSchema,
    commit: z.unknown()
  })
  .strict();
const ownerInputSchema = z.object({ ownerId: canonicalUuidSchema }).strict();

function deepFreeze<Value>(value: Value): Value {
  if (value !== null && typeof value === "object") {
    for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}

function fail(code: ReferenceIntegrationProviderPolicyStoreErrorCode): never {
  throw new ReferenceIntegrationProviderPolicyStoreError(code);
}

function anchorKey(anchor: ReferenceIntegrationProviderPolicyScopeAnchor): string {
  return JSON.stringify([
    anchor.ownerId,
    anchor.connectionId,
    anchor.selectedResource?.resourceType ?? null,
    anchor.selectedResource?.resourceId ?? null
  ]);
}

function sameAnchor(
  left: ReferenceIntegrationProviderPolicyScopeAnchor,
  right: ReferenceIntegrationProviderPolicyScopeAnchor
): boolean {
  return left.policyScopeId === right.policyScopeId && anchorKey(left) === anchorKey(right);
}

/**
 * Deterministic reference storage for provider-policy conformance tests.
 *
 * One instance owns one immutable provider manifest. It models a synchronous
 * repository compare-and-swap boundary without a database, network, principal
 * adapter, provider grant, browser, or MCP transport. Every opaque policy scope
 * is permanently bound to one owner, connection, and optional selected
 * connection resource for the lifetime of the fixture.
 *
 * Deletion is deliberately absent: a future durable repository must retain a
 * tombstone or another non-reuse proof before disconnect or account deletion
 * can retire a policy scope without enabling ABA reuse.
 */
export class ReferenceIntegrationProviderPolicyStore {
  private readonly manifest: ReadonlyIntegrationProviderManifest;
  private readonly policiesByScopeId = new Map<string, StoredPolicy>();
  private readonly scopeIdsByAnchor = new Map<string, string>();

  constructor(manifestInput: ReadonlyIntegrationProviderManifest);
  constructor(manifestInput: unknown);
  constructor(manifestInput: unknown) {
    const manifest = integrationProviderManifestSchema.safeParse(manifestInput);
    if (!manifest.success) fail("invalid_request");
    this.manifest = deepFreeze(manifest.data) as ReadonlyIntegrationProviderManifest;
  }

  initialize(input: { readonly anchor: ReferenceIntegrationProviderPolicyScopeAnchor }): {
    readonly outcome: "created" | "existing";
    readonly confirmed: ConfirmedIntegrationProviderPolicy;
  };
  initialize(input: unknown): {
    readonly outcome: "created" | "existing";
    readonly confirmed: ConfirmedIntegrationProviderPolicy;
  };
  initialize(input: unknown): {
    readonly outcome: "created" | "existing";
    readonly confirmed: ConfirmedIntegrationProviderPolicy;
  } {
    const envelope = initializeInputSchema.safeParse(input);
    if (!envelope.success) return fail("invalid_request");
    const anchor = deepFreeze(envelope.data.anchor);
    if (
      anchor.selectedResource !== null &&
      !this.manifest.selectableResources.some(
        ({ type }) => type === anchor.selectedResource?.resourceType
      )
    ) {
      return fail("invalid_request");
    }

    const existingByScope = this.policiesByScopeId.get(anchor.policyScopeId);
    if (existingByScope) {
      if (!sameAnchor(existingByScope.anchor, anchor)) return fail("policy_scope_conflict");
      return deepFreeze({ outcome: "existing", confirmed: existingByScope.confirmed });
    }
    const key = anchorKey(anchor);
    if (this.scopeIdsByAnchor.has(key)) return fail("policy_scope_conflict");

    const confirmed = createInitialConfirmedIntegrationProviderPolicy({
      manifest: this.manifest,
      policyScopeId: anchor.policyScopeId
    });
    this.policiesByScopeId.set(anchor.policyScopeId, {
      anchor,
      confirmed,
      processedCommitAttempts: 0,
      committed: 0,
      unchanged: 0,
      conflicts: 0
    });
    this.scopeIdsByAnchor.set(key, anchor.policyScopeId);
    return deepFreeze({ outcome: "created", confirmed });
  }

  read(input: {
    readonly anchor: ReferenceIntegrationProviderPolicyScopeAnchor;
  }): ConfirmedIntegrationProviderPolicy;
  read(input: unknown): ConfirmedIntegrationProviderPolicy;
  read(input: unknown): ConfirmedIntegrationProviderPolicy {
    return this.requirePolicy(input).confirmed;
  }

  commit(input: {
    readonly anchor: ReferenceIntegrationProviderPolicyScopeAnchor;
    readonly commit: IntegrationProviderPolicyCommitSource;
  }): IntegrationProviderPolicyCompareAndSwapResult;
  commit(input: unknown): IntegrationProviderPolicyCompareAndSwapResult;
  commit(input: unknown): IntegrationProviderPolicyCompareAndSwapResult {
    const envelope = commitInputSchema.safeParse(input);
    if (!envelope.success) return fail("invalid_request");
    const policy = this.requirePolicy({ anchor: envelope.data.anchor });
    const result = compareAndSwapIntegrationProviderPolicyState({
      manifest: this.manifest,
      currentConfirmed: policy.confirmed,
      commit: envelope.data.commit as IntegrationProviderPolicyCommitSource
    });

    policy.processedCommitAttempts += 1;
    if (result.outcome === "committed") {
      policy.confirmed = result.confirmed;
      policy.committed += 1;
    } else if (result.outcome === "unchanged") {
      policy.unchanged += 1;
    } else {
      policy.conflicts += 1;
    }
    return result;
  }

  snapshot(input: { readonly ownerId: string }): ReferenceIntegrationProviderPolicyStoreSnapshot;
  snapshot(input: unknown): ReferenceIntegrationProviderPolicyStoreSnapshot;
  snapshot(input: unknown): ReferenceIntegrationProviderPolicyStoreSnapshot {
    const envelope = ownerInputSchema.safeParse(input);
    if (!envelope.success) return fail("invalid_request");
    const policies = [...this.policiesByScopeId.values()]
      .filter(({ anchor }) => anchor.ownerId === envelope.data.ownerId)
      .map((policy) => ({
        policyScopeId: policy.anchor.policyScopeId,
        provider: policy.confirmed.intent.provider,
        manifestVersion: policy.confirmed.intent.manifestVersion,
        version: policy.confirmed.version,
        enabledCapabilityCount: policy.confirmed.intent.enabledCapabilities.length,
        processedCommitAttempts: policy.processedCommitAttempts,
        committed: policy.committed,
        unchanged: policy.unchanged,
        conflicts: policy.conflicts
      }))
      .sort((left, right) => left.policyScopeId.localeCompare(right.policyScopeId));

    return deepFreeze({
      counts: {
        policyScopes: policies.length,
        processedCommitAttempts: policies.reduce(
          (sum, policy) => sum + policy.processedCommitAttempts,
          0
        ),
        committed: policies.reduce((sum, policy) => sum + policy.committed, 0),
        unchanged: policies.reduce((sum, policy) => sum + policy.unchanged, 0),
        conflicts: policies.reduce((sum, policy) => sum + policy.conflicts, 0)
      },
      policies
    });
  }

  private requirePolicy(input: unknown): StoredPolicy {
    const envelope = initializeInputSchema.safeParse(input);
    if (!envelope.success) return fail("invalid_request");
    const policy = this.policiesByScopeId.get(envelope.data.anchor.policyScopeId);
    if (!policy || !sameAnchor(policy.anchor, envelope.data.anchor)) {
      return fail("policy_not_found");
    }
    return policy;
  }
}
