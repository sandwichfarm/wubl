/**
 * Performance reports (LI-001 §13.2): every inference or change a module makes to a written
 * performance, as structured entries kept in a `ReportCollector`. A device that declares `reports`
 * and exposes its collector as `DeviceProcessor.reports` has the device core send them to the shell
 * (protocol 0.6 `report`) after every render that added any, then clear it.
 *
 * Two rules: a module never drops or rewrites a note without an entry (`adjusted` for a performer's
 * decision, `limited` for a technical limit), and in FREE mode nothing is adjusted: infeasible
 * passages are played as written and reported `infeasible`. `PlayerModel.resolve` enforces both.
 */

// The entry types are the wire types of protocol 0.6 (`report`), shared with the shell.
import { MAX_REPORT_TEXT, PERFORMER_MODES, REPORT_KINDS, type PerformerMode, type ReportEntry, type ReportKind, type ReportSummary } from '@wubl/protocol';
export { PERFORMER_MODES, REPORT_KINDS, type PerformerMode, type ReportEntry, type ReportKind, type ReportSummary };

export interface PerformanceReport {
  readonly module: string;
  readonly clip?: string;
  readonly entries: readonly ReportEntry[];
  /** Counts of every entry ever added, including those summarised or dropped. */
  readonly summary: ReportSummary;
  /** Entries dropped because the collector was full (oldest first). */
  readonly dropped: number;
}

const MAX_DETAIL = MAX_REPORT_TEXT;

/**
 * A bounded, allocation-light store of report entries. Adding is cheap enough for note-on time (never
 * call it per sample). Holds at most `capacity` entries; the oldest go first and are counted.
 */
export class ReportCollector {
  private readonly items: ReportEntry[] = [];
  private readonly counts: Record<ReportKind, number> = { inferred: 0, adjusted: 0, infeasible: 0, limited: 0 };
  private lost = 0;
  private where: number | undefined = undefined;
  constructor(readonly module: string, readonly capacity = 256) {}

  /**
   * The frame given to entries added without one, until the next call (undefined: none). The device core
   * sets it to the frame of each event it applies and of each stretch it renders, so an entry made in
   * `noteOn` lands on that note's frame without the device passing it.
   */
  stamp(frame: number | undefined): void { this.where = frame; }

  add(e: ReportEntry): void {
    if (!REPORT_KINDS.includes(e.kind)) return;
    const entry: ReportEntry = {
      kind: e.kind,
      detail: String(e.detail ?? '').slice(0, MAX_DETAIL),
      ...(num(e.event) !== undefined ? { event: num(e.event)! } : {}),
      ...(num(e.note) !== undefined ? { note: num(e.note)! } : {}),
      ...((num(e.frame) ?? this.where) !== undefined ? { frame: num(e.frame) ?? this.where! } : {}),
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
