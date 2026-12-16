/**
 * Sample search (issue #47): words, filters and similarity over the sample store's metadata (never PCM).
 *
 * A query is free words. Words wubl knows map to measured traits: categories (kick, snare, hat…), character
 * (warm, dusty, punchy, short…), kinds (loop, one-shot) and notes (A1, C#3). Every other word is looked for in
 * the name, tags, attribution and source. Filters are hard limits; words and similarity rank. Deterministic:
 * the same store and the same request give the same answer.
 */
import { CATEGORIES, distance, type Traits } from './analysis/sample.ts';
import type { SampleInfo } from './samples.ts';

/** A [min, max] range; either end may be null. */
export type Span = readonly [number | null, number | null];

export interface SampleQuery {
  readonly query?: string;
  readonly filters?: {
    readonly duration_ms?: Span;
    readonly fundamental_hz?: Span;
    readonly root?: Span;
    readonly bpm?: Span;
    readonly brightness?: Span;
    readonly transient?: Span;
    readonly tonal?: Span;
    readonly noise_floor?: Span;
    readonly category?: string | readonly string[];
    readonly kind?: string;
    readonly key?: string;
    readonly license?: string;
    readonly tags?: readonly string[];
  };
  /** Rank by similarity to this sample (id). */
  readonly like?: string;
  readonly limit?: number;
}

export interface Hit {
  readonly info: SampleInfo;
  /** Raw points (see `searchSamples`); depends on how many words were asked, so compare within one query only. */
  readonly score: number;
  /**
   * 0..1: the score over the most this query could score (every word fully matched, and with `like` an identical
   * sample). Comparable across queries: 1 matches everything asked, 0.5 about half of it.
   */
  readonly relevance: number;
  /** Why it matched: the words and traits that counted. */
  readonly why: readonly string[];
  readonly distance?: number;
}

/** Licences that allow commercial use (lower case). Anything else, or none, does not pass `commercial-use`. */
export const COMMERCIAL = new Set(['own', 'cc0', 'public-domain', 'cc-by', 'cc-by-sa', 'royalty-free', 'commercial']);

const SYNONYM: Readonly<Record<string, string>> = {
  bd: 'kick', kicks: 'kick', 'bass-drum': 'kick', sd: 'snare', snares: 'snare', rim: 'perc', hh: 'hat', hihat: 'hat', 'hi-hat': 'hat', hats: 'hat',
  ride: 'cymbal', crash: 'cymbal', claps: 'clap', toms: 'tom', percussion: 'perc', basses: 'bass', '808': 'bass', sub: 'sub', synth: 'lead',
  piano: 'keys', key: 'keys', chord: 'keys', chords: 'keys', strings: 'pad', vox: 'vocal', voice: 'vocal', vocals: 'vocal', sfx: 'fx', riser: 'fx',
  ambience: 'texture', ambient: 'texture', noise: 'noisy', breaks: 'drum-loop', break: 'drum-loop', groove: 'drum-loop', beat: 'drum-loop',
  lofi: 'dusty', 'lo-fi': 'dusty', vinyl: 'dusty', crackle: 'dusty', hiss: 'dusty', gritty: 'dusty', dirty: 'dusty', warmer: 'warm', mellow: 'warm',
  fat: 'warm', round: 'warm', dull: 'dark', muffled: 'dark', crisp: 'bright', sharp: 'bright', shiny: 'bright', tight: 'short', snappy: 'punchy',
  hard: 'punchy', smooth: 'soft', gentle: 'soft', pitched: 'tonal', melodic: 'tonal', stereo: 'wide', oneshot: 'one-shot', 'one shot': 'one-shot', loops: 'loop',
};
const CHARACTER = new Set(['warm', 'bright', 'dark', 'dusty', 'punchy', 'soft', 'short', 'long', 'tonal', 'noisy', 'wide', 'mono', 'sub', 'airy', 'clean']);
const KIND_WORDS = new Set(['loop', 'one-shot', 'sustained']);
const STOP = new Set(['a', 'an', 'the', 'with', 'and', 'of', 'for', 'sample', 'samples', 'sound', 'sounds', 'some', 'very', 'really', 'that', 'is', 'in', 'like']);
const NOTE = /^([a-g])([#b]?)(-?\d)$/i;
const PC: Readonly<Record<string, number>> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

/** MIDI number of a note name like A1, C#3, Bb2; null if it is not one. */
export function noteNumber(s: string): number | null {
  const m = NOTE.exec(s.trim());
  if (!m) return null;
  return (Number(m[3]) + 1) * 12 + PC[m[1]!.toLowerCase()]! + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}

const inSpan = (v: number | null | undefined, s: Span | undefined): boolean => {
  if (!s) return true;
  if (v === null || v === undefined) return false;
  return (s[0] === null || v >= s[0]) && (s[1] === null || v <= s[1]);
};

/** The category a person set, else the measured guess. */
export const categoryOf = (x: SampleInfo): string | null => x.about?.category ?? x.traits?.category ?? null;

/** Graded match of a character word against measured traits: 0..1. */
function characterScore(word: string, t: Traits): number {
  switch (word) {
    case 'warm': return t.character.includes('warm') ? 1 : Math.max(0, 0.6 - t.brightness);
    case 'bright': return t.brightness;
    case 'dark': return 1 - t.brightness;
    case 'dusty': return t.noise_floor;
    case 'punchy': return t.transient * (t.sound_ms < 800 ? 1 : 0.5);
    case 'soft': return 1 - t.transient;
    case 'short': return t.sound_ms <= 250 ? 1 : t.sound_ms <= 600 ? 0.5 : 0;
    case 'long': return t.sound_ms >= 2000 ? 1 : t.sound_ms >= 1000 ? 0.5 : 0;
    case 'tonal': return t.tonal;
    case 'noisy': return t.noisiness;
    default: return t.character.includes(word) ? 1 : 0;
  }
}

const text = (x: SampleInfo) => [x.name, ...(x.about?.tags ?? []), x.about?.attribution ?? '', x.about?.source ?? ''].join(' ').toLowerCase();

/** Split a query into words wubl knows (categories, character, kinds, notes) and free words. */
export function parseQuery(q: string): { categories: string[]; character: string[]; kinds: string[]; notes: number[]; free: string[] } {
  const out = { categories: [] as string[], character: [] as string[], kinds: [] as string[], notes: [] as number[], free: [] as string[] };
  const words = q.toLowerCase().replace(/one[\s-]shot/g, 'one-shot').replace(/hi[\s-]hat/g, 'hihat').split(/[^a-z0-9#\-]+/).filter(Boolean);
  for (const w0 of words) {
    if (STOP.has(w0)) continue;
    const n = noteNumber(w0);
    if (n !== null && /\d/.test(w0)) { out.notes.push(n); continue; }
    const w = SYNONYM[w0] ?? w0;
    if ((CATEGORIES as readonly string[]).includes(w)) out.categories.push(w);
    else if (w === 'loop' || KIND_WORDS.has(w)) out.kinds.push(w);
    else if (CHARACTER.has(w)) out.character.push(w);
    else out.free.push(w0);
  }
  return out;
}

/**
 * Rank stored samples. Hard filters first; then each known word scores what it means (a category match 3, a
 * kind 1.5, a character word up to 1 by how strongly the traits show it, a note by closeness of the root), each
 * free word found in the name, tags, attribution or source 2. With `like`, similarity adds up to 4. Samples not
 * measured yet match only by name and tags.
 */
export function searchSamples(all: readonly SampleInfo[], q: SampleQuery): Hit[] {
  const f = q.filters ?? {};
  const words = parseQuery(q.query ?? '');
  const likeOf = q.like ? all.find((x) => x.id === q.like) : undefined;
  const cats = f.category === undefined ? null : new Set((Array.isArray(f.category) ? f.category : [f.category]).map((c) => SYNONYM[c.toLowerCase()] ?? c.toLowerCase()));
  const lic = f.license?.toLowerCase();
  const hits: Hit[] = [];
  for (const x of all) {
    if (x.derived) continue;
    if (likeOf && x.id === likeOf.id) continue;
    const t = x.traits;
    // Hard filters.
    if (f.duration_ms && !inSpan(t ? t.sound_ms : x.seconds * 1000, f.duration_ms)) continue;
    if (f.fundamental_hz && !inSpan(t?.fundamental_hz, f.fundamental_hz)) continue;
    if (f.root && !inSpan(t?.root, f.root)) continue;
    if (f.bpm && !inSpan(t?.bpm, f.bpm)) continue;
    if (f.brightness && !inSpan(t?.brightness, f.brightness)) continue;
    if (f.transient && !inSpan(t?.transient, f.transient)) continue;
    if (f.tonal && !inSpan(t?.tonal, f.tonal)) continue;
    if (f.noise_floor && !inSpan(t?.noise_floor, f.noise_floor)) continue;
    if (cats && !cats.has(categoryOf(x) ?? '')) continue;
    if (f.kind && t?.kind !== f.kind) continue;
    if (f.key && (t?.key ?? '').toLowerCase() !== f.key.toLowerCase()) continue;
    if (lic) {
      const have = (x.about?.license ?? '').toLowerCase();
      if (lic === 'commercial-use' ? !COMMERCIAL.has(have) : have !== lic) continue;
    }
    if (f.tags && !f.tags.every((g) => (x.about?.tags ?? []).some((h) => h.toLowerCase() === g.toLowerCase()))) continue;

    let score = 0;
    const why: string[] = [];
    const cat = categoryOf(x);
    for (const c of words.categories) {
      if (cat === c) { score += 3 * (x.about?.category ? 1 : 0.5 + 0.5 * (t?.category_confidence ?? 0)); why.push(c); }
      else if (text(x).includes(c)) { score += 2; why.push(`${c} (name)`); }
    }
    for (const k of words.kinds) if (t?.kind === k || (k === 'loop' && cat?.endsWith('loop'))) { score += 1.5; why.push(k); }
    if (t) for (const w of words.character) {
      const s = characterScore(w, t);
      if (s > 0.05) { score += s; if (s >= 0.5) why.push(w); }
    }
    for (const n of words.notes) {
      if (t?.root === null || t?.root === undefined) continue;
      const d = Math.abs(t.root - n);
      if (d <= 2) { score += 2 - d * 0.75; why.push(t.root_note ?? ''); }
    }
    const tx = text(x);
    for (const w of words.free) if (tx.includes(w)) { score += 2; why.push(`"${w}"`); }
    let dist: number | undefined;
    if (likeOf?.traits && t) {
      dist = distance(likeOf.traits.vector, t.vector);
      score += 4 / (1 + dist * 3);
      why.push(`like ${likeOf.name}`);
    }
    const asked = words.categories.length + words.kinds.length + words.character.length + words.notes.length + words.free.length;
    const most = 3 * words.categories.length + 1.5 * words.kinds.length + words.character.length + 2 * words.notes.length + 2 * words.free.length + (likeOf ? 4 : 0);
    // With words, a sample must match at least one; with only filters or `like`, everything that passed counts.
    if (asked > 0 && why.filter((w) => !w.startsWith('like ')).length === 0) continue;
    const relevance = most > 0 ? Math.round(Math.min(1, score / most) * 100) / 100 : 1;
    hits.push({ info: x, score: Math.round(score * 100) / 100, relevance, why, ...(dist !== undefined ? { distance: Math.round(dist * 1000) / 1000 } : {}) });
  }
  hits.sort((a, b) => b.score - a.score || (a.distance ?? 0) - (b.distance ?? 0) || b.info.created - a.info.created || a.info.id.localeCompare(b.info.id));
  return hits.slice(0, Math.max(1, Math.min(100, q.limit ?? 8)));
}
