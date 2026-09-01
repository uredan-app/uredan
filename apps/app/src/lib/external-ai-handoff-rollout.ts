/**
 * External assistant handoffs stay fail-closed after Google OAuth approval.
 * Approval satisfied the Calendar data-access review, not the separate consent,
 * provider-policy, and derived-data gates in ADRs 0012, 0027, and 0033 or the
 * required protected-production readback. This gates the
 * task-surface actions and side effects only; the Settings controls were
 * deliberately removed so restoring the full feature requires a reviewed code
 * change rather than one local constant flip.
 */
export const EXTERNAL_AI_HANDOFFS_ENABLED = false;

export function requireExternalAiHandoffsEnabled(
  enabled: boolean = EXTERNAL_AI_HANDOFFS_ENABLED
): void {
  if (!enabled) {
    throw new Error("External AI handoffs are temporarily unavailable.");
  }
}
