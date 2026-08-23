import {
  assertIntegrationProviderPolicy,
  IntegrationProviderPolicyError,
  type IntegrationProviderPolicy,
  type ReadonlyIntegrationProviderManifest
} from "../../src/integrations/provider-manifest";

export type ReferenceConnectionHealth =
  "healthy" | "stale" | "permission_required" | "needs_attention";

export type ReferenceHintOutcome = "accepted" | "out_of_order" | "duplicate";

export interface ReferenceObservedResource {
  providerInstanceId: string;
  immutableResourceId: string;
  resourceType: string;
  revision: number;
}

export interface ReferenceProviderSnapshot {
  counts: {
    connections: number;
    canonicalResources: number;
    observations: number;
    localTasks: number;
    sourceLinks: number;
    deliveryReceipts: number;
    pendingReconciliations: number;
    disconnectReceipts: number;
  };
  connections: Array<{
    connectionId: string;
    providerInstanceId: string;
    stableSubject: string;
    health: ReferenceConnectionHealth;
    cursor: string | null;
    grantedScopes: string[];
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
    canonicalResourceKey: string;
    revision: number;
  }>;
  localTasks: Array<{ taskId: string }>;
  sourceLinks: Array<{
    linkId: string;
    taskId: string;
    canonicalResourceKey: string;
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
  cursor: string | null;
  requiredRecoveryMode: "full_refetch" | "restart_pagination" | null;
  lastHintSequence: number | null;
};

type StoredCanonicalResource = ReferenceObservedResource & {
  ownerId: string;
  key: string;
};

type StoredObservation = {
  ownerId: string;
  connectionId: string;
  canonicalResourceKey: string;
  revision: number;
};

type StoredLocalTask = {
  ownerId: string;
  taskId: string;
};

type StoredSourceLink = {
  ownerId: string;
  linkId: string;
  taskId: string;
  canonicalResourceKey: string;
};

type StoredDeliveryReceipt = {
  ownerId: string;
  connectionId: string;
  deliveryId: string;
  sequence: number;
  outcome: Exclude<ReferenceHintOutcome, "duplicate">;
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

function boundedIdentifier(value: string, label: string): string {
  const normalized = value.trim();
  if (!normalized || normalized.length > 500 || normalized.includes("\u0000")) {
    throw new ReferenceProviderConformanceError("unsupported", `${label} is invalid.`);
  }
  return normalized;
}

function connectionKey(ownerId: string, connectionId: string): string {
  return `${ownerId}\u0000${connectionId}`;
}

function observationKey(
  ownerId: string,
  connectionId: string,
  canonicalResourceKey: string
): string {
  return `${ownerId}\u0000${connectionId}\u0000${canonicalResourceKey}`;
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
  private readonly subjects = new Map<string, { ownerId: string; connectionId: string }>();
  private readonly canonicalResources = new Map<string, StoredCanonicalResource>();
  private readonly observations = new Map<string, StoredObservation>();
  private readonly localTasks = new Map<string, StoredLocalTask>();
  private readonly sourceLinks = new Map<string, StoredSourceLink>();
  private readonly deliveryReceipts = new Map<string, StoredDeliveryReceipt>();
  private readonly pendingReconciliations = new Set<string>();
  private readonly disconnectReceipts: StoredDisconnectReceipt[] = [];

  constructor(
    readonly manifest: ReadonlyIntegrationProviderManifest,
    private readonly options: Readonly<{
      isProviderInstanceId: (value: string) => boolean;
    }>
  ) {}

  setGateState(input: { platformEnabled: boolean; providerEnabled: boolean }): void {
    this.platformEnabled = input.platformEnabled;
    this.providerEnabled = input.providerEnabled;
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

    this.connections.set(connectionKey(ownerId, proposedConnectionId), {
      ownerId,
      connectionId: proposedConnectionId,
      providerInstanceId,
      stableSubject,
      policy,
      grantedScopes: [...policy.grantedScopes],
      health: "healthy",
      cursor: null,
      requiredRecoveryMode: null,
      lastHintSequence: null
    });
    this.subjects.set(subjectKey, { ownerId, connectionId: proposedConnectionId });
    return { outcome: "created", connectionId: proposedConnectionId };
  }

  authoritativeReconcile(input: {
    ownerId: string;
    connectionId: string;
    mode: "incremental" | "full" | "restart_pagination";
    cursor: string;
    resources: readonly ReferenceObservedResource[];
  }): ReferenceProviderSnapshot {
    this.assertEnabled();
    const connection = this.requireConnection(input.ownerId, input.connectionId);
    this.assertConnectionPolicy(connection);
    const requiredMode =
      connection.requiredRecoveryMode === "full_refetch" ? "full" : connection.requiredRecoveryMode;
    if (requiredMode && input.mode !== requiredMode) {
      throw new ReferenceProviderConformanceError(
        "recovery_required",
        requiredMode === "full"
          ? "Cursor expiry requires an authoritative full recovery."
          : "Cursor expiry requires an authoritative pagination restart."
      );
    }
    const cursor = boundedIdentifier(input.cursor, "Cursor");
    const normalizedResources = input.resources.map((resource) =>
      this.normalizeResource(connection, resource)
    );
    const canonicalKeys = normalizedResources.map(({ key }) => key);
    if (new Set(canonicalKeys).size !== canonicalKeys.length) {
      throw new ReferenceProviderConformanceError(
        "conflict",
        "An authoritative provider response contains a duplicate canonical resource."
      );
    }

    if (input.mode === "full" || input.mode === "restart_pagination") {
      for (const [key, observation] of this.observations) {
        if (
          observation.ownerId === connection.ownerId &&
          observation.connectionId === connection.connectionId
        ) {
          this.observations.delete(key);
        }
      }
    }
    for (const resource of normalizedResources) {
      this.canonicalResources.set(resource.key, resource);
      this.observations.set(
        observationKey(connection.ownerId, connection.connectionId, resource.key),
        {
          ownerId: connection.ownerId,
          connectionId: connection.connectionId,
          canonicalResourceKey: resource.key,
          revision: resource.revision
        }
      );
    }

    connection.cursor = cursor;
    connection.requiredRecoveryMode = null;
    connection.health = "healthy";
    this.pendingReconciliations.delete(connectionKey(connection.ownerId, connection.connectionId));
    this.pruneUnreferencedResources(connection.ownerId);
    return this.snapshot(connection.ownerId);
  }

  receiveHint(input: {
    ownerId: string;
    connectionId: string;
    deliveryId: string;
    sequence: number;
  }): { outcome: ReferenceHintOutcome; scheduled: boolean } {
    this.assertEnabled();
    const connection = this.requireConnection(input.ownerId, input.connectionId);
    this.assertConnectionPolicy(connection);
    const deliveryId = boundedIdentifier(input.deliveryId, "Delivery");
    if (!Number.isSafeInteger(input.sequence) || input.sequence < 0) {
      throw new ReferenceProviderConformanceError("unsupported", "Hint sequence is invalid.");
    }
    const deliveryKey = [
      connection.ownerId,
      this.manifest.provider,
      connection.providerInstanceId,
      deliveryId
    ].join("\u0000");
    if (this.deliveryReceipts.has(deliveryKey)) {
      return { outcome: "duplicate", scheduled: false };
    }

    const outcome: Exclude<ReferenceHintOutcome, "duplicate"> =
      connection.lastHintSequence !== null && input.sequence < connection.lastHintSequence
        ? "out_of_order"
        : "accepted";
    connection.lastHintSequence = Math.max(connection.lastHintSequence ?? -1, input.sequence);
    this.deliveryReceipts.set(deliveryKey, {
      ownerId: connection.ownerId,
      connectionId: connection.connectionId,
      deliveryId,
      sequence: input.sequence,
      outcome
    });
    const pendingKey = connectionKey(connection.ownerId, connection.connectionId);
    const scheduled = !this.pendingReconciliations.has(pendingKey);
    this.pendingReconciliations.add(pendingKey);
    return { outcome, scheduled };
  }

  replaceGrantedScopes(input: {
    ownerId: string;
    connectionId: string;
    grantedScopes: readonly string[];
  }): { accepted: boolean; health: ReferenceConnectionHealth } {
    const connection = this.requireConnection(input.ownerId, input.connectionId);
    connection.grantedScopes = [...input.grantedScopes];
    try {
      connection.policy = assertIntegrationProviderPolicy(this.manifest, {
        ...connection.policy,
        grantedScopes: connection.grantedScopes
      });
      connection.health = "stale";
      return { accepted: true, health: connection.health };
    } catch (error) {
      if (!(error instanceof IntegrationProviderPolicyError)) throw error;
      connection.health = "permission_required";
      return { accepted: false, health: connection.health };
    }
  }

  expireCursor(input: { ownerId: string; connectionId: string }): void {
    const connection = this.requireConnection(input.ownerId, input.connectionId);
    if (this.manifest.recovery.cursorExpiry === "not_applicable") {
      throw new ReferenceProviderConformanceError(
        "unsupported",
        "This provider fixture does not use a cursor."
      );
    }
    connection.cursor = null;
    connection.requiredRecoveryMode = this.manifest.recovery.cursorExpiry;
    connection.health = "stale";
    this.pendingReconciliations.add(connectionKey(connection.ownerId, connection.connectionId));
  }

  linkSource(input: {
    ownerId: string;
    connectionId: string;
    linkId: string;
    taskId: string;
    resource: Omit<ReferenceObservedResource, "revision">;
  }): { outcome: "created" | "existing"; linkId: string } {
    this.assertEnabled();
    const ownerId = boundedIdentifier(input.ownerId, "Owner");
    const connection = this.requireConnection(ownerId, input.connectionId);
    this.assertConnectionPolicy(connection);
    const linkId = boundedIdentifier(input.linkId, "Source link");
    const taskId = boundedIdentifier(input.taskId, "Task");
    if (input.resource.providerInstanceId !== connection.providerInstanceId) {
      throw new ReferenceProviderConformanceError(
        "conflict",
        "A connection cannot link a resource from another provider instance."
      );
    }
    const captureEnabled = connection.policy.enabledCapabilities.some(
      (capability) =>
        capability.resourceType === input.resource.resourceType &&
        capability.direction === "capture_link"
    );
    if (!captureEnabled) {
      throw new ReferenceProviderConformanceError(
        "unsupported",
        "The connection policy does not enable capture and link for this resource type."
      );
    }
    const canonicalResourceKey = this.canonicalResourceKey(ownerId, input.resource);
    if (!this.canonicalResources.has(canonicalResourceKey)) {
      throw new ReferenceProviderConformanceError("not_found", "The source resource is unknown.");
    }
    if (
      !this.observations.has(observationKey(ownerId, connection.connectionId, canonicalResourceKey))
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
      canonicalResourceKey
    });
    return { outcome: "created", linkId };
  }

  disconnect(input: {
    ownerId: string;
    connectionId: string;
    remoteRevocation: "succeeded" | "failed";
    localCleanup: "succeeded" | "failed";
  }): { disconnected: boolean; remoteRevocation: "succeeded" | "failed" } {
    const connection = this.requireConnection(input.ownerId, input.connectionId);
    this.disconnectReceipts.push({
      ownerId: connection.ownerId,
      connectionId: connection.connectionId,
      localCleanup: input.localCleanup,
      remoteRevocation: input.remoteRevocation
    });
    if (input.localCleanup === "failed") {
      connection.health = "needs_attention";
      return { disconnected: false, remoteRevocation: input.remoteRevocation };
    }

    this.connections.delete(connectionKey(connection.ownerId, connection.connectionId));
    this.subjects.delete(
      `${this.manifest.provider}\u0000${connection.providerInstanceId}\u0000${connection.stableSubject}`
    );
    this.pendingReconciliations.delete(connectionKey(connection.ownerId, connection.connectionId));
    for (const [key, observation] of this.observations) {
      if (
        observation.ownerId === connection.ownerId &&
        observation.connectionId === connection.connectionId
      ) {
        this.observations.delete(key);
      }
    }
    this.pruneUnreferencedResources(connection.ownerId);
    return { disconnected: true, remoteRevocation: input.remoteRevocation };
  }

  deleteOwner(ownerIdInput: string): {
    connections: number;
    subjects: number;
    canonicalResources: number;
    observations: number;
    localTasks: number;
    sourceLinks: number;
    deliveryReceipts: number;
    pendingReconciliations: number;
    disconnectReceipts: number;
  } {
    const ownerId = boundedIdentifier(ownerIdInput, "Owner");
    const deleted = {
      connections: 0,
      subjects: 0,
      canonicalResources: 0,
      observations: 0,
      localTasks: 0,
      sourceLinks: 0,
      deliveryReceipts: 0,
      pendingReconciliations: 0,
      disconnectReceipts: 0
    };

    for (const [key, connection] of this.connections) {
      if (connection.ownerId !== ownerId) continue;
      this.connections.delete(key);
      deleted.connections += 1;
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
    for (let index = this.disconnectReceipts.length - 1; index >= 0; index -= 1) {
      if (this.disconnectReceipts[index]?.ownerId !== ownerId) continue;
      this.disconnectReceipts.splice(index, 1);
      deleted.disconnectReceipts += 1;
    }
    return deleted;
  }

  snapshot(ownerIdInput: string): ReferenceProviderSnapshot {
    const ownerId = boundedIdentifier(ownerIdInput, "Owner");
    const connections = this.ownerConnections(ownerId)
      .map((connection) => ({
        connectionId: connection.connectionId,
        providerInstanceId: connection.providerInstanceId,
        stableSubject: connection.stableSubject,
        health: connection.health,
        cursor: connection.cursor,
        grantedScopes: [...connection.grantedScopes]
      }))
      .sort((left, right) => left.connectionId.localeCompare(right.connectionId));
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
      .map(({ connectionId, canonicalResourceKey, revision }) => ({
        connectionId,
        canonicalResourceKey,
        revision
      }))
      .sort((left, right) =>
        `${left.connectionId}\u0000${left.canonicalResourceKey}`.localeCompare(
          `${right.connectionId}\u0000${right.canonicalResourceKey}`
        )
      );
    const localTasks = [...this.localTasks.values()]
      .filter((task) => task.ownerId === ownerId)
      .map(({ taskId }) => ({ taskId }))
      .sort((left, right) => left.taskId.localeCompare(right.taskId));
    const sourceLinks = [...this.sourceLinks.values()]
      .filter((link) => link.ownerId === ownerId)
      .map(({ linkId, taskId, canonicalResourceKey }) => ({
        linkId,
        taskId,
        canonicalResourceKey
      }))
      .sort((left, right) => left.linkId.localeCompare(right.linkId));
    const deliveryReceipts = [...this.deliveryReceipts.values()].filter(
      (receipt) => receipt.ownerId === ownerId
    );
    const pendingReconciliations = [...this.pendingReconciliations].filter((key) =>
      key.startsWith(`${ownerId}\u0000`)
    );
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
        canonicalResources: canonicalResources.length,
        observations: observations.length,
        localTasks: localTasks.length,
        sourceLinks: sourceLinks.length,
        deliveryReceipts: deliveryReceipts.length,
        pendingReconciliations: pendingReconciliations.length,
        disconnectReceipts: disconnectReceipts.length
      },
      connections,
      canonicalResources,
      observations,
      localTasks,
      sourceLinks,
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
    if (connection.health === "permission_required") {
      throw new ReferenceProviderConformanceError(
        "permission_required",
        "The connection no longer has its declared permissions."
      );
    }
    assertIntegrationProviderPolicy(this.manifest, {
      ...connection.policy,
      grantedScopes: connection.grantedScopes
    });
  }

  private normalizeResource(
    connection: StoredConnection,
    resourceInput: ReferenceObservedResource
  ): StoredCanonicalResource {
    const resource: ReferenceObservedResource = {
      providerInstanceId: boundedIdentifier(resourceInput.providerInstanceId, "Provider instance"),
      immutableResourceId: boundedIdentifier(
        resourceInput.immutableResourceId,
        "Immutable resource"
      ),
      resourceType: boundedIdentifier(resourceInput.resourceType, "Resource type"),
      revision: resourceInput.revision
    };
    if (!this.options.isProviderInstanceId(resource.providerInstanceId)) {
      throw new ReferenceProviderConformanceError(
        "unsupported",
        "The provider instance is not declared by this fixture."
      );
    }
    if (!Number.isSafeInteger(resource.revision) || resource.revision < 0) {
      throw new ReferenceProviderConformanceError("unsupported", "Resource revision is invalid.");
    }
    if (resource.providerInstanceId !== connection.providerInstanceId) {
      throw new ReferenceProviderConformanceError(
        "conflict",
        "A connection cannot observe a resource from another provider instance."
      );
    }
    const supported = connection.policy.enabledCapabilities.some(
      (capability) =>
        capability.resourceType === resource.resourceType && capability.direction === "observe"
    );
    if (!supported) {
      throw new ReferenceProviderConformanceError(
        "unsupported",
        "The connection policy does not enable observation for this resource type."
      );
    }
    return {
      ...resource,
      ownerId: connection.ownerId,
      key: this.canonicalResourceKey(connection.ownerId, resource)
    };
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
