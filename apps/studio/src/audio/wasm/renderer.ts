import { FRAMES, isExpression, supported, type DspCommand, type DspEvent, type Events, type LiveEvent, type Modules, type Stage } from '../../../../../experiments/dsp-wasm/host/chain.ts';
import { WASM_PARAM_IDS, type WasmDeviceKind } from '../../../../../experiments/dsp-wasm/host/kernel.ts';
import type { DeviceEvent } from '@wubl/protocol';
import { PolyVoices, type VoiceCheckpoint } from './poly-voices.ts';

export type Mode = 'pool' | 'sync';
interface Audio {
  readonly native: boolean;
  send(m: DspCommand): void;
  mixerPort(): MessagePort;
}
interface Patch {
  readonly params: Readonly<Record<string, number>>;
  readonly voices?: VoiceCheckpoint;
}

/** Keep the mounted UI and the compatibility path in sync without rendering the same DSP twice. */
export class Projection {
  private voices?: PolyVoices;
  private saved?: Patch;
  projected = false;
  constructor(readonly id: string, readonly kind: WasmDeviceKind, readonly params: Record<string, number>) {
    if (kind === 'poly') this.voices = new PolyVoices(params);
  }

  // Most blocks have no control changes. Reuse an immutable snapshot until a note or parameter changes.
  checkpoint(): Patch { return this.saved ??= { params: { ...this.params }, voices: this.voices?.checkpoint() }; }

  rewind(patch: Patch) {
    Object.assign(this.params, patch.params);
    if (this.kind === 'poly') this.voices = new PolyVoices(this.params, patch.voices);
    this.saved = patch;
  }

  /** A preset or a bypassed edit replaces parameters, while held notes must survive a handoff. */
  configure(params: Record<string, number>) {
    Object.assign(this.params, params);
    this.voices?.configure(this.params);
    this.saved = undefined;
  }

  remember(event: LiveEvent | DeviceEvent, at = 't' in event ? event.t : 0) {
    this.saved = undefined;
    this.voices?.remember(event, at);
    if (event.kind === 'param' && Object.hasOwn(this.params, event.id)) this.params[event.id] = event.value;
  }

  restarted(t0: number) {
    this.voices?.restart(t0);
    this.saved = undefined;
  }

  updateVoices(voices: PolyVoices) {
    this.voices = voices;
    this.saved = undefined;
  }

  resume(t0: number, events: readonly DeviceEvent[]): DeviceEvent[] {
    const result: DeviceEvent[] = [{ t: t0, kind: 'panic' }];
    for (const [id, value] of Object.entries(this.params)) result.push({ kind: 'param', id, value, t: t0 });
    this.voices?.resume(t0, result);
    return result.concat(events);
  }
}
export type Done = (ms: readonly (number | null)[], pcm?: Float32Array, error?: string) => void;

interface RenderRequest {
  track: number;
  modules: Projection[];
  t0: number;
  events: Events;
  direct: boolean;
  input?: Float32Array;
  openPcm?: () => number | undefined;
}

interface Lane { worker: Worker; port: MessagePort; count: number; progressed: boolean; heardAt: number }
interface Route {
  track: number;
  token: number;
  modules: Projection[];
  opened: number;
  ready: boolean;
  started?: boolean;
  confirmed?: boolean;
  lane?: Lane;
  retiring?: boolean;
  end?: number;
  pending: Map<number, { done: Done; at: number; before: Patch[]; scheduled: readonly DeviceEvent[] }>;
  committedAt?: number;
  committed?: readonly DeviceEvent[];
}

function hasKeyChange(events: readonly DeviceEvent[], note: number, from: number): boolean {
  for (const event of events) {
    if (event.t < from) continue;
    if (event.kind === 'panic' || ((event.kind === 'on' || event.kind === 'off') && event.note === note) ||
        (event.kind === 'data' && isExpression(event.data) && event.data.note === note)) return true;
  }
  return false;
}

// A sync receipt marks the start of playback and can arrive behind the callback.
// Fence any conflicting key whose order relative to that playback is uncertain.
function overlapsScheduledKey(route: Route, note: number, frame: number): boolean {
  const { committedAt, committed } = route;
  if (committedAt !== undefined && committed && frame < committedAt + FRAMES &&
      hasKeyChange(committed, note, Math.max(committedAt + 1, frame))) return true;
  for (const [t0, job] of route.pending) {
    if (t0 + FRAMES > frame && hasKeyChange(job.scheduled, note, frame)) return true;
  }
  return false;
}

async function compile(url: URL) {
  const response = await fetch(url);
  if (!response.ok) throw Error('Missing built-in WASM DSP asset');
  return WebAssembly.compile(await response.arrayBuffer());
}

/** One owner for route identity, bounded queues, watchdog and the fall back to the mounted frame. */
export class DspRenderer {
  private compiled?: Modules;
  private nextToken = 0;
  private frame = 0;
  private lastTick = -Infinity;
  // A scheduled attack, retrigger, expression or release must reach the mixer
  // before a later key event on the same instrument and pitch can bypass it.
  private readonly scheduledKeys = new Map<string, number>();
  private retiring = new Set<Route>();
  private lanes: Lane[] = [];
  private routes = new Map<number, Route>();
  private keys = new Map<string, Route>();
  private unavailable = new Set<string>();
  private starting = true;
  private limit = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 2) - 1));
  failures = 0;
  completions = 0;
  lastError = '';
  constructor(readonly mode: Mode, private audio: Audio, private sampleRate: number) {}

  async prepare() {
    try {
      if (this.mode === 'pool' || !this.audio.native) {
        const [poly, saturate] = await Promise.all([
          compile(new URL('../../../../../experiments/dsp-wasm/wasm/poly.wasm', import.meta.url)),
          compile(new URL('../../../../../experiments/dsp-wasm/wasm/fx-saturate.wasm', import.meta.url)),
        ]);
        this.compiled = { poly, 'fx-saturate': saturate };
      }
      this.starting = false;
    } catch (e) { this.error(String(e)); }
  }
  get active() { return this.routes.size; }
  get workers() { return this.lanes.length; }

  private error(reason: string) {
    this.lastError = reason;
    this.failures++;
    console.warn('[wubl] experimental DSP fell back to the device frame', reason);
  }
  private lane() {
    const idle = this.lanes.find(l => l.count === 0);
    if (idle) return idle;
    if (this.lanes.length >= this.limit) return this.lanes.reduce((a, b) => a.count <= b.count ? a : b);
    const worker = new Worker(new URL('./pool.worker.ts', import.meta.url), { type: 'module', name: `wubl-dsp-${this.lanes.length}` });
    const { port1, port2 } = new MessageChannel();
    const lane = { worker, port: port1, count: 0, progressed: false, heardAt: performance.now() };
    const stop = () => this.stopLane(lane, 'DSP worker failed');
    worker.onerror = worker.onmessageerror = port1.onmessageerror = stop;
    port1.addEventListener('close', () => {
      if (this.lanes.includes(lane)) this.stopLane(lane, 'DSP worker port closed');
    });
    port1.onmessage = e => this.receive(e.data);
    try {
      const mixer = this.audio.mixerPort();
      worker.postMessage({ modules: this.compiled, sampleRate: this.sampleRate, control: port2, mixer, transfer: !this.audio.native }, [port2, mixer]);
      this.lanes.push(lane);
      return lane;
    } catch (e) { port1.close(); worker.terminate(); throw e; }
  }

  private stopLane(lane: Lane, reason: string) {
    if (!this.lanes.includes(lane)) return;
    lane.worker.terminate();
    lane.port.close();
    this.lanes = this.lanes.filter(l => l !== lane);
    for (const route of this.routes.values()) if (route.lane === lane) this.close(route, reason);
  }

  private open(track: number, modules: Projection[]): Route {
    const token = ++this.nextToken;
    const stages: Stage[] = modules.map(({ kind, params }) => ({ kind, params: WASM_PARAM_IDS[kind].map(id => params[id]!) }));
    const lane = this.mode === 'pool' ? this.lane() : undefined;
    const route: Route = { track, token, modules, opened: performance.now(), ready: false, pending: new Map(), lane };
    for (const m of modules) this.keys.set(m.id, route);
    this.routes.set(token, route);
    if (lane) {
      lane.count++;
      lane.port.postMessage({ type: 'configure', token, track, stages });
    } else this.audio.send({ t: 'dspOpen', token, track, stages, ...(this.compiled ? { modules: this.compiled } : {}) });
    return route;
  }

  /** Revoke the old owner before accepting blocks for a different chain. */
  private compatible(track: number, modules: Projection[]) {
    if (!modules.length || modules.some(m => this.unavailable.has(m.id))) return false;
    for (const m of modules) {
      const owner = this.keys.get(m.id);
      if (!owner) continue;
      if (owner.retiring) return false;
      if (track !== owner.track || modules.length !== owner.modules.length || modules.some((p, i) => p !== owner.modules[i])) {
        this.retire(owner);
        return false;
      }
    }
    return true;
  }

  private retireForFallback(route: Route | undefined): false {
    if (route) this.retire(route);
    return false;
  }

  /** False means the caller must render this block in the sandbox. Never accept half a request. */
  render({track, modules, t0, events, direct, input, openPcm}: RenderRequest, done: Done) {
    if (this.starting || this.mode === 'sync' && !direct || !this.compatible(track, modules)) return false;
    const key = modules[0]!.id;
    const existing = this.keys.get(key);
    if (!supported(events)) return this.retireForFallback(existing);
    try {
      const resumed = !existing?.started;
      if (resumed) {
        events = modules.map((m, i) => m.resume(t0, events[i]!));
        if (!supported(events)) return this.retireForFallback(existing);
      }
      const route = existing ?? this.open(track, modules);
      // The worker and worklet consume configure and render on the same ordered port.
      // Queue the first block behind setup. Sending it through the frame instead can
      // retire a newly running chain when its earlier insert reaches the host later.
      // The native mixer prepares on a separate thread and acknowledges installation.
      if (!route.ready && this.mode === 'sync' && this.audio.native) return false;
      if (route.pending.size >= 32 || route.pending.has(t0)) throw Error('DSP queue full or duplicate block');
      if (route.lane) {
        // Input can also be the shell's retained dry signal. The extra copy is necessary only on that path.
        const pcmToken = openPcm?.();
        route.lane.port.postMessage({ type: 'render', token: route.token, track, t0, frames: FRAMES, events,
          direct: direct && pcmToken !== undefined, pcmToken, input });
      } else this.audio.send({ t: 'dspBlock', token: route.token, track, t0, events });
      route.pending.set(t0, { done, at: performance.now(), before: modules.map(m => m.checkpoint()), scheduled: events[0]! });
      if (resumed) {
        route.started = true;
        for (const module of modules) module.restarted(t0);
      }
      route.end = t0 + FRAMES;
      return true;
    } catch (e) {
      const active = this.keys.get(key);
      if (active) this.close(active, String(e));
      else { this.unavailable.add(key); this.error(String(e)); }
      return false;
    }
  }

  live(track: number, id: string, event: Exclude<LiveEvent, { kind:'panic' }>, frontier: number): boolean {
    if (this.mode !== 'sync') return false;
    const note = event.kind === 'data' ? event.data.note : event.note;
    const key = id + ':' + note;
    const route = this.keys.get(id);
    if (!route || route.track !== track || route.modules[0]?.id !== id || route.retiring ||
        !route.confirmed || !route.pending.size || this.scheduledKeys.has(key) || overlapsScheduledKey(route, note, this.frame)) {
      this.scheduledKeys.set(key, Math.max(this.frame, frontier) + FRAMES);
      return false;
    }
    this.audio.send({ t: 'dspLive', token: route.token, track, event });
    // A live key reaches the callback ahead of the scheduled frontier. A subsequent fault must
    // retain it even when the first still-playable plan predates the key press.
    let voices: PolyVoices | undefined;
    const instrument = route.modules[0]!;
    for (const [t0, job] of route.pending) {
      if (t0 < this.frame) continue;
      const before = job.before[0]!;
      if (!voices) {
        voices = new PolyVoices(before.params, before.voices);
        voices.remember(event, this.frame);
      }
      job.before[0] = { params: before.params, voices: voices.checkpoint() };
      // Frontier state includes future events. Replay scheduled note changes above the
      // earlier key press so a later off, retrigger or panic still wins during recovery.
      for (const change of job.scheduled) voices.remember(change, change.t);
    }
    if (voices) instrument.updateVoices(voices);
    else instrument.remember(event, this.frame);
    return true;
  }

  receive(event: DspEvent & { pcm?: Float32Array }) {
    const route = this.routes.get(event.token);
    if (route?.track !== event.track) return;
    if (route.lane) route.lane.progressed = true;
    if (event.t === 'dspReady') { route.ready = true; return; }
    if (event.t === 'dspFault') { this.close(route, event.message); return; }
    const job = route.pending.get(event.t0);
    if (!job) return;
    if (event.ms.length !== route.modules.length || event.pcm && event.pcm.length !== FRAMES * 2) {
      this.close(route, 'Invalid WASM block reply'); return;
    }
    route.pending.delete(event.t0);
    route.confirmed = true;
    if (this.mode === 'sync' && event.t0 > (route.committedAt ?? -1)) {
      route.committedAt = event.t0;
      route.committed = job.scheduled;
    }
    this.completions++;
    job.done(event.ms, event.pcm);
    if (route.retiring) this.finish(route);
  }

  watch(now: number) {
    for (const r of this.routes.values()) {
      const oldest = r.pending.values().next().value;
      if (r.ready ? !oldest || now - oldest.at < 750 : now - r.opened < 2500) continue;
      if (r.lane) this.stopLane(r.lane, 'DSP worker unresponsive');
      else this.close(r, 'DSP callback unresponsive');
    }
  }

  private close(route: Route, reason?: string) {
    this.routes.delete(route.token);
    this.retiring.delete(route);
    for (const m of route.modules) this.keys.delete(m.id);
    if (reason) { this.unavailable.add(route.modules[0]!.id); this.error(reason); }
    if (route.lane) {
      route.lane.count--;
      route.lane.port.postMessage({ type: 'close', token: route.token, track: route.track });
      // A terminated Worker need not fire onerror. Never recycle its unresponsive port.
      if (reason && !route.lane.count && this.lanes.includes(route.lane)) this.stopLane(route.lane, reason);
    } else this.audio.send({ t: 'dspClose', token: route.token, track: route.track });
    if (reason && !route.retiring) {
      // Only a fault replays queued work. The projection has already seen future automation and
      // note-offs. Roll back to the first replayable block before invoking any fallback callbacks.
      for (const [t0, job] of route.pending) {
        if (t0 < this.frame) continue;
        route.modules.forEach((m, i) => m.rewind(job.before[i]!));
        break;
      }
    }
    // Once the successor has taken over, submitting an old block to it would
    // run the new chain in reverse. Report lost work without touching its state.
    const fault = reason && route.retiring ? 'retired' : reason ?? 'cancelled';
    for (const job of route.pending.values()) job.done([], undefined, fault);
    route.pending.clear();
  }

  /** A planned transition to framed DSP can drain committed work. A revocation cannot. */
  private retire(route: Route) {
    if (route.retiring) return;
    route.retiring = true;
    // Stop synchronous callbacks at the first uncommitted frame, even when the close
    // acknowledgement is delayed by rendering work on the page.
    if (!route.lane && route.end !== undefined) {
      this.audio.send({ t: 'dspClose', token: route.token, track: route.track, until: route.end });
    }
    this.retiring.add(route);
    this.finish(route);
  }

  private finish(route: Route) {
    if (route.pending.size || !this.retiring.has(route)) return;
    if (this.mode === 'sync' && route.end !== undefined && route.end > this.frame) return;
    this.close(route);
  }

  advance(frame: number) {
    const regular = frame - this.frame <= 2 * FRAMES;
    this.frame = frame;
    if (this.scheduledKeys.size) for (const [key, until] of this.scheduledKeys) {
      if (frame >= until) this.scheduledKeys.delete(key);
    }
    if (this.retiring.size) for (const route of this.retiring) this.finish(route);
    if (this.mode === 'pool') this.checkLanes(frame, regular);
  }

  private checkLanes(frame: number, regular: boolean) {
    const now = performance.now();
    const timeout = FRAMES * 1750 / this.sampleRate;
    // A delayed clock can drain several ticks before a pending worker reply gets dispatched.
    // Count progress on the whole lane before considering fallback for any of its chains.
    const delayed = !regular || now - this.lastTick > timeout;
    this.lastTick = now;
    for (const lane of this.lanes) {
      if (lane.progressed || delayed) lane.heardAt = now;
      lane.progressed = false;
    }
    if (delayed) return;
    for (const route of this.routes.values()) {
      if (!route.ready || !route.lane || route.pending.size < 2 || now - route.lane.heardAt < timeout) continue;
      const oldest = route.pending.entries().next().value;
      if (oldest && oldest[0] <= frame + FRAMES && now - oldest[1].at >= timeout) {
        this.stopLane(route.lane, 'DSP worker missed the fallback deadline');
      }
    }
  }

  suspend(id: string) {
    const route = this.keys.get(id);
    if (route) this.retire(route);
  }

  release(id: string) {
    this.unavailable.delete(id);
    const route = this.keys.get(id);
    if (route) this.close(route);
  }

  cancel() {
    for (const route of this.routes.values()) this.close(route);
  }
}
