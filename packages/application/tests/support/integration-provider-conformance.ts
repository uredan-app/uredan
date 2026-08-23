import {
  assertIntegrationProviderPolicy,
  integrationProviderPolicySchema,
  IntegrationProviderPolicyError,
  type IntegrationDirection,
  type IntegrationProviderPolicy,
  type ReadonlyIntegrationProviderManifest
} from "../../src/integrations/provider-manifest";

export type ReferenceConnectionHealth =
  "healthy" | "stale" | "permission_required" | "needs_attention";

export type ReferenceHintOutcome = "accepted" | "out_of_order" | "duplicate";

export type ReferenceOutboundOperation =
  "create" | "update" | "completeClose" | "reopen" | "transfer" | "delete" | "archive";

export type ReferenceOutboundCommandStatus =
  "pending" | "provider_acknowledged" | "provider_conflict" | "provider_failed" | "cancelled";

export type ReferenceProviderRevision = string;

type ReferenceReconciliationMode = "incremental" | "full" | "restart_pagination";

export interface ReferenceObservedResource {
  providerInstanceId: string;
  immutableResourceId: string;
  resourceType: string;
  revision: ReferenceProviderRevision;
}

export interface ReferenceProviderSnapshot {
  counts: {
    connections: number;
    observationScopes: number;
    canonicalResources: number;
    observations: number;
    localTasks: number;
    sourceLinks: number;
    deliveryReceipts: number;
    pendingReconciliations: number;
    disconnectReceipts: number;
    outboundCommands: number;
    pendingOutboundCommands: number;
    outboundAcknowledgements: number;
  };
  connections: Array<{
    connectionId: string;
    providerInstanceId: string;
    stableSubject: string;
    health: ReferenceConnectionHealth;
    grantedScopes: string[];
  }>;
  observationScopes: Array<{
    connectionId: string;
    capabilityId: string;
    resourceType: string;
    cursor: string | null;
    lastHintSequence: number | null;
    hasAuthoritativeBaseline: boolean;
    requiresRevalidation: boolean;
    requiredRecoveryMode: "full_refetch" | "restart_pagination" | null;
  }>;
  canonicalResources: Array<{
    key: string;
    providerInstanceId: string;
    immutableResourceId: string;
    resourceType: string;
    observationCount: number;
    linkedTaskCount: number;
    sourceLinkCount: number;
  }>;
  observations: Array<{
    connectionId: string;
    capabilityId: string;
    resourceType: string;
    canonicalResourceKey: string;
    revision: ReferenceProviderRevision;
  }>;
  localTasks: Array<{ taskId: string }>;
  sourceLinks: Array<{
    linkId: string;
    taskId: string;
    capabilityId: string;
    resourceType: string;
    canonicalResourceKey: string;
  }>;
  outboundCommands: Array<{
    commandId: string;
    connectionId: string;
    provider: string;
    providerInstanceId: string;
    capabilityId: string;
    observationCapabilityId: string | null;
    idempotencyKey: string;
    operation: ReferenceOutboundOperation;
    status: ReferenceOutboundCommandStatus;
  }>;
  outboundAcknowledgements: Array<{
    commandId: string;
    connectionId: string;
    providerInstanceId: string;
    idempotencyKey: string;
    acknowledgementId: string;
  }>;
  disconnectReceipts: Array<{
    connectionId: string;
    localCleanup: "succeeded" | "failed";
    remoteRevocation: "succeeded" | "failed";
  }>;
}

type StoredConnection = {
  ownerId: string;
  connectionId: string;
  providerInstanceId: string;
  stableSubject: string;
  policy: IntegrationProviderPolicy;
  grantedScopes: string[];
  health: ReferenceConnectionHealth;
  cleanupRequired: boolean;
};

type StoredObservationScope = {
  ownerId: string;
  connectionId: string;
  capabilityId: string;
  resourceType: string;
  cursor: string | null;
  lastHintSequence: number | null;
  hasAuthoritativeBaseline: boolean;
  requiresRevalidation: boolean;
  requiredRecoveryMode: "full_refetch" | "restart_pagination" | null;
};

type StoredCanonicalResource = Omit<ReferenceObservedResource, "revision"> & {
  ownerId: string;
  key: string;
};

type NormalizedObservedResource = StoredCanonicalResource & {
  revision: ReferenceProviderRevision;
};

type StoredObservation = {
  ownerId: string;
  connectionId: string;
  capabilityId: string;
  resourceType: string;
  canonicalResourceKey: string;
  revision: ReferenceProviderRevision;
};

type StoredLocalTask = {
  ownerId: string;
  taskId: string;
};

type StoredSourceLink = {
  ownerId: string;
  linkId: string;
  taskId: string;
  capabilityId: string;
  resourceType: string;
  canonicalResourceKey: string;
};

type StoredDeliveryReceipt = {
  ownerId: string;
  connectionId: string;
  capabilityId: string;
  resourceType: string;
  deliveryId: string;
  sequence: number;
  outcome: Exclude<ReferenceHintOutcome, "duplicate">;
  receivedAtMilliseconds: number;
};

type StoredOutboundCommand = {
  ownerId: string;
  commandId: string;
  connectionId: string;
  provider: string;
  providerInstanceId: string;
  stableSubject: string;
  capabilityId: string;
  observationCapabilityId: string | null;
  idempotencyKey: string;
  payloadFingerprint: string;
  operation: ReferenceOutboundOperation;
  direction: "prepare_externally" | "publish_after_review" | "keep_selected_fields_in_sync";
  resourceType: string;
  immutableResourceId: string;
  expectedRevision: ReferenceProviderRevision | null;
  status: ReferenceOutboundCommandStatus;
};

type StoredOutboundAcknowledgement = {
  ownerId: string;
  commandId: string;
  connectionId: string;
  providerInstanceId: string;
  idempotencyKey: string;
  acknowledgementId: string;
};

type StoredDisconnectReceipt = {
  ownerId: string;
  connectionId: string;
  localCleanup: "succeeded" | "failed";
  remoteRevocation: "succeeded" | "failed";
};

export class ReferenceProviderConformanceError extends Error {
  constructor(
    readonly code:
      | "disabled"
      | "conflict"
      | "limit"
      | "not_found"
      | "permission_required"
      | "recovery_required"
      | "unsupported",
    message: string
  ) {
    super(message);
    this.name = "ReferenceProviderConformanceError";
  }
}

const referenceOutboundOperations = [
  "create",
  "update",
  "completeClose",
  "reopen",
  "transfer",
  "delete",
  "archive"
] as const satisfies readonly ReferenceOutboundOperation[];

const referenceIntegrationDirections = [
  "observe",
  "capture_link",
  "prepare_externally",
  "publish_after_review",
  "keep_selected_fields_in_sync"
] as const satisfies readonly IntegrationDirection[];

const referenceReconciliationModes = [
  "incremental",
  "full",
  "restart_pagination"
] as const satisfies readonly ReferenceReconciliationMode[];

function boundedIdentifier(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw new ReferenceProviderConformanceError("unsupported", `${label} is invalid.`);
  }
  const normalized = value.trim();
  if (!normalized || normalized.length > 500 || normalized.includes("\u0000")) {
    throw new ReferenceProviderConformanceError("unsupported", `${label} is invalid.`);
  }
  return normalized;
}

function outboundOperation(value: unknown): ReferenceOutboundOperation {
  if (!referenceOutboundOperations.some((operation) => operation === value)) {
    throw new ReferenceProviderConformanceError("unsupported", "Outbound operation is invalid.");
  }
  return value as ReferenceOutboundOperation;
}

function integrationDirection(value: unknown): IntegrationDirection {
  if (!referenceIntegrationDirections.some((direction) => direction === value)) {
    throw new ReferenceProviderConformanceError("unsupported", "Capability direction is invalid.");
  }
  return value as IntegrationDirection;
}

function reconciliationMode(value: unknown): ReferenceReconciliationMode {
  if (!referenceReconciliationModes.some((mode) => mode === value)) {
    throw new ReferenceProviderConformanceError("unsupported", "Reconciliation mode is invalid.");
  }
  return value as ReferenceReconciliationMode;
}

function contentFreePayloadFingerprint(value: string): string {
  const fingerprint = boundedIdentifier(value, "Payload fingerprint");
  if (!/^sha256:[a-f0-9]{64}$/.test(fingerprint)) {
    throw new ReferenceProviderConformanceError(
      "unsupported",
      "Payload fingerprint must be a content-free lowercase SHA-256 digest."
    );
  }
  return fingerprint;
}

function providerRevision(value: unknown): ReferenceProviderRevision {
  if (
    typeof value !== "string" ||
    !value ||
    !value.trim() ||
    value.length > 500 ||
    value.includes("\u0000")
  ) {
    throw new ReferenceProviderConformanceError("unsupported", "Provider revision is invalid.");
  }
  return value;
}

function connectionKey(ownerId: string, connectionId: string): string {
  return `${ownerId}\u0000${connectionId}`;
}

function observationKey(
  ownerId: string,
  connectionId: string,
  capabilityId: string,
  resourceType: string,
  canonicalResourceKey: string
): string {
  return [ownerId, connectionId, capabilityId, resourceType, canonicalResourceKey].join("\u0000");
}

function outboundCommandKey(
  ownerId: string,
  provider: string,
  providerInstanceId: string,
  stableSubject: string,
  idempotencyKey: string
): string {
  return [ownerId, provider, providerInstanceId, stableSubject, idempotencyKey].join("\u0000");
}

function capabilityGateKey(
  capabilityId: string,
  resourceType: string,
  direction: IntegrationDirection
): string {
  return [capabilityId, resourceType, direction].join("\u0000");
}

function observationScopeKey(
  ownerId: string,
  connectionId: string,
  capabilityId: string,
  resourceType: string
): string {
  return [ownerId, connectionId, capabilityId, resourceType, "observe"].join("\u0000");
}

/**
 * A deterministic state model for provider conformance tests.
 *
 * It deliberately has no network, database, browser, MCP, credential, provider
 * payload, or task-mutation adapter. Provider implementations can feed their
 * normalized outcomes into this model and assert the shared identity, recovery,
 * cleanup, and policy invariants before runtime-adapter tests are added.
 * This is the shared state-model foundation, not complete provider certification;
 * every provider fixture must still cover the full matrix in docs/integrations.md.
 */
export class ReferenceIntegrationProviderHarness {
  private platformEnabled = false;
  private providerEnabled = false;
  private readonly connections = new Map<string, StoredConnection>();
  private readonly observationScopes = new Map<string, StoredObservationScope>();
  private readonly subjects = new Map<string, { ownerId: string; connectionId: string }>();
  private readonly canonicalResources = new Map<string, StoredCanonicalResource>();
  private readonly observations = new Map<string, StoredObservation>();
  private readonly localTasks = new Map<string, StoredLocalTask>();
  private readonly sourceLinks = new Map<string, StoredSourceLink>();
  private readonly deliveryReceipts = new Map<string, StoredDeliveryReceipt>();
  private readonly pendingReconciliations = new Set<string>();
  private readonly disabledCapabilityDirections = new Set<string>();
  private readonly outboundCommands = new Map<string, StoredOutboundCommand>();
  private readonly outboundAcknowledgements = new Map<string, StoredOutboundAcknowledgement>();
  private readonly disconnectReceipts: StoredDisconnectReceipt[] = [];

  constructor(
    readonly manifest: ReadonlyIntegrationProviderManifest,
    private readonly options: Readonly<{
      isProviderInstanceId: (value: string) => boolean;
      nowMilliseconds?: () => number;
    }>
  ) {}

  setGateState(input: { platformEnabled: boolean; providerEnabled: boolean }): void {
    if (typeof input.platformEnabled !== "boolean" || typeof input.providerEnabled !== "boolean") {
      throw new ReferenceProviderConformanceError("unsupported", "Provider gate state is invalid.");
    }
    const wasEnabled = this.platformEnabled && this.providerEnabled;
    this.platformEnabled = input.platformEnabled;
    this.providerEnabled = input.providerEnabled;
    const isEnabled = this.platformEnabled && this.providerEnabled;
    if (wasEnabled === isEnabled) return;
    for (const scope of this.observationScopes.values()) {
      this.markObservationScopeForRevalidation(scope, isEnabled);
    }
  }

  setCapabilityGateState(input: {
    capabilityId: string;
    resourceType: string;
    direction: IntegrationDirection;
    enabled: boolean;
  }): void {
    if (typeof input.enabled !== "boolean") {
      throw new ReferenceProviderConformanceError(
        "unsupported",
        "Capability gate state is invalid."
      );
    }
    const capabilityId = boundedIdentifier(input.capabilityId, "Capability");
    const resourceType = boundedIdentifier(input.resourceType, "Resource type");
    const direction = integrationDirection(input.direction);
    const capability = this.manifest.capabilities.find(
      (candidate) => candidate.id === capabilityId && candidate.resourceTypes.includes(resourceType)
    );
    if (!capability || capability.directions[direction].support === "unsupported") {
      throw new ReferenceProviderConformanceError(
        "unsupported",
        "The provider manifest does not support this capability direction."
      );
    }
    const key = capabilityGateKey(capabilityId, resourceType, direction);
    if (!input.enabled) {
      const wasDisabled = this.disabledCapabilityDirections.has(key);
      this.disabledCapabilityDirections.add(key);
      if (!wasDisabled && direction === "observe") {
        for (const scope of this.observationScopes.values()) {
          if (scope.capabilityId !== capabilityId || scope.resourceType !== resourceType) continue;
          this.markObservationScopeForRevalidation(scope, false);
        }
      }
      return;
    }
    const wasDisabled = this.disabledCapabilityDirections.delete(key);
    if (!wasDisabled || direction !== "observe") return;
    for (const scope of this.observationScopes.values()) {
      if (scope.capabilityId !== capabilityId || scope.resourceType !== resourceType) continue;
      this.markObservationScopeForRevalidation(scope, true);
    }
  }

  connect(input: {
    ownerId: string;
    connectionId: string;
    providerInstanceId: string;
    stableSubject: string;
    policy: unknown;
  }): { outcome: "created" | "existing"; connectionId: string } {
    this.assertEnabled();
    const ownerId = boundedIdentifier(input.ownerId, "Owner");
    const proposedConnectionId = boundedIdentifier(input.connectionId, "Connection");
    const providerInstanceId = boundedIdentifier(input.providerInstanceId, "Provider instance");
    if (!this.options.isProviderInstanceId(providerInstanceId)) {
      throw new ReferenceProviderConformanceError(
        "unsupported",
        "The provider instance is not declared by this fixture."
      );
    }
    const stableSubject = boundedIdentifier(input.stableSubject, "Stable subject");
    const policy = assertIntegrationProviderPolicy(this.manifest, input.policy);
    this.assertPolicyCapabilitiesEnabled(policy);
    const subjectKey = `${this.manifest.provider}\u0000${providerInstanceId}\u0000${stableSubject}`;
    const existingSubject = this.subjects.get(subjectKey);
    if (existingSubject) {
      if (existingSubject.ownerId !== ownerId) {
        throw new ReferenceProviderConformanceError(
          "conflict",
          "The stable provider account is already owned by another owner."
        );
      }
      return { outcome: "existing", connectionId: existingSubject.connectionId };
    }

    if (this.connections.has(connectionKey(ownerId, proposedConnectionId))) {
      throw new ReferenceProviderConformanceError(
        "conflict",
        "The connection identifier is already in use."
      );
    }
    const limit = this.manifest.limits.connectionsPerOwner;
    if (limit !== null && this.ownerConnections(ownerId).length >= limit) {
      throw new ReferenceProviderConformanceError(
        "limit",
        "The provider account limit has been reached."
      );
    }

    const observationCapabilities = policy.enabledCapabilities.filter(
      (capability) => capability.direction === "observe"
    );
    const connection: StoredConnection = {
      ownerId,
      connectionId: proposedConnectionId,
      providerInstanceId,
      stableSubject,
      policy,
      grantedScopes: [...policy.grantedScopes],
      health: observationCapabilities.length > 0 ? "stale" : "healthy",
      cleanupRequired: false
    };
    this.connections.set(connectionKey(ownerId, proposedConnectionId), connection);
    for (const capability of observationCapabilities) {
      const key = observationScopeKey(
        ownerId,
        proposedConnectionId,
        capability.capabilityId,
        capability.resourceType
      );
      this.observationScopes.set(key, {
        ownerId,
        connectionId: proposedConnectionId,
        capabilityId: capability.capabilityId,
        resourceType: capability.resourceType,
        cursor: null,
        lastHintSequence: null,
        hasAuthoritativeBaseline: false,
        requiresRevalidation: true,
        requiredRecoveryMode: null
      });
      this.pendingReconciliations.add(key);
    }
    this.subjects.set(subjectKey, { ownerId, connectionId: proposedConnectionId });
    return { outcome: "created", connectionId: proposedConnectionId };
  }

  authoritativeReconcile(input: {
    ownerId: string;
    connectionId: string;
    capabilityId: string;
    resourceType: string;
    mode: ReferenceReconciliationMode;
    cursor: string;
    resources: readonly ReferenceObservedResource[];
  }): ReferenceProviderSnapshot {
    const mode = reconciliationMode(input.mode);
    if (!Array.isArray(input.resources)) {
      throw new ReferenceProviderConformanceError(
        "unsupported",
        "Reconciliation resources are invalid."
      );
    }
    this.assertEnabled();
    const connection = this.requireConnection(input.ownerId, input.connectionId);
    this.assertConnectionPolicy(connection);
    const scope = this.requireObservationScope(connection, input);
    const itemLimit = this.manifest.limits.itemsPerSynchronization;
    if (itemLimit !== null && input.resources.length > itemLimit) {
      throw new ReferenceProviderConformanceError(
        "limit",
        "The provider synchronization item limit has been exceeded."
      );
    }
    const scopeKey = this.observationScopeKey(scope);
    if (!scope.hasAuthoritativeBaseline && mode === "incremental") {
      throw new ReferenceProviderConformanceError(
        "recovery_required",
        "Initial observation requires an authoritative full baseline."
      );
    }
    const scopedRecoveryMode = scope.requiredRecoveryMode;
    const requiredMode = scopedRecoveryMode === "full_refetch" ? "full" : scopedRecoveryMode;
    if (requiredMode && mode !== requiredMode) {
      throw new ReferenceProviderConformanceError(
        "recovery_required",
        requiredMode === "full"
          ? "Cursor expiry requires an authoritative full recovery."
          : "Cursor expiry requires an authoritative pagination restart."
      );
    }
    const cursor = boundedIdentifier(input.cursor, "Cursor");
    const normalizedResources = Array.from(input.resources, (resource) =>
      this.normalizeResource(connection, scope, resource)
    );
    const canonicalKeys = normalizedResources.map(({ key }) => key);
    if (new Set(canonicalKeys).size !== canonicalKeys.length) {
      throw new ReferenceProviderConformanceError(
        "conflict",
        "An authoritative provider response contains a duplicate canonical resource."
      );
    }

    if (mode === "full" || mode === "restart_pagination") {
      for (const [key, observation] of this.observations) {
        if (
          observation.ownerId === connection.ownerId &&
          observation.connectionId === connection.connectionId &&
          observation.capabilityId === scope.capabilityId &&
          observation.resourceType === scope.resourceType
        ) {
          this.observations.delete(key);
        }
      }
    }
    for (const resource of normalizedResources) {
      const { revision, ...canonicalResource } = resource;
      this.canonicalResources.set(resource.key, canonicalResource);
      this.observations.set(
        observationKey(
          connection.ownerId,
          connection.connectionId,
          scope.capabilityId,
          scope.resourceType,
          resource.key
        ),
        {
          ownerId: connection.ownerId,
          connectionId: connection.connectionId,
          capabilityId: scope.capabilityId,
          resourceType: scope.resourceType,
          canonicalResourceKey: resource.key,
          revision
        }
      );
    }

    scope.cursor = cursor;
    scope.hasAuthoritativeBaseline = true;
    scope.requiredRecoveryMode = null;
    scope.requiresRevalidation = false;
    connection.health = connection.cleanupRequired
      ? "needs_attention"
      : this.hasStaleObservationScope(connection)
        ? "stale"
        : "healthy";
    this.pendingReconciliations.delete(scopeKey);
    this.pruneUnreferencedResources(connection.ownerId);
    return this.snapshot(connection.ownerId);
  }

  receiveHint(input: {
    ownerId: string;
    connectionId: string;
    capabilityId: string;
    resourceType: string;
    deliveryId: string;
    sequence: number;
  }): { outcome: ReferenceHintOutcome; scheduled: boolean } {
    this.assertEnabled();
    const connection = this.requireConnection(input.ownerId, input.connectionId);
    this.assertConnectionPolicy(connection);
    const scope = this.requireObservationScope(connection, input);
    const deliveryId = boundedIdentifier(input.deliveryId, "Delivery");
    if (!Number.isSafeInteger(input.sequence) || input.sequence < 0) {
      throw new ReferenceProviderConformanceError("unsupported", "Hint sequence is invalid.");
    }
    const deliveryKey = [
      connection.ownerId,
      this.manifest.provider,
      connection.providerInstanceId,
      connection.stableSubject,
      scope.capabilityId,
      scope.resourceType,
      deliveryId
    ].join("\u0000");
    const receivedAtMilliseconds = this.currentTimeMilliseconds();
    this.pruneExpiredDeliveryReceipts(receivedAtMilliseconds);
    if (this.deliveryReceipts.has(deliveryKey)) {
      return { outcome: "duplicate", scheduled: false };
    }

    const outcome: Exclude<ReferenceHintOutcome, "duplicate"> =
      scope.lastHintSequence !== null && input.sequence < scope.lastHintSequence
        ? "out_of_order"
        : "accepted";
    scope.lastHintSequence = Math.max(scope.lastHintSequence ?? -1, input.sequence);
    this.deliveryReceipts.set(deliveryKey, {
      ownerId: connection.ownerId,
      connectionId: connection.connectionId,
      capabilityId: scope.capabilityId,
      resourceType: scope.resourceType,
      deliveryId,
      sequence: input.sequence,
      outcome,
      receivedAtMilliseconds
    });
    const pendingKey = this.observationScopeKey(scope);
    const canSchedule = this.canScheduleObservationScope(scope);
    const scheduled = canSchedule && !this.pendingReconciliations.has(pendingKey);
    if (canSchedule) this.pendingReconciliations.add(pendingKey);
    else this.pendingReconciliations.delete(pendingKey);
    return { outcome, scheduled };
  }

  replaceGrantedScopes(input: {
    ownerId: string;
    connectionId: string;
    grantedScopes: readonly string[];
  }): { accepted: boolean; health: ReferenceConnectionHealth } {
    const connection = this.requireConnection(input.ownerId, input.connectionId);
    const candidate = integrationProviderPolicySchema.safeParse({
      ...connection.policy,
      grantedScopes: input.grantedScopes
    });
    if (!candidate.success) {
      throw new ReferenceProviderConformanceError("unsupported", "Granted scopes are invalid.");
    }
    try {
      const policy = assertIntegrationProviderPolicy(this.manifest, candidate.data);
      connection.policy = policy;
      connection.grantedScopes = [...policy.grantedScopes];
      const observationScopes = this.connectionObservationScopes(connection);
      connection.health = connection.cleanupRequired
        ? "needs_attention"
        : observationScopes.length > 0
          ? "stale"
          : "healthy";
      for (const scope of observationScopes) this.markObservationScopeForRevalidation(scope, true);
      return { accepted: true, health: connection.health };
    } catch (error) {
      if (!(error instanceof IntegrationProviderPolicyError)) throw error;
      connection.grantedScopes = [...candidate.data.grantedScopes];
      connection.health = connection.cleanupRequired ? "needs_attention" : "permission_required";
      for (const scope of this.connectionObservationScopes(connection)) {
        this.markObservationScopeForRevalidation(scope, false);
      }
      return { accepted: false, health: connection.health };
    }
  }

  expireCursor(input: {
    ownerId: string;
    connectionId: string;
    capabilityId: string;
    resourceType: string;
  }): void {
    const connection = this.requireConnection(input.ownerId, input.connectionId);
    const scope = this.requireObservationScope(connection, input);
    if (this.manifest.recovery.cursorExpiry === "not_applicable") {
      throw new ReferenceProviderConformanceError(
        "unsupported",
        "This provider fixture does not use a cursor."
      );
    }
    scope.cursor = null;
    scope.requiredRecoveryMode = this.manifest.recovery.cursorExpiry;
    this.markObservationScopeForRevalidation(scope, true);
  }

  linkSource(input: {
    ownerId: string;
    connectionId: string;
    linkId: string;
    taskId: string;
    capabilityId: string;
    resource: Omit<ReferenceObservedResource, "revision">;
  }): { outcome: "created" | "existing"; linkId: string } {
    this.assertEnabled();
    const ownerId = boundedIdentifier(input.ownerId, "Owner");
    const connection = this.requireConnection(ownerId, input.connectionId);
    this.assertConnectionPolicy(connection);
    const linkId = boundedIdentifier(input.linkId, "Source link");
    const taskId = boundedIdentifier(input.taskId, "Task");
    const capabilityId = boundedIdentifier(input.capabilityId, "Capability");
    if (
      typeof input.resource !== "object" ||
      input.resource === null ||
      Array.isArray(input.resource)
    ) {
      throw new ReferenceProviderConformanceError("unsupported", "Source resource is invalid.");
    }
    if (input.resource.providerInstanceId !== connection.providerInstanceId) {
      throw new ReferenceProviderConformanceError(
        "conflict",
        "A connection cannot link a resource from another provider instance."
      );
    }
    const captureCapability = connection.policy.enabledCapabilities.find(
      (capability) =>
        capability.capabilityId === capabilityId &&
        capability.resourceType === input.resource.resourceType &&
        capability.direction === "capture_link"
    );
    if (!captureCapability) {
      throw new ReferenceProviderConformanceError(
        "unsupported",
        "The connection policy does not enable capture and link for this resource type."
      );
    }
    this.assertCapabilityEnabled(
      captureCapability.capabilityId,
      captureCapability.resourceType,
      captureCapability.direction
    );
    const canonicalResourceKey = this.canonicalResourceKey(ownerId, input.resource);
    if (!this.canonicalResources.has(canonicalResourceKey)) {
      throw new ReferenceProviderConformanceError("not_found", "The source resource is unknown.");
    }
    if (
      ![...this.observations.values()].some(
        (observation) =>
          observation.ownerId === ownerId &&
          observation.connectionId === connection.connectionId &&
          observation.capabilityId === captureCapability.capabilityId &&
          observation.resourceType === captureCapability.resourceType &&
          observation.canonicalResourceKey === canonicalResourceKey
      )
    ) {
      throw new ReferenceProviderConformanceError(
        "not_found",
        "The connection has not observed this source resource."
      );
    }
    const existingResourceLink = [...this.sourceLinks.values()].find(
      (link) => link.canonicalResourceKey === canonicalResourceKey
    );
    if (existingResourceLink && existingResourceLink.taskId !== taskId) {
      throw new ReferenceProviderConformanceError(
        "conflict",
        "The exact provider resource is already linked to an active task."
      );
    }
    if (
      existingResourceLink &&
      (existingResourceLink.capabilityId !== captureCapability.capabilityId ||
        existingResourceLink.resourceType !== captureCapability.resourceType)
    ) {
      throw new ReferenceProviderConformanceError(
        "conflict",
        "The exact provider resource is already linked through another capability."
      );
    }
    if (existingResourceLink) {
      return { outcome: "existing", linkId: existingResourceLink.linkId };
    }

    const existingLinkId = this.sourceLinks.get(connectionKey(ownerId, linkId));
    if (existingLinkId) {
      throw new ReferenceProviderConformanceError(
        "conflict",
        "The source-link identifier is already in use."
      );
    }
    this.localTasks.set(connectionKey(ownerId, taskId), {
      ownerId,
      taskId
    });
    this.sourceLinks.set(connectionKey(ownerId, linkId), {
      ownerId,
      linkId,
      taskId,
      capabilityId: captureCapability.capabilityId,
      resourceType: captureCapability.resourceType,
      canonicalResourceKey
    });
    return { outcome: "created", linkId };
  }

  submitOutboundCommand(input: {
    ownerId: string;
    connectionId: string;
    commandId: string;
    providerInstanceId: string;
    capabilityId: string;
    observationCapabilityId: string | null;
    idempotencyKey: string;
    payloadFingerprint: string;
    operation: ReferenceOutboundOperation;
    resource: Omit<ReferenceObservedResource, "providerInstanceId" | "revision">;
    expectedRevision: ReferenceProviderRevision | null;
  }): {
    outcome: "created" | "existing";
    commandId: string;
    status: ReferenceOutboundCommandStatus;
  } {
    this.assertEnabled();
    const ownerId = boundedIdentifier(input.ownerId, "Owner");
    const connection = this.requireConnection(ownerId, input.connectionId);
    this.assertConnectionPolicy(connection);
    const providerInstanceId = boundedIdentifier(input.providerInstanceId, "Provider instance");
    if (
      !this.options.isProviderInstanceId(providerInstanceId) ||
      providerInstanceId !== connection.providerInstanceId
    ) {
      throw new ReferenceProviderConformanceError(
        "conflict",
        "A connection cannot submit a command to another provider instance."
      );
    }
    const commandId = boundedIdentifier(input.commandId, "Command");
    const capabilityId = boundedIdentifier(input.capabilityId, "Capability");
    const observationCapabilityId =
      input.observationCapabilityId === null
        ? null
        : boundedIdentifier(input.observationCapabilityId, "Observation capability");
    const idempotencyKey = boundedIdentifier(input.idempotencyKey, "Idempotency key");
    const payloadFingerprint = contentFreePayloadFingerprint(input.payloadFingerprint);
    if (
      typeof input.resource !== "object" ||
      input.resource === null ||
      Array.isArray(input.resource)
    ) {
      throw new ReferenceProviderConformanceError("unsupported", "Command resource is invalid.");
    }
    const resourceType = boundedIdentifier(input.resource.resourceType, "Resource type");
    const immutableResourceId = boundedIdentifier(
      input.resource.immutableResourceId,
      "Immutable resource"
    );
    const operation = outboundOperation(input.operation);
    const expectedRevision =
      input.expectedRevision === null ? null : providerRevision(input.expectedRevision);
    const ledgerKey = outboundCommandKey(
      ownerId,
      this.manifest.provider,
      providerInstanceId,
      connection.stableSubject,
      idempotencyKey
    );
    const existing = this.outboundCommands.get(ledgerKey);
    if (existing) {
      if (
        existing.payloadFingerprint !== payloadFingerprint ||
        existing.stableSubject !== connection.stableSubject ||
        existing.capabilityId !== capabilityId ||
        existing.observationCapabilityId !== observationCapabilityId ||
        existing.operation !== operation ||
        existing.resourceType !== resourceType ||
        existing.immutableResourceId !== immutableResourceId ||
        existing.expectedRevision !== expectedRevision
      ) {
        throw new ReferenceProviderConformanceError(
          "conflict",
          "The idempotency key was already used for another command intent."
        );
      }
      return {
        outcome: "existing",
        commandId: existing.commandId,
        status: existing.status
      };
    }

    if (
      [...this.outboundCommands.values()].some(
        (command) => command.ownerId === ownerId && command.commandId === commandId
      )
    ) {
      throw new ReferenceProviderConformanceError(
        "conflict",
        "The outbound command identifier is already in use."
      );
    }
    const operationSupport = this.manifest.lifecycle[operation].command;
    if (operationSupport.support === "unsupported") {
      throw new ReferenceProviderConformanceError(
        "unsupported",
        "The provider manifest does not support this outbound operation."
      );
    }
    const enabledCapability = connection.policy.enabledCapabilities.find(
      (capability) =>
        capability.capabilityId === capabilityId &&
        capability.resourceType === resourceType &&
        capability.direction === operationSupport.direction
    );
    if (!enabledCapability) {
      throw new ReferenceProviderConformanceError(
        "unsupported",
        "The connection policy does not enable this outbound operation."
      );
    }
    this.assertCapabilityEnabled(
      enabledCapability.capabilityId,
      enabledCapability.resourceType,
      enabledCapability.direction
    );
    if (
      operationSupport.direction === "keep_selected_fields_in_sync" &&
      enabledCapability.selectedFields.length === 0
    ) {
      throw new ReferenceProviderConformanceError(
        "unsupported",
        "Selected-field synchronization requires explicit fields."
      );
    }

    if (
      operationSupport.direction === "keep_selected_fields_in_sync" &&
      expectedRevision === null
    ) {
      throw new ReferenceProviderConformanceError(
        "conflict",
        "Selected-field synchronization requires an exact expected provider revision."
      );
    }
    if (expectedRevision !== null && observationCapabilityId === null) {
      throw new ReferenceProviderConformanceError(
        "conflict",
        "An exact expected revision requires its observation capability."
      );
    }
    if (expectedRevision === null && observationCapabilityId !== null) {
      throw new ReferenceProviderConformanceError(
        "unsupported",
        "An observation capability is only valid with an expected provider revision."
      );
    }
    this.assertOutboundReady(connection, observationCapabilityId, resourceType, expectedRevision);
    if (expectedRevision !== null) {
      const canonicalResourceKey = this.canonicalResourceKey(ownerId, {
        providerInstanceId,
        immutableResourceId,
        resourceType
      });
      const observation = [...this.observations.values()].find(
        (candidate) =>
          candidate.ownerId === ownerId &&
          candidate.connectionId === connection.connectionId &&
          candidate.capabilityId === observationCapabilityId &&
          candidate.resourceType === resourceType &&
          candidate.canonicalResourceKey === canonicalResourceKey
      );
      if (!observation) {
        throw new ReferenceProviderConformanceError(
          "not_found",
          "The connection has no confirmed observation for this command target."
        );
      }
      if (observation.revision !== expectedRevision) {
        throw new ReferenceProviderConformanceError(
          "conflict",
          "The expected provider revision does not match this connection's observation."
        );
      }
    }

    this.outboundCommands.set(ledgerKey, {
      ownerId,
      commandId,
      connectionId: connection.connectionId,
      provider: this.manifest.provider,
      providerInstanceId,
      stableSubject: connection.stableSubject,
      capabilityId: enabledCapability.capabilityId,
      observationCapabilityId,
      idempotencyKey,
      payloadFingerprint,
      operation,
      direction: operationSupport.direction,
      resourceType,
      immutableResourceId,
      expectedRevision,
      status: "pending"
    });
    return { outcome: "created", commandId, status: "pending" };
  }

  acknowledgeOutboundCommand(input: {
    ownerId: string;
    connectionId: string;
    providerInstanceId: string;
    idempotencyKey: string;
    acknowledgementId: string;
  }): {
    outcome: "created" | "existing";
    commandId: string;
    status: "provider_acknowledged";
  } {
    const ownerId = boundedIdentifier(input.ownerId, "Owner");
    const connection = this.requireConnection(ownerId, input.connectionId);
    const providerInstanceId = boundedIdentifier(input.providerInstanceId, "Provider instance");
    if (providerInstanceId !== connection.providerInstanceId) {
      throw new ReferenceProviderConformanceError(
        "conflict",
        "A connection cannot acknowledge a command from another provider instance."
      );
    }
    const idempotencyKey = boundedIdentifier(input.idempotencyKey, "Idempotency key");
    const acknowledgementId = boundedIdentifier(input.acknowledgementId, "Acknowledgement");
    const ledgerKey = outboundCommandKey(
      ownerId,
      this.manifest.provider,
      providerInstanceId,
      connection.stableSubject,
      idempotencyKey
    );
    const command = this.outboundCommands.get(ledgerKey);
    if (!command) {
      throw new ReferenceProviderConformanceError(
        "not_found",
        "The outbound command does not exist."
      );
    }
    if (command.stableSubject !== connection.stableSubject) {
      throw new ReferenceProviderConformanceError(
        "conflict",
        "A provider account cannot acknowledge another account's command."
      );
    }
    if (command.status === "cancelled") {
      throw new ReferenceProviderConformanceError(
        "conflict",
        "A cancelled outbound command cannot be acknowledged."
      );
    }
    if (command.status === "provider_conflict" || command.status === "provider_failed") {
      throw new ReferenceProviderConformanceError(
        "conflict",
        "A terminal provider outcome cannot be acknowledged as success."
      );
    }
    const existing = this.outboundAcknowledgements.get(ledgerKey);
    if (existing) {
      if (existing.acknowledgementId !== acknowledgementId) {
        throw new ReferenceProviderConformanceError(
          "conflict",
          "The command already has another provider acknowledgement."
        );
      }
      return {
        outcome: "existing",
        commandId: command.commandId,
        status: "provider_acknowledged"
      };
    }

    command.status = "provider_acknowledged";
    this.outboundAcknowledgements.set(ledgerKey, {
      ownerId,
      commandId: command.commandId,
      connectionId: connection.connectionId,
      providerInstanceId,
      idempotencyKey,
      acknowledgementId
    });
    return {
      outcome: "created",
      commandId: command.commandId,
      status: "provider_acknowledged"
    };
  }

  recordOutboundCommandOutcome(input: {
    ownerId: string;
    connectionId: string;
    providerInstanceId: string;
    idempotencyKey: string;
    outcome: "provider_conflict" | "provider_failed";
  }): {
    outcome: "created" | "existing";
    commandId: string;
    status: "provider_conflict" | "provider_failed";
  } {
    if (input.outcome !== "provider_conflict" && input.outcome !== "provider_failed") {
      throw new ReferenceProviderConformanceError(
        "unsupported",
        "Provider command outcome is invalid."
      );
    }
    const ownerId = boundedIdentifier(input.ownerId, "Owner");
    const connection = this.requireConnection(ownerId, input.connectionId);
    const providerInstanceId = boundedIdentifier(input.providerInstanceId, "Provider instance");
    if (providerInstanceId !== connection.providerInstanceId) {
      throw new ReferenceProviderConformanceError(
        "conflict",
        "A connection cannot resolve a command from another provider instance."
      );
    }
    const idempotencyKey = boundedIdentifier(input.idempotencyKey, "Idempotency key");
    const ledgerKey = outboundCommandKey(
      ownerId,
      this.manifest.provider,
      providerInstanceId,
      connection.stableSubject,
      idempotencyKey
    );
    const command = this.outboundCommands.get(ledgerKey);
    if (!command) {
      throw new ReferenceProviderConformanceError(
        "not_found",
        "The outbound command does not exist."
      );
    }
    if (command.status === input.outcome) {
      return { outcome: "existing", commandId: command.commandId, status: input.outcome };
    }
    if (command.status !== "pending") {
      throw new ReferenceProviderConformanceError(
        "conflict",
        "The outbound command already has another terminal outcome."
      );
    }
    command.status = input.outcome;
    return { outcome: "created", commandId: command.commandId, status: input.outcome };
  }

  disconnect(input: {
    ownerId: string;
    connectionId: string;
    remoteRevocation: "succeeded" | "failed";
    localCleanup: "succeeded" | "failed";
  }): { disconnected: boolean; remoteRevocation: "succeeded" | "failed" } {
    if (input.localCleanup !== "succeeded" && input.localCleanup !== "failed") {
      throw new ReferenceProviderConformanceError(
        "unsupported",
        "Local cleanup outcome is invalid."
      );
    }
    if (input.remoteRevocation !== "succeeded" && input.remoteRevocation !== "failed") {
      throw new ReferenceProviderConformanceError(
        "unsupported",
        "Remote revocation outcome is invalid."
      );
    }
    const connection = this.requireConnection(input.ownerId, input.connectionId);
    this.disconnectReceipts.push({
      ownerId: connection.ownerId,
      connectionId: connection.connectionId,
      localCleanup: input.localCleanup,
      remoteRevocation: input.remoteRevocation
    });
    if (input.localCleanup === "failed") {
      connection.cleanupRequired = true;
      connection.health = "needs_attention";
      for (const scope of this.connectionObservationScopes(connection)) {
        this.pendingReconciliations.delete(this.observationScopeKey(scope));
      }
      return { disconnected: false, remoteRevocation: input.remoteRevocation };
    }

    this.connections.delete(connectionKey(connection.ownerId, connection.connectionId));
    this.subjects.delete(
      `${this.manifest.provider}\u0000${connection.providerInstanceId}\u0000${connection.stableSubject}`
    );
    const connectionPrefix = `${connectionKey(connection.ownerId, connection.connectionId)}\u0000`;
    for (const key of this.pendingReconciliations) {
      if (key.startsWith(connectionPrefix)) this.pendingReconciliations.delete(key);
    }
    for (const key of this.observationScopes.keys()) {
      if (key.startsWith(connectionPrefix)) this.observationScopes.delete(key);
    }
    for (const [key, observation] of this.observations) {
      if (
        observation.ownerId === connection.ownerId &&
        observation.connectionId === connection.connectionId
      ) {
        this.observations.delete(key);
      }
    }
    for (const command of this.outboundCommands.values()) {
      if (
        command.ownerId === connection.ownerId &&
        command.connectionId === connection.connectionId &&
        command.status === "pending"
      ) {
        command.status = "cancelled";
      }
    }
    this.pruneUnreferencedResources(connection.ownerId);
    return { disconnected: true, remoteRevocation: input.remoteRevocation };
  }

  deleteOwner(ownerIdInput: string): {
    connections: number;
    observationScopes: number;
    subjects: number;
    canonicalResources: number;
    observations: number;
    localTasks: number;
    sourceLinks: number;
    deliveryReceipts: number;
    pendingReconciliations: number;
    disconnectReceipts: number;
    outboundCommands: number;
    pendingOutboundCommands: number;
    outboundAcknowledgements: number;
  } {
    const ownerId = boundedIdentifier(ownerIdInput, "Owner");
    const deleted = {
      connections: 0,
      observationScopes: 0,
      subjects: 0,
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
    };

    for (const [key, connection] of this.connections) {
      if (connection.ownerId !== ownerId) continue;
      this.connections.delete(key);
      deleted.connections += 1;
    }
    for (const [key, scope] of this.observationScopes) {
      if (scope.ownerId !== ownerId) continue;
      this.observationScopes.delete(key);
      deleted.observationScopes += 1;
    }
    for (const [key, subject] of this.subjects) {
      if (subject.ownerId !== ownerId) continue;
      this.subjects.delete(key);
      deleted.subjects += 1;
    }
    for (const [key, resource] of this.canonicalResources) {
      if (resource.ownerId !== ownerId) continue;
      this.canonicalResources.delete(key);
      deleted.canonicalResources += 1;
    }
    for (const [key, observation] of this.observations) {
      if (observation.ownerId !== ownerId) continue;
      this.observations.delete(key);
      deleted.observations += 1;
    }
    for (const [key, task] of this.localTasks) {
      if (task.ownerId !== ownerId) continue;
      this.localTasks.delete(key);
      deleted.localTasks += 1;
    }
    for (const [key, link] of this.sourceLinks) {
      if (link.ownerId !== ownerId) continue;
      this.sourceLinks.delete(key);
      deleted.sourceLinks += 1;
    }
    for (const [key, receipt] of this.deliveryReceipts) {
      if (receipt.ownerId !== ownerId) continue;
      this.deliveryReceipts.delete(key);
      deleted.deliveryReceipts += 1;
    }
    for (const key of this.pendingReconciliations) {
      if (!key.startsWith(`${ownerId}\u0000`)) continue;
      this.pendingReconciliations.delete(key);
      deleted.pendingReconciliations += 1;
    }
    for (const [key, command] of this.outboundCommands) {
      if (command.ownerId !== ownerId) continue;
      this.outboundCommands.delete(key);
      deleted.outboundCommands += 1;
      if (command.status === "pending") deleted.pendingOutboundCommands += 1;
    }
    for (const [key, acknowledgement] of this.outboundAcknowledgements) {
      if (acknowledgement.ownerId !== ownerId) continue;
      this.outboundAcknowledgements.delete(key);
      deleted.outboundAcknowledgements += 1;
    }
    for (let index = this.disconnectReceipts.length - 1; index >= 0; index -= 1) {
      if (this.disconnectReceipts[index]?.ownerId !== ownerId) continue;
      this.disconnectReceipts.splice(index, 1);
      deleted.disconnectReceipts += 1;
    }
    return deleted;
  }

  snapshot(ownerIdInput: string): ReferenceProviderSnapshot {
    const ownerId = boundedIdentifier(ownerIdInput, "Owner");
    this.pruneExpiredDeliveryReceipts(this.currentTimeMilliseconds());
    const connections = this.ownerConnections(ownerId)
      .map((connection) => ({
        connectionId: connection.connectionId,
        providerInstanceId: connection.providerInstanceId,
        stableSubject: connection.stableSubject,
        health: connection.health,
        grantedScopes: [...connection.grantedScopes]
      }))
      .sort((left, right) => left.connectionId.localeCompare(right.connectionId));
    const observationScopes = [...this.observationScopes.values()]
      .filter((scope) => scope.ownerId === ownerId)
      .map(
        ({
          connectionId,
          capabilityId,
          resourceType,
          cursor,
          lastHintSequence,
          hasAuthoritativeBaseline,
          requiresRevalidation,
          requiredRecoveryMode
        }) => ({
          connectionId,
          capabilityId,
          resourceType,
          cursor,
          lastHintSequence,
          hasAuthoritativeBaseline,
          requiresRevalidation,
          requiredRecoveryMode
        })
      )
      .sort((left, right) =>
        [left.connectionId, left.capabilityId, left.resourceType]
          .join("\u0000")
          .localeCompare(
            [right.connectionId, right.capabilityId, right.resourceType].join("\u0000")
          )
      );
    const canonicalResources = [...this.canonicalResources.values()]
      .filter((resource) => resource.ownerId === ownerId)
      .map((resource) => ({
        key: resource.key,
        providerInstanceId: resource.providerInstanceId,
        immutableResourceId: resource.immutableResourceId,
        resourceType: resource.resourceType,
        observationCount: [...this.observations.values()].filter(
          (observation) => observation.canonicalResourceKey === resource.key
        ).length,
        linkedTaskCount: new Set(
          [...this.sourceLinks.values()]
            .filter((link) => link.canonicalResourceKey === resource.key)
            .map((link) => link.taskId)
        ).size,
        sourceLinkCount: [...this.sourceLinks.values()].filter(
          (link) => link.canonicalResourceKey === resource.key
        ).length
      }))
      .sort((left, right) => left.key.localeCompare(right.key));
    const observations = [...this.observations.values()]
      .filter((observation) => observation.ownerId === ownerId)
      .map(({ connectionId, capabilityId, resourceType, canonicalResourceKey, revision }) => ({
        connectionId,
        capabilityId,
        resourceType,
        canonicalResourceKey,
        revision
      }))
      .sort((left, right) =>
        [left.connectionId, left.capabilityId, left.resourceType, left.canonicalResourceKey]
          .join("\u0000")
          .localeCompare(
            [
              right.connectionId,
              right.capabilityId,
              right.resourceType,
              right.canonicalResourceKey
            ].join("\u0000")
          )
      );
    const localTasks = [...this.localTasks.values()]
      .filter((task) => task.ownerId === ownerId)
      .map(({ taskId }) => ({ taskId }))
      .sort((left, right) => left.taskId.localeCompare(right.taskId));
    const sourceLinks = [...this.sourceLinks.values()]
      .filter((link) => link.ownerId === ownerId)
      .map(({ linkId, taskId, capabilityId, resourceType, canonicalResourceKey }) => ({
        linkId,
        taskId,
        capabilityId,
        resourceType,
        canonicalResourceKey
      }))
      .sort((left, right) => left.linkId.localeCompare(right.linkId));
    const deliveryReceipts = [...this.deliveryReceipts.values()].filter(
      (receipt) => receipt.ownerId === ownerId
    );
    const pendingReconciliations = [...this.pendingReconciliations].filter((key) =>
      key.startsWith(`${ownerId}\u0000`)
    );
    const outboundCommands = [...this.outboundCommands.values()]
      .filter((command) => command.ownerId === ownerId)
      .map(
        ({
          commandId,
          connectionId,
          provider,
          providerInstanceId,
          capabilityId,
          observationCapabilityId,
          idempotencyKey,
          operation,
          status
        }) => ({
          commandId,
          connectionId,
          provider,
          providerInstanceId,
          capabilityId,
          observationCapabilityId,
          idempotencyKey,
          operation,
          status
        })
      )
      .sort((left, right) => left.commandId.localeCompare(right.commandId));
    const outboundAcknowledgements = [...this.outboundAcknowledgements.values()]
      .filter((acknowledgement) => acknowledgement.ownerId === ownerId)
      .map(
        ({ commandId, connectionId, providerInstanceId, idempotencyKey, acknowledgementId }) => ({
          commandId,
          connectionId,
          providerInstanceId,
          idempotencyKey,
          acknowledgementId
        })
      )
      .sort((left, right) => left.commandId.localeCompare(right.commandId));
    const disconnectReceipts = this.disconnectReceipts
      .filter((receipt) => receipt.ownerId === ownerId)
      .map(({ connectionId, localCleanup, remoteRevocation }) => ({
        connectionId,
        localCleanup,
        remoteRevocation
      }));

    return {
      counts: {
        connections: connections.length,
        observationScopes: observationScopes.length,
        canonicalResources: canonicalResources.length,
        observations: observations.length,
        localTasks: localTasks.length,
        sourceLinks: sourceLinks.length,
        deliveryReceipts: deliveryReceipts.length,
        pendingReconciliations: pendingReconciliations.length,
        disconnectReceipts: disconnectReceipts.length,
        outboundCommands: outboundCommands.length,
        pendingOutboundCommands: outboundCommands.filter(({ status }) => status === "pending")
          .length,
        outboundAcknowledgements: outboundAcknowledgements.length
      },
      connections,
      observationScopes,
      canonicalResources,
      observations,
      localTasks,
      sourceLinks,
      outboundCommands,
      outboundAcknowledgements,
      disconnectReceipts
    };
  }

  private assertEnabled(): void {
    if (!this.platformEnabled || !this.providerEnabled) {
      throw new ReferenceProviderConformanceError(
        "disabled",
        "Provider work is disabled by its default-off gates."
      );
    }
  }

  private requireConnection(ownerIdInput: string, connectionIdInput: string): StoredConnection {
    const ownerId = boundedIdentifier(ownerIdInput, "Owner");
    const connectionId = boundedIdentifier(connectionIdInput, "Connection");
    const connection = this.connections.get(connectionKey(ownerId, connectionId));
    if (!connection) {
      throw new ReferenceProviderConformanceError("not_found", "The connection does not exist.");
    }
    return connection;
  }

  private assertConnectionPolicy(connection: StoredConnection): void {
    try {
      assertIntegrationProviderPolicy(this.manifest, {
        ...connection.policy,
        grantedScopes: connection.grantedScopes
      });
    } catch (error) {
      if (!(error instanceof IntegrationProviderPolicyError)) throw error;
      throw new ReferenceProviderConformanceError(
        "permission_required",
        "The connection no longer has its declared permissions."
      );
    }
  }

  private assertOutboundReady(
    connection: StoredConnection,
    observationCapabilityId: string | null,
    resourceType: string,
    expectedRevision: ReferenceProviderRevision | null
  ): void {
    if (connection.cleanupRequired) {
      throw new ReferenceProviderConformanceError(
        "recovery_required",
        "Outbound work requires a connection that does not need cleanup attention."
      );
    }
    if (expectedRevision === null || observationCapabilityId === null) return;
    const scope = this.observationScopes.get(
      observationScopeKey(
        connection.ownerId,
        connection.connectionId,
        observationCapabilityId,
        resourceType
      )
    );
    if (
      !scope ||
      !scope.hasAuthoritativeBaseline ||
      scope.requiresRevalidation ||
      scope.requiredRecoveryMode !== null
    ) {
      throw new ReferenceProviderConformanceError(
        "recovery_required",
        "Outbound work requires a healthy, authoritatively reconciled observation scope."
      );
    }
  }

  private assertCapabilityEnabled(
    capabilityId: string,
    resourceType: string,
    direction: IntegrationDirection
  ): void {
    if (
      this.disabledCapabilityDirections.has(
        capabilityGateKey(capabilityId, resourceType, direction)
      )
    ) {
      throw new ReferenceProviderConformanceError(
        "disabled",
        "This provider capability direction is disabled by its kill switch."
      );
    }
  }

  private assertPolicyCapabilitiesEnabled(policy: IntegrationProviderPolicy): void {
    for (const capability of policy.enabledCapabilities) {
      this.assertCapabilityEnabled(
        capability.capabilityId,
        capability.resourceType,
        capability.direction
      );
    }
  }

  private assertPolicyCapabilityEnabled(
    policy: IntegrationProviderPolicy,
    scopeInput: { capabilityId: string; resourceType: string },
    direction: IntegrationDirection
  ): { capabilityId: string; resourceType: string; direction: IntegrationDirection } {
    const capabilityId = boundedIdentifier(scopeInput.capabilityId, "Capability");
    const resourceType = boundedIdentifier(scopeInput.resourceType, "Resource type");
    const capability = policy.enabledCapabilities.find(
      (candidate) =>
        candidate.capabilityId === capabilityId &&
        candidate.resourceType === resourceType &&
        candidate.direction === direction
    );
    if (!capability) {
      throw new ReferenceProviderConformanceError(
        "unsupported",
        `The connection policy does not enable ${direction} for this capability and resource.`
      );
    }
    this.assertCapabilityEnabled(capabilityId, resourceType, direction);
    return { capabilityId, resourceType, direction };
  }

  private requireObservationScope(
    connection: StoredConnection,
    scopeInput: { capabilityId: string; resourceType: string }
  ): StoredObservationScope {
    const scope = this.assertPolicyCapabilityEnabled(connection.policy, scopeInput, "observe");
    const stored = this.observationScopes.get(
      observationScopeKey(
        connection.ownerId,
        connection.connectionId,
        scope.capabilityId,
        scope.resourceType
      )
    );
    if (!stored) {
      throw new ReferenceProviderConformanceError(
        "unsupported",
        "The connection has no registered state for this observation scope."
      );
    }
    return stored;
  }

  private observationScopeKey(scope: StoredObservationScope): string {
    return observationScopeKey(
      scope.ownerId,
      scope.connectionId,
      scope.capabilityId,
      scope.resourceType
    );
  }

  private connectionObservationScopes(connection: StoredConnection): StoredObservationScope[] {
    return [...this.observationScopes.values()].filter(
      (scope) =>
        scope.ownerId === connection.ownerId && scope.connectionId === connection.connectionId
    );
  }

  private markObservationScopeForRevalidation(
    scope: StoredObservationScope,
    schedule: boolean
  ): void {
    scope.requiresRevalidation = true;
    const scopeKey = this.observationScopeKey(scope);
    if (schedule && this.canScheduleObservationScope(scope)) {
      this.pendingReconciliations.add(scopeKey);
    } else this.pendingReconciliations.delete(scopeKey);
    const connection = this.connections.get(connectionKey(scope.ownerId, scope.connectionId));
    if (connection && !connection.cleanupRequired && connection.health !== "permission_required") {
      connection.health = "stale";
    }
  }

  private canScheduleObservationScope(scope: StoredObservationScope): boolean {
    if (!this.platformEnabled || !this.providerEnabled) return false;
    if (
      this.disabledCapabilityDirections.has(
        capabilityGateKey(scope.capabilityId, scope.resourceType, "observe")
      )
    ) {
      return false;
    }
    const connection = this.connections.get(connectionKey(scope.ownerId, scope.connectionId));
    return Boolean(
      connection && !connection.cleanupRequired && connection.health !== "permission_required"
    );
  }

  private currentTimeMilliseconds(): number {
    const now = this.options.nowMilliseconds?.() ?? Date.now();
    if (!Number.isSafeInteger(now) || now < 0) {
      throw new ReferenceProviderConformanceError("unsupported", "Current time is invalid.");
    }
    return now;
  }

  private pruneExpiredDeliveryReceipts(nowMilliseconds: number): void {
    const retentionDays = this.manifest.privacy.deliveryReceiptRetentionDays;
    if (retentionDays === null) return;
    const retentionMilliseconds = retentionDays * 24 * 60 * 60 * 1_000;
    const cutoff = nowMilliseconds - retentionMilliseconds;
    for (const [key, receipt] of this.deliveryReceipts) {
      if (receipt.receivedAtMilliseconds <= cutoff) this.deliveryReceipts.delete(key);
    }
  }

  private normalizeResource(
    connection: StoredConnection,
    scope: { capabilityId: string; resourceType: string },
    resourceInput: ReferenceObservedResource
  ): NormalizedObservedResource {
    if (
      typeof resourceInput !== "object" ||
      resourceInput === null ||
      Array.isArray(resourceInput)
    ) {
      throw new ReferenceProviderConformanceError("unsupported", "Observed resource is invalid.");
    }
    const resource: ReferenceObservedResource = {
      providerInstanceId: boundedIdentifier(resourceInput.providerInstanceId, "Provider instance"),
      immutableResourceId: boundedIdentifier(
        resourceInput.immutableResourceId,
        "Immutable resource"
      ),
      resourceType: boundedIdentifier(resourceInput.resourceType, "Resource type"),
      revision: providerRevision(resourceInput.revision)
    };
    if (!this.options.isProviderInstanceId(resource.providerInstanceId)) {
      throw new ReferenceProviderConformanceError(
        "unsupported",
        "The provider instance is not declared by this fixture."
      );
    }
    if (resource.providerInstanceId !== connection.providerInstanceId) {
      throw new ReferenceProviderConformanceError(
        "conflict",
        "A connection cannot observe a resource from another provider instance."
      );
    }
    if (resource.resourceType !== scope.resourceType) {
      throw new ReferenceProviderConformanceError(
        "conflict",
        "An authoritative response cannot cross its declared observation resource scope."
      );
    }
    return {
      ...resource,
      ownerId: connection.ownerId,
      key: this.canonicalResourceKey(connection.ownerId, resource)
    };
  }

  private hasStaleObservationScope(connection: StoredConnection): boolean {
    return this.connectionObservationScopes(connection).some(
      (scope) => scope.requiresRevalidation || scope.requiredRecoveryMode !== null
    );
  }

  private canonicalResourceKey(
    ownerId: string,
    resource: Omit<ReferenceObservedResource, "revision">
  ): string {
    return [
      ownerId,
      this.manifest.provider,
      boundedIdentifier(resource.providerInstanceId, "Provider instance"),
      boundedIdentifier(resource.resourceType, "Resource type"),
      boundedIdentifier(resource.immutableResourceId, "Immutable resource")
    ].join("\u0000");
  }

  private ownerConnections(ownerId: string): StoredConnection[] {
    return [...this.connections.values()].filter((connection) => connection.ownerId === ownerId);
  }

  private pruneUnreferencedResources(ownerId: string): void {
    for (const [key, resource] of this.canonicalResources) {
      if (resource.ownerId !== ownerId) continue;
      const observed = [...this.observations.values()].some(
        (observation) => observation.canonicalResourceKey === key
      );
      const linked = [...this.sourceLinks.values()].some(
        (link) => link.canonicalResourceKey === key
      );
      if (!observed && !linked) this.canonicalResources.delete(key);
    }
  }
}
