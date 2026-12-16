/**
 * Performance reports kept by the shell (protocol 0.5, LI-001 §13.2): what each module inferred, adjusted, played
 * although infeasible, or was limited in, as it played, rendered or was checked. Kept per module instance (the
 * agent reads them per track), bounded, and placed in the song by bar and beat.
 *
 * Pure: the studio feeds it validated `report` messages with positions; the tools and the module window read it.
 */
import { PPQ, TICKS_PER_BAR } from '@wubl/engine';
import { checkReport, REPORT_KINDS, type Hello, type ReportEntry, type ReportKind, type ReportMessage, type ReportSummary } from '@wubl/protocol';

/** Where the entries came from: live playback, an offline render, or check_performance. */
export type ReportSource = 'play' | 'render' | 'check';

/** An entry as kept: placed by bar and beat (1-based) where the shell knew where it fell. */
export interface KeptEntry extends ReportEntry {
  /** The clip it was checked in (check_performance: bars and beats count from that clip's start). */
  readonly clip?: string;
}

/** One module's latest report: the run it came from, its entries (newest last) and counts for that run. */
export interface ModuleReport {
  readonly instanceId: string;
  readonly track: number;
  readonly source: ReportSource;
  /** Date.now() of the last entry. */
  readonly at: number;
  readonly entries: readonly KeptEntry[];
  readonly summary: ReportSummary;
  /** Entries counted but not kept (the module's own bound, or this log's). */
  readonly dropped: number;
  /** Increases with every change (for readers that redraw). */
  readonly seq: number;
}

/** Entries kept per module. Counts keep going past it. */
export const KEEP_ENTRIES = 200;
/** A playback report older than this (ms) starts a new run: the module window shows what happened lately. */
const RUN_GAP_MS = 4000;

/** A module's report while it is being added to. */
interface Kept { instanceId: string; track: number; source: ReportSource; at: number; entries: KeptEntry[]; summary: Record<ReportKind, number>; dropped: number; seq: number }

const zero = (): Record<ReportKind, number> => ({ inferred: 0, adjusted: 0, infeasible: 0, limited: 0 });

export class PerformanceLog {
  private readonly byId = new Map<string, Kept>();
  /** Bumped on every change. */
  seq = 0;
  /** `onChange` is called after every change (the studio redraws from it). */
  constructor(private readonly onChange: () => void = () => {}) {}

  /**
   * Add what a module reported. A different source, a new run (`fresh`), or a playback report after a pause starts
   * the module's report afresh; otherwise entries add to it.
   */
  add(instanceId: string, track: number, source: ReportSource, entries: readonly KeptEntry[], summary: ReportSummary, dropped = 0, opts: { fresh?: boolean; now?: number } = {}): void {
    const now = opts.now ?? Date.now();
    let r = this.byId.get(instanceId);
    if (!r || opts.fresh || r.source !== source || r.track !== track || (source === 'play' && now - r.at > RUN_GAP_MS)) {
      r = { instanceId, track, source, at: now, entries: [], summary: zero(), dropped: 0, seq: 0 };
      this.byId.set(instanceId, r);
    }
    for (const k of REPORT_KINDS) r.summary[k] += Math.max(0, summary[k] | 0);
    r.entries.push(...entries);
    const over = r.entries.length - KEEP_ENTRIES;
    if (over > 0) r.entries.splice(0, over);
    r.dropped += Math.max(0, dropped | 0) + Math.max(0, over);
    r.at = now;
    r.seq = ++this.seq;
    this.onChange();
  }

  get(instanceId: string): ModuleReport | undefined { return this.byId.get(instanceId); }

  /** Forget modules that are gone (`keep`: the instance ids still in the project). */
  prune(keep: ReadonlySet<string>): void {
    let gone = false;
    for (const id of [...this.byId.keys()]) if (!keep.has(id)) { this.byId.delete(id); this.seq++; gone = true; }
    if (gone) this.onChange();
  }

  clear(instanceId?: string): void {
    if (instanceId === undefined) this.byId.clear(); else this.byId.delete(instanceId);
    this.seq++;
    this.onChange();
  }
}

/**
 * The shell's gate for a device's `report` (protocol 0.5): kept only from a device whose hello declared
 * `reports`, and only once validated. Anything else is dropped silently, never a fault.
 */
export function acceptReport(hello: Hello | null | undefined, payload: unknown): ReportMessage | null {
  if (hello?.reports !== true) return null;
  const r = checkReport(payload);
  return typeof r === 'string' ? null : r;
}

/** Bar and beat (1-based; beat in quarter notes, to 1/100) of a tick, in 4/4. */
export function barBeat(tick: number): { bar: number; beat: number } {
  const t = Math.max(0, tick);
  const bar = Math.floor(t / TICKS_PER_BAR) + 1;
  const beat = Math.round((1 + (t - (bar - 1) * TICKS_PER_BAR) / PPQ) * 100) / 100;
  return { bar, beat };
}

/** Counts per kind of a list of entries. */
export function countKinds(entries: readonly ReportEntry[]): ReportSummary {
  const c = zero();
  for (const e of entries) c[e.kind]++;
  return c;
}

/**
 * Inferred entries, summarised (§13.2: available on request, summarised by default): how many, grouped by what
 * was inferred (the detail), most frequent first.
 */
export function summariseInferred(entries: readonly ReportEntry[], top = 6): { count: number; most: { detail: string; count: number }[] } {
  const by = new Map<string, number>();
  let count = 0;
  for (const e of entries) {
    if (e.kind !== 'inferred') continue;
    count++;
    by.set(e.detail, (by.get(e.detail) ?? 0) + 1);
  }
  const most = [...by].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, top).map(([detail, n]) => ({ detail, count: n }));
  return { count, most };
}

/**
 * Place entries whose `frame` counts from a render's start by that render's bar lines (`bars`: the frame of each
 * bar line and of the end; `firstBar`: the song bar it starts on), as `lufs_per_bar` and masking number bars.
 * Beats are quarter notes in 4/4. An entry in the tail after the last bar line counts on from the last bar.
 */
export function placeByBars(entries: readonly KeptEntry[], bars: readonly number[], firstBar: number): KeptEntry[] {
  if (bars.length < 2) return entries.slice();
  const last = bars.length - 2;
  return entries.map((e) => {
    if (e.frame === undefined) return e;
    let i = 0;
    while (i < last && bars[i + 1]! <= e.frame) i++;
    const len = Math.max(1, bars[i + 1]! - bars[i]!);
    const into = (e.frame - bars[i]!) / len;
    const whole = Math.floor(Math.max(0, into));
    return { ...e, bar: firstBar + i + whole, beat: Math.round((1 + (into - whole) * 4) * 100) / 100 };
  });
}
