import { slackCapabilityBotScopeV1, slackGateNamesV1 } from "../slack/contract-v1";
import { parseIntegrationProviderManifest } from "../provider-manifest";

const unsupported = { support: "unsupported" } as const;
const unsupportedOperation = { observation: unsupported, command: unsupported } as const;
const captureScopes = [slackCapabilityBotScopeV1.selected_message_capture] as const;

const captureFields = [
  "workspace.id",
  "workspace.label",
  "channel.id",
  "channel.label",
  "message.ts",
  "message.thread_ts",
  "source.external_url",
  "source.captured_at",
  "task.title"
].map((field) => ({
  field,
  authority: field.startsWith("task.") ? ("uredan" as const) : ("provider" as const),
  directions: ["capture_link" as const]
}));

/**
 * Inert Slack v1 manifest for ADR 0049. It is deliberately absent from the
 * production registry and manifest-history ledger until capture, browser/MCP
 * parity, and provider conformance ship. Slack Lists has no accepted
 * capability and therefore no entry here.
 */
export const slackProviderManifestV1 = parseIntegrationProviderManifest({
  schemaVersion: 1,
  provider: "slack",
  manifestVersion: 1,
  displayName: "Slack",
  surfaces: ["messaging"],
  gates: {
    platform: slackGateNamesV1.platform,
    provider: slackGateNamesV1.provider,
    disableSemantics: "stop_future_work_preserve_local_tasks"
  },
  accountIdentity: {
    issuerBasis: "Slack app ID plus Enterprise organization when present",
    tenantBasis:
      "Slack workspace (team) ID, or the Enterprise organization for an org-wide install",
    immutableSubjectBasis: "Installation-scoped Slack user ID bound to one Uredan owner",
    emailIsIdentity: false,
    displayNameIsIdentity: false
  },
  connections: { cardinality: "zero_to_many" },
  resourceIdentity: {
    providerInstanceBasis: "slack.com plus app, optional Enterprise, and workspace IDs",
    immutableResourceIdBasis: "Channel ID plus exact message timestamp",
    connectionIndependent: true,
    contentIsIdentity: false
  },
  durableUrl: {
    kind: "unavailable",
    reason:
      "Slack permalinks use workspace-specific hosts; the selected-message capture slice validates each provider-returned chat.getPermalink URL."
  },
  selectableResources: [],
  displayLabels: {
    account: { maximumLength: 100, fallback: "Slack workspace", untrustedPlainText: true },
    resource: { maximumLength: 220, fallback: "Slack message", untrustedPlainText: true }
  },
  limits: {
    connectionsPerOwner: 25,
    selectableResourcesPerConnection: null,
    itemsPerSynchronization: 1
  },
  recovery: {
    cursorExpiry: "not_applicable",
    watchExpiry: "not_applicable",
    maximumBackoffSeconds: 900,
    circuitBreakAfterFailures: 3,
    degradedModes: ["last_confirmed_read_only", "reconnect"]
  },
  capabilities: [
    {
      id: "selected_message_capture",
      resourceTypes: ["message"],
      directions: {
        observe: unsupported,
        capture_link: {
          support: "supported",
          minimumScopes: captureScopes,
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
      fields: captureFields
    },
    {
      id: "app_mention_observation",
      resourceTypes: ["message"],
      directions: {
        observe: {
          support: "supported",
          minimumScopes: [slackCapabilityBotScopeV1.app_mention_observation],
          escalatedScopes: [],
          providerAccess: "read_only",
          activation: "explicit",
          confirmation: "not_required",
          disableBehavior: "stop_future_work"
        },
        capture_link: unsupported,
        prepare_externally: unsupported,
        publish_after_review: unsupported,
        keep_selected_fields_in_sync: unsupported
      },
      fields: [
        { field: "message.ts", authority: "provider", directions: ["observe"] },
        { field: "channel.id", authority: "provider", directions: ["observe"] }
      ]
    },
    {
      id: "reviewed_post",
      resourceTypes: ["message"],
      directions: {
        observe: unsupported,
        capture_link: unsupported,
        prepare_externally: {
          support: "supported",
          minimumScopes: captureScopes,
          escalatedScopes: [],
          providerAccess: "read_only",
          activation: "explicit",
          confirmation: "preview_and_confirm",
          disableBehavior: "stop_future_work"
        },
        publish_after_review: {
          support: "supported",
          minimumScopes: captureScopes,
          escalatedScopes: [slackCapabilityBotScopeV1.reviewed_post],
          providerAccess: "provider_write",
          activation: "explicit",
          confirmation: "preview_and_confirm",
          disableBehavior: "stop_future_work"
        },
        keep_selected_fields_in_sync: unsupported
      },
      fields: [
        {
          field: "post.text",
          authority: "uredan",
          directions: ["prepare_externally", "publish_after_review"]
        },
        {
          field: "post.target",
          authority: "provider",
          directions: ["prepare_externally", "publish_after_review"]
        }
      ]
    }
  ],
  delivery: {
    inbound: {
      mechanisms: ["webhook"],
      webhookVerification: "signed",
      deliveryIdentity: "provider_delivery_id",
      cursor: "not_applicable",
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
      observation: unsupported,
      command: {
        support: "supported",
        direction: "publish_after_review",
        confirmation: "preview_and_confirm",
        idempotency: "required",
        conflictBehavior: "stop_and_review"
      }
    },
    update: unsupportedOperation,
    completeClose: unsupportedOperation,
    reopen: unsupportedOperation,
    transfer: unsupportedOperation,
    delete: unsupportedOperation,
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
    granularStates: ["connecting", "permission_required", "stale", "disconnected"]
  },
  privacy: {
    rawPayloadRetention: "none",
    tokenLogging: false,
    taskContentLogging: false,
    providerContentLogging: false,
    observability: ["state", "counts", "latency", "failure_code"],
    unlinkedProjectionRetentionDays: 1,
    deliveryReceiptRetentionDays: null
  }
});
