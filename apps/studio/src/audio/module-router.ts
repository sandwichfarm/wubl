import { chainEffects, type Project, RINGS, SidechainRouter, type LiveFifo, type resolveSidechains, slotActive, slotInput, stripActive, type DeviceRef, type MixLatency, type MixPlan, type Scheduler, type Track } from '@wubl/engine';
import { ReplyAction, replyAction, stopStalledStage, watchdogLimit } from '@wubl/engine/lifecycle';
import { DeviceHost, type ChainReply } from '@wubl/host';
import { encodePcm, type DeviceEvent, type Render } from '@wubl/protocol';
import { audioBackend, SAMPLE_RATE, BLOCK, type AudioEvent } from './backend.ts';
import type { LevelWindow } from './levels.ts';
import { LoadGovernor } from './load.ts';
import { chainLabel } from './health.ts';
import { movedTracks } from '../project-change.ts';
import { matchesSession, type ChainJob, type Session } from './sessions.ts';
import type { OfflineSpans } from './offline-spans.ts';
import { SidechainOrder } from './sidechain-order.ts';
import { rememberReceiver, restoreEdits } from './expired-events.ts';

const NO_EVENTS: readonly DeviceEvent[] = [];
type BlockSource = Session | 'frozen' | undefined;
export const WATCHDOG_MS = watchdogLimit(false, false);


/**
 * Owns module sessions, worker leases and all in-flight block requests. Both live
 * playback and offline renders enter through the same stage dispatcher. The studio
 * supplies the project lookup, recovery policy and final mixer destination.
 */
export abstract class ModuleRouter {
  protected abstract readonly project: Project;
  protected abstract skip(id: string, kind: string, track: number, slot: number, s: Session | undefined): void;
  protected abstract onBlock(session: Session, message: Record<string, unknown>): void;
  protected abstract chainDone(job: ChainJob, pcm: Float32Array): void;
  protected abstract stopDevice(session: Session, reason: string): void;
  protected abstract retireChain(job: ChainJob, failed?: boolean): void;
  protected abstract expireLiveGraph(frame: number): void;
  protected abstract readonly inputs: ReturnType<typeof resolveSidechains>;
  protected abstract readonly plan: MixPlan;
  abstract scheduler: Scheduler;

  readonly audio = audioBackend();
  /** Desktop: why the audio engine is restarting, while it does (else ''). */
  audioRestarting = '';
  readonly host: DeviceHost;
  protected readonly sinkWorker: boolean;
  private sinkBlocks = 0;
  private directBlocks = 0;
  private routedFailures = 0;
  private pcmSequence = 0;
  private reconciledEvents = 0;
  protected readonly directOwners = new Map<number, { token: number; stages: Session[]; ready: boolean }>();
  private readonly drainingOwners = new Map<number, { track: number; stages: Session[]; until: number }>();
  protected inputTracks = new Set<number>();

  get routingDiagnostics() {
    return { runtime: this.host.runtimePlacement, sinkBlocks: this.sinkBlocks, directBlocks: this.directBlocks,
      sinkErrors: this.routedFailures, sinkWorkerFailures: this.host.sinkWorkerFailures,
      reconciledEvents: this.reconciledEvents, retiredMeasurements: this.governor.retiredMeasurements,
      skippedBlocks: this.skippedBlocks, lostBlocks: this.lostBlocks, cancelledChains: this.cancelledChains };
  }
  readonly devices = new Map<string, Session>();
  /** Instances whose frame is mounting right now; a second sync must not mount them again, but waits for it. */
  protected readonly mounting = new Map<string, Promise<void>>();
  audibleFrame = 0;
  exporting = false;
  /** Blocks live playback could not dispatch (each is a gap, not a stop), and when the last error was logged. */
  lostBlocks = 0;
  private lastDispatchError = -Infinity;
  /** Individual chains cancelled by a project edit, separate from dispatch failures. */
  protected cancelledChains = 0;
  /** Dispatch slots passed by the live audio clock before the scheduler could plan them. */
  skippedBlocks = 0;
  /** The processors available at the start of this render, fixed until it finishes. */
  protected renderSessions: ReadonlySet<Session> | null = null;
  protected offlineSpans?: OfflineSpans;
  /** Isolated exports render only the selected tracks. */
  protected renderOnly: ReadonlySet<number> | null = null;
  protected jobs = new Map<number, ChainJob>();
  /** Open level windows (agent `get_levels` calls): fed while open, never during an export. */
  protected readonly levelTaps = new Set<LevelWindow>();
  /** Renders of sidechained instruments waiting for their source track's block. */
  protected readonly sidechains = new SidechainRouter();
  protected liveFifo: LiveFifo | null = null;
  private readonly liveInputBlock = new Float32Array(BLOCK * 2);
  protected flowCount = 0;
  /** Per (bus chain, t0): the param events its effects get, and the block's transport. */
  protected readonly busPlans = new Map<number, { position?: number; readonly id?: string; readonly frames: number; readonly bpm: number; readonly playing: boolean; readonly fxEvents: ChainJob['fxEvents']; readonly effects: readonly DeviceRef[]; readonly lat: MixLatency; readonly direct: boolean }>();
  protected readonly governor = new LoadGovernor(SAMPLE_RATE, BLOCK, globalThis.navigator?.hardwareConcurrency || 1);

  protected constructor(frameContainer: HTMLElement) {
    const options = new URLSearchParams(globalThis.location?.search);
    const desktop = window.wublAudio;
    this.sinkWorker = desktop?.sinkWorker ?? options.get('sink') === 'worker';
    const runtimeWorker = desktop?.runtimeWorker ?? options.get('kehto') === 'worker';
    this.host = new DeviceHost(frameContainer, { sinkWorker: this.sinkWorker, runtimeWorker });
  }

  protected canRender(s: Session): boolean {
    return s.ready && s.info.status !== 'stopped' && (!this.renderSessions || this.renderSessions.has(s));
  }


  protected delayKeys?: readonly number[];

  /** Preserve the original output ring of every dispatched block. Only the
   * lookup for a processor or strip follows a whole track to its new slot.
   * Rebuild the map in one pass so a swap cannot overwrite its other half. */
  protected followTrackMove(before: Project, after: Project): boolean {
    const from = movedTracks(before.tracks, after.tracks);
    if (!from) return false;
    const to = Array.from({ length:RINGS }, (_, i) => i);
    const keys = this.delayKeys?.slice() ?? to.slice();
    for (const [position, old] of from.entries()) {
      to[old] = position;
      keys[position] = this.delayKeys?.[old] ?? old;
      if (position !== old) this.drainMixerRoute(old, this.scheduler.frontier);
    }
    this.delayKeys = keys;
    const pending = new Map<number, ChainJob>();
    for (const job of this.jobs.values()) {
      job.position = to[job.position ?? job.track]!;
      pending.set(job.t0 * RINGS + job.position, job);
    }
    this.jobs = pending;
    for (const [key, plan] of this.busPlans) plan.position = to[plan.position ?? (key % RINGS)]!;
    for (const {info} of this.devices.values()) {
      (info as {track:number}).track = to[info.track] ?? info.track;
    }
    return true;
  }

  protected sessionAt(track: number, slot: number): Session | undefined {
    const ref = slot === 0 ? this.project.tracks[track]?.instrument : chainEffects(this.project, track)?.[slot - 1];
    const s = ref ? this.devices.get(ref.id) : undefined;
    return s?.info.track === track && s.info.slot === slot && matchesSession(s, ref ?? undefined) ? s : undefined;
  }

  // Consumed synchronously. MixGraph snapshots the source set and no callback retains these arrays.
  private sourceScratch?: { insts: BlockSource[]; delivering: number[]; frozen: number[] };
  protected collectSources() {
    // One pass decides which tracks render this block: a sidechain source that does not render gives silence.
    const tracks = this.project.tracks;
    const scratch = this.sourceScratch ??= { insts: [], delivering: [], frozen: [] };
    const {insts, delivering, frozen} = scratch;
    insts.length = tracks.length;
    insts.fill(undefined);
    delivering.length = 0;
    frozen.length = 0;
    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i]!;
      if (t.group || (this.renderOnly && !this.renderOnly.has(i))) continue;
      if (t.frozen) { insts[i] = 'frozen'; frozen.push(i); continue; }
      if (!t.instrument) continue;
      const s = this.sessionAt(i, 0);
      if (s && this.canRender(s)) { insts[i] = s; delivering.push(i); }
      else if (this.exporting) this.skip(t.instrument.id, t.instrument.kind, i, 0, s);
    }
    // Frozen blocks are available synchronously. All receivers must subscribe before one is delivered.
    for (const track of frozen) delivering.push(track);
    return scratch;
  }

  protected isReady(track: number, slot: number): boolean {
    const s = this.sessionAt(track, slot);
    return !!s && this.canRender(s);
  }

  /** Find the next active effect in the chain that originated this block. */
  protected nextStage(job: ChainJob): Session | undefined {
    const { stage:from, effects } = job;
    const track = job.position ?? job.track;
    for (let k = from + 1; k <= effects.length; k++) {
      const ref = effects[k - 1]!;
      if (ref.bypass) continue;
      const s = this.sessionAt(track, k);
      if (s && s.info.instanceId === ref.id && matchesSession(s, ref) && this.canRender(s)) return s;
      if (this.exporting) this.skip(ref.id, ref.kind, track, k, s);
      else {
        job.interrupted = true;
        return;
      }
    }
    return undefined;
  }

  /** The module asked for blocks that has answered least recently, if any is waited on. */
  protected slowestSession(): Session | null {
    let worst: Session | null = null;
    for (const s of this.devices.values()) {
      if (this.renderOnly && !this.renderOnly.has(s.info.track)) continue;
      if (s.outstanding > 0 && (!worst || s.lastReply < worst.lastReply)) worst = s;
    }
    return worst;
  }

  protected onRouteEvent(m: Extract<AudioEvent, { t:'pcmReady' }>) {
    const current = this.directOwners.get(m.track);
    if (current?.token === m.token) current.ready = true;
  }

  protected advanceRoutes(frame: number) {
    if (this.drainingOwners.size) {
      for (const [token, owner] of this.drainingOwners) if (owner.until <= frame) this.drainingOwners.delete(token);
    }
  }

  protected requestInstrument(inst: Session, t: Track, job: ChainJob, events: readonly DeviceEvent[],
    insts: readonly BlockSource[]) {
    const { track } = job;
    if (!this.exporting && this.sinkWorker && this.routeChain(inst, t, job, events)) return;
    if (this.directOwners.size) this.drainMixerRoute(track, job.t0);
    job.owner = inst;
    this.jobs.set(job.t0 * RINGS + track, job);
    const render = { t0: job.t0, frames: job.frames, events, bpm: job.bpm, playing: job.playing };
    // Sidechains go only to an instrument that declared one.
    if (!inst.info.hello?.sidechain) return this.sendRender(inst, render);
    const src = this.inputs[track];
    let input: number | Float32Array | null = null;
    if (src?.kind === 'track' && insts[src.track]) input = this.delayKeys?.[src.track] ?? src.track;
    else if (src?.kind === 'live' && !this.exporting) input = this.liveFifo?.take(job.t0, job.frames, this.liveInputBlock) ?? null;
    if (typeof input !== 'number' && !inst.sidechainOrder?.pending && !inst.missedReleases && !inst.missedParams)
      return this.sendRender(inst, input ? { ...render, sidechain: input } : render);
    const order = inst.sidechainOrder ??= new SidechainOrder(this.sidechains, (pending, request) => {
      const position = pending.position ?? pending.track;
      if (this.jobs.get(pending.t0 * RINGS + position) !== pending || inst.info.track !== position ||
          this.sessionAt(position, 0) !== inst || inst.info.status === 'stopped') return;
      pending.waitingForSource = false;
      if (this.exporting || (!inst.missedReleases && !inst.missedParams)) return this.sendRender(inst, request);
      const events = restoreEdits(inst, this.scheduler, this.project, request);
      // The next render can be requested synchronously from a sink callback.
      const { missedReleases, missedParams } = inst;
      inst.missedReleases = undefined;
      inst.missedParams = undefined;
      this.sendRender(inst, { ...request, events });
      if (pending.interrupted) {
        inst.missedReleases = missedReleases;
        inst.missedParams = missedParams;
      }
    }, earliest => {
      if (!this.exporting && earliest < this.audibleFrame) this.expireLiveGraph(this.audibleFrame);
    });
    order.schedule(job, render, input);
  }

  private openMixerRoute(track: number, stages: Session[], t0: number): number | undefined {
    const current = this.directOwners.get(track);
    if (current && stages.length === current.stages.length && stages.every((s, i) => s === current.stages[i])) return current.ready ? current.token : undefined;
    if (current) this.drainMixerRoute(track, t0);
    const token = ++this.pcmSequence;
    // The control and PCM ports are independent. Return the first blocks through
    // the shell until the mixer confirms the lease on its control channel.
    this.directOwners.set(track, { token, stages, ready:false });
    this.audio.send({ t: 'pcmOpen', track, token, t0 });
    return undefined;
  }

  protected drainMixerRoute(track: number, until: number) {
    // A chain edit changes ownership only from this block on. Already queued
    // PCM may still arrive on a different port, including a previous worker's.
    const current = this.directOwners.get(track);
    if (!current) return;
    this.directOwners.delete(track);
    this.drainingOwners.set(current.token, { track, stages:current.stages, until });
    this.audio.send({ t:'pcmClose', track, token:current.token, until });
  }

  private closeMixerRoute(track: number) {
    const owner = this.directOwners.get(track);
    if (!owner) return;
    this.directOwners.delete(track);
    this.audio.send({ t: 'pcmClose', track, token: owner.token });
  }

  private revokeDraining(s?: Session) {
    for (const [token, owner] of this.drainingOwners) {
      if (s && !owner.stages.includes(s)) continue;
      this.audio.send({ t: 'pcmClose', track: owner.track, token });
      this.drainingOwners.delete(token);
    }
  }

  /** Late replies cannot settle jobs that have left the map. A waiting
   * sidechain has not sent its request and owns no outstanding credit. */
  protected dropRequest(key: number, job: ChainJob) {
    this.jobs.delete(key);
    if (job.waitingForSource) job.owner?.sidechainOrder?.discard(job);
    else if (job.owner) {
      job.owner.outstanding = Math.max(0, job.owner.outstanding - 1);
    }
  }

  /** Remove the affected requests before resolving any inputs. A source may release
   * another track's sidechain or start a bus synchronously. */
  protected retireRequests(cancel: (s: Session, job: ChainJob) => boolean, failed = false) {
    if (this.exporting || !this.jobs.size) return;
    const retired: ChainJob[] = [];
    for (const [k, job] of this.jobs) {
      const s = job.owner;
      if (!s || (!failed && s.info.status === 'stopped') || !cancel(s, job)) continue;
      if (failed) s.recovery?.events.discarded(job.t0);
      this.dropRequest(k, job);
      retired.push(job);
    }
    for (const job of retired) {
      this.retireChain(job, failed);
      if (job.waitingForSource) job.owner?.sidechainOrder?.flush();
    }
  }

  protected releaseRoute(s: Session) {
    this.revokeDraining(s);
    if (this.sinkWorker) this.host.cancelChains(s.info.track, s.handle);
    for (const [track, owner] of this.directOwners) if (owner.stages.includes(s)) this.closeMixerRoute(track);
  }

  protected cancelRoutes() {
    this.revokeDraining();
    for (const track of this.directOwners.keys()) this.closeMixerRoute(track);
    if (this.sinkWorker) this.host.cancelChains();
  }

  private stagesFor(inst: Session, track: Track, job: ChainJob, notes: readonly DeviceEvent[]) {
    if (this.levelTaps.size || inst.info.hello?.sidechain || inst.encoding !== 'f32'
        || inst.info.kind === 'torus' && this.scheduler.recording || inst.quality) return;
    const stages = [inst];
    const events = [notes];
    let slots: (Pick<DeviceRef, 'ms' | 'mix'> | undefined)[] | undefined;
    for (let i = 0; i < track.effects.length; i++) {
      const fx = track.effects[i]!;
      if (fx.bypass) continue;
      const s = this.sessionAt(job.track, i + 1);
      if (!s || !this.canRender(s) || s.encoding !== 'f32' || s.quality || s.missedParams) return;
      if (slotActive(fx.ms, fx.mix)) {
        // Delayed dry audio has history in Studio and must remain there.
        if (s.info.hello?.latency) return;
        (slots ??= [])[stages.length] = { ms:fx.ms, mix:fx.mix };
      }
      stages.push(s);
      events.push(job.fxEvents[i] ?? NO_EVENTS);
    }
    return { stages, events, slots };
  }

  private failSink(track: number, token: number | undefined, stages: Session[], reply: ChainReply) {
    this.routedFailures++;
    if (token && this.directOwners.get(track)?.token === token) this.closeMixerRoute(track);
    if (reply.stage === undefined || reply.deliveryFailed || !reply.error) return;
    const failed = stages[reply.stage];
    if (failed && this.devices.get(failed.info.instanceId) === failed && failed.info.status !== 'stopped') {
      this.stopDevice(failed, reply.error === 'invalid block reply' ? 'malformed block' : `device fault: ${reply.error}`);
    }
  }

  private routeFailed(job: ChainJob, stages: Session[], token: number | undefined, reply: ChainReply, feedsGraph: boolean) {
    for (const s of stages) {
      s.recovery?.events.discarded(job.t0);
      s.outstanding = Math.max(0, s.outstanding - 1);
      s.sinkOutstanding = Math.max(0, (s.sinkOutstanding ?? 0) - 1);
    }
    if (this.exporting || this.audioRestarting) return;
    // A processor can reject a pull with any text, including "cancelled".
    if (reply.error === 'cancelled' && reply.stage === undefined) {
      if (!stages.some(s => s.info.status === 'stopped')) this.retireChain(job);
      return;
    }
    this.failSink(job.track, token, stages, reply);
    if (feedsGraph) this.retireChain(job, true);
    else this.lostBlocks++;
  }

  /** Route chains without Studio-owned dry history. */
  protected routeChain(inst: Session, track: Track, job: ChainJob, notes: readonly DeviceEvent[]): boolean {
    const path = this.stagesFor(inst, track, job, notes);
    if (!path) return false;
    const { stages, events, slots } = path;
    // An edit can disconnect a listener while this interval still owes it input.
    const feedsGraph = this.plan.busy || this.inputTracks.has(job.track);
    const direct = job.direct && !feedsGraph && job.lat.out[job.track] === 0 && !stripActive(track);
    let token: number | undefined;
    const openPcm = direct ? () => token = this.openMixerRoute(job.track, stages, job.t0) : undefined;
    const done = (reply: ChainReply) => {
      const position = inst.info.track;
      if (position !== job.track && this.project.tracks[position]?.id === track.id) job.position = position;
      if (reply.error || this.exporting || stages.some(s => this.devices.get(s.info.instanceId) !== s || s.info.track !== (job.position ?? job.track))) {
        this.routeFailed(job, stages, token, reply, feedsGraph);
        return;
      }
      this.chainCompleted(stages, job.t0, reply.ms);
      this.sinkBlocks++;
      if (reply.pcm) this.chainDone(job, reply.pcm);
      else {
        this.directBlocks++;
        this.governor.delivered(job.t0);
      }
    };
    const accepted = this.host.sendChain(stages.map((s, i) => ({ handle: s.handle, events: events[i]!, slot: slots?.[i] })), {
        track: job.track, t0: job.t0, frames: job.frames, playing: job.playing, bpm: job.bpm, direct,
        slowAfterMs: this.mounting.size ? watchdogLimit(true, false) : WATCHDOG_MS,
      }, done, openPcm, stage => {
        const slow = stages[stage];
        if (slow && stopStalledStage(this.exporting, !!this.audioRestarting, this.devices.get(slow.info.instanceId) === slow, slow.info.status === 'stopped'))
          this.stopDevice(slow, 'no audio from active sink stage');
      });
    if (!accepted) return false;
    if (!openPcm) this.drainMixerRoute(job.track, job.t0);
    this.chainRequested(stages, job.t0, events);
    return true;
  }

  private chainRequested(stages: Session[], t0: number, events: readonly (readonly DeviceEvent[])[]) {
    for (let i = 0; i < stages.length; i++) {
      const s = stages[i]!;
      s.outstanding++;
      s.sinkOutstanding = (s.sinkOutstanding ?? 0) + 1;
      s.recovery?.events.sent(t0, events[i]!);
    }
    this.flowCount += stages.length;
  }

  private chainCompleted(stages: Session[], t0: number, ms: readonly (number | null)[]) {
    const now = performance.now();
    for (let i = 0; i < stages.length; i++) {
      const s = stages[i]!;
      s.sinkOutstanding = Math.max(0, (s.sinkOutstanding ?? 0) - 1);
      s.recovery?.events.settled(t0);
      this.received(s, t0, ms[i] ?? NaN, now);
    }
    this.flowCount += stages.length;
  }

  /** The planner drained these edits once. A late upstream block must not
   * take the downstream settings with it. Keep no audio or job references. */
  protected keepUnsentEdits(plan: Pick<ChainJob, 'effects' | 'fxEvents' | 'sourceRender' | 'owner'>, sent: number) {
    if (plan.sourceRender && plan.owner) rememberReceiver(plan.owner, this.scheduler, plan.sourceRender.events);
    for (let i = sent; i < plan.fxEvents.length; i++) {
      const events = plan.fxEvents[i]!;
      if (!events.length) continue;
      const ref = plan.effects[i]!;
      const s = this.devices.get(ref.id);
      if (ref.bypass || !s?.ready || !matchesSession(s, ref)) continue;
      for (const e of events) {
        if (e.kind !== 'param' || e.value !== this.scheduler.baseParam(ref.id, e.id)) continue;
        (s.missedParams ??= new Map()).set(e.id, e.value);
      }
    }
  }

  /** Shaped slots retain the dry input until the wet block returns. */
  protected sendStage(s: Session, job: ChainJob, input: Float32Array): void {
    job.owner = s;
    job.stage = s.info.slot;
    const ref = job.effects[job.stage - 1];
    const shaped = !!ref && slotActive(ref.ms, ref.mix);
    job.slot = shaped ? { dry: input, ...(ref.ms ? { ms: ref.ms } : {}), ...(ref.mix !== undefined ? { mix: ref.mix } : {}) } : null;
    const wet = shaped ? slotInput(input, job.frames, ref.ms) : input;
    const events = job.fxEvents[job.stage - 1] ?? NO_EVENTS;
    const recover = s.missedParams && !this.exporting;
    const edits = recover ? restoreEdits(s, this.scheduler, this.project, { t0: job.t0, playing: job.playing, events }) : events;
    this.sendRender(s, { t0: job.t0, frames: job.frames, events: edits,
      bpm: job.bpm, playing: job.playing, input: wet, handOffInput: wet !== job.slot?.dry });
    if (recover) s.missedParams = undefined;
  }

  protected sendRender(s: Session, r: { t0: number; frames: number; events: readonly DeviceEvent[]; bpm: number; playing: boolean; input?: Float32Array; sidechain?: Float32Array; handOffInput?: boolean }): void {
    let events = !this.exporting && s.quality ? s.quality.events(r.t0, r.events) : r.events;
    let restored = 0;
    if (s.recovery && !this.exporting) {
      const ledger = s.recovery.events;
      const before = ledger.reconciled;
      events = ledger.next(r.t0, events);
      restored = ledger.reconciled - before;
      ledger.sent(r.t0, events);
    }
    // Audio can start seconds after ready. Charge only time waiting for a local reply.
    if (!this.exporting && s.outstanding === (s.sinkOutstanding ?? 0)) s.lastReply = performance.now();
    s.outstanding++;
    // Construct one request and keep optional fields absent unless needed.
    const msg: { -readonly [K in keyof Render]: Render[K] } = {
      type: 'render', t0: r.t0, frames: r.frames, events, bpm: r.bpm, playing: r.playing,
    };
    if (this.exporting) msg.offline = true;
    else if (s.info.kind === 'torus' && this.scheduler.recording && r.playing) msg.recording = true;
    if (r.input) msg.input = encodePcm(r.input, s.encoding);
    if (r.sidechain) msg.sidechain = encodePcm(r.sidechain, s.encoding);
    if (this.offlineSpans) return this.offlineSpans.send(s, msg, r.handOffInput);
    const destination = s.handle;
    try {
      s.handle.send(msg, r.handOffInput);
    } catch (error) {
      this.refusedRender(s, r.t0, error, restored > 0);
      return;
    }
    // Synchronous queue refusal releases its temporary handle. Successful
    // queue admission counts here, even if subsequent replay fails.
    if (restored && destination === s.handle) this.reconciledEvents += restored;
    this.flowCount++;
  }

  /** Keep the first cause visible without logging again for every block during a port stall. */
  protected dispatchError(error: unknown, source = 'a block') {
    const now = performance.now();
    if (now - this.lastDispatchError <= 1000) return;
    this.lastDispatchError = now;
    console.error(`[wubl] ${source} could not be dispatched (${this.lostBlocks} lost so far)`, error);
  }

  private refusedRender(s: Session, t0: number, error: unknown, restoring: boolean) {
    // This can run inside another processor's valid result callback. Charge only the destination.
    const { track, slot, kind } = s.info;
    const job = this.jobs.get(t0 * RINGS + track);
    if (this.exporting || job?.owner !== s) throw error;
    // A retry can lose restored releases or a forwarded buffer. Reset the
    // receiving stage in those cases. Ordinary instruments retry next clock.
    const stop = restoring || slot > 0 || this.inputs[track]?.kind === 'track';
    job.interrupted = true;
    this.retireRequests((owner, pending) => owner === s && (stop || pending === job), true);
    if (!stop) return this.dispatchError(error, `${kind} on ${chainLabel(track)}`);
    this.stopDevice(s, `render refused: ${error instanceof Error ? error.message : String(error)}`);
  }

  protected received(s: Session, t0: number, ms: number, now: number) {
    s.outstanding = Math.max(0, s.outstanding - 1);
    s.lastReply = s.lastBlockAt = now;
    s.blocks++;
    const action = replyAction(s.info.status === 'starved', this.exporting, ms);
    if (action & ReplyAction.Resume) s.info.status = 'streaming';
    if (action & ReplyAction.Measure) {
      s.quality?.measured(t0, ms);
      const first = s.blocks <= 1 || !Number.isFinite(s.msAvg);
      s.msAvg = first ? ms : s.msAvg * 0.95 + ms * 0.05;
      s.msPeak = first ? ms : Math.max(ms, s.msPeak * 0.995);
    }
  }

}
