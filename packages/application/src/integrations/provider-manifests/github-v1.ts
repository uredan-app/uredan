import { parseIntegrationProviderManifest } from "../provider-manifest";

const unsupported = { support: "unsupported" } as const;
const githubIssuePullRequestPermissions = [
  "github-app:repository-metadata:read",
  "github-app:issues:read",
  "github-app:pull-requests:read"
] as const;
const githubDiscussionPermissions = [
  "github-app:repository-metadata:read",
  "github-app:discussions:read"
] as const;
const unsupportedOperation = { observation: unsupported, command: unsupported } as const;
const observedOperation = {
  observation: {
    support: "supported",
    direction: "observe",
    authority: "provider_refetch"
  },
  command: unsupported
} as const;

export const githubProviderManifestV1 = parseIntegrationProviderManifest({
  schemaVersion: 1,
  provider: "github",
  manifestVersion: 1,
  displayName: "GitHub",
  surfaces: ["work"],
  gates: {
    platform: "UREDAN_WORK_SOURCES_ENABLED",
    provider: "UREDAN_GITHUB_ENABLED",
    disableSemantics: "stop_future_work_preserve_local_tasks"
  },
  accountIdentity: {
    issuerBasis: "github.com",
    tenantBasis: null,
    immutableSubjectBasis: "GitHub numeric account ID",
    emailIsIdentity: false,
    displayNameIsIdentity: false
  },
  connections: { cardinality: "zero_to_many" },
  resourceIdentity: {
    providerInstanceBasis: "github.com",
    immutableResourceIdBasis: "GitHub GraphQL node ID",
    connectionIndependent: true,
    contentIsIdentity: false
  },
  durableUrl: {
    kind: "canonical_https",
    allowedOrigins: ["https://github.com"],
    maximumLength: 2_048,
    pathRules: [
      {
        resourceType: "issue",
        pattern: "^/[A-Za-z0-9](?:[A-Za-z0-9-]{0,99})/[A-Za-z0-9._-]{1,100}/issues/[1-9][0-9]*$"
      },
      {
        resourceType: "pull_request",
        pattern: "^/[A-Za-z0-9](?:[A-Za-z0-9-]{0,99})/[A-Za-z0-9._-]{1,100}/pull/[1-9][0-9]*$"
      },
      {
        resourceType: "discussion",
        pattern:
          "^/[A-Za-z0-9](?:[A-Za-z0-9-]{0,99})/[A-Za-z0-9._-]{1,100}/discussions/[1-9][0-9]*$"
      }
    ],
    query: "forbidden",
    allowedQueryKeys: []
  },
  selectableResources: [
    { type: "installation", cardinality: "many", lifecycleScope: "connection" },
    { type: "repository", cardinality: "many", lifecycleScope: "connection" }
  ],
  displayLabels: {
    account: { maximumLength: 100, fallback: "GitHub account", untrustedPlainText: true },
    resource: { maximumLength: 220, fallback: "GitHub repository", untrustedPlainText: true }
  },
  limits: {
    connectionsPerOwner: null,
    selectableResourcesPerConnection: null,
    itemsPerSynchronization: null
  },
  recovery: {
    cursorExpiry: "restart_pagination",
    watchExpiry: "not_applicable",
    maximumBackoffSeconds: 900,
    circuitBreakAfterFailures: 3,
    degradedModes: ["last_confirmed_read_only", "manual_refresh", "reconnect"]
  },
  capabilities: [
    {
      id: "available_work",
      resourceTypes: ["issue", "pull_request"],
      directions: {
        observe: {
          support: "supported",
          minimumScopes: githubIssuePullRequestPermissions,
          escalatedScopes: [],
          providerAccess: "read_only",
          activation: "explicit",
          confirmation: "not_required",
          disableBehavior: "stop_future_work"
        },
        capture_link: {
          support: "supported",
          minimumScopes: githubIssuePullRequestPermissions,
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
      ]
    },
    {
      id: "available_discussions_work",
      resourceTypes: ["discussion"],
      directions: {
        observe: {
          support: "supported",
          minimumScopes: githubDiscussionPermissions,
          escalatedScopes: [],
          providerAccess: "read_only",
          activation: "explicit",
          confirmation: "not_required",
          disableBehavior: "stop_future_work"
        },
        capture_link: {
          support: "supported",
          minimumScopes: githubDiscussionPermissions,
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
      ]
    }
  ],
  delivery: {
    inbound: {
      mechanisms: ["webhook", "polling", "manual_refresh"],
      webhookVerification: "signed",
      deliveryIdentity: "provider_delivery_id",
      cursor: "opaque",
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
    granularStates: ["connecting", "syncing", "stale", "paused", "needs_attention", "disconnected"]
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
