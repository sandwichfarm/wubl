/**
 * AudioWorklet host. The Rust instance owns all mixer state, including PCM
 * ownership and cutovers. Only the trusted host port can send controls.
 */
import { Memory, type Source } from './memory.ts';

declare const currentFrame: number;
declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor { readonly port: MessagePort; constructor(); }

type Block = { t: 'blk'; track: number; t0: number; data: Float32Array };
type InMsg =
  | { t: 'pcmOpen'; track: number; token: number; t0?: number }
  | { t: 'pcmClose'; track: number; token: number; until?: number }
  | { t: 'mixerPort'; port: MessagePort }
  | Block
  | { t: 'gains'; gains: Float32Array; master: number; direct?: ArrayLike<number>; at?: number; preserveRouting?: true }
  | { t: 'expectTracks'; mask: number[]; at?: number }
  | { t: 'listen'; id: number; track: number | null; frame: number; blocks: number; tailFrames?: number }
  | { t: 'flush' }
  | { t: 'tracks'; n: number }
  | { t: 'quiet'; until: number; reset?: boolean }
  | { t: 'click'; at: number; accent: boolean };

function copyMask(dst: Uint8Array, src?: ArrayLike<number>) {
  if (!src) dst.fill(1);
  else for (let i = 0; i < dst.length; i++) dst[i] = src[i] ? 1 : 0;
}

// Only an explicit null addresses the master. An invalid track number must
// cancel the request even if it happens to equal the private ABI sentinel.
function listenTarget(track: number | null) {
  if (track === null) return -1;
  return track >= 0 ? track : NaN;
}

class Mixer extends AudioWorkletProcessor {
  private readonly memory: Memory;

  constructor(options: { processorOptions: Source }) {
    super();
    this.memory = new Memory(options.processorOptions, sampleRate, this.port);
    this.port.onmessage = (e: MessageEvent<InMsg>) => this.onMsg(e.data);
    this.port.postMessage({ t: 'ready', engine: 'rust', version: this.memory.version });
  }

  private onMsg(m: InMsg) {
    const { core, gains, direct, mask, request, block } = this.memory;
    switch (m.t) {
      case 'pcmOpen':
        if (core.open(currentFrame, m.track, m.token, m.t0 ?? 0)) {
          this.port.postMessage({ t: 'pcmReady', track: m.track, token: m.token });
        }
        break;
      case 'pcmClose': core.close(currentFrame, m.track, m.token, m.until ?? 0); break;
      case 'mixerPort': this.attachMixerPort(m.port); break;
      case 'listen':
        request[0] = m.id;
        request[1] = listenTarget(m.track);
        request[2] = m.frame;
        request[3] = m.blocks;
        request[4] = m.tailFrames ?? block;
        core.listen(currentFrame);
        break;
      case 'flush': core.flush(); break;
      case 'tracks': core.tracks(m.n); break;
      case 'gains':
        if (m.gains.length < gains.length) gains.fill(0);
        gains.set(m.gains.length > gains.length ? m.gains.subarray(0, gains.length) : m.gains);
        copyMask(direct, m.direct);
        core.gains(currentFrame, m.at ?? 0, m.master, !!m.preserveRouting);
        break;
      case 'expectTracks':
        copyMask(mask, m.mask);
        core.expect(currentFrame, m.at ?? 0);
        break;
      case 'blk': this.write(m); break;
      case 'quiet': core.quiet(m.until, !!m.reset); break;
      case 'click': core.click(currentFrame, m.at, m.accent); break;
    }
  }

  private write({ track, t0, data }: Block) {
    const { core, samples, block } = this.memory;
    if (data.length === block * 2 && t0 % block === 0) {
      const ptr = core.ordinary(currentFrame, track, t0, block);
      if (ptr) samples.set(data, ptr / 4);
      return;
    }
    // A partial ordinary write can cross a block or the end of the ring.
    if (!Number.isSafeInteger(t0) || t0 < 0 || data.length % 2 !== 0) return;
    for (let i = 0; i < data.length;) {
      const length = Math.min((data.length - i) / 2, block - t0 % block);
      const ptr = core.ordinary(currentFrame, track, t0, length);
      if (ptr) samples.set(data.subarray(i, i + length * 2), ptr / 4);
      t0 += length;
      i += length * 2;
    }
  }

  private attachMixerPort(port: MessagePort) {
    const { core, samples, block } = this.memory;
    port.onmessage = ({ data: m }: MessageEvent<Block & { token: number }>) => {
      if (m?.t !== 'blk' || !(m.data instanceof Float32Array) || m.data.length !== block * 2) return;
      if (typeof m.track !== 'number' || typeof m.t0 !== 'number' || typeof m.token !== 'number') return;
      const ptr = core.worker(currentFrame, m.track, m.t0, m.token);
      if (ptr) samples.set(m.data, ptr / 4);
    };
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    if (out && out.length >= 2) this.memory.process(currentFrame, out[0]!, out[1]!);
    return true;
  }
}

registerProcessor('wubl-mixer', Mixer);
