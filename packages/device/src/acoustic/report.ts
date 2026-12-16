/**
 * Performance reports (LI-001 §13.2): every inference or change a module makes to a written
 * performance, as structured entries. Phase 0b carries them over the protocol; until then a device
 * keeps them in a `ReportCollector` (and tests read them there).
 *
 * Two rules: a module never drops or rewrites a note without an entry (`adjusted` for a performer's
 * decision, `limited` for a technical limit), and in FREE mode nothing is adjusted: infeasible
 * passages are played as written and reported `infeasible`. `PlayerModel.resolve` enforces both.
 */

export type ReportKind = 'inferred' | 'adjusted' | 'infeasible' | 'limited';
export const REPORT_KINDS: readonly ReportKind[] = ['inferred', 'adjusted', 'infeasible', 'limited'];

export type PerformerMode = 'FREE' | 'ASSIST' | 'HUMAN';
export const PERFORMER_MODES: readonly PerformerMode[] = ['FREE', 'ASSIST', 'HUMAN'];

/** One entry: the shape of §13.2. JSON-safe. */
export interface ReportEntry {
  readonly kind: ReportKind;
  /** What happened, for a person or an agent: "ride stroke moved to left hand during tom fill". */
  readonly detail: string;
  /** The event's id (note identity) when the host sends one; otherwise omitted. */
  readonly event?: number;
  readonly note?: number;
  /** Absolute frame of the event (the render clock). */
  readonly frame?: number;
  readonly bar?: number;
  readonly beat?: number;
  /** The performer mode that made an `adjusted` decision. */
  readonly mode?: PerformerMode;
  /** What the writer could do instead (for `infeasible`). */
  readonly suggestion?: string;
}

export interface ReportSummary {
  readonly inferred: number;
  readonly adjusted: number;
  readonly infeasible: number;
  readonly limited: number;
}

export interface PerformanceReport {
  readonly module: string;
  readonly clip?: string;
  readonly entries: readonly ReportEntry[];
  /** Counts of every entry ever added, including those summarised or dropped. */
  readonly summary: ReportSummary;
  /** Entries dropped because the collector was full (oldest first). */
  readonly dropped: number;
}

const MAX_DETAIL = 240;

/**
 * A bounded, allocation-light store of report entries. Adding is cheap enough for note-on time (never
 * call it per sample). Holds at most `capacity` entries; the oldest go first and are counted.
 */
export class ReportCollector {
  private readonly items: ReportEntry[] = [];
  private readonly counts: Record<ReportKind, number> = { inferred: 0, adjusted: 0, infeasible: 0, limited: 0 };
  private lost = 0;
  constructor(readonly module: string, readonly capacity = 256) {}

  add(e: ReportEntry): void {
    if (!REPORT_KINDS.includes(e.kind)) return;
    const entry: ReportEntry = {
      kind: e.kind,
      detail: String(e.detail ?? '').slice(0, MAX_DETAIL),
      ...(num(e.event) !== undefined ? { event: num(e.event)! } : {}),
      ...(num(e.note) !== undefined ? { note: num(e.note)! } : {}),
      ...(num(e.frame) !== undefined ? { frame: num(e.frame)! } : {}),
      ...(num(e.bar) !== undefined ? { bar: num(e.bar)! } : {}),
      ...(num(e.beat) !== undefined ? { beat: num(e.beat)! } : {}),
      ...(e.mode && e.kind === 'adjusted' ? { mode: e.mode } : {}),
      ...(e.suggestion ? { suggestion: String(e.suggestion).slice(0, MAX_DETAIL) } : {}),
    };
    this.counts[entry.kind]++;
    this.items.push(entry);
    if (this.items.length > Math.max(1, this.capacity)) { this.items.shift(); this.lost++; }
  }

  inferred(detail: string, at: EntryAt = {}): void { this.add({ ...at, kind: 'inferred', detail }); }
  infeasible(detail: string, at: EntryAt = {}, suggestion?: string): void { this.add({ ...at, kind: 'infeasible', detail, ...(suggestion ? { suggestion } : {}) }); }
  limited(detail: string, at: EntryAt = {}): void { this.add({ ...at, kind: 'limited', detail }); }
  /** Prefer `PlayerModel.resolve`, which decides whether an adjustment is allowed at all. */
  adjusted(detail: string, mode: PerformerMode, at: EntryAt = {}): void { this.add({ ...at, kind: 'adjusted', detail, mode }); }

  get summary(): ReportSummary { return { ...this.counts }; }
  get size(): number { return this.items.length; }

  /**
   * The report. `inferred` entries are summarised (counted, not listed) unless asked for (§13.2),
   * so a report stays short enough for an agent to read.
   */
  report(opts: { clip?: string; inferred?: boolean } = {}): PerformanceReport {
    return {
      module: this.module,
      ...(opts.clip ? { clip: opts.clip } : {}),
      entries: opts.inferred ? this.items.slice() : this.items.filter((e) => e.kind !== 'inferred'),
      summary: this.summary,
      dropped: this.lost,
    };
  }

  clear(): void { this.items.length = 0; this.lost = 0; for (const k of REPORT_KINDS) this.counts[k] = 0; }
}

/** Where an entry happened. */
export interface EntryAt { readonly event?: number; readonly note?: number; readonly frame?: number; readonly bar?: number; readonly beat?: number }

function num(x: unknown): number | undefined { return typeof x === 'number' && Number.isFinite(x) ? x : undefined; }
