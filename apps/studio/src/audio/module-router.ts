import { RINGS, SidechainRouter, type LiveFifo, type resolveSidechains, slotActive, slotInput, stripActive, type DeviceRef, type MixLatency, type MixPlan, type Scheduler, type Track } from '@wubl/engine';
import { DeviceHost } from '@wubl/host';
import type { DeviceEvent } from '@wubl/protocol';
import { audioBackend, SAMPLE_RATE, type AudioEvent } from './backend.ts';
import type { LevelWindow } from './levels.ts';
import type { ChainJob, Session } from './sessions.ts';
import { DspRenderer, type Done } from './wasm/renderer.ts';
import { OrderedInputs } from './wasm/inputs.ts';

export const WATCHDOG_MS = 1500;

/**
 * Owns module sessions, worker leases and all in-flight block requests. Both live
 * playback and offline renders enter through the same stage dispatcher. The studio
 * supplies the project lookup, recovery policy and final mixer destination.
 */
export abstract class ModuleRouter {
  protected abstract sessionAt(track: number, slot: number): Session | undefined;
  protected abstract onBlock(session: Session, message: Record<string, unknown>): void;
  protected abstract chainDone(job: ChainJob, pcm: Float32Array): void;
  protected abstract stopDevice(session: Session, reason: string): void;
  protected abstract readonly inputs: ReturnType<typeof resolveSidechains>;
  protected abstract readonly plan: MixPlan;
  abstract scheduler: Scheduler;

  readonly audio = audioBackend();
  /** Desktop: why the audio engine is restarting, while it does (else ''). */
  audioRestarting = '';
  readonly host: DeviceHost;
  protected readonly dsp?: DspRenderer;
  private directBlocks = 0;
  private pcmSequence = 0;
  protected readonly directOwners = new Map<number, { token: number; stages: Session[]; ready: boolean }>();
  private readonly drainingOwners = new Map<number, { track: number; stages: Session[]; until: number }>();
  protected inputTracks = new Set<number>();

  get routingDiagnostics() {
    return { directBlocks: this.directBlocks,
      skippedBlocks: this.skippedBlocks, lostBlocks: this.lostBlocks, dsp: this.dsp?.mode ?? 'frame', dspRoutes: this.dsp?.active ?? 0,
      dspWorkers: this.dsp?.workers ?? 0, dspBlocks: this.dsp?.completions ?? 0, dspErrors: this.dsp?.failures ?? 0,
      dspError: this.dsp?.lastError ?? '' };
  }
  readonly devices = new Map<string, Session>();
  /** Instances whose frame is mounting right now; a second sync must not mount them again, but waits for it. */
  protected readonly mounting = new Map<string, Promise<void>>();
  audibleFrame = 0;
  exporting = false;
  /** Blocks live playback could not dispatch (each is a gap, not a stop), and when the last error was logged. */
  lostBlocks = 0;
  /** Dispatch slots passed by the live audio clock before the scheduler could plan them. */
  skippedBlocks = 0;
  /** The processors available at the start of this render, fixed until it finishes. */
  protected renderSessions: ReadonlySet<Session> | null = null;
  protected jobs = new Map<number, ChainJob>();
  /** Open level windows (agent `get_levels` calls): fed while open, never during an export. */
  protected readonly levelTaps = new Set<LevelWindow>();
  /** Renders of sidechained instruments waiting for their source track's block. */
  protected readonly sidechains = new SidechainRouter();
  protected liveFifo: LiveFifo | null = null;
  protected incCount = 0;
  /** Per (bus chain, t0): the param events its effects get, and the block's transport. */
  protected readonly busPlans = new Map<number, { readonly frames: number; readonly bpm: number; readonly playing: boolean; readonly fxEvents: DeviceEvent[][]; readonly effects: readonly DeviceRef[]; readonly lat: MixLatency; readonly direct: boolean }>();

  protected constructor(frameContainer: HTMLElement) {
    const options = new URLSearchParams(globalThis.location?.search);
    const desktop = window.wublAudio;
    this.host = new DeviceHost(frameContainer);
    const mode = desktop ? desktop.dsp : options.get('dsp');
    if (mode === 'pool' || mode === 'sync') this.dsp = new DspRenderer(mode, this.audio, SAMPLE_RATE);
  }

  protected canRender(s: Session): boolean {
    return s.ready && s.info.status !== 'stopped' && (!this.renderSessions || this.renderSessions.has(s));
  }

  protected onRouteEvent(m: Extract<AudioEvent, { t:'pcmReady' | 'dspReady' | 'dspDone' | 'dspFault' }>) {
    if (m.t !== 'pcmReady') { this.dsp?.receive(m); return; }
    const current = this.directOwners.get(m.track);
    if (current?.token === m.token) current.ready = true;
  }

  protected advanceRoutes(frame: number) {
    if (this.drainingOwners.size) {
      for (const [token, owner] of this.drainingOwners) if (owner.until <= frame) this.drainingOwners.delete(token);
    }
    this.dsp?.advance(frame);
  }

  protected requestInstrument(inst: Session, t: Track, job: ChainJob, events: readonly DeviceEvent[],
    insts: readonly (Session | undefined)[]) {
    const { track } = job;
    if (!this.exporting && this.dsp && this.routeChain(inst, t, job, events)) return;
    if (this.directOwners.size) this.drainMixerRoute(track, job.t0);
    // A whole chain that is still opening runs this block entirely in its
    // frames. Only a mixed chain will supply an ordered input to a pool insert.
    if (!job.tryingWasm && !this.exporting && this.dsp?.mode === 'pool') this.orderInserts(t.effects, job.t0);
    this.jobs.set(job.t0 * RINGS + track, job);
    const render = { t0: job.t0, frames: job.frames, events, bpm: job.bpm, playing: job.playing };
    // Sidechains go only to an instrument that declared one.
    const src = inst.info.hello?.sidechain ? this.inputs[track] : null;
    if (!src) { this.sendRender(inst, render); return; }
    if (src.kind === 'live') {
      // The authorized frame port snapshots live sidechain inputs on send. Use one
      // block-sized buffer so the clone never includes the rest of the capture ring.
      const pcm = this.exporting ? null : this.liveFifo?.take(job.t0, job.frames) ?? null;
      this.sendRender(inst, pcm ? { ...render, sidechain: pcm } : render);
      return;
    }
    if (!insts[src.track]) { this.sendRender(inst, render); return; }
    // Same block, no added latency: render once the source track's chain output for t0 is in.
    this.sidechains.wait(src.track, job.t0, (pcm) => {
      if (this.devices.get(inst.info.instanceId) !== inst || inst.info.status === 'stopped') return;
      this.sendRender(inst, pcm ? { ...render, sidechain: pcm } : render);
    });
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

  protected releaseRoute(s: Session) {
    this.revokeDraining(s);
    s.ordered?.clear();
    this.dsp?.release(s.info.instanceId);
    for (const [track, owner] of this.directOwners) if (owner.stages.includes(s)) this.closeMixerRoute(track);
  }

  protected cancelRoutes() {
    this.revokeDraining();
    for (const track of this.directOwners.keys()) this.closeMixerRoute(track);
    if (this.dsp) for (const s of this.devices.values()) s.ordered?.clear();
    this.dsp?.cancel();
  }

  private stagesFor(inst: Session, track: Track, job: ChainJob, notes: readonly DeviceEvent[]) {
    if (this.levelTaps.size || inst.info.hello?.sidechain || inst.encoding !== 'f32'
        || inst.info.kind === 'torus' && this.scheduler.recording) return;
    const stages = [inst];
    const events = [notes];
    for (let i = 0; i < track.effects.length; i++) {
      const fx = track.effects[i]!;
      if (fx.bypass) continue;
      const s = this.sessionAt(job.track, i + 1);
      if (!s || !this.canRender(s) || s.encoding !== 'f32' || s.ordered?.pending || slotActive(fx.ms, fx.mix)) return;
      stages.push(s);
      events.push(job.fxEvents[i] ?? []);
    }
    return { stages, events };
  }
  private routeFailed(job: ChainJob, stages: Session[], notes: readonly DeviceEvent[], error?: string) {
    for (const s of stages) {
      s.outstanding = Math.max(0, s.outstanding - 1);
    }
    if (this.exporting || this.audioRestarting || error === 'cancelled') return;
    if (error !== 'retired' && job.t0 >= this.audibleFrame && stages.every(s =>
      this.devices.get(s.info.instanceId) === s && s.info.track === job.track && this.canRender(s))) {
      // Keep completed pool blocks. Replay only work the mixer can still accept.
      this.prepareFramedInserts(job, stages);
      this.jobs.set(job.t0 * RINGS + job.track, job);
      this.sendRender(stages[0]!, { t0: job.t0, frames: job.frames, playing: job.playing, bpm: job.bpm, events: notes });
      return;
    }
    this.lostBlocks++;
  }

  /** Route whole, unshaped chains. A tap, shared input or strip that needs PCM keeps its ordinary owner. */
  protected routeChain(inst: Session, track: Track, job: ChainJob, notes: readonly DeviceEvent[]): boolean {
    const path = this.stagesFor(inst, track, job, notes);
    if (!path) return false;
    const { stages, events } = path;
    const direct = job.direct && !this.plan.busy && job.lat.out[job.track] === 0
      && !stripActive(track) && !this.inputTracks.has(job.track);
    const wasm = this.dsp && (direct || this.dsp.mode === 'pool') && stages.every(s => s.projection) ? this.dsp : undefined;
    if (!wasm) return false;
    const openPcm = direct && wasm.mode === 'pool' ? () => this.openMixerRoute(job.track, stages, job.t0) : undefined;
    const done: Done = (ms, pcm, error) => {
      if (error || this.exporting || stages.some(s => this.devices.get(s.info.instanceId) !== s || s.info.track !== job.track)) {
        this.routeFailed(job, stages, notes, error);
        return;
      }
      const now = performance.now();
      for (let i = 0; i < stages.length; i++) this.received(stages[i]!, ms[i] ?? NaN, now);
      if (pcm) this.chainDone(job, pcm);
      else this.directBlocks++;
    };
    job.tryingWasm = true;
    const accepted = wasm.render({
      track:job.track, modules:stages.map(s => s.projection!), t0:job.t0, events, direct, openPcm,
    }, done);
    if (!accepted) {
      this.prepareFramedInserts(job, stages);
      return false;
    }
    if (!openPcm) this.drainMixerRoute(job.track, job.t0);
    for (let i = 0; i < stages.length; i++) {
      stages[i]!.outstanding++;
      this.mirror(stages[i]!, events[i]!);
    }
    return true;
  }

  // Prepare an iframe batch in scheduler order. Its audio may arrive after the next
  // block has entered WASM, so advancing the parameter mirror on input arrival is too late.
  private prepareFramedInserts(job: ChainJob, stages: Session[]) {
    for (let i = 1; i < stages.length; i++) {
      const s = stages[i]!;
      const events = job.fxEvents[s.info.slot - 1] ?? [];
      (job.framedInserts ??= new Map()).set(s, this.frameEvents(s, job.t0, events));
    }
  }

  private frameEvents(s: Session, t0: number, events: readonly DeviceEvent[]) {
    const device = s.projection!;
    if (device.projected) {
      this.dsp?.suspend(s.info.instanceId);
      device.projected = false;
      events = device.resume(t0, events);
    }
    for (const event of events) device.remember(event);
    return events;
  }

  private mirror(s: Session, events: readonly DeviceEvent[]) {
    const device = s.projection!;
    device.projected = true;
    let params: Record<string, number> | undefined;
    for (const event of events) {
      device.remember(event);
      if (event.kind === 'param') (params ??= {})[event.id] = event.value;
    }
    // A surface edit is echoed at the same automation value, with no duplicate render in the frame.
    if (params) s.handle.send({ type: 'state.set', state: { params, device: null } });
  }

  protected orderInserts(effects: readonly DeviceRef[], t0: number) {
    for (const fx of effects) {
      if (fx.bypass) continue;
      const s = this.devices.get(fx.id);
      if (!s?.projection || !this.canRender(s)) continue;
      s.ordered ??= new OrderedInputs(frame => {
        const key = frame * RINGS + s.info.track;
        if (this.jobs.delete(key) || this.busPlans.delete(key)) this.lostBlocks++;
      });
      s.ordered.reserve(t0, this.audibleFrame);
    }
  }

  /**
   * Send effect `s` its input for `job`'s block. A slot in mid/side mode gets only the mid (or the side) on both
   * channels; a shaped slot (mid/side, blend) keeps its dry input in the job for `onBlock`. Any other slot gets
   * `input` as it is.
   */
  protected sendStage(s: Session, job: ChainJob, input: Float32Array): void {
    job.stage = s.info.slot;
    if (!this.exporting && s.ordered && !job.tryingWasm) {
      const key = job.t0 * RINGS + job.track;
      const accepted = s.ordered.provide(job.t0, () => {
        if (this.jobs.get(key) === job) this.dispatchStage(s, job, input);
      });
      if (!accepted && this.jobs.delete(key)) this.lostBlocks++;
      return;
    }
    this.dispatchStage(s, job, input);
  }

  private dispatchStage(s: Session, job: ChainJob, input: Float32Array): void {
    const ref = job.effects[job.stage - 1];
    const shaped = !!ref && slotActive(ref.ms, ref.mix);
    job.slot = shaped ? { dry: input, ...(ref.ms ? { ms: ref.ms } : {}), ...(ref.mix !== undefined ? { mix: ref.mix } : {}) } : null;
    const wet = shaped ? slotInput(input, job.frames, ref.ms) : input;
    this.sendRender(s, { t0: job.t0, frames: job.frames, events: job.fxEvents[job.stage - 1] ?? [], bpm: job.bpm,
      playing: job.playing, input: wet });
  }

  protected sendRender(s: Session, r: { t0: number; frames: number; events: readonly DeviceEvent[]; bpm: number; playing: boolean; input?: Float32Array; sidechain?: Float32Array }): void {
    let events = r.events;
    if (!this.exporting && this.dsp && s.projection) {
      const job = this.jobs.get(r.t0 * RINGS + s.info.track);
      // A mixed chain or shaped slot can still run one supported processor on a pool lane.
      if (this.dsp.mode === 'pool' && !job?.tryingWasm && this.dsp.render({
        track:s.info.track, modules:[s.projection], t0:r.t0, events:[events], direct:false, input:r.input,
      }, (ms, pcm, error) => {
        if (error || !pcm || this.exporting || this.devices.get(s.info.instanceId) !== s) {
          s.outstanding = Math.max(0, s.outstanding - 1);
          if (!this.exporting && !this.audioRestarting && error !== 'cancelled') {
            if (job && error !== 'retired' && r.t0 >= this.audibleFrame && this.devices.get(s.info.instanceId) === s && this.canRender(s)) {
              job.tryingWasm = true;
              this.sendRender(s, r);
            } else this.lostBlocks++;
          }
          return;
        }
        this.onBlock(s, { t0: r.t0, frames: r.frames, ms: ms[0], pcm, projected: true });
      })) {
        s.outstanding++;
        this.mirror(s, events);
        return;
      }
      events = job?.framedInserts?.get(s) ?? this.frameEvents(s, r.t0, events);
    }
    s.outstanding++;
    this.incCount++;
    s.handle.send({
      type: 'render', t0: r.t0, frames: r.frames, events, bpm: r.bpm, playing: r.playing,
      ...(this.exporting ? { offline: true } : s.info.kind === 'torus' && this.scheduler.recording && r.playing ? { recording: true } : {}),
      ...(r.input ? { input: s.encoding === 'f32' ? r.input : encodeI16(r.input) } : {}),
      ...(r.sidechain ? { sidechain: s.encoding === 'f32' ? r.sidechain : encodeI16(r.sidechain) } : {}),
    });
  }

  protected received(s: Session, ms: number, now: number) {
    s.outstanding = Math.max(0, s.outstanding - 1);
    s.lastReply = s.lastBlockAt = now;
    s.blocks++;
    if (s.info.status === 'starved') s.info.status = 'streaming';
    if (!this.exporting && Number.isFinite(ms) && ms >= 0) {
      s.msAvg = s.blocks <= 1 ? ms : s.msAvg * 0.95 + ms * 0.05;
      s.msPeak = Math.max(ms, s.msPeak * 0.995);
    }
  }

}

function encodeI16(pcm: Float32Array): string {
  const i16 = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) { const v = pcm[i]!; i16[i] = v >= 1 ? 32767 : v <= -1 ? -32768 : Math.round(v * 32767); }
  const bytes = new Uint8Array(i16.buffer);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
