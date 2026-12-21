/**
 * The studio's audio runtime. It owns the audio backend, the scheduler,
 * the devices and the block router. It never touches the UI; the UI reads its
 * observable state and calls its methods.
 *
 * Pacing is driven by audio clock messages, never by device or page timers,
 * so background-tab timer throttling stays out of the audio path.
 */
import { sameMix } from '../project-change.ts';
import { chainLabel, moduleHealth, moduleProblem, reportXruns, sameInfo, XRUN_WINDOW_MS } from './health.ts';
export { BLOCK_MS, chainLabel, SLOW_SHARE } from './health.ts';
import { ModuleRouter, WATCHDOG_MS } from './module-router.ts';
import { ChannelResume } from './restore-channel.ts';
import type { ChainJob, DeviceInfo, DeviceStatus, Meters, ModuleHealth, Session, XrunReport } from './sessions.ts';
export type { DeviceInfo, DeviceStatus, Meters, ModuleHealth, XrunReport } from './sessions.ts';
import { rememberRole } from '../nostr/roles.ts';
import { browserOutput } from './output-counters.ts';
import { AdaptiveQualityPolicy, LiveQuality, type ModuleCost, type PerformanceReport, type QualityCandidate } from './load.ts';
import { LevelWindow } from './levels.ts';
import { DelayBank, isReturn, mixLatency, NO_LATENCY, returnsOf, slotOutput, StripBank, type MixLatency, type StripSettings,
  LiveFifo, MASTER_CHAIN, MixGraph, RETURN_A, RINGS, Scheduler, sceneBarTicks, allChains, chainEffects, compileTempo, dbToGain, encodeWav, findModule, frameAt, isTrackChain, mergeEvents, mixDirect, mixAutoKey, mixPlan, mixInto, mixRamp, mixStrip, newId, projectGains, resample, SAMPLE_RATE as STORE_RATE, resolveSidechains, songFrame, type BlockPlan, type DeviceRef, type MixPlan, type Project, type RoutingGains, type SongAnchor } from '@wubl/engine';
import { checkedBlock, isNappletAddress, resolveDevice, verifyDevice, type DeviceHandle, type ResolvedDevice } from '@wubl/host';
import { checkHello, decodePcm, encodePcm, negotiateEncoding, PROTOCOL_VERSION, type Encoding, type Hello, type ReportMessage } from '@wubl/protocol';
import { validTorusAction, type TorusSnapshot, type TorusAction } from '@wubl/device-torus/performance';
import { acceptReport, barBeat, PerformanceLog, type KeptEntry } from './reports.ts';
import { appendListenBlock, type ListeningWindow } from './listen-window.ts';
import { StartupPacing } from './startup-pacing.ts';
import { SAMPLE_RATE, BLOCK, MAX_LISTEN_SECONDS, type AudioEvent } from './backend.ts';
import type { OutputInfo, SoundDevices } from './output.ts';
import { BUNDLED_DEVICES } from '../generated/devices.ts';
import { QuietPeriods } from './quiet.ts';
import type { Driver } from '../bench/driver.ts';
import { addressRelays } from '../nostr/address-relays.ts';
import { isLocalKind, loadAddressCopy, loadLocalModule, saveAddressCopy, type AddressCopy } from '../modules.ts';
import { MAX_MODULE_BYTES } from '../song-file.ts';
import { getSample } from '../samples.ts';
import { trackSamples } from '../audio-clips.ts';

import { incomplete, INIT_MS, RenderError, RenderWatch, type RenderFailure, type RenderModule, type RenderStage, type RenderWait } from './render-watch.ts';

export { SAMPLE_RATE, BLOCK };

export interface LiveAudioWindow {
  readonly pcm: Float32Array;
  readonly frame: number;
  readonly songTick: number | null;
  readonly missingFrames: number;
}
export { RenderError, type RenderDiagnostic, type RenderWait } from './render-watch.ts';
// An unautomated block can share one immutable list for every chain.
const NO_PARAMS: ChainJob['fxEvents'] = [];
const H_MIN = 40;
const H_MAX = 150;
const PROBE_HELLO_MS = 8000;
const PROBE_RENDER_MS = 1500;
/** Live input jitter buffer: hold about this much captured audio before giving any (frames). */
const LIVE_TARGET = 4 * BLOCK;
const LIVE_MAX = LIVE_TARGET + 12 * BLOCK;

/** Live input state: off until the user arms it with a gesture; then pending until the browser grants it. */
export type LiveState = 'off' | 'pending' | 'on' | 'denied';

/** Result of `Studio.probe`: a device loaded by address, tried in quarantine before it may join a track. */
export type ProbeResult =
  | { readonly ok: true; readonly hello: Hello; readonly title: string; readonly hash: string; readonly peak?: number }
  | { readonly ok: false; readonly reason: string; readonly hello?: Hello };

/** The canonical form of a napplet address (trimmed, without `nostr:`), used as the resolve cache key. */
export function normalizeAddress(address: string): string {
  return address.trim().replace(/^nostr:/, '');
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * What an offline render mixes into one output: the master mix (strip gains, then the master gain, as playback),
 * the selected tracks post-fader (strip gains, no master), or post-fx (each track's chain output, no gains).
 */
export type Tap = 'master' | 'post-fader' | 'post-fx';
export interface RenderOut { readonly only: ReadonlySet<number> | null; readonly tap?: Tap }
/** Raw output of an offline render, at the studio rate: `pcm[i]` is interleaved stereo for `outs[i]`, `frames` long; the first `bodyFrames` are the song, the rest the tail. */
export interface Rendered {
  readonly pcm: Float32Array[];
  readonly frames: number;
  readonly bodyFrames: number;
  readonly sampleRate: number;
  /** Latency of each isolated chain once its modules were ready, before any edits made during the render. */
  readonly chainLatency?: ReadonlyMap<number, number>;
  /** Modules the render went without (stopped, not ready, or never loaded): their chain is silence or passes dry. */
  readonly skipped: readonly SkippedModule[];
  /**
   * Protocol 0.6: what modules that declared reports reported while rendering, per module. Each entry's `frame`
   * is relative to the render's first frame (frame 0 of `pcm`).
   */
  readonly reports: readonly RenderReport[];
}
/** One module's report over an offline render. */
export interface RenderReport { readonly id: string; readonly kind: string; readonly track: number; readonly slot: number; readonly entries: readonly KeptEntry[]; readonly summary: { inferred: number; adjusted: number; infeasible: number; limited: number }; readonly dropped: number }
/** A module an offline render could not use, and why. `track` is the chain (tracks, then returns, then the master chain). */
export interface SkippedModule { readonly id: string; readonly kind: string; readonly track: number; readonly slot: number; readonly why: 'stopped' | 'not ready' | 'not loaded'; readonly error?: string }
type RenderScene = { row: number; lengthTicks: number } | { row: number; bars: number };
export type RenderWhat = readonly RenderScene[] | { readonly startTick?: number; readonly endTick: number };
/**
 * isolate: render only these tracks (a freeze: the track and its sidechain sources). Their chains alone play and
 * configure; no group, return or master chain runs, and the other tracks are neither asked nor reported skipped.
 * Only post-fx outputs of those tracks are meaningful then.
 * onWait: hold the render, instead of failing it, when a module goes quiet. Every module keeps its state and every
 * block already asked for is still owed, so a render that goes on is the same, bit for bit. Called with what it waits
 * on, and with null once it goes on. Without it a quiet module fails the render (a freeze, an agent's bounce).
 */
export interface RenderOpts {
  readonly isolate?: ReadonlySet<number>;
  readonly onWait?: (w: RenderWait | null) => void;
  /** Exports pass the approved module IDs. Raw previews omit this and inspect skipped modules themselves. */
  readonly allowMissing?: readonly string[];
}
export interface ExportOpts {
  readonly onWait?: (w: RenderWait | null) => void;
  readonly onMissing?: (m: readonly SkippedModule[]) => void;
  /** Only the modules explicitly approved for omission in this export. */
  readonly allowMissing?: readonly string[];
}

/** A module loaded by address, verified; `fromCopy` when its bytes came from the kept copy, not the network. */
export type AddressDevice = ResolvedDevice & { readonly fromCopy?: boolean };

/** What a running module loaded from its copy says, on its card and in the status bar. */
export const FROM_COPY_NOTE = 'plays the copy saved with the song: its address could not be reached';

const blobBytes = (blobs: ReadonlyMap<string, Uint8Array>) => [...blobs.values()].reduce((n, b) => n + b.byteLength, 0);

type Listener = () => void;

function busRings(plan: MixPlan): number[] {
  return [...plan.groups, ...plan.returns.flatMap((on, r) => on ? [RETURN_A + r] : []), ...(plan.masterRing ? [MASTER_CHAIN] : [])];
}

export class Studio extends ModuleRouter {
  // Retain the browser context for existing web diagnostics.
  get ctx() { return this.audio.ctx; }
  audioError = '';
  /** Times the audio engine was restarted after a failure, this session. */
  audioRestarts = 0;
  /** Where the sound goes now (readOutput puts it in words), or null before the engine said. */
  output: OutputInfo | null = null;
  onMidi?: (note: number, velocity: number, frame: number) => void;
  midiInputs = 0;
  private readonly quiet = new QuietPeriods((until, reset) => this.audio.send({ t: 'quiet', until, reset }));
  /** The live transport. A render plans its blocks with a scheduler of its own, so nothing done to this one reaches it. */
  scheduler: Scheduler;
  private readonly startup = new StartupPacing(BLOCK, this.governor, {
    playing: () => this.scheduler.playing && !this.exporting && !this.audioRestarting && this.audio.running ? this.scheduler : undefined,
    returnThroughMaster: () => this.plan.masterFx && this.plan.returns.some(Boolean),
    pump: (frame, target, restart) => this.pump(frame, target, restart),
  });
  /** While exporting: the song as it was when the render started, and the scheduler that plans it. */
  private renderProject: Project | null = null;
  private renderScheduler: Scheduler | null = null;
  /** While exporting: what was held back so the render stays as it started; `release` applies it once it ends. */
  private held: { from: Project | null; states: Map<string, DeviceRef>; done: Promise<void>; release: () => void } | null = null;
  /** Devices that could not be mounted (unknown, unresolvable, failed to start), shown as Stopped. */
  readonly failed = new Map<string, DeviceInfo>();
  /** Automatic restarts per instance (times), so a module that keeps failing is left stopped. */
  private readonly restarts = new Map<string, number[]>();
  /** What happened to modules lately: stops, automatic restarts and their outcome (newest last, at most 24). */
  readonly healthLog: { at: number; id: string; kind: string; track: number; slot: number; what: 'stopped' | 'restarted' | 'gave up' | 'recovered'; reason: string }[] = [];
  /** When the watchdog last ran (to tell our own stalls from a module's). */
  private lastWatch = 0;
  meters: Meters = { peaks: Array(RINGS).fill(0), master: [0, 0], starved: Array(RINGS).fill(0) };
  horizonMs = H_MIN;
  /** Locked horizon (ms) or null for adaptive. */
  private lock: number | null = null;
  get horizonLock() { return this.lock; }
  set horizonLock(ms: number | null) {
    this.lock = ms;
    this.audio.send({ t: 'horizon', ms });
  }
  xruns = 0;
  /** Starved quanta per mixer ring, per meters report, over the last XRUN_WINDOW_MS (see xrunReport). */
  private readonly starveLog: { at: number; rings: number[] }[] = [];
  incPerSec = 0;
  private lastDispatchError = 0;
  /** While exporting: the modules the render had to go without (by instance id). */
  private renderSkipped = new Map<string, SkippedModule>();
  /** While exporting: modules that stopped during the render; they get their automatic restart once it ends. */
  private stoppedWhileExporting: { s: Session; reason: string }[] = [];
  /** While exporting: set when a module stops (or the render is cancelled), so the render ends at once with that reason. */
  private exportAbort: { message: string; error: RenderFailure; module?: RenderModule; retryable: boolean } | null = null;
  /** Reserves this render while recovery still needs the live playback engine. */
  private preparingRender = false;
  /** While exporting: the render's progress clock (every block a module hands back for it). */
  private renderWatch: RenderWatch | null = null;
  /** The module a render was held on when it was given up: the next render reloads it first. */
  private stuck: string | null = null;
  private renderAllowedMissing: readonly string[] | null = null;
  private renderSeq = 0;
  /** The id of the render running now, or of the last one. */
  renderId = '';
  /** Protocol 0.6: the latest performance report of every module that declared reports (played, rendered or checked). */
  readonly reports = new PerformanceLog(() => {
    // Reports can come every block: redraw at most five times a second.
    this.reportEmit ??= setTimeout(() => { this.reportEmit = null; this.emit(); }, 200);
  });
  /** While exporting: each reporting module's report over the render, and the render's first frame. */
  private renderReports: Map<string, { -readonly [K in keyof RenderReport]: RenderReport[K] } & { entries: KeptEntry[] }> | null = null;
  private exportBase = 0;
  private reportEmit: ReturnType<typeof setTimeout> | null = null;
  /** Metronome on/off: clicks are mixed in the worklet after the master gain while the transport plays. Never in export. */
  metronome = false;
  private lastStarved: number[] = Array(RINGS).fill(0);
  private lastStarveAt = 0;
  private lastGrowth?: number;
  private incWindowStart = 0;
  private readonly listeners = new Set<Listener>();
  /** While exporting: each chain's block as the mixer would get it (`pcm`), and its chain output before the strip (`raw`). */
  private exportSink: ((track: number, t0: number, pcm: Float32Array, raw: Float32Array) => void) | null = null;
  /** Strip filters and width, per strip id (applied to a chain's output before the mixer and the bus sums). */
  private readonly strips = new StripBank(SAMPLE_RATE);
  /** Dry paths of shaped effect slots (mid/side, blend), delayed by their effect's latency, per instance. */
  private readonly slotDry = new DelayBank();
  /** Latency compensation for the current project and devices (recomputed with the gains). */
  private latency: MixLatency = NO_LATENCY;
  /** Sums the tracks into the returns and, with a live master chain, the whole mix (render-ahead, like the effects). */
  private readonly buses = new MixGraph({ start: (chain, t0, pcm) => this.startBus(chain, t0, pcm) });
  /** The routing of the current project (recomputed on each edit). */
  protected plan: MixPlan;
  protected inputs: ReturnType<typeof resolveSidechains>;
  private busChains: readonly number[];
  /** Fader gains of the current project, without automation. */
  private gains: RoutingGains;
  private lastRouting?: { direct: Uint8Array; gains: Float32Array; master: number; at: number };
  /** Current values of automated strip params (`mix:<id>` lanes), while the song plays them. */
  private readonly mixAuto = new Map<string, number>();
  /** Per-block gains while exporting (stems follow automation as the mix does). */
  private exportGains: Map<number, readonly [RoutingGains, RoutingGains]> | null = null;
  /** Frozen tracks' audio, by sample id, once loaded. */
  private readonly frozenPcm = new Map<string, Float32Array>();
  private readonly frozenLoading = new Set<string>();
  /** The song anchor in force at the end of the last block (a frozen track plays on from it). */
  private songCarry: SongAnchor | null = null;
  live: LiveState = 'off';
  /** Peak of the live input over the last capture chunk, 0..1. */
  liveLevel = 0;
  liveError = '';
  /** The failure's DOMException name (NotAllowedError, NotFoundError, …), or '' (see input-problem.ts). */
  liveErrorName = '';
  private captureId = 0;

  private readonly frameContainer: HTMLElement;
  private readonly qualityPolicy = new AdaptiveQualityPolicy();

  get performanceReport(): PerformanceReport { return this.governor.snapshot(performance.now(), !this.exporting && this.audio.running); }
  projectedLoad(kind?: string): number { return this.governor.projectedLoad(kind); }
  projectedLoadBasis(kind?: string) { return this.governor.projectedLoadBasis(kind); }

  private reflectCalibration(calibration: PerformanceReport['calibration']): void {
    if (this.governor.report.calibration === calibration) return;
    this.governor.report = { ...this.governor.report, calibration };
    this.emit();
  }

  recalibrate(): void {
    this.governor.report = { ...this.governor.report, calibration: 'pending' };
    this.emit();
    this.governor.calibration.run(SAMPLE_RATE, BLOCK, true, (calibration) => this.reflectCalibration(calibration));
    this.reflectCalibration(this.governor.calibration.state);
  }

  setAdaptiveQuality(on: boolean): void {
    const qualities = Array.from(this.devices.values(), (s) => s.quality).filter((q): q is LiveQuality => !!q);
    this.qualityPolicy.setEnabled(on, this.governor, qualities);
    const report = this.governor.report;
    this.governor.report = { ...report, adaptiveQuality: on, reduced: on ? report.reduced : 0 };
    this.emit();
  }

  /** A recent reply may belong to a bypassed insert or a previous graph. */
  private scheduled(s: Session): boolean {
    const { track, slot } = s.info;
    if (!this.canRender(s) || this.sessionAt(track, slot) !== s) return false;
    if (slot && chainEffects(this.project, track)?.[slot - 1]?.bypass) return false;
    const t = this.project.tracks[track];
    if (!t || t.group) return this.busChains.includes(track);
    if (t.frozen) return false;
    if (slot === 0) return true;
    const source = this.sessionAt(track, 0);
    return !!source && this.canRender(source);
  }

  private liveSidechain(): PerformanceReport['liveSidechain'] {
    if (!this.liveFifo && this.live !== 'pending') return;
    const routed = this.inputs.some((src, track) => {
      if (src?.kind !== 'live') return false;
      const t = this.project.tracks[track];
      if (!t?.instrument || t.frozen || t.group) return false;
      const info = this.sessionAt(track, 0)?.info;
      // A failed mount has no session. A retry or replacement can consume input again.
      if (!info) return this.mounting.has(t.instrument.id) || this.failed.get(t.instrument.id)?.kind !== t.instrument.kind;
      return info.status !== 'stopped' && (!info.hello || !!info.hello.sidechain);
    });
    if (routed) return this.liveStats() ?? 'pending';
  }

  private observeLoad(now: number, meters: Extract<AudioEvent, { t: 'meters' }>): void {
    if (!this.governor.due(now, meters.maxMicros, meters.maxBudgetShare)) return;
    const modules: ModuleCost[] = [];
    const qualities: QualityCandidate[] = [];
    for (const s of this.devices.values()) {
      if (!this.scheduled(s)) {
        if (s.quality) s.quality.reduced = false;
        continue;
      }
      if (!s.blocks || now - s.lastBlockAt > 1500) continue;
      const { track, kind } = s.info;
      modules.push({ track, kind, ms: s.msAvg, reduced: s.quality?.reduced ?? false, defaultTier: !s.quality || s.quality.atDefaultTier && s.quality.defaultMs !== undefined, defaultMs: s.quality?.defaultMs });
      if (s.quality) qualities.push({ quality: s.quality, ms: s.msAvg });
    }
    const liveSidechain = this.liveSidechain();
    const target = this.governor.update(now, {
      liveSidechain,
      playing: this.scheduler.playing && !this.mounting.size && !this.audioRestarting,
      horizon: this.lock ?? this.horizonMs, locked: this.lock !== null,
      xruns: this.xruns, buffer: meters.buffer ?? 0,
      callbackRate: meters.callbackRate, overBudgetCallbacks: meters.overBudgetCallbacks,
      browserOutput: browserOutput(this.ctx),
    }, modules);
    // Each voluntary increase pulls another block before new input exists.
    // Recheck the direction at dispatch using the current mixer horizon.
    if (target !== null && this.lock === null && (!liveSidechain || target < this.horizonMs)) {
      const lower = target < this.horizonMs;
      if (this.audio.native) {
        this.audio.send(lower ? { t: 'horizonTrim', ms: target, at: this.audibleFrame } : { t: 'horizonBoost', ms: target });
      } else {
        this.horizonMs = target;
        if (!lower) { this.lastStarveAt = now; this.lastGrowth = this.audibleFrame; }
      }
    }
    // Change at most one tier on one module at a time. Never edit the project or its automation.
    this.qualityPolicy.update(now, this.governor, qualities);
  }

  constructor(project: Project, frameContainer: HTMLElement) {
    super(frameContainer);
    this.plan = mixPlan(project);
    this.inputs = this.resolveInputs(project);
    this.busChains = busRings(this.plan);
    this.gains = projectGains(project);
    this.scheduler = new Scheduler(project, SAMPLE_RATE, BLOCK);
    this.scheduler.baseParam = this.baseParam;
    // A stop and a new play can share a frontier between clock messages.
    // Invalidate queued refills before a reply from the previous run arrives.
    this.scheduler.onPlay = () => this.startup.reset();
    this.frameContainer = frameContainer;
    this.governor.calibration.run(SAMPLE_RATE, BLOCK, false, (calibration) => this.reflectCalibration(calibration));
    this.reflectCalibration(this.governor.calibration.state);
  }

  private resolveInputs(p: Project) {
    const inputs = resolveSidechains(p);
    this.inputTracks.clear();
    for (const source of inputs) if (source?.kind === 'track') this.inputTracks.add(source.track);
    return inputs;
  }

  /** Base (unlocked) value of a device param: the project's value, else the device's declared default. */
  private readonly baseParam = (deviceId: string, paramId: string): number | undefined => {
    const v = this.currentRef(deviceId)?.params[paramId];
    if (typeof v === 'number') return v;
    return this.devices.get(deviceId)?.info.hello?.params.find((p) => p.id === paramId)?.default;
  };

  subscribe(cb: Listener): () => void { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  private emit(): void { for (const l of this.listeners) l(); }

  async start(): Promise<void> {
    try {
      await this.audio.start(m => this.onAudio(m));
      // Settings are restored before the backend starts, so reapply a saved lock to the fresh mixer here.
      if (this.lock !== null) this.audio.send({ t: 'horizon', ms: this.lock });
      if (this.sinkWorker) {
        try { this.host.attachMixer(this.audio.mixerPort(), !this.audio.native); }
        catch (error) { console.warn('[wubl] using the standard mixer connection', error); }
      }
      this.pushGains();
    } catch (e) {
      if (!this.audio.native) throw e;
      this.audioError = String(e);
      this.emit();
    }
  }

  async resume(): Promise<void> { await this.audio.resume(); }

  /** The song the engine works from: while a render runs, the song as it was when the render started. */
  get project(): Project { return this.renderProject ?? this.scheduler.project; }

  /** Replace the project (an edit). Mixer gains and device chains follow; during a render, once it has ended. */
  setProject(p: Project): void {
    const prev = this.scheduler.project;
    this.scheduler.project = p;
    if (this.held) { this.held.from ??= prev; return; }
    if (sameMix(prev, p)) {
      this.loadFrozen();
      if (prev.tracks !== p.tracks) this.syncSamples();
      return;
    }
    const moved = this.followTrackMove(prev, p);
    const oldPlan = this.plan;
    this.plan = mixPlan(p);
    if (p.tracks !== prev.tracks) this.inputs = this.resolveInputs(p);
    this.busChains = busRings(this.plan);
    const track = this.listening?.track;
    if (track !== undefined && track !== null &&
        (prev.tracks[track]?.id !== p.tracks[track]?.id || oldPlan.direct[track] !== this.plan.direct[track])) {
      this.listening?.finish('The selected track or its routing changed during listening.');
    }
    this.gains = projectGains(p);
    // A strip lane that went away gives its strip back to the fader.
    if (this.mixAuto.size && prev.arrangement?.automation !== p.arrangement?.automation) {
      const keep = new Set((p.arrangement?.automation ?? []).map((l) => `${l.device}\u0000${l.param}`));
      for (const k of [...this.mixAuto.keys()]) if (!keep.has(k)) this.mixAuto.delete(k);
    }
    this.resyncUnbypassed(prev, p);
    this.loadFrozen();
    this.pushGains(moved);
    if (prev.tracks !== p.tracks) this.syncSamples();
  }

  /** A bypassed effect gets no renders, so it misses param events: re-send the project's params when it comes back. */
  private resyncUnbypassed(prev: Project, next: Project): void {
    const was = new Set<string>();
    for (const c of allChains(prev)) for (const fx of c.effects) if (fx.bypass) was.add(fx.id);
    if (was.size === 0) return;
    for (const c of allChains(next)) {
      for (const fx of c.effects) {
        if (fx.bypass || !was.has(fx.id)) continue;
        const s = this.devices.get(fx.id);
        if (s?.ready) {
          if (fx.params.quality !== undefined) s.quality?.reset(fx.params.quality);
          s.handle.send({ type: 'state.set', state: { params: fx.params, device: null } });
          s.recovery?.events.restoreParams(fx.params);
        }
      }
    }
  }

  get leadFrames(): number { return Math.round(((this.horizonLock ?? this.horizonMs) * SAMPLE_RATE) / 1000) + BLOCK; }
  get liveLatencyMs(): number { return Math.round((this.leadFrames * 1000) / SAMPLE_RATE + this.audio.latency * 1000); }

  pushGains(moved = false): void {
    const plan = this.plan;
    const latency = mixLatency(this.project, (c) => this.chainLatency(c));
    this.latency = this.delayKeys ? { ...latency, delayKeys:this.delayKeys } : latency;
    // A group/return/master change takes effect on the first newly planned
    // block. Switching the direct mask immediately would drop or double the
    // mix that is already buffered. Ordinary fader moves remain immediate.
    const previous = this.lastRouting;
    const direct = plan.direct, gains = this.gains.rings, master = dbToGain(this.project.masterVolume ?? 0);
    const changed = moved || (previous && direct.some((v, i) => v !== previous.direct[i]));
    const cutover = changed ? this.scheduler.frontier : previous?.at ?? 0;
    const at = cutover > this.audibleFrame ? cutover : undefined;
    if (at && !changed && previous) {
      if (master !== previous.master || gains.some((v, i) => v !== previous.gains[i])) {
        this.audio.send({ t:'gains', gains, master, preserveRouting:true });
      }
    } else this.audio.send({ t:'gains', gains, master, direct, at });
    this.lastRouting = { direct, gains, master, at:at ?? 0 };
    const sources = new Set(this.sources());
    const mask = Array.from({ length: RINGS }, (_, i) => {
      if (isTrackChain(i)) return sources.has(i) || (plan.busy && this.project.tracks[i]?.group) ? 1 : 0;
      if (i === MASTER_CHAIN) return plan.masterRing ? 1 : 0;
      return plan.returns[i - RETURN_A] ? 1 : 0;
    });
    this.audio.send({ t:'expectTracks', mask, at });
  }

  /**
   * The latency of chain `chain` (frames): the sum of the latencies declared by its live devices (the instrument
   * and the effects that are not bypassed, mounted and ready). A frozen track has none (its audio is aligned when
   * it is rendered), nor has a track that does not play.
   */
  chainLatency(chain: number): number {
    const p = this.project;
    let first = 1;
    if (isTrackChain(chain)) {
      const t = p.tracks[chain];
      if (!t || t.frozen) return 0;
      if (!t.group) {
        if (!t.instrument || !this.isReady(chain, 0)) return 0;
        first = 0;
      }
    }
    const effects = chainEffects(p, chain);
    if (!effects) return 0;
    let sum = 0;
    for (let k = first; k <= effects.length; k++) {
      if (k > 0 && effects[k - 1]!.bypass) continue;
      const s = this.sessionAt(chain, k);
      if (s && this.canRender(s)) sum += s.info.hello?.latency ?? 0;
    }
    return sum;
  }

  /** The whole mix's latency at the master (frames): what compensation delays the earliest strips by. */
  get mixLatency(): number { return this.latency.total; }

  /** A strip's tone and width settings (tracks, groups, returns; the master chain has none). */
  private stripOf(ring: number): { readonly id: string; readonly s?: StripSettings } {
    if (isTrackChain(ring)) { const t = this.project.tracks[ring]; return { id: t?.id ?? `t${ring}`, s: t }; }
    if (isReturn(ring)) { const b = returnsOf(this.project)[ring - RETURN_A]; return { id: b?.id ?? `r${ring}`, s: b }; }
    return { id: 'master' };
  }

  /** Track rings that deliver a chain output each block: an instrument that is ready, or a frozen track's audio. */
  private sources(): number[] {
    return this.project.tracks.flatMap((t, i) => {
      if (t.group || (this.renderOnly && !this.renderOnly.has(i))) return [];
      if (t.frozen) return [i];
      return t.instrument && this.isReady(i, 0) ? [i] : [];
    });
  }

  // ---------------------------------------------------------------- freeze

  /** Load the audio of every frozen track (once). Until it is in, a frozen track plays silence. */
  private loadFrozen(): void {
    for (const t of this.project.tracks) {
      const id = t.frozen?.sample;
      if (!id || this.frozenPcm.has(id) || this.frozenLoading.has(id)) continue;
      this.frozenLoading.add(id);
      void getSample(id).then((pcm) => { if (pcm) this.frozenPcm.set(id, pcm); }).catch(() => {}).finally(() => this.frozenLoading.delete(id));
    }
  }

  /** Whether a frozen track's audio is loaded (it plays silence until then). */
  frozenReady(sample: string): boolean { return this.frozenPcm.has(sample); }

  /** Keep a rendered freeze in memory (it was just stored). */
  holdFrozen(sample: string, pcm: Float32Array): void { this.frozenPcm.set(sample, pcm); }

  /**
   * A frozen track's block: its audio from wherever the song is (the plan's anchors, else the last one carried
   * over), silence where the song is silent or the track plays a GROOVE clip.
   */
  private frozenBlock(track: number, plan: BlockPlan, carry: SongAnchor | null): Float32Array {
    const out = new Float32Array(plan.frames * 2);
    const t = this.project.tracks[track];
    const pcm = t?.frozen ? this.frozenPcm.get(t.frozen.sample) : undefined;
    if (!pcm || !plan.timeline[track]) return out;
    const steps = compileTempo(this.project.arrangement?.tempo ?? [], this.project.bpm);
    const anchors = [...(carry ? [carry] : []), ...plan.song];
    const total = pcm.length >> 1;
    for (let k = 0; k < anchors.length; k++) {
      const a = anchors[k]!;
      const from = Math.max(plan.t0, a.frame);
      const to = Math.min(plan.t0 + plan.frames, anchors[k + 1]?.frame ?? Infinity);
      if (to <= from) continue;
      const src0 = songFrame(steps, this.project.bpm, a.tick, SAMPLE_RATE, 0) + (from - a.frame);
      for (let f = from; f < to; f++) {
        const s = src0 + (f - from);
        if (s < 0 || s >= total) continue;
        const o = (f - plan.t0) * 2;
        out[o] = pcm[s * 2]!;
        out[o + 1] = pcm[s * 2 + 1]!;
      }
    }
    return out;
  }

  private listenId = 0;
  private listening: ListeningWindow | null = null;

  /** Sample the playing mixer, without rescheduling notes or running any extra render. */
  listen(seconds: number, track: number | null, options: { allowGaps?: boolean } = {}): Promise<LiveAudioWindow> {
    if (!Number.isFinite(seconds) || seconds < 0.25 || seconds > MAX_LISTEN_SECONDS) return Promise.reject(new Error('Invalid listening duration'));
    if (track !== null && (!Number.isInteger(track) || !this.project.tracks[track])) return Promise.reject(new Error('Listening needs an existing track'));
    if (this.exporting) return Promise.reject(new Error('An offline render is running. Listen when it finishes.'));
    if (!this.audio.running) return Promise.reject(new Error('Start the studio audio to listen.'));
    if (this.listening) return Promise.reject(new Error('A listening window is already open.'));
    const id = this.listenId = (this.listenId + 1) >>> 0;
    const frames = Math.round(seconds * SAMPLE_RATE);
    // Stems that feed a bus use the exact fader and pan automation from the next dispatched blocks.
    const start = track === null ? this.audibleFrame : this.scheduler.frontier;
    return new Promise((resolve, reject) => {
      const finish = (error?: string) => {
        const capture = this.listening;
        if (!capture || capture.id !== id) return;
        this.listening = null;
        clearTimeout(timeout);
        if (error || capture.frame === null) {
          this.audio.send({ t: 'listen', id, frame: 0, track: null, blocks: 0 });
          reject(new Error(error ?? 'The mixer returned no audio.'));
        } else {
          resolve({ pcm: capture.pcm, frame: capture.frame, songTick: capture.songTick, missingFrames: capture.missingFrames });
        }
      };
      const timeout = setTimeout(() => finish('The live mixer did not return a complete listening window.'), seconds * 1000 + 2000);
      this.listening = { id, track, start, received: 0, frame: null, songTick: null, pcm: new Float32Array(frames * 2),
        allowGaps: options.allowGaps === true, missingFrames: 0, gains: new Map(), finish };
      this.audio.send({ t: 'listen', id, frame: start, track, blocks: Math.ceil(frames / BLOCK), tailFrames: frames % BLOCK || BLOCK });
    });
  }

  private acceptListenBlock(m: Extract<AudioEvent, { t: 'listen' }>): void {
    const capture = this.listening;
    if (!capture || capture.id !== m.id) return;
    appendListenBlock(capture, m, this.scheduler, this.gains);
  }

  // ---------------------------------------------------------------- clock

  private previousClockFrame?: number;

  private onAudio(m: AudioEvent): void {
    if (m.t === 'pcmReady') {
      this.onRouteEvent(m);
      return;
    }
    if (m.t === 'listen') { this.acceptListenBlock(m); return; }
    if (m.t === 'output') { this.output = m.output; this.emit(); return; }
    if (m.t === 'ports') { this.midiInputs = m.count; this.emit(); return; }
    if (m.t === 'midi') {
      if (!this.exporting) this.onMidi?.(m.note, m.velocity, Math.max(0, m.frame - Math.round(this.audio.latency * SAMPLE_RATE)));
      return;
    }
    if (m.t === 'clock') {
      if (m.horizon !== undefined) this.horizonMs = m.horizon;
      this.audibleFrame = m.frame;
      if (!this.exporting) {
        const start = performance.now();
        const advanced = this.previousClockFrame === undefined ? BLOCK : m.frame - this.previousClockFrame;
        this.previousClockFrame = m.frame;
        this.governor.clock(m.frame, start);
        if (this.sinkWorker) this.host.advanceSink(start);
        this.advanceRoutes(m.frame);
        this.startup.clock(m.frame, m.target ?? m.frame + this.leadFrames, m.restart);
        const end = performance.now();
        this.governor.mainThreadBusy(end - start, advanced, end);
      }
      return;
    }
    if (m.t === 'meters') this.onMeters(m);
    else this.deviceEvent(m);
  }

  private onMeters(m: Extract<AudioEvent, { t:'meters' }>) {
    if (!m.peaks || !m.master || !m.starved) return;
    this.meters = { peaks: m.peaks, master: m.master, starved: m.starved };
    if (!this.exporting) for (const w of this.levelTaps) w.meters(m.peaks, m.master);
    const now = performance.now();
    this.observeStarvation(now, m.starved);
    if (now - this.incWindowStart > 1000) {
      this.incPerSec = Math.round((this.incCount * 1000) / (now - this.incWindowStart || 1));
      this.incCount = 0;
      this.incWindowStart = now;
    }
    this.watchdog(now);
    if (!this.exporting) this.observeLoad(now, m);
    this.emit();
  }

  private observeStarvation(now: number, starved: number[]) {
    let delta = 0;
    for (let i = 0; i < starved.length; i++) delta += Math.max(0, starved[i]! - (this.lastStarved[i] ?? 0));
    if (!this.exporting && delta > 0) {
      const rings = starved.map((v, i) => Math.max(0, v - (this.lastStarved[i] ?? 0)));
      this.starveLog.push({ at: now, rings });
    }
    this.lastStarved = starved;
    while (this.starveLog.length && now - this.starveLog[0]!.at > XRUN_WINDOW_MS) this.starveLog.shift();
    if (delta > 0 && !this.exporting) {
      this.xruns += delta;
      this.lastStarveAt = now;
      if (!this.audio.native && this.horizonLock === null) this.growHorizon();
    } else if (!this.audio.native && this.horizonLock === null && now - this.lastStarveAt > 10000 && this.horizonMs > H_MIN) {
      this.horizonMs = Math.max(H_MIN, this.horizonMs - 10);
      this.lastStarveAt = now - 8000; // decay in steps of 10 ms every ~2 s
    }
  }

  private growHorizon() {
    // Limit catch-up to one additional render per chain. A late wave of
    // meter reports must not immediately enqueue a second burst of work.
    const delta = this.audibleFrame - (this.lastGrowth ?? -Infinity);
    if (delta >= 0 && delta < 12 * BLOCK) return;
    this.horizonMs = Math.min(H_MAX, this.horizonMs + 10);
    this.lastGrowth = this.audibleFrame;
  }

  private deviceEvent(m: AudioEvent) {
    if (m.t === 'error' || m.t === 'restarting') this.listening?.finish('Audio restarted during listening.');
    if (m.t === 'inputError') {
      this.disableLive();
      this.live = 'denied';
      this.liveError = m.message;
      this.emit();
      return;
    }
    if (m.t === 'error') { this.audioError = m.message; this.audioRestarting = ''; this.disableLive(); this.logAudio('gave up', m.message); this.emit(); return; }
    if (m.t === 'restarting') {
      this.audioRestarting = m.message;
      this.cancelRoutes();
      if (this.live !== 'off') this.disableLive();
      this.logAudio('stopped', m.message);
      this.emit();
      return;
    }
    if (m.t === 'restarted') {
      // A fresh engine knows nothing: give it the mix and the horizon lock again. Blocks sent to the old one are
      // gone, so it hears silence (not starvation) up to what was already rendered; the clock carries on from
      // m.frame, which the next clock's pump skips ahead to.
      this.audioRestarting = '';
      this.audioError = '';
      this.audioRestarts++;
      this.lastRouting = undefined;
      this.previousClockFrame = undefined;
      this.startup.reset();
      this.governor.reset();
      this.pushGains();
      if (this.lock !== null) this.audio.send({ t: 'horizon', ms: this.lock });
      this.audio.send({ t: 'quiet', until: Math.max(m.frame, this.scheduler.frontier) + BLOCK });
      this.logAudio('recovered', m.message);
      this.emit();
      return;
    }
  }

  /** Request blocks until the frontier is a lead ahead of the audible frame. */
  private pump(frame: number, target = frame + this.leadFrames, restart?: number): void {
    // After a long stall the frontier can fall behind the clock; skip ahead instead of rendering the past.
    if (this.scheduler.frontier < frame) {
      const resumedAt = restart ?? Math.ceil((frame + this.leadFrames / 2) / BLOCK) * BLOCK;
      if (this.scheduler.playing) this.skippedBlocks += Math.max(0, Math.round((resumedAt - this.scheduler.frontier) / BLOCK));
      this.scheduler.frontier = resumedAt;
      this.audio.send({ t: 'quiet', until: this.scheduler.frontier + BLOCK });
    }
    let guard = 0;
    while (this.scheduler.frontier < target && guard++ < 64) {
      const start = performance.now();
      const plan = this.scheduler.next(this.metronome);
      try {
        this.dispatch(plan, start);
      } catch (e) {
        // One block that can't be dispatched is lost (a gap), never the engine: the next block tries afresh. Said
        // once a second at most, so a fault that repeats is visible without flooding the console.
        this.lostBlocks++;
        const now = performance.now();
        if (now - this.lastDispatchError > 1000) { this.lastDispatchError = now; console.error(`[wubl] a block could not be dispatched (${this.lostBlocks} lost so far)`, e); }
        this.jobs.forEach((j, k) => { if (j.t0 === plan.t0) this.jobs.delete(k); });
        continue;
      }
      // The worklet drops duplicates (same frame) and clicks already in the past.
      if (this.metronome && plan.playing) for (const b of plan.beats) this.audio.send({ t: 'click', at: b.frame, accent: b.accent });
    }
  }

  /** Measure levels until the returned window is closed: every module's output, each chain's, the strips, the notes. */
  openLevels(): { readonly window: LevelWindow; close(): void } {
    const w = new LevelWindow();
    this.levelTaps.add(w);
    return { window: w, close: () => { this.levelTaps.delete(w); } };
  }

  private staticGains?: readonly [RoutingGains, RoutingGains];
  private blockGains(plan: BlockPlan): readonly [RoutingGains, RoutingGains] {
    // Strip automation: the gains at the block's start, then its events, then the gains at its end.
    let g0 = this.gains;
    let g1 = this.gains;
    if (!plan.playing) this.mixAuto.clear();
    else {
      let had = this.mixAuto.size > 0;
      if (had) g0 = projectGains(this.project, this.mixAuto);
      for (const [device, events] of plan.params) {
        const strip = mixStrip(device);
        if (strip === null) continue;
        for (const e of events) if (e.kind === 'param') { this.mixAuto.set(mixAutoKey(strip, e.id), e.value); had = true; }
      }
      if (had) g1 = projectGains(this.project, this.mixAuto);
      if (g0 === this.gains && g1 !== this.gains) g0 = g1;
    }
    const gains = g0 === g1 && this.staticGains && this.staticGains[0] === g0
      ? this.staticGains : [g0, g1] as const;
    if (g0 === this.gains && g1 === this.gains) this.staticGains = gains;
    this.exportGains?.set(plan.t0, gains);
    const capture = this.listening;
    if (capture && capture.track !== null && !this.plan.direct[capture.track] && plan.t0 >= capture.start) {
      const i = capture.track * 2;
      capture.gains.set(plan.t0, [g0.rings[i]!, g0.rings[i + 1]!, g1.rings[i]!, g1.rings[i + 1]!]);
    }
    return gains;
  }

  private dispatch(plan: BlockPlan, start?: number): void {
    const [g0, g1] = this.blockGains(plan);
    const carry = this.songCarry;
    this.songCarry = plan.playing ? plan.song[plan.song.length - 1] ?? carry : null;
    const { insts, delivering } = this.collectSources();
    const graph = this.plan;
    const lat = this.latency;
    const busChains = !this.renderOnly ? this.busChains : [];
    if (start !== undefined) this.governor.begin(plan.t0, start, delivering.length + busChains.length);
    // An isolated render taps chain outputs before the fader: no bus (group, return, master chain) runs.
    if (graph.busy && !this.renderOnly) {
      for (const chain of busChains) {
        const fx = chainEffects(this.project, chain) ?? [];
        this.busPlans.set(plan.t0 * RINGS + chain, { id:this.busId(chain), frames: plan.frames, bpm: plan.bpm, playing: plan.playing, effects: fx, fxEvents: plan.params.size ? fx.map((e) => plan.params.get(e.id) ?? []) : NO_PARAMS, lat, direct: !!graph.direct[chain] });
      }
      this.buses.open(plan.t0, plan.frames, delivering, graph, g0, g1, lat);
    }
    const tracks = this.project.tracks;
    for (let track = 0; track < tracks.length; track++) {
      const t = tracks[track]!;
      if (this.renderOnly && !this.renderOnly.has(track)) continue;
      if (t.frozen && !t.group) {
        // A frozen track plays its rendered audio: no module renders. Its chain output is ready now.
        this.chainDone({ track, t0: plan.t0, frames: plan.frames, bpm: plan.bpm, playing: plan.playing, fxEvents: NO_PARAMS, effects: t.effects, stage: 0, lat, direct: !!graph.direct[track] }, this.frozenBlock(track, plan, carry));
        continue;
      }
      const inst = insts[track];
      if (!t.instrument || !inst) continue;
      // Note FX go only to an instrument that declared them.
      let notes = plan.notes[track] ?? [];
      if (notes.some((e) => e.kind === 'fx')) {
        const declared = inst.info.hello?.noteFx;
        notes = notes.filter((e) => e.kind !== 'fx' || (declared?.some((f) => f.id === e.id) ?? false));
      }
      const events = mergeEvents(notes, plan.params.get(t.instrument.id));
      const fxEvents = plan.params.size ? t.effects.map((fx) => plan.params.get(fx.id) ?? []) : NO_PARAMS;
      if (this.levelTaps.size && !this.exporting) {
        const ons = events.reduce((n, e) => n + (e.kind === 'on' ? 1 : 0), 0);
        for (const w of this.levelTaps) w.noteOns(track, ons);
      }
      const job: ChainJob = { track, t0: plan.t0, frames: plan.frames, bpm: plan.bpm, playing: plan.playing, fxEvents, effects: t.effects, stage: 0, lat, direct: !!graph.direct[track] };
      this.requestInstrument(inst, t, job, events, insts);
    }
  }

  private busId(chain: number) {
    const p = this.project;
    return isTrackChain(chain) ? p.tracks[chain]?.id : p.returns?.[chain - RETURN_A]?.id;
  }

  /** Run a bus input (a return's send sum, or the whole mix for the master chain) through that bus's effects. */
  private startBus(chain: number, t0: number, pcm: Float32Array): void {
    const key = t0 * RINGS + chain;
    const plan = this.busPlans.get(key);
    this.busPlans.delete(key);
    const position = plan?.position ?? chain;
    if (plan && plan.id !== this.busId(position)) {
      this.retireChain({ track:chain, t0, lat:plan.lat });
      return;
    }
    const frames = plan?.frames ?? pcm.length / 2;
    if (!this.exporting) for (const w of this.levelTaps) w.input(chain, pcm);
    const job: ChainJob = { track: chain, position, t0, frames, bpm: plan?.bpm ?? this.project.bpm, playing: plan?.playing ?? false, effects: plan?.effects ?? chainEffects(this.project, chain) ?? [], fxEvents: plan?.fxEvents ?? NO_PARAMS, stage: 0, lat: plan?.lat ?? this.latency, direct: plan?.direct ?? !!this.plan.direct[chain] };
    const next = this.nextStage(job);
    if (!next) { this.chainDone(job, pcm); return; }
    this.jobs.set(t0 * RINGS + position, job);
    this.sendStage(next, job, pcm);
  }

  protected onBlock(s: Session, m: Record<string, unknown>): void {
    this.incCount++;
    const t0 = Number(m.t0);
    const frames = Number(m.frames);
    if (!Number.isSafeInteger(t0) || frames !== BLOCK) { this.stopDevice(s, 'invalid block size or time'); return; }
    const pcm = checkedBlock(decodePcm(m.pcm, frames), frames);
    if (!pcm) { this.stopDevice(s, 'malformed block'); return; }
    const key = t0 * RINGS + s.info.track;
    const job = this.jobs.get(key);
    s.recovery?.events.settled(t0);
    if (!job || job.owner !== s || job.waitingForSource || this.sessionAt(job.position ?? job.track, job.stage) !== s) return;
    this.received(s, t0, Number(m.ms), performance.now());
    if (this.exporting) this.renderWatch?.progress(performance.now());
    let out: Float32Array = pcm;
    if (job.slot) {
      // A shaped slot: decode mid/side against the dry (delayed by the effect's latency), then blend.
      const dry = this.slotDry.process(s.info.instanceId, t0, job.slot.dry, frames, s.info.hello?.latency ?? 0) ?? job.slot.dry;
      out = slotOutput(pcm, dry, frames, job.slot.ms, job.slot.mix);
      job.slot = null;
    }
    if (!this.exporting) for (const w of this.levelTaps) w.stage(job.track, job.stage, out);
    const next = this.nextStage(job);
    if (next) {
      this.sendStage(next, job, out);
      return;
    }
    this.jobs.delete(key);
    this.chainDone(job, out);
  }

  protected retireChain(job: Pick<ChainJob, 'track' | 't0' | 'lat'>) {
    this.cancelledChains++;
    const {track, t0} = job;
    this.governor.retireChain(t0);
    const key = job.lat.delayKeys?.[track] ?? track;
    if (this.sidechains.wants(key, t0)) this.sidechains.deliver(key, t0, null);
    if (this.buses.wants(track, t0)) this.buses.done(track, t0, null);
  }

  /**
   * A chain's output for a block: to its listeners (sidechains, buses) and to its mixer ring. The chain output
   * (`pcm`) goes to the level taps, the sidechains and the export's post-fx tap; the strip's filters and width
   * then apply, and that goes to the bus sums and (delayed by its edge to the master, for a strip the mixer sums
   * itself) to the mixer ring.
   */
  protected chainDone(job: ChainJob, pcm: Float32Array): void {
    const t0 = job.t0;
    if (!this.exporting) for (const w of this.levelTaps) w.output(job.track, pcm);
    // INC postMessage clones before returning. Every sidechain has finished reading before the mixer transfer.
    const key = job.lat.delayKeys?.[job.track] ?? job.track;
    if (isTrackChain(job.track) && this.sidechains.wants(key, t0)) this.sidechains.deliver(key, t0, pcm);
    const strip = this.stripOf(job.position ?? job.track);
    const out = this.strips.process(strip.id, t0, pcm, job.frames, strip.s);
    const ring = job.direct && !this.renderOnly ? this.buses.delayDirect(job.track, t0, out, job.frames, job.lat) : out;
    // Bus sums can retain this buffer across replies. Only a Web Audio transfer detaches it.
    if (this.buses.wants(job.track, t0)) this.buses.done(job.track, t0, out, !this.audio.native && !this.exportSink && ring === out);
    if (this.exportSink) { this.exportSink(job.track, t0, ring, pcm); return; }
    const data = ring.buffer.byteLength === ring.byteLength ? ring : ring.slice();
    this.audio.send({ t: 'blk', track: job.track, t0, data });
    this.governor.delivered(t0);
  }

  /** A module as a render failure names it. */
  private moduleRef(s: Session): RenderModule {
    return { id: s.info.instanceId, name: s.info.hello?.name ?? s.info.kind, kind: s.info.kind, where: chainLabel(s.info.track), chain: s.info.slot, instance: 'live' };
  }

  /** Stop the render running now: it fails as cancelled, and nothing it rendered is used. False when none runs. */
  cancelRender(): boolean {
    if (!this.exporting) return false;
    this.exportAbort ??= { message: 'the render was cancelled; nothing was rendered', error: 'cancelled', retryable: true };
    // Nothing has been sent to these modules yet. Let them finish mounting
    // for playback without holding up cancellation. Already sent configure
    // requests must settle before playback can reuse those processors.
    for (const [s, done] of this.readyWaiters) if (!s.info.hello) done();
    return true;
  }

  /** While exporting: note a module the render goes without (once per module). */
  protected skip(id: string, kind: string, track: number, slot: number, s: Session | undefined): void {
    if (this.renderSkipped.has(id)) return;
    const f = this.failed.get(id);
    const why: SkippedModule['why'] = !s ? 'not loaded' : s.info.status === 'stopped' ? 'stopped' : 'not ready';
    const error = s?.info.error ?? f?.error;
    this.renderSkipped.set(id, { id, kind, track, slot, why, ...(error ? { error } : {}) });
    if (this.renderAllowedMissing && !this.renderAllowedMissing.includes(id)) {
      const name = s?.info.hello?.name ?? f?.hello?.name ?? kind;
      this.exportAbort ??= { message: `${name} on ${chainLabel(track)} could not run; nothing was saved`, error: 'module_not_ready', retryable: true, module: s ? this.moduleRef(s) : { id, name, kind, where: chainLabel(track), chain: slot, instance: 'live' } };
    }
  }

  private watchdog(now: number): void {
    // Our own stall (mounting frames, a long task) delays every reply alike: not the modules' fault.
    const stall = this.lastWatch ? now - this.lastWatch : 0;
    this.lastWatch = now;
    if (stall > 250) for (const s of this.devices.values()) s.lastReply = Math.max(s.lastReply, now - 100);
    // While frames are mounting the page is busy: give modules longer before calling them dead.
    const limit = this.mounting.size ? WATCHDOG_MS * 4 : WATCHDOG_MS;
    if (this.exporting) return;
    const horizon = this.horizonLock ?? this.horizonMs;
    for (const s of this.devices.values()) {
      const problem = moduleProblem(s, now, limit, horizon);
      if (problem) this.stopDevice(s, problem);
    }
    // Drop chain jobs that can never complete (older than the audible frame). Never during a render: its blocks sit
    // on its own timeline, only 10 s ahead of the live clock, which keeps running; a render slower than real time
    // falls behind it within seconds, and dropping its jobs then lost every block in flight (issue #94).
    for (const [k, j] of this.jobs) if (j.t0 + j.frames < this.audibleFrame - SAMPLE_RATE) this.jobs.delete(k);
    this.buses.dropBefore(this.audibleFrame - SAMPLE_RATE);
    for (const k of this.busPlans.keys()) if (k < (this.audibleFrame - SAMPLE_RATE) * RINGS) this.busPlans.delete(k);
    // A sidechain block not in by the time it is audible never will be (a lost chain job): render with silence.
    this.sidechains.failBefore(this.audibleFrame);
  }

  protected stopDevice(s: Session, reason: string): void {
    s.recovery?.cancel();
    s.info.status = 'stopped';
    this.releaseRoute(s);
    s.info.error = reason;
    this.readyWaiters.get(s)?.();
    // Its track's blocks in flight will not come: whoever listens to it hears silence instead of waiting.
    this.sidechains.failTrack(this.delayKeys?.[s.info.track] ?? s.info.track);
    if (isTrackChain(s.info.track)) this.buses.failTrack(s.info.track, this.delayKeys);
    console.warn(`[wubl] ${s.info.kind} on track ${s.info.track + 1} stopped: ${reason}`);
    this.pushGains();
    this.emit();
    if (!this.exporting) this.autoRecover(s, reason);
    else {
      this.stoppedWhileExporting.push({ s, reason });
      // The rest of the render would be missing this module's sound: stop it now and say which, rather than hand back
      // audio that looks whole.
      // An isolated render only fails for a module it uses.
      if (!this.renderOnly || this.renderOnly.has(s.info.track)) {
        this.exportAbort ??= { message: `${s.info.hello?.name ?? s.info.kind} on ${chainLabel(s.info.track)} stopped during the render (${reason}); nothing was rendered`, error: 'module_stopped', module: this.moduleRef(s), retryable: false };
      }
    }
  }

  // ---------------------------------------------------------------- devices

  private closeDevice(id: string, session: Session) {
    this.devices.delete(id);
    this.releaseRoute(session);
    session.handle.close();
    if (!session.info.slot) this.sidechains.failTrack(this.delayKeys?.[session.info.track] ?? session.info.track);
    // Even when stopped we render for live audition. A new song must not
    // inherit a delivery timeout for a block whose entire graph was closed.
    if (!this.devices.size && !this.scheduler.playing) {
      this.startup.reset();
      this.governor.retireGraph(performance.now());
    }
  }

  /** Make the mounted devices match the project's chains (mount new, close removed). During a render: once it has ended. */
  async syncDevices(): Promise<void> {
    while (this.held) await this.held.done;
    const wanted = new Map<string, { ref: DeviceRef; track: number; slot: number }>();
    for (const c of allChains(this.project)) {
      if (c.instrument) wanted.set(c.instrument.id, { ref: c.instrument, track: c.chain, slot: 0 });
      c.effects.forEach((fx, i) => wanted.set(fx.id, { ref: fx, track: c.chain, slot: i + 1 }));
    }
    this.retireRequests(s => {
      const w = wanted.get(s.info.instanceId);
      return w?.ref.kind !== s.info.kind || w.track !== s.info.track || w.slot !== s.info.slot;
    });
    for (const [id, session] of this.devices) {
      // A patch or undo can reuse an instance ID with different code.
      if (wanted.get(id)?.ref.kind !== session.info.kind) this.closeDevice(id, session);
    }
    for (const id of this.failed.keys()) if (!wanted.has(id)) this.failed.delete(id);
    const mounts: Promise<void>[] = [];
    for (const [id, w] of wanted) {
      const existing = this.devices.get(id);
      if (existing) {
        if (existing.info.track !== w.track || existing.info.slot !== w.slot) this.releaseRoute(existing);
        if (existing.info.track !== w.track) existing.seenSlots = undefined;
        (existing.info as { track: number }).track = w.track; (existing.info as { slot: number }).slot = w.slot;
        continue;
      }
      const inflight = this.mounting.get(id);
      // Mounting already (another sync, a reload): wait for that one rather than reporting done before it is.
      if (inflight) { mounts.push(inflight); continue; }
      const m = this.mountDevice(w.ref).finally(() => this.mounting.delete(id));
      this.mounting.set(id, m);
      mounts.push(m);
    }
    this.emit();
    // A sampler that moved to another track needs that track's samples.
    this.syncSamples();
    if (mounts.length === 0) { this.pushGains(); return; }
    // Mounting frames (parse + compile) stalls the main thread; that is a load transient, not an underrun.
    this.quiet.begin();
    try {
      await Promise.all(mounts);
      await sleep(600); // let hello → configure → ready settle
    } finally {
      this.quiet.end(this.audibleFrame + SAMPLE_RATE);
    }
    this.pushGains();
  }

  /** Reload a stopped device in place. */
  async reload(instanceId: string): Promise<void> {
    while (this.held) await this.held.done;
    this.failed.delete(instanceId);
    const s = this.devices.get(instanceId);
    if (s) {
      this.retireRequests(owner => owner === s);
      this.closeDevice(instanceId, s);
    }
    await this.syncDevices();
  }

  /**
   * Reload a module and check it really runs again: it must reach ready and then answer render requests (blocks
   * coming back), not just mount. `answering` is null when the audio engine is not asking for blocks (audio off),
   * so it cannot be told.
   */
  async reloadVerified(instanceId: string, ms = 8000): Promise<ModuleHealth> {
    await this.reload(instanceId);
    return this.verify(instanceId, ms);
  }

  /** Wait for a module to be ready, then for blocks to come back from it. */
  async verify(instanceId: string, ms = 4000): Promise<ModuleHealth> {
    const end = performance.now() + ms;
    for (;;) {
      const s = this.devices.get(instanceId);
      if (s?.ready || s?.info.status === 'stopped' || this.failed.has(instanceId) || performance.now() > end) break;
      await sleep(40);
    }
    const s = this.devices.get(instanceId);
    if (s?.ready && s.info.status !== 'stopped') {
      const from = s.blocks;
      const until = Math.min(end, performance.now() + 1200);
      while (performance.now() < until && s.blocks === from && (s.info.status as DeviceStatus) !== 'stopped' && this.devices.get(instanceId) === s) await sleep(40);
    }
    return this.healthOf(instanceId);
  }

  healthOf(instanceId: string): ModuleHealth {
    return moduleHealth(instanceId, this.devices.get(instanceId), this.failed.get(instanceId),
      this.lastWatch, this.restarts.get(instanceId)?.length ?? 0);
  }

  xrunReport(): XrunReport {
    return reportXruns(this.starveLog, this.devices, this.xruns, this.horizonLock ?? this.horizonMs);
  }

  /** Every module in the project, mounted or not. */
  health(): ModuleHealth[] {
    const ids: string[] = [];
    for (const c of allChains(this.project)) { if (c.instrument) ids.push(c.instrument.id); c.effects.forEach((e) => ids.push(e.id)); }
    return ids.map((id) => this.healthOf(id));
  }

  /**
   * Reload modules one at a time (all stopped ones by default) and verify each: loading many frames at once stalls
   * the page, and the stall itself used to stop the modules that were fine. Sequential is slower and reliable.
   */
  async recover(ids?: readonly string[]): Promise<ModuleHealth[]> {
    const want = ids ?? this.health().filter((h) => h.state === 'stopped' || h.state === 'not answering').map((h) => h.id);
    const out: ModuleHealth[] = [];
    for (const id of want) {
      const h = await this.reloadVerified(id);
      this.log(id, h.state === 'running' || h.state === 'idle' ? 'recovered' : 'gave up', h.error ?? h.state);
      out.push(h);
    }
    return out;
  }

  /** The audio engine's own entries in the health log (kind 'audio', no track). */
  private logAudio(what: Studio['healthLog'][number]['what'], reason: string): void {
    this.healthLog.push({ at: Date.now(), id: 'audio', kind: 'audio engine', track: -1, slot: -1, what, reason });
    while (this.healthLog.length > 24) this.healthLog.shift();
  }

  /** RETRY: start the audio engine again. Desktop restarts it in place; otherwise (or an older build) the page reloads. */
  async restartAudio(): Promise<void> {
    const native = this.audio as { restart?: () => Promise<boolean> };
    if (native.restart && (await native.restart().catch(() => false))) {
      this.audioError = '';
      this.audioRestarting = 'restarting on request';
      this.emit();
      return;
    }
    location.reload();
  }

  private log(id: string, what: Studio['healthLog'][number]['what'], reason: string): void {
    const info = this.devices.get(id)?.info ?? this.failed.get(id);
    this.healthLog.push({ at: Date.now(), id, kind: info?.kind ?? '', track: info?.track ?? -1, slot: info?.slot ?? -1, what, reason });
    while (this.healthLog.length > 24) this.healthLog.shift();
  }

  /**
   * A module stopped: restart it once on its own after a moment, unless it already restarted twice in the last
   * minute (a module that keeps throwing stays stopped with its error, for a person or the agent to look at).
   */
  private autoRecover(s: Session, reason: string): void {
    const id = s.info.instanceId;
    this.log(id, 'stopped', reason);
    if (/bad hello|not allowed in this slot|no common encoding|unknown device/.test(reason)) return; // will fail the same way
    const now = performance.now();
    const recent = (this.restarts.get(id) ?? []).filter((t) => now - t < 60000);
    if (recent.length >= 2) { this.log(id, 'gave up', `stopped ${recent.length + 1} times in a minute: ${reason}`); return; }
    this.restarts.set(id, [...recent, now]);
    setTimeout(() => {
      if (this.exporting || this.devices.get(id) !== s || s.info.status !== 'stopped' || !this.currentRef(id)) return;
      void this.reloadVerified(id).then((h) => this.log(id, h.state === 'running' || h.state === 'idle' ? 'restarted' : 'gave up', h.error ?? h.state));
    }, 400);
  }

  /** Devices resolved from napplet addresses this session (address → verified bytes). */
  private readonly resolved = new Map<string, Promise<AddressDevice>>();

  /** A module loaded by address started from its kept copy (once per address per session): the store flashes it. */
  onFromCopy?: (title: string) => void;
  private readonly toldCopy = new Set<string>();

  /**
   * Resolve (once) and verify a device published as a napplet. Cached by normalised address for the session.
   *
   * Policy for modules loaded by address:
   *  1. The address comes first: the manifest from relays, the blobs from its servers, verified by kehto.
   *     Every success keeps a copy here (signed event + blobs, `saveAddressCopy`) when its blobs fit under
   *     MAX_MODULE_BYTES, so a later save can bundle it in the song file.
   *  2. If that fails (offline, relays or blob servers gone, bytes that don't verify), the kept copy (from an
   *     earlier resolve or from a song file) is verified offline with `verifyDevice`: the event must be the one
   *     the address names, signed by its author, and every blob must match. Only then is it mounted, marked
   *     `fromCopy`, and the module says it plays "the copy saved with the song".
   *  3. With no copy, or a copy that fails, the module stays stopped with the network error (and why the copy
   *     was refused).
   * A result from the copy is cached for the session like any other: the address is tried again next session.
   */
  resolveAddress(address: string): Promise<AddressDevice> {
    const a = normalizeAddress(address);
    let p = this.resolved.get(a);
    if (!p) {
      p = resolveDevice(a, { relays: addressRelays() }).then(
        (r) => {
          if (blobBytes(r.blobs) <= MAX_MODULE_BYTES) void saveAddressCopy(a, { title: r.title, event: { ...r.event }, blobs: r.blobs });
          return r;
        },
        async (e: unknown) => {
          const copy = await loadAddressCopy(a);
          if (!copy) throw e;
          try {
            return { ...(await verifyDevice(a, copy)), fromCopy: true };
          } catch (why) {
            throw new Error(`${e instanceof Error ? e.message : String(e)}; the copy saved with the song was refused: ${why instanceof Error ? why.message : String(why)}`);
          }
        },
      );
      this.resolved.set(a, p);
      p.catch(() => this.resolved.delete(a));
    }
    return p;
  }

  /**
   * A copy of a module loaded by address for a song file to carry: the one resolved this session, else the one
   * kept here, verified again (a copy kept from an opened song file is stored as it came). Null when there is none
   * that verifies, or its blobs are over MAX_MODULE_BYTES.
   */
  async addressCopy(address: string): Promise<AddressCopy | null> {
    const a = normalizeAddress(address);
    let r: ResolvedDevice | null = null;
    const session = this.resolved.get(a);
    if (session) r = await session.catch(() => null);
    if (!r) {
      const kept = await loadAddressCopy(a);
      if (kept) r = await verifyDevice(a, kept).catch(() => null);
    }
    if (!r || blobBytes(r.blobs) > MAX_MODULE_BYTES) return null;
    return { title: r.title, event: { ...r.event }, blobs: r.blobs };
  }

  /** Last valid hello seen per device kind (bundled id or normalised address). */
  private readonly kindHellos = new Map<string, Hello>();

  /**
   * The hello of a device kind, if one has been mounted or probed this
   * session (undefined until then: hellos come only from running the device).
   */
  helloOfKind(kind: string): Hello | undefined {
    return this.kindHellos.get(kind) ?? this.kindHellos.get(normalizeAddress(kind));
  }

  /**
   * Load a device by napplet address in quarantine: resolve and verify it,
   * mount it on no track (never routed to the mixer), wait for its hello,
   * configure it and ask for one silent block. The quarantine instance is
   * always closed. On success the verified bytes stay cached, so mounting the
   * same address afterwards does not fetch again.
   */
  async probe(address: string): Promise<ProbeResult> {
    let src: ResolvedDevice;
    try {
      src = await this.resolveAddress(address);
    } catch (e) {
      return { ok: false, reason: `could not fetch: ${e instanceof Error ? e.message : String(e)}` };
    }
    return this.probeSource(src);
  }

  /**
   * The same quarantine for bytes already in hand (a module written by the agent or handed over by a connected
   * one, kind `sha256:<hex>`). With `exercise`, the module is also played once after the silent block: a note for
   * an instrument, a tone through an effect. Its output must stay finite and bounded, and `peak` reports how loud
   * it was, so a module that never makes a sound can be told apart from one that works.
   */
  async probeSource(src: { address: string; html: string; title: string; hash: string }, opts: { exercise?: boolean } = {}): Promise<ProbeResult> {
    const q = await this.quarantine(src);
    if (!q.ok) return { ok: false, reason: q.reason, ...(q.hello ? { hello: q.hello } : {}) };
    const { hello, enc, send, waitFor, inbox } = q;
    try {
      const renderDeadline = performance.now() + PROBE_RENDER_MS;
      send({ type: 'configure', protocol: PROTOCOL_VERSION, sampleRate: SAMPLE_RATE, blockFrames: BLOCK, channels: 2, encoding: enc });
      const bad = { ok: false, reason: 'bad test render', hello } as const;
      if (!(await waitFor((m) => m.type === 'ready', renderDeadline))) return bad;
      const input = hello.role === 'effect' ? { input: encodePcm(new Float32Array(BLOCK * 2), enc) } : {};
      send({ type: 'render', t0: 0, frames: BLOCK, events: [], bpm: this.project.bpm, playing: false, ...input });
      const blk = await waitFor((m) => m.type === 'block', renderDeadline);
      if (!blk || blk.t0 !== 0 || blk.frames !== BLOCK || !decodePcm(blk.pcm, BLOCK)) return bad;
      // Exactly one block per render: a second reply in a short grace window fails the probe.
      await sleep(60);
      if (inbox.some((m) => m.type === 'block' || m.type === 'fault')) return bad;
      if (!opts.exercise) return { ok: true, hello, title: src.title, hash: src.hash };
      // Play it: four blocks with a note held (instrument) or a 220 Hz tone in (effect).
      let peak = 0;
      for (let b = 1; b <= 4; b++) {
        const t0 = b * BLOCK;
        const deadline = performance.now() + PROBE_RENDER_MS;
        let extra = {};
        if (hello.role === 'effect') {
          const tone = new Float32Array(BLOCK * 2);
          for (let i = 0; i < BLOCK; i++) tone[i * 2] = tone[i * 2 + 1] = 0.5 * Math.sin((2 * Math.PI * 220 * (t0 + i)) / SAMPLE_RATE);
          extra = { input: encodePcm(tone, enc) };
        }
        const events = hello.role === 'instrument' && b === 1 ? [{ t: t0, kind: 'on', note: 60, vel: 0.8 }] : [];
        send({ type: 'render', t0, frames: BLOCK, events, bpm: this.project.bpm, playing: true, ...extra });
        const out = await waitFor((m) => m.type === 'block' && m.t0 === t0, deadline);
        const pcm = out && out.frames === BLOCK ? decodePcm(out.pcm, BLOCK) : null;
        if (!pcm) return { ok: false, reason: `no block for a played render (t0 ${t0})`, hello };
        for (const x of pcm) {
          if (!Number.isFinite(x)) return { ok: false, reason: 'output is not finite (NaN or Infinity) when played', hello };
          peak = Math.max(peak, Math.abs(x));
        }
        if (peak > 4) return { ok: false, reason: `output too loud when played (peak ${peak.toFixed(2)}, must stay under 4)`, hello };
      }
      return { ok: true, hello, title: src.title, hash: src.hash, peak };
    } finally {
      q.close();
    }
  }

  /**
   * Start a module in a quarantine frame: mounted on no track (never routed to the mixer), out of sight, and
   * waited on for a valid hello. The caller talks to it with `send` / `waitFor` and must `close` it.
   */
  private async quarantine(src: { address: string; html: string; title: string; hash: string }): Promise<
    | { ok: true; hello: Hello; enc: Encoding; inbox: Record<string, unknown>[]; reports: unknown[]; send(m: unknown): void; waitFor(pred: (m: Record<string, unknown>) => boolean, deadline: number): Promise<Record<string, unknown> | null>; fault(): string | null; close(): void }
    | { ok: false; reason: string; hello?: Hello }
  > {
    const id = newId('probe');
    const helloDeadline = performance.now() + PROBE_HELLO_MS;
    let done = false;
    let handle: DeviceHandle | null = null;
    const inbox: Record<string, unknown>[] = [];
    const reports: unknown[] = [];
    const wakers = new Set<() => void>();
    const wake = () => { for (const w of [...wakers]) w(); };
    let closedReason: string | null = null;
    const mounting = this.host.mount(id, src.html, { title: src.title, hash: src.hash, timeoutMs: PROBE_HELLO_MS }).then(
      (h) => {
        if (done) { h.close(); return null; }
        handle = h;
        return h;
      },
      () => null,
    );
    // The frame is appended synchronously by mount: keep it out of sight.
    const frame = this.frameContainer.querySelector<HTMLIFrameElement>(`iframe[data-instance="${id}"]`);
    if (frame) frame.style.cssText = 'position:absolute;left:-10000px;top:0;width:1px;height:1px;border:0;visibility:hidden;pointer-events:none';
    const close = () => {
      done = true;
      (handle as DeviceHandle | null)?.close();
      if (!handle) this.frameContainer.querySelector(`iframe[data-instance="${id}"]`)?.remove();
    };
    const fault = () => {
      const f = inbox.find((m) => m.type === 'fault');
      return f ? `fault: ${String(f.message ?? 'device fault')}` : closedReason !== null ? `closed: ${closedReason}` : null;
    };
    /** Wait for a message matching `pred` until `deadline` (performance.now ms); null on timeout, fault or close. */
    const waitFor = async (pred: (m: Record<string, unknown>) => boolean, deadline: number): Promise<Record<string, unknown> | null> => {
      for (;;) {
        const i = inbox.findIndex(pred);
        if (i >= 0) return inbox.splice(i, 1)[0]!;
        if (fault() !== null) return null;
        const left = deadline - performance.now();
        if (left <= 0) return null;
        await new Promise<void>((r) => { const w = () => { wakers.delete(w); r(); }; wakers.add(w); setTimeout(w, left); });
      }
    };
    const h = await Promise.race([mounting, sleep(PROBE_HELLO_MS).then(() => null)]);
    if (!h) { close(); return { ok: false, reason: 'no handshake in 8 s' }; }
    h.onClosed((r) => { closedReason = r; wake(); });
    h.onMessage((p) => {
      if (typeof p !== 'object' || p === null) return;
      // Protocol 0.6 reports are kept apart (never mistaken for a reply), bounded.
      if ((p as { type?: unknown }).type === 'report') { if (reports.length < 4096) reports.push(p); return; }
      inbox.push(p as Record<string, unknown>); wake();
    });
    const raw = await waitFor((m) => m.type === 'hello', helloDeadline);
    if (!raw) { close(); return { ok: false, reason: 'no handshake in 8 s' }; }
    const hello = checkHello(raw);
    if (typeof hello === 'string') { close(); return { ok: false, reason: hello }; }
    this.kindHellos.set(src.address, hello);
    const enc = negotiateEncoding(hello.encodings);
    if (!enc) { close(); return { ok: false, reason: 'no common encoding', hello }; }
    return { ok: true, hello, enc, inbox, reports, send: (m) => h.send(m), waitFor, fault, close };
  }

  /**
   * The module workbench's way in: a module in quarantine, driven render by render (see bench/driver.ts). Renders
   * may be in flight together; each reply is matched by its t0. While it runs, underruns are not reported (the
   * module shares the main thread with playback).
   */
  async benchDriver(src: { address: string; html: string; title: string; hash: string }): Promise<Driver> {
    const q = await this.quarantine(src);
    if (!q.ok) throw new Error(q.reason);
    const enc: Encoding = q.hello.encodings.includes('f32') ? 'f32' : q.enc;
    this.quiet.begin();
    let open = true;
    const fail = (what: string) => new Error(q.fault() ?? what);
    return {
      hello: q.hello,
      async reset() {
        // A fault from the last run (the module threw) is cleared: configure starts a fresh processor.
        for (let i = q.inbox.length - 1; i >= 0; i--) if (q.inbox[i]!.type === 'fault' || q.inbox[i]!.type === 'block') q.inbox.splice(i, 1);
        q.send({ type: 'configure', protocol: PROTOCOL_VERSION, sampleRate: SAMPLE_RATE, blockFrames: BLOCK, channels: 2, encoding: enc });
        if (!(await q.waitFor((m) => m.type === 'ready', performance.now() + 5000))) throw fail('no ready after configure');
      },
      async render(t0, frames, events, input) {
        q.send({ type: 'render', t0, frames, events, bpm: 120, playing: true, ...(input ? { input: encodePcm(input.slice(), enc) } : {}) });
        const b = await q.waitFor((m) => m.type === 'block' && m.t0 === t0, performance.now() + 10000);
        if (!b) throw fail(`no block for the render at frame ${t0} within 10 s`);
        const pcm = b.frames === frames ? decodePcm(b.pcm, frames) : null;
        if (!pcm) throw fail(`a malformed block at frame ${t0}`);
        return { pcm, ms: typeof b.ms === 'number' && Number.isFinite(b.ms) ? b.ms : null };
      },
      reports(): ReportMessage[] {
        // Protocol 0.6: only a module that declared reports is listened to.
        return q.reports.splice(0).map((m) => acceptReport(q.hello, m)).filter((r): r is ReportMessage => r !== null);
      },
      close: () => {
        if (!open) return;
        open = false;
        q.close();
        this.quiet.end(this.audibleFrame + SAMPLE_RATE);
      },
    };
  }

  /** The project may move, freeze or replace a processor while its frame loads. */
  private currentMount(ref: DeviceRef): DeviceInfo | undefined {
    const now = findModule(this.project, ref.id);
    if (!now || this.project.tracks[now.chain]?.frozen) return;
    if (now.ref.kind !== ref.kind) { setTimeout(() => void this.syncDevices(), 0); return; }
    return { instanceId:ref.id, kind:ref.kind, track:now.chain, slot:now.slot, status:'loading', hello:null };
  }

  private async mountDevice(ref: DeviceRef): Promise<void> {
    let source: { html: string; title: string; hash: string; fromCopy?: boolean };
    let handle: DeviceHandle;
    try {
      const bundled = BUNDLED_DEVICES.find((d) => d.id === ref.kind);
      if (bundled) source = bundled;
      else if (isNappletAddress(ref.kind)) source = await this.resolveAddress(ref.kind);
      else if (isLocalKind(ref.kind)) {
        const local = await loadLocalModule(ref.kind);
        if (!local) throw new Error('module bytes are not on this machine');
        source = { html: local.html, title: local.title, hash: ref.kind.slice(7) };
      } else throw new Error(`unknown device ${ref.kind}`);
      handle = await this.host.mount(ref.id, source.html, { title: source.title, hash: source.hash, interactive: bundled?.interactive });
    } catch (e) {
      console.warn('[wubl] mount failed', e);
      const info = this.currentMount(ref);
      if (!info) return;
      this.failed.set(ref.id, { ...info, status: 'stopped', error: e instanceof Error ? e.message : String(e) });
      this.emit();
      return;
    }
    this.failed.delete(ref.id);
    const info = this.currentMount(ref);
    if (!info) { handle.close(); return; }
    if (source.fromCopy) {
      info.note = FROM_COPY_NOTE;
      const a = normalizeAddress(ref.kind);
      if (!this.toldCopy.has(a)) { this.toldCopy.add(a); this.onFromCopy?.(source.title); }
    }
    const s: Session = { info, handle, encoding: 'f32', ready: false, outstanding: 0, lastReply: performance.now(), blocks: 0, lastBlockAt: 0, sent: new Set(), msAvg: 0, msPeak: 0, slowSince: null };
    this.devices.set(ref.id, s);
    this.emit();
    handle.onClosed((reason) => { if (this.devices.get(ref.id) === s) this.stopDevice(s, `channel closed: ${reason}`); });
    handle.onMessage((payload) => this.onDeviceMessage(s, ref, payload));
    // A device that never says hello is stopped rather than left handshaking.
    setTimeout(() => { if (this.devices.get(ref.id) === s && !s.info.hello) this.stopDevice(s, 'no hello within 8 s'); }, 8000);
  }

  private enableResume(s: Session) {
    if (!this.sinkWorker || s.recovery || !s.handle.onReconnecting || !s.handle.onReconnected) return;
    const { instanceId, kind } = s.info;
    if (s.handle.hash !== BUNDLED_DEVICES.find(d => d.id === kind)?.hash) return;
    const current = () => this.devices.get(instanceId) === s && s.info.status !== 'stopped';
    s.recovery = new ChannelResume(s, () => current() && !this.exporting, times => {
      // The old endpoint may have forwarded any of these requests before
      // failing. Retrying them could apply events twice in the retained DSP.
      if (!current()) return;
      for (const t0 of times) {
        const key = t0 * RINGS + s.info.track;
        const job = this.jobs.get(key);
        if (!job || job.owner !== s || job.stage !== s.info.slot) continue;
        this.jobs.delete(key);
        s.outstanding = Math.max(0, s.outstanding - 1);
        this.lostBlocks++;
      }
    }, reason => { if (current()) this.stopDevice(s, reason); });
  }

  private acceptHello(s: Session, m: Record<string, unknown>) {
    const hello = checkHello(m);
    if (typeof hello === 'string') { this.stopDevice(s, `bad hello: ${hello}`); return; }
    if (s.recovery?.consume(hello)) return;
    if ((hello.role === 'instrument') !== (s.info.slot === 0)) { this.stopDevice(s, `${hello.name} is an ${hello.role}, not allowed in this slot`); return; }
    const enc = negotiateEncoding(hello.encodings);
    if (!enc) { this.stopDevice(s, 'no common encoding'); return; }
    s.encoding = enc;
    s.info.hello = hello;
    s.quality = LiveQuality.from(hello.params);
    this.kindHellos.set(s.info.kind, hello);
    rememberRole(s.info.kind, hello.role);
    s.handle.send({ type: 'configure', protocol: PROTOCOL_VERSION, sampleRate: SAMPLE_RATE, blockFrames: BLOCK, channels: 2, encoding: enc });
    this.emit();
  }

  private onDeviceMessage(s: Session, ref: DeviceRef, payload: unknown): void {
    if (typeof payload !== 'object' || payload === null) return;
    const m = payload as Record<string, unknown>;
    switch (m.type) {
      case 'block': this.onBlock(s, m); return;
      case 'hello': this.acceptHello(s, m); return;
      case 'ready': {
        // Apply the current project, not the snapshot at mount time.
        this.restoreState(this.currentRef(ref.id) ?? ref);
        s.ready = true;
        this.readyWaiters.get(s)?.();
        s.info.status = 'streaming';
        this.enableResume(s);
        s.lastReply = performance.now();
        void this.deliverSamples(s);
        this.pushGains();
        this.emit();
        return;
      }
      case 'state': {
        if (ref.kind === 'torus' && this.devices.get(ref.id) === s) {
          if (m.id === 'gesture' && !this.exporting) {
            const take = m.state as { before?: unknown; changes?: unknown };
            if (validTorusAction(take?.before) && take.before.action === 'snapshot' && Array.isArray(take.changes)
              && take.changes.length <= 32 && take.changes.every(validTorusAction)) {
              this.onTorusGesture?.(ref.id, take.before, take.changes);
            }
          } else if (typeof m.id === 'string') {
            this.captures.get(m.id)?.(ref.id, validTorusAction(m.state) && m.state.action === 'snapshot' ? m.state : null);
          }
        }
        // Only bundled surfaces may write opaque project data. Keep it bounded,
        // JSON-safe, and separate from state.get replies.
        if (m.id === 'surface' && typeof m.state === 'string' && m.state.length <= 131072
          && BUNDLED_DEVICES.some((d) => d.id === ref.kind) && this.currentRef(ref.id)?.state !== m.state) {
          this.onSurfaceState?.(ref.id, m.state);
        }
        return;
      }
      case 'param': {
        if (typeof m.id === 'string' && typeof m.value === 'number') this.onSurfaceParam?.(ref.id, m.id, m.value);
        return;
      }
      case 'fault': this.stopDevice(s, `device fault: ${String(m.message)}`); return;
      case 'report': {
        // Protocol 0.6: only from a device that declared reports; anything else is ignored, never a fault.
        const r = this.devices.get(ref.id) === s ? acceptReport(s.info.hello, m) : null;
        if (r) this.onReport(s, r);
      }
    }
  }

  /** Keep a module's report: placed in the song (bar and beat) by the scheduler that planned the block. */
  private onReport(s: Session, r: ReportMessage): void {
    const sched = this.renderScheduler ?? this.scheduler;
    const placed: KeptEntry[] = r.entries.map((e) => {
      if (e.bar !== undefined) return e;
      const pos = sched.positionAt(e.frame ?? r.t0);
      return pos ? { ...e, ...barBeat(pos.song ?? pos.transport) } : e;
    });
    // Only blocks of the render itself count as the render's (a late playback report is not part of it).
    const ofRender = this.exporting && r.t0 >= this.exportBase;
    const source = ofRender ? 'render' : 'play';
    // Each render is a run of its own: its first report for a module starts that module's kept report afresh.
    const fresh = ofRender && !!this.renderReports && !this.renderReports.has(s.info.instanceId);
    this.reports.add(s.info.instanceId, s.info.track, source, placed, r.summary, r.dropped, { fresh });
    if (ofRender && this.renderReports) {
      let rr = this.renderReports.get(s.info.instanceId);
      if (!rr) {
        rr = { id: s.info.instanceId, kind: s.info.kind, track: s.info.track, slot: s.info.slot, entries: [], summary: { inferred: 0, adjusted: 0, infeasible: 0, limited: 0 }, dropped: 0 };
        this.renderReports.set(s.info.instanceId, rr);
      }
      for (const k of ['inferred', 'adjusted', 'infeasible', 'limited'] as const) rr.summary[k] += r.summary[k];
      rr.dropped += r.dropped;
      for (const e of r.entries) {
        if (rr.entries.length >= 1000) { rr.dropped++; continue; }
        rr.entries.push({ ...e, frame: (e.frame ?? r.t0) - this.exportBase });
      }
    }
  }

  private readonly readyWaiters = new Map<Session, () => void>();

  private currentRef(instanceId: string): DeviceRef | undefined {
    return findModule(this.project, instanceId)?.ref;
  }

  /**
   * Give every device a fresh processor (re-sent configure) with the project's current
   * parameters, so a render starts from the same state every time: same song, same bytes.
   */
  async freshDevices(timeoutMs = INIT_MS, only: ReadonlySet<number> | null = null): Promise<void> {
    const waits: Promise<void>[] = [];
    for (const s of this.devices.values()) {
      if (s.info.status === 'stopped') continue;
      if (only && !only.has(s.info.track)) continue;
      // A bypassed effect need not finish mounting to render the dry signal.
      if (!s.info.hello && s.info.slot > 0 && chainEffects(this.project, s.info.track)?.[s.info.slot - 1]?.bypass) continue;
      // A remount may still be waiting for hello or its first ready. That
      // initial configure gives us a fresh processor, so wait for it too.
      const reset = s.ready;
      s.ready = false;
      s.outstanding = 0;
      waits.push(new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          this.readyWaiters.delete(s);
          resolve();
        };
        const timer = setTimeout(done, timeoutMs);
        this.readyWaiters.set(s, done);
      }));
      if (reset) s.handle.send({ type: 'configure', protocol: PROTOCOL_VERSION, sampleRate: SAMPLE_RATE, blockFrames: BLOCK, channels: 2, encoding: s.encoding });
    }
    await Promise.all(waits);
  }

  onTorusGesture?: (id: string, before: TorusSnapshot, changes: TorusAction[]) => void;
  private captures = new Map<string, (id: string, value: TorusSnapshot | null) => void>();

  captureTorus(instance: string): Promise<TorusSnapshot | null> {
    const s = this.devices.get(instance);
    if (!s?.ready || s.info.kind !== 'torus') return Promise.resolve(null);
    const id = newId('capture');
    return new Promise(resolve => {
      const finish = (value: TorusSnapshot | null) => {
        clearTimeout(timer);
        this.captures.delete(id);
        resolve(value);
      };
      const timer = setTimeout(() => finish(null), 1500);
      this.captures.set(id, (from, value) => { if (from === instance) finish(value); });
      s.handle.send({ type: 'capture', id });
    });
  }

  onSurfaceState: ((instanceId: string, state: string) => void) | null = null;

  restoreState(ref: DeviceRef): void {
    // An undo during a render waits for its end; a module the render itself just configured does not.
    if (this.held && this.devices.get(ref.id)?.ready) { this.held.states.set(ref.id, ref); return; }
    const s = this.devices.get(ref.id);
    if (!s) return;
    // Restore params and the patch together, including defaults for removed
    // values. A render's configure does not replace pending live edits.
    const params = { ...Object.fromEntries((s.info.hello?.params ?? []).map((p) => [p.id, p.default])), ...ref.params };
    if (!this.held) this.scheduler.discardParams(ref.id);
    s.quality?.reset(params.quality ?? 1);
    s.handle.send({ type: 'state.set', state: { params, device: ref.state ?? null } });
    if (!this.held) s.recovery?.events.restoreParams(params, ref.state != null);
  }

  /** Set by the store: a device surface changed a parameter. */
  onSurfaceParam: ((instanceId: string, id: string, value: number) => void) | null = null;

  deviceInfos(): DeviceInfo[] {
    const infos: DeviceInfo[] = [];
    for (const s of this.devices.values()) infos.push(s.info);
    for (const info of this.failed.values()) infos.push(info);
    return infos;
  }

  /** Most meter ticks leave the module list untouched. No array or descriptor copies on those ticks. */
  deviceSnapshot(prev: DeviceInfo[]): DeviceInfo[] {
    if (prev.length === this.devices.size + this.failed.size) {
      let i = 0;
      for (const s of this.devices.values()) {
        if (!sameInfo(s.info, prev[i]!)) break;
        i++;
      }
      if (i === this.devices.size) for (const info of this.failed.values()) {
        if (!sameInfo(info, prev[i]!)) break;
        i++;
      }
      if (i === prev.length) return prev;
    }
    return this.deviceInfos().map(d => ({ ...d }));
  }
  deviceInfo(instanceId: string): DeviceInfo | undefined { return this.devices.get(instanceId)?.info ?? this.failed.get(instanceId); }
  frameOf(instanceId: string): HTMLIFrameElement | undefined { return this.devices.get(instanceId)?.handle.frame; }

  // ---------------------------------------------------------------- samples

  private readonly deliveries = new Set<Promise<void>>();

  /**
   * Send a `samples` device every sample its track's clips use (sources and stretched copies) that it does not
   * have yet, at most once per instance. Bytes come from the sample store, resampled to the studio rate when it is
   * not 48 kHz. A sample missing from this profile is skipped (and tried again on the next change).
   */
  private deliverSamples(s: Session): Promise<void> {
    if (!s.ready || !s.info.hello?.samples || s.info.status === 'stopped') return Promise.resolve();
    const t = this.project.tracks[s.info.track];
    if (!t) return Promise.resolve();
    s.seenSlots = t.slots;
    const ids = trackSamples(t).filter((id) => !s.sent.has(id));
    if (!ids.length) return Promise.resolve();
    for (const id of ids) s.sent.add(id);
    const job = (async () => {
      for (const id of ids) {
        const pcm = await getSample(id);
        if (this.devices.get(s.info.instanceId) !== s) return;
        if (!pcm) { s.sent.delete(id); console.warn(`[wubl] sample ${id.slice(7, 19)} is not on this machine`); continue; }
        const out = SAMPLE_RATE === STORE_RATE ? pcm : resample(pcm, STORE_RATE, SAMPLE_RATE);
        // Structured clone (no transfer): the store keeps its copy.
        s.handle.send({ type: 'sample.load', id, frames: out.length >> 1, pcm: out });
        s.recovery?.events.changedState();
      }
    })().catch((e) => { for (const id of ids) s.sent.delete(id); console.warn('[wubl] sample delivery failed', e); });
    this.deliveries.add(job);
    void job.finally(() => this.deliveries.delete(job));
    return job;
  }

  /** The project changed: deliver samples to devices whose track's clips changed. */
  private syncSamples(): void {
    for (const s of this.devices.values()) {
      if (!s.info.hello?.samples) continue;
      if (s.seenSlots !== this.project.tracks[s.info.track]?.slots) void this.deliverSamples(s);
    }
  }

  /**
   * Resolve once every sample the project uses has been sent to its devices. Messages on a device's port arrive in
   * order, so a render sent after this resolves finds its samples loaded. Never hangs on a missing sample.
   */
  async ensureSamples(): Promise<void> {
    for (const s of this.devices.values()) void this.deliverSamples(s);
    await Promise.all([...this.deliveries]);
  }

  /** Tell every device that has `id` to drop it (the sample was deleted). */
  dropSample(id: string): void {
    for (const s of this.devices.values()) {
      if (!s.sent.delete(id)) continue;
      s.handle.send({ type: 'sample.drop', id });
      s.recovery?.events.changedState();
    }
  }

  // ---------------------------------------------------------------- live input

  /** Set by the store while a take records: every live input chunk (interleaved stereo at the studio rate). */
  liveTap: ((data: Float32Array) => void) | null = null;
  /** The last ~11 s of input as one peak per chunk (a ring; `scopeAt` is the next write), for the RECORD view. */
  readonly scope = new Float32Array(1024);
  scopeAt = 0;
  /** The chosen output, or null for the system default. Kept by the settings (`audio.output`), set before start. */
  get outputDevice(): string | null { return this.audio.output; }
  set outputDevice(id: string | null) { this.audio.output = id; }
  setOutputDevice(id: string | null): Promise<void> { return this.audio.setOutput(id); }
  /** Lift the system's mute from the output (desktop, macOS). Only on the person's click. */
  async unmuteOutput(): Promise<void> { if ('unmute' in this.audio) await this.audio.unmute(); }
  soundDevices(): Promise<SoundDevices> { return this.audio.devices().catch(() => ({ outputs: [], inputs: [] })); }

  /** Four clicks straight to the output, past every track, fader and the master: heard, the way out works. */
  async testSound(): Promise<void> {
    await this.audio.resume();
    const at = this.audibleFrame + this.leadFrames;
    for (let i = 0; i < 4; i++) this.audio.send({ t: 'click', at: at + i * SAMPLE_RATE / 4, accent: i === 0 });
  }

  /** The input device to arm (an id from soundDevices), or null for the default. */
  inputDevice: string | null = null;
  /** Hear the input through the outputs while armed. Browser only. */
  monitoring = false;

  /** Pick the input device; re-arms when the input is on. */
  async setInputDevice(id: string | null): Promise<boolean> {
    if (id === this.inputDevice) return this.live === 'on';
    this.inputDevice = id;
    if (this.live !== 'on') return false;
    this.disableLive();
    return this.enableLive();
  }

  setMonitoring(on: boolean): void { this.monitoring = on; this.audio.monitor(on); }

  /**
   * Arm the live input (call from a user gesture: it asks for the microphone).
   * Instruments whose sidechain is the live input hear silence until it is on.
   * Live audio reaches them about a lead plus the jitter buffer late, and is
   * silence in an export.
   */
  async enableLive(): Promise<boolean> {
    if (this.live === 'on' || this.live === 'pending') return this.live === 'on';
    this.live = 'pending';
    this.liveError = '';
    this.liveErrorName = '';
    this.emit();
    const id = ++this.captureId;
    try {
      const fifo = new LiveFifo(LIVE_TARGET, LIVE_MAX);
      this.audio.monitor(this.monitoring);
      await this.audio.arm((data, peak) => {
        if (id !== this.captureId) return;
        fifo.push(data);
        this.liveTap?.(data);
        this.scope[this.scopeAt] = peak;
        this.scopeAt = (this.scopeAt + 1) % this.scope.length;
        // Peak meter with a fall-off (about 12 dB in 0.4 s at 512-frame chunks), so short sounds stay readable.
        this.liveLevel = Math.min(1, Math.max(peak, this.liveLevel * 0.97));
      }, this.inputDevice);
      if (id !== this.captureId) { this.audio.disarm(); return false; }
      this.liveFifo = fifo;
      this.live = 'on';
      this.emit();
      return true;
    } catch (e) {
      if (id !== this.captureId) return false;
      this.live = 'denied';
      this.liveError = e instanceof Error ? e.message : String(e);
      this.liveErrorName = e instanceof Error ? e.name : '';
      this.emit();
      return false;
    }
  }

  /** Release the microphone. */
  disableLive(): void {
    this.captureId++;
    this.audio.disarm();
    this.liveFifo = null;
    this.liveLevel = 0;
    this.scope.fill(0);
    this.live = 'off';
    this.emit();
  }

  /** Live input buffer health, for the UI and tests. */
  liveStats(): { frames: number; underflows: number; overflows: number } | null {
    const f = this.liveFifo;
    return f ? { frames: f.frames, underflows: f.underflows, overflows: f.overflows } : null;
  }

  // ---------------------------------------------------------------- export

  /**
   * Render offline through the same devices and the same mixer math as
   * playback, as fast as the devices answer. Live playback stops meanwhile.
   * Render scene rows for their exact musical durations, or a range of the
   * timeline with every track on its lane and the loop ignored.
   */
  async exportWav(what: RenderWhat, tailSeconds = 2, onProgress?: (p: number) => void, opts: ExportOpts & { only?: ReadonlySet<number> } = {}): Promise<Blob> {
    return (await this.exportMany(what, tailSeconds, onProgress, [opts.only ?? null], opts))[0]!;
  }

  /**
   * Stems: one render, one WAV per entry of `tracks` (that track alone, post-fader, through the master),
   * every file the same length and starting at the same moment. `withMix` puts the full mix first, from the same render. A solo elsewhere silences a stem as it would the mix.
   */
  async exportStems(what: RenderWhat, tailSeconds: number, tracks: readonly number[], onProgress?: (p: number) => void, withMix = false, opts: ExportOpts = {}): Promise<Blob[]> {
    return this.exportMany(what, tailSeconds, onProgress, [...(withMix ? [null] : []), ...tracks.map((t) => new Set([t]))], opts);
  }

  private exportMany(what: RenderWhat, tailSeconds: number, onProgress: ((p: number) => void) | undefined, outs: readonly (ReadonlySet<number> | null)[], opts: ExportOpts): Promise<Blob[]> {
    // Encode while still quiet: it is a long main-thread task.
    return this.offline(what, tailSeconds, onProgress, outs.map((only) => ({ only, tap: 'master' as const })), (r) => {
      if (r.skipped.length) opts.onMissing?.(r.skipped);
      return r.pcm.map((out) => new Blob([encodeWav(out, SAMPLE_RATE, 's16').buffer as ArrayBuffer], { type: 'audio/wav' }));
    }, { allowMissing: opts.allowMissing ?? [], ...(opts.onWait ? { onWait: opts.onWait } : {}) });
  }

  /**
   * The same offline render as export, returning raw buffers instead of WAV files (bounce to audio). Each entry
   * of `outs` is one output: which tracks (null: all) and where they are tapped. Samples are delivered first.
   */
  renderBuffers(what: RenderWhat, tailSeconds: number, outs: readonly RenderOut[], onProgress?: (p: number) => void, opts: RenderOpts = {}): Promise<Rendered> {
    return this.offline(what, tailSeconds, onProgress, outs, (r) => r, opts);
  }

  private async offline<T>(what: RenderWhat, tailSeconds: number, onProgress: ((p: number) => void) | undefined, outs: readonly RenderOut[], finish: (r: Rendered) => T, opts: RenderOpts = {}): Promise<T> {
    const sequence = Array.isArray(what) ? what : [];
    const endTick = Array.isArray(what) ? 0 : (what as { endTick: number }).endTick;
    const startTick = Array.isArray(what) ? 0 : Math.max(0, (what as { startTick?: number }).startTick ?? 0);
    if (sequence.length === 0 && endTick <= startTick) throw new Error('nothing to export');
    if (this.exporting || this.preparingRender) throw new Error('busy rendering');
    const only = opts.isolate ?? null;
    // A stopped module would render as silence: restart the stopped ones first (each verified). Any still not
    // running is listed in the result's `skipped`. An isolated render restarts only the ones it uses.
    const stopped = this.health().filter((h) => h.state === 'stopped' && (!only || only.has(h.track)));
    const restart = new Set(stopped.map((h) => h.id));
    // The module the last render was given up on looks alive but may never answer: start it afresh too.
    const stuck = this.stuck && this.devices.get(this.stuck);
    if (stuck && (!only || only.has(stuck.info.track))) {
      restart.add(stuck.info.instanceId);
      this.stuck = null;
    }
    if (restart.size) {
      const requested = this.scheduler.project;
      this.preparingRender = true;
      try { await this.recover([...restart]); }
      finally { this.preparingRender = false; }
      if (requested !== this.scheduler.project) throw new Error('the project changed during module recovery. Start the export again');
    }
    this.scheduler.stop();
    this.scheduler.panic();
    const horizonBefore = this.horizonMs;
    this.listening?.finish('An offline render interrupted listening.');
    this.startup.reset();
    this.exporting = true;
    this.cancelRoutes();
    this.previousClockFrame = undefined;
    this.governor.reset();
    this.renderProject = this.scheduler.project;
    let release = () => {};
    const done = new Promise<void>((r) => { release = r; });
    this.held = { from: null, states: new Map(), done, release };
    this.renderOnly = only;
    this.renderAllowedMissing = opts.allowMissing ?? null;
    this.renderId = `render_${++this.renderSeq}`;
    this.renderSkipped = new Map();
    this.renderReports = new Map();
    this.exportBase = Infinity;
    this.stoppedWhileExporting = [];
    this.exportAbort = null;
    this.jobs.clear();
    this.sidechains.failAll();
    this.buses.clear();
    this.busPlans.clear();
    // The strips' and slots' state starts from silence, so a render is the same from the same start.
    this.strips.clear();
    this.slotDry.clear();
    this.quiet.begin();
    this.lastRouting = undefined;
    this.audio.send({ t: 'flush' });
    const live = this.scheduler;
    this.mixAuto.clear();
    this.songCarry = null;
    try {
      const out = finish(await this.renderOffline(sequence, startTick, endTick, tailSeconds, onProgress, outs, opts.onWait));
      onProgress?.(1);
      return out;
    } finally {
      this.renderScheduler = null;
      this.renderProject = null;
      this.exportSink = null;
      this.exportGains = null;
      this.mixAuto.clear();
      this.songCarry = null;
      this.exporting = false;
      this.renderReports = null;
      this.renderOnly = null;
      this.renderAllowedMissing = null;
      this.renderSessions = null;
      this.renderWatch = null;
      this.exportAbort = null;
      this.jobs.clear();
      this.sidechains.failAll();
      this.buses.clear();
      this.busPlans.clear();
      this.strips.clear();
      this.slotDry.clear();
      this.liveFifo?.clear();
      live.frontier = Math.max(live.frontier, Math.ceil((this.audibleFrame + this.leadFrames) / BLOCK) * BLOCK);
      this.quiet.end(live.frontier + this.leadFrames + SAMPLE_RATE);
      this.horizonMs = horizonBefore;
      this.lastStarveAt = performance.now();
      // The render is over, failed or not: the live engine goes on as before. Modules that stopped meanwhile get
      // the automatic restart they would have had in playback, and the others start the watchdog afresh.
      const now = performance.now();
      for (const s of this.devices.values()) { s.lastReply = Math.max(s.lastReply, now); s.outstanding = 0; }
      const stopped = this.stoppedWhileExporting;
      this.stoppedWhileExporting = [];
      for (const { s, reason } of stopped) if (this.devices.get(s.info.instanceId) === s && s.info.status === 'stopped') this.autoRecover(s, reason);
      // A module that never answered the render's fresh configure would sit unready (never asked for blocks, never
      // watched) while looking alive: stop it, so it gets its restart like any other.
      for (const [id, s] of this.devices) {
        if (s.info.hello && !s.ready && s.info.status !== 'stopped' && !this.mounting.has(id)) {
          this.stopDevice(s, 'not ready again after a render');
        }
      }
      // Edits made during the render take effect now: the mixer, the modules' state, then the module chains.
      const held = this.held!;
      this.held = null;
      if (held.from) {
        const now = live.project;
        live.project = held.from;
        this.setProject(now);
      }
      for (const ref of held.states.values()) this.restoreState(this.currentRef(ref.id) ?? ref);
      held.release();
      // Include any devices that finished loading after the render started.
      this.pushGains();
    }
  }

  private async renderOffline(sequence: readonly RenderScene[], startTick: number, endTick: number, tailSeconds: number, onProgress: ((p: number) => void) | undefined, outs: readonly RenderOut[], onWait?: (w: RenderWait | null) => void): Promise<Rendered> {
    const only = this.renderOnly;
    const id = this.renderId;
    const watch = new RenderWatch(performance.now());
    this.renderWatch = watch;
    let total = 0;
    let flushed = 0;
    let lastBlock = -1;
    const fail = (error: RenderFailure, stage: RenderStage, message: string, retryable: boolean, module?: RenderModule): RenderError => {
      const now = performance.now();
      let outstanding = 0;
      for (const s of this.devices.values()) outstanding += s.outstanding;
      return new RenderError(message, {
        ok: false, error, render_id: id, stage, ...(module ? { module } : {}),
        progress: { rendered_frames: Math.min(total, flushed * BLOCK), total_frames: total, last_completed_block: lastBlock, outstanding_blocks: outstanding, last_response_ms_ago: watch.sinceProgress(now), elapsed_ms: Math.round(now - watch.started) },
        timeout_ms: watch.stallMs, retryable,
      });
    };
    const aborted = (stage: RenderStage): RenderError => {
      const a = this.exportAbort!;
      return fail(a.error, stage, a.message, a.retryable, a.module);
    };
    // A stall: no block back from any module for STALL_MS while blocks are owed. Name the one waited on longest.
    const stalled = (stage: RenderStage): RenderError => {
      const s = this.slowestSession();
      const who = s ? `; waiting longest on ${s.info.hello?.name ?? s.info.kind} on ${chainLabel(s.info.track)}` : '';
      return fail('render_timeout', stage, `a module stopped answering during the render (no block back from any module for ${Math.round(watch.stallMs / 1000)} s${who})`, true, s ? this.moduleRef(s) : undefined);
    };
    await this.freshDevices(INIT_MS, only);
    if (this.exportAbort) throw aborted('initialising');
    // An isolated render (a freeze) stands in for its chains: every module of them must be running, or nothing renders.
    if (only) {
      for (const track of only) {
        const t = this.project.tracks[track];
        if (!t || t.group || t.frozen) continue;
        const refs = [t.instrument, ...t.effects.filter((fx) => !fx.bypass)];
        for (const [slot, ref] of refs.entries()) {
          if (!ref) continue;
          const s = this.devices.get(ref.id);
          if (s && s.ready && s.info.status !== 'stopped') continue;
          const why = !s ? 'is not loaded' : s.info.status === 'stopped' ? `is stopped${s.info.error ? ` (${s.info.error})` : ''}` : `did not answer its start within ${INIT_MS / 1000} s`;
          const module: RenderModule = s ? this.moduleRef(s) : { id: ref.id, name: ref.kind, kind: ref.kind, where: chainLabel(track), chain: slot === 0 ? 0 : t.effects.indexOf(ref as DeviceRef) + 1, instance: 'live' };
          throw fail('module_not_ready', 'initialising', `${module.name} on ${chainLabel(track)} ${why}; nothing was rendered`, !s || s.info.status !== 'stopped', module);
        }
      }
    }
    // A module omitted at startup must stay out for the whole file, including its
    // latency. Otherwise an export without it could acquire another chain mid-song.
    this.renderSessions = new Set([...this.devices.values()].filter((s) => this.canRender(s)));
    const chainLatency = only ? new Map([...only].map((track) => [track, this.chainLatency(track)])) : undefined;
    // Samplers keep their samples across configure; this sends any they still lack before the first render.
    await this.ensureSamples();
    const project = this.project;
    const live = this.scheduler;
    const offline = new Scheduler(project, SAMPLE_RATE, BLOCK);
    offline.baseParam = this.baseParam;
    offline.ignoreLoop = true;
    const base = Math.ceil((live.frontier + SAMPLE_RATE * 10) / BLOCK) * BLOCK;
    offline.frontier = base;
    this.exportBase = base;
    // Sum ticks before converting to frames so rounding never accumulates between
    // rows. A Groove sequence uses the project BPM, a timeline uses the tempo map.
    offline.panic();
    if (endTick > 0) offline.play(startTick);
    else offline.launchScene(sequence[0]!.row);
    let tick = 0;
    for (const [i, scene] of sequence.entries()) {
      tick += 'lengthTicks' in scene ? scene.lengthTicks : Math.round(scene.bars * sceneBarTicks(project, scene.row, tick));
      // The final release keeps the next repeat out of the effects tail.
      offline.queueSceneAt(sequence[i + 1]?.row ?? null, tick);
    }
    const steps = endTick > 0 ? compileTempo(project.arrangement?.tempo ?? [], project.bpm) : [];
    const songEnd = endTick > 0
      ? base + songFrame(steps, project.bpm, endTick, SAMPLE_RATE, 0) - songFrame(steps, project.bpm, startTick, SAMPLE_RATE, 0)
      : frameAt({ tick0: 0, frame0: base, bpm: project.bpm }, tick, SAMPLE_RATE);
    total = songEnd - base + Math.round(tailSeconds * SAMPLE_RATE);
    const blocks = Math.ceil(total / BLOCK);
    // Checked on every wait. A stall fails the render, or holds it (onWait) until the module answers or it is cancelled.
    let waiting = false;
    const checkStall = (stage: RenderStage): void => {
      // Missing audio with no jobs left cannot arrive later. Waiting or
      // offering to restart an unnamed module would leave the window stuck.
      if (!this.jobs.size) checkComplete(stage);
      const quiet = watch.stalled(performance.now());
      if (quiet && !onWait) throw stalled(stage);
      if (quiet === waiting) return;
      waiting = quiet;
      const s = quiet ? this.slowestSession() : null;
      this.stuck = s?.info.instanceId ?? null;
      onWait?.(quiet ? { ...(s ? { module: this.moduleRef(s) } : {}), at_seconds: Math.min(songEnd - base, flushed * BLOCK) / SAMPLE_RATE, of_seconds: (songEnd - base) / SAMPLE_RATE } : null);
    };
    const bufs = outs.map(() => new Float32Array(blocks * BLOCK * 2));
    const gains = projectGains(project).rings;
    const master = dbToGain(project.masterVolume ?? 0);
    const plan = mixPlan(project);
    const blockGains = new Map<number, readonly [RoutingGains, RoutingGains]>();
    this.exportGains = blockGains;
    // Rings that deliver every block: the rendering (or frozen) tracks, and with any bus work the groups, the live returns and the master ring.
    const expected = new Set([...this.sources(), ...(plan.busy && !only ? busRings(plan) : [])]);
    const perBlock = expected.size;
    let received = 0;
    // Blocks arrive in any order across rings; sum each block in ring order (as the worklet does),
    // so float rounding, and therefore the bytes, never depend on arrival order. The full mix with a
    // live master chain is that chain's ring alone, as the worklet plays it; stems never pass through it.
    const pending = new Map<number, { pcm: (Float32Array | undefined)[]; raw: (Float32Array | undefined)[]; n: number }>();
    const flush = (idx: number) => {
      const row = pending.get(idx);
      if (!row) return;
      pending.delete(idx);
      flushed++;
      lastBlock = Math.max(lastBlock, idx);
      const g = blockGains.get(base + idx * BLOCK);
      blockGains.delete(base + idx * BLOCK);
      outs.forEach(({ only, tap }, o) => {
        // The mix: what the mixer sums (direct rings through their faders, then the master ring at unity).
        if (!only) { mixDirect(bufs[o]!, idx * BLOCK, row.pcm, BLOCK, plan.direct, gains); return; }
        row.pcm.forEach((pcm, ring) => {
          if (!pcm || !only.has(ring) || ring === MASTER_CHAIN) return;
          // A post-fx bounce taps the chain before the fader: unity gain. Post-fader follows the strip's automation.
          // Post-fx is the chain output before the strip's filters and width (a frozen track gets those live).
          if (tap === 'post-fx') mixInto(bufs[o]!, idx * BLOCK, row.raw[ring] ?? pcm, 0, BLOCK, 1, 1);
          else if (g) mixRamp(bufs[o]!, idx * BLOCK, pcm, 0, BLOCK, g[0].rings[ring * 2]!, g[0].rings[ring * 2 + 1]!, g[1].rings[ring * 2]!, g[1].rings[ring * 2 + 1]!);
          else mixInto(bufs[o]!, idx * BLOCK, pcm, 0, BLOCK, gains[ring * 2]!, gains[ring * 2 + 1]!);
        });
      });
    };
    this.exportSink = (ring, t0, pcm, raw) => {
      // dispatch records the gains for each requested block, flush removes
      // them. Late duplicates and unsolicited frames cannot fill a gap.
      if (!expected.has(ring) || !blockGains.has(t0)) return;
      const idx = (t0 - base) / BLOCK;
      let row = pending.get(idx);
      if (!row) { row = { pcm: [], raw: [], n: 0 }; pending.set(idx, row); }
      if (row.pcm[ring]) return;
      row.pcm[ring] = pcm;
      row.raw[ring] = raw;
      received++;
      if (++row.n === perBlock) flush(idx);
    };
    this.renderScheduler = offline;
    let stoppedAt: number | null = null;
    const checkComplete = (stage: RenderStage) => {
      // Insertion order gives the earliest unflushed block, including one
      // for which no ring replied and no pending row was ever allocated.
      const first = perBlock ? blockGains.keys().next().value : undefined;
      const partialBlocks = first === undefined ? [] : [(first - base) / BLOCK];
      const bad = incomplete({ stoppedAt, songFrames: songEnd - base, partialBlocks, blockFrames: BLOCK, sampleRate: SAMPLE_RATE });
      if (bad) throw fail('render_incomplete', stage, bad, true);
    };
    for (let b = 0; b < blocks; b++) {
      const f = offline.frontier;
      if (offline.playing && f >= songEnd) offline.stop();
      const planned = offline.next(false);
      // A follow STOP releases clips. The queued end of the sequence keeps the
      // transport running until songEnd, so an earlier transport stop is an error.
      if (!planned.playing && f < songEnd) { stoppedAt = f - base; break; }
      this.dispatch(planned);
      if (b % 32 === 0) onProgress?.(b / blocks);
      if (this.exportAbort) throw aborted('rendering');
      // Keep the devices' queues short: at most 32 blocks in flight per track. However long that takes, the render
      // goes on while blocks keep coming back; it fails only when none has for STALL_MS (a stalled module).
      while ((b + 1) * perBlock - received > 32 * Math.max(1, perBlock)) {
        if (this.exportAbort) throw aborted('rendering');
        checkStall('rendering');
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    while (stoppedAt === null && received < blocks * perBlock) {
      if (this.exportAbort) throw aborted('draining');
      checkStall('draining');
      await new Promise((r) => setTimeout(r, 5));
    }
    if (this.exportAbort) throw aborted('draining');
    this.stuck = null;
    checkComplete(stoppedAt === null ? 'draining' : 'rendering');
    // Master gain after the strip sum, as the worklet applies it (same float32 rounding).
    // Bounce taps (post-fader, post-fx) leave the master out.
    if (master !== 1) bufs.forEach((out, o) => { if ((outs[o]!.tap ?? 'master') === 'master') for (let i = 0; i < out.length; i++) out[i] = out[i]! * master; });
    return { pcm: bufs.map((out) => out.subarray(0, total * 2)), frames: total, bodyFrames: songEnd - base, sampleRate: SAMPLE_RATE, chainLatency, skipped: [...this.renderSkipped.values()], reports: [...(this.renderReports?.values() ?? [])] };
  }
}
