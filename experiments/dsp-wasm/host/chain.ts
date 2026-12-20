/** Internal wubl experiment. Never accepts arbitrary module bytes, guest pointers or JavaScript. */
import { eventRank } from '../../../packages/engine/src/scheduler.ts';
import type { DeviceEvent } from '../../../packages/protocol/src/index.ts';
import { WASM_PARAM_IDS, WasmKernel, WasmKernelPool, type WasmDeviceKind, type PolyExpression as Expression, isPolyExpression as isExpression } from './kernel.ts';

export const FRAMES = 512;
export const MAX_EVENTS = 128;
export const MAX_LIVE_EVENTS = 32;
export type Modules = Record<WasmDeviceKind, WebAssembly.Module>;
export interface Stage { kind: WasmDeviceKind; params: readonly number[] }
export type Events = readonly (readonly DeviceEvent[])[];
export { isExpression, type Expression };
export type LiveEvent = { kind: 'data'; data: Expression } | { kind: 'on'; note: number; vel: number } | { kind: 'off'; note: number } | { kind: 'panic' };
interface Route { track: number; token: number }
export type DspCommand = Route & (
  | { t: 'dspOpen'; stages: readonly Stage[]; modules?: Modules }
  | { t: 'dspBlock'; t0: number; events: Events }
  | { t: 'dspLive'; event: LiveEvent }
  | { t: 'dspClose'; until?: number }
);
export type DspEvent = Route & (
  | { t: 'dspReady' }
  | { t: 'dspFault'; message: string }
  | { t: 'dspDone'; t0: number; ms: readonly (number | null)[] }
);

export function supported(events: Events): boolean {
  let total = 0;
  for (const list of events) {
    total += list.length;
    if (total > MAX_EVENTS) return false;
    for (const event of list) {
      if (!Number.isSafeInteger(event.t)) return false;
      switch (event.kind) {
        case 'on': case 'off': case 'panic': case 'param': break;
        case 'data': if (!isExpression(event.data)) return false; break;
        default: return false;
      }
    }
  }
  return true;
}

/** Preserve each stream's same-frame ordering. Only rank ties across streams. */
function scheduledFirst(scheduled: DeviceEvent | undefined, live: DeviceEvent | undefined): boolean {
  if (!live) return true;
  if (!scheduled) return false;
  return scheduled.t < live.t || (scheduled.t === live.t && eventRank(scheduled) <= eventRank(live));
}

/** One stateful DSP instance. Unsplit blocks are mixed straight from WASM memory. */
class Processor {
  private readonly core: WasmKernel;
  private readonly ids: readonly string[];
  private direct: Float32Array | undefined;
  private readonly split = new Float32Array(FRAMES * 2);
  constructor(stage: Stage, modules: Modules, rate: number, pool?: WasmKernelPool) {
    this.core = pool ? pool.acquire(stage.kind) : new WasmKernel(stage.kind, modules[stage.kind], rate);
    this.ids = WASM_PARAM_IDS[stage.kind];
    try {
      if (this.ids.length !== stage.params.length) throw Error('WASM patch size mismatch');
      for (let i = 0; i < this.ids.length; i++) this.core.param(i, stage.params[i]!);
      this.direct = this.core.output.subarray(0, FRAMES * 2);
    } catch (error) { this.core.close(); throw error; }
  }
  close() { this.direct = undefined; this.core.close(); }
  checkpoint(slot = 0) { this.core.checkpoint(slot); }
  restore(slot = 0) { this.core.restore(slot); }

  private apply(event: DeviceEvent) {
    switch (event.kind) {
      case 'param': {
        const id = this.ids.indexOf(event.id);
        if (id >= 0) this.core.param(id, event.value);
        break;
      }
      case 'data': {
        const d = event.data;
        if (!isExpression(d)) throw Error('Unsupported WASM data event');
        this.core.expression(d.note, d.bend, d.slide, d.pressure);
        break;
      }
      case 'on': this.core.noteOn(event.note, event.vel); break;
      case 'off': this.core.noteOff(event.note); break;
      case 'panic': this.core.panic(); break;
      default: throw Error('Unsupported WASM DSP event');
    }
  }

  private renderPart(input: Float32Array | undefined, begin: number, end: number) {
    const n = end - begin;
    if (input) {
      const target = this.core.input;
      if (n === FRAMES) target.set(input);
      else for (let i = 0; i < n * 2; i++) target[i] = input[2 * begin + i]!;
    }
    this.core.render(n);
    if (n !== FRAMES) {
      const output = this.core.output;
      for (let i = 0; i < n * 2; i++) this.split[2 * begin + i] = output[i]!;
    }
  }

  render(t0: number, events: readonly DeviceEvent[], input?: Float32Array, live?: readonly DeviceEvent[]): Float32Array {
    if (this.core.kind === 'fx-saturate' && input?.length !== FRAMES * 2) throw Error('Missing effect input');
    let cursor = 0, split = false, i = 0, j = 0;
    // Match native render_stage. Keep deliberate same-frame order (e.g. held-key
    // restoration before release) within each stream. Only rank ties between streams.
    while (i < events.length || j < (live?.length ?? 0)) {
      const scheduled = events[i], extra = live?.[j];
      if (extra && this.core.kind !== 'poly' && extra.kind !== 'panic') { j++; continue; }
      const takePlan = scheduledFirst(scheduled, extra);
      const event = takePlan ? events[i++]! : live![j++]!;
      if (event.t >= t0 + FRAMES && !takePlan) continue; // next block owns a boundary release
      const at = Math.min(FRAMES, Math.max(cursor, event.t - t0));
      if (at > cursor) {
        this.renderPart(input, cursor, at);
        if (at < FRAMES) split = true;
      }
      cursor = at;
      this.apply(event);
    }
    if (cursor < FRAMES) this.renderPart(input, cursor, FRAMES);
    return split ? this.split : this.direct!;
  }
}

/** A chain stays on one lane. Its kernels share no mutable memory or import capabilities. */
export class WasmChain {
  private readonly processors: Processor[];
  readonly ms: (number | null)[];
  private closed = false;
  constructor(stages: readonly Stage[], modules: Modules, rate: number, pool?: WasmKernelPool) {
    if (!stages.length || stages.length > 9 || stages.some((s, i) => s.kind !== 'fx-saturate' && (i !== 0 || s.kind !== 'poly'))) {
      throw Error('Unsupported WASM chain');
    }
    this.processors = [];
    try { for (const stage of stages) this.processors.push(new Processor(stage, modules, rate, pool)); }
    catch (error) { this.close(); throw error; }
    this.ms = stages.map(() => null);
  }
  close() { if (!this.closed) { this.closed = true; for (const p of this.processors) p.close(); this.processors.length = 0; } }
  private ensureOpen() { if (this.closed) throw Error('WASM chain is closed'); }
  checkpoint(slot = 0) { this.ensureOpen(); for (const p of this.processors) p.checkpoint(slot); }
  restore(slot = 0) { this.ensureOpen(); for (const p of this.processors) p.restore(slot); }

  /** The returned view is borrowed until the next render or close on this instance. */
  render(t0: number, events: Events, input?: Float32Array, live?: readonly DeviceEvent[]): Float32Array {
    this.ensureOpen();
    if ((live?.length ?? 0) > MAX_LIVE_EVENTS || events.length !== this.processors.length || !supported(events)) throw Error('Invalid WASM event batch');
    let pcm = input;
    for (let i = 0; i < this.processors.length; i++) {
      // AudioWorkletGlobalScope has no high-resolution wall clock on several engines.
      const start = globalThis.performance?.now();
      pcm = this.processors[i]!.render(t0, events[i]!, pcm, live);
      if (start !== undefined) this.ms[i] = performance.now() - start;
    }
    for (let i = 0; i < pcm!.length; i++) if (!Number.isFinite(pcm![i])) throw Error('Non-finite WASM output');
    return pcm!;
  }
}
