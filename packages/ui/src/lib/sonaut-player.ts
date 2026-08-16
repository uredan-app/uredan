/*
 * Adapted from Sonaut's dependency-free Web Audio player:
 * https://github.com/m1ckc3s/procedural-sounds/blob/main/lib/audio/export/snippet.ts
 * Copyright (c) 2026 Mick Cesanek. MIT License.
 * Full license text: ../../../../THIRD_PARTY_NOTICES.md.
 */

type SonautFrequency =
  | number
  | {
      start: number;
      end: number;
      time?: number;
    };

type SonautEnvelope = {
  attack?: number;
  decay: number;
  sustain?: number;
  release?: number;
  curve?: "ramp";
};

type SonautFilter = {
  type: BiquadFilterType;
  frequency: number;
  Q?: number;
  resonance?: number;
  envelope?: {
    attack?: number;
    peak: number;
    decay: number;
  };
};

type SonautReverbEffect = {
  type: "reverb";
  decay?: number;
  mix?: number;
  damping?: number;
  roomSize?: number;
  preDelay?: number;
};

type SonautDelayEffect = {
  type: "delay";
  delay: number;
  feedback: number;
  wet: number;
  lowpass?: number;
};

type SonautEffect = SonautReverbEffect | SonautDelayEffect;

type SonautNoiseSource = {
  type: "noise";
  color?: "white" | "pink" | "brown";
};

type SonautOscillatorSource = {
  type: Exclude<OscillatorType, "custom">;
  frequency: SonautFrequency;
  detune?: number;
  fm?: {
    ratio: number;
    depth: number;
  };
};

export type SonautLayer = {
  source: SonautNoiseSource | SonautOscillatorSource;
  envelope?: SonautEnvelope;
  gain?: number;
  delay?: number;
  filter?: SonautFilter | readonly SonautFilter[];
  effects?: readonly SonautEffect[];
};

export type SonautPatch = {
  layers: readonly SonautLayer[];
};

type AudioContextConstructor = new () => AudioContext;
type WebKitAudioWindow = Window &
  typeof globalThis & {
    webkitAudioContext?: AudioContextConstructor;
  };

let sharedContext: AudioContext | null = null;
const impulseCache = new Map<string, AudioBuffer>();

function browserAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (sharedContext && sharedContext.state !== "closed") return sharedContext;

  const audioWindow = window as WebKitAudioWindow;
  const Context = audioWindow.AudioContext ?? audioWindow.webkitAudioContext;
  if (!Context) return null;
  sharedContext = new Context();
  return sharedContext;
}

function resumeContext(context: AudioContext): void {
  if (context.state === "suspended") void context.resume().catch(() => undefined);
}

/** Prepare the shared player during a user gesture without emitting audio. */
export function prepareSoundPlayer(): boolean {
  const context = browserAudioContext();
  if (!context || context.state === "closed") return false;
  resumeContext(context);
  return true;
}

/** Play a Sonaut patch through one lazily reused browser AudioContext. */
export function playSound(patch: SonautPatch, context?: AudioContext): boolean {
  const resolvedContext = context ?? browserAudioContext();
  if (!resolvedContext || resolvedContext.state === "closed") return false;
  const ctx: AudioContext = resolvedContext;
  resumeContext(ctx);

  const silence = 0.0001;
  const startTime = ctx.currentTime;

  function noiseBuffer(seconds: number, color: SonautNoiseSource["color"]): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    if (color === "pink") {
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
      for (let index = 0; index < length; index += 1) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.969 * b2 + white * 0.153852;
        b3 = 0.8665 * b3 + white * 0.3104856;
        b4 = 0.55 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.016898;
        data[index] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
      }
    } else if (color === "brown") {
      let previous = 0;
      for (let index = 0; index < length; index += 1) {
        const white = Math.random() * 2 - 1;
        previous = (previous + 0.02 * white) / 1.02;
        data[index] = previous * 3.5;
      }
    } else {
      for (let index = 0; index < length; index += 1) {
        data[index] = Math.random() * 2 - 1;
      }
    }
    return buffer;
  }

  function impulse(length: number, damping: number): AudioBuffer {
    const key = `${ctx.sampleRate}|${length}|${damping}`;
    const cached = impulseCache.get(key);
    if (cached) return cached;

    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let channel = 0; channel < 2; channel += 1) {
      const data = buffer.getChannelData(channel);
      for (let index = 0; index < length; index += 1) {
        data[index] = (Math.random() * 2 - 1) * Math.exp(-index / (length * 0.28));
      }
      if (damping > 0) {
        const coefficient = Math.min(damping, 0.99);
        let previous = 0;
        for (let index = 0; index < length; index += 1) {
          previous = data[index]! * (1 - coefficient) + previous * coefficient;
          data[index] = previous;
        }
      }
    }

    if (impulseCache.size >= 24) {
      const oldestKey = impulseCache.keys().next().value;
      if (oldestKey) impulseCache.delete(oldestKey);
    }
    impulseCache.set(key, buffer);
    return buffer;
  }

  function reverb(options: SonautReverbEffect): {
    input: GainNode;
    output: GainNode;
    nodes: AudioNode[];
    tail: number;
  } {
    const decay = options.decay ?? 0.5;
    const mix = options.mix ?? 0.3;
    const damping = options.damping ?? 0;
    const input = ctx.createGain();
    const output = ctx.createGain();
    const dry = ctx.createGain();
    dry.gain.value = 1 - mix;
    input.connect(dry);
    dry.connect(output);
    const wet = ctx.createGain();
    wet.gain.value = mix;
    input.connect(wet);
    const wetOutput = ctx.createGain();
    wetOutput.connect(output);
    const seconds = decay * (options.roomSize ?? 1);
    const length = Math.max(1, Math.ceil(ctx.sampleRate * seconds));
    const convolver = ctx.createConvolver();
    convolver.buffer = impulse(length, damping);
    const nodes: AudioNode[] = [input, output, dry, wet, wetOutput, convolver];
    const preDelay = options.preDelay ?? 0;
    if (preDelay > 0) {
      const delay = ctx.createDelay(Math.max(preDelay + 0.01, 1));
      delay.delayTime.value = preDelay;
      wet.connect(delay);
      delay.connect(convolver);
      nodes.push(delay);
    } else {
      wet.connect(convolver);
    }
    convolver.connect(wetOutput);
    return { input, output, nodes, tail: preDelay + seconds };
  }

  function delay(options: SonautDelayEffect): {
    input: GainNode;
    output: GainNode;
    nodes: AudioNode[];
    tail: number;
  } {
    const input = ctx.createGain();
    const output = ctx.createGain();
    input.connect(output);
    const delayNode = ctx.createDelay(1);
    delayNode.delayTime.value = options.delay;
    const lowPass = ctx.createBiquadFilter();
    lowPass.type = "lowpass";
    lowPass.frequency.value = options.lowpass ?? 4_000;
    const feedback = ctx.createGain();
    feedback.gain.value = options.feedback;
    const wet = ctx.createGain();
    wet.gain.value = options.wet;
    input.connect(delayNode);
    delayNode.connect(lowPass);
    lowPass.connect(feedback);
    feedback.connect(delayNode);
    lowPass.connect(wet);
    wet.connect(output);
    const tail =
      options.feedback <= 0
        ? 0
        : options.feedback >= 1
          ? options.delay
          : options.delay * (1 + Math.ceil(Math.log(0.001) / Math.log(options.feedback)));
    return {
      input,
      output,
      nodes: [input, output, delayNode, lowPass, feedback, wet],
      tail
    };
  }

  function disconnectAll(nodes: AudioNode[]): void {
    for (const node of nodes) {
      try {
        node.disconnect();
      } catch {
        // A browser may have already disconnected a finished node.
      }
    }
  }

  for (const layer of patch.layers) {
    const layerStart = startTime + (layer.delay ?? 0);
    const gain = layer.gain ?? 0.5;
    const envelope = layer.envelope;
    const attack = envelope?.attack ?? 0;
    const decay = envelope?.decay ?? 0;
    const sustain = envelope?.sustain ?? 0;
    const release = envelope?.release ?? 0;
    const duration = envelope ? attack + decay + release : 0.5;

    const gainNode = ctx.createGain();
    if (!envelope) {
      gainNode.gain.setValueAtTime(gain, layerStart);
      gainNode.gain.setTargetAtTime(silence, layerStart, 0.15);
    } else if (envelope.curve === "ramp") {
      const peak = Math.max(gain, silence);
      gainNode.gain.setValueAtTime(silence, layerStart);
      if (attack > 0) {
        gainNode.gain.exponentialRampToValueAtTime(peak, layerStart + attack);
      } else {
        gainNode.gain.setValueAtTime(peak, layerStart);
      }
      gainNode.gain.exponentialRampToValueAtTime(silence, layerStart + attack + decay);
    } else {
      gainNode.gain.setValueAtTime(silence, layerStart);
      if (attack > 0) {
        gainNode.gain.linearRampToValueAtTime(gain, layerStart + attack);
      } else {
        gainNode.gain.setValueAtTime(gain, layerStart);
      }
      if (sustain > 0) {
        gainNode.gain.setTargetAtTime(
          Math.max(sustain * gain, silence),
          layerStart + attack,
          decay / 3
        );
        if (release > 0) {
          gainNode.gain.setTargetAtTime(silence, layerStart + attack + decay, release / 3);
        }
      } else {
        gainNode.gain.setTargetAtTime(silence, layerStart + attack, decay / 3);
      }
    }

    let source: AudioScheduledSourceNode;
    if (layer.source.type === "noise") {
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuffer(duration + 0.1, layer.source.color);
      source = noise;
    } else {
      const oscillator = ctx.createOscillator();
      oscillator.type = layer.source.type;
      const frequency = layer.source.frequency;
      if (typeof frequency === "number") {
        oscillator.frequency.setValueAtTime(frequency, layerStart);
      } else {
        oscillator.frequency.setValueAtTime(frequency.start, layerStart);
        oscillator.frequency.exponentialRampToValueAtTime(
          Math.max(frequency.end, 1),
          layerStart + Math.min(frequency.time ?? duration, duration)
        );
      }
      if (layer.source.detune) oscillator.detune.value = layer.source.detune;
      if (layer.source.fm) {
        const carrier = typeof frequency === "number" ? frequency : frequency.start;
        const modulator = ctx.createOscillator();
        modulator.type = "sine";
        modulator.frequency.value = carrier * layer.source.fm.ratio;
        const modulationGain = ctx.createGain();
        modulationGain.gain.value = layer.source.fm.depth;
        modulator.connect(modulationGain);
        modulationGain.connect(oscillator.frequency);
        modulator.start(layerStart);
        modulator.stop(layerStart + duration + 0.1);
      }
      source = oscillator;
    }
    source.start(layerStart);
    source.stop(layerStart + duration + 0.1);

    let node: AudioNode = source;
    const ownedNodes: AudioNode[] = [source, gainNode];
    const filters = !layer.filter
      ? []
      : Array.isArray(layer.filter)
        ? layer.filter
        : [layer.filter];
    for (const filter of filters) {
      const biquad = ctx.createBiquadFilter();
      biquad.type = filter.type;
      biquad.frequency.setValueAtTime(filter.frequency, layerStart);
      biquad.Q.value = filter.Q ?? filter.resonance ?? 1;
      if (filter.envelope) {
        const peakAt = layerStart + (filter.envelope.attack ?? 0);
        biquad.frequency.linearRampToValueAtTime(filter.envelope.peak, peakAt);
        biquad.frequency.exponentialRampToValueAtTime(
          Math.max(filter.frequency, 1),
          peakAt + filter.envelope.decay
        );
      }
      node.connect(biquad);
      node = biquad;
      ownedNodes.push(biquad);
    }
    node.connect(gainNode);

    let output: AudioNode = gainNode;
    const effectNodes: AudioNode[] = [];
    let effectTail = 0;
    for (const effect of layer.effects ?? []) {
      const built = effect.type === "reverb" ? reverb(effect) : delay(effect);
      output.connect(built.input);
      output = built.output;
      effectNodes.push(...built.nodes);
      effectTail += built.tail;
    }
    output.connect(ctx.destination);
    source.onended = () => {
      disconnectAll(ownedNodes);
      if (effectNodes.length > 0) {
        window.setTimeout(() => disconnectAll(effectNodes), (effectTail + 0.2) * 1_000);
      }
    };
  }

  return true;
}
