import { clampA4Hz, DEFAULT_A4_HZ, midiToHz } from "./theory.ts";
import type { InstrumentId } from "./types.ts";

export const SPATIAL_MODES = ["wide", "inside", "off"] as const;

export type SpatialMode = (typeof SPATIAL_MODES)[number];

export function isSpatialMode(value: unknown): value is SpatialMode {
  return typeof value === "string" && (SPATIAL_MODES as readonly string[]).includes(value);
}

export type EqSettings = {
  enabled: boolean;
  /** Low-shelf gain in dB (-12..+12). */
  lowGain: number;
  /** Low-shelf corner frequency in Hz (40..400). */
  lowFreq: number;
  /** Mid peaking gain in dB (-12..+12). */
  midGain: number;
  /** Mid peaking center frequency in Hz (250..4000). */
  midFreq: number;
  /** Mid peaking quality factor / bandwidth (0.4..4.0). */
  midQ: number;
  /** High-shelf gain in dB (-12..+12). */
  highGain: number;
  /** High-shelf corner frequency in Hz (2000..14000). */
  highFreq: number;
};

export const EQ_LIMITS = {
  gainMin: -12,
  gainMax: 12,
  lowFreqMin: 40,
  lowFreqMax: 400,
  midFreqMin: 250,
  midFreqMax: 4000,
  midQMin: 0.4,
  midQMax: 4.0,
  highFreqMin: 2000,
  highFreqMax: 14000,
} as const;

export const DEFAULT_EQ: Readonly<EqSettings> = {
  enabled: true,
  lowGain: 0,
  lowFreq: 120,
  midGain: 0,
  midFreq: 1000,
  midQ: 1.0,
  highGain: 0,
  highFreq: 5200,
};

export const EQ_CURVE_PRESETS: ReadonlyArray<{ id: string; label: string; eq: EqSettings }> = [
  { id: "flat", label: "Flat", eq: { ...DEFAULT_EQ } },
  {
    id: "warm-432",
    label: "Warm 432",
    eq: { enabled: true, lowGain: 3.5, lowFreq: 110, midGain: -1.5, midFreq: 680, midQ: 0.9, highGain: 2.0, highFreq: 7200 },
  },
  {
    id: "deep-sub",
    label: "Deep Sub",
    eq: { enabled: true, lowGain: 6.0, lowFreq: 82, midGain: -2.5, midFreq: 480, midQ: 1.1, highGain: 1.0, highFreq: 6200 },
  },
  {
    id: "crystal-air",
    label: "Crystal Air",
    eq: { enabled: true, lowGain: -1.5, lowFreq: 100, midGain: 1.0, midFreq: 2200, midQ: 0.85, highGain: 5.5, highFreq: 6800 },
  },
  {
    id: "velvet-scoop",
    label: "Velvet Scoop",
    eq: { enabled: true, lowGain: 4.0, lowFreq: 130, midGain: -4.0, midFreq: 950, midQ: 0.95, highGain: 4.0, highFreq: 5400 },
  },
  {
    id: "focus-mid",
    label: "Focus Mid",
    eq: { enabled: true, lowGain: -2.0, lowFreq: 115, midGain: 4.5, midFreq: 1450, midQ: 1.25, highGain: -1.0, highFreq: 6500 },
  },
];

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function clampEq(input?: Partial<EqSettings> | null): EqSettings {
  const src = input ?? {};
  const enabled = src.enabled !== false;
  const lowGain = round1(clamp(typeof src.lowGain === "number" ? src.lowGain : DEFAULT_EQ.lowGain, EQ_LIMITS.gainMin, EQ_LIMITS.gainMax));
  const lowFreq = Math.round(clamp(typeof src.lowFreq === "number" ? src.lowFreq : DEFAULT_EQ.lowFreq, EQ_LIMITS.lowFreqMin, EQ_LIMITS.lowFreqMax));
  const midGain = round1(clamp(typeof src.midGain === "number" ? src.midGain : DEFAULT_EQ.midGain, EQ_LIMITS.gainMin, EQ_LIMITS.gainMax));
  const midFreq = Math.round(clamp(typeof src.midFreq === "number" ? src.midFreq : DEFAULT_EQ.midFreq, EQ_LIMITS.midFreqMin, EQ_LIMITS.midFreqMax));
  const midQ = round2(clamp(typeof src.midQ === "number" ? src.midQ : DEFAULT_EQ.midQ, EQ_LIMITS.midQMin, EQ_LIMITS.midQMax));
  const highGain = round1(clamp(typeof src.highGain === "number" ? src.highGain : DEFAULT_EQ.highGain, EQ_LIMITS.gainMin, EQ_LIMITS.gainMax));
  const highFreq = Math.round(clamp(typeof src.highFreq === "number" ? src.highFreq : DEFAULT_EQ.highFreq, EQ_LIMITS.highFreqMin, EQ_LIMITS.highFreqMax));
  return { enabled, lowGain, lowFreq, midGain, midFreq, midQ, highGain, highFreq };
}

export function eqIsFlat(eq: EqSettings): boolean {
  if (!eq.enabled) return true;
  return Math.abs(eq.lowGain) < 0.05 && Math.abs(eq.midGain) < 0.05 && Math.abs(eq.highGain) < 0.05;
}

export function eqEquals(a: EqSettings, b: EqSettings): boolean {
  return (
    a.enabled === b.enabled &&
    Math.abs(a.lowGain - b.lowGain) < 0.05 &&
    Math.abs(a.lowFreq - b.lowFreq) < 1 &&
    Math.abs(a.midGain - b.midGain) < 0.05 &&
    Math.abs(a.midFreq - b.midFreq) < 1 &&
    Math.abs(a.midQ - b.midQ) < 0.02 &&
    Math.abs(a.highGain - b.highGain) < 0.05 &&
    Math.abs(a.highFreq - b.highFreq) < 1
  );
}

/** Evaluate exact Audio EQ Cookbook biquad magnitude response in dB at `freqHz`. */
function biquadDbAt(
  type: "lowshelf" | "peaking" | "highshelf",
  centerHz: number,
  gainDb: number,
  q: number,
  freqHz: number,
  sampleRate: number,
): number {
  if (Math.abs(gainDb) < 1e-4) return 0;
  const { b0, b1, b2, a0, a1, a2 } = eqCoefficients(type, centerHz, gainDb, q, sampleRate);
  const fs = Math.max(8000, sampleRate);
  const w = (2 * Math.PI * Math.min(fs * 0.495, Math.max(5, freqHz))) / fs;
  const c1 = Math.cos(w);
  const s1 = Math.sin(w);
  const c2 = Math.cos(2 * w);
  const s2 = Math.sin(2 * w);
  const nr = b0 + b1 * c1 + b2 * c2;
  const ni = -(b1 * s1 + b2 * s2);
  const dr = a0 + a1 * c1 + a2 * c2;
  const di = -(a1 * s1 + a2 * s2);
  const magSq = (nr * nr + ni * ni) / Math.max(1e-18, dr * dr + di * di);
  return 10 * Math.log10(Math.max(1e-12, magSq));
}

export function eqCoefficients(type: "lowshelf" | "peaking" | "highshelf", centerHz: number, gainDb: number, q: number, sampleRate: number) {
  const fs = Math.max(8000, sampleRate);
  const f0 = Math.min(fs * 0.48, Math.max(10, centerHz));
  const w0 = (2 * Math.PI * f0) / fs;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const A = Math.pow(10, gainDb / 40);
  let b0 = 1;
  let b1 = 0;
  let b2 = 0;
  let a0 = 1;
  let a1 = 0;
  let a2 = 0;
  if (type === "peaking") {
    const alpha = sinW0 / (2 * Math.max(0.1, q));
    b0 = 1 + alpha * A;
    b1 = -2 * cosW0;
    b2 = 1 - alpha * A;
    a0 = 1 + alpha / A;
    a1 = -2 * cosW0;
    a2 = 1 - alpha / A;
  } else if (type === "lowshelf") {
    const alpha = sinW0 * Math.SQRT1_2;
    const twoSqrtA = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 - (A - 1) * cosW0 + twoSqrtA);
    b1 = 2 * A * (A - 1 - (A + 1) * cosW0);
    b2 = A * (A + 1 - (A - 1) * cosW0 - twoSqrtA);
    a0 = A + 1 + (A - 1) * cosW0 + twoSqrtA;
    a1 = -2 * (A - 1 + (A + 1) * cosW0);
    a2 = A + 1 + (A - 1) * cosW0 - twoSqrtA;
  } else {
    const alpha = sinW0 * Math.SQRT1_2;
    const twoSqrtA = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 + (A - 1) * cosW0 + twoSqrtA);
    b1 = -2 * A * (A - 1 + (A + 1) * cosW0);
    b2 = A * (A + 1 + (A - 1) * cosW0 - twoSqrtA);
    a0 = A + 1 - (A - 1) * cosW0 + twoSqrtA;
    a1 = 2 * (A - 1 - (A + 1) * cosW0);
    a2 = A + 1 - (A - 1) * cosW0 - twoSqrtA;
  }
  return { b0, b1, b2, a0, a1, a2 };
}

export function eqResponseDbAt(
  freqHz: number,
  eq: EqSettings,
  sampleRate = 48000,
): { lowDb: number; midDb: number; highDb: number; totalDb: number } {
  if (!eq.enabled) return { lowDb: 0, midDb: 0, highDb: 0, totalDb: 0 };
  const lowDb = biquadDbAt("lowshelf", eq.lowFreq, eq.lowGain, 0.707, freqHz, sampleRate);
  const midDb = biquadDbAt("peaking", eq.midFreq, eq.midGain, eq.midQ, freqHz, sampleRate);
  const highDb = biquadDbAt("highshelf", eq.highFreq, eq.highGain, 0.707, freqHz, sampleRate);
  return { lowDb, midDb, highDb, totalDb: lowDb + midDb + highDb };
}

export type Vec3Point = { x: number; y: number; z: number };

type Layer = {
  bus: GainNode;
  slotGains: GainNode[];
  groups: OscillatorNode[][];
  midis: number[];
  octave: number;
  baseShareGain: number;
};

type Voice = {
  gain: GainNode;
  filter: BiquadFilterNode;
  delayL: DelayNode;
  delayR: DelayNode;
  shadowL: BiquadFilterNode;
  shadowR: BiquadFilterNode;
  panL: GainNode;
  panR: GainNode;
  merger: ChannelMergerNode;
  wetSend: GainNode;
  layer: Layer | null;
  chord: string;
  level: number;
  instrument: InstrumentId;
  holdKey: string;
  holdAt: number;
  lastDelayL: number;
  lastDelayR: number;
  lastGainL: number;
  lastGainR: number;
  lastShadowL: number;
  lastShadowR: number;
  lastWet: number;
  lastCut: number;
  lastQ: number;
};

type VoiceProfile = {
  partials: number[];
  gain: number;
  octave?: number;
  detuneCents?: number;
  cutoffScale?: number;
  resonance?: number;
  attack?: number;
};

export const VOICE_PROFILES: Record<InstrumentId, VoiceProfile> = {
  glass: {
    partials: [0, 1, 0.16, 0.06, 0.025, 0.01],
    gain: 0.1,
    cutoffScale: 1,
    resonance: 0.55,
    attack: 0.045,
  },
  mallet: {
    partials: [0, 1, 0.2, 0.58, 0.16, 0.07, 0.03],
    gain: 0.12,
    cutoffScale: 0.85,
    resonance: 0.65,
    attack: 0.022,
  },
  air: {
    partials: [0, 1, 0.48, 0.14, 0.05, 0.015],
    gain: 0.1,
    cutoffScale: 0.48,
    resonance: 0.5,
    attack: 0.085,
  },
  bell: {
    partials: [0, 1, 0.55, 0.18, 0.42, 0.1, 0.06, 0.28, 0.04],
    gain: 0.11,
    cutoffScale: 1,
    resonance: 0.75,
    attack: 0.026,
  },
  string: {
    partials: [0, 1, 0.5, 0.28, 0.16, 0.08, 0.04],
    gain: 0.1,
    detuneCents: 6,
    cutoffScale: 0.78,
    resonance: 0.7,
    attack: 0.065,
  },
  organ: {
    partials: [0, 1, 0.82, 0.62, 0.52, 0.08, 0.34, 0.04, 0.26],
    gain: 0.095,
    cutoffScale: 0.88,
    resonance: 0.5,
    attack: 0.032,
  },
  synth: {
    partials: [0, 1, 0.68, 0.46, 0.34, 0.25, 0.19, 0.14, 0.1, 0.07],
    gain: 0.09,
    detuneCents: 9,
    cutoffScale: 0.7,
    resonance: 1.35,
    attack: 0.04,
  },
  bass: {
    partials: [0, 1, 0.62, 0.28, 0.12, 0.05],
    gain: 0.135,
    octave: 0.5,
    cutoffScale: 0.28,
    resonance: 0.9,
    attack: 0.035,
  },
  harp: {
    partials: [0, 1, 0.42, 0.31, 0.22, 0.18, 0.11, 0.06],
    gain: 0.105,
    detuneCents: 3.5,
    cutoffScale: 0.92,
    resonance: 0.6,
    attack: 0.02,
  },
  brass: {
    partials: [0, 0.72, 1, 0.78, 0.56, 0.36, 0.22, 0.12, 0.06],
    gain: 0.095,
    detuneCents: 4.5,
    cutoffScale: 0.62,
    resonance: 1.65,
    attack: 0.055,
  },
  reed: {
    partials: [0, 1, 0.09, 0.72, 0.07, 0.46, 0.05, 0.24, 0.03, 0.12],
    gain: 0.105,
    cutoffScale: 0.56,
    resonance: 1.05,
    attack: 0.042,
  },
  choir: {
    partials: [0, 1, 0.58, 0.38, 0.14, 0.26, 0.09, 0.04],
    gain: 0.105,
    detuneCents: 11,
    cutoffScale: 0.52,
    resonance: 1.5,
    attack: 0.1,
  },
  kalimba: {
    partials: [0, 1, 0.08, 0.12, 0.05, 0.04, 0.38, 0.06, 0.02],
    gain: 0.115,
    cutoffScale: 0.96,
    resonance: 0.85,
    attack: 0.018,
  },
  pad: {
    partials: [0, 1, 0.64, 0.22, 0.44, 0.08, 0.18, 0.05],
    gain: 0.095,
    detuneCents: 13,
    cutoffScale: 0.46,
    resonance: 0.75,
    attack: 0.12,
  },
  pulse: {
    partials: [0, 1, 0.04, 0.36, 0.03, 0.22, 0.02, 0.16, 0.02, 0.11, 0.01, 0.08],
    gain: 0.09,
    cutoffScale: 0.76,
    resonance: 1.15,
    attack: 0.02,
  },
};

/** Wait this long before a new triangle replaces the note, so an edge does not click. */
const NOTE_HOLD = 0.09;

function clamp(n: number, lo: number, hi: number): number {
  if (!Number.isFinite(n)) return lo;
  return Math.min(hi, Math.max(lo, n));
}

/** Smoothly glide an AudioParam without cancelling ongoing trajectories (C1 continuous). */
function smoothParam(param: AudioParam, value: number, now: number, tau: number): void {
  if (!Number.isFinite(value)) return;
  param.setTargetAtTime(value, now, Math.max(0.008, tau));
}

/**
 * Safely anchor an AudioParam at its live value before starting a new envelope,
 * avoiding the WebKit/Chromium cancelScheduledValues snap-to-anchor click bug.
 */
function holdAndRamp(param: AudioParam, value: number, now: number, tau: number): void {
  if (!Number.isFinite(value)) return;
  const withHold = param as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
  if (typeof withHold.cancelAndHoldAtTime === "function") {
    try {
      withHold.cancelAndHoldAtTime(now);
    } catch {
      const cur = param.value;
      param.cancelScheduledValues(now);
      param.setValueAtTime(cur, now);
    }
  } else {
    const cur = param.value;
    param.cancelScheduledValues(now);
    param.setValueAtTime(cur, now);
  }
  param.setTargetAtTime(value, now, Math.max(0.008, tau));
}

/**
 * Automatic per-voice headroom scaling as polyphony increases: keeps 1 voice
 * full-loudness on compact phone speakers while preventing 7–9 voice ensembles
 * from overdriving the dynamics bus or causing bass-cycle limiter grit.
 */
export function polyphonyHeadroom(activeVoices: number): number {
  const n = Math.max(1, Number.isFinite(activeVoices) ? activeVoices : 1);
  return 1 / Math.pow(n, 0.32);
}

export type BinauralMix = {
  delayL: number;
  delayR: number;
  gainL: number;
  gainR: number;
  shadowL: number;
  shadowR: number;
  wetSend: number;
  brightnessScale: number;
};

/**
 * Continuous click-free binaural spatial mix (ITD interaural delay + ILD level +
 * per-ear head-shadow lowpass + front/back pinna cue + glass-hall wet send).
 * Avoids browser PannerNode("HRTF") mode-switch pops, 96 kHz +6 dB resampler bugs,
 * and heavy per-voice FFT overhead while delivering crisp 3D headphone localization.
 */
export function binauralMixForVoice(
  world: Vec3Point,
  listener: Vec3Point,
  mode: SpatialMode,
  bright = 10000,
): BinauralMix {
  const safeBright = Math.max(600, Number.isFinite(bright) ? bright : 10000);
  if (mode === "off") {
    return {
      delayL: 0.0012,
      delayR: 0.0012,
      gainL: 0.7071,
      gainR: 0.7071,
      shadowL: safeBright,
      shadowR: safeBright,
      wetSend: 0,
      brightnessScale: 1,
    };
  }
  const mapped = mapSpatialVoice(world, listener, mode);
  const rx = mapped.pos.x - listener.x;
  const ry = mapped.pos.y - listener.y;
  const rz = mapped.pos.z - listener.z;
  const r = Math.max(1.4, Math.hypot(rx, ry, rz));
  const az = clamp(rx / r, -1, 1);
  const elev = clamp(ry / r, -1, 1);
  const behind = mode === "inside" ? clamp(rz / r, 0, 1) : 0;

  const baseDelay = 0.0012;
  const maxItd = mode === "inside" ? 0.00064 : 0.00048;
  const delayL = baseDelay + Math.max(0, az) * maxItd;
  const delayR = baseDelay + Math.max(0, -az) * maxItd;

  const refDist = mode === "inside" ? 2.8 : 3.2;
  const rolloff = mode === "inside" ? 0.42 : 0.52;
  const atten = refDist / (refDist + rolloff * Math.max(0, mapped.dist - refDist));

  const panAngle = ((az + 1) * Math.PI) / 4;
  const farIld = mode === "inside" ? 0.24 : 0.16;
  const gainL = Math.cos(panAngle) * atten * (1 - farIld * Math.max(0, az));
  const gainR = Math.sin(panAngle) * atten * (1 - farIld * Math.max(0, -az));

  const baseCut = Math.max(520, safeBright * mapped.brightnessScale * (1 + elev * 0.08));
  const headShadow = mode === "inside" ? 0.6 : 0.44;
  const rearDamp = 1 - behind * 0.26;
  const shadowL = Math.max(520, baseCut * (1 - headShadow * Math.max(0, az)) * rearDamp);
  const shadowR = Math.max(520, baseCut * (1 - headShadow * Math.max(0, -az)) * rearDamp);

  return {
    delayL,
    delayR,
    gainL,
    gainR,
    shadowL,
    shadowR,
    wetSend: mapped.wetSend,
    brightnessScale: mapped.brightnessScale,
  };
}

export type AudioStaging = {
  layerDrive: number;
  voiceScale: number;
  masterGain: number;
  ceilingGain: number;
  reverbReturn: number;
  highpassHz: number;
  presenceDb: number;
  panningModel: PanningModelType;
  refDistance: number;
  rolloffFactor: number;
};

/**
 * Identify compact handheld phone speakers while keeping touchscreen laptops,
 * external desktop monitors, and wide tablets on full-range desktop HRTF audio.
 */
export function isCompactSpeakerDevice(input: {
  coarse: boolean;
  maxTouchPoints: number;
  width: number;
  height: number;
}): boolean {
  const short = Math.min(input.width, input.height);
  const long = Math.max(input.width, input.height);
  if (input.coarse) return short <= 600;
  return input.maxTouchPoints > 0 && short <= 500 && long <= 960;
}

/**
 * Balanced gain and speaker EQ profile. Compact phones stay loud and dry with
 * phone-speaker EQ in "off" mode, and switch to full-range binaural HRTF earbud
 * tuning (28 Hz low-end, flat mids, full glass-hall return) in "wide" / "inside".
 */
export function audioStagingFor(
  mobile: boolean,
  spatialMode: SpatialMode = mobile ? "off" : "wide",
): AudioStaging {
  if (mobile && spatialMode === "off") {
    return {
      layerDrive: 3.4,
      voiceScale: 0.95,
      masterGain: 0.92,
      ceilingGain: 0.82,
      reverbReturn: 0,
      highpassHz: 95,
      presenceDb: 3.2,
      panningModel: "equalpower",
      refDistance: 3.2,
      rolloffFactor: 0,
    };
  }
  if (mobile) {
    return {
      layerDrive: 3.4,
      voiceScale: 0.56,
      masterGain: 0.78,
      ceilingGain: 0.82,
      reverbReturn: 0.42,
      highpassHz: 28,
      presenceDb: 0,
      panningModel: "HRTF",
      refDistance: 3.2,
      rolloffFactor: 0.52,
    };
  }
  return {
    layerDrive: 3.4,
    voiceScale: 0.46,
    masterGain: 0.72,
    ceilingGain: 0.82,
    reverbReturn: spatialMode === "off" ? 0 : 0.42,
    highpassHz: 28,
    presenceDb: 0,
    panningModel: spatialMode === "off" ? "equalpower" : "HRTF",
    refDistance: 3.2,
    rolloffFactor: 0.52,
  };
}

/** Map viewport camera distance (relative to fit framing) into listener coordinates for each spatial mode. */
export function listenerForZoom(
  cameraDist: number,
  fitDist: number,
  mode: SpatialMode,
): { pos: Vec3Point; forward: Vec3Point; refDistance: number; rolloffFactor: number } {
  const safeFit = Math.max(4, Number.isFinite(fitDist) ? fitDist : 12);
  const norm = clamp((Number.isFinite(cameraDist) ? cameraDist : safeFit) / safeFit, 0.15, 2.2);
  if (mode === "off") {
    return {
      pos: { x: 0, y: 0, z: 4 },
      forward: { x: 0, y: 0, z: -1 },
      refDistance: 3.2,
      rolloffFactor: 0,
    };
  }
  if (mode === "inside") {
    const z = clamp((norm - 1) * 0.45, -0.35, 0.55);
    return {
      pos: { x: 0, y: 0, z },
      forward: { x: 0, y: 0, z: -1 },
      refDistance: 2.8,
      rolloffFactor: 0.42,
    };
  }
  const z = clamp(0.65 + norm * 2.55, 0.85, 5.4);
  const y = z * 0.12;
  const len = Math.hypot(y, z) || 1;
  return {
    pos: { x: 0, y, z },
    forward: { x: 0, y: -y / len, z: -z / len },
    refDistance: 3.2,
    rolloffFactor: 0.52,
  };
}

/** Project a torus probe's 3D world position onto a widened soundfield with safe minimum ear distance. */
export function mapSpatialVoice(
  world: Vec3Point,
  listener: Vec3Point,
  mode: SpatialMode,
): { pos: Vec3Point; dist: number; wetSend: number; brightnessScale: number } {
  if (mode === "off") {
    return {
      pos: { x: 0, y: 0, z: 0.8 },
      dist: 3.2,
      wetSend: 0,
      brightnessScale: 1,
    };
  }
  const xScale = mode === "inside" ? 1.25 : 1.65;
  const yScale = 1.25;
  const zScale = mode === "inside" ? 1.35 : 1.15;
  const minDist = mode === "inside" ? 1.4 : 1.45;
  let dx = world.x * xScale - listener.x;
  let dy = world.y * yScale - listener.y;
  let dz = world.z * zScale - listener.z;
  let dist = Math.hypot(dx, dy, dz);
  if (!Number.isFinite(dist) || dist < 1e-4) {
    dx = 0;
    dy = 0;
    dz = -minDist;
    dist = minDist;
  } else if (dist < minDist) {
    const push = minDist / dist;
    dx *= push;
    dy *= push;
    dz *= push;
    dist = minDist;
  }
  if (mode === "inside") {
    const depthT = clamp((dist - minDist) / 4.2, 0, 1);
    const behindT = clamp(dz / 3.2, 0, 1);
    return {
      pos: { x: listener.x + dx, y: listener.y + dy, z: listener.z + dz },
      dist,
      wetSend: 0.22 + depthT * 0.34,
      brightnessScale: clamp(1 - behindT * 0.32, 0.58, 1),
    };
  }
  const depthT = clamp((dist - minDist) / 5.5, 0, 1);
  return {
    pos: { x: listener.x + dx, y: listener.y + dy, z: listener.z + dz },
    dist,
    wetSend: 0.15 + depthT * 0.36,
    brightnessScale: clamp(3.6 / Math.max(minDist, dist), 0.38, 1),
  };
}

function detectCompactSpeaker(): boolean {
  if (typeof window === "undefined") return false;
  return isCompactSpeakerDevice({
    coarse: typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches,
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    width: window.innerWidth,
    height: window.innerHeight,
  });
}

/** Deterministic decorrelated stereo glass-hall impulse response (RMS-normalized across sample rates). */
function createGlassHallImpulse(ctx: BaseAudioContext, seconds = 1.85): AudioBuffer | null {
  try {
    const rate = Math.max(8000, ctx.sampleRate || 48000);
    const length = Math.max(1, Math.floor(rate * seconds));
    const buffer = ctx.createBuffer(2, length, rate);
    const fadeIn = Math.max(1, Math.floor(rate * 0.012));
    const earlyL = [0.011, 0.019, 0.029, 0.041, 0.057, 0.074, 0.098];
    const earlyR = [0.013, 0.023, 0.031, 0.047, 0.061, 0.083, 0.107];
    const dampCoeff = Math.exp((-2 * Math.PI * 3600) / rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let seed = ch === 0 ? 0x1a2b3c4d : 0x5e6f7789;
      let lp = 0;
      let sumSq = 0;
      for (let i = 0; i < length; i++) {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        const white = ((seed >>> 0) / 0xffffffff) * 2 - 1;
        const t = i / length;
        const env = Math.pow(1 - t, 3.1) * (i < fadeIn ? i / fadeIn : 1);
        lp = lp * dampCoeff + white * (1 - dampCoeff);
        const sample = lp * env;
        data[i] = sample;
        sumSq += sample * sample;
      }
      const taps = ch === 0 ? earlyL : earlyR;
      for (let k = 0; k < taps.length; k++) {
        const idx = Math.floor((taps[k] ?? 0.02) * rate);
        if (idx >= 0 && idx < length) {
          const sign = (k + ch) % 2 === 0 ? 1 : -1;
          const amp = sign * (0.42 * Math.pow(0.76, k));
          data[idx] = (data[idx] ?? 0) + amp;
          sumSq += amp * amp;
        }
      }
      const norm = sumSq > 1e-8 ? 0.52 / Math.sqrt(sumSq) : 0;
      for (let i = 0; i < length; i++) {
        data[i] = (data[i] ?? 0) * norm;
      }
    }
    return buffer;
  } catch {
    return null;
  }
}

/**
 * Spatial voices running at the device's native hardware sample rate with a
 * playback-buffered AudioContext to prevent real-time buffer underruns under
 * WebGL/Rapier load. Each voice feeds a continuous, click-free binaural chain
 * (per-ear ITD delay, head-shadow lowpass, ILD equal-power panning) plus a
 * depth-coupled glass-hall stereo reverb send ahead of a gentle glue compressor,
 * transparent limiter, and DAC ceiling trim.
 */
export class SpatialEngine {
  constructor(private readonly output: (node: GainNode) => void) {}

  ctx: AudioContext | null = null;
  sampleRate = 0;
  private voices: Voice[] = [];
  private master: GainNode | null = null;
  private sceneGain: GainNode | null = null;
  private dcFilter: BiquadFilterNode | null = null;
  private presenceFilter: BiquadFilterNode | null = null;
  private eqLow: BiquadFilterNode | null = null;
  private eqMid: BiquadFilterNode | null = null;
  private eqHigh: BiquadFilterNode | null = null;
  private ceilingNode: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private reverbIn: GainNode | null = null;
  private reverbReturn: GainNode | null = null;
  private previewState: { layer: Layer; filter: BiquadFilterNode; wet: GainNode | null; timer: number } | null = null;
  private presetFadeSeq = 0;
  private presetFadeTimer: number | null = null;
  private pendingFadeInSec: number | null = null;
  private waves = new Map<InstrumentId, PeriodicWave>();
  private volumes: number[] = [0.8, 0.8, 0.8];
  private hd = true;
  private mobile = false;
  private spatialMode: SpatialMode = "wide";
  private a4Hz = DEFAULT_A4_HZ;
  private eq: EqSettings = { ...DEFAULT_EQ };
  private cameraDist = 12;
  private fitDist = 12;
  private listenerPos: Vec3Point = { x: 0, y: 0.38, z: 3.2 };
  private lastWorlds: Vec3Point[] = [];
  private silenced = false;
  private muted = false;

  isRunning(): boolean {
    return this.ctx?.state === "running";
  }

  getSpatialMode(): SpatialMode {
    return this.spatialMode;
  }

  getA4Hz(): number {
    return this.a4Hz;
  }

  /** Smoothly shift concert pitch (A4 reference, default 432 Hz) across every sounding voice with zero clicks. */
  setA4Hz(hz: number): void {
    const next = clampA4Hz(hz);
    if (Math.abs(next - this.a4Hz) < 0.01) return;
    this.a4Hz = next;
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const glideLayer = (layer: Layer | null) => {
      if (!layer) return;
      for (let i = 0; i < layer.groups.length; i++) {
        const group = layer.groups[i];
        const midi = layer.midis[i];
        if (!group || midi === undefined) continue;
        const targetHz = Math.max(20, midiToHz(midi, this.a4Hz) * layer.octave);
        for (const osc of group) smoothParam(osc.frequency, targetHz, now, 0.028);
      }
    };
    for (const voice of this.voices) glideLayer(voice.layer);
    if (this.previewState) glideLayer(this.previewState.layer);
  }

  getEq(): EqSettings {
    return { ...this.eq };
  }

  /** Smoothly update 3-band sweepable parametric EQ (lowshelf / mid peaking / highshelf) with zero clicks. */
  setEq(next: Partial<EqSettings>): void {
    const clamped = clampEq({ ...this.eq, ...next });
    this.eq = clamped;
    this.applyEqParams(false);
  }

  private applyEqParams(immediate: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.eqLow || !this.eqMid || !this.eqHigh) return;
    const eq = this.eq;
    const lowGain = eq.enabled ? eq.lowGain : 0;
    const midGain = eq.enabled ? eq.midGain : 0;
    const highGain = eq.enabled ? eq.highGain : 0;
    if (immediate) {
      this.eqLow.frequency.value = eq.lowFreq;
      this.eqLow.gain.value = lowGain;
      this.eqMid.frequency.value = eq.midFreq;
      this.eqMid.Q.value = eq.midQ;
      this.eqMid.gain.value = midGain;
      this.eqHigh.frequency.value = eq.highFreq;
      this.eqHigh.gain.value = highGain;
      return;
    }
    const now = ctx.currentTime;
    smoothParam(this.eqLow.frequency, eq.lowFreq, now, 0.035);
    smoothParam(this.eqLow.gain, lowGain, now, 0.035);
    smoothParam(this.eqMid.frequency, eq.midFreq, now, 0.035);
    smoothParam(this.eqMid.Q, eq.midQ, now, 0.035);
    smoothParam(this.eqMid.gain, midGain, now, 0.035);
    smoothParam(this.eqHigh.frequency, eq.highFreq, now, 0.035);
    smoothParam(this.eqHigh.gain, highGain, now, 0.035);
  }

  /** Lazily attach a side-tap FFT analyser when the Advanced EQ scope is visible. */
  getSpectrum(out: Uint8Array<ArrayBuffer>): boolean {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running" || !this.ceilingNode) return false;
    if (!this.analyser && typeof ctx.createAnalyser === "function") {
      try {
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        analyser.smoothingTimeConstant = 0.82;
        analyser.minDecibels = -88;
        analyser.maxDecibels = -12;
        this.ceilingNode.connect(analyser);
        this.analyser = analyser;
      } catch {
        return false;
      }
    }
    if (!this.analyser) return false;
    this.analyser.getByteFrequencyData(out);
    return true;
  }

  setSpatialMode(mode: SpatialMode): void {
    if (!isSpatialMode(mode)) return;
    this.spatialMode = mode;
    this.updateListener(true);
    if (this.ctx) {
      const now = this.ctx.currentTime;
      const staging = audioStagingFor(this.mobile, mode);
      if (this.reverbReturn) {
        smoothParam(this.reverbReturn.gain, staging.reverbReturn, now, 0.06);
      }
      if (this.dcFilter) {
        smoothParam(this.dcFilter.frequency, staging.highpassHz, now, 0.06);
      }
      if (this.presenceFilter) {
        smoothParam(this.presenceFilter.gain, staging.presenceDb, now, 0.06);
      }
      this.rampMaster(0.08);
      const bright = this.brightness();
      for (let i = 0; i < this.voices.length; i++) {
        const voice = this.voices[i];
        if (!voice) continue;
        const pos = this.lastWorlds[i] ?? { x: 0, y: 0, z: 0 };
        this.applyVoiceSpatial(voice, pos, bright, now, voice.instrument, 0.065);
      }
    }
  }

  setListenerDistance(cameraDist: number, fitDist = this.fitDist): void {
    if (Number.isFinite(cameraDist) && cameraDist > 0) this.cameraDist = cameraDist;
    if (Number.isFinite(fitDist) && fitDist > 0) this.fitDist = fitDist;
    this.updateListener(false);
  }

  private updateListener(immediate: boolean): void {
    const target = listenerForZoom(this.cameraDist, this.fitDist, this.spatialMode);
    const pull = immediate ? 1 : 0.22;
    this.listenerPos.x += (target.pos.x - this.listenerPos.x) * pull;
    this.listenerPos.y += (target.pos.y - this.listenerPos.y) * pull;
    this.listenerPos.z += (target.pos.z - this.listenerPos.z) * pull;
  }

  private applyVoiceSpatial(
    voice: Voice,
    pos: Vec3Point,
    bright: number,
    now: number,
    instrument: InstrumentId = voice.instrument,
    tau = 0.048,
  ): void {
    const profile = VOICE_PROFILES[instrument] ?? VOICE_PROFILES.glass;
    const scaledBright = bright * (profile.cutoffScale ?? 1);
    const mix = binauralMixForVoice(pos, this.listenerPos, this.spatialMode, scaledBright);
    if (Math.abs(mix.delayL - voice.lastDelayL) > 1e-6) {
      voice.lastDelayL = mix.delayL;
      smoothParam(voice.delayL.delayTime, mix.delayL, now, Math.max(0.055, tau));
    }
    if (Math.abs(mix.delayR - voice.lastDelayR) > 1e-6) {
      voice.lastDelayR = mix.delayR;
      smoothParam(voice.delayR.delayTime, mix.delayR, now, Math.max(0.055, tau));
    }
    if (Math.abs(mix.gainL - voice.lastGainL) > 0.0015) {
      voice.lastGainL = mix.gainL;
      smoothParam(voice.panL.gain, mix.gainL, now, tau);
    }
    if (Math.abs(mix.gainR - voice.lastGainR) > 0.0015) {
      voice.lastGainR = mix.gainR;
      smoothParam(voice.panR.gain, mix.gainR, now, tau);
    }
    if (Math.abs(mix.shadowL - voice.lastShadowL) > 8) {
      voice.lastShadowL = mix.shadowL;
      smoothParam(voice.shadowL.frequency, mix.shadowL, now, tau);
    }
    if (Math.abs(mix.shadowR - voice.lastShadowR) > 8) {
      voice.lastShadowR = mix.shadowR;
      smoothParam(voice.shadowR.frequency, mix.shadowR, now, tau);
    }
    if (Math.abs(mix.wetSend - voice.lastWet) > 0.002) {
      voice.lastWet = mix.wetSend;
      smoothParam(voice.wetSend.gain, mix.wetSend, now, tau);
    }
    const open = Math.max(420, scaledBright * mix.brightnessScale);
    if (Math.abs(open - voice.lastCut) > 8) {
      voice.lastCut = open;
      smoothParam(voice.filter.frequency, open, now, tau);
    }
  }

  async unlock(): Promise<void> {
    if (typeof window === "undefined") return;
    if (!this.ctx) {
      this.mobile = detectCompactSpeaker();
      const staging = audioStagingFor(this.mobile, this.spatialMode);
      const ctx = this.openContext();
      if (!ctx) return;
      this.ctx = ctx;
      this.sampleRate = ctx.sampleRate;

      const master = ctx.createGain();
      master.gain.value = this.masterLevel();

      const reverbIn = ctx.createGain();
      const reverbReturn = ctx.createGain();
      reverbReturn.gain.value = staging.reverbReturn;
      const impulse = typeof ctx.createConvolver === "function" ? createGlassHallImpulse(ctx, 1.55) : null;
      if (impulse) {
        const convolver = ctx.createConvolver();
        convolver.normalize = false;
        convolver.buffer = impulse;
        const reverbTone = ctx.createBiquadFilter();
        reverbTone.type = "lowpass";
        reverbTone.frequency.value = 5400;
        reverbTone.Q.value = 0.5;
        reverbIn.connect(convolver);
        convolver.connect(reverbTone);
        reverbTone.connect(reverbReturn);
        reverbReturn.connect(master);
      }
      this.reverbIn = reverbIn;
      this.reverbReturn = reverbReturn;

      const dc = ctx.createBiquadFilter();
      dc.type = "highpass";
      dc.frequency.value = staging.highpassHz;
      dc.Q.value = 0.7;
      const presence = ctx.createBiquadFilter();
      presence.type = "peaking";
      presence.frequency.value = 1750;
      presence.Q.value = 0.85;
      presence.gain.value = staging.presenceDb;
      this.dcFilter = dc;
      this.presenceFilter = presence;

      const eqLow = ctx.createBiquadFilter();
      eqLow.type = "lowshelf";
      const eqMid = ctx.createBiquadFilter();
      eqMid.type = "peaking";
      const eqHigh = ctx.createBiquadFilter();
      eqHigh.type = "highshelf";
      this.eqLow = eqLow;
      this.eqMid = eqMid;
      this.eqHigh = eqHigh;
      this.applyEqParams(true);

      const glue = ctx.createDynamicsCompressor();
      glue.threshold.value = -16;
      glue.knee.value = 16;
      glue.ratio.value = 2.5;
      glue.attack.value = 0.028;
      glue.release.value = 0.28;

      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -3;
      limiter.knee.value = 6;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.008;
      limiter.release.value = 0.22;

      const ceiling = ctx.createGain();
      ceiling.gain.value = staging.ceilingGain;
      this.ceilingNode = ceiling;
      const sceneGain = ctx.createGain();
      sceneGain.gain.value = this.pendingFadeInSec ? 0.0001 : 1;
      master.connect(sceneGain);
      sceneGain.connect(dc);
      dc.connect(presence);
      presence.connect(eqLow);
      eqLow.connect(eqMid);
      eqMid.connect(eqHigh);
      eqHigh.connect(glue);
      glue.connect(limiter);
      limiter.connect(ceiling);
      this.output(ceiling);
      this.master = master;
      this.sceneGain = sceneGain;
      if (this.pendingFadeInSec) {
        const inSec = this.pendingFadeInSec;
        this.pendingFadeInSec = null;
        const now = ctx.currentTime;
        sceneGain.gain.setValueAtTime(0.0001, now);
        sceneGain.gain.setTargetAtTime(1, now + 0.04, Math.max(0.09, inSec / 3));
      }

      this.updateListener(true);
      this.voices = [0, 1, 2].map(() => this.makeVoice(ctx, master));
    }
    const state = this.ctx.state as string;
    if (state === "suspended" || state === "interrupted") {
      try {
        await this.ctx.resume();
      } catch {
        /* wait for the next direct user gesture */
      }
    }
  }

  private masterLevel(): number {
    return this.silenced || this.muted ? 0 : audioStagingFor(this.mobile, this.spatialMode).masterGain;
  }

  private rampMaster(seconds: number): void {
    if (!this.ctx || !this.master) return;
    holdAndRamp(this.master.gain, this.masterLevel(), this.ctx.currentTime, seconds);
  }

  private openContext(): AudioContext | null {
    const webkit = (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
    const Ctor = window.AudioContext ?? webkit;
    if (!Ctor) return null;
    // Match the studio clock so stereo PCM is never reinterpreted at a different rate.
    return new Ctor({ sampleRate: 48000, latencyHint: "interactive" });
  }

  private makeVoice(ctx: AudioContext, master: GainNode): Voice {
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const bright = this.brightness();
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = bright;
    filter.Q.value = 0.55;

    const initial = binauralMixForVoice({ x: 0, y: 0, z: 0 }, this.listenerPos, this.spatialMode, bright);
    const delayL = ctx.createDelay(0.02);
    const delayR = ctx.createDelay(0.02);
    delayL.delayTime.value = initial.delayL;
    delayR.delayTime.value = initial.delayR;

    const shadowL = ctx.createBiquadFilter();
    const shadowR = ctx.createBiquadFilter();
    shadowL.type = "lowpass";
    shadowR.type = "lowpass";
    shadowL.frequency.value = initial.shadowL;
    shadowR.frequency.value = initial.shadowR;
    shadowL.Q.value = 0.5;
    shadowR.Q.value = 0.5;

    const panL = ctx.createGain();
    const panR = ctx.createGain();
    panL.gain.value = initial.gainL;
    panR.gain.value = initial.gainR;

    const merger = ctx.createChannelMerger(2);
    const wetSend = ctx.createGain();
    wetSend.gain.value = initial.wetSend;

    gain.connect(filter);
    filter.connect(delayL);
    delayL.connect(shadowL);
    shadowL.connect(panL);
    panL.connect(merger, 0, 0);

    filter.connect(delayR);
    delayR.connect(shadowR);
    shadowR.connect(panR);
    panR.connect(merger, 0, 1);

    merger.connect(master);
    if (this.reverbIn) {
      filter.connect(wetSend);
      wetSend.connect(this.reverbIn);
    }
    return {
      gain,
      filter,
      delayL,
      delayR,
      shadowL,
      shadowR,
      panL,
      panR,
      merger,
      wetSend,
      layer: null,
      chord: "",
      level: -1,
      instrument: "glass",
      holdKey: "",
      holdAt: 0,
      lastDelayL: initial.delayL,
      lastDelayR: initial.delayR,
      lastGainL: initial.gainL,
      lastGainR: initial.gainR,
      lastShadowL: initial.shadowL,
      lastShadowR: initial.shadowR,
      lastWet: initial.wetSend,
      lastCut: bright,
      lastQ: 0.55,
    };
  }

  private disposeVoice(voice: Voice, when: number): void {
    this.stopOscs(voice, when);
    window.setTimeout(() => {
      try {
        voice.gain.disconnect();
        voice.filter.disconnect();
        voice.delayL.disconnect();
        voice.delayR.disconnect();
        voice.shadowL.disconnect();
        voice.shadowR.disconnect();
        voice.panL.disconnect();
        voice.panR.disconnect();
        voice.merger.disconnect();
        voice.wetSend.disconnect();
      } catch {
        /* already disconnected */
      }
    }, 680);
  }

  private ensureVoices(count: number): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    while (this.voices.length < count) this.voices.push(this.makeVoice(ctx, master));
    while (this.voices.length > count) {
      const voice = this.voices.pop();
      if (voice) this.disposeVoice(voice, ctx.currentTime);
    }
  }

  private waveFor(id: InstrumentId): PeriodicWave | null {
    const ctx = this.ctx;
    if (!ctx) return null;
    const existing = this.waves.get(id);
    if (existing) return existing;
    const profile = VOICE_PROFILES[id] ?? VOICE_PROFILES.glass;
    const imag = new Float32Array(profile.partials);
    const real = new Float32Array(imag.length);
    const wave = ctx.createPeriodicWave(real, imag, { disableNormalization: false });
    this.waves.set(id, wave);
    return wave;
  }

  private brightness(): number {
    const nyquist = (this.sampleRate || 48000) * 0.42;
    return Math.min(this.hd ? 12000 : 4200, nyquist);
  }

  setLevels(levels: number[]): void {
    this.volumes = levels.map((n) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0));
  }

  setQuality(hd: boolean): void {
    if (hd === this.hd) return;
    this.hd = hd;
    for (const voice of this.voices) this.stopOscs(voice, this.ctx?.currentTime ?? 0);
  }

  setSilenced(silenced: boolean): void {
    if (silenced === this.silenced) return;
    this.silenced = silenced;
    this.rampMaster(0.07);
  }

  setMuted(muted: boolean, seconds = 0.22): void {
    if (muted === this.muted) return;
    this.muted = muted;
    this.rampMaster(seconds);
  }

  private stopLayer(layer: Layer | null, when: number): void {
    if (!layer) return;
    const ctx = this.ctx;
    if (ctx) {
      holdAndRamp(layer.bus.gain, 0, when, 0.055);
    }
    for (const group of layer.groups) {
      for (const osc of group) {
        try {
          osc.stop(when + 0.55);
        } catch {
          /* already stopped */
        }
        osc.onended = () => {
          try {
            osc.disconnect();
          } catch {
            /* already gone */
          }
        };
      }
    }
    window.setTimeout(() => {
      try {
        for (const slot of layer.slotGains) slot.disconnect();
        layer.bus.disconnect();
      } catch {
        /* already gone */
      }
    }, 660);
  }

  private stopOscs(voice: Voice, when: number): void {
    this.stopLayer(voice.layer, when);
    voice.layer = null;
    voice.chord = "";
    voice.holdKey = "";
  }

  private buildLayer(midis: number[], instrument: InstrumentId, reserveChordSlots = false): Layer | null {
    const ctx = this.ctx;
    const wave = this.waveFor(instrument);
    if (!ctx || !wave || midis.length === 0) return null;
    const profile = VOICE_PROFILES[instrument] ?? VOICE_PROFILES.glass;
    const octave = profile.octave ?? 1;
    const detunes = profile.detuneCents ? [-profile.detuneCents, profile.detuneCents] : [0];
    const bus = ctx.createGain();
    bus.gain.value = 0;
    const staging = audioStagingFor(this.mobile, this.spatialMode);
    const baseShareGain = (profile.gain * staging.layerDrive) / Math.sqrt(detunes.length);
    const activeShare = baseShareGain / Math.sqrt(midis.length);
    const slotCount = reserveChordSlots && midis.length > 1 ? Math.max(3, midis.length) : midis.length;
    const slotGains: GainNode[] = [];
    const groups: OscillatorNode[][] = [];
    const slotMidis: number[] = [];
    const now = ctx.currentTime;
    const fallbackMidi = midis[0] ?? 62;
    for (let s = 0; s < slotCount; s++) {
      const active = s < midis.length;
      const midi = midis[s] ?? fallbackMidi;
      slotMidis.push(midi);
      const hz = Math.max(20, midiToHz(midi, this.a4Hz) * octave);
      const slotGain = ctx.createGain();
      slotGain.gain.setValueAtTime(active ? activeShare : 0, now);
      slotGain.connect(bus);
      slotGains.push(slotGain);
      const group: OscillatorNode[] = [];
      for (const cents of detunes) {
        const osc = ctx.createOscillator();
        osc.setPeriodicWave(wave);
        osc.frequency.setValueAtTime(hz, now);
        if (cents !== 0) osc.detune.setValueAtTime(cents, now);
        osc.connect(slotGain);
        osc.start(now);
        group.push(osc);
      }
      groups.push(group);
    }
    return { bus, slotGains, groups, midis: slotMidis, octave, baseShareGain };
  }

  /**
   * Slide an existing tone to the new pitch using C1-continuous setTargetAtTime.
   * Handles chord-size changes (e.g. 3 <-> 2 across triangle seams) by smoothly
   * fading extra slots in/out so oscillators are never rebuilt mid-roll.
   */
  private retune(voice: Voice, midis: number[], instrument: InstrumentId, now: number): boolean {
    const layer = voice.layer;
    if (!layer || voice.instrument !== instrument || midis.length > layer.groups.length) return false;
    const activeShare = layer.baseShareGain / Math.sqrt(Math.max(1, midis.length));
    for (let i = 0; i < layer.groups.length; i++) {
      const group = layer.groups[i];
      const slotGain = layer.slotGains[i];
      if (!group || !slotGain) continue;
      if (i < midis.length) {
        const midi = midis[i]!;
        layer.midis[i] = midi;
        const hz = Math.max(20, midiToHz(midi, this.a4Hz) * layer.octave);
        for (const osc of group) {
          smoothParam(osc.frequency, hz, now, 0.022);
        }
        smoothParam(slotGain.gain, activeShare, now, 0.032);
      } else {
        smoothParam(slotGain.gain, 0, now, 0.032);
      }
    }
    voice.chord = midis.join(",");
    voice.holdKey = voice.chord;
    voice.holdAt = now;
    return true;
  }

  /** Bring the new chord in under the old one, then let the old one fade. No hard mute. */
  private swapChord(voice: Voice, midis: number[], instrument: InstrumentId, now: number): void {
    const profile = VOICE_PROFILES[instrument] ?? VOICE_PROFILES.glass;
    const next = this.buildLayer(midis, instrument, true);
    const prev = voice.layer;
    if (next && voice.gain) {
      next.bus.connect(voice.gain);
      next.bus.gain.setValueAtTime(0, now);
      next.bus.gain.setTargetAtTime(1, now, profile.attack ?? 0.045);
    }
    this.stopLayer(prev, now);
    voice.layer = next;
    voice.chord = midis.join(",");
    voice.instrument = instrument;
    voice.holdKey = voice.chord;
    voice.holdAt = now;
  }

  /**
   * One chord per object. An empty list fades that voice out.
   * Turning a shape on fades it in; turning it off fades it out.
   */
  sync(
    chords: number[][],
    positions: Vec3Point[],
    instruments: InstrumentId[] = [],
  ): void {
    if (!this.ctx || !this.master) return;
    this.ensureVoices(Math.max(chords.length, 1));
    const now = this.ctx.currentTime;
    const bright = this.brightness();
    const staging = audioStagingFor(this.mobile, this.spatialMode);
    let activeVoices = 0;
    for (let i = 0; i < this.voices.length; i++) {
      const hasNote = (chords[i] ?? []).some((n) => n >= 0);
      if (hasNote && (this.volumes[i] ?? 0.8) > 0.004) activeVoices += 1;
    }
    const headroom = polyphonyHeadroom(activeVoices);

    for (let i = 0; i < this.voices.length; i++) {
      const voice = this.voices[i];
      if (!voice) continue;
      const notes = (chords[i] ?? []).filter((n) => n >= 0).slice(0, 3);
      const key = notes.join(",");
      const instrument = instruments[i] ?? voice.instrument;
      const profile = VOICE_PROFILES[instrument] ?? VOICE_PROFILES.glass;
      const pos = positions[i];
      if (pos) {
        this.lastWorlds[i] = { x: pos.x, y: pos.y, z: pos.z };
        this.applyVoiceSpatial(voice, pos, bright, now, instrument, 0.048);
      }
      const targetQ = profile.resonance ?? 0.55;
      if (Math.abs(targetQ - voice.lastQ) > 0.01) {
        voice.lastQ = targetQ;
        smoothParam(voice.filter.Q, targetQ, now, 0.05);
      }
      const gain = voice.gain.gain;
      if (notes.length === 0) {
        voice.holdKey = "";
        if (voice.level !== 0) {
          voice.level = 0;
          holdAndRamp(gain, 0, now, 0.09);
        }
        if (voice.chord) this.stopOscs(voice, now);
        continue;
      }
      const level = this.volumes[i] ?? 0.8;
      const target = staging.voiceScale * level * headroom;
      const changed = voice.chord !== key || voice.instrument !== instrument;
      if (changed) {
        if (voice.holdKey !== key || voice.instrument !== instrument) {
          voice.holdKey = key;
          voice.holdAt = now;
        }
        const voiceSwitched = voice.instrument !== instrument;
        const ready = voiceSwitched || voice.chord === "" || now - voice.holdAt >= NOTE_HOLD;
        if (ready && !this.retune(voice, notes, instrument, now)) this.swapChord(voice, notes, instrument, now);
      } else {
        voice.holdKey = key;
      }
      if (Math.abs(voice.level - target) > 0.004) {
        voice.level = target;
        holdAndRamp(gain, target, now, voice.chord === key ? 0.06 : 0.09);
      }
    }
  }

  private stopPreview(): void {
    const active = this.previewState;
    if (!active) return;
    this.previewState = null;
    window.clearTimeout(active.timer);
    this.stopLayer(active.layer, this.ctx?.currentTime ?? 0);
    window.setTimeout(() => {
      try {
        active.filter.disconnect();
        active.wet?.disconnect();
      } catch {
        /* already gone */
      }
    }, 680);
  }

  /** Play a short single-note chime so users can audition a voice before placing a shape. */
  preview(instrument: InstrumentId, midi = 62, durationMs = 260): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || this.silenced || this.muted) return;
    this.stopPreview();
    const layer = this.buildLayer([midi], instrument, false);
    if (!layer) return;
    const profile = VOICE_PROFILES[instrument] ?? VOICE_PROFILES.glass;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = Math.max(420, this.brightness() * (profile.cutoffScale ?? 1));
    filter.Q.value = profile.resonance ?? 0.55;
    layer.bus.connect(filter);
    filter.connect(master);
    let wet: GainNode | null = null;
    if (this.reverbIn && this.spatialMode !== "off") {
      wet = ctx.createGain();
      wet.gain.value = 0.24;
      filter.connect(wet);
      wet.connect(this.reverbIn);
    }
    const staging = audioStagingFor(this.mobile, this.spatialMode);
    const previewGain = staging.voiceScale * 0.8 * 0.95;
    const now = ctx.currentTime;
    layer.bus.gain.setValueAtTime(0, now);
    layer.bus.gain.setTargetAtTime(previewGain, now, Math.min(profile.attack ?? 0.045, 0.06));
    const timer = window.setTimeout(() => this.stopPreview(), durationMs);
    this.previewState = { layer, filter, wet, timer };
  }

  getSceneGain(): number {
    return this.sceneGain?.gain.value ?? 1;
  }

  /**
   * Smoothly fade out active voices, execute `onSwap` at the quiet trough so a new
   * preset loads click-free, then swell smoothly into the new scene.
   */
  fadeForPreset(
    onSwap: () => void,
    opts: { outSec?: number; inSec?: number } = {},
  ): void {
    const outSec = Math.max(0.06, opts.outSec ?? 0.22);
    const inSec = Math.max(0.18, opts.inSec ?? 0.84);
    const seq = ++this.presetFadeSeq;
    if (this.presetFadeTimer !== null) {
      window.clearTimeout(this.presetFadeTimer);
      this.presetFadeTimer = null;
    }
    this.stopPreview();
    const ctx = this.ctx;
    const scene = this.sceneGain;
    const hasSound = this.voices.some((v) => v.level > 0.004 && v.chord !== "");
    if (!ctx || !scene) {
      this.pendingFadeInSec = inSec;
      onSwap();
      return;
    }
    const fadeIn = () => {
      if (seq !== this.presetFadeSeq) return;
      const c = this.ctx;
      const g = this.sceneGain;
      if (!c || !g) return;
      const t = c.currentTime;
      holdAndRamp(g.gain, 1, t + 0.05, Math.max(0.09, inSec / 3));
    };
    const resetAndSwap = () => {
      if (seq !== this.presetFadeSeq) return;
      const c = this.ctx;
      const t = c?.currentTime ?? 0;
      for (const voice of this.voices) {
        this.stopOscs(voice, t);
        voice.level = 0;
        if (c) {
          holdAndRamp(voice.gain.gain, 0, t, 0.015);
        }
      }
      onSwap();
      fadeIn();
    };
    const now = ctx.currentTime;
    if (!hasSound || this.muted || this.silenced) {
      holdAndRamp(scene.gain, 0.0001, now, 0.015);
      resetAndSwap();
      return;
    }
    holdAndRamp(scene.gain, 0.0001, now, outSec / 3.5);
    this.presetFadeTimer = window.setTimeout(() => {
      this.presetFadeTimer = null;
      resetAndSwap();
    }, Math.round(outSec * 1000));
  }

  dispose(): void {
    this.presetFadeSeq += 1;
    if (this.presetFadeTimer !== null) {
      window.clearTimeout(this.presetFadeTimer);
      this.presetFadeTimer = null;
    }
    this.pendingFadeInSec = null;
    this.stopPreview();
    const now = this.ctx?.currentTime ?? 0;
    for (const voice of this.voices) this.disposeVoice(voice, now);
    void this.ctx?.close();
    this.ctx = null;
    this.voices = [];
    this.lastWorlds = [];
    this.master = null;
    this.sceneGain = null;
    this.dcFilter = null;
    this.presenceFilter = null;
    this.eqLow = null;
    this.eqMid = null;
    this.eqHigh = null;
    this.ceilingNode = null;
    this.analyser = null;
    this.reverbIn = null;
    this.reverbReturn = null;
    this.waves.clear();
    this.sampleRate = 0;
  }
}
