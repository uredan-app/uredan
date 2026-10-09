import { createLinearRetentionApplication } from "@uredan/application";
import { createLinearMaintenanceRepository } from "@uredan/db";

/** Cleanup remains available with all Linear gates/credential keys absent. */
export function createLinearRetentionService() {
  return createLinearRetentionApplication(createLinearMaintenanceRepository());
}
