/**
 * Per-note values for compact notation (LI-001 §13.5): write_pattern's `fx` and `articulation` set an instrument's
 * note FX (protocol 0.2 `hello.noteFx`, e.g. an articulation) or parameter locks (`p:<param>`) on the notes it
 * writes, as ordinary `Note.fx` values the musician can see and edit.
 *
 *   fx: { "ART": "legato . staccato staccato", "p:cutoff": 1200, "VIB": [0.2, null, 0.6] }
 *   articulation: "legato . staccato"          (the instrument's articulation note fx, by its option names)
 *
 * A number sets every written note. A string or a list gives one value per onset (the notes starting at the same
 * time share one), in time order; a shorter list repeats. `.` (or `-`, `_`, null) leaves an onset without a value;
 * `|` is ignored. An option name (case-insensitive) stands for its index.
 */
import type { Note, NoteFx } from '@wubl/engine';
import type { NoteFxSpec, ParamSpec } from '@wubl/protocol';
import { PatternError } from './theory.ts';

export interface FxTarget {
  readonly noteFx: readonly NoteFxSpec[];
  readonly params: readonly ParamSpec[];
  /** The note fx id whose options are the articulations (`hello.performance.articulationFx`). */
  readonly articulationFx?: string;
  /** For messages. */
  readonly name: string;
}

type Spec = { readonly id: string; readonly label: string; readonly min: number; readonly max: number; readonly options?: readonly string[]; readonly step?: number };

function resolve(key: string, t: FxTarget): Spec {
  if (key.startsWith('p:')) {
    const p = t.params.find((x) => x.id === key.slice(2));
    if (!p) throw new PatternError(`fx "${key}": ${t.name} has no param "${key.slice(2)}" (describe_module lists them)`);
    return { id: key, label: key, min: p.min, max: p.max, ...(p.options ? { options: p.options } : {}) };
  }
  const f = t.noteFx.find((x) => x.id === key) ?? t.noteFx.find((x) => x.name.toLowerCase() === key.toLowerCase());
  if (!f) {
    const have = t.noteFx.map((x) => `${x.id} (${x.name})`).join(', ');
    throw new PatternError(`fx "${key}": ${t.name} has no such note fx${have ? `; it has ${have}` : ' (it takes none; p:<param> locks a param per note)'}`);
  }
  return { id: f.id, label: f.name, min: f.min, max: f.max, ...(f.options ? { options: f.options } : {}), ...(f.step ? { step: f.step } : {}) };
}

const REST = new Set(['.', '-', '_']);

function valueOf(tok: unknown, s: Spec, where: string): number | null {
  if (tok === null || (typeof tok === 'string' && REST.has(tok))) return null;
  let v: number;
  if (typeof tok === 'number') v = tok;
  else if (typeof tok === 'string' && s.options) {
    const i = s.options.findIndex((o) => o.toLowerCase() === tok.toLowerCase());
    if (i >= 0) v = i;
    else if (/^-?\d+(\.\d+)?$/.test(tok)) v = Number(tok);
    else throw new PatternError(`${where}: "${tok}" is not one of ${s.options.join(', ')}`);
  } else if (typeof tok === 'string' && /^-?\d+(\.\d+)?$/.test(tok)) v = Number(tok);
  else throw new PatternError(`${where}: "${String(tok)}" is not a number${s.options ? ` or one of ${s.options.join(', ')}` : ''}`);
  if (!Number.isFinite(v) || v < s.min || v > s.max) throw new PatternError(`${where}: ${v} is outside ${s.min}..${s.max}`);
  if (s.options && !Number.isInteger(v)) throw new PatternError(`${where}: ${v} is not an option index`);
  return v;
}

function tokens(v: unknown, s: Spec, key: string): (number | null)[] | number {
  if (typeof v === 'number') return valueOf(v, s, `fx ${key}`) as number;
  if (typeof v === 'string') {
    const toks = v.split(/[\s|]+/).filter(Boolean);
    if (!toks.length) throw new PatternError(`fx ${key} is empty`);
    return toks.map((t, i) => valueOf(t, s, `fx ${key} value ${i + 1}`));
  }
  if (Array.isArray(v)) {
    if (!v.length || v.length > 1024) throw new PatternError(`fx ${key} must list 1–1024 values`);
    return v.map((t, i) => valueOf(t, s, `fx ${key} value ${i + 1}`));
  }
  throw new PatternError(`fx ${key} must be a number, a string of values ("legato . staccato") or a list`);
}

/**
 * Set per-note values on `notes` (sorted by tick). Returns new notes and, per fx id, how many notes got a value.
 * `fx` and `articulation` as in the header.
 */
export function applyNoteFx(notes: readonly Note[], spec: { fx?: unknown; articulation?: unknown }, t: FxTarget): { notes: Note[]; set: Record<string, number> } {
  const want = new Map<string, { s: Spec; vals: (number | null)[] | number }>();
  if (spec.fx !== undefined) {
    if (typeof spec.fx !== 'object' || spec.fx === null || Array.isArray(spec.fx)) throw new PatternError('fx is an object: { "<note fx id or name, or p:param>": values }');
    const keys = Object.keys(spec.fx);
    if (keys.length > 32) throw new PatternError('fx sets at most 32 values per note');
    for (const k of keys) { const s = resolve(k, t); want.set(s.id, { s, vals: tokens((spec.fx as Record<string, unknown>)[k], s, k) }); }
  }
  if (spec.articulation !== undefined) {
    if (!t.articulationFx) throw new PatternError(`${t.name} names no articulation note fx (describe_module performance.articulation_fx): use fx with one of its note fx`);
    const s = resolve(t.articulationFx, t);
    if (want.has(s.id)) throw new PatternError(`articulation and fx.${s.label} set the same note fx: give one`);
    want.set(s.id, { s, vals: tokens(spec.articulation, s, 'articulation') });
  }
  const set: Record<string, number> = {};
  if (!want.size) return { notes: notes.slice(), set };
  const onsets = [...new Set(notes.map((n) => n.tick))].sort((a, b) => a - b);
  const onsetOf = new Map(onsets.map((tk, i) => [tk, i]));
  const out = notes.map((n) => {
    const i = onsetOf.get(n.tick)!;
    let fx: NoteFx[] = n.fx ? [...n.fx] : [];
    for (const [id, { vals }] of want) {
      const v = typeof vals === 'number' ? vals : vals[i % vals.length]!;
      if (v === null) continue;
      fx = fx.filter((f) => f.id !== id);
      fx.push({ id, value: v });
      set[id] = (set[id] ?? 0) + 1;
    }
    return fx.length ? { ...n, fx } : n;
  });
  return { notes: out, set };
}
