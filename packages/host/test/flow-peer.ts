import { afterEach, expect, vi } from 'vitest';
import { mountIframe } from '@sandwichfarm/flow/iframe';
import { mountWasm } from '@sandwichfarm/flow/wasm';
import { decodeRecord, encodeRecord } from '@sandwichfarm/flow/wire';
import { decodeNative, packNative } from '@sandwichfarm/flow/native';
import { Op, type Description, type FlowRecord, type FrameBinding } from '@sandwichfarm/flow/types';
import { AUDIO_PROFILE, PROTOCOL_VERSION } from '@wubl/protocol';
import type { DeviceHandle, DeviceHost, DeviceMountOptions } from '../src/index.ts';

// Substitute only the browser's two mounts. The private ports, wire and session are real.
vi.mock('@sandwichfarm/flow/iframe', () => ({ mountIframe: vi.fn() }));
vi.mock('@sandwichfarm/flow/wasm', () => ({ mountWasm: vi.fn() }));
vi.mock('../src/generated/device-policies.ts', () => ({
  REVIEWED_DISPATCH: { ['b'.repeat(64)]: 'guarded', ['c'.repeat(64)]: 'deferred' },
  REVIEWED_EFFECT: { source: 'test', documentPin: 'b'.repeat(64), digest: 'd'.repeat(64), applicationPin: 'd'.repeat(64) },
}));
vi.mock('../src/generated/compiled-policies.ts', () => ({ REVIEWED_COMPILED: { synth: 'e'.repeat(64) } }));

export const hash = 'a'.repeat(64);
export const identity = { profile: AUDIO_PROFILE, name: 'Tone', role: 'instrument' };
export const hello = {
  ...identity, type: 'hello', protocol: PROTOCOL_VERSION, transport: 'flow', encodings: ['f32'],
  pages: [], params: [{ id: 'volume', name: 'Level', min: 0, max: 1, default: 0.4 }],
};
export const configure = {
  type: 'configure', protocol: PROTOCOL_VERSION, sampleRate: 48000, channels: 2, encoding: 'f32', blockFrames: 512,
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
  reviewed?: boolean;
}

export class FlowPeer {
  readonly pair = new MessageChannel();
  readonly frame = document.createElement('iframe');
  readonly messages: FlowRecord[] = [];
  readonly dispose = vi.fn(() => this.pair.port1.close());
  private generation = 0;
  private ordinal = 0;
  native = false;

  constructor(readonly options: Options = {}) {
    openPorts.add(this.pair.port1);
    openPorts.add(this.pair.port2);
    this.pair.port2.onmessage = event => {
      const row = event.data instanceof ArrayBuffer ? decodeRecord(event.data) : decodeNative(event.data);
      this.messages.push(row);
      if (row.op !== Op.Open || options.silent) return;
      this.generation = row.generation;
      this.native = (row.meta as { carrier?: string }).carrier === 'native';
      this.post({ op: Op.Ready, id: 0, meta: { profile: AUDIO_PROFILE, minor: 0,
        ...(this.native && { carrier: 'native' }),
        capacity: options.capacity ?? (this.native ? 51 : 256), maxBytes: options.maxBytes ?? 4096,
        description: options.ready ?? (options.signal ? identity : hello),
      } });
      if (options.signal) this.signal(options.signal);
    };
  }

  get iframe(): FrameBinding {
    return { port: this.pair.port1, frame: this.frame, dispose: this.dispose, forward: () => this.pair.port1 };
  }

  get work() { return this.messages.filter(row => row.op === Op.Work); }
  get controls() { return this.messages.filter(row => row.op === Op.Signal); }

  mount(host: DeviceHost, fields: Partial<DeviceMountOptions> = {}) {
    const applicationPin = this.options.reviewed ? (this.options.wasm ? 'e' : 'b').repeat(64) : undefined;
    if (this.options.wasm) {
      vi.mocked(mountWasm).mockResolvedValueOnce({
        description: this.options.descriptor ?? identity, port: this.pair.port1, dispose: this.dispose,
      });
    } else vi.mocked(mountIframe).mockResolvedValueOnce(this.iframe);
    return host.mount('instance', this.options.wasm ? Uint8Array.of(0, 1) : '<title>Tone</title>',
      { protocol: 'flow', title: 'Tone', hash: applicationPin ?? hash, applicationPin, ...fields });
  }

  /** Drain the introduction and matching configuration before giving the test the handle. */
  async mountReady(host: DeviceHost, fields: Partial<DeviceMountOptions> = {}, expectedHello: unknown = expect.objectContaining({ type: 'hello' })) {
    const handle = await this.mount(host, fields);
    const handshake = vi.fn();
    handle.onMessage(handshake);
    await this.configure(handle, fields.rate);
    await until(() => expect(handshake.mock.calls).toEqual([
      [expectedHello], [{ type: 'ready' }],
    ]));
    return handle;
  }

  private post(fields: Omit<FlowRecord, 'generation'>) {
    const bytes = encodeRecord({ ...fields, generation: this.generation });
    this.pair.port2.postMessage(bytes, [bytes]);
  }
  signal(meta: unknown, data?: Uint8Array) { this.post({ op: Op.Signal, id: ++this.ordinal, meta, data }); }
  close() { this.post({ op: Op.Close, id: 0 }); }

  async configure(handle: DeviceHandle, sampleRate = configure.sampleRate) {
    const index = this.controls.length;
    const command = { ...configure, sampleRate };
    handle.send(command);
    await until(() => expect(this.controls[index]?.meta).toEqual(command));
    this.signal({ type: 'ready' });
  }

  stage(meta: unknown, data?: Uint8Array) {
    return encodeRecord({ op: Op.Signal, generation: this.generation, id: ++this.ordinal, meta, data });
  }

  reply(index: number, peak = 0.25, changes?: Partial<FlowRecord>) {
    const { id, start, count } = this.work[index]!;
    const pcm = new Float32Array(2 * count!).fill(peak);
    const result = { op: Op.Result, id, start, count, data: new Uint8Array(pcm.buffer), meta: { ms: 0.1 }, ...changes };
    if (!this.native) return this.post(result);
    const packet = packNative({ carrier: 'native', generation: this.generation, elapsedMs: 0.1, ...result });
    this.pair.port2.postMessage(packet.body, packet.transfers);
  }

  async expectWork(count: number) {
    await until(() => expect(this.work).toHaveLength(count));
  }
}
