/**
 * Sound commissioning (issue #69): wubl's own procedural sound generator, a provider that runs on this machine,
 * costs nothing, never sends anything anywhere and repeats exactly for a seed. It is not a neural model: it reads
 * a few words of the brief (material, mallet, character) and synthesises
 *
 *   struck sounds (percussion, pitched one-shots, multisamples, drum kits) by modal synthesis: a mallet excites a
 *     set of damped partials whose ratios come from the material (ceramic, wood, metal, glass, skin, string);
 *   sustained tones additively, with a slow envelope and a little drift;
 *   textures, foley and transitions from filtered noise (risers sweep up, falls sweep down);
 *   loops as a bar pattern of struck sounds at the brief's tempo.
 *
 * Pitch, duration, attack, decay and seed are honoured exactly (`native`); the description only steers material
 * and colour. Its timbre is limited: good enough to commission, audition, refine, adopt and map end to end, and
 * as a dry placeholder, but it does not imagine sounds the way a generative model does.
 */
import { durationOf, noteHz, type SoundBrief } from './brief.ts';
import { wavBytes } from './codec.ts';
import { fullFeatures, type GeneratedAudio, type ProviderJob, type ProviderJobStatus, type SoundCapabilities, type SoundEstimate, type SoundProvider, type SoundRefinement, type SoundRequest } from './provider.ts';

export const PROCEDURAL_ID = 'wubl-procedural';
const RATE = 48000;
const MODEL = 'wubl-procedural/1';

/** A small, fast, seeded PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Partial ratios and relative damping by material (from textbook modal data, rounded). */
const MATERIALS: Record<string, { ratios: readonly number[]; damp: readonly number[]; noise: number }> = {
  ceramic: { ratios: [1, 2.32, 4.25, 6.63, 9.38], damp: [1, 1.5, 2.3, 3.2, 4.4], noise: 0.08 },
  wood: { ratios: [1, 3.93, 9.24, 15.6], damp: [1, 2.8, 5.5, 8], noise: 0.12 },
  metal: { ratios: [1, 2.0, 2.76, 5.4, 8.93, 13.34], damp: [1, 0.9, 1.2, 1.6, 2.2, 3], noise: 0.04 },
  glass: { ratios: [1, 2.76, 5.4, 8.93], damp: [1, 1.3, 1.9, 2.6], noise: 0.03 },
  skin: { ratios: [1, 1.59, 2.14, 2.3, 2.65, 2.92], damp: [1, 1.4, 1.8, 2, 2.3, 2.6], noise: 0.35 },
  string: { ratios: [1, 2, 3, 4, 5, 6, 7], damp: [1, 1.3, 1.7, 2.1, 2.6, 3.1, 3.7], noise: 0.05 },
};

/** Which material the words point to (first match wins, so "porcelain and wood" is ceramic with a wood blend). */
export function materialsOf(words: string): { main: string; blend: string | null } {
  const order: [string, RegExp][] = [
    ['ceramic', /ceramic|porcelain|clay|bowl|pottery|stoneware/], ['glass', /glass|crystal|wine/], ['metal', /metal|bell|gong|steel|brass|iron|tine|chime/],
    ['wood', /wood|marimba|log|block|bamboo|rosewood|xylo/], ['skin', /drum|skin|membrane|tom|conga|kick|snare|hand/], ['string', /string|pluck|harp|guitar|kalimba/],
  ];
  const hits = order.filter(([, re]) => re.test(words)).map(([m]) => m);
  return { main: hits[0] ?? 'wood', blend: hits[1] ?? null };
}

const has = (words: string, re: RegExp) => re.test(words);

/** One-pole lowpass coefficient for a cutoff. */
const lp = (hz: number) => 1 - Math.exp((-2 * Math.PI * Math.min(hz, RATE * 0.45)) / RATE);

interface Voice {
  readonly f0: number;
  readonly seconds: number;
  readonly attackMs: number;
  readonly decayMs: number;
  readonly velocity: number;
  readonly seed: number;
  /** Timbre seed: kept across a family so zones sound like one instrument. */
  readonly timbreSeed: number;
  readonly words: string;
  readonly channels: 1 | 2;
  /** A pitch was asked for: the lower partials are tuned to whole ratios, as tuned bars and bells are, so the ear (and YIN) hear the root. */
  readonly tuned?: boolean;
}

const mid = (r: readonly [number, number] | undefined, d: number) => (r ? (r[0] + r[1]) / 2 : d);

/** A struck sound by modal synthesis. */
export function struck(v: Voice): Float32Array[] {
  const n = Math.max(1, Math.round(v.seconds * RATE));
  const rnd = rng(v.seed), tim = rng(v.timbreSeed);
  const { main, blend } = materialsOf(v.words);
  const mat = MATERIALS[main]!;
  const soft = has(v.words, /soft|felt|gentle|muted|mallet|warm|intimate|velvet/);
  const hard = has(v.words, /hard|sharp|bright|metallic|click|crisp/);
  const dark = has(v.words, /dark|warm|mellow|muffled|minimal low|intimate/);
  const lowCut = has(v.words, /minimal low|no bass|thin|little low|light low/);
  const hollow = has(v.words, /hollow|resonant|ring/);
  const wantBright = (hard ? 1 : 0) - (soft ? 0.7 : 0) - (dark ? 0.4 : 0) + v.velocity * 0.6;
  // Decay: T60 from the brief's decay (peak down 60 dB ≈ the brief's "decay to silence").
  const t60 = Math.max(0.03, v.decayMs / 1000);
  const raw = [...mat.ratios, ...(blend ? MATERIALS[blend]!.ratios.slice(1, 3).map((r) => r * 1.03) : [])];
  const ratios = v.tuned ? raw.map((r, i) => (i > 0 && i < 4 ? Math.max(2, Math.round(r)) : r)) : raw;
  const damp = [...mat.damp, ...(blend ? MATERIALS[blend]!.damp.slice(1, 3) : [])];
  const out = new Float32Array(n);
  const modes = ratios.map((r, i) => {
    const detune = 1 + (tim() - 0.5) * 0.012 * (i ? 1 : 0);
    const hz = v.f0 * r * detune;
    const amp = (v.tuned && i === 0 ? 1.6 : 1) * (1 / (1 + i * (1.2 - Math.max(-0.8, Math.min(0.9, wantBright * 0.45))))) * (0.7 + tim() * 0.6) * (hollow && i === 0 ? 1.4 : 1);
    const tau = (t60 / 6.91) / damp[i]! * (hollow ? 1.15 : 1);
    return { hz, amp: hz < RATE * 0.45 ? amp : 0, tau, phase: rnd() * Math.PI * 2 };
  });
  for (const m of modes) {
    if (!m.amp) continue;
    const w = (2 * Math.PI * m.hz) / RATE, k = Math.exp(-1 / (m.tau * RATE));
    let env = m.amp;
    for (let i = 0; i < n; i++) { out[i]! += env * Math.sin(w * i + m.phase); env *= k; if (env < 1e-6) break; }
  }
  // The mallet: a short noise burst, lowpassed for felt, whose length sets the attack.
  const atk = Math.max(0.5, v.attackMs) / 1000;
  const burst = Math.round(atk * RATE * 1.5);
  const cut = lp(soft ? 1200 + v.velocity * 1500 : 4000 + v.velocity * 8000);
  let y = 0;
  for (let i = 0; i < burst && i < n; i++) {
    y += cut * ((rnd() * 2 - 1) - y);
    out[i]! += y * mat.noise * (1 - i / burst) * (0.6 + v.velocity);
  }
  // Attack shaping: rise over attackMs (a half-cosine), so a felt mallet is not a click.
  const rise = Math.round(atk * RATE);
  for (let i = 0; i < rise && i < n; i++) out[i]! *= 0.5 - 0.5 * Math.cos((Math.PI * i) / rise);
  // Colour: one-pole tone for dark/warm, a gentle highpass when little low end is wanted.
  if (dark || soft) { const a = lp(soft ? 3500 : 5000); let z = 0; for (let i = 0; i < n; i++) { z += a * (out[i]! - z); out[i] = z; } }
  if (lowCut) { const a = lp(120); let z = 0; for (let i = 0; i < n; i++) { z += a * (out[i]! - z); out[i] = out[i]! - z; } }
  fadeTail(out, 0.01);
  return stereoOf(normalise(out, 0.5 + 0.4 * v.velocity), v.channels, rng(v.seed + 7));
}

/** A sustained tone: additive partials under an ADSR-like envelope, with slow drift. */
export function sustained(v: Voice): Float32Array[] {
  const n = Math.max(1, Math.round(v.seconds * RATE));
  const rnd = rng(v.seed), tim = rng(v.timbreSeed);
  const breathy = has(v.words, /breath|air|wind|flute/);
  const bright = has(v.words, /bright|buzz|saw|reed|brass/);
  const dark = has(v.words, /dark|warm|soft|mellow/);
  const out = new Float32Array(n);
  const partials = bright ? 12 : dark ? 5 : 8;
  for (let h = 1; h <= partials; h++) {
    const hz = v.f0 * h;
    if (hz > RATE * 0.45) break;
    const amp = (bright ? 1 / h : 1 / (h * h)) * (0.8 + tim() * 0.4);
    const drift = 0.0015 * (tim() - 0.5), ph = rnd() * Math.PI * 2;
    for (let i = 0; i < n; i++) out[i]! += amp * Math.sin((2 * Math.PI * hz * (1 + drift * Math.sin(i / RATE * 0.7))) * (i / RATE) + ph);
  }
  if (breathy) { const a = lp(v.f0 * 4); let z = 0; for (let i = 0; i < n; i++) { z += a * ((rnd() * 2 - 1) - z); out[i]! += z * 0.25; } }
  const atk = Math.max(5, v.attackMs) / 1000, rel = Math.min(v.seconds * 0.4, Math.max(0.05, v.decayMs / 1000));
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const e = t < atk ? t / atk : t > v.seconds - rel ? Math.max(0, (v.seconds - t) / rel) : 1;
    out[i]! *= e;
  }
  return stereoOf(normalise(out, 0.5 + 0.3 * v.velocity), v.channels, rng(v.seed + 7));
}

/** Noise shaped by a moving bandpass: textures, foley, risers and falls. */
export function noisy(v: Voice, kind: 'texture' | 'foley' | 'riser' | 'fall'): Float32Array[] {
  const n = Math.max(1, Math.round(v.seconds * RATE));
  const rnd = rng(v.seed);
  const out = new Float32Array(n);
  let lo = 0, bp = 0;
  const base = Math.max(80, v.f0);
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const centre = kind === 'riser' ? base * 2 ** (t * 5) : kind === 'fall' ? base * 2 ** ((1 - t) * 5) : base * 4 * (1 + 0.5 * Math.sin(2 * Math.PI * t * 0.7 + v.seed));
    const f = 2 * Math.sin((Math.PI * Math.min(centre, 16000)) / RATE), q = kind === 'foley' ? 1.2 : 0.35;
    const x = rnd() * 2 - 1;
    const hp = x - lo - q * bp; bp += f * hp; lo += f * bp;
    let e = 1;
    if (kind === 'foley') { const a = Math.max(0.002, v.attackMs / 1000) * RATE; e = i < a ? i / a : Math.exp(-(i - a) / (Math.max(0.03, v.decayMs / 1000) / 6.91 * RATE)); }
    else if (kind === 'riser') e = t ** 2;
    else if (kind === 'fall') e = (1 - t) ** 2;
    else e = Math.min(1, t * 8, (1 - t) * 8);
    out[i] = bp * e;
  }
  return stereoOf(normalise(out, 0.5 + 0.3 * v.velocity), v.channels, rng(v.seed + 7), kind === 'texture' ? 0.6 : 0.2);
}

function normalise(x: Float32Array, peak: number): Float32Array {
  let m = 0;
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]!));
  if (m > 0) { const g = peak / m; for (let i = 0; i < x.length; i++) x[i]! *= g; }
  return x;
}

function fadeTail(x: Float32Array, seconds: number): void {
  const f = Math.min(x.length, Math.round(seconds * RATE));
  for (let i = 0; i < f; i++) x[x.length - 1 - i]! *= i / f;
}

/** Mono, or stereo with a little decorrelated width (a few samples of delay and a tilt). */
function stereoOf(x: Float32Array, channels: 1 | 2, rnd: () => number, width = 0.15): Float32Array[] {
  if (channels === 1) return [x];
  const d = 8 + Math.floor(rnd() * 24);
  const r = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) r[i] = x[i]! * (1 - width) + (i >= d ? x[i - d]! : 0) * width;
  return [x, r];
}

/** Which synth a brief needs. */
function engineOf(b: SoundBrief): 'struck' | 'sustained' | 'texture' | 'foley' | 'riser' | 'fall' | 'loop' {
  const words = `${b.description} ${b.character.join(' ')}`.toLowerCase();
  switch (b.type) {
    case 'sustained': return 'sustained';
    case 'texture': return 'texture';
    case 'foley': return 'foley';
    case 'transition': return /fall|down|drop|descend/.test(words) ? 'fall' : 'riser';
    case 'loop': return 'loop';
    default: return 'struck';
  }
}

/** Kit voices: what a drum-kit brief's candidates are, in order. */
const KIT = [{ words: 'kick drum skin dark', root: 36, decay: 450 }, { words: 'snare drum skin bright', root: 50, decay: 220 }, { words: 'hat metal bright hard', root: 84, decay: 90 }, { words: 'tom drum skin', root: 45, decay: 380 }, { words: 'clap hand skin', root: 60, decay: 160 }, { words: 'rim wood hard', root: 72, decay: 70 }, { words: 'shaker wood', root: 79, decay: 120 }, { words: 'cowbell metal', root: 68, decay: 260 }];

export interface Made { readonly chs: Float32Array[]; readonly seed: number; readonly zone?: { root: number; velocity: number; rr: number } }

/** Everything a request asks for, synthesised. Deterministic for (brief, seed). */
export function synthesise(req: SoundRequest): Made[] {
  const b = req.brief;
  const words = `${b.description} ${b.character.join(' ')} ${req.refine?.instruction ?? ''}`.toLowerCase();
  const seconds = req.duration_seconds;
  const attack = mid(b.musical.attack_ms, b.type === 'sustained' ? 120 : b.type === 'foley' ? 4 : 8);
  const decay = mid(b.musical.decay_ms, b.type === 'sustained' ? 400 : seconds * 800);
  const ch = b.output.channels;
  const out: Made[] = [];
  const timbre = req.refine?.seed ?? req.seed;
  if (b.multisample) {
    const ms = b.multisample;
    let k = 0;
    for (const r of ms.roots) for (const vel of ms.velocity_layers) for (let rr = 0; rr < ms.round_robins; rr++) {
      const seed = (req.seed + 7919 * ++k) >>> 0;
      const v: Voice = { f0: noteHz(r, b.musical.tuning_hz), seconds, attackMs: attack * (1.3 - vel * 0.5), decayMs: decay * (0.8 + vel * 0.3), velocity: vel, seed, timbreSeed: ms.consistent_timbre ? timbre : seed, words, channels: ch, tuned: true };
      out.push({ chs: struck(v), seed, zone: { root: r, velocity: vel, rr } });
    }
    return out;
  }
  for (let i = 0; i < req.count; i++) out.push(makeOne(req, i));
  return out;
}

/** The i-th candidate of a (non-family) request. */
export function makeOne(req: SoundRequest, i: number): Made {
  const b = req.brief;
  const words = `${b.description} ${b.character.join(' ')} ${req.refine?.instruction ?? ''}`.toLowerCase();
  const seconds = req.duration_seconds;
  const root = b.musical.root ?? (b.type === 'texture' || b.type === 'transition' || b.type === 'foley' ? 48 : 60);
  const attack = mid(b.musical.attack_ms, b.type === 'sustained' ? 120 : b.type === 'foley' ? 4 : 8);
  const decay = mid(b.musical.decay_ms, b.type === 'sustained' ? 400 : seconds * 800);
  const ch = b.output.channels;
  const seed = (req.seed + 104729 * i) >>> 0;
  if (b.type === 'drum-kit') {
    const k = KIT[i % KIT.length]!;
    return { chs: struck({ f0: noteHz(k.root), seconds: Math.min(seconds, 1.2), attackMs: 2, decayMs: k.decay, velocity: 0.8, seed, timbreSeed: seed, words: `${k.words} ${words}`, channels: ch }), seed };
  }
  // A refinement keeps the parent's timbre seed: the candidate's material and partials, varied only by the change.
  const v: Voice = { f0: noteHz(root, b.musical.tuning_hz), seconds, attackMs: attack, decayMs: decay, velocity: 0.75, seed, timbreSeed: req.refine?.seed ?? seed, words, channels: ch, tuned: b.musical.root !== undefined };
  const e = engineOf(b);
  if (e === 'loop') return { chs: loop(v, b), seed };
  if (e === 'struck') return { chs: struck(v), seed };
  if (e === 'sustained') return { chs: sustained(v), seed };
  return { chs: noisy(v, e), seed };
}

/** A one- or two-bar pattern of struck sounds at the brief's tempo. */
function loop(v: Voice, b: SoundBrief): Float32Array[] {
  const bpm = b.musical.bpm ?? 110, beat = 60 / bpm;
  const n = Math.round(v.seconds * RATE);
  const rnd = rng(v.seed);
  const mix = [new Float32Array(n), ...(v.channels === 2 ? [new Float32Array(n)] : [])];
  const steps = Math.floor(v.seconds / (beat / 4));
  for (let s = 0; s < steps; s++) {
    const on = s % 4 === 0 || rnd() < 0.3;
    if (!on) continue;
    const hit = struck({ ...v, seconds: Math.min(beat, v.seconds), seed: v.seed + s, decayMs: Math.min(v.decayMs, beat * 900), velocity: s % 4 === 0 ? 0.9 : 0.5 });
    const at = Math.round(s * (beat / 4) * RATE);
    hit.forEach((h, c) => { for (let i = 0; i < h.length && at + i < n; i++) mix[c]![at + i]! += h[i]! * (s % 4 === 0 ? 1 : 0.6); });
  }
  for (const m of mix) normalise(m, 0.8);
  return mix;
}

interface Job { readonly req: SoundRequest; state: ProviderJobStatus['state']; made: Made[]; done: number; error?: string; aborted?: boolean }

/** The procedural provider: synthesises off the main loop in small steps so the studio stays responsive. */
export class ProceduralProvider implements SoundProvider {
  readonly id = PROCEDURAL_ID;
  readonly name = 'wubl procedural (this machine)';
  private jobs = new Map<string, Job>();
  private n = 0;

  constructor(private readonly yieldEvery: () => Promise<void> = () => new Promise((r) => setTimeout(r, 0))) {}

  async capabilities(): Promise<SoundCapabilities> {
    return {
      features: fullFeatures({ text_to_audio: 'prompt', pitch: 'native', duration: 'native', seed: 'native', variations: 'native', multisample: 'native', refinement: 'native', cancellation: 'native', loop: 'native' }),
      min_duration_seconds: 0.05, max_duration_seconds: 30, max_candidates: 8, formats: ['wav'], execution: 'local', cost: 'free',
      licence: { license: 'own', commercial_use: 'yes', attribution_required: 'no', basis: 'synthesised on this machine by wubl\'s own code from your brief (no training data, no samples)' },
      types: ['one-shot', 'pitched-one-shot', 'percussion', 'sustained', 'texture', 'foley', 'transition', 'loop', 'drum-kit', 'multisample'],
    };
  }

  async estimate(req: SoundRequest): Promise<SoundEstimate> {
    // About 15 ms of work per second of mono audio on a laptop, measured on the struck synth.
    return { cost: 0, unit: 'free', seconds: Math.max(0.2, req.count * req.duration_seconds * 0.015 * req.brief.output.channels), basis: 'local synthesis: nothing is sent and nothing is charged' };
  }

  async submit(req: SoundRequest, signal?: AbortSignal): Promise<ProviderJob> {
    const id = `proc-${++this.n}-${req.idempotency_key}`;
    const job: Job = { req, state: 'generating', made: [], done: 0 };
    this.jobs.set(id, job);
    signal?.addEventListener('abort', () => { job.aborted = true; });
    void this.run(job);
    return { id, estimated_seconds: (await this.estimate(req)).seconds ?? undefined };
  }

  refine(req: SoundRefinement, signal?: AbortSignal): Promise<ProviderJob> { return this.submit(req, signal); }

  private async run(job: Job): Promise<void> {
    try {
      // Synthesise one sound at a time, yielding between them.
      const all = job.req.brief.multisample ? null : job.req.count;
      if (all === null) {
        await this.yieldEvery();
        if (job.aborted) { job.state = 'cancelled'; return; }
        job.made = synthesise(job.req);
        job.done = job.made.length;
      } else {
        for (let i = 0; i < all; i++) {
          await this.yieldEvery();
          if (job.aborted) { job.state = 'cancelled'; return; }
          job.made.push(makeOne(job.req, i));
          job.done = i + 1;
        }
      }
      job.state = 'completed';
    } catch (e) {
      job.state = 'failed';
      job.error = e instanceof Error ? e.message : String(e);
    }
  }

  async status(id: string): Promise<ProviderJobStatus> {
    const j = this.jobs.get(id);
    if (!j) return { state: 'failed', completed: 0, requested: 0, error: 'unknown job (the page was reloaded?)' };
    const requested = j.req.count;
    return { state: j.state, completed: j.done, requested, progress: requested ? j.done / requested : 0, ...(j.error ? { error: j.error } : {}) };
  }

  async results(id: string): Promise<GeneratedAudio[]> {
    const j = this.jobs.get(id);
    if (!j) throw new Error('unknown job');
    const out = j.made.map((m, i) => ({ index: i, bytes: wavBytes(m.chs, RATE), format: 'wav', model: MODEL, seed: m.seed, ...(m.zone ? { zone: m.zone } : {}) }));
    this.jobs.delete(id);
    return out;
  }

  async cancel(id: string): Promise<void> {
    const j = this.jobs.get(id);
    if (j) { j.aborted = true; if (j.state === 'generating' || j.state === 'queued') j.state = 'cancelled'; }
  }
}

/** Seconds of one sound (exported for tests). */
export const secondsOf = (b: SoundBrief) => durationOf(b);
