/**
 * Fingering intelligence (LI-001 §10.4, §10.10, §10.11): which string plays each note, where the
 * fretting hand is, which plucking finger is used, and when an overlap is a hammer-on, pull-off or
 * slide. Pure decisions with no DSP, so a passage can be planned and checked without rendering.
 *
 * Decisions depend only on the performance (notes, their overlaps and the hand's position), never on
 * how loud anything is, and the hand returns to rest after a pause (`REST`), so a phrase plays the same
 * from wherever playback starts at its beginning. Problems (no free string, an unreachable stretch, a
 * note outside the instrument) are returned for the device to report; nothing here drops a note.
 */
import type { Art } from './params.ts';

export interface Board {
  /** Open strings, MIDI, lowest first. */
  readonly open: readonly number[];
  readonly frets: number;
  readonly fretted: boolean;
  /** Frets the hand covers without a shift. */
  readonly span: number;
  /** Thumb and i m a by string (guitar), or alternating fingers (bass). */
  readonly hand: 'alt' | 'pima';
}

export type Transition = 'pluck' | 'hammer' | 'pull' | 'slide';
/** Plucking fingers: thumb, index, middle, ring. */
export type Finger = 0 | 1 | 2 | 3;
export const FINGER_NAMES = ['thumb', 'index', 'middle', 'ring'] as const;

export interface Request {
  readonly note: number;
  /** Explicit string, 0-based from the lowest, or -1 for automatic. */
  readonly string: number;
  readonly art: Art;
  /** Explicit finger (0–3) or -1. */
  readonly finger: number;
}

export interface Assignment {
  note: number;
  /** String index (lowest = 0). A ghost plays on an extra string tuned like this one. */
  string: number;
  /** Semitones above the open string (negative or past the last fret when played out of range). */
  fret: number;
  ghost: boolean;
  transition: Transition;
  /** The note the string was sounding before a transition, or -1. */
  from: number;
  /** Frets the hand moved to reach this note (0 for an open string or the same position). */
  shift: number;
  finger: Finger;
  /** Whether the transition was asked for (true) or inferred from overlap (false). */
  explicit: boolean;
}

export type ProblemKind = 'conflict' | 'stretch' | 'range' | 'override' | 'transition';
export interface Problem {
  readonly kind: ProblemKind;
  readonly note: number;
  readonly detail: string;
  /** What a player following the instrument's constraints would do instead (conflict, range). */
  readonly alternative?: { readonly note: number; readonly string: number; readonly steal: boolean; readonly detail: string };
}

export interface PlanOptions {
  /** 0 never infer legato … 1 infer it readily (LEGATO and the model's inclination). */
  readonly legato: number;
  /** Every note gets its own string-like voice (no physical limit). */
  readonly unconstrained: boolean;
  /** Fingers per alternation (1–3), or 0 for the model's hand. */
  readonly fingers: number;
  /** The technique is the thumb or a pick: the same "finger" for every note. */
  readonly single: Finger | -1;
}

/** Seconds a string may still be ringing for an explicit slide, hammer-on or pull-off without overlap. */
const RINGING = 0.3;
/** Notes within this of one another (s) are one chord, never a legato transition. */
export const CHORD = 0.03;
/** A pause after which the hand returns to rest (the same as `StableVariation`'s phrase rest). */
export const REST = 1.5;

const BIG = 1e6;

export class Fingering {
  board: Board;
  /** Note held on each string (-1 none), when it began, and when it was released. */
  readonly held: number[] = [];
  readonly since: number[] = [];
  readonly last: number[] = [];
  readonly released: number[] = [];
  /** Index finger's fret (1 = first position). */
  hand = 1;
  private altIndex = 0;
  private lastString = -1;
  private lastFinger: Finger = 1;
  private activity = -Infinity;
  private lastChord = -Infinity;
  private down = true;

  constructor(board: Board, readonly sampleRate: number) { this.board = board; this.setBoard(board); }

  setBoard(b: Board): void {
    this.board = b;
    const n = b.open.length;
    this.held.length = n; this.since.length = n; this.last.length = n; this.released.length = n;
    this.held.fill(-1); this.since.fill(-Infinity); this.last.fill(-1); this.released.fill(-Infinity);
    this.rest();
  }

  /** The hand at rest: first position, no alternation in progress (also after a pause, a panic, a load). */
  rest(): void { this.hand = 1; this.altIndex = 0; this.lastString = -1; this.lastFinger = 1; this.down = true; this.lastChord = -Infinity; }

  reset(): void { this.held.fill(-1); this.since.fill(-Infinity); this.last.fill(-1); this.released.fill(-Infinity); this.activity = -Infinity; this.rest(); }

  /** Whether any string is held down. */
  anyHeld(): boolean { for (const h of this.held) if (h >= 0) return true; return false; }

  /** A performer's decision put `note` on string s (a stolen string, a revoiced note). */
  occupy(s: number, note: number, frame: number): void {
    if (s < 0 || s >= this.held.length) return;
    this.held[s] = note; this.last[s] = note; this.since[s] = frame;
  }

  /** A note-off: frees the string holding `note` (returns it, or -1). */
  release(note: number, frame: number): number {
    this.touch(frame);
    for (let s = 0; s < this.held.length; s++) if (this.held[s] === note) { this.held[s] = -1; this.released[s] = frame; return s; }
    return -1;
  }

  private touch(frame: number): void {
    if (frame - this.activity >= REST * this.sampleRate && !this.anyHeld()) this.rest();
    this.activity = frame;
  }

  /** Fret of `note` on string s, or NaN when it cannot be played there. */
  fretOn(s: number, note: number): number {
    const f = note - this.board.open[s]!;
    return f >= 0 && f <= this.board.frets ? f : NaN;
  }

  /** The cost of playing `note` on string s with the index finger at fret h. */
  cost(s: number, note: number, h: number): number {
    const f = this.fretOn(s, note);
    if (Number.isNaN(f)) return BIG;
    const span = this.board.span;
    let c: number;
    if (f === 0) c = this.board.fretted ? (h > 5 ? 1.2 : 0.15) : (h > 5 ? 0.9 : 0.2);
    else {
      const lo = Math.max(1, h); const hi = lo + span;
      c = f >= lo && f <= hi ? 0 : 3 + 0.6 * (f < lo ? lo - f : f - hi);
      // Low positions on the higher strings are preferred; a high fret on a thick string costs more.
      c += 0.05 * f + (f > 12 ? 0.12 * (f - 12) : 0) + (f > 7 ? 0.03 * (f - 7) * (this.board.open.length - 1 - s === 0 ? 0 : 0.5) : 0);
    }
    return c;
  }

  /**
   * Plan a batch of simultaneous note-ons (one chord, or one note). Writes one assignment per request
   * into `out` (same order) and any problems into `problems`.
   */
  plan(batch: readonly Request[], frame: number, o: PlanOptions, out: Assignment[], problems: Problem[]): void {
    this.touch(frame);
    out.length = 0;
    const n = this.board.open.length;
    const sr = this.sampleRate;
    // ---- legato: a single note while another is held on a string it can reach ----
    if (batch.length === 1 && !o.unconstrained) {
      const r = batch[0]!;
      const leg = this.transition(r, frame, o);
      if (leg) { out.push(leg); this.commit(out, frame, o); return; }
      if (r.art === 'HAM' || r.art === 'PUL' || r.art === 'SLD') {
        problems.push({ kind: 'transition', note: r.note, detail: `${r.art === 'HAM' ? 'hammer-on' : r.art === 'PUL' ? 'pull-off' : 'slide'} to ${nm(r.note)} with no ringing string to move from: plucked` });
      }
    }
    // ---- occupied strings: held by notes outside this batch ----
    let busy = 0;
    if (!o.unconstrained) for (let s = 0; s < n; s++) if (this.held[s]! >= 0) busy |= 1 << s;
    // ---- the hand position and strings that cost least (exact over strings × positions) ----
    const notes = batch.map((r) => r.note);
    const allowed = batch.map((r) => {
      if (r.string >= 0 && r.string < n && !Number.isNaN(this.fretOn(r.string, r.note))) return 1 << r.string;
      if (r.string >= 0) problems.push({ kind: 'override', note: r.note, detail: `${nm(r.note)} cannot be played on string ${n - Math.min(n - 1, r.string)} (${nm(this.board.open[Math.min(n - 1, r.string)]!)}): chosen automatically` });
      return (1 << n) - 1;
    });
    let best = { cost: Infinity, h: this.hand, pick: [] as number[] };
    const maxH = Math.max(1, this.board.frets - this.board.span);
    const pick: number[] = new Array(batch.length).fill(-1);
    const bestPick: number[] = new Array(batch.length).fill(-1);
    for (let h = 1; h <= maxH; h++) {
      const shiftCost = h === this.hand ? 0 : 0.6 + 0.3 * Math.abs(h - this.hand);
      let bc = Infinity;
      // Depth-first over notes, distinct free strings, a skipped note costing a lot (it is a conflict).
      const go = (i: number, used: number, acc: number): void => {
        if (acc >= bc) return;
        if (i === batch.length) { bc = acc; for (let k = 0; k < pick.length; k++) bestPick[k] = pick[k]!; return; }
        for (let s = 0; s < n; s++) {
          if (!(allowed[i]! & (1 << s)) || (used & (1 << s)) || (!o.unconstrained && (busy & (1 << s)))) continue;
          const c = this.cost(s, notes[i]!, h);
          if (c >= BIG) continue;
          pick[i] = s;
          go(i + 1, o.unconstrained ? used : used | (1 << s), acc + c);
        }
        pick[i] = -1;
        go(i + 1, used, acc + 1000);
      };
      go(0, 0, 0);
      const fretted = bestPick.some((s, i) => s >= 0 && notes[i]! - this.board.open[s]! > 0);
      const total = bc + (fretted ? shiftCost : 0);
      if (total < best.cost - 1e-9) best = { cost: total, h, pick: bestPick.slice() };
    }
    // ---- assignments, and problems for what could not be placed ----
    const used = new Set<number>();
    for (const s of best.pick) if (s >= 0) used.add(s);
    for (let i = 0; i < batch.length; i++) {
      const r = batch[i]!; const s = best.pick[i] ?? -1;
      if (s >= 0) { out.push(this.make(r, s, false)); continue; }
      // Out of range on every string?
      let any = false;
      for (let k = 0; k < n; k++) if (!Number.isNaN(this.fretOn(k, r.note))) any = true;
      const nearest = r.note < this.board.open[0]! ? 0 : n - 1;
      if (!any) {
        const oct = this.octaveInto(r.note);
        problems.push({
          kind: 'range', note: r.note,
          detail: `${nm(r.note)} is outside the instrument (${nm(this.board.open[0]!)}–${nm(this.board.open[n - 1]! + this.board.frets)})`,
          ...(oct !== null ? { alternative: { note: oct, string: -1, steal: false, detail: `played an octave ${oct > r.note ? 'up' : 'down'} as ${nm(oct)}` } } : {}),
        });
        out.push(this.make(r, nearest, true));
        continue;
      }
      // A conflict: every string that can play it is taken.
      let ghost = -1; let gc = Infinity;
      for (let k = 0; k < n; k++) { const c = this.cost(k, r.note, best.h); if (c < gc) { gc = c; ghost = k; } }
      const holder = (k: number): string => nm(used.has(k) ? batch[best.pick.indexOf(k)]?.note ?? -1 : this.held[k]!);
      const holders = [...Array(n).keys()].filter((k) => !Number.isNaN(this.fretOn(k, r.note))).map(holder);
      let alt: Problem['alternative'];
      for (const d of [12, -12, 24, -24]) {
        const m = r.note + d;
        for (let k = 0; k < n && !alt; k++) if (!used.has(k) && !(busy & (1 << k)) && !Number.isNaN(this.fretOn(k, m))) alt = { note: m, string: k, steal: false, detail: `${nm(r.note)} moved an octave ${d > 0 ? 'up' : 'down'} to ${nm(m)} on string ${n - k}` };
        if (alt) break;
      }
      alt ??= { note: r.note, string: ghost, steal: true, detail: `${nm(r.note)} takes string ${n - ghost} from ${holder(ghost)}, which stops` };
      problems.push({ kind: 'conflict', note: r.note, detail: `no free string for ${nm(r.note)}: ${holders.join(', ')} already ${holders.length === 1 ? 'holds the only string' : 'hold every string'} that reaches it`, alternative: alt });
      out.push(this.make(r, ghost, true));
    }
    // ---- a stretch the hand cannot make ----
    if (!o.unconstrained && batch.length > 1) {
      let lo = Infinity; let hi = -Infinity;
      for (const a of out) if (!a.ghost && a.fret > 0) { lo = Math.min(lo, a.fret); hi = Math.max(hi, a.fret); }
      if (hi - lo > this.board.span + 1) problems.push({ kind: 'stretch', note: batch[0]!.note, detail: `chord ${batch.map((r) => nm(r.note)).join(' ')} needs a stretch of ${hi - lo + 1} frets (frets ${lo}–${hi})` });
    }
    // The hand moves to cover what it frets.
    const prev = this.hand;
    let lo = Infinity;
    for (const a of out) if (!a.ghost && a.fret > 0) lo = Math.min(lo, a.fret);
    if (lo < Infinity) {
      const span = this.board.span;
      let hi = -Infinity; for (const a of out) if (!a.ghost && a.fret > 0) hi = Math.max(hi, a.fret);
      if (lo < Math.max(1, this.hand) || hi > Math.max(1, this.hand) + span) this.hand = Math.max(1, Math.min(best.h, lo));
    }
    const shift = Math.abs(this.hand - prev);
    for (const a of out) if (!a.ghost && a.fret > 0) a.shift = shift;
    this.fingers(batch, out, o, frame, sr);
    this.commit(out, frame, o);
  }

  /** An octave of `note` the instrument can play, nearest first, or null. */
  private octaveInto(note: number): number | null {
    for (const d of [12, -12, 24, -24, 36, -36]) for (let s = 0; s < this.board.open.length; s++) if (!Number.isNaN(this.fretOn(s, note + d))) return note + d;
    return null;
  }

  private make(r: Request, s: number, ghost: boolean): Assignment {
    return { note: r.note, string: s, fret: r.note - this.board.open[s]!, ghost, transition: 'pluck', from: -1, shift: 0, finger: 1, explicit: false };
  }

  /** A hammer-on, pull-off or slide for a single note, if one applies. */
  private transition(r: Request, frame: number, o: PlanOptions): Assignment | null {
    const n = this.board.open.length; const sr = this.sampleRate;
    const explicit = r.art === 'HAM' || r.art === 'PUL' || r.art === 'SLD';
    if (!explicit && (r.art !== 'AUT' || !(o.legato > 0))) return null;
    const reach = explicit ? 24 : Math.round(1 + 11 * o.legato);
    let best: Assignment | null = null; let bc = Infinity;
    for (let s = 0; s < n; s++) {
      if (r.string >= 0 && r.string !== s) continue;
      const f = this.fretOn(s, r.note);
      if (Number.isNaN(f)) continue;
      const h = this.held[s]!;
      let from = -1;
      if (h >= 0 && frame - this.since[s]! > CHORD * sr) from = h;
      else if (explicit && h < 0 && this.last[s]! >= 0 && frame - this.released[s]! < RINGING * sr) from = this.last[s]!;
      if (from < 0 || from === r.note) continue;
      const iv = r.note - from;
      if (Math.abs(iv) > reach) continue;
      // A slide needs a finger on the string at both ends; an open string can only be hammered from or pulled to.
      const fromFret = from - this.board.open[s]!;
      const near = this.board.fretted ? 4 : 2;
      const slide = r.art === 'SLD' || (r.art !== 'HAM' && r.art !== 'PUL' && Math.abs(iv) > near);
      if (slide && (fromFret <= 0 || f <= 0)) continue;
      if (r.art === 'HAM' && (iv < 0 || f <= 0)) continue;
      if (r.art === 'PUL' && (iv > 0 || fromFret <= 0)) continue;
      const c = Math.abs(iv) + 0.1 * f;
      if (c < bc) {
        bc = c;
        let t: Transition;
        if (r.art === 'HAM') t = 'hammer'; else if (r.art === 'PUL') t = 'pull'; else if (r.art === 'SLD') t = 'slide';
        else t = slide ? 'slide' : iv > 0 ? 'hammer' : 'pull';
        best = { note: r.note, string: s, fret: f, ghost: false, transition: t, from, shift: 0, finger: this.lastFinger, explicit };
      }
    }
    if (best) {
      const prev = this.hand;
      if (best.fret > 0 && (best.fret < this.hand || best.fret > this.hand + this.board.span)) this.hand = Math.max(1, best.fret - (best.transition === 'slide' ? 1 : 0));
      best.shift = Math.abs(this.hand - prev);
    }
    return best;
  }

  /** Plucking fingers for a batch (§10.5, §10.11): thumb and i m a by string, or alternation. */
  private fingers(batch: readonly Request[], out: Assignment[], o: PlanOptions, _frame: number, _sr: number): void {
    const n = this.board.open.length;
    const order = out.map((_, i) => i).sort((a, b) => out[a]!.string - out[b]!.string);
    if (o.single >= 0) { for (const a of out) a.finger = o.single as Finger; }
    else if (this.board.hand === 'pima' && o.fingers === 0) {
      // Thumb on the three lowest strings, index, middle and ring on the others: one finger per string.
      let next: Finger = 1;
      for (const i of order) {
        const a = out[i]!;
        if (a.string < n - 3) a.finger = 0;
        else { a.finger = Math.min(3, Math.max(next, (a.string - (n - 3) + 1))) as Finger; next = Math.min(3, a.finger + 1) as Finger; }
      }
    } else {
      const k = o.fingers > 0 ? o.fingers : 2;
      if (out.length === 1) {
        const a = out[0]!;
        // Raking: crossing to a lower string, the same finger falls onto it.
        if (k > 1 && !(this.lastString >= 0 && a.string < this.lastString)) this.altIndex = (this.altIndex + 1) % k;
        a.finger = (1 + this.altIndex) as Finger;
      } else {
        // A chord: the fingers from the top string down.
        for (let j = 0; j < order.length; j++) out[order[order.length - 1 - j]!]!.finger = (1 + (j % Math.max(1, k))) as Finger;
      }
    }
    for (let i = 0; i < batch.length; i++) if (batch[i]!.finger >= 0) out[i]!.finger = batch[i]!.finger as Finger;
    if (out.length === 1) { this.lastString = out[0]!.string; this.lastFinger = out[0]!.finger; }
  }

  /** Record what the strings now hold. */
  private commit(out: readonly Assignment[], frame: number, o: PlanOptions): void {
    if (o.unconstrained) return;
    for (const a of out) {
      if (a.ghost) continue;
      this.held[a.string] = a.note;
      this.last[a.string] = a.note;
      if (a.transition === 'pluck') this.since[a.string] = frame;
    }
  }

  /** Strum direction for a chord (§10.11): written, or alternating while chords keep coming, down after a pause. */
  strumDirection(explicit: number, param: number, frame: number): boolean {
    let down: boolean;
    if (explicit === 1 || (explicit === 0 && param === 1)) down = true;
    else if (explicit === 2 || (explicit === 0 && param === 2)) down = false;
    else down = frame - this.lastChord < 0.8 * this.sampleRate ? !this.down : true;
    this.down = down; this.lastChord = frame;
    return down;
  }
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function nm(n: number): string { return n < 0 ? '?' : `${NAMES[n % 12]}${Math.floor(n / 12) - 1}`; }
