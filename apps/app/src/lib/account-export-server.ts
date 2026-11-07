import {
  ACCOUNT_EXPORT_FORMAT,
  ACCOUNT_EXPORT_SCHEMA_VERSION,
  ApplicationError,
  accountExportOutputSchemaV1,
  createAccountExportApplication,
  ianaTimezoneSchema,
  type AccountExportApplication,
  type AccountExportOutput,
  type ApplicationPrincipal
} from "@uredan/application";
import { normalizeAppearancePreferences } from "@uredan/brand";
import { createAccountExportRepository } from "@uredan/db";

import { createApplicationServerRuntime } from "./application-server";
import { readPreferenceCookieHeader } from "./preference-cookies";
import { enforceRateLimit, RateLimitExceededError, rateLimitPolicies } from "./rate-limit";

/**
 * Builds the account-export application for exactly one trusted principal.
 * Browser and MCP adapters share this runtime, so both read the same
 * owner-scoped snapshot and canonical entitlement.
 */
export function createAccountExportApplicationRuntime(
  principal: ApplicationPrincipal,
  requestHeaders: Headers,
  now = new Date()
): AccountExportApplication {
  const runtime = createApplicationServerRuntime(requestHeaders, now);
  const repository = createAccountExportRepository();
  const assertOwner = (ownerId: string) => {
    if (ownerId !== principal.ownerId) {
      throw new ApplicationError("PERMISSION_DENIED", "The export owner did not match.");
    }
  };
  return createAccountExportApplication({
    clock: () => now,
    access: {
      get(ownerId, accessNow) {
        assertOwner(ownerId);
        return runtime.ports.accounts.getAccess(ownerId, accessNow);
      }
    },
    snapshots: {
      read(ownerId) {
        assertOwner(ownerId);
        return repository.readOwnerSnapshot(ownerId);
      }
    }
  });
}

/** One owner-scoped budget shared by the browser route and the MCP tool. */
export async function enforceAccountExportLimit(request: Request, ownerId: string): Promise<void> {
  try {
    await enforceRateLimit({ request, policy: rateLimitPolicies.accountExport, ownerId });
  } catch (error) {
    if (error instanceof RateLimitExceededError) {
      throw new ApplicationError("RATE_LIMITED", "Too many account exports were requested.", {
        retryAfterSeconds: error.retryAfterSeconds
      });
    }
    throw error;
  }
}

/**
 * Mock auth keeps planner tasks in the browser replica, so the mock server
 * has no task records. It still returns a schema-valid v1 document with the
 * mock preferences and empty collections, matching the other mock routes.
 */
export function mockAccountExport(request: Request, now = new Date()): AccountExportOutput {
  const cookieHeader = request.headers.get("cookie");
  const timezone = ianaTimezoneSchema.safeParse(
    readPreferenceCookieHeader(cookieHeader, "timezone")
  );
  const appearance = normalizeAppearancePreferences({
    colorMode: readPreferenceCookieHeader(cookieHeader, "colorMode"),
    visualTheme: readPreferenceCookieHeader(cookieHeader, "visualTheme")
  });
  return accountExportOutputSchemaV1.parse({
    format: ACCOUNT_EXPORT_FORMAT,
    schemaVersion: ACCOUNT_EXPORT_SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    access: {
      canWrite: true,
      entitlementState: "trialing",
      entitlementReason: "trial",
      expiresAt: null
    },
    profile: {
      timezone: timezone.success ? timezone.data : "UTC",
      locale: "en",
      colorMode: appearance.colorMode,
      visualTheme: appearance.visualTheme,
      workingHoursStartMinutes: null,
      workingHoursEndMinutes: null,
      planningIncrementMinutes: null,
      dailyCapacityMinutes: null,
      automaticDurationEnabled: null,
      weeklyReviewCompletedWeekStart: null,
      trialStartedAt: null,
      trialEndsAt: null,
      createdAt: now.toISOString()
    },
    subscription: null,
    dailyPlanningSessions: [],
    lists: [],
    labels: [],
    statusCatalogs: [],
    savedViews: [],
    recurrenceSeries: [],
    tasks: []
  });
}

export function accountExportFilename(exportedAt: string): string {
  return `uredan-export-${exportedAt.slice(0, 10)}.json`;
}

export function accountExportResponse(document: AccountExportOutput): Response {
  return new Response(`${JSON.stringify(document, null, 2)}\n`, {
    status: 200,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${accountExportFilename(document.exportedAt)}"`,
      "X-Content-Type-Options": "nosniff"
    }
  });
}
