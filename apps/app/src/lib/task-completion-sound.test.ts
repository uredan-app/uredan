import { describe, expect, it, vi } from "vitest";

import {
  playTaskCompletionSound,
  prepareTaskCompletionSound,
  successCggrg
} from "./task-completion-sound";

describe("task completion sound", () => {
  it("retains the supplied success-cggrg recipe exactly", () => {
    expect(successCggrg).toEqual({
      layers: [
        {
          source: { type: "sine", frequency: 1006.333 },
          envelope: { attack: 0.003, decay: 0.043, sustain: 0, release: 0 },
          gain: 0.048
        },
        {
          source: { type: "sine", frequency: 1129.571 },
          envelope: { attack: 0.003, decay: 0.171, sustain: 0, release: 0 },
          gain: 0.127,
          delay: 0.039
        }
      ]
    });
  });

  it("plays once when enabled and remains silent when disabled", () => {
    const player = vi.fn(() => true);

    expect(playTaskCompletionSound({ enabled: true, player })).toBe(true);
    expect(player).toHaveBeenCalledOnce();
    expect(player).toHaveBeenCalledWith(successCggrg);

    expect(playTaskCompletionSound({ enabled: false, player })).toBe(false);
    expect(player).toHaveBeenCalledOnce();
  });

  it("prepares the player only when sound is enabled", () => {
    const prepare = vi.fn(() => true);

    expect(prepareTaskCompletionSound({ enabled: true, prepare })).toBe(true);
    expect(prepare).toHaveBeenCalledOnce();
    expect(prepareTaskCompletionSound({ enabled: false, prepare })).toBe(false);
    expect(prepare).toHaveBeenCalledOnce();
  });

  it("does not surface audio failures as task failures", () => {
    const player = vi.fn(() => {
      throw new Error("Audio output is unavailable");
    });

    expect(playTaskCompletionSound({ enabled: true, player })).toBe(false);
  });
});
