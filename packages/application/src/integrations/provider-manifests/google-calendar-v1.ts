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
const googleCalendarReadScopes = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly"
] as const;

export const googleCalendarProviderManifestV1 = parseIntegrationProviderManifest({
  schemaVersion: 1,
  provider: "google_calendar",
  manifestVersion: 1,
  displayName: "Google Calendar",
  surfaces: ["calendar"],
  gates: {
    platform: "UREDAN_CALENDAR_PLATFORM_ENABLED",
    provider: "UREDAN_GOOGLE_CALENDAR_ENABLED",
    disableSemantics: "stop_future_work_preserve_local_tasks"
  },
  accountIdentity: {
    issuerBasis: "Validated Google OpenID issuer",
    tenantBasis: null,
    immutableSubjectBasis: "Google OpenID subject",
    emailIsIdentity: false,
    displayNameIsIdentity: false
  },
  connections: { cardinality: "zero_to_many" },
  resourceIdentity: {
    providerInstanceBasis: "External calendar ID",
    immutableResourceIdBasis:
      "Google event ID plus recurrence series, instance, and original-start metadata",
    connectionIndependent: true,
    contentIsIdentity: false
  },
  durableUrl: {
    kind: "canonical_https",
    allowedOrigins: ["https://calendar.google.com", "https://www.google.com"],
    maximumLength: 4_096,
    pathRules: [
      { resourceType: "event", pattern: "^/calendar/event$" },
      { resourceType: "recurring_event_instance", pattern: "^/calendar/event$" }
    ],
    query: "provider_generated",
    allowedQueryKeys: []
  },
  selectableResources: [{ type: "calendar", cardinality: "many", lifecycleScope: "connection" }],
  displayLabels: {
    account: { maximumLength: 320, fallback: "Google account", untrustedPlainText: true },
    resource: { maximumLength: 500, fallback: "Google calendar", untrustedPlainText: true }
  },
  limits: {
    connectionsPerOwner: 25,
    selectableResourcesPerConnection: 100,
    itemsPerSynchronization: 7_500
  },
  recovery: {
    cursorExpiry: "full_refetch",
    watchExpiry: "renew_and_reconcile",
    maximumBackoffSeconds: 86_400,
    circuitBreakAfterFailures: 5,
    degradedModes: ["last_confirmed_read_only", "manual_refresh", "reconnect", "polling_fallback"]
  },
  capabilities: [
    {
      id: "calendar_events",
      resourceTypes: ["event", "recurring_event_instance"],
      directions: {
        observe: {
          support: "supported",
          minimumScopes: googleCalendarReadScopes,
          escalatedScopes: [],
          providerAccess: "read_only",
          activation: "explicit",
          confirmation: "not_required",
          disableBehavior: "stop_future_work"
        },
        capture_link: {
          support: "supported",
          minimumScopes: googleCalendarReadScopes,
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
          field: "source.interval",
          authority: "provider",
          directions: ["observe", "capture_link"]
        },
        {
          field: "source.availability",
          authority: "provider",
          directions: ["observe", "capture_link"]
        },
        {
          field: "source.visibility",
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
      webhookVerification: "channel_token",
      deliveryIdentity: "derived_hint_identity",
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
    completeClose: unsupportedOperation,
    reopen: unsupportedOperation,
    transfer: unsupportedOperation,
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
    unlinkedProjectionRetentionDays: 30,
    deliveryReceiptRetentionDays: null
  }
});
