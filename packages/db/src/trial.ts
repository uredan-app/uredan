export const TRIAL_DURATION_MS = 72 * 60 * 60 * 1000;

export interface TrialWindow {
  startedAt: Date;
  endsAt: Date;
}

export function createTrialWindow(now = new Date()): TrialWindow {
  return {
    startedAt: new Date(now),
    endsAt: new Date(now.getTime() + TRIAL_DURATION_MS)
  };
}

export function isTrialActive(trialEndsAt: Date | null | undefined, now = new Date()): boolean {
  return trialEndsAt !== null && trialEndsAt !== undefined && trialEndsAt > now;
}

export function trialMillisecondsRemaining(
  trialEndsAt: Date | null | undefined,
  now = new Date()
): number {
  return Math.max(0, (trialEndsAt?.getTime() ?? 0) - now.getTime());
}
