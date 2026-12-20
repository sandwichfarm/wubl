import { eventRank } from '../../../packages/engine/src/scheduler.ts';
import type { DeviceEvent } from '../../../packages/protocol/src/index.ts';
import { WasmKernelPool } from './kernel.ts';
import { FRAMES, MAX_LIVE_EVENTS, WasmChain, type DspCommand, type DspEvent } from './chain.ts';

type Plan = Extract<DspCommand, { t: 'dspBlock' }>;
interface Active {
  track: number;
  token: number;
  from: number;
  until: number;
  chain: WasmChain;
  queue: Plan[];
  current?: Plan;
  readonly empty: Plan['events'];
  rendered: number;
  replay: boolean;
  live: DeviceEvent[];
  /** One contiguous scheduled block may be rendered early, but never played early. */
  forecastPlan?: Plan;
  forecastFailure?: string;
  /** Borrowed from the last render until promotion or invalidation. */
  forecastPcm?: Float32Array;
  readonly forecastLive: DeviceEvent[];
}
const slot = (t0: number) => (t0 / FRAMES) % 2;

/** Prototype C. Only the scheduler sends plans, never a sandbox or device surface. */
export class SynchronousDsp {
  private readonly active = new Map<number, Active>();
  private pool?: WasmKernelPool;
  // Rapid A→B→C edits can leave several disjoint ranges in the current horizon.
  // The shared pool bounds this set plus active chains to 128 Poly instances.
  private readonly draining = new Set<Active>();
  constructor(private rate: number, private reply: (event: DspEvent) => void,
    private mix: (track: number, token: number, t0: number, pcm: Float32Array) => void,
    private accepted?: (track: number, token: number, t0: number) => void) {}

  clear() {
    for (const state of this.active.values()) state.chain.close();
    for (const state of this.draining.values()) state.chain.close();
    this.active.clear(); this.draining.clear();
  }
  private route(track: number, token: number) {
    const active = this.active.get(track);
    if (active?.token === token) return active;
    for (const old of this.draining) if (old.track === track && old.token === token) return old;
    return undefined;
  }
  private remove(track: number, token: number) {
    const state = this.route(track, token);
    if (state) this.release(state);
  }
  private release(state: Active) {
    state.chain.close();
    if (!this.draining.delete(state)) this.active.delete(state.track);
  }
  private fault(track: number, token: number, error: unknown) {
    this.remove(track, token);
    this.reply({ t: 'dspFault', track, token, message: String(error) });
  }
  command(message: DspCommand, frame: number) {
    const { track, token } = message;
    if (!Number.isSafeInteger(track) || track < 0 || track >= 64 || !Number.isSafeInteger(token) || token <= 0) return;
    try {
      if (message.t === 'dspOpen') {
        if (!this.route(track, token)) this.open(message, frame);
        return;
      }
      const state = this.route(track, token);
      if (!state) return;
      switch (message.t) {
        case 'dspClose': this.close(state, message, frame); break;
        case 'dspBlock':
          if (message.t0 < state.from || message.t0 >= state.until) return;
          this.enqueuePlan(state, message, frame);
          this.accepted?.(track, token, message.t0);
          break;
        case 'dspLive': this.enqueueKey(state, message.event, frame); break;
      }
    } catch (error) { this.fault(track, token, error); }
  }

  private open({ track, token, modules, stages }: Extract<DspCommand, { t: 'dspOpen' }>, frame: number) {
    if (!modules || stages[0]?.kind !== 'poly') throw Error('Unsupported synchronous chain');
    this.pool ??= new WasmKernelPool(modules, this.rate);
    const chain = new WasmChain(stages, modules, this.rate, this.pool);
    const previous = this.active.get(track);
    if (previous && Number.isFinite(previous.until) && previous.until > frame) {
      this.draining.add(previous);
    } else previous?.chain.close();
    let from = 0;
    for (const prior of this.draining) if (prior.track === track && prior.until > frame) from = Math.max(from, prior.until);
    this.active.set(track, { chain, track, token, from, until: Infinity, queue: [], empty: stages.map(() => []),
      rendered: -1, replay: false, live: [], forecastLive:[] });
    this.reply({ t: 'dspReady', track, token });
  }

  private close(state: Active, { track, token, until }: Extract<DspCommand, { t: 'dspClose' }>, frame: number) {
    if (until === undefined || until <= frame) { this.remove(track, token); return; }
    if (!Number.isSafeInteger(until) || until % FRAMES !== 0) throw Error('Invalid synchronous cutover');
    if (until <= state.from) { this.remove(track, token); return; }
    state.until = Math.min(state.until, until);
    if (state.forecastPlan && state.forecastPlan.t0 >= state.until) this.invalidateForecast(state);
    while (state.queue.length && state.queue[state.queue.length - 1]!.t0 >= state.until) state.queue.pop();
  }

  private enqueuePlan(state: Active, plan: Plan, frame: number) {
    const { t0 } = plan;
    if (state.queue.length >= 32 || !Number.isSafeInteger(t0) || t0 % FRAMES !== 0) throw Error('Invalid synchronous plan');
    // A late current plan invalidates a speculative first block.
    if (state.rendered === -1 && state.forecastPlan && t0 === frame - frame % FRAMES &&
        t0 + FRAMES === state.forecastPlan.t0) {
      this.invalidateForecast(state);
      state.queue.unshift(plan);
      return;
    }
    // A plan can arrive after this block was rendered for live input alone.
    if (t0 === state.rendered && !state.current) {
      if (state.queue[0]?.t0 === t0) throw Error('Invalid synchronous plan');
      this.invalidateForecast(state);
      state.queue.unshift(plan);
      state.replay = true;
      return;
    }
    const last = state.queue.at(-1)?.t0 ?? state.current?.t0 ?? -1;
    if (t0 <= last) throw Error('Invalid synchronous plan');
    state.queue.push(plan);
  }

  private enqueueKey(state: Active, event: Extract<DspCommand, { t: 'dspLive' }>['event'], frame: number) {
    if (frame < state.from || frame >= state.until) return;
    this.invalidateForecast(state);
    this.dropPreviousKeys(state, frame - frame % FRAMES);
    if (state.live.length >= MAX_LIVE_EVENTS) throw Error('Live input queue full');
    let t = Math.max(frame, state.live.at(-1)?.t ?? frame);
    // Let a tap received within one callback keep its attack sample, in arrival order.
    if (event.kind === 'off' && state.live.some(e => e.t === t && e.kind === 'on' && e.note === event.note)) t++;
    const next = { ...event, t };
    let i = state.live.length;
    while (i > 0 && state.live[i - 1]!.t === t && eventRank(state.live[i - 1]!) > eventRank(next)) {
      state.live[i] = state.live[i - 1]!;
      i--;
    }
    state.live[i] = next;
    state.replay = true;
  }

  /** Discard speculative output while restoring the exact end state of the preceding block. */
  private invalidateForecast(state: Active) {
    if (!state.forecastPlan) return;
    state.chain.restore(slot(state.forecastPlan.t0));
    state.forecastFailure = undefined;
    state.forecastPlan = undefined;
    state.forecastPcm = undefined;
  }

  private forecast(track: number, state: Active, now: number, t0: number) {
    const plan = state.queue[0], lead = (track % 4) * 128;
    const contiguous = state.rendered === t0 && !!state.current;
    const initial = state.rendered === -1 && !state.current && state.from === 0 && !state.live.length;
    if (!lead || (!contiguous && !initial) || state.forecastPlan || state.replay || !plan || plan.t0 !== t0 + FRAMES ||
        plan.t0 >= state.until || now < plan.t0 - lead || now >= plan.t0) return;
    state.forecastLive.length = 0;
    for (const event of state.live) if (event.t >= plan.t0) state.forecastLive.push(event);
    state.chain.checkpoint(slot(plan.t0));
    state.forecastPlan = plan;
    try {
      state.forecastPcm = state.chain.render(plan.t0, plan.events, undefined, state.forecastLive);
    } catch (error) {
      // Keep playing the committed block. A live event or cutover can still invalidate this forecast.
      state.forecastFailure = String(error);
    }
  }

  private promote(track: number, state: Active, t0: number): boolean {
    const plan = state.forecastPlan;
    if (!plan || plan.t0 !== t0 || state.queue[0] !== plan) return false;
    if (state.forecastFailure !== undefined) throw Error(state.forecastFailure);
    state.queue.shift();
    state.current = plan;
    state.rendered = t0;
    state.replay = false;
    state.forecastPlan = undefined;
    this.dropPreviousKeys(state, t0);
    // No other render can run on this chain while a forecast is valid.
    this.mix(track, state.token, t0, state.forecastPcm!);
    state.forecastPcm = undefined;
    this.reply({ t:'dspDone', track, token:state.token, t0, ms:state.chain.ms });
    return true;
  }

  process(now: number) {
    if (this.draining.size) for (const state of this.draining) this.renderDue(state, now);
    if (this.active.size) for (const state of this.active.values()) this.renderDue(state, now);
  }

  private dropPreviousKeys(state: Active, t0: number) {
    // Keep an off pushed one frame over a block boundary by a short tap.
    let i = 0;
    while (i < state.live.length && state.live[i]!.t < t0) i++;
    if (i) {
      state.live.copyWithin(0, i);
      state.live.length -= i;
    }
  }

  private renderDue(state: Active, now: number) {
    if (now < state.from) return;
    if (now >= state.until) { this.release(state); return; }
    try { this.renderRoute(state.track, state, now); }
    catch (error) { this.fault(state.track, state.token, error); }
  }

  private renderRoute(track: number, state: Active, now: number) {
    const t0 = now - now % FRAMES;
    if (this.promote(track, state, t0)) { this.forecast(track, state, now, t0); return; }
    const first = state.queue[0], due = !!first && first.t0 <= now;
    if (due && first.t0 < t0) throw Error('Synchronous DSP missed a block');
    const replay = state.rendered === t0;
    if (!replay && state.live.length) this.dropPreviousKeys(state, t0);
    // A tap in a gap renders immediately, without acknowledging an unsent plan.
    if (!due && (!state.live.length || (replay && !state.replay))) { this.forecast(track, state, now, t0); return; }
    if (!replay) {
      state.current = undefined;
      state.chain.checkpoint(slot(t0));
      state.rendered = t0;
    } else state.chain.restore(slot(t0));
    if (due) state.current = state.queue.shift();
    state.replay = false;
    const pcm = state.chain.render(t0, state.current?.events ?? state.empty, undefined, state.live);
    this.mix(track, state.token, t0, pcm);
    // A late plan or live replay already consumed this quantum's DSP budget.
    if (due) this.reply({ t: 'dspDone', track, token: state.token, t0, ms: state.chain.ms });
  }
}
