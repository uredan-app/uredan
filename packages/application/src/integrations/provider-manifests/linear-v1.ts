import { parseIntegrationProviderManifest } from "../provider-manifest";

const unsupported = { support: "unsupported" } as const;
const observed = {
  observation: { support: "supported", direction: "observe", authority: "provider_refetch" },
  command: unsupported
} as const;

export const linearGateNames = {
  platform: "UREDAN_WORK_SOURCES_ENABLED",
  provider: "UREDAN_LINEAR_ENABLED",
  create: "UREDAN_LINEAR_ISSUE_CREATE_ENABLED",
  rolloutOwners: "UREDAN_LINEAR_ROLLOUT_OWNER_IDS"
} as const;

const readDirections = {
  observe: {
    support: "supported",
    minimumScopes: ["read"],
    escalatedScopes: [],
    providerAccess: "read_only",
    activation: "explicit",
    confirmation: "not_required",
    disableBehavior: "stop_future_work"
  },
  capture_link: {
    support: "supported",
    minimumScopes: ["read"],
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
const sourceFields = [
  { field: "source.title", authority: "provider", directions: ["observe", "capture_link"] },
  { field: "source.state", authority: "provider", directions: ["observe", "capture_link"] },
  { field: "source.context", authority: "provider", directions: ["observe", "capture_link"] },
  { field: "source.external_url", authority: "provider", directions: ["observe", "capture_link"] },
  { field: "task.lifecycle", authority: "uredan", directions: ["capture_link"] },
  { field: "task.planning", authority: "uredan", directions: ["capture_link"] }
] as const;

/**
 * Candidate manifest, deliberately absent from the production registry/history.
 * Its outbound declaration is a required contract, not live conformance proof.
 */
export const linearProviderManifestV1 = parseIntegrationProviderManifest({
  schemaVersion: 1,
  provider: "linear",
  manifestVersion: 1,
  displayName: "Linear",
  surfaces: ["work"],
  gates: {
    platform: linearGateNames.platform,
    provider: linearGateNames.provider,
    disableSemantics: "stop_future_work_preserve_local_tasks"
  },
  accountIdentity: {
    issuerBasis: "Linear individual OAuth actor=user",
    tenantBasis: "Provider-confirmed organization UUID",
    immutableSubjectBasis: "Provider-confirmed user UUID in the exact organization",
    emailIsIdentity: false,
    displayNameIsIdentity: false
  },
  connections: { cardinality: "zero_to_many" },
  resourceIdentity: {
    providerInstanceBasis: "Provider-confirmed organization UUID",
    immutableResourceIdBasis: "Issue or project UUID, with resource kind",
    connectionIndependent: true,
    contentIsIdentity: false
  },
  durableUrl: {
    kind: "canonical_https",
    allowedOrigins: ["https://linear.app"],
    maximumLength: 2_048,
    pathRules: [
      {
        resourceType: "issue",
        pattern:
          "^/[a-zA-Z0-9][a-zA-Z0-9-]{0,99}/issue/[a-zA-Z][a-zA-Z0-9]*-[1-9][0-9]*(?:/[a-zA-Z0-9][a-zA-Z0-9-]{0,249})?$"
      },
      {
        resourceType: "project",
        pattern:
          "^/[a-zA-Z0-9][a-zA-Z0-9-]{0,99}/project/[a-zA-Z0-9][a-zA-Z0-9-]{0,249}(?:/overview)?$"
      }
    ],
    query: "forbidden",
    allowedQueryKeys: []
  },
  selectableResources: [
    { type: "team", cardinality: "many", lifecycleScope: "connection" },
    { type: "project", cardinality: "many", lifecycleScope: "connection" }
  ],
  displayLabels: {
    account: { maximumLength: 100, fallback: "Linear account", untrustedPlainText: true },
    resource: { maximumLength: 220, fallback: "Linear resource", untrustedPlainText: true }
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
      id: "available_issues",
      resourceTypes: ["issue"],
      directions: readDirections,
      fields: sourceFields
    },
    {
      id: "available_projects",
      resourceTypes: ["project"],
      directions: readDirections,
      fields: sourceFields
    },
    {
      id: "reviewed_issue_creation",
      resourceTypes: ["issue"],
      directions: {
        observe: unsupported,
        capture_link: unsupported,
        prepare_externally: {
          support: "supported",
          minimumScopes: ["read"],
          escalatedScopes: [],
          providerAccess: "read_only",
          activation: "explicit",
          confirmation: "preview_and_confirm",
          disableBehavior: "stop_future_work"
        },
        publish_after_review: {
          support: "supported",
          minimumScopes: ["read"],
          escalatedScopes: ["issues:create"],
          providerAccess: "provider_write",
          activation: "explicit",
          confirmation: "preview_and_confirm",
          disableBehavior: "stop_future_work"
        },
        keep_selected_fields_in_sync: unsupported
      },
      fields: [
        {
          field: "issue.title",
          authority: "uredan",
          directions: ["prepare_externally", "publish_after_review"]
        },
        {
          field: "issue.description",
          authority: "uredan",
          directions: ["prepare_externally", "publish_after_review"]
        },
        {
          field: "issue.destination",
          authority: "uredan",
          directions: ["prepare_externally", "publish_after_review"]
        }
      ]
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
      idempotency: "required",
      conflictBehavior: "stop_and_review",
      defaultEnabled: false
    }
  },
  lifecycle: {
    create: {
      observation: { support: "supported", direction: "observe", authority: "provider_refetch" },
      command: {
        support: "supported",
        direction: "publish_after_review",
        confirmation: "preview_and_confirm",
        idempotency: "required",
        conflictBehavior: "stop_and_review"
      }
    },
    update: observed,
    completeClose: observed,
    reopen: observed,
    transfer: observed,
    delete: observed,
    archive: observed,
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
    deliveryReceiptRetentionDays: null
  }
});
