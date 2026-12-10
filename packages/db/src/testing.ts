import { drizzle } from "drizzle-orm/node-postgres";

import { installDbForTests, type Database } from "./client";
import * as schema from "./schema";

type QueryValue = boolean | Date | number | string | null;

const CONNECTION_ROUTING_QUERY_PARAMETERS = new Set([
  "database",
  "dbname",
  "host",
  "hostaddr",
  "password",
  "port",
  "service",
  "servicefile",
  "user"
]);

export interface PostgresTestConnection {
  close(): Promise<void>;
  queryRows<TRow extends Record<string, unknown>>(
    query: string,
    values?: readonly QueryValue[]
  ): Promise<TRow[]>;
}

export interface PostgresTestHarness {
  database: Database;
  assertMigrationsApplied(): Promise<void>;
  close(): Promise<void>;
  connect(): Promise<PostgresTestConnection>;
  queryRows<TRow extends Record<string, unknown>>(
    query: string,
    values?: readonly QueryValue[]
  ): Promise<TRow[]>;
  reset(): Promise<void>;
  seedAuthUsers(userIds: readonly string[]): Promise<void>;
}

function databaseUrl(): string {
  if (process.env.NODE_ENV !== "test" || process.env.VERCEL_ENV) {
    throw new Error("The PostgreSQL integration harness can only run in a local test process.");
  }
  if (process.env.UREDAN_RUN_DB_INTEGRATION !== "1") {
    throw new Error("Set UREDAN_RUN_DB_INTEGRATION=1 to enable PostgreSQL integration tests.");
  }

  const value = process.env.DATABASE_URL?.trim();
  if (!value) {
    throw new Error("DATABASE_URL is required for PostgreSQL integration tests.");
  }

  const parsed = new URL(value);
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("The integration DATABASE_URL must use PostgreSQL.");
  }
  if (
    [...parsed.searchParams.keys()].some((key) =>
      CONNECTION_ROUTING_QUERY_PARAMETERS.has(key.toLowerCase())
    )
  ) {
    throw new Error(
      "The integration DATABASE_URL may not override connection routing through query parameters."
    );
  }

  const name = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
  if (!/(?:^|[_-])test(?:$|[_-])/i.test(name) || /(?:prod|production|staging)/i.test(name)) {
    throw new Error("The integration database name must be explicitly test-scoped.");
  }

  return value;
}

export async function createPostgresTestHarness(): Promise<PostgresTestHarness> {
  const nodeDatabase = drizzle(databaseUrl(), { schema });
  const pool = nodeDatabase.$client;
  const restoreDatabase = installDbForTests(nodeDatabase as unknown as Database);
  let closed = false;

  async function queryRows<TRow extends Record<string, unknown>>(
    query: string,
    values: readonly QueryValue[] = []
  ): Promise<TRow[]> {
    const result = await pool.query(query, [...values]);
    return result.rows as TRow[];
  }

  return {
    database: nodeDatabase as unknown as Database,

    async assertMigrationsApplied() {
      const [tables] = await queryRows<{
        advancedMutationReceipts: string | null;
        calendarAccountDeletionFences: string | null;
        calendarConnectionCalendars: string | null;
        calendarConnections: string | null;
        calendarEventObservations: string | null;
        calendarEvents: string | null;
        calendarOAuthTransactions: string | null;
        calendarProviderSubjectQuarantines: string | null;
        calendarProjectionStates: string | null;
        calendarWatchChannels: string | null;
        externalDraftCommands: string | null;
        externalDraftReceipts: string | null;
        gmailCaptureReceipts: string | null;
        gmailMessageSourceProjections: string | null;
        integrationConnections: string | null;
        integrationConnectionDiscoveryClaims: string | null;
        integrationItemCollections: string | null;
        integrationItemObservations: string | null;
        integrationOAuthTransactions: string | null;
        linearMaintenanceOwners: string | null;
        linearConnectionSyncStates: string | null;
        linearIssuePublications: string | null;
        integrationProviderSubjects: string | null;
        integrationResourceObservations: string | null;
        integrationResourceDiscoveryOmissions: string | null;
        integrationSourceResources: string | null;
        mcpAuditEvents: string | null;
        mcpOAuthGrants: string | null;
        mutationReceipts: string | null;
        profiles: string | null;
        pushSubscriptions: string | null;
        rateLimits: string | null;
        reminderPushDeliveries: string | null;
        syncMutationReceipts: string | null;
        taskChecklistItems: string | null;
        taskChanges: string | null;
        ownerEntityChanges: string | null;
        taskDue: string | null;
        taskImportBatches: string | null;
        taskLabels: string | null;
        taskIntegrationSourceLinks: string | null;
        taskLists: string | null;
        taskOrganization: string | null;
        taskRecurrenceSeries: string | null;
        taskReminders: string | null;
        taskSavedViews: string | null;
        taskTrash: string | null;
        taskWorkSessions: string | null;
        tasks: string | null;
      }>(
        `select
           to_regclass('public.profiles')::text as "profiles",
           to_regclass('public.calendar_account_deletion_fences')::text as "calendarAccountDeletionFences",
           to_regclass('public.calendar_connections')::text as "calendarConnections",
           to_regclass('public.calendar_connection_calendars')::text as "calendarConnectionCalendars",
           to_regclass('public.calendar_events')::text as "calendarEvents",
           to_regclass('public.calendar_event_observations')::text as "calendarEventObservations",
           to_regclass('public.calendar_watch_channels')::text as "calendarWatchChannels",
           to_regclass('public.calendar_oauth_transactions')::text as "calendarOAuthTransactions",
           to_regclass('public.calendar_provider_subject_quarantines')::text as "calendarProviderSubjectQuarantines",
           to_regclass('public.calendar_projection_states')::text as "calendarProjectionStates",
           to_regclass('public.external_draft_commands')::text as "externalDraftCommands",
           to_regclass('public.external_draft_receipts')::text as "externalDraftReceipts",
           to_regclass('public.gmail_capture_receipts')::text as "gmailCaptureReceipts",
           to_regclass('public.gmail_message_source_projections')::text as "gmailMessageSourceProjections",
           to_regclass('public.integration_connections')::text as "integrationConnections",
           to_regclass('public.integration_connection_discovery_claims')::text as "integrationConnectionDiscoveryClaims",
           to_regclass('public.integration_item_collections')::text as "integrationItemCollections",
           to_regclass('public.integration_item_observations')::text as "integrationItemObservations",
           to_regclass('public.integration_oauth_transactions')::text as "integrationOAuthTransactions",
           to_regclass('public.linear_maintenance_owners')::text as "linearMaintenanceOwners",
           to_regclass('public.linear_connection_sync_states')::text as "linearConnectionSyncStates",
           to_regclass('public.linear_issue_publications')::text as "linearIssuePublications",
           to_regclass('public.integration_provider_subjects')::text as "integrationProviderSubjects",
           to_regclass('public.integration_resource_observations')::text as "integrationResourceObservations",
           to_regclass('public.integration_resource_discovery_omissions')::text as "integrationResourceDiscoveryOmissions",
           to_regclass('public.integration_source_resources')::text as "integrationSourceResources",
           to_regclass('public.mcp_oauth_grants')::text as "mcpOAuthGrants",
           to_regclass('public.mcp_audit_events')::text as "mcpAuditEvents",
           to_regclass('public.push_subscriptions')::text as "pushSubscriptions",
           to_regclass('public.reminder_push_deliveries')::text as "reminderPushDeliveries",
           to_regclass('public.tasks')::text as "tasks",
           to_regclass('public.sync_mutation_receipts')::text as "syncMutationReceipts",
           to_regclass('public.task_changes')::text as "taskChanges",
           to_regclass('public.owner_entity_changes')::text as "ownerEntityChanges",
           to_regclass('public.task_lists')::text as "taskLists",
           to_regclass('public.task_organization')::text as "taskOrganization",
           to_regclass('public.task_due')::text as "taskDue",
           to_regclass('public.task_trash')::text as "taskTrash",
           to_regclass('public.task_work_sessions')::text as "taskWorkSessions",
           to_regclass('public.mutation_receipts')::text as "mutationReceipts",
           to_regclass('public.advanced_mutation_receipts')::text as "advancedMutationReceipts",
           to_regclass('public.task_recurrence_series')::text as "taskRecurrenceSeries",
           to_regclass('public.task_reminders')::text as "taskReminders",
           to_regclass('public.task_checklist_items')::text as "taskChecklistItems",
           to_regclass('public.task_labels')::text as "taskLabels",
           to_regclass('public.task_integration_source_links')::text as "taskIntegrationSourceLinks",
           to_regclass('public.task_saved_views')::text as "taskSavedViews",
           to_regclass('public.task_import_batches')::text as "taskImportBatches",
           to_regclass('public.rate_limits')::text as "rateLimits"`
      );

      if (
        !tables?.profiles ||
        !tables.calendarAccountDeletionFences ||
        !tables.calendarConnections ||
        !tables.calendarConnectionCalendars ||
        !tables.calendarEvents ||
        !tables.calendarEventObservations ||
        !tables.calendarWatchChannels ||
        !tables.calendarOAuthTransactions ||
        !tables.calendarProviderSubjectQuarantines ||
        !tables.calendarProjectionStates ||
        !tables.externalDraftCommands ||
        !tables.externalDraftReceipts ||
        !tables.gmailCaptureReceipts ||
        !tables.gmailMessageSourceProjections ||
        !tables.integrationConnections ||
        !tables.integrationConnectionDiscoveryClaims ||
        !tables.integrationItemCollections ||
        !tables.integrationItemObservations ||
        !tables.integrationOAuthTransactions ||
        !tables.linearMaintenanceOwners ||
        !tables.linearConnectionSyncStates ||
        !tables.linearIssuePublications ||
        !tables.integrationProviderSubjects ||
        !tables.integrationResourceObservations ||
        !tables.integrationResourceDiscoveryOmissions ||
        !tables.integrationSourceResources ||
        !tables.mcpOAuthGrants ||
        !tables.mcpAuditEvents ||
        !tables.pushSubscriptions ||
        !tables.reminderPushDeliveries ||
        !tables.tasks ||
        !tables.syncMutationReceipts ||
        !tables.taskChanges ||
        !tables.ownerEntityChanges ||
        !tables.taskLists ||
        !tables.taskOrganization ||
        !tables.taskDue ||
        !tables.taskTrash ||
        !tables.taskWorkSessions ||
        !tables.mutationReceipts ||
        !tables.advancedMutationReceipts ||
        !tables.taskRecurrenceSeries ||
        !tables.taskReminders ||
        !tables.taskChecklistItems ||
        !tables.taskLabels ||
        !tables.taskIntegrationSourceLinks ||
        !tables.taskSavedViews ||
        !tables.taskImportBatches ||
        !tables.rateLimits
      ) {
        throw new Error("The complete Uredan migration chain has not been applied.");
      }
    },

    async close() {
      if (closed) return;
      restoreDatabase();
      await pool.end();
      closed = true;
    },

    async connect() {
      const client = await pool.connect();
      let released = false;
      return {
        async close() {
          if (released) return;
          client.release();
          released = true;
        },
        async queryRows<TRow extends Record<string, unknown>>(
          query: string,
          values: readonly QueryValue[] = []
        ) {
          const result = await client.query(query, [...values]);
          return result.rows as TRow[];
        }
      };
    },

    queryRows,

    async reset() {
      await pool.query(
        `truncate table
           advanced_mutation_receipts,
           calendar_account_deletion_fences,
           calendar_provider_subject_quarantines,
           external_draft_commands,
           external_draft_receipts,
           gmail_capture_receipts,
           task_integration_source_links,
           gmail_message_source_projections,
           linear_maintenance_owners,
           linear_connection_sync_states,
           linear_issue_publications,
           slack_oauth_transactions,
           slack_user_bindings,
           slack_installations,
           integration_oauth_transactions,
           integration_item_observations,
           integration_item_collections,
           integration_resource_observations,
           integration_resource_discovery_omissions,
           integration_source_resources,
           integration_connection_discovery_claims,
           integration_connections,
           integration_provider_subjects,
           github_webhook_deliveries,
           task_attachment_cleanup,
           calendar_oauth_transactions,
           calendar_projection_states,
           calendar_watch_channels,
           calendar_event_observations,
           calendar_events,
           calendar_connection_calendars,
           calendar_connections,
           mcp_audit_events,
           mcp_oauth_grants,
           reminder_push_deliveries,
           push_subscriptions,
           sync_mutation_receipts,
           sync_client_receipt_horizons,
           task_sync_retention,
           task_changes,
           owner_entity_changes,
           task_import_batches,
           task_saved_views,
           task_label_assignments,
           task_labels,
           task_checklist_items,
           task_reminders,
           task_recurrence_occurrences,
           task_recurrence_series,
           mutation_receipts,
           task_trash,
           task_work_sessions,
           task_due,
           task_organization,
           task_lists,
           rate_limits,
           billing_events,
           subscriptions,
           tasks,
           profiles
         restart identity cascade`
      );
      await pool.query('delete from neon_auth."user"');
    },

    async seedAuthUsers(userIds) {
      if (userIds.length === 0) return;
      const placeholders = userIds.map((_, index) => `($${index + 1}::uuid)`).join(", ");
      await pool.query(
        `insert into neon_auth."user" (id) values ${placeholders} on conflict (id) do nothing`,
        [...userIds]
      );
    }
  };
}
