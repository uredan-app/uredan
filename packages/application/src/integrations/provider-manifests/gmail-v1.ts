import {
  gmailCaptureProjectionFieldsV1,
  gmailAddOnCaptureScopesV1,
  gmailDraftScopeV1,
  gmailReviewedDraftFieldsV1
} from "../gmail/contract-v1";
import { parseIntegrationProviderManifest } from "../provider-manifest";

const unsupported = { support: "unsupported" } as const;
const unsupportedOperation = { observation: unsupported, command: unsupported } as const;

export const gmailGateNamesV1 = {
  platform: "UREDAN_GMAIL_PLATFORM_ENABLED",
  provider: "UREDAN_GMAIL_ENABLED",
  capture: "UREDAN_GMAIL_CAPTURE_ENABLED",
  draft: "UREDAN_GMAIL_DRAFT_ENABLED",
  rolloutOwners: "UREDAN_GMAIL_ROLLOUT_OWNER_IDS"
} as const;

const captureFields = gmailCaptureProjectionFieldsV1.map((field) => ({
  field,
  authority: field.startsWith("task.") ? ("uredan" as const) : ("provider" as const),
  directions: ["capture_link" as const]
}));

const reviewedDraftFields = gmailReviewedDraftFieldsV1.map((field) => ({
  field,
  authority: field === "draft.account" ? ("provider" as const) : ("uredan" as const),
  directions: ["prepare_externally" as const]
}));

/**
 * The accepted but inert Gmail v1 manifest.
 *
 * It remains deliberately absent from the production registry and immutable
 * manifest history. In particular, durableUrl stays unavailable until a
 * provider-supported, account-aware Gmail backlink and its exact validator have
 * been documented and live-verified under ADR 0048.
 */
export const gmailProviderManifestV1 = parseIntegrationProviderManifest({
  schemaVersion: 1,
  provider: "gmail",
  manifestVersion: 1,
  displayName: "Gmail",
  surfaces: ["mail"],
  gates: {
    platform: gmailGateNamesV1.platform,
    provider: gmailGateNamesV1.provider,
    disableSemantics: "stop_future_work_preserve_local_tasks"
  },
  accountIdentity: {
    issuerBasis: "Verified Google OpenID issuer",
    tenantBasis: null,
    immutableSubjectBasis: "Verified Google subject",
    emailIsIdentity: false,
    displayNameIsIdentity: false
  },
  connections: { cardinality: "zero_to_many" },
  resourceIdentity: {
    providerInstanceBasis: "gmail.google.com plus the verified Google subject",
    immutableResourceIdBasis: "Mailbox-scoped Gmail message or draft ID",
    connectionIndependent: true,
    contentIsIdentity: false
  },
  durableUrl: {
    kind: "unavailable",
    reason:
      "Capture is unavailable until an account-aware Gmail backlink mechanism and validator pass live provider conformance."
  },
  selectableResources: [],
  displayLabels: {
    account: { maximumLength: 100, fallback: "Gmail account", untrustedPlainText: true },
    resource: { maximumLength: 220, fallback: "Gmail message", untrustedPlainText: true }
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
    degradedModes: ["last_confirmed_read_only", "manual_refresh", "reconnect"]
  },
  capabilities: [
    {
      id: "current_message_capture",
      resourceTypes: ["message"],
      directions: {
        observe: unsupported,
        capture_link: {
          support: "supported",
          minimumScopes: gmailAddOnCaptureScopesV1,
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
      id: "reviewed_draft",
      resourceTypes: ["draft"],
      directions: {
        observe: unsupported,
        capture_link: unsupported,
        prepare_externally: {
          support: "supported",
          minimumScopes: gmailAddOnCaptureScopesV1,
          escalatedScopes: [gmailDraftScopeV1],
          providerAccess: "provider_write",
          activation: "explicit",
          confirmation: "preview_and_confirm",
          disableBehavior: "stop_future_work"
        },
        publish_after_review: unsupported,
        keep_selected_fields_in_sync: unsupported
      },
      fields: reviewedDraftFields
    }
  ],
  delivery: {
    inbound: {
      mechanisms: ["manual_refresh"],
      webhookVerification: "not_applicable",
      deliveryIdentity: "not_applicable",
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
        direction: "prepare_externally",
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
    // Content-free draft receipts retain the permanent no-redispatch fence
    // until account deletion; they do not have a time-based delivery expiry.
    deliveryReceiptRetentionDays: null
  }
});
