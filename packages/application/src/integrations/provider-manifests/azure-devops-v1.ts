import { parseIntegrationProviderManifest } from "../provider-manifest";

const unsupported = { support: "unsupported" } as const;
const unsupportedOperation = { observation: unsupported, command: unsupported } as const;
const observedOperation = {
  observation: {
    support: "supported",
    direction: "observe",
    authority: "provider_refetch"
  },
  command: unsupported
} as const;

export const azureDevOpsEntraConfiguredPermissions = [
  "vso.profile",
  "vso.work",
  "vso.code"
] as const;

export const azureDevOpsGateNames = {
  platform: "UREDAN_WORK_SOURCES_ENABLED",
  provider: "UREDAN_AZURE_DEVOPS_ENABLED",
  boards: "UREDAN_AZURE_DEVOPS_BOARDS_ENABLED",
  repos: "UREDAN_AZURE_DEVOPS_REPOS_ENABLED",
  prepare: "UREDAN_AZURE_DEVOPS_PREPARE_ENABLED",
  rolloutOwners: "UREDAN_AZURE_DEVOPS_ROLLOUT_OWNER_IDS"
} as const;

const profileAndBoardsPermissions = ["vso.profile", "vso.work"] as const;
const profileAndReposPermissions = ["vso.profile", "vso.code"] as const;

// Capability minimums describe which API can still operate after partial
// permission loss. OAuth setup nevertheless requests and verifies the one
// fixed configured bundle above; it never offers narrower dynamic consent.

function readOnlyDirections(minimumScopes: readonly string[]) {
  return {
    observe: {
      support: "supported",
      minimumScopes,
      escalatedScopes: [],
      providerAccess: "read_only",
      activation: "explicit",
      confirmation: "not_required",
      disableBehavior: "stop_future_work"
    },
    capture_link: {
      support: "supported",
      minimumScopes,
      escalatedScopes: [],
      providerAccess: "read_only",
      activation: "explicit",
      confirmation: "explicit_action",
      disableBehavior: "stop_future_work"
    },
    prepare_externally: unsupported,
    publish_after_review: unsupported,
    keep_selected_fields_in_sync: unsupported
  } as const;
}

const availableWorkFields = [
  {
    field: "source.title",
    authority: "provider",
    directions: ["observe", "capture_link"]
  },
  {
    field: "source.lifecycle_state",
    authority: "provider",
    directions: ["observe", "capture_link"]
  },
  {
    field: "source.relationship",
    authority: "provider",
    directions: ["observe", "capture_link"]
  },
  {
    field: "source.external_url",
    authority: "provider",
    directions: ["observe", "capture_link"]
  },
  {
    field: "task.lifecycle",
    authority: "uredan",
    directions: ["capture_link"]
  },
  {
    field: "task.planning",
    authority: "uredan",
    directions: ["capture_link"]
  }
] as const;

/**
 * An inert Azure DevOps Services manifest.
 *
 * It is intentionally exported for conformance tests but omitted from the
 * production provider registry until OAuth, persistence, browser/MCP parity,
 * and every default-off runtime gate are implemented and verified.
 */
export const azureDevOpsProviderManifestV1 = parseIntegrationProviderManifest({
  schemaVersion: 1,
  provider: "azure_devops",
  manifestVersion: 1,
  displayName: "Azure DevOps",
  surfaces: ["work"],
  gates: {
    platform: azureDevOpsGateNames.platform,
    provider: azureDevOpsGateNames.provider,
    disableSemantics: "stop_future_work_preserve_local_tasks"
  },
  accountIdentity: {
    issuerBasis: "Verified Microsoft Entra issuer",
    tenantBasis: "Verified Microsoft Entra tenant ID (tid)",
    immutableSubjectBasis:
      "Verified Microsoft Entra object ID (oid), correlated with Azure DevOps profile UUID",
    emailIsIdentity: false,
    displayNameIsIdentity: false
  },
  connections: { cardinality: "zero_to_many" },
  resourceIdentity: {
    providerInstanceBasis: "Azure DevOps organization accountId GUID",
    immutableResourceIdBasis: "Work item numeric ID or pull-request artifact ID",
    connectionIndependent: true,
    contentIsIdentity: false
  },
  durableUrl: {
    kind: "unavailable",
    reason:
      "Backlinks require a connection-scoped Resource Areas base and exact stable-ID validation."
  },
  selectableResources: [
    { type: "organization", cardinality: "many", lifecycleScope: "connection" },
    { type: "project", cardinality: "many", lifecycleScope: "connection" },
    { type: "repository", cardinality: "many", lifecycleScope: "connection" }
  ],
  displayLabels: {
    account: { maximumLength: 100, fallback: "Azure DevOps account", untrustedPlainText: true },
    resource: { maximumLength: 220, fallback: "Azure DevOps resource", untrustedPlainText: true }
  },
  limits: {
    connectionsPerOwner: 25,
    selectableResourcesPerConnection: 500,
    itemsPerSynchronization: 7_500
  },
  recovery: {
    cursorExpiry: "full_refetch",
    watchExpiry: "not_applicable",
    maximumBackoffSeconds: 900,
    circuitBreakAfterFailures: 3,
    degradedModes: ["last_confirmed_read_only", "manual_refresh", "reconnect"]
  },
  capabilities: [
    {
      id: "available_boards_work",
      resourceTypes: ["work_item"],
      directions: readOnlyDirections(profileAndBoardsPermissions),
      fields: availableWorkFields
    },
    {
      id: "available_repos_work",
      resourceTypes: ["pull_request"],
      directions: readOnlyDirections(profileAndReposPermissions),
      fields: availableWorkFields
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
      idempotency: "not_applicable",
      conflictBehavior: "not_applicable",
      defaultEnabled: false
    }
  },
  lifecycle: {
    create: unsupportedOperation,
    update: observedOperation,
    completeClose: observedOperation,
    reopen: observedOperation,
    transfer: observedOperation,
    delete: observedOperation,
    archive: unsupportedOperation,
    disconnect: {
      localCleanup: "always",
      remoteRevocation: "best_effort",
      mutatesSourceItems: false,
      preservesLocalTasks: true
    }
  },
  health: {
    scope: "connection_and_resource",
    connectionIsolation: true,
    localTaskAvailability: "preserved",
    coreStates: ["healthy", "degraded", "reauthorization_required", "revoked"],
    granularStates: [
      "connecting",
      "syncing",
      "stale",
      "paused",
      "needs_attention",
      "permission_required",
      "disconnected"
    ]
  },
  privacy: {
    rawPayloadRetention: "none",
    tokenLogging: false,
    taskContentLogging: false,
    providerContentLogging: false,
    observability: ["state", "counts", "latency", "failure_code"],
    unlinkedProjectionRetentionDays: 7,
    deliveryReceiptRetentionDays: 30
  }
});
