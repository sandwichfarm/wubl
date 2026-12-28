import { HorizonPolicy } from './horizon.ts';
import { newUnderrun, type BrowserOutput } from './output-counters.ts';
import type { DeviceEvent, ParamSpec } from '@wubl/protocol';
import type { LiveFifo } from '@wubl/engine';

export interface PerformanceReport {
  /** Stale snapshots cannot authorize freeze recommendations or load projections. */
  readonly active: boolean;
  /** Fractions of the estimated sustainable budget. Load can exceed 1. */
  readonly load: number;
  readonly headroom: number;
  /** How close the renderer is to saturation, estimated from reply time and clock jitter. */
  readonly renderer: number;
  /** Recent main-thread clock-handler work as a fraction of audio time advanced. */
  readonly mainThread?: number;
  /** A submitted block expired without a complete mixer delivery. */
  readonly stalled?: boolean;
  readonly fps: 15 | 30 | 60;
  readonly replyP99: number;
  readonly marginP5: number;
  readonly callbackMs: number;
  /** P99 of interval maxima, each callback normalized before aggregation. */
  readonly callbackBudgetShare?: number;
  /** Latest driver period only. It can differ from the budget of the longest callback. */
  readonly callbackBudgetMs?: number;
  readonly overBudgetCallbacks?: number;
  readonly browserOutput?: BrowserOutput;
  /** A routed input protects its capture queue against voluntary render bursts. */
  readonly liveSidechain?: 'pending' | ReturnType<LiveFifo['health']>;
  readonly xruns: number;
  readonly horizonMs: number;
  readonly locked: boolean;
  readonly adaptiveQuality: boolean;
  readonly reduced: number;
  readonly calibration: 'pending' | 'ready' | 'unavailable';
  /** Active modules with no live timing. Their tracks cannot be ranked by measured cost. */
  readonly unmeasured?: number;
  readonly tracks: readonly { track: number; ms: number }[];
}

interface Reference { poly: number; transport: number }
const KEY = 'wubl:audio-calibration';
// Bump whenever the bundled reference patch or transport measurement changes.
const CALIBRATION_VERSION = 'poly4-local-transfer-v5';
const EXPIRES = 30 * 24 * 3600_000;
const sane = (r?: Reference): r is Reference => !!r && Number.isFinite(r.poly) && r.poly > 0 && r.poly < 100
  && Number.isFinite(r.transport) && r.transport > 0 && r.transport < 50;

export function readReference(json: string | null, fingerprint: string, now: number): Reference | null {
  try {
    const saved = JSON.parse(json ?? 'null');
    if (saved?.fingerprint === fingerprint && Number.isFinite(saved.at) && saved.at <= now
      && now - saved.at < EXPIRES && sane(saved.measurement)) return saved.measurement;
  } catch { /* Corrupt or old data is a cache miss. */ }
  return null;
}

export class Calibration {
  state: PerformanceReport['calibration'] = 'pending';
  // Used only until the local measurement arrives or on browsers without workers.
  reference: Reference = { poly: 0.13, transport: 0.02 };
  private cancel?: () => void;

  run(sampleRate: number, frames: number, force = false, onChange?: (state: PerformanceReport['calibration']) => void, route = 'web'): void {
    this.cancel?.();
    this.state = 'pending';
    const finish = (state: PerformanceReport['calibration']) => { this.state = state; onChange?.(state); };
    const nav = globalThis.navigator;
    const fingerprint = [CALIBRATION_VERSION, route, sampleRate, frames, nav?.hardwareConcurrency ?? 1, nav?.userAgent ?? ''].join('/');
    try {
      const measured = readReference(localStorage.getItem(KEY), fingerprint, Date.now());
      if (measured && !force) { this.reference = measured; finish('ready'); return; }
    } catch { /* Private browsing can disable storage. Measurement still works. */ }
    if (typeof Worker === 'undefined') { finish('unavailable'); return; }
    try {
      const worker = new Worker(new URL('./calibration.worker.ts', import.meta.url), { type: 'module', name: 'wubl-calibrate' });
      const stop = () => {
        worker.terminate();
        clearTimeout(timer);
        this.cancel = undefined;
      };
      const failed = () => { if (this.cancel === stop) { stop(); finish('unavailable'); } };
      const timer = setTimeout(failed, 5000);
      this.cancel = stop;
      worker.onerror = worker.onmessageerror = failed;
      worker.onmessage = ({ data }) => {
        if (this.cancel !== stop) return;
        if (!sane(data)) { failed(); return; }
        stop();
        this.reference = data;
        finish('ready');
        try { localStorage.setItem(KEY, JSON.stringify({ fingerprint, at: Date.now(), measurement: data })); }
        catch { /* Keep it in memory. */ }
      };
      worker.postMessage({ sampleRate, frames });
    } catch { this.cancel?.(); finish('unavailable'); }
  }
}

/** Fixed storage. Sort once per governor update, never on a block reply. */
class Window {
  private n = 0;
  private values = new Float64Array(128);
  private scratch = new Float64Array(128);
  push(value: number) { this.values[this.n++ % this.values.length] = value; }
  clear() { this.n = 0; }
  get size() { return Math.min(this.n, this.values.length); }
  sorted() {
    this.scratch.set(this.values);
    return this.scratch.subarray(0, this.size).sort();
  }
}

function percentile(sorted: Float64Array, fraction: number) {
  return sorted[Math.ceil(sorted.length * fraction) - 1] ?? 0;
}

export interface ModuleCost { track: number; kind: string; ms: number; reduced: boolean; defaultTier?: boolean; defaultMs?: number }
/** A measured kind uses only unreduced samples suitable for projecting a new default-tier module. */
export type ProjectionBasis = 'measured-kind' | 'poly-reference' | null;
export interface Observation {
  playing?: boolean;
  horizon: number;
  locked: boolean;
  xruns: number;
  buffer: number;
  callbackRate?: number;
  overBudgetCallbacks?: number;
  browserOutput?: BrowserOutput;
  liveSidechain?: PerformanceReport['liveSidechain'];
}

/** Dispatch-to-last-ring latency includes instrument, effects, sidechains, buses and the final post. */
export class LoadGovernor {
  readonly calibration = new Calibration();
  adaptiveQuality = false;
  private readonly replies = new Window();
  private readonly margins = new Window();
  private readonly jitter = new Window();
  private readonly callbacks = new Window();
  private readonly callbackShares = new Window();
  private readonly mainThreadSamples = new Window();
  private mainThreadAt = -Infinity;
  private stalled = false;
  private readonly pending = new Map<number, { start: number; left: number; audition: boolean; partial?: boolean }>();
  afterDelivery?: () => void;
  retiredMeasurements = 0;
  private readonly byKind = new Map<string, number>();
  private clockAt = 0;
  private frame = 0;
  private blockMs: number;
  private lastTick = -Infinity;
  private readonly horizonPolicy = new HorizonPolicy();
  private cleanSince = 0;
  private pressureSince: number | null = null;
  private lastXruns = 0;
  private lastOverBudget?: number;
  private lastReply = 0;
  private fps: PerformanceReport['fps'] = 60;
  private capacity: number;
  report: PerformanceReport = {
    active: false, load: 0, headroom: 1, renderer: 0, fps: 60, replyP99: 0, marginP5: 0, callbackMs: 0,
    xruns: 0, horizonMs: 40, locked: false, adaptiveQuality: false, reduced: 0, calibration: 'pending', tracks: [],
  };

  constructor(private rate: number, frames: number, private cores: number) {
    this.blockMs = 1000 * frames / rate;
    this.capacity = this.blockMs;
  }

  reset(idle = false) {
    this.pending.clear();
    this.afterDelivery = undefined;
    this.replies.clear();
    this.margins.clear();
    this.jitter.clear();
    this.callbacks.clear();
    this.callbackShares.clear();
    this.mainThreadSamples.clear();
    this.mainThreadAt = -Infinity;
    this.stalled = false;
    this.lastReply = this.clockAt = 0;
    this.pressureSince = null;
    this.horizonPolicy.reset();
    // Do not increase visual work during a restart until the live clock has caught up.
    if (idle) this.fps = 60;
    this.byKind.clear();
    this.lastTick = -Infinity;
    this.report = { ...this.report, active: false, fps: this.fps, tracks: [], load: 0, headroom: 1,
      renderer: 0, mainThread: undefined, stalled: false, replyP99: 0, marginP5: 0, callbackMs: 0, callbackBudgetShare: undefined, callbackBudgetMs: undefined, overBudgetCallbacks: undefined,
      browserOutput: undefined, liveSidechain: undefined, reduced: 0 };
  }

  clock(frame: number, now: number) {
    if (this.clockAt && frame > this.frame) {
      const gap = now - this.clockAt - (frame - this.frame) * 1000 / this.rate;
      this.jitter.push(Math.max(0, gap));
    }
    this.clockAt = now;
    this.frame = frame;
  }

  /** Normalize coalesced clock work by the entire audio-frame span, not one nominal block. */
  mainThreadBusy(elapsedMs: number, advancedFrames: number, now = performance.now()) {
    if (!Number.isFinite(elapsedMs) || elapsedMs < 0 || !Number.isFinite(advancedFrames) || advancedFrames <= 0 || !Number.isFinite(now)) return;
    if (now - this.mainThreadAt > 1500) this.mainThreadSamples.clear();
    this.mainThreadAt = now;
    this.mainThreadSamples.push(elapsedMs / (advancedFrames * 1000 / this.rate));
  }

  begin(t0: number, start: number, rings: number, audition = false) {
    if (!rings) return;
    if (this.pending.size >= 256 && !this.pending.has(t0)) {
      this.pending.delete(this.pending.keys().next().value!);
      this.stalled = true;
    }
    this.pending.set(t0, { start, left: rings, audition });
  }

  /** All sources closed while stopped. Their remaining deliveries can no longer arrive. */
  retireGraph(now: number) {
    this.expirePending(now);
    this.retiredMeasurements += this.pending.size;
    this.pending.clear();
  }

  /** An intentional edit ended this chain. Continue watching the other
   * rings, but exclude the incomplete block from timing percentiles. */
  retireChain(t0: number, now = performance.now()) {
    this.expirePending(now);
    const block = this.pending.get(t0);
    if (!block) return;
    block.partial = true;
    if (--block.left === 0) this.finishPartial(t0);
  }

  private finishPartial(t0: number) {
    this.pending.delete(t0);
    this.retiredMeasurements++;
    this.afterDelivery?.();
  }

  inFlightSince(first: number, auditionFrom = first) {
    let count = 0;
    for (const t0 of this.pending.keys()) {
      if (t0 >= first || (t0 >= auditionFrom && this.pending.get(t0)!.audition)) count++;
    }
    return count;
  }

  delivered(t0: number, now?: number) {
    const block = this.pending.get(t0);
    if (!block || --block.left) return;
    if (block.partial) return this.finishPartial(t0);
    this.pending.delete(t0);
    this.stalled = false;
    const time = now ?? performance.now();
    this.replies.push(time - block.start);
    // Interpolate between audio clock messages. A blocked main thread must not hide a missed deadline.
    this.margins.push((t0 - this.frame) * 1000 / this.rate - (time - this.clockAt));
    this.lastReply = time;
    this.afterDelivery?.();
  }

  snapshot(now: number, running: boolean) {
    if (this.report.active && (!running || now - this.lastTick > 1500)) this.reset(true);
    return this.report;
  }

  projectedLoad(kind = 'poly'): number {
    const ref = this.calibration.reference;
    return this.report.load + ((this.byKind.get(kind) ?? ref.poly) + ref.transport) / this.capacity;
  }

  projectedLoadBasis(kind = 'poly'): ProjectionBasis {
    if (!this.report.active || this.calibration.state !== 'ready') return null;
    return this.byKind.has(kind) ? 'measured-kind' : 'poly-reference';
  }

  due(now: number, maxMicros?: number, maxBudgetShare?: number): boolean {
    if (maxMicros !== undefined && Number.isFinite(maxMicros) && maxMicros >= 0) this.callbacks.push(maxMicros / 1000);
    if (maxBudgetShare !== undefined && Number.isFinite(maxBudgetShare) && maxBudgetShare >= 0) this.callbackShares.push(maxBudgetShare);
    return now - this.lastTick >= 250;
  }

  /** Returns a one-shot adaptive boost. The mixer retains its starvation response and gradual decay. */
  private measureModules(modules: ModuleCost[]) {
    const tracks = new Map<number, number>();
    const costs = new Map<string, { total: number; n: number }>();
    let incomplete: Set<number> | undefined;
    let unmeasured = 0;
    let dsp = 0;
    let reduced = 0;
    for (const { track, kind, ms, reduced: lower, defaultTier, defaultMs } of modules) {
      if (lower) reduced++;
      if (!Number.isFinite(ms) || ms < 0) {
        unmeasured++;
        (incomplete ??= new Set()).add(track);
        dsp += this.calibration.reference.poly;
        continue;
      }
      const bounded = Math.min(this.blockMs, ms);
      // Keep actual utilization honest across every rendered device, but only use
      // unreduced samples to estimate the default tier of a newly added module.
      if (!lower && defaultTier !== false) {
        const cost = costs.get(kind) ?? { total: 0, n: 0 };
        cost.total += defaultMs === undefined ? bounded : Math.min(this.blockMs, defaultMs);
        cost.n++;
        costs.set(kind, cost);
      }
      dsp += bounded;
      tracks.set(track, (tracks.get(track) ?? 0) + ms);
    }
    if (incomplete) for (const track of incomplete) tracks.delete(track);
    this.byKind.clear();
    for (const [kind, { total, n }] of costs) this.byKind.set(kind, total / n);
    return {dsp, tracks, reduced, unmeasured};
  }

  private displayRate(now: number, hot: boolean, load: number) {
    if (hot) { this.fps = 15; this.cleanSince = now; }
    else if (load >= 0.72) { if (this.fps === 60) this.fps = 30; this.cleanSince = now; }
    else if (load < 0.62 && now - this.cleanSince >= 2000) {
      this.fps = this.fps === 15 ? 30 : 60;
      this.cleanSince = now;
    }
    if (hot) this.pressureSince ??= now;
    else this.pressureSince = null;
  }

  private nativePressure({buffer, callbackRate, overBudgetCallbacks}: Observation) {
    const rate = callbackRate && callbackRate > 0 ? callbackRate : this.rate;
    const callbackBudgetMs = buffer > 0 ? buffer * 1000 / rate : undefined;
    const callbackMs = percentile(this.callbacks.sorted(), 0.99);
    const previous = this.lastOverBudget;
    const valid = overBudgetCallbacks !== undefined && Number.isFinite(overBudgetCallbacks) && overBudgetCallbacks >= 0;
    const missed = valid && overBudgetCallbacks > (previous ?? 0);
    if (valid) this.lastOverBudget = overBudgetCallbacks;
    // A window's longest callback can have a different budget from its latest callback.
    const pressure = percentile(this.callbackShares.sorted(), 0.99);
    return { pressure: missed ? Math.max(pressure, 1) : pressure,
      timing: { callbackMs, callbackBudgetMs, callbackBudgetShare: this.callbackShares.size ? pressure : undefined, overBudgetCallbacks } };
  }

  private expirePending(now: number) {
    for (const [t0, block] of this.pending) {
      if (now - block.start < 1500) break;
      this.pending.delete(t0);
      this.stalled = true;
    }
  }

  private mainThreadLoad(now: number) {
    if (now - this.mainThreadAt > 1500 || !this.mainThreadSamples.size) return undefined;
    return percentile(this.mainThreadSamples.sorted(), 0.99);
  }

  update(now: number, observation: Observation, modules: ModuleCost[]): number | null {
    this.lastTick = now;
    const { horizon, locked, xruns } = observation;
    const ref = this.calibration.reference;
    const {dsp, tracks, reduced, unmeasured} = this.measureModules(modules);
    if (now - this.lastReply > 1500) { this.replies.clear(); this.margins.clear(); }
    const replies = this.replies.sorted();
    const replyP99 = percentile(replies, 0.99);
    const marginP5 = percentile(this.margins.sorted(), 0.05);
    const native = this.nativePressure(observation);
    const gap = percentile(this.jitter.sorted(), 0.95);
    // Reserve room for one reference voice group plus transport and clock variance. A busy renderer
    // can run out of time while the sum of the device timings still looks inexpensive.
    const reserve = Math.min(this.blockMs / 2, ref.poly + ref.transport + gap / 2 + this.blockMs / Math.max(8, this.cores * 2));
    this.capacity = this.blockMs - reserve;
    this.expirePending(now);
    const oldest = this.pending.values().next().value;
    const age = oldest ? now - oldest.start : 0;
    const mainThread = this.mainThreadLoad(now);
    const renderer = Math.max(percentile(replies, 0.5) / this.capacity, gap / this.blockMs, age / horizon, mainThread ?? 0);
    const load = Math.max(renderer, native.pressure, this.stalled ? 1 : 0, (dsp + modules.length * ref.transport) / this.capacity, replyP99 / horizon);
    const missed = xruns > this.lastXruns || newUnderrun(this.report.browserOutput, observation.browserOutput);
    this.lastXruns = xruns;
    const near = replies.length >= 24 && (replyP99 >= 0.7 * horizon || marginP5 <= this.blockMs * 1.5);
    const hot = missed || near || load >= 0.9;
    this.displayRate(now, hot, load);
    this.report = {
      active: true, load, headroom: Math.max(0, 1 - load), renderer, mainThread, stalled: this.stalled, fps: this.fps, replyP99, marginP5, ...native.timing,
      browserOutput: observation.browserOutput, liveSidechain: observation.liveSidechain,
      xruns, horizonMs: horizon, locked, adaptiveQuality: this.adaptiveQuality, reduced, unmeasured, calibration: this.calibration.state,
      tracks: Array.from(tracks, ([track, ms]) => ({ track, ms })).sort((a, b) => b.ms - a.ms),
    };
    return this.horizonPolicy.update({
      now, horizon, locked, near, load, age, replyP99, marginP5, samples: replies.length,
      liveSidechain: !!observation.liveSidechain,
      playing: !!observation.playing && !reduced && this.fps === 60, missed: missed || this.stalled,
    }, this.blockMs);
  }

  get reduceQuality() { return this.adaptiveQuality && this.pressureSince !== null && this.lastTick - this.pressureSince >= 1000; }
  get restoreQuality() { return !this.adaptiveQuality || this.fps === 60 && this.report.load < 0.62; }
}

/** Only the existing acoustic QUALITY capability qualifies. Keep the requested value separate from the live tier. */
export class LiveQuality {
  static from(params: readonly ParamSpec[]): LiveQuality | undefined {
    const spec = params.find(p => p.id === 'quality');
    if (spec?.min === 0 && spec.max === 2 && spec.step === 1 && spec.options?.join('/') === 'SKETCH/PLAY/RENDER') {
      return new LiveQuality(spec.default, spec.default);
    }
    return undefined;
  }
  reduced = false;
  // 63 is coprime to the 512-frame block. Full timestamps disambiguate
  // out-of-order replies and overwritten entries without per-block allocations.
  private readonly defaults = new Float64Array(63).fill(-1);
  defaultMs?: number;
  private sent: number;
  constructor(private requested: number, private readonly defaultValue = requested) { this.sent = requested; }
  reset(value: number) {
    this.sent = this.requested = value;
    this.reduced = false;
    this.defaults.fill(-1);
    this.defaultMs = undefined;
  }
  measured(t0: number, ms: number) {
    const index = t0 % this.defaults.length;
    if (this.defaults[index] !== t0 || !Number.isFinite(ms) || ms < 0) return;
    this.defaults[index] = -1;
    this.defaultMs = this.defaultMs === undefined ? ms : this.defaultMs * 0.95 + ms * 0.05;
  }
  private effective(value: number) { return this.reduced ? Math.max(0, Math.round(value) - 1) : value; }
  // A policy change can be withdrawn before the next render. Recovery must
  // match the last outbound event or state.set that events() uses as its base.
  get sentTier() { return this.sent; }
  get eligible() { return this.requested >= 0.5 && !this.reduced; }
  get atDefaultTier() { return this.requested === this.defaultValue; }

  events(t0: number, events: readonly DeviceEvent[]): readonly DeviceEvent[] {
    const value = this.effective(this.requested);
    let atDefault = !this.reduced && value === this.defaultValue;
    let result: DeviceEvent[] | undefined;
    if (this.sent !== value) {
      result = [{ t: t0, kind: 'param', id: 'quality', value }];
      this.sent = value;
    }
    for (let i = 0; i < events.length; i++) {
      const event = events[i]!;
      if (event.kind === 'param' && event.id === 'quality') {
        this.requested = event.value;
        this.sent = this.effective(event.value);
        if (this.sent !== this.defaultValue) atDefault = false;
        if (this.sent !== event.value) {
          result ??= events.slice(0, i);
          result.push({ ...event, value: this.sent });
          continue;
        }
      }
      result?.push(event);
    }
    this.defaults[t0 % this.defaults.length] = atDefault ? t0 : -1;
    return result ?? events;
  }
}

export interface QualityCandidate { quality: LiveQuality; ms: number }

/** Deterministic opt-in policy for changing only one supported module tier at a time. */
export class AdaptiveQualityPolicy {
  private changedAt = -Infinity;

  setEnabled(on: boolean, governor: LoadGovernor, qualities: readonly LiveQuality[]): void {
    governor.adaptiveQuality = on;
    if (!on) for (const quality of qualities) quality.reduced = false;
  }

  update(now: number, governor: LoadGovernor, candidates: readonly QualityCandidate[]): void {
    if (now - this.changedAt < 2000) return;
    let expensive: QualityCandidate | undefined;
    let restore: LiveQuality | undefined;
    for (const candidate of candidates) {
      if (candidate.quality.eligible && Number.isFinite(candidate.ms) && (!expensive || candidate.ms > expensive.ms)) expensive = candidate;
      if (candidate.quality.reduced) restore = candidate.quality;
    }
    if (governor.reduceQuality && expensive) {
      expensive.quality.reduced = true;
      this.changedAt = now;
    } else if (governor.restoreQuality && restore) {
      restore.reduced = false;
      this.changedAt = now;
    }
  }
}
