/**
 * The LI-001 verification kit (§17.1): automated checks of what a living instrument promises, run
 * through the real device protocol (`createDeviceCore`), so they test exactly what the studio plays.
 * Callable from any device's test:
 *
 * ```ts
 * import { verifyInstrument } from '@wubl/device/verify';
 * const r = verifyInstrument(definition, { note: 48 });
 * expect(r.checks.filter((c) => !c.ok)).toEqual([]);
 * ```
 *
 * Every check is also exported on its own, with options, plus the render driver (`renderDevice`, any
 * block sizes and clock origin) and the analysis it uses (loudness-matched spectro-temporal distance).
 * Nothing here needs Node or a test runner.
 */
import { PROTOCOL_VERSION, type DeviceEvent, type DeviceToShell } from '@wubl/protocol';
import { createDeviceCore, type DeviceDefinition } from './core.ts';
import { Fft } from './dsp-more.ts';

export const VERIFY_RATE = 48000;

export interface KitCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail?: string;
  /** Measurements behind the verdict (for plots and PR notes). */
  readonly metrics?: Readonly<Record<string, number>>;
}
export interface KitResult { readonly ok: boolean; readonly checks: readonly KitCheck[] }

/** A device with some parameter defaults changed (how a test sets a patch). */
export function withParams(def: DeviceDefinition, params: Readonly<Record<string, number>> = {}): DeviceDefinition {
  if (Object.keys(params).length === 0) return def;
  return { ...def, params: def.params.map((p) => (p.id in params ? { ...p, default: params[p.id]! } : p)) };
}

export interface SessionOptions {
  readonly sampleRate?: number;
  /** Absolute frame of the first block: the render clock's origin (default 0). */
  readonly start?: number;
  readonly params?: Readonly<Record<string, number>>;
}

/**
 * One configured device instance driven block by block over the protocol, with any block sizes. Event
 * times are frames from the session's start.
 */
export class DeviceSession {
  readonly sampleRate: number;
  readonly replies: DeviceToShell[] = [];
  /** Faults the device reported. */
  readonly faults: string[] = [];
  private readonly core: ReturnType<typeof createDeviceCore>;
  private readonly start: number;
  private pos = 0;
  private stateN = 0;

  constructor(def: DeviceDefinition, o: SessionOptions = {}) {
    this.sampleRate = o.sampleRate ?? VERIFY_RATE;
    this.start = Math.max(0, Math.floor(o.start ?? 0));
    this.core = createDeviceCore(withParams(def, o.params), (m) => { this.replies.push(m); if (m.type === 'fault') this.faults.push(m.message); });
    this.core.start();
    this.core.handle({ type: 'configure', protocol: PROTOCOL_VERSION, sampleRate: this.sampleRate, blockFrames: 512, channels: 2, encoding: 'f32' });
  }

  /** Frames rendered so far. */
  get frame(): number { return this.pos; }

  /** Render `frames` frames as one block, with the events (times from the session start) that fall in it. */
  block(frames: number, events: readonly DeviceEvent[] = []): Float32Array {
    const t0 = this.start + this.pos;
    const evs = events.map((e) => ({ ...e, t: e.t + this.start }));
    const before = this.replies.length;
    this.core.handle({ type: 'render', t0, frames, events: evs, bpm: 120, playing: true, offline: true });
    this.pos += frames;
    for (let i = this.replies.length - 1; i >= before; i--) {
      const m = this.replies[i]!;
      if (m.type === 'block') return m.pcm instanceof Float32Array ? m.pcm : new Float32Array(frames * 2);
    }
    return new Float32Array(frames * 2);
  }

  /** `state.get`: what the shell would save. */
  getState(): unknown {
    const id = `kit-${++this.stateN}`;
    this.core.handle({ type: 'state.get', id });
    const r = this.replies.findLast((m) => m.type === 'state' && (m as { id?: string }).id === id) as { state?: unknown } | undefined;
    return r?.state;
  }
  /** `state.set`: what the shell sends when a project opens. */
  setState(state: unknown): void { this.core.handle({ type: 'state.set', state }); }
  /** Any raw shell message. */
  send(msg: unknown): void { this.core.handle(msg); }
}

export interface RenderOptions extends SessionOptions {
  /** Length in seconds (default: 2). */
  readonly seconds?: number;
  /** Block size, or sizes cycled through in order (default 512). Each 1–8192. */
  readonly blocks?: number | readonly number[];
}

export interface Rendered { readonly L: Float32Array; readonly R: Float32Array; readonly sampleRate: number; readonly faults: readonly string[] }

/** Render `events` (frames from the start, any order) through the protocol. */
export function renderDevice(def: DeviceDefinition, events: readonly DeviceEvent[], o: RenderOptions = {}): Rendered {
  const s = new DeviceSession(def, o);
  const total = Math.max(1, Math.round((o.seconds ?? 2) * s.sampleRate));
  const sizes = typeof o.blocks === 'number' ? [o.blocks] : o.blocks && o.blocks.length > 0 ? o.blocks : [512];
  const sorted = [...events].sort((a, b) => a.t - b.t);
  const L = new Float32Array(total); const R = new Float32Array(total);
  let k = 0; let ei = 0;
  while (s.frame < total) {
    const n = Math.max(1, Math.min(8192, Math.floor(sizes[k++ % sizes.length]!), total - s.frame));
    const from = s.frame;
    const evs: DeviceEvent[] = [];
    while (ei < sorted.length && sorted[ei]!.t < from + n) { if (sorted[ei]!.t >= from) evs.push(sorted[ei]!); ei++; }
    const pcm = s.block(n, evs);
    for (let i = 0; i < n; i++) { L[from + i] = pcm[i * 2]!; R[from + i] = pcm[i * 2 + 1]!; }
  }
  return { L, R, sampleRate: s.sampleRate, faults: s.faults };
}

// ── analysis ────────────────────────────────────────────────────────────────────────────────────────

const mono = (r: Rendered, i: number): number => (r.L[i]! + r.R[i]!) * 0.5;

export function rms(x: ArrayLike<number>, from = 0, to = x.length): number {
  let s = 0; const a = Math.max(0, from); const b = Math.min(x.length, to);
  for (let i = a; i < b; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / Math.max(1, b - a));
}
export function peak(x: ArrayLike<number>, from = 0, to = x.length): number {
  let p = 0; for (let i = Math.max(0, from); i < Math.min(x.length, to); i++) { const v = Math.abs(x[i]!); if (v > p) p = v; }
  return p;
}
export const toDb = (x: number): number => 20 * Math.log10(Math.max(1e-15, x));

/** Mono mix of a render as Float64Array. */
export function monoOf(r: Rendered): Float64Array { const m = new Float64Array(r.L.length); for (let i = 0; i < m.length; i++) m[i] = mono(r, i); return m; }

/** Third-octave band centres from 50 Hz to 16 kHz. */
export const BANDS: readonly number[] = Array.from({ length: 26 }, (_, i) => 50 * Math.pow(2, i / 3));

/**
 * Mean-square level per third-octave band of x[from, to). Every analysis frame lies inside the segment and is
 * Hann-tapered over the samples it covers (a segment shorter than 2048 samples is one frame), so the segment's
 * edges leak nothing into high bands; power is normalised by the window's energy, so a band holding a sine of
 * amplitude A reads A²/2 whatever the segment's length.
 */
export function bandPower(x: ArrayLike<number>, sampleRate: number, from: number, to: number): Float64Array {
  const N = 2048; const fft = new Fft(N);
  const re = new Float64Array(N); const im = new Float64Array(N);
  const out = new Float64Array(BANDS.length);
  const a = Math.max(0, Math.floor(from)); const z = Math.min(x.length, Math.floor(to));
  const len = z - a;
  if (len < 16) return out;
  const L = Math.min(N, len);
  const count = len <= N ? 1 : Math.ceil((len - N) / (N / 2)) + 1;
  let we = 0; for (let i = 0; i < L; i++) { const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / L); we += w * w; }
  const norm = 2 / (N * we);
  for (let f = 0; f < count; f++) {
    const s = a + (count === 1 ? 0 : Math.round((f * (len - L)) / (count - 1)));
    for (let i = 0; i < N; i++) {
      re[i] = i < L ? x[s + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / L)) : 0; im[i] = 0;
    }
    fft.transform(re, im);
    for (let b = 0; b < BANDS.length; b++) {
      const lo = Math.max(1, Math.round((BANDS[b]! / Math.pow(2, 1 / 6) / sampleRate) * N));
      const hi = Math.min(N / 2, Math.round((BANDS[b]! * Math.pow(2, 1 / 6) / sampleRate) * N));
      let p = 0; for (let k = lo; k < hi; k++) p += re[k]! * re[k]! + im[k]! * im[k]!;
      out[b] = out[b]! + p * norm;
    }
  }
  for (let b = 0; b < out.length; b++) out[b] = out[b]! / count;
  return out;
}

/** Windows (seconds after onset) of the spectro-temporal comparison: attack, early, body, late. */
export const CHARACTER_WINDOWS: readonly (readonly [number, number])[] = [[0, 0.03], [0.03, 0.1], [0.1, 0.3], [0.3, 0.7], [0.7, 1.5]];

export interface Character {
  /** Band level per window, dB relative to the whole sound's mean square (loudness-matched: whole-sound RMS = 0 dB). */
  readonly cells: readonly Float64Array[];
  /** Spectral centroid of the whole sound, Hz. */
  readonly centroid: number;
  /** dB level of each window relative to the whole. */
  readonly levels: Float64Array;
}

/** The loudness-matched character of a sound starting at `onset` (frames). */
export function character(x: ArrayLike<number>, sampleRate: number, onset = 0): Character {
  const end = onset + Math.round(CHARACTER_WINDOWS[CHARACTER_WINDOWS.length - 1]![1] * sampleRate);
  const g = 1 / Math.max(1e-12, rms(x, onset, end));
  const cells: Float64Array[] = [];
  const levels = new Float64Array(CHARACTER_WINDOWS.length);
  CHARACTER_WINDOWS.forEach(([a, b], w) => {
    const from = onset + Math.round(a * sampleRate); const to = onset + Math.round(b * sampleRate);
    const p = bandPower(x, sampleRate, from, to);
    cells.push(p.map((v) => 10 * Math.log10(Math.max(1e-20, v * g * g))));
    levels[w] = toDb(rms(x, from, to) * g);
  });
  const whole = bandPower(x, sampleRate, onset, end);
  let num = 0; let den = 0;
  for (let b = 0; b < BANDS.length; b++) { num += BANDS[b]! * whole[b]!; den += whole[b]!; }
  return { cells, centroid: den > 0 ? num / den : 0, levels };
}

/**
 * How different two loudness-matched sounds are, in dB: `spectral` compares each window's spectral
 * shape (level removed), `temporal` the windows' levels (the envelope), `total` both. Cells more than
 * 60 dB below the loudest are ignored.
 */
export function characterDistance(a: Character, b: Character): { spectral: number; temporal: number; total: number } {
  let max = -Infinity;
  for (const c of [...a.cells, ...b.cells]) for (const v of c) if (v > max) max = v;
  const floor = max - 60;
  let st = 0; let sn = 0; let tt = 0; let tn = 0;
  for (let w = 0; w < a.cells.length; w++) {
    const ca = a.cells[w]!; const cb = b.cells[w]!;
    let ma = 0; let mb = 0; let n = 0;
    for (let k = 0; k < ca.length; k++) if (ca[k]! > floor || cb[k]! > floor) { ma += Math.max(ca[k]!, floor); mb += Math.max(cb[k]!, floor); n++; }
    if (n === 0) continue;
    ma /= n; mb /= n;
    for (let k = 0; k < ca.length; k++) if (ca[k]! > floor || cb[k]! > floor) { const d = (Math.max(ca[k]!, floor) - ma) - (Math.max(cb[k]!, floor) - mb); st += d * d; sn++; }
    const dl = a.levels[w]! - b.levels[w]!; tt += dl * dl; tn++;
  }
  const spectral = Math.sqrt(st / Math.max(1, sn)); const temporal = Math.sqrt(tt / Math.max(1, tn));
  return { spectral, temporal, total: Math.sqrt(spectral * spectral + temporal * temporal) };
}

// ── checks ──────────────────────────────────────────────────────────────────────────────────────────

export interface KitOptions {
  /** The device's performer state carries an edit to later notes (breath, bow direction): see `checkStableVariation`. */
  readonly carriesState?: boolean;
  /** Spacing for `checkStableVariation`'s spaced trial, seconds. */
  readonly spacing?: number;
  /** The note the checks play (default 60; drum-style devices with `voices`: 36). */
  readonly note?: number;
  /** Parameter defaults to verify with (a preset). */
  readonly params?: Readonly<Record<string, number>>;
  /** A passage for determinism and block-size checks (frames from 0); default: a short phrase on `note`. */
  readonly events?: readonly DeviceEvent[];
  /** Its length, seconds (default 2.5). */
  readonly seconds?: number;
}

const at = (s: number): number => Math.round(s * VERIFY_RATE);
const on = (t: number, note: number, vel: number): DeviceEvent => ({ t, kind: 'on', note, vel });
const off = (t: number, note: number): DeviceEvent => ({ t, kind: 'off', note });
const defaultNote = (def: DeviceDefinition, o: KitOptions): number => o.note ?? (def.voices ? 36 : 60);

/** The default probe: a chord, a repeated note, an overlap and releases, off the block grid. */
export function probePassage(note: number): DeviceEvent[] {
  return [
    on(37, note, 0.8), on(37, note + 7, 0.5), off(at(0.4) + 3, note + 7),
    on(at(0.55) + 1, note, 0.3), off(at(0.7), note),
    on(at(0.8) + 11, note + 12, 0.95), on(at(1.0) + 5, note + 5, 0.6), off(at(1.1), note + 12),
    on(at(1.3) + 7, note, 0.7), off(at(1.6), note + 5), off(at(1.9) + 2, note),
  ];
}

function diff(a: Rendered, b: Rendered): { max: number; at: number } {
  let max = 0; let where = -1;
  const n = Math.min(a.L.length, b.L.length);
  for (let i = 0; i < n; i++) {
    const d = Math.max(Math.abs(a.L[i]! - b.L[i]!), Math.abs(a.R[i]! - b.R[i]!));
    if (d > max || Number.isNaN(d)) { max = Number.isNaN(d) ? Infinity : d; where = i; }
  }
  return { max, at: where };
}

function run(name: string, fn: () => Omit<KitCheck, 'name'>): KitCheck {
  try { return { name, ...fn() }; } catch (e) { return { name, ok: false, detail: e instanceof Error ? e.message : String(e) }; }
}

/** §3.5: the same passage rendered twice, by two fresh instances, is identical. */
export function checkDeterminism(def: DeviceDefinition, o: KitOptions = {}): KitCheck {
  return run('deterministic: two renders match', () => {
    const evs = o.events ?? probePassage(defaultNote(def, o));
    const a = renderDevice(def, evs, { params: o.params, seconds: o.seconds ?? 2.5 });
    const b = renderDevice(def, evs, { params: o.params, seconds: o.seconds ?? 2.5 });
    const d = diff(a, b);
    return d.max === 0 ? { ok: true } : { ok: false, detail: `differ by ${d.max.toExponential(2)} at frame ${d.at}` };
  });
}

/** §3.5, §15.3: output does not depend on block size. Default sizes 512 (reference), 128, 1024, 37, and a ragged cycle. */
export function checkBlockSizes(def: DeviceDefinition, o: KitOptions & { readonly sizes?: readonly (number | readonly number[])[]; readonly tolerance?: number } = {}): KitCheck {
  return run('independent of block size', () => {
    const evs = o.events ?? probePassage(defaultNote(def, o));
    const sizes = o.sizes ?? [128, 1024, 37, [1, 7, 500, 64, 3, 2048, 129]];
    const ref = renderDevice(def, evs, { params: o.params, seconds: o.seconds ?? 2.5, blocks: 512 });
    let worst = 0; const bad: string[] = [];
    for (const s of sizes) {
      const r = renderDevice(def, evs, { params: o.params, seconds: o.seconds ?? 2.5, blocks: s });
      const d = diff(ref, r);
      worst = Math.max(worst, d.max);
      if (d.max > (o.tolerance ?? 0)) bad.push(`${Array.isArray(s) ? 'ragged' : s}: ${d.max.toExponential(2)} at frame ${d.at}`);
    }
    return { ok: bad.length === 0, ...(bad.length ? { detail: bad.join('; ') } : {}), metrics: { worst } };
  });
}

/** §15.3: export equals playback: the same passage at another render-clock origin renders identically. */
export function checkClockOrigin(def: DeviceDefinition, o: KitOptions & { readonly start?: number } = {}): KitCheck {
  return run('independent of the render clock (export equals playback)', () => {
    const evs = o.events ?? probePassage(defaultNote(def, o));
    const a = renderDevice(def, evs, { params: o.params, seconds: o.seconds ?? 2.5 });
    const b = renderDevice(def, evs, { params: o.params, seconds: o.seconds ?? 2.5, start: o.start ?? 48000 * 3600 + 12345 });
    const d = diff(a, b);
    return d.max === 0 ? { ok: true } : { ok: false, detail: `differs by ${d.max.toExponential(2)} at frame ${d.at} when the clock starts elsewhere` };
  });
}

export interface VelocityResult extends KitCheck {
  /** Per velocity: the loudness-matched character (for plots). */
  readonly characters?: readonly { readonly velocity: number; readonly character: Character }[];
}

/**
 * §3.3: velocity is an instruction. Single notes at 0.2, 0.5 and 0.9, each loudness-matched; every pair
 * must still differ by at least `minDb` in loudness-matched spectro-temporal character.
 */
export function checkVelocityCharacter(def: DeviceDefinition, o: KitOptions & { readonly velocities?: readonly number[]; readonly hold?: number; readonly minDb?: number } = {}): VelocityResult {
  const note = defaultNote(def, o);
  const vels = o.velocities ?? [0.2, 0.5, 0.9];
  const minDb = o.minDb ?? 1;
  let chars: { velocity: number; character: Character }[] = [];
  const r = run(`velocity changes character, loudness-matched (${vels.join(', ')})`, () => {
    chars = vels.map((v) => {
      const x = monoOf(renderDevice(def, [on(0, note, v), off(at(o.hold ?? 1), note)], { params: o.params, seconds: 1.6 }));
      return { velocity: v, character: character(x, VERIFY_RATE, 0) };
    });
    const metrics: Record<string, number> = {};
    const bad: string[] = [];
    for (let i = 0; i < chars.length; i++) {
      metrics[`centroid@${chars[i]!.velocity}`] = chars[i]!.character.centroid;
      for (let j = i + 1; j < chars.length; j++) {
        const d = characterDistance(chars[i]!.character, chars[j]!.character);
        const k = `${chars[i]!.velocity}-${chars[j]!.velocity}`;
        metrics[`spectral ${k}`] = d.spectral; metrics[`temporal ${k}`] = d.temporal; metrics[`total ${k}`] = d.total;
        if (!(d.total >= minDb)) bad.push(`${k}: ${d.total.toFixed(2)} dB`);
      }
    }
    return { ok: bad.length === 0, ...(bad.length ? { detail: `too alike once loudness-matched: ${bad.join(', ')} (want ≥ ${minDb} dB)` } : {}), metrics };
  });
  return { ...r, characters: chars };
}

/**
 * §3.4: instruments remember. The note played again `gap` seconds after itself must differ measurably
 * from the same note played from silence (relative difference energy ≥ `min`, default −30 dB).
 */
export function checkMemory(def: DeviceDefinition, o: KitOptions & { readonly gap?: number; readonly window?: number; readonly min?: number } = {}): KitCheck {
  return run('remembers: a repeated note differs from one played from silence', () => {
    const note = defaultNote(def, o);
    const g = at(o.gap ?? 0.25); const w = at(o.window ?? 0.4);
    const fresh = monoOf(renderDevice(def, [on(0, note, 0.7), off(w, note)], { params: o.params, seconds: (w + 64) / VERIFY_RATE }));
    const again = monoOf(renderDevice(def, [on(0, note, 0.7), off(g - 1, note), on(g, note, 0.7), off(g + w, note)], { params: o.params, seconds: (g + w + 64) / VERIFY_RATE }));
    let e = 0; let d = 0;
    for (let i = 0; i < w; i++) { e += fresh[i]! * fresh[i]!; const x = again[g + i]! - fresh[i]!; d += x * x; }
    const rel = 10 * Math.log10(Math.max(1e-30, d) / Math.max(1e-30, e));
    const min = o.min ?? -30;
    if (e === 0) return { ok: false, detail: 'the note made no sound' };
    return rel >= min ? { ok: true, metrics: { differenceDb: rel } } : { ok: false, detail: `repeat is ${rel.toFixed(1)} dB from a fresh note (want ≥ ${min} dB): the note restarts from an artificial initial state`, metrics: { differenceDb: rel } };
  });
}

/** Seconds until a max-velocity note (held `hold` s) falls below `db` for good (capped at `max`). */
export function timeToSilence(def: DeviceDefinition, o: KitOptions & { readonly hold?: number; readonly db?: number; readonly max?: number } = {}): number {
  const note = defaultNote(def, o);
  const max = o.max ?? 20;
  const x = monoOf(renderDevice(def, [on(0, note, 1), off(at(o.hold ?? 0.5), note)], { params: o.params, seconds: max }));
  const lim = Math.pow(10, (o.db ?? -120) / 20);
  for (let i = x.length - 1; i >= 0; i--) if (Math.abs(x[i]!) > lim) return Math.min(max, (i + 1) / VERIFY_RATE);
  return 0;
}

/**
 * §5.2, §7.7: no constant noise. With no events the output is exactly zero; after a note is released,
 * the output reaches exact zero (or stays below `floorDb`, default −120 dBFS) within `seconds`.
 */
export function checkIdleSilence(def: DeviceDefinition, o: KitOptions & { readonly seconds?: number; readonly floorDb?: number } = {}): KitCheck {
  return run('silent when idle (exact zero, or below −120 dBFS after decay)', () => {
    const idle = renderDevice(def, [], { params: o.params, seconds: 1 });
    const p0 = Math.max(peak(idle.L), peak(idle.R));
    if (p0 !== 0) return { ok: false, detail: `${toDb(p0).toFixed(1)} dBFS with no events: a constant noise or hum` };
    const secs = o.seconds ?? 12;
    const note = defaultNote(def, o);
    const r = renderDevice(def, [on(0, note, 1), off(at(0.5), note)], { params: o.params, seconds: secs });
    const tail = at(0.5);
    const p = Math.max(peak(r.L, r.L.length - tail), peak(r.R, r.R.length - tail));
    let zeroFrom = r.L.length;
    while (zeroFrom > 0 && r.L[zeroFrom - 1] === 0 && r.R[zeroFrom - 1] === 0) zeroFrom--;
    const metrics = { tailDb: toDb(p), exactZeroAfter: zeroFrom / VERIFY_RATE };
    return p === 0 || toDb(p) < (o.floorDb ?? -120) ? { ok: true, metrics } : { ok: false, detail: `${toDb(p).toFixed(1)} dBFS ${secs - 0.5}–${secs} s after a released note`, metrics };
  });
}

/**
 * §15.1: stable variation. Two trials:
 * - **spaced**: notes `spacing` apart (default: until a note's sound has fully died away, at least 2 s,
 *   at most 10 s), rendered as written, with one note's velocity changed, and with it removed. Every
 *   other note must render the same in all three (within `tolerance` × peak, default 1e-6).
 * - **phrase**: notes 0.2 s apart, rendered with one note removed and with that note kept but almost
 *   silent (velocity 0.01). Both versions allocate and count the same notes and differ only in that
 *   note's (tiny) energy, so physical memory is mostly set aside and variation is compared: every note
 *   after the edited one has died away must match within `phraseTolerance` × peak (default 3e-3,
 *   −50 dB; reshuffled variation differs by far more, a near-silent note's resonance far less).
 *
 * A device that draws variation from a running random sequence or a note counter fails. Performer
 * state may legitimately carry an edit forward (§15.1): for such a device pass `carriesState` (the
 * phrase trial is skipped) and a `spacing` long enough for its performer to recover (a full breath).
 */
export function checkStableVariation(def: DeviceDefinition, o: KitOptions & { readonly count?: number; readonly tolerance?: number; readonly phraseTolerance?: number } = {}): KitCheck {
  return run('stable variation: editing one note leaves the others unchanged', () => {
    const note = defaultNote(def, o);
    const decay = timeToSilence(def, { ...o, hold: 0.3, db: -160, max: 10 });
    const spacing = o.spacing ?? Math.min(10, Math.max(2, decay + 0.1));
    const tolerance = o.tolerance ?? 1e-6;
    const bad: string[] = [];
    let worst = 0;
    type N = { t: number; note: number; vel: number };
    const evs = (list: readonly N[], hold: number) => list.flatMap((x) => [on(x.t, x.note, x.vel), off(x.t + at(hold), x.note)]);
    const compare = (label: string, notes: readonly N[], k: number, gap: number, x: Float64Array, y: Float64Array, tol: number, after: number) => {
      const pk = peak(x);
      for (let i = 0; i < notes.length; i++) {
        if (i === k || (i > k && notes[i]!.t < after)) continue;
        const f = notes[i]!.t; const to = Math.min(x.length, f + at(Math.min(gap, 1)), notes[i + 1]?.t ?? Infinity);
        let d = 0; for (let j = f; j < to; j++) d = Math.max(d, Math.abs(x[j]! - y[j]!));
        worst = Math.max(worst, d / Math.max(pk, 1e-12));
        if (d > tol * Math.max(pk, 1e-9)) bad.push(`${label}: note ${i} changed (${toDb(d / pk).toFixed(1)} dB)`);
      }
    };
    // Spaced.
    const n = Math.max(3, o.count ?? 5); const k = Math.floor(n / 2);
    const spaced: N[] = Array.from({ length: n }, (_, i) => ({ t: at(0.05 + i * spacing) + i * 13, note: note + ((i * 5) % 12), vel: 0.4 + 0.1 * (i % 4) }));
    const secs = 0.05 + (n - 1) * spacing + Math.min(spacing, 1) + 0.05;
    const a = monoOf(renderDevice(def, evs(spaced, 0.3), { params: o.params, seconds: secs }));
    const b = monoOf(renderDevice(def, evs(spaced.map((x, i) => (i === k ? { ...x, vel: x.vel > 0.6 ? 0.3 : 0.9 } : x)), 0.3), { params: o.params, seconds: secs }));
    const c = monoOf(renderDevice(def, evs(spaced.filter((_, i) => i !== k), 0.3), { params: o.params, seconds: secs }));
    compare(`spaced, note ${k}'s velocity edited`, spaced, k, spacing, a, b, tolerance, 0);
    compare(`spaced, note ${k} removed`, spaced, k, spacing, a, c, tolerance, 0);
    // Phrase.
    if (!o.carriesState) {
      const m = Math.min(80, Math.max(8, Math.ceil((decay + 0.6) / 0.2) + 4)); const kk = 2;
      const phrase: N[] = Array.from({ length: m }, (_, i) => ({ t: at(0.05 + i * 0.2) + ((i * 37) % 23), note: note + ((i * 5) % 12), vel: 0.45 + 0.1 * (i % 4) }));
      const ps = 0.05 + m * 0.2 + 0.3;
      const quiet = monoOf(renderDevice(def, evs(phrase.map((x, i) => (i === kk ? { ...x, vel: 0.01 } : x)), 0.15), { params: o.params, seconds: ps }));
      const gone = monoOf(renderDevice(def, evs(phrase.filter((_, i) => i !== kk), 0.15), { params: o.params, seconds: ps }));
      compare(`phrase, note ${kk} removed`, phrase, kk, 0.2, quiet, gone, o.phraseTolerance ?? 3e-3, phrase[kk]!.t + at(Math.min(decay, 8) + 0.05));
    }
    return { ok: bad.length === 0, ...(bad.length ? { detail: bad.slice(0, 4).join('; ') } : {}), metrics: { spacing, decay, worstRelative: worst } };
  });
}

/** A tiny deterministic generator for fuzzing (so a failing seed can be replayed). */
function rng(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

/**
 * §16.3: stability. `rounds` of random extreme parameters (min, max, random, jumping every block) under
 * dense random notes; every sample must stay finite and |x| ≤ 4, no faults, and afterwards, back at the
 * defaults, a plain note must sound (recovery without a restart).
 */
export function checkStability(def: DeviceDefinition, o: KitOptions & { readonly seed?: number; readonly rounds?: number } = {}): KitCheck {
  return run('stable under random extreme parameters (finite, bounded, recovers)', () => {
    const r = rng(o.seed ?? 1234);
    const note = defaultNote(def, o);
    const s = new DeviceSession(def, { params: o.params });
    const pick = (p: DeviceDefinition['params'][number]): number => { const u = r(); return u < 0.35 ? p.min : u < 0.7 ? p.max : p.min + r() * (p.max - p.min); };
    const rounds = o.rounds ?? 6;
    let worst = 0;
    const scan = (pcm: Float32Array, where: string): string | null => {
      for (const v of pcm) { if (!Number.isFinite(v)) return `${v} ${where}`; const a = Math.abs(v); if (a > worst) worst = a; if (a > 4) return `|x| = ${a.toFixed(2)} ${where}`; }
      return null;
    };
    for (let round = 0; round < rounds; round++) {
      for (let b = 0; b < 40; b++) {
        const t = s.frame; const evs: DeviceEvent[] = [];
        for (const p of def.params) if (r() < 0.5) evs.push({ t: t + Math.floor(r() * 256), kind: 'param', id: p.id, value: pick(p) });
        const m = r() < 0.6 ? 1 + Math.floor(r() * 8) : 0;
        for (let i = 0; i < m; i++) {
          const nn = Math.max(0, Math.min(127, note - 36 + Math.floor(r() * 84)));
          const tt = t + Math.floor(r() * 256);
          evs.push(r() < 0.7 ? { t: tt, kind: 'on', note: nn, vel: r() < 0.3 ? (r() < 0.5 ? 0 : 1) : r() } : { t: tt, kind: 'off', note: nn });
        }
        evs.sort((x, y) => x.t - y.t);
        const bad = scan(s.block(256, evs), `in round ${round}`);
        if (bad) return { ok: false, detail: `${bad} (seed ${o.seed ?? 1234})` };
        if (s.faults.length) return { ok: false, detail: `fault: ${s.faults[0]}` };
      }
    }
    // Recovery: defaults, all notes off, then a plain note.
    const t = s.frame;
    const reset: DeviceEvent[] = def.params.map((p) => ({ t, kind: 'param' as const, id: p.id, value: o.params?.[p.id] ?? p.default }));
    for (let n = 0; n < 128; n++) reset.push({ t, kind: 'off', note: n });
    s.block(512, reset);
    for (let b = 0; b < 400; b++) { const bad = scan(s.block(512), 'while recovering'); if (bad) return { ok: false, detail: bad }; }
    let e = 0;
    for (let b = 0; b < 40; b++) {
      const pcm = s.block(512, b === 0 ? [{ t: s.frame + 5, kind: 'on', note, vel: 0.8 }] : []);
      const bad = scan(pcm, 'after recovery'); if (bad) return { ok: false, detail: bad };
      for (const v of pcm) e += v * v;
    }
    return e > 0 ? { ok: true, metrics: { peak: worst } } : { ok: false, detail: 'silent after extreme settings: does not recover without a restart', metrics: { peak: worst } };
  });
}

const canon = (x: unknown): string => JSON.stringify(x, (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

/**
 * `state.get` / `state.set` round trip taken mid-render: a fresh instance given the state reports the
 * same state, and once the original has fallen quiet (below −150 dBFS for 0.25 s, at most `settle`
 * seconds, default 10), both play a probe note the same (within `tolerance` × its peak, default 1e-5):
 * the instrument (identity, parameters, saved state) survives a save and reload. Setting the state on
 * the running instance must not fault or break its output.
 */
export function checkStateRoundTrip(def: DeviceDefinition, o: KitOptions & { readonly settle?: number; readonly tolerance?: number } = {}): KitCheck {
  return run('state.get / state.set round trip mid-render', () => {
    const note = defaultNote(def, o);
    const a = new DeviceSession(def, { params: o.params });
    a.block(512, [on(10, note, 0.8), on(200, note + 4, 0.6)]);
    for (let i = 0; i < 10; i++) a.block(512);
    a.block(512, [off(a.frame + 7, note), off(a.frame + 9, note + 4)]);
    for (let i = 0; i < 9; i++) a.block(512);
    const state = a.getState();
    if (state === undefined) return { ok: false, detail: 'no reply to state.get' };
    const saved = JSON.parse(JSON.stringify(state)) as unknown; // what a project file keeps
    const b = new DeviceSession(def, { params: o.params });
    b.setState(saved);
    const back = b.getState();
    if (canon(back) !== canon(saved)) return { ok: false, detail: 'a fresh instance given the state reports a different state' };
    // Mid-render set on the running instance.
    a.setState(saved);
    if (a.faults.length || b.faults.length) return { ok: false, detail: `fault: ${[...a.faults, ...b.faults][0]}` };
    const floor = Math.pow(10, -150 / 20);
    const need = Math.ceil((0.25 * VERIFY_RATE) / 512);
    let quiet = 0; let blocks = 0;
    const max = Math.ceil(((o.settle ?? 10) * VERIFY_RATE) / 512);
    while (quiet < need && blocks < max) {
      const x = a.block(512); b.block(512); blocks++;
      quiet = peak(x) < floor ? quiet + 1 : 0;
    }
    let maxDiff = 0; let pk = 0;
    for (let i = 0; i < 60; i++) {
      const ea: DeviceEvent[] = i === 0 ? [on(a.frame + 3, note + 2, 0.7)] : [];
      const eb: DeviceEvent[] = i === 0 ? [on(b.frame + 3, note + 2, 0.7)] : [];
      const x = a.block(512, ea); const y = b.block(512, eb);
      for (let j = 0; j < x.length; j++) { if (!Number.isFinite(x[j]!) || !Number.isFinite(y[j]!)) return { ok: false, detail: 'non-finite output after state.set' }; maxDiff = Math.max(maxDiff, Math.abs(x[j]! - y[j]!)); pk = Math.max(pk, Math.abs(x[j]!)); }
    }
    const metrics = { settled: (blocks * 512) / VERIFY_RATE };
    if (pk === 0) return { ok: false, detail: 'silent after state.set', metrics };
    const tol = (o.tolerance ?? 1e-5) * pk;
    return maxDiff <= tol ? { ok: true, metrics } : { ok: false, detail: `restored instance differs by ${toDb(maxDiff / pk).toFixed(1)} dB on a later note`, metrics };
  });
}

/** Every §17.1 check the kit automates. */
export function verifyInstrument(def: DeviceDefinition, o: KitOptions = {}): KitResult {
  const checks: KitCheck[] = [
    checkDeterminism(def, o),
    checkBlockSizes(def, o),
    checkClockOrigin(def, o),
    checkVelocityCharacter(def, o),
    checkMemory(def, o),
    checkIdleSilence(def, o),
    checkStableVariation(def, o),
    checkStability(def, o),
    checkStateRoundTrip(def, o),
  ].map(({ name, ok, detail, metrics }) => ({ name, ok, ...(detail ? { detail } : {}), ...(metrics ? { metrics } : {}) }));
  return { ok: checks.every((c) => c.ok), checks };
}
