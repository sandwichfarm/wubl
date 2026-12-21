/** Worker-owned INC sink ports. All device traffic still passes through Kehto channels. */
import { slotInput, slotOutput, type SlotMs } from '@wubl/engine/slot';
import { checkedBlock, ownedBuffer } from './pcm.ts';
import type { HostWorkerMessage, WorkerHostMessage } from './worker-protocol.ts';

export interface Stage {
  sink: number;
  channel: string;
  events: readonly unknown[];
  slot?: { ms?: SlotMs; mix?: number };
}
export interface ChainBlock { track: number; t0: number; frames: number; bpm: number; playing: boolean; direct: boolean; token?: number; slowAfterMs?: number }
type Job = { id: number; stages: Stage[]; block: ChainBlock; index: number; ms: (number | null)[]; dry?: Float32Array; expires: number; started: number; slowReported: boolean };
type MessageRecord = Record<string, unknown>;
const key = (channel: string, t0: number) => `${channel}:${t0}`;
const LIMIT = 3000;
const record = (value: unknown): MessageRecord | null => value !== null && typeof value === 'object' ? value as MessageRecord : null;

export class SinkWorkerCore {
  private readonly sinks = new Map<number, MessagePort>();
  private readonly jobs = new Map<number, Job>();
  private readonly waiting = new Map<string, Job>();
  private readonly retired = new Map<string, number>();
  private mixer?: MessagePort;
  private liveness?: MessagePort;
  private transfer = true;
  private lastPrune = 0;
  private readonly progress = new Map<string, number>();
  private monitor?: ReturnType<typeof setInterval>;
  constructor(private readonly post: (message: WorkerHostMessage, transfer?: Transferable[]) => void) {}
  attach(id: number, port: MessagePort) {
    this.sinks.set(id, port);
    port.onmessage = e => this.receive(id, e.data);
    port.onmessageerror = () => this.failSink(id, 'sink message could not be decoded');
    port.start();
  }
  attachMixer(port: MessagePort, transfer = true) { this.transfer = transfer; this.mixer?.close(); this.mixer = port; port.start(); }
  attachLiveness(port: MessagePort) {
    this.liveness?.close();
    this.liveness = port;
    port.addEventListener('close', () => { if (this.liveness === port) this.liveness = undefined; }, { once:true });
    port.start();
  }
  closeLiveness() { this.liveness?.close(); this.liveness = undefined; }
  send(sink: number, message: unknown) {
    // This worker owns the copy it received, even when the studio retained the dry signal.
    const payload = record(record(message)?.payload);
    const buffer = payload?.type === 'render' ? ownedBuffer(payload.input) : undefined;
    this.sinks.get(sink)?.postMessage(message, buffer ? [buffer] : []);
  }
  ping(id: number) { this.post({ t: 'pong', id }); }
  start(id: number, stages: Stage[], block: ChainBlock) {
    const now = Date.now();
    if (now - this.lastPrune >= 250) { for (const [k, until] of this.retired) if (until <= now) this.retired.delete(k); this.lastPrune = now; }
    if (!stages.length || stages.some(s => !this.sinks.has(s.sink) || this.waiting.has(key(s.channel, block.t0)) || this.retired.has(key(s.channel, block.t0)))) {
      this.post({t:'done',id,ms:[],error:'channel unavailable or block already in flight'}); return;
    }
    const expires = now + Math.max(LIMIT, (block.slowAfterMs ?? 0) + 1000);
    const job: Job = { id, stages, block, index: 0, ms: [], expires, started:now, slowReported:false };
    this.jobs.set(id, job);
    // One monitor serves every track. Avoid starting and cancelling a timer per block.
    if (this.monitor === undefined) this.monitor = setInterval(() => this.checkSlow(), 250);
    this.render(job);
  }
  private checkSlow() {
    if (this.stopMonitorWhenIdle()) return;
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
    this.waiting.set(key(stage.channel, job.block.t0), job);
    const {t0,frames,bpm,playing} = job.block;
    try {
      if (input && stage.slot) {
        job.dry = input;
        input = slotInput(input, frames, stage.slot.ms);
      }
      // Stereo blends send a copy of the retained dry input. Mid/side sends an owned buffer.
      const buffer = input?.buffer !== job.dry?.buffer ? ownedBuffer(input) : undefined;
      this.sinks.get(stage.sink)!.postMessage({
        type:'inc.channel.emit', channelId:stage.channel,
        payload:{type:'render',t0,frames,bpm,playing,events:stage.events,...(input ? {input} : {})},
      }, buffer ? [buffer] : []);
    } catch (e) { this.finish(job, `send failed: ${String(e)}`); }
  }
  private receive(sink: number, incoming: unknown) {
    const message = record(incoming);
    if (!message) { this.forwardSink(sink, incoming); return; }
    if (message.type === 'inc.channel.closed') this.closeChannel(sink, message.channelId);
    const payload = record(message.payload);
    if (message.type === 'inc.channel.event' && payload?.type === 'block' && this.routeBlock(sink, message.channelId, payload)) return;
    this.forwardSink(sink, incoming, payload);
  }
  private closeChannel(sink: number, channelId: unknown) {
    this.progress.delete(String(channelId));
    for (const job of [...this.jobs.values()]) {
      if (job.stages.some((stage) => stage.sink === sink && stage.channel === channelId)) this.finish(job, 'channel closed');
    }
  }
  private routeBlock(sink: number, channelId: unknown, payload: MessageRecord): boolean {
    const k = key(String(channelId), Number(payload.t0));
    if ((this.retired.get(k) ?? 0) <= Date.now()) this.retired.delete(k);
    const job = this.waiting.get(k);
    if (job && job.stages[job.index]!.sink === sink) {
      this.waiting.delete(k);
      this.acceptBlock(job, payload);
      return true;
    }
    return this.retired.has(k);
  }
  private acceptBlock(job: Job, payload: MessageRecord) {
    let pcm = checkedBlock(payload.pcm, job.block.frames);
    const timing = payload.ms;
    if (payload.frames !== job.block.frames || !pcm || timing !== undefined && (typeof timing !== 'number' || !Number.isFinite(timing) || timing < 0)) {
      this.finish(job, 'invalid block reply', undefined, job.index);
      return;
    }
    const stage = job.stages[job.index]!;
    this.progress.set(stage.channel, Date.now());
    job.ms.push(typeof timing === 'number' ? timing : null);
    if (job.dry && stage.slot) {
      pcm = slotOutput(pcm, job.dry, job.block.frames, stage.slot.ms, stage.slot.mix);
      job.dry = undefined;
    }
    if (++job.index < job.stages.length) { this.render(job, pcm); return; }
    this.finishDirectOrReturn(job, pcm);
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
  private forwardSink(sink: number, message: unknown, payload = record(record(message)?.payload)) {
    const buffer = record(message)?.type === 'inc.channel.event' && payload?.type === 'block' ? ownedBuffer(payload.pcm) : undefined;
    this.post({t:'sink',sink,message}, buffer ? [buffer] : undefined);
  }
  private finish(job: Job, error?: string, pcm?: Float32Array, stage?: number) {
    if (!this.jobs.delete(job.id)) return;
    this.waiting.delete(key(job.stages[job.index]?.channel ?? '', job.block.t0));
    if (error) for (const stage of job.stages) this.retired.set(key(stage.channel, job.block.t0), Date.now() + LIMIT);
    this.post({t:'done',id:job.id,ms:job.ms,...(error ? {error} : {}),...(stage === undefined ? {} : {stage}),...(pcm ? {pcm} : {})}, pcm ? [pcm.buffer] : []);
    this.stopMonitorWhenIdle();
  }
  private stopMonitorWhenIdle(): boolean {
    if (this.jobs.size) return false;
    clearInterval(this.monitor);
    this.monitor = undefined;
    this.progress.clear();
    return true;
  }
  retire(sink: number, channel: string) {
    this.progress.delete(channel);
    for (const job of [...this.jobs.values()]) if (job.stages.some(s => s.sink === sink && s.channel === channel)) this.finish(job, 'channel closed');
  }
  cancel(track?: number) { for (const job of [...this.jobs.values()]) if (track === undefined || job.block.track === track) this.finish(job, 'cancelled'); }
  cancelJobs(ids: readonly number[]) {
    for (const id of ids) {
      const job = this.jobs.get(id);
      if (job) this.finish(job, 'cancelled');
    }
  }
  private failSink(sink: number, reason: string) {
    for (const job of [...this.jobs.values()]) if (job.stages.some(s => s.sink === sink)) this.finish(job, reason);
    this.post({t:'sinkError',sink,reason});
  }
}

/** Control messages come from the host, never from a napplet. */
export function handleSinkMessage(core: SinkWorkerCore, data: HostWorkerMessage): void {
  switch (data.t) {
    case 'attach': core.attach(data.sink, data.port); break;
    case 'mixer': core.attachMixer(data.port, data.transfer); break;
    case 'send': core.send(data.sink, data.message); break;
    case 'chain': core.start(data.id, data.stages, data.block); break;
    case 'retire': core.retire(data.sink, data.channel); break;
    case 'cancel': core.cancel(data.track); break;
    case 'cancelJobs': core.cancelJobs(data.ids); break;
    case 'confirmSlow': core.confirmSlow(data.id, data.stage); break;
    case 'ping': core.ping(data.id); break;
    case 'watch': core.attachLiveness(data.port); break;
  }
}

export function bindSinkControl(port: MessagePort, core: SinkWorkerCore): void {
  port.onmessage = ({ data }: MessageEvent<HostWorkerMessage>) => handleSinkMessage(core, data);
  port.start();
}
