import { describe, expect, it, vi } from "vitest";

import type { SonautPatch } from "@uredan/ui";
import {
  errorWmrpf,
  notificationR4pbj,
  playNotificationSound,
  prepareNotificationSound,
  warningC5yv5
} from "./notification-sounds";

describe("notification sounds", () => {
  it("retains the supplied Sonaut recipes exactly", () => {
    expect(errorWmrpf).toEqual({
      layers: [
        {
          source: { type: "sine", frequency: 631.334 },
          envelope: {
            attack: 0.006,
            decay: 0.073,
            sustain: 0,
            release: 0,
            curve: "ramp"
          },
          gain: 0.15,
          effects: [{ type: "reverb", decay: 0.584, mix: 0.172 }]
        },
        {
          source: { type: "sine", frequency: 562.455 },
          envelope: {
            attack: 0.006,
            decay: 0.236,
            sustain: 0,
            release: 0,
            curve: "ramp"
          },
          gain: 0.179,
          delay: 0.191,
          effects: [{ type: "reverb", decay: 0.584, mix: 0.172 }]
        }
      ]
    });
    expect(warningC5yv5).toEqual({
      layers: [
        {
          source: { type: "sine", frequency: 792 },
          envelope: { attack: 0.004, decay: 0.094, sustain: 0, release: 0 },
          gain: 0.195
        },
        {
          source: { type: "sine", frequency: 839.1 },
          envelope: { attack: 0.004, decay: 0.094, sustain: 0, release: 0 },
          gain: 0.195,
          delay: 0.14
        }
      ]
    });
    expect(notificationR4pbj).toEqual({
      layers: [
        {
          source: { type: "sine", frequency: 563.2891846413726 },
          envelope: {
            attack: 0.06,
            decay: 0.2874119272770198,
            sustain: 0,
            release: 0.004,
            curve: "ramp"
          },
          gain: 0.074,
          effects: [{ type: "delay", delay: 0.15, feedback: 0.2, wet: 0.12, lowpass: 2500 }]
        },
        {
          source: { type: "sine", frequency: 563.2891846413726, detune: 12 },
          envelope: {
            attack: 0.06,
            decay: 0.3649053232547111,
            sustain: 0,
            release: 0.004,
            curve: "ramp"
          },
          gain: 0.068,
          effects: [{ type: "delay", delay: 0.15, feedback: 0.2, wet: 0.12, lowpass: 2500 }]
        }
      ]
    });
  });

  it("maps error, warning, and standard feedback to their matching recipes", () => {
    const player = vi.fn((_patch: SonautPatch) => true);

    expect(playNotificationSound("error", { enabled: true, player })).toBe(true);
    expect(playNotificationSound("warning", { enabled: true, player })).toBe(true);
    expect(playNotificationSound("standard", { enabled: true, player })).toBe(true);
    expect(player.mock.calls.map(([recipe]) => recipe)).toEqual([
      errorWmrpf,
      warningC5yv5,
      notificationR4pbj
    ]);
  });

  it("deduplicates a stable notification ID within the default window", () => {
    const player = vi.fn((_patch: SonautPatch) => true);

    expect(playNotificationSound("error", { enabled: true, id: "sync", now: 1_000, player })).toBe(
      true
    );
    expect(
      playNotificationSound("warning", { enabled: true, id: "sync", now: 5_999, player })
    ).toBe(false);
    expect(playNotificationSound("error", { enabled: true, id: "sync", now: 6_000, player })).toBe(
      true
    );
    expect(player).toHaveBeenCalledTimes(2);
  });

  it("stays silent when disabled and contains player failures", () => {
    const player = vi.fn((_patch: SonautPatch) => {
      throw new Error("Audio output is unavailable");
    });

    expect(playNotificationSound("standard", { enabled: false, player })).toBe(false);
    expect(player).not.toHaveBeenCalled();
    expect(playNotificationSound("standard", { enabled: true, player })).toBe(false);
  });

  it("prepares the shared player only when feedback is enabled", () => {
    const prepare = vi.fn(() => true);

    expect(prepareNotificationSound({ enabled: true, prepare })).toBe(true);
    expect(prepare).toHaveBeenCalledOnce();
    expect(prepareNotificationSound({ enabled: false, prepare })).toBe(false);
    expect(prepare).toHaveBeenCalledOnce();
  });
});
