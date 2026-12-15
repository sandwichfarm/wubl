/**
 * Selections and nondestructive edits over a clip's notes, so an agent can say "every second hi-hat
 * 25% softer" or "re-voice these chords smoothly" instead of rewriting every note. Ops run in order on
 * the selected notes only; every other note comes back as the very same object. Random choices are
 * seeded, so the same request gives the same notes.
 */
import { PPQ, TICKS_PER_BAR, type Note } from '@wubl/engine';
import { quantiseNotes } from '../quantise.ts';
import { checkKeys, isObj, msToTicks, num, oneOf, rowPitch, swingDelay, type Obj } from './pattern.ts';
import { rng, subSeed } from './rng.ts';
import { mod12, noteNumber, parseKey, PatternError, placePitchClasses, snapToKey, stepInKey, type Key } from './theory.ts';

const STEP = TICKS_PER_BAR / 16;

export interface Selection {
  /** MIDI number(s), note name(s) like "C#4", or drum voice name(s). */
  readonly pitch?: number | string | readonly (number | string)[];
  readonly pitch_range?: readonly [number, number];
  /** 1-based bars, inclusive. */
  readonly bars?: readonly [number, number];
  /** Beat within the bar, 1-based (2.5 = the "and" of 2): from ≤ beat, and beat < to + 1 for a whole `to` (all of that beat) or beat ≤ to for a fractional one. */
  readonly beats?: readonly [number, number];
  /** 1-based 16th steps within the bar (the nearest 16th to the note's start). */
  readonly step_of_bar?: readonly number[];
  /** Not on a quarter-note beat. */
  readonly offbeat?: boolean;
  /** On a quarter-note beat. */
  readonly downbeat?: boolean;
  /** Every n-th of the notes matched so far, in time order; `offset` (1-based, default n) is the first one. */
  readonly every?: number;
  readonly offset?: number;
  readonly velocity_range?: readonly [number, number];
  /** Highest / lowest note of each group starting at the same tick. */
  readonly top_note?: boolean;
  readonly bottom_note?: boolean;
  /** Keep each matched note with this probability (seeded). */
  readonly chance?: number;
  readonly seed?: number;
}

export interface SelectContext {
  readonly voices?: readonly string[];
  readonly seed?: number;
}

export interface TransformContext extends SelectContext {
  readonly bpm: number;
  /** The clip's length: notes are kept inside it. */
  readonly lengthTicks: number;
}

export type Op = { readonly op: string } & Readonly<Record<string, unknown>>;

export interface TransformSpec {
  readonly select?: Selection;
  readonly ops: readonly Op[];
}

export interface TransformResult {
  readonly notes: Note[];
  /** Notes edited, added or removed. */
  readonly changed: number;
  readonly summary: string;
}

const SELECT_KEYS = ['pitch', 'pitch_range', 'bars', 'beats', 'step_of_bar', 'offbeat', 'downbeat', 'every', 'offset', 'velocity_range', 'top_note', 'bottom_note', 'chance', 'seed'];

const byTime = (a: Note, b: Note) => a.tick - b.tick || a.pitch - b.pitch;

function pair(v: unknown, what: string, lo: number, hi: number): [number, number] {
  if (!Array.isArray(v) || v.length !== 2) throw new PatternError(`${what} must be [from, to]; got ${JSON.stringify(v)}.`);
  const a = num(v[0], `${what} from`, lo, hi);
  const b = num(v[1], `${what} to`, lo, hi);
  if (a > b) throw new PatternError(`${what} must have from ≤ to; got [${a}, ${b}].`);
  return [a, b];
}

function bool(v: unknown, what: string): boolean {
  if (typeof v !== 'boolean') throw new PatternError(`${what} must be true or false.`);
  return v;
}

function pitchOf(v: unknown, voices: readonly string[] | undefined): number {
  if (typeof v === 'number') return num(v, 'pitch', 0, 127, true);
  if (typeof v !== 'string') throw new PatternError(`pitch must be a MIDI number, a note name like "C#4" or a drum voice name; got ${JSON.stringify(v)}.`);
  return rowPitch(v, voices);
}

/** Distance in ticks from the nearest multiple of `grid`. */
const offGrid = (tick: number, grid: number) => Math.abs(tick - Math.round(tick / grid) * grid);

/**
 * Which notes a selection matches, as a mask aligned with `notes`. Criteria combine with AND;
 * `every` counts among the notes matched by the others (in time order), and `chance` comes last.
 * No selection matches every note.
 */
export function selectNotes(notes: readonly Note[], sel: Selection | undefined, ctx: SelectContext = {}): boolean[] {
  if (sel === undefined) return notes.map(() => true);
  if (!isObj(sel)) throw new PatternError('select must be an object, like { "pitch": "CH", "every": 2 }.');
  const s = sel as Obj;
  checkKeys(s, SELECT_KEYS, 'select');
  const tests: ((n: Note) => boolean)[] = [];
  if (s.pitch !== undefined) {
    const set = new Set((Array.isArray(s.pitch) ? s.pitch : [s.pitch]).map((p) => pitchOf(p, ctx.voices)));
    tests.push((n) => set.has(n.pitch));
  }
  if (s.pitch_range !== undefined) {
    const [lo, hi] = pair(s.pitch_range, 'pitch_range', 0, 127);
    tests.push((n) => n.pitch >= lo && n.pitch <= hi);
  }
  if (s.bars !== undefined) {
    const [a, b] = pair(s.bars, 'bars', 1, 1000);
    tests.push((n) => {
      const bar = Math.floor(n.tick / TICKS_PER_BAR) + 1;
      return bar >= a && bar <= b;
    });
  }
  if (s.beats !== undefined) {
    const [a, b] = pair(s.beats, 'beats', 1, 4.999);
    tests.push((n) => {
      const beat = (n.tick % TICKS_PER_BAR) / PPQ + 1;
      return beat >= a - 1e-9 && (Number.isInteger(b) ? beat < b + 1 : beat <= b + 1e-9);
    });
  }
  if (s.step_of_bar !== undefined) {
    if (!Array.isArray(s.step_of_bar) || !s.step_of_bar.length) throw new PatternError('step_of_bar must be a list of 16th steps 1–16, like [3, 7, 11, 15].');
    const set = new Set(s.step_of_bar.map((v, i) => num(v, `step_of_bar[${i}]`, 1, 16, true)));
    tests.push((n) => set.has((Math.round((n.tick % TICKS_PER_BAR) / STEP) % 16) + 1));
  }
  // A 64th either side of the beat still counts as on it.
  const tol = PPQ / 16;
  if (s.offbeat !== undefined) {
    const want = bool(s.offbeat, 'offbeat');
    tests.push((n) => (offGrid(n.tick, PPQ) > tol) === want);
  }
  if (s.downbeat !== undefined) {
    const want = bool(s.downbeat, 'downbeat');
    tests.push((n) => (offGrid(n.tick, PPQ) <= tol) === want);
  }
  if (s.velocity_range !== undefined) {
    const [lo, hi] = pair(s.velocity_range, 'velocity_range', 0, 1);
    tests.push((n) => n.vel >= lo && n.vel <= hi);
  }
  if (s.top_note !== undefined || s.bottom_note !== undefined) {
    const top = s.top_note === undefined ? false : bool(s.top_note, 'top_note');
    const bottom = s.bottom_note === undefined ? false : bool(s.bottom_note, 'bottom_note');
    const hi = new Map<number, number>();
    const lo = new Map<number, number>();
    for (const n of notes) {
      hi.set(n.tick, Math.max(hi.get(n.tick) ?? -1, n.pitch));
      lo.set(n.tick, Math.min(lo.get(n.tick) ?? 128, n.pitch));
    }
    if (top) tests.push((n) => hi.get(n.tick) === n.pitch);
    if (bottom) tests.push((n) => lo.get(n.tick) === n.pitch);
  }
  const mask = notes.map((n) => tests.every((t) => t(n)));
  if (s.every !== undefined) {
    const every = num(s.every, 'every', 1, 1000, true);
    const offset = s.offset === undefined ? every : num(s.offset, 'offset', 1, 1000, true);
    const order = notes.map((n, i) => ({ n, i })).filter((x) => mask[x.i]).sort((a, b) => byTime(a.n, b.n) || a.i - b.i);
    order.forEach((x, k) => {
      const pos = k + 1;
      mask[x.i] = pos >= offset && (pos - offset) % every === 0;
    });
  } else if (s.offset !== undefined) throw new PatternError('offset only works with every, like { "every": 2, "offset": 1 }.');
  if (s.chance !== undefined) {
    const p = num(s.chance, 'chance', 0, 1);
    const seed = s.seed === undefined ? (ctx.seed ?? 1) : num(s.seed, 'seed', -2147483648, 4294967295, true);
    const r = rng(subSeed(seed, 'select'));
    const order = notes.map((n, i) => ({ n, i })).sort((a, b) => byTime(a.n, b.n) || a.i - b.i);
    for (const x of order) if (mask[x.i] && !(r() < p)) mask[x.i] = false;
  }
  return mask;
}

/* ───────────────────────────── ops ───────────────────────────── */

/** A working note: its current value and which input note it came from (-1 = created). */
interface Item { n: Note; origin: number }

interface OpEnv {
  readonly ctx: TransformContext;
  /** All notes not in the selection (read-only context, e.g. for legato). */
  readonly others: readonly Item[];
  readonly seed: number;
}

const set = (n: Note, patch: Partial<Note>): Note => ({ ...n, ...patch });
const clampVel = (v: number) => Math.min(1, Math.max(0.01, v));
const sign = (v: number) => (v >= 0 ? `+${round(v)}` : `${round(v)}`);
const round = (v: number) => Math.round(v * 1000) / 1000;

function keyArg(v: unknown, what: string): Key {
  if (typeof v !== 'string') throw new PatternError(`${what} must be a key like "D minor" or "F# major".`);
  return parseKey(v);
}

function seedArg(o: Obj, env: OpEnv, label: string): number {
  return o.seed === undefined ? subSeed(env.seed, label) : num(o.seed, 'seed', -2147483648, 4294967295, true);
}

/** Groups notes by identical start tick, in time order. */
function groups(items: readonly Item[]): Item[][] {
  const m = new Map<number, Item[]>();
  for (const it of items) {
    const g = m.get(it.n.tick);
    if (g) g.push(it);
    else m.set(it.n.tick, [it]);
  }
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([, g]) => g.sort((a, b) => a.n.pitch - b.n.pitch));
}

/** Folds a pitch into 0–127 by octaves. */
const fold = (p: number) => {
  let q = p;
  while (q < 0) q += 12;
  while (q > 127) q -= 12;
  return q;
};

type OpFn = (o: Obj, sel: Item[], env: OpEnv) => { items: Item[]; label: string };

const OPS: Readonly<Record<string, { keys: readonly string[]; run: OpFn }>> = {
  velocity: {
    keys: ['set', 'multiply', 'add', 'min', 'max'],
    run(o, sel) {
      const setV = o.set === undefined ? undefined : num(o.set, 'velocity.set', 0.01, 1);
      const mul = o.multiply === undefined ? 1 : num(o.multiply, 'velocity.multiply', 0, 4);
      const add = o.add === undefined ? 0 : num(o.add, 'velocity.add', -1, 1);
      const lo = o.min === undefined ? 0.01 : num(o.min, 'velocity.min', 0.01, 1);
      const hi = o.max === undefined ? 1 : num(o.max, 'velocity.max', 0.01, 1);
      if (setV === undefined && o.multiply === undefined && o.add === undefined && o.min === undefined && o.max === undefined) throw new PatternError('velocity needs at least one of set, multiply, add, min, max.');
      const items = sel.map((it) => ({ ...it, n: set(it.n, { vel: clampVel(Math.min(hi, Math.max(lo, (setV ?? it.n.vel) * mul + add))) }) }));
      const parts = [setV !== undefined ? `=${setV}` : '', o.multiply !== undefined ? `×${mul}` : '', o.add !== undefined ? sign(add) : '', o.min !== undefined ? `min ${lo}` : '', o.max !== undefined ? `max ${hi}` : ''].filter(Boolean);
      return { items, label: `velocity ${parts.join(' ')}` };
    },
  },
  shift: {
    keys: ['beats', 'ms', 'ticks'],
    run(o, sel, env) {
      const beats = o.beats === undefined ? 0 : num(o.beats, 'shift.beats', -64, 64);
      const ms = o.ms === undefined ? 0 : num(o.ms, 'shift.ms', -10000, 10000);
      const ticks = o.ticks === undefined ? 0 : num(o.ticks, 'shift.ticks', -61440, 61440, true);
      const d = Math.round(beats * PPQ + msToTicks(ms, env.ctx.bpm) + ticks);
      const label = [o.beats !== undefined ? `${sign(beats)} beats` : '', o.ms !== undefined ? `${sign(ms)} ms` : '', o.ticks !== undefined ? `${sign(ticks)} ticks` : ''].filter(Boolean).join(' ') || '0';
      return { items: sel.map((it) => ({ ...it, n: set(it.n, { tick: it.n.tick + d }) })), label: `shift ${label}` };
    },
  },
  length: {
    keys: ['multiply', 'set_beats', 'legato'],
    run(o, sel, env) {
      const mul = o.multiply === undefined ? 1 : num(o.multiply, 'length.multiply', 0.01, 16);
      const setB = o.set_beats === undefined ? undefined : num(o.set_beats, 'length.set_beats', 1 / 64, 64);
      const legato = o.legato === undefined ? false : o.legato === true || o.legato === 'any' ? 'any' : o.legato === 'pitch' ? 'pitch' : o.legato === false ? false : (() => { throw new PatternError('length.legato must be true (to the next note of any pitch) or "pitch" (to the next note of the same pitch).'); })();
      const all = [...sel, ...env.others].map((x) => x.n);
      const items = sel.map((it) => {
        let dur = setB !== undefined ? setB * PPQ : it.n.dur * mul;
        if (legato) {
          let next = Infinity;
          for (const m of all) if (m.tick > it.n.tick && m.tick < next && (legato === 'any' || m.pitch === it.n.pitch)) next = m.tick;
          if (next < Infinity) dur = next - it.n.tick;
        }
        return { ...it, n: set(it.n, { dur: Math.max(1, Math.round(dur)) }) };
      });
      const label = [setB !== undefined ? `= ${setB} beats` : '', o.multiply !== undefined ? `×${mul}` : '', legato ? `legato${legato === 'pitch' ? ' (same pitch)' : ''}` : ''].filter(Boolean).join(' ');
      return { items, label: `length ${label}` };
    },
  },
  transpose: {
    keys: ['semitones', 'octaves', 'scale_steps', 'key'],
    run(o, sel) {
      const semis = (o.semitones === undefined ? 0 : num(o.semitones, 'transpose.semitones', -48, 48, true)) + 12 * (o.octaves === undefined ? 0 : num(o.octaves, 'transpose.octaves', -4, 4, true));
      const steps = o.scale_steps === undefined ? 0 : num(o.scale_steps, 'transpose.scale_steps', -28, 28, true);
      if (steps && o.key === undefined) throw new PatternError('transpose.scale_steps moves along a scale, so it needs a key, like "key": "D minor".');
      const key = o.key === undefined ? undefined : keyArg(o.key, 'transpose.key');
      const items = sel.map((it) => {
        let p = it.n.pitch;
        if (steps && key) p = stepInKey(p, key, steps);
        return { ...it, n: set(it.n, { pitch: fold(p + semis) }) };
      });
      const label = [semis ? `${sign(semis)} st` : '', steps ? `${sign(steps)} scale steps` : ''].filter(Boolean).join(' ') || '0';
      return { items, label: `transpose ${label}` };
    },
  },
  fit_scale: {
    keys: ['key', 'mode'],
    run(o, sel) {
      const key = keyArg(o.key, 'fit_scale.key');
      const mode = o.mode === undefined ? 'nearest' : oneOf(o.mode, 'fit_scale.mode', ['nearest', 'up', 'down']);
      return { items: sel.map((it) => ({ ...it, n: set(it.n, { pitch: fold(snapToKey(it.n.pitch, key, mode)) }) })), label: `fit to ${o.key as string}` };
    },
  },
  quantise: {
    keys: ['grid', 'triplet', 'strength'],
    run(o, sel, env) {
      const grid = oneOf(o.grid ?? 16, 'quantise.grid', [4, 8, 16, 32]);
      const triplet = o.triplet === undefined ? false : bool(o.triplet, 'quantise.triplet');
      const strength = o.strength === undefined ? 1 : num(o.strength, 'quantise.strength', 0, 1);
      const out = quantiseNotes(sel.map((it) => it.n), env.ctx.lengthTicks, { grid: TICKS_PER_BAR / grid, triplet, strength });
      return { items: sel.map((it, i) => ({ ...it, n: out[i]! })), label: `quantise 1/${grid}${triplet ? 'T' : ''}${strength < 1 ? ` ${Math.round(strength * 100)}%` : ''}` };
    },
  },
  humanise: {
    keys: ['timing_ms', 'velocity', 'seed'],
    run(o, sel, env) {
      const ms = o.timing_ms === undefined ? 0 : num(o.timing_ms, 'humanise.timing_ms', 0, 100);
      const amt = o.velocity === undefined ? 0 : num(o.velocity, 'humanise.velocity', 0, 1);
      const r = rng(seedArg(o, env, 'humanise'));
      const t = msToTicks(ms, env.ctx.bpm);
      const items = [...sel].sort((a, b) => byTime(a.n, b.n)).map((it) => ({ ...it, n: set(it.n, { tick: Math.round(it.n.tick + (r() * 2 - 1) * t), vel: clampVel(it.n.vel * (1 + (r() * 2 - 1) * amt)) }) }));
      return { items, label: `humanise ±${ms} ms ±${Math.round(amt * 100)}% vel` };
    },
  },
  swing: {
    keys: ['amount', 'grid'],
    run(o, sel) {
      const amount = num(o.amount, 'swing.amount (percent: 50 straight, 66 triplet feel)', 50, 75);
      const grid = o.grid === undefined ? 16 : oneOf(o.grid, 'swing.grid', [16, 8]);
      const sub = TICKS_PER_BAR / grid;
      const d = swingDelay(amount, sub);
      const items = sel.map((it) => {
        const k = Math.round(it.n.tick / sub);
        // Only notes close to an odd 16th (or 8th); swinging again sets the same position, it doesn't add up.
        if (k % 2 === 0 || Math.abs(it.n.tick - k * sub) > sub / 3) return it;
        return { ...it, n: set(it.n, { tick: Math.round(k * sub + d) }) };
      });
      return { items, label: `swing ${amount}% (1/${grid})` };
    },
  },
  invert: {
    keys: ['axis'],
    run(o, sel, env) {
      void env;
      if (!sel.length) return { items: sel, label: 'invert' };
      const first = [...sel].sort((a, b) => byTime(a.n, b.n))[0]!.n.pitch;
      const axis = o.axis === undefined ? first : typeof o.axis === 'string' ? noteNumber(o.axis) : num(o.axis, 'invert.axis', 0, 127);
      return { items: sel.map((it) => ({ ...it, n: set(it.n, { pitch: fold(Math.round(2 * axis - it.n.pitch)) }) })), label: `invert around ${axis}` };
    },
  },
  retrograde: {
    keys: [],
    run(_o, sel) {
      if (!sel.length) return { items: sel, label: 'retrograde' };
      const start = Math.min(...sel.map((it) => it.n.tick));
      const end = Math.max(...sel.map((it) => it.n.tick + it.n.dur));
      return { items: sel.map((it) => ({ ...it, n: set(it.n, { tick: start + end - (it.n.tick + it.n.dur) }) })), label: 'retrograde' };
    },
  },
  strum: {
    keys: ['ms', 'direction'],
    run(o, sel, env) {
      const ms = num(o.ms, 'strum.ms', 0, 500);
      const dir = o.direction === undefined ? 'up' : oneOf(o.direction, 'strum.direction', ['up', 'down', 'alternate']);
      const step = msToTicks(ms, env.ctx.bpm);
      const out: Item[] = [];
      groups(sel).forEach((g, gi) => {
        const down = dir === 'down' || (dir === 'alternate' && gi % 2 === 1);
        const order = down ? [...g].reverse() : g;
        order.forEach((it, k) => {
          const off = Math.min(Math.round(k * step), Math.max(0, it.n.dur - 1));
          out.push(off ? { ...it, n: set(it.n, { tick: it.n.tick + off, dur: it.n.dur - off }) } : it);
        });
      });
      return { items: out, label: `strum ${ms} ms ${dir}` };
    },
  },
  thin: {
    keys: ['keep', 'protect_accents', 'seed'],
    run(o, sel, env) {
      const keep = num(o.keep, 'thin.keep (fraction of notes to keep)', 0, 1);
      const protect = o.protect_accents === undefined ? false : bool(o.protect_accents, 'thin.protect_accents');
      const r = rng(seedArg(o, env, 'thin'));
      const weight = (t: number) => {
        const p = Math.round((t % TICKS_PER_BAR) / (STEP / 2)) * (STEP / 2);
        return p % TICKS_PER_BAR === 0 ? 5 : p % (TICKS_PER_BAR / 2) === 0 ? 4 : p % PPQ === 0 ? 3 : p % (PPQ / 2) === 0 ? 2 : p % STEP === 0 ? 1 : 0;
      };
      const ranked = sel
        .map((it) => ({ it, prot: protect && it.n.vel >= 0.85, w: weight(it.n.tick), r: r() }))
        .sort((a, b) => Number(b.prot) - Number(a.prot) || b.w - a.w || b.it.n.vel - a.it.n.vel || a.r - b.r);
      const k = Math.max(ranked.filter((x) => x.prot).length, Math.round(keep * sel.length));
      return { items: ranked.slice(0, k).map((x) => x.it), label: `thin to ${Math.round(keep * 100)}%${protect ? ' (accents kept)' : ''}` };
    },
  },
  ratchet: {
    keys: ['count'],
    run(o, sel) {
      const count = num(o.count, 'ratchet.count', 2, 4, true);
      const out: Item[] = [];
      for (const it of sel) {
        const d = it.n.dur / count;
        for (let k = 0; k < count; k++) {
          const tick = Math.round(it.n.tick + k * d);
          const end = Math.round(it.n.tick + (k + 1) * d);
          out.push({ origin: k === 0 ? it.origin : -1, n: set(it.n, { tick, dur: Math.max(1, end - tick) }) });
        }
      }
      return { items: out, label: `ratchet ×${count}` };
    },
  },
  delete: {
    keys: [],
    run: () => ({ items: [], label: 'delete' }),
  },
  duplicate: {
    keys: ['beats'],
    run(o, sel, env) {
      const beats = num(o.beats, 'duplicate.beats', -64, 64);
      const d = Math.round(beats * PPQ);
      const copies = sel.filter((it) => it.n.tick + d >= 0 && it.n.tick + d < env.ctx.lengthTicks).map((it) => ({ origin: -1, n: set(it.n, { tick: it.n.tick + d }) }));
      return { items: [...sel, ...copies], label: `duplicate ${sign(beats)} beats` };
    },
  },
  variation: {
    keys: ['amount', 'seed', 'keep_rhythm', 'scale'],
    run(o, sel, env) {
      const amount = num(o.amount, 'variation.amount', 0, 1);
      const keepRhythm = o.keep_rhythm === undefined ? false : bool(o.keep_rhythm, 'variation.keep_rhythm');
      const key = o.scale === undefined ? undefined : keyArg(o.scale, 'variation.scale');
      const r = rng(seedArg(o, env, 'variation'));
      const sorted = [...sel].sort((a, b) => byTime(a.n, b.n));
      // Without a scale, pitches move among the pitches the selection already uses.
      const pool = [...new Set(sorted.map((it) => it.n.pitch))].sort((a, b) => a - b);
      const move = (p: number, steps: number): number => {
        if (key) return fold(stepInKey(p, key, steps));
        const i = pool.indexOf(p);
        return i < 0 ? p : pool[Math.max(0, Math.min(pool.length - 1, i + steps))]!;
      };
      const out: Item[] = [];
      const items = sorted.map((it) => ({ ...it }));
      for (let i = 0; i < items.length; i++) {
        const it = items[i]!;
        if (!(r() < amount)) {
          out.push(it);
          continue;
        }
        const roll = r();
        const steps = (r() < 0.5 ? -1 : 1) * (r() < 0.7 ? 1 : 2);
        if (roll < 0.5 || (keepRhythm && roll >= 0.7)) out.push({ ...it, n: set(it.n, { pitch: move(it.n.pitch, steps) }) });
        else if (roll < 0.7) {
          const next = items[i + 1];
          if (next && next.n.pitch !== it.n.pitch) {
            const p = it.n.pitch;
            it.n = set(it.n, { pitch: next.n.pitch });
            next.n = set(next.n, { pitch: p });
          }
          out.push(it);
        } else if (it.n.vel < 0.85 && r() < 0.5) {
          // dropped
        } else {
          out.push(it);
          const gap = Math.min(STEP, Math.max(1, Math.round(it.n.dur / 2)));
          if (it.n.tick + gap < env.ctx.lengthTicks) out.push({ origin: -1, n: set(it.n, { tick: it.n.tick + gap, dur: gap, vel: clampVel(Math.min(0.35, it.n.vel * 0.5)) }) });
        }
      }
      return { items: out, label: `variation ${Math.round(amount * 100)}%` };
    },
  },
  groove_match: {
    keys: ['reference', 'strength', 'window_beats'],
    run(o, sel) {
      if (!Array.isArray(o.reference) || !o.reference.length) throw new PatternError('groove_match.reference must be a non-empty list of notes from another clip (objects with tick).');
      const onsets = [...new Set(o.reference.map((n, i) => {
        if (!isObj(n) || typeof n.tick !== 'number') throw new PatternError(`groove_match.reference[${i}] must be a note with a numeric tick.`);
        return n.tick;
      }))].sort((a, b) => a - b);
      const strength = o.strength === undefined ? 1 : num(o.strength, 'groove_match.strength', 0, 1);
      const win = (o.window_beats === undefined ? 0.25 : num(o.window_beats, 'groove_match.window_beats', 0, 4)) * PPQ;
      const items = sel.map((it) => {
        let best: number | null = null;
        for (const t of onsets) if (Math.abs(t - it.n.tick) <= win && (best === null || Math.abs(t - it.n.tick) < Math.abs(best - it.n.tick))) best = t;
        return best === null ? it : { ...it, n: set(it.n, { tick: Math.round(it.n.tick + (best - it.n.tick) * strength) }) };
      });
      return { items, label: `groove match ${Math.round(strength * 100)}%` };
    },
  },
  voice_lead: {
    keys: ['register'],
    run(o, sel) {
      const chords = groups(sel).filter((g) => g.length >= 2);
      if (!chords.length) return { items: sel, label: 'voice lead (no chords)' };
      let register: [number, number];
      if (o.register !== undefined) register = pair(o.register, 'voice_lead.register', 0, 127) as [number, number];
      else {
        const ps = chords.flat().map((it) => it.n.pitch);
        register = [Math.max(0, Math.min(...ps) - 6), Math.min(127, Math.max(...ps) + 6)];
      }
      const moved = new Map<Item, Item>();
      let prev: number[] | undefined;
      for (const g of chords) {
        const order = g.map((it) => mod12(it.n.pitch));
        const ps = prev ? placePitchClasses(order, register, 'close', prev) : g.map((it) => it.n.pitch);
        if (ps.length === g.length) g.forEach((it, k) => moved.set(it, ps[k] === it.n.pitch ? it : { ...it, n: set(it.n, { pitch: ps[k]! }) }));
        prev = ps;
      }
      return { items: sel.map((it) => moved.get(it) ?? it), label: 'voice lead' };
    },
  },
};

export const OP_NAMES = Object.keys(OPS);

const sameNote = (a: Note, b: Note) => a.tick === b.tick && a.dur === b.dur && a.pitch === b.pitch && a.vel === b.vel && a.fx === b.fx;

/** Keeps a note inside the clip and valid: integer tick in [0, length), dur ≥ 1 ending by the clip end. */
function clamp(n: Note, length: number): Note | null {
  const tick = Math.min(Math.max(0, Math.round(n.tick)), length - 1);
  if (!(length > 0)) return null;
  const dur = Math.max(1, Math.min(Math.round(n.dur), length - tick));
  const pitch = fold(Math.round(n.pitch));
  const vel = clampVel(n.vel);
  return tick === n.tick && dur === n.dur && pitch === n.pitch && vel === n.vel ? n : { ...n, tick, dur, pitch, vel };
}

/**
 * Applies ops in order to the selected notes; unselected notes come back as the same objects.
 * Notes an op creates (duplicate, ratchet, variation ghosts) stay selected for the ops after it.
 */
export function transformNotes(notes: readonly Note[], spec: TransformSpec, ctx: TransformContext): TransformResult {
  if (!isObj(spec)) throw new PatternError('A transform must be an object like { "select": { … }, "ops": [{ "op": "velocity", "multiply": 0.75 }] }.');
  checkKeys(spec as unknown as Obj, ['select', 'ops'], 'the transform');
  if (!Array.isArray(spec.ops) || !spec.ops.length) throw new PatternError(`ops must be a non-empty list of { "op": … } objects. Ops: ${OP_NAMES.join(', ')}.`);
  if (!(ctx.bpm > 0) || !(ctx.lengthTicks > 0)) throw new PatternError('transformNotes needs the clip context: bpm > 0 and lengthTicks > 0.');
  const mask = selectNotes(notes, spec.select, ctx);
  const others: Item[] = [];
  let sel: Item[] = [];
  notes.forEach((n, i) => (mask[i] ? sel : others).push({ n, origin: i }));
  const selected = sel.length;
  const seed = ctx.seed ?? 1;
  const labels: string[] = [];
  spec.ops.forEach((raw, i) => {
    if (!isObj(raw) || typeof raw.op !== 'string') throw new PatternError(`ops[${i}] must be an object with an "op" name. Ops: ${OP_NAMES.join(', ')}.`);
    const def = OPS[raw.op];
    if (!def) throw new PatternError(`Unknown op "${raw.op}" in ops[${i}]. Ops: ${OP_NAMES.join(', ')}.`);
    checkKeys(raw, ['op', ...def.keys], `op "${raw.op}"`);
    const r = def.run(raw, sel, { ctx, others, seed: subSeed(seed, `op${i}:${raw.op}`) });
    sel = r.items;
    labels.push(r.label);
  });

  const out: Note[] = others.map((it) => it.n);
  let changed = 0;
  const kept = new Set<number>();
  for (const it of sel) {
    const orig = it.origin >= 0 ? notes[it.origin]! : null;
    if (orig && !kept.has(it.origin) && sameNote(it.n, orig)) {
      kept.add(it.origin);
      out.push(orig);
      continue;
    }
    const c = clamp(it.n, ctx.lengthTicks);
    if (!c) continue;
    if (orig && !kept.has(it.origin) && sameNote(c, orig)) {
      kept.add(it.origin);
      out.push(orig);
      continue;
    }
    if (it.origin >= 0) kept.add(it.origin);
    changed++;
    out.push(c);
  }
  // Selected notes that no longer exist were deleted. Edited notes are not merged: a shift or duplicate may stack two notes on one tick and pitch.
  for (let i = 0; i < notes.length; i++) if (mask[i] && !kept.has(i)) changed++;
  out.sort(byTime);
  return { notes: out, changed, summary: `${selected} note${selected === 1 ? '' : 's'}: ${labels.join(', ')}` };
}

/* ───────────────────────────── motifs ───────────────────────────── */

export interface Motif {
  /** Signature: pitch intervals between successive notes, then onset gaps in beats, e.g. "+2 +1 -3 @ 0.5 0.5 1". */
  readonly notes: string;
  readonly occurrences: { readonly bar: number; readonly beat: number }[];
  /** Notes in the phrase. */
  readonly length: number;
}

/**
 * Recurring melodic phrases: runs of `min_len`–`max_len` notes whose pitch intervals and onset gaps repeat
 * (in any transposition). Uses the top note of simultaneous notes. Most frequent first (longer on ties),
 * at most 8; a phrase that is only part of a longer one found as often is left out.
 */
export function extractMotifs(notes: readonly Note[], opts: { min_len?: number; max_len?: number } = {}): Motif[] {
  const minLen = opts.min_len === undefined ? 3 : num(opts.min_len, 'min_len', 2, 32, true);
  const maxLen = opts.max_len === undefined ? 8 : num(opts.max_len, 'max_len', minLen, 32, true);
  const top = new Map<number, Note>();
  for (const n of notes) {
    const t = top.get(n.tick);
    if (!t || n.pitch > t.pitch) top.set(n.tick, n);
  }
  const line = [...top.values()].sort(byTime);
  const found: { sig: string; starts: number[]; len: number }[] = [];
  for (let len = maxLen; len >= minLen; len--) {
    const bySig = new Map<string, number[]>();
    for (let i = 0; i + len <= line.length; i++) {
      const iv: string[] = [];
      const gaps: string[] = [];
      for (let k = i; k < i + len - 1; k++) {
        iv.push(sign(line[k + 1]!.pitch - line[k]!.pitch));
        gaps.push(String(round((line[k + 1]!.tick - line[k]!.tick) / PPQ)));
      }
      const sig = `${iv.join(' ')} @ ${gaps.join(' ')}`;
      const starts = bySig.get(sig) ?? [];
      // Count non-overlapping occurrences only.
      if (!starts.length || i >= starts[starts.length - 1]! + len) starts.push(i);
      bySig.set(sig, starts);
    }
    for (const [sig, starts] of bySig) {
      if (starts.length < 2) continue;
      // Skip a phrase contained in a longer one that occurs as often.
      const covered = found.some((f) => f.len > len && f.starts.length >= starts.length && starts.every((s) => f.starts.some((fs) => s >= fs && s + len <= fs + f.len)));
      if (!covered) found.push({ sig, starts, len });
    }
  }
  return found
    .sort((a, b) => b.starts.length - a.starts.length || b.len - a.len)
    .slice(0, 8)
    .map((f) => ({
      notes: f.sig,
      length: f.len,
      occurrences: f.starts.map((s) => {
        const t = line[s]!.tick;
        return { bar: Math.floor(t / TICKS_PER_BAR) + 1, beat: round((t % TICKS_PER_BAR) / PPQ + 1) };
      }),
    }));
}
