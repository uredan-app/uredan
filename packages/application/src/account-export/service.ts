import { ApplicationError, invalidInputError, unavailableError } from "../errors";
import { assertApplicationPrincipal, type ApplicationPrincipal } from "../principal";
import type { AccountExportApplicationPorts } from "./ports";
import {
  ACCOUNT_EXPORT_FORMAT,
  ACCOUNT_EXPORT_SCHEMA_VERSION,
  accountExportInputSchemaV1,
  accountExportOutputSchemaV1,
  accountExportSnapshotSchemaV1,
  type AccountExportOutput
} from "./schemas";

/** Both scopes are required: the document contains tasks and saved preferences. */
export const ACCOUNT_EXPORT_REQUIRED_SCOPES = ["tasks:read", "preferences:read"] as const;

export function createAccountExportApplication(ports: AccountExportApplicationPorts) {
  const now = () => ports.clock?.() ?? new Date();

  return {
    /**
     * Produces the owner's portable export. It is a pure read: it does not run
     * rollover or reminder reconciliation, and expired (read-only) access may
     * still export because portability does not depend on a paid entitlement.
     */
    async exportAccountData(
      principal: ApplicationPrincipal,
      input: unknown
    ): Promise<AccountExportOutput> {
      assertApplicationPrincipal(principal);
      if (principal.transport === "provider") {
        throw new ApplicationError(
          "PERMISSION_DENIED",
          "Provider presentation cannot initiate this capability."
        );
      }
      for (const scope of ACCOUNT_EXPORT_REQUIRED_SCOPES) principal.requireScope(scope);
      const parsedInput = accountExportInputSchemaV1.safeParse(input);
      if (!parsedInput.success) throw invalidInputError(parsedInput.error);

      const exportedAt = now();
      const access = await ports.access.get(principal.ownerId, exportedAt);
      if (!access.canRead) {
        throw new ApplicationError("PERMISSION_DENIED", "This account cannot be read.");
      }

      const snapshot = accountExportSnapshotSchemaV1.safeParse(
        await ports.snapshots.read(principal.ownerId)
      );
      if (!snapshot.success || !snapshot.data.profile) {
        throw unavailableError("The account export is temporarily unavailable.");
      }

      const output = accountExportOutputSchemaV1.safeParse({
        format: ACCOUNT_EXPORT_FORMAT,
        schemaVersion: ACCOUNT_EXPORT_SCHEMA_VERSION,
        exportedAt: exportedAt.toISOString(),
        access: {
          canWrite: access.canWrite,
          // Preserve the historical free-alpha vocabulary in the frozen v1
          // document. Internal alpha access has no expiry or paid authority.
          entitlementState:
            access.entitlementReason === "alpha" ? "trialing" : access.entitlementState,
          entitlementReason:
            access.entitlementReason === "alpha" ? "trial" : access.entitlementReason,
          expiresAt: access.expiresAt?.toISOString() ?? null
        },
        ...snapshot.data,
        profile: snapshot.data.profile
      });
      if (!output.success) {
        throw unavailableError("The account export is temporarily unavailable.");
      }
      return output.data;
    }
  };
}

export type AccountExportApplication = ReturnType<typeof createAccountExportApplication>;
