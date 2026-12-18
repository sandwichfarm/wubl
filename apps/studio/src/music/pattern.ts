/**
 * Compact pattern notation compiled to ordinary notes: drum step grids, euclidean rhythms, chord
 * progressions (symbols or roman numerals, voiced with smooth voice leading, optionally re-triggered
 * or arpeggiated) and scale-degree melodies. Specs are plain JSON so an agent can write a bar of
 * music in one line; the output is plain `Note[]`, editable like any other clip.
 *
 * Swing note: the project's global 16th swing is applied at playback only to notes exactly on the
 * 16th grid. Swing baked in here (`swing`) moves the off-beat notes off that grid, so the two never
 * add up on the same note.
 */
import { MAX_CLIP_BARS, PPQ, TICKS_PER_BAR, type Note } from '@wubl/engine';
import { rng, subSeed } from './rng.ts';
import { chordOf, noteNumber, parseKey, PatternError, scaleDegree, voice, type Chord, type Key, type Voicing } from './theory.ts';

export interface PatternContext {
  /** The drum module's voice names, in order: voice i plays pitch 36 + i. */
  readonly voices?: readonly string[];
  /** Clip length in bars, used when the spec doesn't say. */
  readonly bars?: number;
  /** Musical length of one bar. Numeric beat values remain quarter notes. */
  readonly barTicks?: number;
  /** Tempo, needed for anything in milliseconds (strum_ms, humanise.timing_ms, flams). */
  readonly bpm?: number;
}

export interface PatternResult {
  readonly notes: Note[];
  readonly bars: number;
  readonly warnings: string[];
}

export const MAX_BARS = MAX_CLIP_BARS;
export const GRIDS = [4, 8, 12, 16, 24, 32] as const;
const DEFAULT_VEL = { accent: 1, normal: 0.8, ghost: 0.35 };
const FLAM_TICKS = 30;

/** Mutable note while compiling (ticks may be fractional until the end). */
interface Raw { tick: number; dur: number; pitch: number; vel: number }

/* ───────────────────────────── validation helpers ───────────────────────────── */

export type Obj = Record<string, unknown>;

export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

export function checkKeys(o: Obj, allowed: readonly string[], where: string): void {
  for (const k of Object.keys(o)) {
    if (!allowed.includes(k)) throw new PatternError(`Unknown field "${k}" in ${where}. Allowed fields: ${allowed.join(', ')}.`);
  }
}

export function num(v: unknown, what: string, lo: number, hi: number, int = false): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi || (int && !Number.isInteger(v))) {
    throw new PatternError(`${what} must be ${int ? 'a whole number' : 'a number'} from ${lo} to ${hi}; got ${JSON.stringify(v)}.`);
  }
  return v;
}

export function oneOf<T extends string | number>(v: unknown, what: string, allowed: readonly T[]): T {
  if (!allowed.includes(v as T)) throw new PatternError(`${what} must be one of ${allowed.map((a) => JSON.stringify(a)).join(', ')}; got ${JSON.stringify(v)}.`);
  return v as T;
}

function str(v: unknown, what: string): string {
  if (typeof v !== 'string') throw new PatternError(`${what} must be a string; got ${JSON.stringify(v)}.`);
  return v;
}

/** Milliseconds to ticks at a tempo. */
export const msToTicks = (ms: number, bpm: number): number => (ms / 1000) * (bpm / 60) * PPQ;

function needBpm(ctx: PatternContext, what: string): number {
  if (typeof ctx.bpm !== 'number' || !(ctx.bpm > 0)) throw new PatternError(`${what} is in milliseconds, so it needs the tempo: pass bpm in the context.`);
  return ctx.bpm;
}

/* ───────────────────────────── shared timing ───────────────────────────── */

/**
 * Swing offset for a tick: a note exactly on an odd subdivision (`sub` ticks: 240 for 16ths, 480 for 8ths)
 * moves later so it sits at `amount`% of its pair. 50 = straight, 66 ≈ triplet feel, 75 = dotted.
 */
export function swingDelay(amount: number, sub: number): number {
  return ((amount - 50) / 50) * sub;
}

/**
 * Euclidean rhythm by Bjorklund's algorithm: `hits` spread as evenly as possible over `steps`, first step
 * a hit (E(3,8) = x..x..x., E(5,8) = x.xx.xx.), then moved `rotate` steps later.
 */
export function euclid(hits: number, steps: number, rotate = 0): boolean[] {
  let base: boolean[];
  if (hits <= 0) base = new Array<boolean>(steps).fill(false);
  else if (hits >= steps) base = new Array<boolean>(steps).fill(true);
  else {
    let a: boolean[][] = Array.from({ length: hits }, () => [true]);
    let b: boolean[][] = Array.from({ length: steps - hits }, () => [false]);
    while (b.length > 1) {
      const m = Math.min(a.length, b.length);
      const joined = a.slice(0, m).map((x, i) => [...x, ...b[i]!]);
      const rest = a.length > m ? a.slice(m) : b.slice(m);
      a = joined;
      b = rest;
    }
    base = [...a, ...b].flat();
  }
  const out = new Array<boolean>(steps).fill(false);
  const r = ((rotate % steps) + steps) % steps;
  for (let i = 0; i < steps; i++) out[(i + r) % steps] = base[i]!;
  return out;
}

/* ───────────────────────────── step strings ───────────────────────────── */

const STEP_CHARS = 'Xxo.-_rRf?123456789';
const STEP_HELP = 'X accent, x hit, o ghost, 1–9 velocity 0.1–0.9, . or - rest, _ tie (holds the previous hit), r ratchet ×2, R ratchet ×3, f flam, ? 50% chance; spaces and | are ignored';

/** Cleans a step string and checks its characters. */
function steps(raw: string, what: string): string {
  const s = raw.replace(/[\s|]/g, '');
  for (const c of s) if (!STEP_CHARS.includes(c)) throw new PatternError(`${what} has "${c}", which isn't a step. Use ${STEP_HELP}.`);
  if (!s.length) throw new PatternError(`${what} is empty. Write one character per step: ${STEP_HELP}.`);
  return s;
}

interface Hit { tick: number; dur: number; vel: number; grace?: boolean }

/**
 * Turns a step string, repeated to `total` steps of `stepTicks`, into hits. Ties extend the last hit
 * (across repeats too). `chance` decides `?` steps.
 */
function hitsOf(s: string, total: number, stepTicks: number, vel: typeof DEFAULT_VEL, chance: () => number, flamTicks: number, warn: (w: string) => void, what: string): Hit[] {
  const out: Hit[] = [];
  let last: Hit | null = null;
  let warnedTie = false;
  for (let i = 0; i < total; i++) {
    const c = s[i % s.length]!;
    const t = i * stepTicks;
    if (c === '.' || c === '-') {
      last = null;
      continue;
    }
    if (c === '_') {
      if (last) last.dur = t + stepTicks - last.tick;
      else if (!warnedTie) {
        warn(`${what}: a _ tie has no hit before it to hold; it was ignored.`);
        warnedTie = true;
      }
      continue;
    }
    if (c === 'r' || c === 'R') {
      const n = c === 'r' ? 2 : 3;
      const sub = stepTicks / n;
      for (let k = 0; k < n; k++) out.push((last = { tick: t + k * sub, dur: sub, vel: vel.normal }));
      continue;
    }
    if (c === '?') {
      if (chance() < 0.5) out.push((last = { tick: t, dur: stepTicks, vel: vel.normal }));
      else last = null;
      continue;
    }
    if (c === 'f') {
      out.push({ tick: t - flamTicks, dur: flamTicks, vel: vel.ghost, grace: true });
      out.push((last = { tick: t, dur: stepTicks, vel: vel.normal }));
      continue;
    }
    const v = c === 'X' ? vel.accent : c === 'x' ? vel.normal : c === 'o' ? vel.ghost : Number(c) / 10;
    out.push((last = { tick: t, dur: stepTicks, vel: v }));
  }
  return out;
}

/* ───────────────────────────── drums ───────────────────────────── */

/** MIDI pitch for a drum row key: a voice name (any case), a MIDI number, or a note name. */
export function rowPitch(key: string, voices: readonly string[] | undefined): number {
  const k = key.trim();
  if (voices) {
    const i = voices.findIndex((v) => v.toLowerCase() === k.toLowerCase());
    if (i >= 0) return 36 + i;
  }
  if (/^\d+$/.test(k)) {
    const n = Number(k);
    if (n > 127) throw new PatternError(`Row "${key}": MIDI numbers go from 0 to 127.`);
    return n;
  }
  if (/^[A-G][#b♯♭]?-?\d+$/i.test(k)) return noteNumber(k);
  const list = voices?.length ? `This drum module's voices are: ${voices.join(', ')}.` : 'No drum voices are known for this track.';
  throw new PatternError(`Unknown voice "${key}". ${list} A row can also be a MIDI number (36 = first voice) or a note name like C2.`);
}

function drumVel(v: unknown): typeof DEFAULT_VEL {
  if (v === undefined) return DEFAULT_VEL;
  if (!isObj(v)) throw new PatternError('velocity for a drum pattern must be an object like { "accent": 1, "normal": 0.8, "ghost": 0.35 }.');
  checkKeys(v, ['accent', 'normal', 'ghost'], 'velocity');
  return {
    accent: v.accent === undefined ? DEFAULT_VEL.accent : num(v.accent, 'velocity.accent', 0.01, 1),
    normal: v.normal === undefined ? DEFAULT_VEL.normal : num(v.normal, 'velocity.normal', 0.01, 1),
    ghost: v.ghost === undefined ? DEFAULT_VEL.ghost : num(v.ghost, 'velocity.ghost', 0.01, 1),
  };
}

function gridOf(value: unknown, barTicks: number, fallback: number): number {
  if (value === undefined) return Math.max(1, Math.round(fallback * barTicks / TICKS_PER_BAR));
  if (barTicks !== TICKS_PER_BAR) return num(value, 'grid (steps per bar)', 1, 64, true);
  return oneOf(value, 'grid (steps per bar)', GRIDS);
}

function compileDrums(spec: Obj, ctx: PatternContext, bars: number | undefined, seed: number, warn: (w: string) => void): { raw: Raw[]; bars: number } {
  const barTicks = ctx.barTicks ?? TICKS_PER_BAR;
  const grid = gridOf(spec.grid, barTicks, 16);
  const stepTicks = barTicks / grid;
  const vel = drumVel(spec.velocity);
  const rows: { key: string; pitch: number; s: string }[] = [];
  if (spec.pattern !== undefined) {
    if (!isObj(spec.pattern)) throw new PatternError('pattern must be an object of rows, like { "KICK": "X... ..x. X... ..x.", "SNARE": "....X..." }.');
    for (const [key, row] of Object.entries(spec.pattern)) rows.push({ key, pitch: rowPitch(key, ctx.voices), s: steps(str(row, `pattern row "${key}"`), `pattern row "${key}"`) });
  }
  if (spec.euclid !== undefined) {
    if (!isObj(spec.euclid)) throw new PatternError('euclid must be an object like { "KICK": [4, 16], "RIM": [5, 16, 2] } (hits, steps, rotate).');
    for (const [key, v] of Object.entries(spec.euclid)) {
      if (!Array.isArray(v) || v.length < 2 || v.length > 3) throw new PatternError(`euclid "${key}" must be [hits, steps] or [hits, steps, rotate]; got ${JSON.stringify(v)}.`);
      const n = num(v[1], `euclid "${key}" steps`, 1, MAX_BARS * grid, true);
      const k = num(v[0], `euclid "${key}" hits`, 0, n, true);
      const r = v[2] === undefined ? 0 : num(v[2], `euclid "${key}" rotate`, -n, n, true);
      rows.push({ key, pitch: rowPitch(key, ctx.voices), s: euclid(k, n, r).map((h) => (h ? 'x' : '.')).join('') });
    }
  }
  if (!rows.length) throw new PatternError('The drum pattern has no rows. Add at least one row to pattern or euclid.');
  const longest = Math.max(...rows.map((r) => r.s.length));
  const nBars = bars ?? Math.ceil(longest / grid);
  checkBars(nBars);
  const total = nBars * grid;
  const flam = ctx.bpm ? msToTicks(15, ctx.bpm) : FLAM_TICKS;
  const raw: Raw[] = [];
  for (const r of rows) {
    if (r.s.length > total) throw new PatternError(`Row "${r.key}" has ${r.s.length} steps but ${nBars} bar(s) at grid ${grid} is ${total} steps. Shorten the row or set bars.`);
    if (total % r.s.length) warn(`Row "${r.key}" (${r.s.length} steps) doesn't divide ${total} steps evenly; its last repeat is cut short.`);
    const chance = rng(subSeed(seed, `row:${r.key}`));
    for (const h of hitsOf(r.s, total, stepTicks, vel, chance, flam, warn, `Row "${r.key}"`)) {
      // A flam grace note before the clip start has nowhere to go: it's dropped.
      if (h.tick < 0) continue;
      raw.push({ tick: h.tick, dur: h.dur, pitch: r.pitch, vel: h.vel });
    }
  }
  return { raw, bars: nBars };
}

/* ───────────────────────────── chords ───────────────────────────── */

/** Beats from `"1 bar"`, `"2 bars"`, `"2 beats"`, `"1/2 bar"`, or a number of beats. */
export function parseBeats(v: unknown, what: string, barBeats = 4): number {
  const max = MAX_BARS * Math.max(4, barBeats);
  if (typeof v === 'number') return num(v, what, 1 / 16, max);
  const s = str(v, what).trim().toLowerCase();
  const m = /^(\d+(?:\.\d+)?|\d+\/\d+)\s*(bars?|beats?|b)?$/.exec(s);
  if (!m) throw new PatternError(`${what} "${v}" must look like "1 bar", "2 bars", "2 beats", "1/2 bar", or a number of beats.`);
  const [a, b] = m[1]!.split('/');
  const n = b === undefined ? Number(a) : Number(a) / Number(b);
  const beats = m[2]?.startsWith('bar') ? n * barBeats : n;
  return num(beats, what, 1 / 16, max);
}

function arpOrder(pitches: readonly number[], mode: string, octaves: number): number[] {
  const up: number[] = [];
  for (let o = 0; o < octaves; o++) for (const p of pitches) up.push(p + 12 * o);
  if (mode === 'down') return [...up].reverse();
  if (mode === 'updown') return up.length > 1 ? [...up, ...up.slice(1, -1).reverse()] : up;
  return up;
}

function compileChords(spec: Obj, ctx: PatternContext, bars: number | undefined, seed: number, warn: (w: string) => void): { raw: Raw[]; bars: number } {
  const barTicks = ctx.barTicks ?? TICKS_PER_BAR;
  const barBeats = barTicks / PPQ;
  const key = spec.key === undefined ? undefined : parseKey(str(spec.key, 'key'));
  let chords: Chord[];
  if (spec.chords !== undefined && spec.roman !== undefined) throw new PatternError('Use chords or roman, not both.');
  if (spec.roman !== undefined) {
    if (!key) throw new PatternError('roman numerals need a key, like "key": "F# minor".');
    if (!Array.isArray(spec.roman) || !spec.roman.length) throw new PatternError('roman must be a list like ["ii7", "V7", "Imaj7"].');
    chords = spec.roman.map((r, i) => chordOf(str(r, `roman[${i}]`), key));
  } else {
    if (!Array.isArray(spec.chords) || !spec.chords.length) throw new PatternError('chords must be a list of chord symbols like ["F#m9", "Dmaj7", "Aadd9", "E6"].');
    chords = spec.chords.map((c, i) => chordOf(str(c, `chords[${i}]`)));
  }
  if (spec.duration !== undefined && spec.durations !== undefined) throw new PatternError('Use duration (same for every chord) or durations (one per chord), not both.');
  let beats: number[];
  if (spec.durations !== undefined) {
    if (!Array.isArray(spec.durations) || !spec.durations.length) throw new PatternError('durations must be a list of beats per chord, like [4, 2, 2].');
    const d = spec.durations.map((b, i) => parseBeats(b, `durations[${i}]`, barBeats));
    beats = chords.map((_, i) => d[i % d.length]!);
  } else {
    const b = spec.duration === undefined ? barBeats : parseBeats(spec.duration, 'duration', barBeats);
    beats = chords.map(() => b);
  }
  const voicing = spec.voicing === undefined ? 'close' : oneOf<Voicing>(spec.voicing, 'voicing', ['close', 'open', 'drop2', 'spread']);
  const smooth = (spec.voice_leading === undefined ? 'smooth' : oneOf(spec.voice_leading, 'voice_leading', ['smooth', 'none'])) === 'smooth';
  let register: [number, number] = [48, 76];
  if (spec.register !== undefined) {
    const r = spec.register;
    if (!Array.isArray(r) || r.length !== 2) throw new PatternError('register must be [lowest, highest] MIDI pitches, like [48, 76].');
    register = [num(r[0], 'register low', 0, 127, true), num(r[1], 'register high', 0, 127, true)];
    if (register[1] - register[0] < 12) throw new PatternError(`register [${register[0]}, ${register[1]}] must span at least an octave (12 semitones).`);
  }
  const bass = spec.bass === undefined ? false : spec.bass === true || spec.bass === false ? spec.bass : (() => { throw new PatternError('bass must be true or false.'); })();
  const vel = spec.velocity === undefined ? DEFAULT_VEL.normal : num(spec.velocity, 'velocity', 0.01, 1);
  const strumTicks = spec.strum_ms === undefined ? 0 : msToTicks(num(spec.strum_ms, 'strum_ms', 0, 500), needBpm(ctx, 'strum_ms'));
  if (spec.rhythm !== undefined && spec.arp !== undefined) throw new PatternError('Use rhythm (re-trigger the chord) or arp (play it note by note), not both.');

  // Lay the progression out, repeating it to fill the bars if they are given.
  const listTicks = beats.reduce((s, b) => s + Math.round(b * PPQ), 0);
  const nBars = bars ?? Math.ceil(listTicks / barTicks);
  checkBars(nBars);
  const end = nBars * barTicks;
  if (listTicks > end) warn(`The chords last ${listTicks / PPQ} beats but the clip is ${nBars} bar(s); chords past the end are cut.`);
  const spans: { chord: Chord; tick: number; end: number; pitches: number[] }[] = [];
  let prev: number[] | undefined;
  for (let t = 0, i = 0; t < end; i++) {
    const c = chords[i % chords.length]!;
    const len = Math.round(beats[i % beats.length]! * PPQ);
    const pitches = voice(c, { register, voicing, bass, ...(smooth && prev ? { prev } : {}) });
    if (!pitches.length) warn(`${c.symbol} has no notes that fit in register [${register.join(', ')}].`);
    spans.push({ chord: c, tick: t, end: Math.min(end, t + len), pitches });
    prev = pitches;
    t += len;
  }

  const raw: Raw[] = [];
  const strum = (tick: number, dur: number, pitches: readonly number[], v: number) => {
    const sorted = [...pitches].sort((a, b) => a - b);
    sorted.forEach((p, k) => {
      const off = Math.min(k * strumTicks, Math.max(0, dur - 1));
      raw.push({ tick: tick + off, dur: dur - off, pitch: p, vel: v });
    });
  };

  if (spec.rhythm !== undefined) {
    const s = steps(str(spec.rhythm, 'rhythm'), 'rhythm');
    if (/[rRf?]/.test(s)) throw new PatternError(`rhythm supports X x o 1–9 . - _ only (no ratchets, flams or ?).`);
    const grid = gridOf(undefined, barTicks, 16);
    const step = barTicks / grid;
    for (const h of hitsOf(s, nBars * grid, step, DEFAULT_VEL, () => 0, 0, warn, 'rhythm')) {
      const span = spans.find((sp) => h.tick >= sp.tick && h.tick < sp.end);
      if (!span) continue;
      const scale = vel / DEFAULT_VEL.normal;
      strum(h.tick, Math.min(h.dur, span.end - h.tick), span.pitches, Math.min(1, h.vel * scale));
    }
  } else if (spec.arp !== undefined) {
    const a = spec.arp;
    if (!isObj(a)) throw new PatternError('arp must be an object like { "mode": "up", "rate": 16, "octaves": 1, "gate": 0.8 }.');
    checkKeys(a, ['mode', 'rate', 'octaves', 'gate'], 'arp');
    const mode = a.mode === undefined ? 'up' : oneOf(a.mode, 'arp.mode', ['up', 'down', 'updown', 'random', 'chord']);
    const rate = a.rate === undefined ? gridOf(undefined, barTicks, 16)
      : barTicks === TICKS_PER_BAR ? oneOf(a.rate, 'arp.rate (notes per bar)', GRIDS)
      : num(a.rate, 'arp.rate (notes per bar)', 1, 64, true);
    const octaves = a.octaves === undefined ? 1 : num(a.octaves, 'arp.octaves', 1, 3, true);
    const gate = a.gate === undefined ? 0.9 : num(a.gate, 'arp.gate', 0.05, 1);
    if (strumTicks) warn('strum_ms is ignored with arp.');
    const step = barTicks / rate;
    const pick = rng(subSeed(seed, 'arp'));
    for (const sp of spans) {
      // The bass note holds under the arpeggio.
      const hasBass = bass && sp.pitches.length > 1;
      const upper = hasBass ? sp.pitches.slice(1) : sp.pitches;
      if (hasBass) raw.push({ tick: sp.tick, dur: sp.end - sp.tick, pitch: sp.pitches[0]!, vel });
      const order = arpOrder(upper, mode, octaves).filter((p) => p <= 127);
      if (!order.length) continue;
      for (let t = sp.tick, k = 0; t < sp.end; t += step, k++) {
        const dur = Math.max(1, Math.min(step * gate, sp.end - t));
        if (mode === 'chord') for (const p of upper) raw.push({ tick: t, dur, pitch: p, vel });
        else raw.push({ tick: t, dur, pitch: mode === 'random' ? order[Math.floor(pick() * order.length)]! : order[k % order.length]!, vel });
      }
    }
  } else {
    for (const sp of spans) strum(sp.tick, sp.end - sp.tick, sp.pitches, vel);
  }
  return { raw, bars: nBars };
}

/* ───────────────────────────── melody ───────────────────────────── */

/** One melody token: a pitch, a rest, or a hold. */
type Tok = { kind: 'rest' } | { kind: 'hold' } | { kind: 'note'; pitch: number; vel: number | null };

function melodyToken(t: string, key: Key | undefined, octave: number, namesOnly: boolean): Tok {
  if (t === '.') return { kind: 'rest' };
  if (t === '-' || t === '_') return { kind: 'hold' };
  const m = /^(.*?)(!|\?)?$/.exec(t)!;
  const body = m[1]!;
  const vel = m[2] === '!' ? DEFAULT_VEL.accent : m[2] === '?' ? DEFAULT_VEL.ghost : null;
  if (/^[A-G]/.test(body)) return { kind: 'note', pitch: noteNumber(body), vel };
  if (namesOnly) throw new PatternError(`notes token "${t}" must be a note name like A4 or F#3 (capital letter), . for a rest or - to hold.`);
  const d = /^([b#♭♯]*)(-?\d+)('*)(,*)$/.exec(body);
  if (!d) throw new PatternError(`melody token "${t}" must be a scale degree (1–7, with b/# before it and ' or , after it for octave up/down), a note name like A4, . for a rest or - to hold; add ! for an accent or ? for a ghost note.`);
  if (!key) throw new PatternError(`Scale degrees like "${t}" need a key, e.g. "key": "D minor". Or write note names like A4.`);
  const pitch = scaleDegree(key, `${d[1]}${d[2]}`, octave) + 12 * d[3]!.length - 12 * d[4]!.length;
  return { kind: 'note', pitch, vel };
}

function compileMelody(spec: Obj, ctx: PatternContext, bars: number | undefined, warn: (w: string) => void): { raw: Raw[]; bars: number } {
  const barTicks = ctx.barTicks ?? TICKS_PER_BAR;
  if (spec.melody !== undefined && spec.notes !== undefined) throw new PatternError('Use melody (scale degrees or note names) or notes (note names), not both.');
  const namesOnly = spec.melody === undefined;
  const text = str(namesOnly ? spec.notes : spec.melody, namesOnly ? 'notes' : 'melody');
  const key = spec.key === undefined ? undefined : parseKey(str(spec.key, 'key'));
  const octave = spec.octave === undefined ? 4 : num(spec.octave, 'octave', -1, 9, true);
  const grid = gridOf(spec.grid, barTicks, 8);
  const vel = spec.velocity === undefined ? DEFAULT_VEL.normal : num(spec.velocity, 'velocity', 0.01, 1);
  const toks = text.split(/[\s|]+/).filter(Boolean).map((t) => melodyToken(t, key, octave, namesOnly));
  if (!toks.length) throw new PatternError(`${namesOnly ? 'notes' : 'melody'} is empty. Write one token per step, like "1 2 3 5 | 6 - 5 3".`);
  const nBars = bars ?? Math.ceil(toks.length / grid);
  checkBars(nBars);
  const total = nBars * grid;
  if (toks.length > total) throw new PatternError(`The melody has ${toks.length} steps but ${nBars} bar(s) at grid ${grid} is ${total} steps. Shorten it, set bars, or use a finer grid.`);
  if (total % toks.length) warn(`The melody (${toks.length} steps) doesn't divide ${total} steps evenly; its last repeat is cut short.`);
  const step = barTicks / grid;
  const raw: Raw[] = [];
  let last: Raw | null = null;
  for (let i = 0; i < total; i++) {
    const t = toks[i % toks.length]!;
    if (t.kind === 'rest') last = null;
    else if (t.kind === 'hold') {
      if (last) last.dur += step;
    } else {
      if (t.pitch < 0 || t.pitch > 127) throw new PatternError(`A melody note lands on MIDI ${t.pitch}, outside 0–127. Change octave or the ' and , marks.`);
      raw.push((last = { tick: i * step, dur: step, pitch: t.pitch, vel: t.vel ?? vel }));
    }
  }
  return { raw, bars: nBars };
}

/* ───────────────────────────── the compiler ───────────────────────────── */

function checkBars(n: number): void {
  if (!Number.isInteger(n) || n < 1 || n > MAX_BARS) throw new PatternError(`A pattern is 1 to ${MAX_BARS} bars; this one would be ${n}. Split it into several clips.`);
}

const COMMON = ['bars', 'swing', 'humanise', 'probability', 'seed', 'transpose', 'velocity_curve'] as const;
const KIND_KEYS = {
  drums: ['grid', 'pattern', 'euclid', 'velocity'],
  chords: ['chords', 'roman', 'key', 'duration', 'durations', 'voicing', 'voice_leading', 'register', 'bass', 'strum_ms', 'velocity', 'rhythm', 'arp'],
  melody: ['melody', 'notes', 'key', 'octave', 'grid', 'velocity'],
} as const;

/**
 * Compiles a pattern spec to notes. The kind is chosen by its fields: `pattern`/`euclid` (drums),
 * `chords`/`roman` (a progression), `melody`/`notes` (a line). See the module comment for the grammar.
 * Notes come back sorted by tick then pitch, inside the clip, with integer ticks and dur ≥ 1.
 */
export function compilePattern(spec: unknown, ctx: PatternContext = {}): PatternResult {
  if (!isObj(spec)) throw new PatternError('A pattern spec must be a JSON object with one of: pattern/euclid (drums), chords/roman (chords), melody/notes (melody).');
  const kinds = (['drums', 'chords', 'melody'] as const).filter((k) =>
    k === 'drums' ? spec.pattern !== undefined || spec.euclid !== undefined : k === 'chords' ? spec.chords !== undefined || spec.roman !== undefined : spec.melody !== undefined || spec.notes !== undefined,
  );
  if (kinds.length === 0) throw new PatternError('The spec needs one of: pattern or euclid (drums), chords or roman (a chord progression), melody or notes (a melody).');
  if (kinds.length > 1) throw new PatternError(`The spec mixes ${kinds.join(' and ')}; one spec makes one kind of part. Compile them separately.`);
  const kind = kinds[0]!;
  checkKeys(spec, [...KIND_KEYS[kind], ...COMMON], `a ${kind} spec`);

  const warnings: string[] = [];
  const warn = (w: string) => warnings.push(w);
  const seed = spec.seed === undefined ? 1 : num(spec.seed, 'seed', -2147483648, 4294967295, true);
  const bars = spec.bars !== undefined ? num(spec.bars, 'bars', 1, MAX_BARS, true) : ctx.bars !== undefined ? num(ctx.bars, 'context bars', 1, MAX_BARS, true) : undefined;

  const { raw, bars: nBars } = kind === 'drums' ? compileDrums(spec, ctx, bars, seed, warn) : kind === 'chords' ? compileChords(spec, ctx, bars, seed, warn) : compileMelody(spec, ctx, bars, warn);
  const barTicks = ctx.barTicks ?? TICKS_PER_BAR;
  const length = nBars * barTicks;
  let notes = raw;

  if (spec.probability !== undefined) {
    const p = num(spec.probability, 'probability', 0, 1);
    const r = rng(subSeed(seed, 'probability'));
    notes = notes.filter(() => r() < p);
  }
  if (spec.swing !== undefined) {
    const amount = num(spec.swing, 'swing (percent: 50 straight, 66 triplet feel)', 50, 75);
    const grid = kind === 'melody' ? (spec.grid ?? 8) : kind === 'drums' ? (spec.grid ?? 16) : 16;
    const sub = grid === 8 ? TICKS_PER_BAR / 8 : TICKS_PER_BAR / 16;
    const d = swingDelay(amount, sub);
    for (const n of notes) if (n.tick % (2 * sub) === sub) n.tick += d;
  }
  if (spec.humanise !== undefined) {
    const h = spec.humanise;
    if (!isObj(h)) throw new PatternError('humanise must be an object like { "timing_ms": 8, "velocity": 0.1, "seed": 3 }.');
    checkKeys(h, ['timing_ms', 'velocity', 'seed'], 'humanise');
    const ms = h.timing_ms === undefined ? 0 : num(h.timing_ms, 'humanise.timing_ms', 0, 100);
    const amt = h.velocity === undefined ? 0 : num(h.velocity, 'humanise.velocity', 0, 1);
    const hs = h.seed === undefined ? subSeed(seed, 'humanise') : num(h.seed, 'humanise.seed', -2147483648, 4294967295, true);
    const ticks = ms ? msToTicks(ms, needBpm(ctx, 'humanise.timing_ms')) : 0;
    const r = rng(hs);
    for (const n of notes) {
      n.tick += (r() * 2 - 1) * ticks;
      n.vel *= 1 + (r() * 2 - 1) * amt;
    }
  }
  if (spec.velocity_curve !== undefined) {
    const c = spec.velocity_curve;
    if (!Array.isArray(c) || !c.length) throw new PatternError('velocity_curve must be a list of multipliers spread evenly over a bar, like [1, 0.7, 0.85, 0.7] (one per beat).');
    const mult = c.map((v, i) => num(v, `velocity_curve[${i}]`, 0, 2));
    for (const n of notes) {
      const pos = (((n.tick % barTicks) + barTicks) % barTicks) / barTicks;
      n.vel *= mult[Math.min(mult.length - 1, Math.floor(pos * mult.length))]!;
    }
  }
  if (spec.transpose !== undefined) {
    const t = num(spec.transpose, 'transpose (semitones)', -48, 48, true);
    for (const n of notes) n.pitch += t;
  }

  // Clamp into the clip and to valid values; merge exact duplicates (same tick and pitch), keeping the louder.
  let dropped = 0;
  let outOfRange = 0;
  const byKey = new Map<string, Note>();
  for (const n of notes) {
    const tick = Math.max(0, Math.round(n.tick));
    if (tick >= length) {
      dropped++;
      continue;
    }
    if (n.pitch < 0 || n.pitch > 127) {
      outOfRange++;
      continue;
    }
    const dur = Math.max(1, Math.min(Math.round(n.dur), length - tick));
    const vel = Math.round(Math.min(1, Math.max(0.01, n.vel)) * 1000) / 1000;
    const k = `${tick}:${n.pitch}`;
    const prev = byKey.get(k);
    if (!prev || vel > prev.vel || (vel === prev.vel && dur > prev.dur)) byKey.set(k, { tick, dur, pitch: n.pitch, vel });
  }
  if (dropped) warn(`${dropped} note(s) fell past the end of the clip and were dropped.`);
  if (outOfRange) warn(`${outOfRange} note(s) were outside MIDI 0–127 after transposing and were dropped.`);
  const out = [...byKey.values()].sort((a, b) => a.tick - b.tick || a.pitch - b.pitch);
  return { notes: out, bars: nBars, warnings };
}
