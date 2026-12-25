import { afterEach, expect, vi } from 'vitest';
import { mountIframe } from '@sandwichfarm/flow/iframe';
import { mountWasm } from '@sandwichfarm/flow/wasm';
import { decodeRecord, encodeRecord } from '@sandwichfarm/flow/wire';
import { Op, type Description, type FlowRecord, type FrameBinding } from '@sandwichfarm/flow/types';
import { AUDIO_PROFILE, PROTOCOL_VERSION } from '@wubl/protocol';
import type { DeviceHost, DeviceMountOptions } from '../src/index.ts';

// Substitute only the browser's two mounts. The private ports, wire and session are real.
vi.mock('@sandwichfarm/flow/iframe', () => ({ mountIframe: vi.fn() }));
vi.mock('@sandwichfarm/flow/wasm', () => ({ mountWasm: vi.fn() }));

export const hash = 'a'.repeat(64);
export const identity = { profile: AUDIO_PROFILE, name: 'Tone', role: 'instrument' };
export const hello = {
  ...identity, type: 'hello', protocol: PROTOCOL_VERSION, transport: 'flow', encodings: ['f32'],
  pages: [], params: [{ id: 'volume', name: 'Level', min: 0, max: 1, default: 0.4 }],
};
export const configure = {
  type: 'configure', protocol: PROTOCOL_VERSION, sampleRate: 44100, channels: 2, encoding: 'f32', blockFrames: 512,
};
export const render = { type: 'render', t0: 12, frames: 1, events: [], bpm: 130, playing: true };
const openPorts = new Set<MessagePort>();

afterEach(() => {
  for (const port of openPorts) port.close();
  openPorts.clear();
});

export async function until(check: () => void) {
  await vi.waitFor(check, { timeout: 2000, interval: 3 });
}

interface Options {
  descriptor?: Description;
  ready?: unknown;
  signal?: unknown;
  capacity?: number;
  maxBytes?: number;
  silent?: boolean;
  wasm?: boolean;
}

export class FlowPeer {
  readonly pair = new MessageChannel();
  readonly frame = document.createElement('iframe');
  readonly messages: FlowRecord[] = [];
  readonly dispose = vi.fn(() => this.pair.port1.close());
  private generation = 0;
  private ordinal = 0;

  constructor(readonly options: Options = {}) {
    openPorts.add(this.pair.port1);
    openPorts.add(this.pair.port2);
    this.pair.port2.onmessage = event => {
      const row = decodeRecord(event.data);
      this.messages.push(row);
      if (row.op !== Op.Open || options.silent) return;
      this.generation = row.generation;
      this.post({ op: Op.Ready, id: 0, meta: { profile: AUDIO_PROFILE, minor: 0,
        capacity: options.capacity ?? 256, maxBytes: options.maxBytes ?? 4096,
        description: options.ready ?? (options.signal ? identity : hello),
      } });
      if (options.signal) this.signal(options.signal);
    };
  }

  get iframe(): FrameBinding {
    return { port: this.pair.port1, frame: this.frame, dispose: this.dispose };
  }

  get work() { return this.messages.filter(row => row.op === Op.Work); }
  get controls() { return this.messages.filter(row => row.op === Op.Signal); }

  mount(host: DeviceHost, fields: Partial<DeviceMountOptions> = {}) {
    if (this.options.wasm) {
      vi.mocked(mountWasm).mockResolvedValueOnce({
        description: this.options.descriptor ?? identity, port: this.pair.port1, dispose: this.dispose,
      });
    } else vi.mocked(mountIframe).mockResolvedValueOnce(this.iframe);
    return host.mount('instance', this.options.wasm ? Uint8Array.of(0, 1) : '<title>Tone</title>',
      { protocol: 'flow', title: 'Tone', hash, ...fields });
  }

  private post(fields: Omit<FlowRecord, 'generation'>) {
    const bytes = encodeRecord({ ...fields, generation: this.generation });
    this.pair.port2.postMessage(bytes, [bytes]);
  }
  signal(meta: unknown, data?: Uint8Array) { this.post({ op: Op.Signal, id: ++this.ordinal, meta, data }); }

  reply(index: number, peak = 0.25) {
    const { id, start, count } = this.work[index]!;
    const pcm = new Float32Array(2 * count!).fill(peak);
    this.post({ op: Op.Result, id, start, count, data: new Uint8Array(pcm.buffer), meta: { ms: 0.1 } });
  }

  async expectWork(count: number) {
    await until(() => expect(this.work).toHaveLength(count));
  }
}
