import captureUrl from '@wubl/worklet/capture?worker&url';

import type { OutputInfo, SoundDevices } from './output.ts';
import { connectMixer } from './worklet.ts';

export const SAMPLE_RATE = 48000;
export const BLOCK = 512;
export const MAX_LISTEN_SECONDS = 12;

export type Command =
  | { t: 'pcmOpen'; track: number; token: number; t0?: number }
  | { t: 'pcmClose'; track: number; token: number; until?: number }
  /** `direct`: per ring, 1 = the mixer sums it with its gains, 0 = metered only (the shell summed it elsewhere). */
  | { t: 'gains'; gains: Float32Array; master: number; direct?: ArrayLike<number>; at?: number; preserveRouting?: true }
  | { t: 'expectTracks'; mask: number[]; at?: number }
  | { t: 'quiet'; until: number; reset?: boolean }
  | { t: 'click'; at: number; accent: boolean }
  | { t: 'blk'; track: number; t0: number; data: Float32Array }
  | { t: 'flush' }
  | { t: 'horizon'; ms: number | null }
  | { t: 'horizonBoost'; ms: number }
  | { t: 'horizonTrim'; ms: number; at: number }
  /** Audio-clocked stereo; track null is the final mix. Blocks start at or after frame. */
  | { t: 'listen'; id: number; track: number | null; frame: number; blocks: number; tailFrames?: number };

export type AudioEvent =
  | { t: 'pcmReady'; track: number; token: number }
  | { t: 'listen'; id: number; frame: number; data: Float32Array; raw?: boolean; missingFrames?: number }
  | { t: 'clock'; frame: number; target?: number; restart?: number; horizon?: number; delay?: number }
  | { t: 'meters'; frame: number; peaks: number[]; master: [number, number]; starved: number[]; dropped?: number; late?: number; callbacks?: number; callbackRate?: number; overBudgetCallbacks?: number; maxBudgetShare?: number; maxMicros?: number; buffer?: number; margin?: number; onset?: number }
  | { t: 'midi'; frame: number; note: number; velocity: number }
  | { t: 'ports'; count: number }
  | { t: 'inputError'; message: string }
  /** Desktop: the engine failed and is starting again (its clock carries on from `frame` once `restarted`). */
  | { t: 'restarting'; message: string }
  | { t: 'restarted'; message: string; driver: string; frame: number }
  /** Where the sound goes, whenever that changes. */
  | { t: 'output'; output: OutputInfo }
  | { t: 'error'; message: string };

type Capture = (data: Float32Array, peak: number) => void;
type Listener = (event: AudioEvent) => void;
interface Bridge {
  readonly sinkWorker?: boolean;
  readonly runtimeWorker?: boolean;
  /** Temporarily hand Push ports to Web MIDI, leaving other keyboards on the audio clock. */
  reservePush?(on: boolean): Promise<void>;
  start(receive: (event: AudioEvent | { t: 'live'; data: Float32Array; peak: number }) => void, output?: string | null): Promise<string>;
  send(command: Command): void;
  input(arm: boolean, device?: string | null): Promise<void>;
  /** The sound devices, and choosing the output. Older desktop builds have neither. */
  devices?(): Promise<SoundDevices>;
  output?(device: string | null): Promise<void>;
  unmute?(): Promise<void>;
  /** Start the engine again now (RETRY). Older desktop builds have none. */
  restart?(): Promise<boolean>;
}
declare global {
  interface Window { wublAudio?: Bridge }
}

export function audioBackend() {
  return window.wublAudio ? new DesktopAudio(window.wublAudio) : new WebAudio();
}

class WebAudio {
  readonly native = false;
  readonly driver = 'AudioWorklet';
  readonly ctx = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: 'interactive' });
  private node?: AudioWorkletNode;
  private stream?: MediaStream;
  private capture?: AudioWorkletNode;
  private nodes: AudioNode[] = [];
  private captureLoaded = false;
  private captureId = 0;

  get running() { return !!this.node && this.ctx.state === 'running'; }
  get latency() { return this.ctx.outputLatency || this.ctx.baseLatency || 0; }
  position() { return Math.max(0, Math.round((this.ctx.currentTime - (this.ctx.outputLatency || 0)) * SAMPLE_RATE)); }

  async start(receive: Listener) {
    try {
      let expiredThrough = -1;
      this.node = await connectMixer(this.ctx, event => {
        if (event.t === 'error') this.node = undefined;
        if (event.t === 'clock') {
          // A paused renderer can receive seconds of ordered clocks before a
          // guest gets to reply. Beyond the live job retention window, let the
          // planner resume at the latest full block on the worklet's own clock.
          const now = this.ctx.currentTime * SAMPLE_RATE;
          if (now - event.frame > SAMPLE_RATE) expiredThrough = now - BLOCK;
          if (event.frame <= expiredThrough) return;
        }
        receive(event);
      });
    } catch (error) {
      receive({ t: 'error', message: String(error) });
      return;
    }
    this.say = output => receive({ t: 'output', output });
    await this.setOutput(this.output);
    // The chosen output was unplugged or is back; and a device change can leave the context stopped.
    navigator.mediaDevices?.addEventListener?.('devicechange', () => {
      void this.setOutput(this.output);
      if (this.woken && !this.running) void this.ctx.resume().catch(() => {});
    });
  }

  private say: (o: OutputInfo) => void = () => {};
  private woken = false;
  /** The chosen output (a deviceId), or null for the default. */
  output: string | null = null;
  /** AudioContext.setSinkId: Chromium has it. */
  readonly pickOutput = 'setSinkId' in AudioContext.prototype;

  async devices(): Promise<SoundDevices> {
    const all = await navigator.mediaDevices.enumerateDevices();
    const of = (kind: MediaDeviceKind, word: string) => all.filter((d) => d.kind === kind && d.deviceId && d.deviceId !== 'default').map((d, i) => ({ id: d.deviceId, name: d.label || `${word} ${i + 1}` }));
    return { outputs: of('audiooutput', 'Output'), inputs: of('audioinput', 'Input') };
  }

  async setOutput(id: string | null): Promise<void> {
    this.output = id;
    const ctx = this.ctx as AudioContext & { setSinkId?(id: string): Promise<void>; sinkId?: string };
    let missing = false;
    const name = id ? (await this.devices().catch(() => null))?.outputs.find((d) => d.id === id)?.name : undefined;
    const sink = id && name ? id : '';
    try { if (ctx.setSinkId && (ctx.sinkId ?? '') !== sink) await ctx.setSinkId(sink); } catch { missing = true; }
    if (id && !name) missing = true;
    if (missing) await ctx.setSinkId?.('').catch(() => {});
    this.say({ id: missing ? '' : sink, name: missing || !name ? 'System default' : name, missing });
  }

  mixerPort() {
    if (!this.node) throw Error('Mixer not ready');
    const { port1, port2 } = new MessageChannel();
    this.node.port.postMessage({ t: 'mixerPort', port: port1 }, [port1]);
    return port2;
  }
  async resume() { if (!this.running) await this.ctx.resume(); this.woken = true; }
  send(m: Command) {
    if (m.t !== 'horizon' && m.t !== 'horizonBoost' && m.t !== 'horizonTrim') this.node?.port.postMessage(m, m.t === 'blk' ? [m.data.buffer] : []);
  }

  /** Whether the input can be picked (an older desktop build: the system default only). */
  readonly pickInput = true;
  /** Whether the input can be heard through the outputs while armed. */
  readonly canMonitor = true;
  private monitorGain?: GainNode;
  private monitorOn = false;

  /** Arm the input (`device`: a deviceId from enumerateDevices, or the default). */
  async arm(receive: Capture, device?: string | null) {
    const id = ++this.captureId;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, ...(device ? { deviceId: { exact: device } } : {}) } });
    // A grant can arrive after disarm or even after the next device opened.
    if (id !== this.captureId) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    this.stream = stream;
    try {
      if (!this.captureLoaded) { await this.ctx.audioWorklet.addModule(captureUrl); this.captureLoaded = true; }
      if (id !== this.captureId) return;
      const src = this.ctx.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(this.ctx, 'wubl-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      const mute = this.ctx.createGain();
      mute.gain.value = 0;
      src.connect(node); node.connect(mute); mute.connect(this.ctx.destination);
      // Monitoring: the input straight to the outputs (headphones advised), off unless asked for.
      const mon = this.ctx.createGain();
      mon.gain.value = this.monitorOn ? 1 : 0;
      src.connect(mon); mon.connect(this.ctx.destination);
      this.monitorGain = mon;
      this.capture = node;
      this.nodes = [src, node, mute, mon];
      node.port.onmessage = e => { if (e.data?.t === 'live') receive(e.data.data, e.data.peak); };
    } catch (e) {
      if (id === this.captureId) this.disarm();
      throw e;
    }
  }

  /** Hear the input through the outputs (or not). */
  monitor(on: boolean) {
    this.monitorOn = on;
    if (this.monitorGain) this.monitorGain.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.01);
  }

  disarm() {
    this.captureId++;
    if (this.capture) {
      this.capture.port.onmessage = null;
      this.capture.port.postMessage({ t: 'stop' });
    }
    this.capture = undefined;
    this.monitorGain = undefined;
    for (const n of this.nodes) n.disconnect();
    this.nodes = [];
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = undefined;
  }
}

class DesktopAudio {
  readonly native = true;
  readonly ctx = null;
  driver = 'starting';
  running = false;
  latency = 0;
  diagnostics?: Extract<AudioEvent, {t: 'meters'}>;
  private frame = 0;
  private last = 0;
  private capture?: Capture;
  private captureId = 0;
  constructor(private readonly bridge: Bridge) {}

  async start(receive: Listener) {
    this.driver = await this.bridge.start(m => {
      if (m.t === 'live') { this.capture?.(m.data, m.peak); return; }
      if (m.t === 'meters') this.diagnostics = m;
      if (m.t === 'error' || m.t === 'restarting') this.running = false;
      if (m.t === 'restarted') { this.running = true; this.driver = m.driver; this.frame = m.frame; this.last = performance.now(); }
      if (m.t === 'clock') {
        this.last = performance.now();
        this.frame = m.frame;
        this.latency = (m.delay ?? 0) / SAMPLE_RATE;
      }
      receive(m);
    }, this.output);
    this.running = true;
  }

  // Interpolation smooths the playhead. Only the native clock requests renders.
  position() {
    const delta = this.running ? Math.min(BLOCK, Math.round((performance.now() - this.last) * SAMPLE_RATE / 1000)) : 0;
    return Math.max(0, this.frame + delta - Math.round(this.latency * SAMPLE_RATE));
  }
  mixerPort() {
    const { port1, port2 } = new MessageChannel();
    window.postMessage({ type: 'wubl.mixer.attach' }, window.location.origin, [port1]);
    return port2;
  }
  async resume() {}
  /** Start the engine again in place (no reload): false when this build cannot. */
  async restart(): Promise<boolean> { return (await this.bridge.restart?.()) ?? false; }
  send(m: Command) { this.bridge.send(m); }
  /** The chosen output (an id from devices()), or null for the system default. */
  output: string | null = null;
  async unmute(): Promise<void> { await this.bridge.unmute?.(); }
  get pickInput() { return !!this.bridge.devices; }
  get pickOutput() { return !!this.bridge.output; }
  async devices(): Promise<SoundDevices> { return (await this.bridge.devices?.()) ?? { outputs: [], inputs: [] }; }
  async setOutput(id: string | null): Promise<void> { this.output = id; await this.bridge.output?.(id); }
  readonly canMonitor = false;
  async arm(receive: Capture, device?: string | null) {
    const id = ++this.captureId;
    await this.bridge.input(true, device ?? null);
    if (id === this.captureId) this.capture = receive;
  }
  monitor(_on: boolean) {}
  disarm() {
    this.captureId++;
    this.capture = undefined;
    void this.bridge.input(false).catch(error => console.warn('Could not disarm audio input', error));
  }
}
