import type { ApplicationAccessRecord } from "../ports";
import type { AccountExportSnapshot } from "./schemas";

export interface AccountExportAccessPort {
  /** Loads the canonical entitlement at the supplied instant. */
  get(ownerId: string, now: Date): Promise<ApplicationAccessRecord>;
}

export interface AccountExportSnapshotPort {
  /**
   * Reads every exportable record for exactly one owner in one consistent,
   * read-only snapshot. Implementations select an explicit column allowlist
   * and never mutate planner data, run rollover, or touch another owner.
   */
  read(ownerId: string): Promise<AccountExportSnapshot>;
}

export interface AccountExportApplicationPorts {
  access: AccountExportAccessPort;
  snapshots: AccountExportSnapshotPort;
  clock?: () => Date;
}
