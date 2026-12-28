/** Runs ordered render chains over the host's authenticated device flows. */
import { slotInput, slotOutput, type SlotMs } from '@wubl/engine/slot';
import { checkedBlock, ownedBuffer } from './pcm.ts';
import type { DeviceFlows, DeviceTransport, RenderControl } from './device-flow.ts';
import { handOff, record } from './device-payload.ts';
import { validChainRequest } from './sink-chain-request.ts';
import type { HostWorkerMessage, WorkerHostMessage } from './worker-protocol.ts';

export interface Stage {
  channel: string;
  events: readonly unknown[];
  slot?: { ms?: SlotMs; mix?: number };
}
export interface ChainBlock { track: number; t0: number; frames: number; bpm: number; playing: boolean; direct: boolean; token?: number; slowAfterMs?: number }
type Job = { id: number; stages: Stage[]; block: ChainBlock; index: number; ms: (number | null)[]; dry?: Float32Array; expires: number; started: number; slowReported: boolean };
const key = (channel: string, t0: number) => `${channel}:${t0}`;
const LIMIT = 3000;

/** Present only when the runtime owns both the processor flows and the chain worker. */
type LocalFlows = Pick<DeviceFlows, 'sendFromHost'> & Pick<DeviceTransport, 'send' | 'cancel' | 'control'>;

/** Only the host's private channel can supply the validation disposition.
 * The legacy or partial result still requires a full check. */
function stageSamples(samples: unknown, frames: number, validated?: true) {
  if (validated && samples instanceof Float32Array && samples.length === 2 * frames && ownedBuffer(samples)) return samples;
  return checkedBlock(samples, frames);
}

export class SinkWorkerCore {
  private readonly jobs = new Map<number, Job>();
  private readonly waiting = new Set<string>();
  private readonly retired = new Map<string, number>();
  private mixer?: MessagePort;
  private liveness?: MessagePort;
  private transfer = true;
  private lastPrune = 0;
  private readonly progress = new Map<string, number>();
  private monitor?: ReturnType<typeof setInterval>;
  constructor(
    private readonly post: (message: WorkerHostMessage, transfer?: Transferable[]) => void,
    private readonly flows?: LocalFlows,
  ) {}
  attachMixer(port: MessagePort, transfer = true) { this.transfer = transfer; this.mixer?.close(); this.mixer = port; port.start(); }
  attachLiveness(port: MessagePort) {
    this.liveness?.close();
    this.liveness = port;
    port.addEventListener('close', () => { if (this.liveness === port) this.liveness = undefined; }, { once:true });
    port.start();
  }
  closeLiveness() { this.liveness?.close(); this.liveness = undefined; }
  control(message: RenderControl) {
    if (this.flows) this.flows.control(message);
    else this.post(message);
  }
  /** Configuration and pulls must travel in the same order as the host posted them. */
  device(channel: string, payload: unknown) {
    // A chain can refer to an earlier or later stage with no active pull.
    // Invalidate its mixer lease before letting it see the next configuration.
    if (record(payload)?.type === 'configure') this.retire(channel, 'processor reconfigured');
    if (this.flows) return this.flows.sendFromHost(channel, payload);
    const buffer = handOff(payload);
    this.post({ t: 'device', channel, payload }, buffer ? [buffer] : []);
  }
  ping(id: number) { this.post({ t: 'pong', id }); }
  start(id: number, stages: Stage[], block: ChainBlock) {
    const now = Date.now();
    if (now - this.lastPrune >= 250) { for (const [k, until] of this.retired) if (until <= now) this.retired.delete(k); this.lastPrune = now; }
    if (this.jobs.has(id)) return;
    if (!validChainRequest(stages, block) || stages.some(s => this.unavailable(s.channel, block.t0, now))) {
      this.post({t:'done',id,ms:[],error:'channel unavailable or block already in flight'}); return;
    }
    const expires = now + Math.max(LIMIT, (block.slowAfterMs ?? 0) + 1000);
    const job: Job = { id, stages, block, index: 0, ms: [], expires, started:now, slowReported:false };
    this.jobs.set(id, job);
    for (const stage of stages) this.waiting.add(key(stage.channel, block.t0));
    // One monitor serves every track. Avoid starting and cancelling a timer per block.
    if (this.monitor === undefined) this.monitor = setInterval(() => this.checkSlow(), 250);
    this.render(job);
  }
  private unavailable(channel: string, t0: number, now: number): boolean {
    const k = key(channel, t0);
    return !channel || this.waiting.has(k) || (this.retired.get(k) ?? 0) > now;
  }
  private checkSlow() {
    const now = Date.now(), reported = new Set<string>();
    for (const job of this.jobs.values()) {
      if (now >= job.expires) { this.finish(job, 'chain timed out'); continue; }
      const stage = job.stages[job.index]!;
      if (!job.block.slowAfterMs || job.slowReported || reported.has(stage.channel)) continue;
      if (now - Math.max(job.started, this.progress.get(stage.channel) ?? 0) < job.block.slowAfterMs) continue;
      job.slowReported = true;
      reported.add(stage.channel);
      this.post({t:'slow',id:job.id,stage:job.index});
    }
  }
  confirmSlow(id: number, stage: number) {
    // The main thread might have been busy for the entire stall. Check the same stage
    // again after the round trip, before declaring its module unresponsive.
    const job = this.jobs.get(id);
    if (!job || job.index !== stage || !job.slowReported || !job.block.slowAfterMs) return;
    const at = Date.now(), channel = job.stages[stage]!.channel;
    if (at - Math.max(job.started, this.progress.get(channel) ?? 0) >= job.block.slowAfterMs)
      this.post({t:'stalled', id, stage, at});
    else job.slowReported = false;
  }
  private render(job: Job, input?: Float32Array) {
    const stage = job.stages[job.index]!;
    job.started = Date.now(); job.slowReported = false;
    const {t0,frames,bpm,playing} = job.block;
    try {
      if (input && stage.slot) {
        job.dry = input;
        input = slotInput(input, frames, stage.slot.ms);
      }
      // Stereo blends send a copy of the retained dry input. Mid/side sends an owned buffer.
      const buffer = input?.buffer !== job.dry?.buffer ? ownedBuffer(input) : undefined;
      const payload = {type:'render',t0,frames,bpm,playing,events:stage.events,...(input ? {input} : {})};
      if (this.flows) this.flows.send(stage.channel, payload, !!buffer, job.id);
      else this.post({ t:'pull', id: job.id, channel: stage.channel, payload }, buffer ? [buffer] : []);
    } catch (e) { this.finish(job, `send failed: ${String(e)}`); }
  }
  /** The service has already matched one FLOW pull. Its interval must also match this stage. */
  result(id: number, channel: string, value: unknown, validated?: true) {
    const job = this.jobs.get(id);
    if (!job) return;
    if (Date.now() >= job.expires) return this.finish(job, 'chain timed out');
    const payload = record(value);
    let pcm = stageSamples(payload?.pcm, job.block.frames, validated);
    const timing = payload?.ms;
    const stage = job.stages[job.index]!;
    if (stage.channel !== channel || payload?.type !== 'block' || payload.t0 !== job.block.t0
        || payload.frames !== job.block.frames || !pcm
        || timing !== undefined && (typeof timing !== 'number' || !Number.isFinite(timing) || timing < 0)) {
      this.finish(job, 'invalid block reply', undefined, job.index);
      return;
    }
    this.progress.set(stage.channel, Date.now());
    job.ms.push(typeof timing === 'number' ? timing : null);
    if (job.dry && stage.slot) {
      pcm = slotOutput(pcm, job.dry, job.block.frames, stage.slot.ms, stage.slot.mix);
      job.dry = undefined;
    }
    if (++job.index < job.stages.length) { this.render(job, pcm); return; }
    this.finishDirectOrReturn(job, pcm);
  }
  failure(id: number, channel: string, error: string) {
    const job = this.jobs.get(id);
    if (!job) return;
    const reason = job.stages[job.index]!.channel === channel && error ? error : 'invalid block reply';
    this.finish(job, reason, undefined, job.index);
  }
  private finishDirectOrReturn(job: Job, pcm: Float32Array) {
    const { block } = job;
    if (!block.direct || !this.mixer || block.token === undefined || block.token <= 0) {
      this.finish(job, undefined, pcm);
      return;
    }
    try {
      this.mixer.postMessage({t:'blk',track:block.track,t0:block.t0,data:pcm,token:block.token}, this.transfer ? [pcm.buffer] : []);
      this.finish(job);
    } catch (e) { this.finish(job, `mixer send failed: ${String(e)}`); }
  }
  private finish(job: Job, error?: string, pcm?: Float32Array, stage?: number) {
    if (!this.jobs.delete(job.id)) return;
    for (const ref of job.stages) {
      const k = key(ref.channel, job.block.t0);
      this.waiting.delete(k);
      if (error) this.retired.set(k, Date.now() + LIMIT);
    }
    this.stopMonitorWhenIdle();
    if (error) this.flows?.cancel(job.id, error === 'chain timed out' ? 'expired' : 'cancelled');
    this.post({t:'done',id:job.id,ms:job.ms,...(error ? {error} : {}),...(stage === undefined ? {} : {stage}),...(pcm ? {pcm} : {})}, pcm ? [pcm.buffer] : []);
  }
  private stopMonitorWhenIdle() {
    if (this.jobs.size) return;
    clearInterval(this.monitor);
    this.monitor = undefined;
    this.progress.clear();
  }
  retire(channel: string, reason = 'channel closed') {
    this.progress.delete(channel);
    for (const job of [...this.jobs.values()]) if (job.stages.some(s => s.channel === channel)) this.finish(job, reason);
  }
  cancel(track?: number) { for (const job of [...this.jobs.values()]) if (track === undefined || job.block.track === track) this.finish(job, 'cancelled'); }
  cancelJobs(ids: readonly number[]) {
    for (const id of ids) {
      const job = this.jobs.get(id);
      if (job) this.finish(job, 'cancelled');
    }
  }
  dispose() {
    const outstanding = [...this.jobs.keys()];
    this.jobs.clear();
    this.waiting.clear();
    this.retired.clear();
    this.stopMonitorWhenIdle();
    for (const id of outstanding) this.flows?.cancel(id, 'cancelled');
    this.mixer?.close();
    this.mixer = undefined;
    this.closeLiveness();
  }
}

/** Control messages come from the host, never from a napplet. */
export function handleSinkMessage(core: SinkWorkerCore, data: HostWorkerMessage): void {
  switch (data.t) {
    case 'cancelOffline':
    case 'callerTimed': core.control(data); break;
    case 'device': core.device(data.channel, data.payload); break;
    case 'mixer': core.attachMixer(data.port, data.transfer); break;
    case 'result': core.result(data.id, data.channel, data.payload, data.validated); break;
    case 'failure': core.failure(data.id, data.channel, data.error); break;
    case 'chain': core.start(data.id, data.stages, data.block); break;
    case 'retire': core.retire(data.channel); break;
    case 'cancel': core.cancel(data.track); break;
    case 'cancelJobs': core.cancelJobs(data.ids); break;
    case 'confirmSlow': core.confirmSlow(data.id, data.stage); break;
    case 'ping': core.ping(data.id); break;
    case 'watch': core.attachLiveness(data.port); break;
  }
}

export function bindSinkControl(port: MessagePort, core: SinkWorkerCore): () => void {
  const release = () => {
    port.onmessage = null;
    port.onmessageerror = null;
    port.removeEventListener('close', release);
    port.close();
    core.dispose();
  };
  port.onmessage = ({ data }: MessageEvent<HostWorkerMessage>) => handleSinkMessage(core, data);
  port.onmessageerror = release;
  port.addEventListener('close', release);
  port.start();
  return release;
}
