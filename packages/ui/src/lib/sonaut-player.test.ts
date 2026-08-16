import { describe, expect, it, vi } from "vitest";

import { errorWmrpf, notificationR4pbj } from "./feedback-sounds";
import { playSound } from "./sonaut-player";
import { successCggrg } from "./feedback-sounds";

function createAudioParam() {
  return {
    value: 0,
    setValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn()
  } as unknown as AudioParam;
}

function createSoundContext(state: AudioContextState = "running") {
  const oscillators: Array<{
    frequency: AudioParam;
    disconnect: ReturnType<typeof vi.fn>;
    onended: (() => void) | null;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
  }> = [];
  const gains: Array<{ gain: AudioParam; disconnect: ReturnType<typeof vi.fn> }> = [];
  const destination = {} as AudioDestinationNode;
  const createBuffer = vi.fn((channels: number, length: number) => {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return {
      getChannelData: (channel: number) => data[channel]
    } as unknown as AudioBuffer;
  });
  const createBiquadFilter = vi.fn(() => ({
    type: "lowpass" as BiquadFilterType,
    frequency: createAudioParam(),
    Q: createAudioParam(),
    connect: vi.fn(),
    disconnect: vi.fn()
  }));
  const createConvolver = vi.fn(() => ({
    buffer: null as AudioBuffer | null,
    connect: vi.fn(),
    disconnect: vi.fn()
  }));
  const createDelay = vi.fn(() => ({
    delayTime: createAudioParam(),
    connect: vi.fn(),
    disconnect: vi.fn()
  }));
  const context = {
    state,
    currentTime: 4,
    sampleRate: 48_000,
    destination,
    resume: vi.fn(async () => undefined),
    createBiquadFilter,
    createBuffer,
    createConvolver,
    createDelay,
    createGain: vi.fn(() => {
      const node = {
        gain: createAudioParam(),
        connect: vi.fn(),
        disconnect: vi.fn()
      };
      gains.push(node);
      return node;
    }),
    createOscillator: vi.fn(() => {
      const node = {
        type: "sine" as OscillatorType,
        frequency: createAudioParam(),
        detune: createAudioParam(),
        connect: vi.fn(),
        disconnect: vi.fn(),
        onended: null as (() => void) | null,
        start: vi.fn(),
        stop: vi.fn()
      };
      oscillators.push(node);
      return node;
    })
  } as unknown as AudioContext;

  return {
    context,
    createBiquadFilter,
    createBuffer,
    createConvolver,
    createDelay,
    destination,
    gains,
    oscillators
  };
}

describe("Sonaut player", () => {
  it("schedules both sine layers at their supplied frequencies and delay", () => {
    const { context, gains, oscillators } = createSoundContext();

    expect(playSound(successCggrg, context)).toBe(true);
    expect(oscillators).toHaveLength(2);
    expect(gains).toHaveLength(2);
    expect(oscillators[0]!.frequency.setValueAtTime).toHaveBeenCalledWith(1006.333, 4);
    expect(oscillators[1]!.frequency.setValueAtTime).toHaveBeenCalledWith(1129.571, 4.039);
    expect(oscillators[0]!.start).toHaveBeenCalledWith(4);
    expect(oscillators[1]!.start).toHaveBeenCalledWith(4.039);
    expect(gains[0]!.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0.048, 4.003);
    expect(gains[1]!.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0.127, 4.042);

    oscillators[0]!.onended?.();
    expect(oscillators[0]!.disconnect).toHaveBeenCalledOnce();
    expect(gains[0]!.disconnect).toHaveBeenCalledOnce();
  });

  it("requests resume for a suspended context and rejects a closed context", () => {
    const suspended = createSoundContext("suspended");
    expect(playSound(successCggrg, suspended.context)).toBe(true);
    expect(suspended.context.resume).toHaveBeenCalledOnce();

    const closed = createSoundContext("closed");
    expect(playSound(successCggrg, closed.context)).toBe(false);
    expect(closed.oscillators).toHaveLength(0);
  });

  it("builds the reverb and delay effect paths used by notification sounds", () => {
    const reverb = createSoundContext();
    expect(playSound(errorWmrpf, reverb.context)).toBe(true);
    expect(reverb.createConvolver).toHaveBeenCalledTimes(2);
    expect(reverb.createBuffer).toHaveBeenCalled();

    const delay = createSoundContext();
    expect(playSound(notificationR4pbj, delay.context)).toBe(true);
    expect(delay.createDelay).toHaveBeenCalledTimes(2);
    expect(delay.createBiquadFilter).toHaveBeenCalledTimes(2);
  });
});
