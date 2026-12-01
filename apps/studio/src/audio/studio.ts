/**
 * The studio's audio runtime. It owns the clock (the worklet), the scheduler,
 * the devices and the block router. It never touches the UI; the UI reads its
 * observable state and calls its methods.
 *
 * Pacing is driven by worklet clock messages, never by device or page timers,
 * so background-tab timer throttling stays out of the audio path.
 */
import { Scheduler, encodeWav, mixInto, stripGains, type BlockPlan, type DeviceRef, type Project } from '@wubl/engine';
import { DeviceHost, isNappletAddress, resolveDevice, type DeviceHandle, type ResolvedDevice } from '@wubl/host';
import { checkHello, decodePcm, negotiateEncoding, PROTOCOL_VERSION, type DeviceEvent, type Encoding, type Hello } from '@wubl/protocol';
import workletUrl from '@wubl/worklet/mixer?worker&url';
import { BUNDLED_DEVICES } from '../generated/devices.ts';

export const SAMPLE_RATE = 48000;
export const BLOCK = 512;
const H_MIN = 40;
const H_MAX = 150;
const WATCHDOG_MS = 1500;

export type DeviceStatus = 'loading' | 'streaming' | 'starved' | 'stopped';

export interface DeviceInfo {
  readonly instanceId: string;
  readonly kind: string;
  readonly track: number;
  readonly slot: number; // 0 = instrument, 1.. = effects
  status: DeviceStatus;
  hello: Hello | null;
  error?: string;
}

interface Session {
  info: DeviceInfo;
  handle: DeviceHandle;
  encoding: Encoding;
  ready: boolean;
  outstanding: number;
  lastReply: number;
}

/** Per (track, t0) chain progress: which stage the block is at, and the events reserved for each effect. */
interface ChainJob {
  readonly track: number;
  readonly t0: number;
  readonly frames: number;
  readonly bpm: number;
  readonly playing: boolean;
  readonly fxEvents: DeviceEvent[][];
  stage: number;
}

export interface Meters {
  peaks: number[];
  master: [number, number];
  starved: number[];
}

type Listener = () => void;

export class Studio {
  readonly ctx: AudioContext;
  scheduler: Scheduler;
  readonly host: DeviceHost;
  readonly devices = new Map<string, Session>();
  /** Devices that could not be mounted (unknown, unresolvable, failed to start), shown as Stopped. */
  readonly failed = new Map<string, DeviceInfo>();
  meters: Meters = { peaks: Array(8).fill(0), master: [0, 0], starved: Array(8).fill(0) };
  horizonMs = H_MIN;
  /** Locked horizon (ms) or null for adaptive. */
  horizonLock: number | null = null;
  audibleFrame = 0;
  xruns = 0;
  incPerSec = 0;
  exporting = false;
  private node: AudioWorkletNode | null = null;
  private jobs = new Map<string, ChainJob>();
  private lastStarved: number[] = Array(8).fill(0);
  private lastStarveAt = 0;
  private incCount = 0;
  private incWindowStart = 0;
  private readonly listeners = new Set<Listener>();
  private exportSink: ((track: number, t0: number, pcm: Float32Array) => void) | null = null;

  constructor(project: Project, frameContainer: HTMLElement) {
    this.ctx = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: 'interactive' });
    this.scheduler = new Scheduler(project, SAMPLE_RATE, BLOCK);
    this.host = new DeviceHost(frameContainer);
  }

  subscribe(cb: Listener): () => void { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  private emit(): void { for (const l of this.listeners) l(); }

  async start(): Promise<void> {
    await this.ctx.audioWorklet.addModule(workletUrl);
    this.node = new AudioWorkletNode(this.ctx, 'wubl-mixer', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
    this.node.connect(this.ctx.destination);
    this.node.port.onmessage = (e) => this.onWorklet(e.data);
    this.pushGains();
  }

  async resume(): Promise<void> { if (this.ctx.state !== 'running') await this.ctx.resume(); }

  get project(): Project { return this.scheduler.project; }

  /** Replace the project (an edit). Mixer gains and device chains follow. */
  setProject(p: Project): void {
    this.scheduler.project = p;
    this.pushGains();
  }

  get leadFrames(): number { return Math.round(((this.horizonLock ?? this.horizonMs) * SAMPLE_RATE) / 1000) + BLOCK; }
  get liveLatencyMs(): number { return Math.round((this.leadFrames * 1000) / SAMPLE_RATE + (this.ctx.outputLatency || this.ctx.baseLatency || 0) * 1000); }

  pushGains(): void {
    if (!this.node) return;
    const gains = stripGains(this.project.tracks);
    this.node.port.postMessage({ t: 'gains', gains, master: 1 });
    this.node.port.postMessage({ t: 'expectTracks', mask: this.project.tracks.map((t, i) => (t.instrument && this.isReady(i, 0) ? 1 : 0)) });
  }

  private isReady(track: number, slot: number): boolean {
    for (const s of this.devices.values()) if (s.info.track === track && s.info.slot === slot) return s.ready && s.info.status !== 'stopped';
    return false;
  }

  // ---------------------------------------------------------------- clock

  private onWorklet(m: { t: string; frame: number; peaks?: number[]; master?: [number, number]; starved?: number[] }): void {
    if (m.t === 'clock') {
      this.audibleFrame = m.frame;
      if (!this.exporting) this.pump(m.frame);
      return;
    }
    if (m.t === 'meters' && m.peaks && m.master && m.starved) {
      this.meters = { peaks: m.peaks, master: m.master, starved: m.starved };
      let delta = 0;
      m.starved.forEach((v, i) => { delta += v - (this.lastStarved[i] ?? 0); });
      this.lastStarved = m.starved;
      const now = performance.now();
      if (delta > 0 && !this.exporting) {
        this.xruns += delta;
        this.lastStarveAt = now;
        if (this.horizonLock === null) this.horizonMs = Math.min(H_MAX, Math.round(this.horizonMs * 1.5 + 10));
      } else if (this.horizonLock === null && now - this.lastStarveAt > 10000 && this.horizonMs > H_MIN) {
        this.horizonMs = Math.max(H_MIN, this.horizonMs - 10);
        this.lastStarveAt = now - 8000; // decay in steps of 10 ms every ~2 s
      }
      if (now - this.incWindowStart > 1000) {
        this.incPerSec = Math.round((this.incCount * 1000) / (now - this.incWindowStart || 1));
        this.incCount = 0;
        this.incWindowStart = now;
      }
      this.watchdog(now);
      this.emit();
    }
  }

  /** Request blocks until the frontier is a lead ahead of the audible frame. */
  private pump(frame: number): void {
    const target = frame + this.leadFrames;
    // After a long stall the frontier can fall behind the clock; skip ahead instead of rendering the past.
    if (this.scheduler.frontier < frame) {
      this.scheduler.frontier = Math.ceil((frame + this.leadFrames / 2) / BLOCK) * BLOCK;
      this.node?.port.postMessage({ t: 'quiet', until: this.scheduler.frontier + BLOCK });
    }
    let guard = 0;
    while (this.scheduler.frontier < target && guard++ < 64) this.dispatch(this.scheduler.next());
  }

  private sessionAt(track: number, slot: number): Session | undefined {
    for (const s of this.devices.values()) if (s.info.track === track && s.info.slot === slot) return s;
    return undefined;
  }

  private dispatch(plan: BlockPlan): void {
    this.project.tracks.forEach((t, track) => {
      if (!t.instrument) return;
      const inst = this.sessionAt(track, 0);
      if (!inst || !inst.ready || inst.info.status === 'stopped') return;
      const events = mergeEvents(plan.notes[track] ?? [], plan.params.get(t.instrument.id));
      const fxEvents = t.effects.map((fx) => plan.params.get(fx.id) ?? []);
      this.jobs.set(`${track}:${plan.t0}`, { track, t0: plan.t0, frames: plan.frames, bpm: plan.bpm, playing: plan.playing, fxEvents, stage: 0 });
      this.sendRender(inst, { t0: plan.t0, frames: plan.frames, events, bpm: plan.bpm, playing: plan.playing });
    });
  }

  private sendRender(s: Session, r: { t0: number; frames: number; events: readonly DeviceEvent[]; bpm: number; playing: boolean; input?: Float32Array }): void {
    s.outstanding++;
    this.incCount++;
    const input = r.input ? (s.encoding === 'f32' ? r.input : undefined) : undefined;
    s.handle.send({ type: 'render', t0: r.t0, frames: r.frames, events: r.events, bpm: r.bpm, playing: r.playing, ...(r.input ? { input: input ?? encodeI16(r.input) } : {}) });
  }

  private onBlock(s: Session, m: Record<string, unknown>): void {
    s.outstanding = Math.max(0, s.outstanding - 1);
    s.lastReply = performance.now();
    this.incCount++;
    const t0 = Number(m.t0);
    const frames = Number(m.frames);
    const pcm = decodePcm(m.pcm, frames);
    if (!pcm) { this.stopDevice(s, 'malformed block'); return; }
    if (s.info.status === 'starved') s.info.status = 'streaming';
    const key = `${s.info.track}:${t0}`;
    const job = this.jobs.get(key);
    if (!job || job.stage !== s.info.slot) return; // stale (chain changed mid-flight)
    const track = this.project.tracks[job.track];
    const next = track ? this.sessionAt(job.track, job.stage + 1) : undefined;
    if (track && job.stage < track.effects.length && next && next.ready && next.info.status !== 'stopped') {
      job.stage++;
      this.sendRender(next, { t0, frames, events: job.fxEvents[job.stage - 1] ?? [], bpm: job.bpm, playing: job.playing, input: pcm });
      return;
    }
    this.jobs.delete(key);
    if (this.exportSink) { this.exportSink(job.track, t0, pcm); return; }
    const data = pcm.buffer.byteLength === pcm.byteLength ? pcm : pcm.slice();
    this.node?.port.postMessage({ t: 'blk', track: job.track, t0, data }, [data.buffer]);
  }

  private watchdog(now: number): void {
    for (const s of this.devices.values()) {
      if (!s.ready || s.info.status === 'stopped' || s.outstanding === 0) continue;
      const silentFor = now - s.lastReply;
      if (silentFor > WATCHDOG_MS) this.stopDevice(s, `no audio for ${Math.round(silentFor)} ms`);
      else if (silentFor > (this.horizonLock ?? this.horizonMs)) s.info.status = 'starved';
    }
    // Drop chain jobs that can never complete (older than the audible frame).
    for (const [k, j] of this.jobs) if (j.t0 + j.frames < this.audibleFrame - SAMPLE_RATE) this.jobs.delete(k);
  }

  private stopDevice(s: Session, reason: string): void {
    s.info.status = 'stopped';
    s.info.error = reason;
    console.warn(`[wubl] ${s.info.kind} on track ${s.info.track + 1} stopped: ${reason}`);
    this.pushGains();
    this.emit();
  }

  // ---------------------------------------------------------------- devices

  /** Make the mounted devices match the project's chains (mount new, close removed). */
  async syncDevices(): Promise<void> {
    const wanted = new Map<string, { ref: DeviceRef; track: number; slot: number }>();
    this.project.tracks.forEach((t, track) => {
      if (t.instrument) wanted.set(t.instrument.id, { ref: t.instrument, track, slot: 0 });
      t.effects.forEach((fx, i) => wanted.set(fx.id, { ref: fx, track, slot: i + 1 }));
    });
    for (const [id, s] of this.devices) {
      if (!wanted.has(id)) { s.handle.close(); this.devices.delete(id); }
    }
    for (const id of this.failed.keys()) if (!wanted.has(id)) this.failed.delete(id);
    const mounts: Promise<void>[] = [];
    for (const [id, w] of wanted) {
      const existing = this.devices.get(id);
      if (existing) { (existing.info as { track: number }).track = w.track; (existing.info as { slot: number }).slot = w.slot; continue; }
      mounts.push(this.mountDevice(w.ref, w.track, w.slot));
    }
    this.emit();
    if (mounts.length === 0) { this.pushGains(); return; }
    // Mounting frames (parse + compile) stalls the main thread; that is a load transient, not an underrun.
    this.node?.port.postMessage({ t: 'quiet', until: Number.MAX_SAFE_INTEGER });
    await Promise.all(mounts);
    await new Promise((r) => setTimeout(r, 600)); // let hello → configure → ready settle
    this.node?.port.postMessage({ t: 'quiet', until: this.audibleFrame + SAMPLE_RATE });
    this.pushGains();
  }

  /** Reload a stopped device in place. */
  async reload(instanceId: string): Promise<void> {
    this.failed.delete(instanceId);
    const s = this.devices.get(instanceId);
    if (s) { s.handle.close(); this.devices.delete(instanceId); }
    await this.syncDevices();
  }

  /** Devices resolved from napplet addresses this session (address → verified bytes). */
  private readonly resolved = new Map<string, Promise<ResolvedDevice>>();

  /** Resolve (once) and verify a device published as a napplet. */
  resolveAddress(address: string): Promise<ResolvedDevice> {
    let p = this.resolved.get(address);
    if (!p) {
      p = resolveDevice(address);
      this.resolved.set(address, p);
      p.catch(() => this.resolved.delete(address));
    }
    return p;
  }

  private async mountDevice(ref: DeviceRef, track: number, slot: number): Promise<void> {
    const info: DeviceInfo = { instanceId: ref.id, kind: ref.kind, track, slot, status: 'loading', hello: null };
    let source: { html: string; title: string; hash: string };
    let handle: DeviceHandle;
    try {
      const bundled = BUNDLED_DEVICES.find((d) => d.id === ref.kind);
      if (bundled) source = bundled;
      else if (isNappletAddress(ref.kind)) source = await this.resolveAddress(ref.kind);
      else throw new Error(`unknown device ${ref.kind}`);
      handle = await this.host.mount(ref.id, source.html, { title: source.title, hash: source.hash });
    } catch (e) {
      console.warn('[wubl] mount failed', e);
      this.failed.set(ref.id, { ...info, status: 'stopped', error: e instanceof Error ? e.message : String(e) });
      this.emit();
      return;
    }
    this.failed.delete(ref.id);
    const s: Session = { info, handle, encoding: 'f32', ready: false, outstanding: 0, lastReply: performance.now() };
    this.devices.set(ref.id, s);
    this.emit();
    handle.onClosed((reason) => { if (this.devices.get(ref.id) === s) this.stopDevice(s, `channel closed: ${reason}`); });
    handle.onMessage((payload) => this.onDeviceMessage(s, ref, payload));
    // A device that never says hello is stopped rather than left handshaking.
    setTimeout(() => { if (this.devices.get(ref.id) === s && !s.info.hello) this.stopDevice(s, 'no hello within 8 s'); }, 8000);
  }

  private onDeviceMessage(s: Session, ref: DeviceRef, payload: unknown): void {
    if (typeof payload !== 'object' || payload === null) return;
    const m = payload as Record<string, unknown>;
    switch (m.type) {
      case 'block': this.onBlock(s, m); return;
      case 'hello': {
        const hello = checkHello(m);
        if (typeof hello === 'string') { this.stopDevice(s, `bad hello: ${hello}`); return; }
        if ((hello.role === 'instrument') !== (s.info.slot === 0)) { this.stopDevice(s, `${hello.name} is an ${hello.role}, not allowed in this slot`); return; }
        const enc = negotiateEncoding(hello.encodings);
        if (!enc) { this.stopDevice(s, 'no common encoding'); return; }
        s.encoding = enc;
        s.info.hello = hello;
        s.handle.send({ type: 'configure', protocol: PROTOCOL_VERSION, sampleRate: SAMPLE_RATE, blockFrames: BLOCK, channels: 2, encoding: enc });
        this.emit();
        return;
      }
      case 'ready': {
        // The project's current values (not the mount-time snapshot) are applied before the first render.
        const cur = this.currentRef(ref.id) ?? ref;
        s.handle.send({ type: 'state.set', state: { params: cur.params, device: cur.state ?? null } });
        s.ready = true;
        this.readyWaiters.get(ref.id)?.();
        this.readyWaiters.delete(ref.id);
        s.info.status = 'streaming';
        s.lastReply = performance.now();
        this.pushGains();
        this.emit();
        return;
      }
      case 'param': {
        if (typeof m.id === 'string' && typeof m.value === 'number') this.onSurfaceParam?.(ref.id, m.id, m.value);
        return;
      }
      case 'fault': this.stopDevice(s, `device fault: ${String(m.message)}`); return;
    }
  }

  private readonly readyWaiters = new Map<string, () => void>();

  private currentRef(instanceId: string): DeviceRef | undefined {
    for (const t of this.project.tracks) {
      if (t.instrument?.id === instanceId) return t.instrument;
      const fx = t.effects.find((e) => e.id === instanceId);
      if (fx) return fx;
    }
    return undefined;
  }

  /**
   * Give every device a fresh processor (re-sent configure) with the project's current
   * parameters, so a render starts from the same state every time: same song, same bytes.
   */
  async freshDevices(timeoutMs = 4000): Promise<void> {
    const waits: Promise<void>[] = [];
    for (const s of this.devices.values()) {
      if (!s.info.hello || s.info.status === 'stopped') continue;
      s.ready = false;
      s.outstanding = 0;
      waits.push(new Promise<void>((resolve) => {
        this.readyWaiters.set(s.info.instanceId, resolve);
        setTimeout(resolve, timeoutMs);
      }));
      s.handle.send({ type: 'configure', protocol: PROTOCOL_VERSION, sampleRate: SAMPLE_RATE, blockFrames: BLOCK, channels: 2, encoding: s.encoding });
    }
    await Promise.all(waits);
  }

  /** Set by the store: a device surface changed a parameter. */
  onSurfaceParam: ((instanceId: string, id: string, value: number) => void) | null = null;

  deviceInfos(): DeviceInfo[] { return [...[...this.devices.values()].map((s) => s.info), ...this.failed.values()]; }
  deviceInfo(instanceId: string): DeviceInfo | undefined { return this.devices.get(instanceId)?.info ?? this.failed.get(instanceId); }
  frameOf(instanceId: string): HTMLIFrameElement | undefined { return this.devices.get(instanceId)?.handle.frame; }

  // ---------------------------------------------------------------- export

  /**
   * Render offline through the same devices and the same mixer math as
   * playback, as fast as the devices answer. Live playback stops meanwhile.
   * `sequence`: scene rows in order, each for `bars` bars. Each next scene is
   * queued during the previous scene's last bar, so the scheduler's own bar
   * quantisation places the change exactly on the bar line.
   */
  async exportWav(sequence: readonly { row: number; bars: number }[], tailSeconds = 2, onProgress?: (p: number) => void): Promise<Blob> {
    if (sequence.length === 0) throw new Error('nothing to export');
    this.scheduler.stop();
    this.scheduler.panic();
    const horizonBefore = this.horizonMs;
    this.exporting = true;
    this.jobs.clear();
    this.node?.port.postMessage({ t: 'quiet', until: Number.MAX_SAFE_INTEGER });
    await this.freshDevices();
    const project = this.project;
    const live = this.scheduler;
    const offline = new Scheduler(project, SAMPLE_RATE, BLOCK);
    const base = Math.ceil((live.frontier + SAMPLE_RATE * 10) / BLOCK) * BLOCK;
    offline.frontier = base;
    const framesPerBar = (SAMPLE_RATE * 60 * 4) / project.bpm;
    const starts: number[] = [];
    let bars = 0;
    for (const s of sequence) { starts.push(base + Math.round(bars * framesPerBar)); bars += s.bars; }
    const songEnd = base + Math.round(bars * framesPerBar);
    const total = songEnd - base + Math.round(tailSeconds * SAMPLE_RATE);
    const blocks = Math.ceil(total / BLOCK);
    const out = new Float32Array(blocks * BLOCK * 2);
    const gains = stripGains(project.tracks);
    const perBlock = project.tracks.filter((t, i) => t.instrument && this.isReady(i, 0)).length;
    let received = 0;
    let wav: Blob | undefined;
    this.exportSink = (track, t0, pcm) => {
      const idx = (t0 - base) / BLOCK;
      if (Number.isInteger(idx) && idx >= 0 && idx < blocks) mixInto(out, idx * BLOCK, pcm, 0, BLOCK, gains[track * 2]!, gains[track * 2 + 1]!);
      received++;
    };
    this.scheduler = offline;
    try {
      offline.panic();
      let next = 0;
      for (let b = 0; b < blocks; b++) {
        const f = offline.frontier;
        if (next === 0) { offline.launchScene(sequence[0]!.row); next = 1; }
        else if (next < sequence.length && f >= starts[next]! - framesPerBar / 2) { offline.launchScene(sequence[next]!.row); next++; }
        if (offline.playing && f >= songEnd) offline.stop();
        this.dispatch(offline.next());
        if (b % 32 === 0) onProgress?.(b / blocks);
        // Keep the devices' queues short: at most 32 blocks in flight per track.
        const deadline = performance.now() + 5000;
        while ((b + 1) * perBlock - received > 32 * Math.max(1, perBlock)) {
          if (performance.now() > deadline) throw new Error('a device stopped answering during export');
          await new Promise((r) => setTimeout(r, 0));
        }
      }
      const deadline = performance.now() + 10000;
      while (received < blocks * perBlock && performance.now() < deadline) await new Promise((r) => setTimeout(r, 5));
      // Encode while still quiet: it is a long main-thread task.
      const bytes = encodeWav(out.subarray(0, total * 2), SAMPLE_RATE, 's16');
      wav = new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/wav' });
    } finally {
      this.scheduler = live;
      this.exportSink = null;
      this.exporting = false;
      this.jobs.clear();
      // Resume a full lead ahead so the first live blocks are not already late.
      live.frontier = Math.max(live.frontier, Math.ceil((this.audibleFrame + this.leadFrames) / BLOCK) * BLOCK);
      this.node?.port.postMessage({ t: 'quiet', until: live.frontier + this.leadFrames + SAMPLE_RATE, reset: true });
      this.horizonMs = horizonBefore;
      this.lastStarveAt = performance.now();
    }
    onProgress?.(1);
    return wav!;
  }
}

function mergeEvents(a: readonly DeviceEvent[], b: readonly DeviceEvent[] | undefined): DeviceEvent[] {
  if (!b || b.length === 0) return a as DeviceEvent[];
  return [...a, ...b].sort((x, y) => x.t - y.t);
}

function encodeI16(pcm: Float32Array): string {
  const i16 = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) { const v = pcm[i]!; i16[i] = v >= 1 ? 32767 : v <= -1 ? -32768 : Math.round(v * 32767); }
  const bytes = new Uint8Array(i16.buffer);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
