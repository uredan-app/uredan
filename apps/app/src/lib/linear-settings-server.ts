import type { LinearAccountsStateV1 } from "@uredan/application";

import { resolveLinearRolloutState } from "./linear-integration-config";
import { createLinearIntegrationService } from "./linear-integration-service";

export async function getSettingsLinearAccess(
  ownerId: string,
  readOnly: boolean,
  loadAccounts: boolean,
  mockAuth: boolean
): Promise<(LinearAccountsStateV1 & { initialLoadError?: boolean }) | undefined> {
  const rollout = resolveLinearRolloutState(process.env, ownerId);
  const empty: LinearAccountsStateV1 = { ...rollout, readOnly, accounts: [] };
  if (!loadAccounts || (mockAuth && !rollout.available)) return rollout.enabled ? empty : undefined;
  try {
    const state = await createLinearIntegrationService().accounts(ownerId, readOnly);
    return state.enabled || state.accounts.length ? state : undefined;
  } catch {
    return rollout.enabled
      ? { ...empty, available: false, issueCreateAvailable: false, initialLoadError: true }
      : undefined;
  }
}
