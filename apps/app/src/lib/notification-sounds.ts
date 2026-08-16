"use client";

import {
  errorWmrpf,
  notificationR4pbj,
  playSound,
  prepareSoundPlayer,
  warningC5yv5,
  type SonautPatch
} from "@uredan/ui";

import { soundFeedbackEnabled } from "./sound-feedback-preference";

export { errorWmrpf, notificationR4pbj, warningC5yv5 } from "@uredan/ui";

export type NotificationSoundKind = "standard" | "warning" | "error";

export const NOTIFICATION_SOUND_DEDUPE_MS = 5_000;

const recentNotificationSounds = new Map<string, number>();

function recipeForNotification(kind: NotificationSoundKind): SonautPatch {
  if (kind === "error") return errorWmrpf;
  if (kind === "warning") return warningC5yv5;
  return notificationR4pbj;
}

function notificationSoundKey(id: string | number): string {
  return `${typeof id}:${id}`;
}

function rememberNotificationSound(key: string, now: number): void {
  if (recentNotificationSounds.size >= 100) {
    for (const [candidate, playedAt] of recentNotificationSounds) {
      if (now - playedAt >= NOTIFICATION_SOUND_DEDUPE_MS)
        recentNotificationSounds.delete(candidate);
    }
    if (recentNotificationSounds.size >= 100) {
      const oldest = recentNotificationSounds.keys().next().value;
      if (oldest) recentNotificationSounds.delete(oldest);
    }
  }
  recentNotificationSounds.set(key, now);
}

export function prepareNotificationSound({
  enabled = soundFeedbackEnabled(),
  prepare = prepareSoundPlayer
}: {
  enabled?: boolean;
  prepare?: typeof prepareSoundPlayer;
} = {}): boolean {
  if (!enabled) return false;
  try {
    return prepare();
  } catch {
    return false;
  }
}

export function playNotificationSound(
  kind: NotificationSoundKind,
  {
    enabled = soundFeedbackEnabled(),
    id,
    now = Date.now(),
    player = playSound
  }: {
    enabled?: boolean;
    id?: string | number;
    now?: number;
    player?: typeof playSound;
  } = {}
): boolean {
  if (!enabled) return false;
  const key = id === undefined ? null : notificationSoundKey(id);
  if (
    key &&
    now - (recentNotificationSounds.get(key) ?? Number.NEGATIVE_INFINITY) <
      NOTIFICATION_SOUND_DEDUPE_MS
  ) {
    return false;
  }

  try {
    const played = player(recipeForNotification(kind));
    if (played && key) rememberNotificationSound(key, now);
    return played;
  } catch {
    // Sound feedback must never prevent or replace the notification.
    return false;
  }
}
