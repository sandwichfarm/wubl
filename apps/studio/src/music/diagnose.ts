/**
 * Musical diagnostics: what is happening musically in a project, as a compact
 * report an agent can read instead of reconstructing hundreds of notes.
 *
 * Conventions: `MusicOptions` speaks engine indices (0-based tracks, slots,
 * scene rows; `roles` keyed by 0-based track). The report speaks the
 * musician's numbers: tracks and bars are 1-based, bars counted in song time.
 * Ticks are the stored (straight) ticks: the project's swing is applied at
 * playback and is not in them.
 *
 * Pure and synchronous; no imports beyond the engine's types and constants.
 */
import { PPQ, songEnd, TICKS_PER_BAR, TICKS_PER_STEP, type Clip, type Project } from '@wubl/engine';

export interface MusicOptions {
  readonly scope: { kind: 'clip'; track: number; slot: number } | { kind: 'scene'; row: number } | { kind: 'timeline'; startTick?: number; endTick?: number };
  /** Instrument kinds whose tracks are drums (voice i at pitch 36 + i). Default: `drums`. */
  readonly drumKinds?: ReadonlySet<string>;
  /** Known track roles by 0-based track, e.g. `{ 1: 'bass', 4: 'lead' }`. */
  readonly roles?: Readonly<Record<number, string>>;
}

export interface FlatNote { tick: number; dur: number; pitch: number; vel: number }
export type FlatScope = { track: number; notes: FlatNote[] }[] & { lengthTicks: number; startTick: number };

export type RoleGuess = 'drums' | 'bass' | 'chords' | 'lead' | 'pad' | 'perc' | 'audio';

export interface TrackReport {
  /** 1-based. */
  track: number;
  name: string;
  device?: string;
  muted?: true;
  /** The role given in `MusicOptions.roles`, else a guess. */
  role_guess: RoleGuess | string;
  notes: number;
  /** Lowest and highest note (melodic tracks). */
  range?: [string, string];
  /** Hits per drum voice (drum tracks). */
  voices?: Record<string, number>;
  /** Notes per beat. */
  density: number;
  velocity: { mean: number; sd: number; min: number; max: number };
  /** on_grid: share of starts within 10 ticks of a 1/16; swing: mean delay of off-beat 1/16s as a fraction of a 1/16. */
  timing: { on_grid: number; mean_offset_ticks: number; swing?: number };
  polyphony?: number;
  /** 0..1: how closely each bar repeats an earlier one (needs two bars with notes). */
  repetition?: number;
}

export interface MotifReport {
  /** Semitone steps between successive notes, then onset gaps in 1/16 steps. */
  shape: string;
  /** First note of the first occurrence. */
  start: string;
  count: number;
  /** 1-based song bars where it starts (first 8). */
  bars: number[];
}

export interface SectionReport {
  name?: string;
  /** 1-based song bars, inclusive: "9-16". */
  bars: string;
  /** 1-based tracks with a note starting in the section. */
  tracks: number[];
  in?: number[];
  out?: number[];
  /** Notes per beat, all tracks. */
  density: number;
  energy: number;
  /** |energy - previous section's energy|. */
  contrast?: number;
}

export interface MusicReport {
  /** "timeline bars 1-64", "scene 1", "clip track 2 slot 1". */
  scope: string;
  bars: number;
  /** First song bar of the scope (1-based) when it is not 1. */
  first_bar?: number;
  bpm: number;
  project_swing?: number;
  estimated_key?: string;
  key_confidence?: number;
  /** Repeating cycle or run of chords, e.g. "Am9 | Fmaj7 | Cmaj7 | G6 (x4)". */
  progression?: string;
  /** One per bar; "C,G" when the harmony changes at the half bar. */
  chords?: string[];
  /** Per bar, 0..1. */
  harmonic_tension?: number[];
  tracks: TrackReport[];
  register_overlap?: { tracks: [number, number]; semitones: number }[];
  kick_bass?: { kicks: number; together: number; share: number; bass_track: number };
  motifs?: MotifReport[];
  arrangement?: SectionReport[];
  observations: string[];
}

// ---------------------------------------------------------------- helpers

const BAR = TICKS_PER_BAR;
const HALF = BAR / 2;
const STEP = TICKS_PER_STEP;
const TOL = 10;
const DRUM_VOICES = ['KICK', 'SNARE', 'CH', 'OH', 'CLAP', 'RIM', 'TOM', 'PERC'];
const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const MAJOR_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MINOR_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
const KS_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KS_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

/** [suffix, intervals]; order breaks exact ties (simpler first). */
const TEMPLATES: readonly (readonly [string, readonly number[]])[] = [
  ['', [0, 4, 7]], ['m', [0, 3, 7]], ['5', [0, 7]], ['sus4', [0, 5, 7]], ['sus2', [0, 2, 7]],
  ['dim', [0, 3, 6]], ['aug', [0, 4, 8]], ['6', [0, 4, 7, 9]], ['m6', [0, 3, 7, 9]], ['7', [0, 4, 7, 10]],
  ['maj7', [0, 4, 7, 11]], ['m7', [0, 3, 7, 10]], ['m7b5', [0, 3, 6, 10]], ['dim7', [0, 3, 6, 9]],
  ['add9', [0, 2, 4, 7]], ['9', [0, 2, 4, 7, 10]], ['m9', [0, 2, 3, 7, 10]], ['maj9', [0, 2, 4, 7, 11]],
];

const r2 = (x: number): number => Math.round(x * 100) / 100;
const pc = (p: number): number => ((p % 12) + 12) % 12;
const at = <T>(a: readonly T[], i: number): T => a[i] as T;

interface Lane { track: number; drums: boolean; notes: FlatNote[]; audio: FlatNote[] }
interface Collected { lanes: Lane[]; start: number; length: number; label: string }

function clipNotes(clip: Clip): readonly FlatNote[] {
  const L = clip.lengthTicks;
  return clip.notes.filter((n) => n.tick >= 0 && n.tick < L && n.dur > 0);
}

/** Loop `clip` from song tick `base0` (clip tick 0), keeping starts in [a, b), durations cut at `b`. */
function loopInto(out: FlatNote[], clip: Clip, base0: number, a: number, b: number): void {
  const L = clip.lengthTicks;
  if (L <= 0 || b <= a) return;
  const ns = clipNotes(clip);
  if (!ns.length) return;
  for (let k = Math.floor((a - base0) / L), kMax = Math.floor((b - 1 - base0) / L); k <= kMax; k++) {
    for (const n of ns) {
      const s = base0 + k * L + n.tick;
      if (s < a || s >= b) continue;
      out.push({ tick: s, dur: Math.min(n.dur, b - s), pitch: n.pitch, vel: n.vel });
    }
  }
}

function collect(project: Project, opts: MusicOptions): Collected {
  const drumKinds = opts.drumKinds ?? new Set(['drums']);
  const lanes: Lane[] = [];
  const lane = (t: number): Lane => {
    const tr = at(project.tracks, t);
    const l: Lane = { track: t, drums: !!tr.instrument && drumKinds.has(tr.instrument.kind), notes: [], audio: [] };
    lanes.push(l);
    return l;
  };
  const sc = opts.scope;
  let start = 0;
  let length = 0;
  let label: string;
  if (sc.kind === 'clip') {
    label = `clip track ${sc.track + 1} slot ${sc.slot + 1}`;
    const clip = project.tracks[sc.track]?.slots[sc.slot];
    if (clip && clip.lengthTicks > 0) {
      length = clip.lengthTicks;
      const l = lane(sc.track);
      loopInto(clip.audio ? l.audio : l.notes, clip, 0, 0, length);
    }
  } else if (sc.kind === 'scene') {
    label = `scene ${sc.row + 1}`;
    for (const t of project.tracks) length = Math.max(length, t.slots[sc.row]?.lengthTicks ?? 0);
    project.tracks.forEach((t, i) => {
      const clip = t.slots[sc.row];
      if (!clip || clip.lengthTicks <= 0) return;
      const l = lane(i);
      loopInto(clip.audio ? l.audio : l.notes, clip, 0, 0, length);
    });
  } else {
    const arr = project.arrangement;
    start = Math.max(0, Math.floor(sc.startTick ?? 0));
    const end = Math.max(start, Math.floor(sc.endTick ?? songEnd(arr)));
    length = end - start;
    label = `timeline bars ${Math.floor(start / BAR) + 1}-${Math.max(Math.floor(start / BAR) + 1, Math.ceil(end / BAR))}`;
    project.tracks.forEach((t, i) => {
      const regions = arr?.lanes[i] ?? [];
      if (!regions.length) return;
      let l: Lane | null = null;
      for (const r of regions) {
        const clip = r.clip ?? t.slots[r.slot];
        if (!clip || clip.lengthTicks <= 0) continue;
        const a = Math.max(start, r.startTick);
        const b = Math.min(end, r.startTick + r.lengthTicks);
        if (a >= b) continue;
        l ??= lane(i);
        loopInto(clip.audio ? l.audio : l.notes, clip, r.startTick - r.offsetTicks, a, b);
      }
    });
  }
  for (const l of lanes) {
    l.notes.sort((x, y) => x.tick - y.tick || x.pitch - y.pitch);
    l.audio.sort((x, y) => x.tick - y.tick || x.pitch - y.pitch);
  }
  return { lanes, start, length, label };
}

/**
 * Song-time notes per track for the scope (0-based `track`), audio-clip notes
 * included. Clip and scene scopes start at tick 0; a scene loops each clip to
 * the row's longest clip. Timeline notes keep their absolute song ticks.
 */
export function flattenScope(project: Project, opts: MusicOptions): FlatScope {
  const c = collect(project, opts);
  const out = c.lanes
    .map((l) => ({ track: l.track, notes: [...l.notes, ...l.audio].sort((x, y) => x.tick - y.tick || x.pitch - y.pitch) }))
    .filter((l) => l.notes.length > 0);
  return Object.assign(out, { lengthTicks: c.length, startTick: c.start });
}

// ---------------------------------------------------------------- harmony

interface Chord { name: string; root: number; mask: number; score: number; base: string }

function maskOf(root: number, iv: readonly number[]): number {
  let m = 0;
  for (const i of iv) m |= 1 << ((root + i) % 12);
  return m;
}

function matchChord(w: readonly number[], bass: number, names: readonly string[]): Chord | null {
  let total = 0;
  for (const x of w) total += x;
  if (total <= 0) return null;
  const sig = w.map((x) => (x / total >= 0.04 ? x : 0));
  let st = 0;
  let count = 0;
  for (const x of sig) { st += x; if (x > 0) count++; }
  if (count < 2) return null;
  const n = sig.map((x) => x / st);
  let best: Chord | null = null;
  for (let root = 0; root < 12; root++) {
    if (at(n, root) <= 0) continue;
    for (const [suf, iv] of TEMPLATES) {
      let explained = 0;
      let miss = 0;
      for (const i of iv) {
        const v = at(n, (root + i) % 12);
        if (v > 0) explained += v;
        else miss += i === 7 || i === 6 || i === 8 ? 0.06 : 0.2;
      }
      const score = explained - (1 - explained) - miss + (root === bass ? 0.08 : 0) - 0.005 * iv.length;
      if (!best || score > best.score + 1e-9) {
        const base = at(names, root) + suf;
        best = { name: base, base, root, mask: maskOf(root, iv), score };
      }
    }
  }
  if (!best) return null;
  if (bass >= 0 && bass !== best.root) {
    best.name = `${best.base}/${at(names, bass)}`;
    best.mask |= 1 << bass;
  }
  return best;
}

function dissonance(w: readonly number[]): number {
  let all = 0;
  let bad = 0;
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) {
    const p = at(w, i) * at(w, j);
    if (!p) continue;
    all += p;
    const ic = Math.min(j - i, 12 - (j - i));
    if (ic === 1 || ic === 6) bad += p;
  }
  return all ? bad / all : 0;
}

/** Jaccard overlap of the pitch classes that matter (≥ 4% of the weight) in two spans. */
function pcOverlap(a: readonly number[], b: readonly number[]): number {
  const mask = (w: readonly number[]): number => {
    const t = w.reduce((x, y) => x + y, 0);
    let m = 0;
    w.forEach((x, i) => { if (t && x / t >= 0.04) m |= 1 << i; });
    return m;
  };
  const bits = (m: number): number => { let n = 0; for (; m; m &= m - 1) n++; return n; };
  const ma = mask(a);
  const mb = mask(b);
  const u = bits(ma | mb);
  return u ? bits(ma & mb) / u : 1;
}

function pearson(a: readonly number[], b: readonly number[]): number {
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < 12; i++) { ma += at(a, i); mb += at(b, i); }
  ma /= 12; mb /= 12;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < 12; i++) {
    const x = at(a, i) - ma;
    const y = at(b, i) - mb;
    num += x * y; da += x * x; db += y * y;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

interface Key { tonic: number; minor: boolean; r: number }

function estimateKey(hist: readonly number[], bassScore: (pcv: number) => number): Key | null {
  if (!hist.some((x) => x > 0)) return null;
  const cands: Key[] = [];
  for (let t = 0; t < 12; t++) {
    const rot = (p: readonly number[]): number[] => Array.from({ length: 12 }, (_, i) => at(p, (i - t + 12) % 12));
    cands.push({ tonic: t, minor: false, r: pearson(hist, rot(KS_MAJOR)) });
    cands.push({ tonic: t, minor: true, r: pearson(hist, rot(KS_MINOR)) });
  }
  cands.sort((a, b) => b.r - a.r);
  // Among keys that correlate nearly as well, prefer the one whose scale holds the most material
  // (Krumhansl–Schmuckler alone can pick a key that leaves a whole chord outside it).
  let total = 0;
  for (const x of hist) total += x;
  const fit = (k: Key): number => {
    const m = maskOf(k.tonic, k.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11]);
    let s = 0;
    for (let i = 0; i < 12; i++) if (m & (1 << i)) s += at(hist, i);
    return s / total;
  };
  const top = at(cands, 0).r;
  const best = cands.filter((k) => k.r >= top - 0.15).reduce((a, b) => (b.r + fit(b) > a.r + fit(a) ? b : a));
  // Relative major/minor share a scale: when close, the bass (and the first chord) decides.
  const relTonic = best.minor ? (best.tonic + 3) % 12 : (best.tonic + 9) % 12;
  const rel = cands.find((c) => c.minor !== best.minor && c.tonic === relTonic);
  if (rel && rel.r >= best.r - 0.15 && bassScore(rel.tonic) > bassScore(best.tonic)) return rel;
  return best;
}

function keyScale(k: Key): number {
  const iv = k.minor ? [0, 2, 3, 5, 7, 8, 10, 11] : [0, 2, 4, 5, 7, 9, 11];
  return maskOf(k.tonic, iv);
}

// ---------------------------------------------------------------- per track

interface TrackInfo {
  lane: Lane;
  all: FlatNote[];
  role: string;
  median: number;
  p10: number;
  p90: number;
  /** Per bar: sorted signature of note starts, "" when empty. */
  sigs: string[];
  report: TrackReport;
}

function quantile(sorted: readonly number[], q: number): number {
  return at(sorted, Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1)))));
}

function stepOffset(tick: number): number {
  const off = ((tick % STEP) + STEP) % STEP;
  return off > STEP / 2 ? off - STEP : off;
}

function maxPolyphony(ns: readonly FlatNote[]): { max: number; mean: number } {
  const ev: [number, number][] = [];
  for (const n of ns) { ev.push([n.tick, 1]); ev.push([n.tick + n.dur, -1]); }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0;
  let max = 0;
  let covered = 0;
  let last = 0;
  let sum = 0;
  for (const [t, d] of ev) {
    if (cur > 0) covered += t - last;
    last = t;
    cur += d;
    if (cur > max) max = cur;
  }
  for (const n of ns) sum += n.dur;
  return { max, mean: covered ? sum / covered : 0 };
}

function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (!a.size && !b.size) return 1;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

function analyseTrack(project: Project, lane: Lane, c: Collected, nBars: number, givenRole: string | undefined): TrackInfo {
  const tr = at(project.tracks, lane.track);
  const all = lane.notes.length ? lane.notes : lane.audio;
  const isAudio = !lane.notes.length;
  const beats = Math.max(c.length / PPQ, 1e-9);
  let vs = 0;
  let vmin = Infinity;
  let vmax = -Infinity;
  let onGrid = 0;
  let offSum = 0;
  let swingSum = 0;
  let swingN = 0;
  for (const n of all) {
    vs += n.vel;
    vmin = Math.min(vmin, n.vel);
    vmax = Math.max(vmax, n.vel);
    const o = stepOffset(n.tick);
    if (Math.abs(o) <= TOL) onGrid++;
    offSum += o;
    if (Math.round(n.tick / STEP) % 2 !== 0) { swingSum += o; swingN++; }
  }
  const mean = vs / all.length;
  let vv = 0;
  for (const n of all) vv += (n.vel - mean) ** 2;
  const pitches = all.map((n) => n.pitch).sort((a, b) => a - b);
  const median = quantile(pitches, 0.5);
  const poly = lane.drums || isAudio ? null : maxPolyphony(all);

  let role: string;
  if (givenRole) role = givenRole;
  else if (isAudio) role = 'audio';
  else if (lane.drums) role = all.some((n) => n.pitch === 36 || n.pitch === 37) ? 'drums' : 'perc';
  else if (median < 52 && poly!.mean < 1.5) role = 'bass';
  else if (at(pitches, 0) === at(pitches, pitches.length - 1)) role = 'perc';
  else if (poly!.mean >= 2.5 && all.reduce((s, n) => s + n.dur, 0) / all.length >= BAR / 2) role = 'pad';
  else if (poly!.mean >= 1.8) role = 'chords';
  else role = 'lead';

  // Bar signatures: start offset (10-tick buckets) and pitch.
  const buckets: string[][] = Array.from({ length: nBars }, () => []);
  for (const n of all) {
    const rel = n.tick - c.start;
    const b = Math.floor(rel / BAR);
    if (b >= 0 && b < nBars) at(buckets, b).push(`${Math.round((rel - b * BAR) / TOL)}:${n.pitch}`);
  }
  const sigs = buckets.map((b) => b.sort().join(' '));
  let repetition: number | undefined;
  const filled = buckets.map((b, i) => ({ i, set: new Set(b) })).filter((x) => x.set.size > 0);
  if (filled.length >= 2) {
    let s = 0;
    for (let k = 1; k < filled.length; k++) {
      let best = 0;
      for (let j = Math.max(0, k - 16); j < k && best < 1; j++) best = Math.max(best, jaccard(at(filled, k).set, at(filled, j).set));
      s += best;
    }
    repetition = r2(s / (filled.length - 1));
  }

  const report: TrackReport = {
    track: lane.track + 1,
    name: tr.name,
    ...(tr.instrument ? { device: tr.instrument.kind } : {}),
    ...(tr.mute ? { muted: true as const } : {}),
    role_guess: role,
    notes: all.length,
    ...(!lane.drums && !isAudio ? { range: [String(at(pitches, 0)), String(at(pitches, pitches.length - 1))] as [string, string] } : {}),
    density: r2(all.length / beats),
    velocity: { mean: r2(mean), sd: r2(Math.sqrt(vv / all.length)), min: r2(vmin), max: r2(vmax) },
    timing: { on_grid: r2(onGrid / all.length), mean_offset_ticks: r2(offSum / all.length), ...(swingN ? { swing: r2(swingSum / swingN / STEP) } : {}) },
    ...(poly ? { polyphony: poly.max } : {}),
    ...(repetition !== undefined ? { repetition } : {}),
  };
  if (lane.drums) {
    const v: Record<string, number> = {};
    for (const n of all) {
      const k = DRUM_VOICES[n.pitch - 36] ?? String(n.pitch);
      v[k] = (v[k] ?? 0) + 1;
    }
    report.voices = v;
  }
  return { lane, all, role, median, p10: quantile(pitches, 0.1), p90: quantile(pitches, 0.9), sigs, report };
}

function noteName(p: number, names: readonly string[]): string {
  return `${at(names, pc(p))}${Math.floor(p / 12) - 1}`;
}

// ---------------------------------------------------------------- the report

const barRange = (a: number, b: number): string => (a === b ? `bar ${a}` : `bars ${a}–${b}`);

/** Runs of `true` as [first, last] index pairs. */
function runs(flags: readonly boolean[]): [number, number][] {
  const out: [number, number][] = [];
  let s = -1;
  flags.forEach((f, i) => {
    if (f && s < 0) s = i;
    if (!f && s >= 0) { out.push([s, i - 1]); s = -1; }
  });
  if (s >= 0) out.push([s, flags.length - 1]);
  return out;
}

/** Longest span of bars where bar i equals bar i - p (non-empty), as [firstBar, lastBar, p]. */
function longestRepeat(sigs: readonly string[], periods: readonly number[]): [number, number, number] | null {
  let best: [number, number, number] | null = null;
  for (const p of periods) {
    let runStart = -1;
    for (let i = p; i <= sigs.length; i++) {
      const ok = i < sigs.length && at(sigs, i) !== '' && at(sigs, i) === at(sigs, i - p);
      if (ok && runStart < 0) runStart = i - p;
      if (!ok && runStart >= 0) {
        const span: [number, number, number] = [runStart, i - 1, p];
        if (!best || span[1] - span[0] > best[1] - best[0]) best = span;
        runStart = -1;
      }
    }
  }
  return best;
}

export function analyseMusic(project: Project, opts: MusicOptions): MusicReport {
  const c = collect(project, opts);
  const nBars = Math.ceil(c.length / BAR);
  const firstBar = Math.floor(c.start / BAR) + 1;
  const songBar = (i: number): number => firstBar + i;
  const base: MusicReport = {
    scope: c.label,
    bars: nBars,
    ...(firstBar !== 1 ? { first_bar: firstBar } : {}),
    bpm: project.bpm,
    ...(project.swing > 0 ? { project_swing: r2(project.swing) } : {}),
    tracks: [],
    observations: [],
  };
  const lanes = c.lanes.filter((l) => l.notes.length || l.audio.length);
  if (!lanes.length || nBars === 0) {
    base.observations.push(c.length === 0 ? 'No clip or region in scope.' : 'No notes in scope.');
    return base;
  }
  const melodic = lanes.filter((l) => !l.drums && l.notes.length);
  const infos = lanes.map((l) => analyseTrack(project, l, c, nBars, opts.roles?.[l.track]));
  // Harmony comes from the accompaniment: a lead line (or a one-pitch trigger) only when nothing else plays.
  const accomp = infos.filter((t) => !t.lane.drums && t.lane.notes.length && t.role !== 'lead' && t.role !== 'perc').map((t) => t.lane);
  const harmonic = new Set(accomp.length ? accomp : melodic);

  // Harmony: pitch-class weight per half bar, by duration (overlap with the half).
  const nHalves = nBars * 2;
  const hw: number[][] = Array.from({ length: nHalves }, () => new Array<number>(12).fill(0));
  const lowStrong = new Array<number>(nHalves).fill(Infinity);
  const lowAny = new Array<number>(nHalves).fill(Infinity);
  const hist = new Array<number>(12).fill(0);
  for (const l of melodic) for (const n of l.notes) {
    hist[pc(n.pitch)]! += n.dur * n.vel;
    if (!harmonic.has(l)) continue;
    const s = n.tick - c.start;
    const e = s + n.dur;
    for (let h = Math.max(0, Math.floor(s / HALF)), hMax = Math.min(nHalves - 1, Math.floor((e - 1) / HALF)); h <= hMax; h++) {
      const ov = Math.min(e, (h + 1) * HALF) - Math.max(s, h * HALF);
      if (ov <= 0) continue;
      at(hw, h)[pc(n.pitch)]! += ov;
      if (n.pitch < at(lowAny, h)) lowAny[h] = n.pitch;
      if (ov >= HALF / 8 && n.pitch < at(lowStrong, h)) lowStrong[h] = n.pitch;
    }
  }
  const bassOf = (...hs: number[]): number => {
    let s = Infinity;
    let a = Infinity;
    for (const h of hs) { s = Math.min(s, at(lowStrong, h)); a = Math.min(a, at(lowAny, h)); }
    const p = Number.isFinite(s) ? s : a;
    return Number.isFinite(p) ? pc(p) : -1;
  };
  const barBass = Array.from({ length: nBars }, (_, b) => bassOf(2 * b, 2 * b + 1));
  const firstBass = barBass.find((x) => x >= 0) ?? -1;
  // The bass anchors the key: each half bar's bass counts once more (chord tones shared by
  // every chord, like E in Am9 | Fmaj7 | Cmaj7 | G6, otherwise pull the estimate).
  let velSum = 0;
  let velN = 0;
  for (const l of harmonic) for (const n of l.notes) { velSum += n.vel; velN++; }
  for (let h = 0; h < nHalves; h++) {
    const b = bassOf(h);
    if (b >= 0) hist[b]! += HALF * (velN ? velSum / velN : 1);
  }
  const key = estimateKey(hist, (t) => {
    let s = 0;
    for (const b of barBass) if (b === t) s++;
    return s + (firstBass === t ? 0.5 : 0);
  });
  const flatKey = !!key && (key.minor ? [2, 7, 0, 5, 10, 3] : [5, 10, 3, 8, 1, 6]).includes(key.tonic);
  const names = flatKey ? FLAT : SHARP;

  // Chords per bar, split at the half bar when the halves disagree.
  const chords: string[] = [];
  const tension: number[] = [];
  /** Chord per half bar (both halves share the bar chord when unsplit). */
  const halfChord: (Chord | null)[] = [];
  for (let b = 0; b < nBars; b++) {
    const h0 = at(hw, 2 * b);
    const h1 = at(hw, 2 * b + 1);
    const w = h0.map((x, i) => x + at(h1, i));
    const whole = matchChord(w, at(barBass, b), names);
    const c0 = matchChord(h0, bassOf(2 * b), names);
    const c1 = matchChord(h1, bassOf(2 * b + 1), names);
    if (c0 && c1 && c0.base !== c1.base && pcOverlap(h0, h1) < 0.5) {
      chords.push(`${c0.name},${c1.name}`);
      halfChord.push(c0, c1);
    } else {
      chords.push(whole?.name ?? 'N.C.');
      halfChord.push(whole, whole);
    }
    let tot = 0;
    let out = 0;
    const ch0 = at(halfChord, 2 * b);
    const ch1 = at(halfChord, 2 * b + 1);
    for (let i = 0; i < 12; i++) {
      tot += at(w, i);
      const inChord = ((ch0?.mask ?? 0) & (1 << i)) || ((ch1?.mask ?? 0) & (1 << i));
      if (!inChord) out += at(h0, i) * (ch0 ? 1 : 0) + at(h1, i) * (ch1 ? 1 : 0);
    }
    tension.push(tot ? r2(Math.min(1, 0.5 * (out / tot) + 0.5 * dissonance(w))) : 0);
  }
  const hasHarmony = chords.some((x) => x !== 'N.C.');

  // Tracks.
  for (const t of infos) {
    const r = t.report.range;
    if (r) t.report.range = [noteName(Number(r[0]), names), noteName(Number(r[1]), names)];
  }
  const melInfos = infos.filter((t) => !t.lane.drums && t.lane.notes.length);
  const byRole = (r: string): TrackInfo | undefined => melInfos.find((t) => opts.roles?.[t.lane.track] === r) ?? melInfos.filter((t) => t.role === r).sort((a, b) => (r === 'bass' ? a.median - b.median : b.median - a.median))[0];
  // Fallbacks: the lowest single-line track is the bass; the highest other single-line track the lead.
  const line = (t: TrackInfo): boolean => t.role !== 'pad' && t.role !== 'chords' && t.role !== 'perc' && t.all.length >= 4;
  const bass = byRole('bass') ?? (melInfos.length >= 2 ? [...melInfos].filter(line).sort((a, b) => a.median - b.median)[0] : undefined);
  const lead = byRole('lead') ?? [...melInfos].filter((t) => t !== bass && line(t)).sort((a, b) => b.median - a.median)[0];

  const report: MusicReport = { ...base, tracks: infos.map((t) => t.report) };
  if (key) {
    report.estimated_key = `${at(key.minor ? MINOR_NAMES : MAJOR_NAMES, key.tonic)} ${key.minor ? 'minor' : 'major'}`;
    report.key_confidence = r2(Math.max(0, Math.min(1, key.r)));
  }
  if (hasHarmony) {
    report.progression = progression(chords);
    report.chords = chords;
    report.harmonic_tension = tension;
  }

  // Register overlap.
  const overlaps: { tracks: [number, number]; semitones: number }[] = [];
  for (let i = 0; i < melInfos.length; i++) for (let j = i + 1; j < melInfos.length; j++) {
    const a = at(melInfos, i);
    const b = at(melInfos, j);
    const ov = Math.min(a.p90, b.p90) - Math.max(a.p10, b.p10);
    if (ov >= 6) overlaps.push({ tracks: [a.lane.track + 1, b.lane.track + 1], semitones: ov });
  }
  if (overlaps.length) report.register_overlap = overlaps;

  const obs = report.observations;

  // Kick and bass.
  const kicks: number[] = [];
  for (const l of lanes) if (l.drums) for (const n of l.notes) if (n.pitch === 36) kicks.push(n.tick);
  if (kicks.length && bass) {
    const starts = bass.lane.notes.map((n) => n.tick);
    let together = 0;
    for (const k of kicks) {
      let lo = 0;
      let hi = starts.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (at(starts, m) < k - TOL) lo = m + 1; else hi = m; }
      if (lo < starts.length && at(starts, lo) <= k + TOL) together++;
    }
    const share = together / kicks.length;
    report.kick_bass = { kicks: kicks.length, together, share: r2(share), bass_track: bass.lane.track + 1 };
    obs.push(`Bass (track ${bass.lane.track + 1}) and kick start together on ${Math.round(share * 100)}% of kick hits (${together} of ${kicks.length}).`);
  }

  // Repetition over long spans (only meaningful past a few bars).
  if (nBars >= 8) {
    for (const t of infos) {
      if (t === lead) {
        const rep = longestRepeat(t.sigs, [1, 2, 4, 8]);
        if (rep && rep[1] - rep[0] + 1 >= 8) {
          const len = rep[1] - rep[0] + 1;
          obs.push(`Lead melody (track ${t.lane.track + 1}) repeats ${rep[2] === 1 ? 'the same bar' : `${rep[2] === 8 ? 'an' : 'a'} ${rep[2]}-bar phrase`} unchanged for ${len} bars (${barRange(songBar(rep[0]), songBar(rep[1]))}).`);
        }
        continue;
      }
      const rep = longestRepeat(t.sigs, [1]);
      if (rep && rep[1] - rep[0] + 1 >= 8) obs.push(`Track ${t.lane.track + 1} never changes between bars ${songBar(rep[0])} and ${songBar(rep[1])}.`);
    }
  }

  // Silence: no new note starts for 4+ bars (timeline).
  if (opts.scope.kind === 'timeline') {
    const active = new Array<boolean>(nBars).fill(false);
    for (const l of lanes) for (const n of [...l.notes, ...l.audio]) {
      const b = Math.floor((n.tick - c.start) / BAR);
      if (b >= 0 && b < nBars) active[b] = true;
    }
    for (const [a, b] of runs(active.map((x) => !x))) {
      if (b - a + 1 >= 4) obs.push(`No new note starts in ${barRange(songBar(a), songBar(b))} (${b - a + 1} bars).`);
    }
  }

  // Sustains across chord changes.
  if (hasHarmony) {
    const changes: { tick: number; mask: number }[] = [];
    for (let h = 1; h < nHalves; h++) {
      const prev = at(halfChord, h - 1);
      const cur = at(halfChord, h);
      if (prev && cur && prev.name !== cur.name) changes.push({ tick: c.start + h * HALF, mask: cur.mask });
    }
    if (changes.length) {
      const parts: string[] = [];
      for (const t of melInfos) {
        let n = 0;
        for (const note of t.lane.notes) {
          const e = note.tick + note.dur;
          let lo = 0;
          let hi = changes.length;
          while (lo < hi) { const m = (lo + hi) >> 1; if (at(changes, m).tick <= note.tick) lo = m + 1; else hi = m; }
          for (let i = lo; i < changes.length && at(changes, i).tick < e; i++) {
            if (!(at(changes, i).mask & (1 << pc(note.pitch)))) { n++; break; }
          }
        }
        if (n >= 2) parts.push(`track ${t.lane.track + 1}: ${n} notes`);
      }
      if (parts.length) obs.push(`Several sustained notes extend beyond chord changes into chords without their pitch (${parts.join('; ')}).`);
    }
  }

  // Same-pitch overlaps (stuck or doubled notes).
  for (const t of melInfos) {
    const byPitch = new Map<number, FlatNote[]>();
    for (const n of t.lane.notes) {
      const a = byPitch.get(n.pitch);
      if (a) a.push(n); else byPitch.set(n.pitch, [n]);
    }
    let n = 0;
    for (const a of byPitch.values()) {
      let end = -Infinity;
      for (const x of a) { if (x.tick < end) n++; end = Math.max(end, x.tick + x.dur); }
    }
    if (n) obs.push(`Stuck or overlapping notes: track ${t.lane.track + 1} has ${n} same-pitch overlap${n === 1 ? '' : 's'}.`);
  }

  // Flat velocity.
  for (const t of infos) {
    const v = t.report.velocity;
    if (t.all.length < 8) continue;
    if (v.max - v.min < 0.005) obs.push(`Velocity is flat on track ${t.lane.track + 1} (all ${v.min}).`);
    else if (v.sd < 0.02) obs.push(`Velocity barely varies on track ${t.lane.track + 1} (${v.min}–${v.max}).`);
  }

  // Melody and bass crossing.
  if (lead && bass && lead !== bass) {
    const lmin = new Array<number>(nBars).fill(Infinity);
    const bmax = new Array<number>(nBars).fill(-Infinity);
    for (const n of lead.lane.notes) { const b = Math.floor((n.tick - c.start) / BAR); if (b >= 0 && b < nBars) lmin[b] = Math.min(at(lmin, b), n.pitch); }
    for (const n of bass.lane.notes) { const b = Math.floor((n.tick - c.start) / BAR); if (b >= 0 && b < nBars) bmax[b] = Math.max(at(bmax, b), n.pitch); }
    const cross = runs(lmin.map((x, i) => x < at(bmax, i)));
    if (cross.length) {
      const where = cross.slice(0, 3).map(([a, b]) => barRange(songBar(a), songBar(b))).join(', ');
      obs.push(`Melody (track ${lead.lane.track + 1}) and bass (track ${bass.lane.track + 1}) cross register in ${where}${cross.length > 3 ? ' and elsewhere' : ''}.`);
    }
  }

  // Outside the key.
  if (key) {
    const scale = keyScale(key);
    const parts: string[] = [];
    for (const t of melInfos) {
      let n = 0;
      const pcs = new Set<number>();
      for (const note of t.lane.notes) if (!(scale & (1 << pc(note.pitch)))) { n++; pcs.add(pc(note.pitch)); }
      if (n >= 2) parts.push(`track ${t.lane.track + 1}, ${n} notes (${[...pcs].sort((a, b) => a - b).map((p) => at(names, p)).join(', ')})`);
    }
    if (parts.length) obs.push(`Notes outside the estimated key: ${parts.join('; ')}.`);
  }

  // Motifs of the lead.
  if (lead) {
    const m = motifs(lead.lane.notes, c.start, firstBar, names);
    if (m.length) report.motifs = m;
  }

  if (opts.scope.kind === 'timeline') {
    const secs = sections(project, lanes, c, nBars);
    if (secs.length > 1) report.arrangement = secs;
  }

  if (!melInfos.length && !obs.length) obs.push('Only drums or audio in scope: no pitched material.');
  if (obs.length > 14) obs.length = 14;
  return report;
}

/**
 * The chords per bar, compressed: runs and repeated cycles are written once with
 * a count, e.g. "(Bbmaj9 | Am9 | Dm9 | C9) x4 | Gm9 x2".
 */
function progression(chords: readonly string[]): string {
  const out: string[] = [];
  const n = chords.length;
  const same = (i: number, j: number, p: number): boolean => {
    for (let k = 0; k < p; k++) if (at(chords, i + k) !== at(chords, j + k)) return false;
    return true;
  };
  let i = 0;
  while (i < n) {
    let best = { p: 0, k: 1 };
    for (let p = 1; p <= 8 && i + 2 * p <= n; p++) {
      let k = 1;
      while (i + (k + 1) * p <= n && same(i, i + k * p, p)) k++;
      if (k >= 2 && p * k > best.p * best.k) best = { p, k };
    }
    if (best.p === 0) { out.push(at(chords, i)); i++; continue; }
    const inner = runLength(chords.slice(i, i + best.p));
    out.push(best.p === 1 ? `${at(chords, i)} x${best.k}` : `(${inner}) x${best.k}`);
    i += best.p * best.k;
  }
  return out.join(' | ');
}

function runLength(xs: readonly string[]): string {
  const out: string[] = [];
  let k = 0;
  xs.forEach((x, i) => {
    k++;
    if (xs[i + 1] !== x) { out.push(k > 1 ? `${x} x${k}` : x); k = 0; }
  });
  return out.join(' | ');
}

function motifs(notes: readonly FlatNote[], start: number, firstBar: number, names: readonly string[]): MotifReport[] {
  // Top line: the highest note at each onset.
  const line: FlatNote[] = [];
  for (const n of notes) {
    const last = line[line.length - 1];
    if (last && last.tick === n.tick) { if (n.pitch > last.pitch) line[line.length - 1] = n; } else line.push(n);
  }
  if (line.length > 4000) line.length = 4000;
  const L = line.length >= 20 ? 5 : 4;
  if (line.length < L * 2) return [];
  const map = new Map<string, number[]>();
  for (let i = 0; i + L <= line.length; i++) {
    const iv: string[] = [];
    const rh: string[] = [];
    for (let j = i + 1; j < i + L; j++) {
      const d = at(line, j).pitch - at(line, j - 1).pitch;
      iv.push(d > 0 ? `+${d}` : String(d));
      rh.push(String(Math.round((at(line, j).tick - at(line, j - 1).tick) / STEP)));
    }
    const k = `${iv.join(' ')} / ${rh.join(' ')}`;
    const a = map.get(k);
    if (!a) map.set(k, [i]);
    else if (i - at(a, a.length - 1) >= L) a.push(i);
  }
  const cands = [...map.entries()].filter(([, v]) => v.length >= 2).sort((a, b) => b[1].length - a[1].length || at(a[1], 0) - at(b[1], 0));
  const picked: { key: string; pos: number[] }[] = [];
  const covered = new Set<number>();
  for (const [key, pos] of cands) {
    if (picked.length >= 3) break;
    const shifted = pos.filter((p) => covered.has(p)).length;
    if (shifted > pos.length / 2) continue;
    picked.push({ key, pos });
    for (const p of pos) for (let d = -(L - 1); d <= L - 1; d++) covered.add(p + d);
  }
  return picked.map(({ key, pos }) => {
    const bars = [...new Set(pos.map((p) => firstBar + Math.floor((at(line, p).tick - start) / BAR)))].slice(0, 8);
    return { shape: key, start: noteName(at(line, at(pos, 0)).pitch, names), count: pos.length, bars };
  });
}

function sections(project: Project, lanes: readonly Lane[], c: Collected, nBars: number): SectionReport[] {
  const end = c.start + c.length;
  const marks = [...(project.arrangement?.markers ?? [])].filter((m) => m.tick > c.start && m.tick < end).sort((a, b) => a.tick - b.tick);
  const startMark = (project.arrangement?.markers ?? []).filter((m) => m.tick <= c.start).sort((a, b) => b.tick - a.tick)[0];
  const bounds: { tick: number; name?: string }[] = [];
  if (marks.length) {
    bounds.push({ tick: c.start, ...(startMark ? { name: startMark.name } : {}) });
    for (const m of marks) if (m.tick !== at(bounds, bounds.length - 1).tick) bounds.push({ tick: m.tick, name: m.name });
  } else {
    for (let b = 0; b < nBars; b += 8) bounds.push({ tick: c.start + b * BAR });
  }
  const n = bounds.length;
  const count = Array.from({ length: n }, () => ({ notes: 0, vel: 0, tracks: new Set<number>() }));
  const ticks = bounds.map((b) => b.tick);
  for (const l of lanes) for (const note of [...l.notes, ...l.audio]) {
    let lo = 0;
    let hi = n;
    while (lo < hi) { const m = (lo + hi) >> 1; if (at(ticks, m) <= note.tick) lo = m + 1; else hi = m; }
    const s = at(count, Math.max(0, lo - 1));
    s.notes++; s.vel += note.vel; s.tracks.add(l.track + 1);
  }
  const raw = count.map((s, i) => {
    const a = at(ticks, i);
    const b = i + 1 < n ? at(ticks, i + 1) : end;
    const beats = Math.max((b - a) / PPQ, 1e-9);
    const density = s.notes / beats;
    return { density, e: s.tracks.size * density * (s.notes ? s.vel / s.notes : 0), a, b };
  });
  const maxE = Math.max(...raw.map((x) => x.e), 1e-9);
  const out: SectionReport[] = [];
  raw.forEach((x, i) => {
    const s = at(count, i);
    const tracks = [...s.tracks].sort((p, q) => p - q);
    const prev = i ? at(count, i - 1).tracks : null;
    const sec: SectionReport = {
      ...(at(bounds, i).name ? { name: at(bounds, i).name } : {}),
      bars: `${Math.floor(x.a / BAR) + 1}-${Math.ceil(x.b / BAR)}`,
      tracks,
      density: r2(x.density),
      energy: r2(x.e / maxE),
    };
    if (prev) {
      const inn = tracks.filter((t) => !prev.has(t));
      const outt = [...prev].filter((t) => !s.tracks.has(t)).sort((p, q) => p - q);
      if (inn.length) sec.in = inn;
      if (outt.length) sec.out = outt;
      sec.contrast = r2(Math.abs(sec.energy - at(out, i - 1).energy));
    }
    out.push(sec);
  });
  return out;
}
