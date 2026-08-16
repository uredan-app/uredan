"use client";

import { playSound, prepareSoundPlayer, successCggrg } from "@uredan/ui";

import { soundFeedbackEnabled } from "./sound-feedback-preference";

export { successCggrg } from "@uredan/ui";

export function prepareTaskCompletionSound({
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

export function playTaskCompletionSound({
  enabled = soundFeedbackEnabled(),
  player = playSound
}: {
  enabled?: boolean;
  player?: typeof playSound;
} = {}): boolean {
  if (!enabled) return false;
  try {
    return player(successCggrg);
  } catch {
    // Sound feedback must never turn a confirmed completion into an error.
    return false;
  }
}
