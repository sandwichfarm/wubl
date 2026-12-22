import { readFileSync } from 'node:fs';
import { expect, vi } from 'vitest';
import { RINGS } from '@wubl/engine/mix';

import type { Source } from '../src/memory.ts';

export const BLOCK = 512;
export const Q = 128;
const bytes = readFileSync(process.env.WUBL_COVERAGE_WORKLET ?? new URL('../src/generated/mixer.wasm', import.meta.url));
export const module = new WebAssembly.Module(bytes);

type Reply =
  | { t: 'ready'; engine: string; version: number }
  | { t: 'pcmReady'; track: number; token: number }
  | { t: 'clock'; frame: number }
  | { t: 'meters'; frame: number; peaks: number[]; master: number[]; starved: number[] }
  | { t: 'listen'; frame: number; id: number; data: Float32Array; raw: boolean; missingFrames: number };

class Port {
  onmessage?: (message: { data: unknown }) => void;
  posted: Reply[] = [];
  postMessage(message: Reply, transfer: ArrayBuffer[] = []) {
    this.posted.push(structuredClone(message, { transfer }));
  }
  receive(data: unknown) { this.onmessage?.({ data }); }
}

interface Mixer {
  port: Port;
  process(input: Float32Array[][], output: Float32Array[][]): boolean;
}

let Mixer: new (options: { processorOptions: Source }) => Mixer;

export async function setup(source: 'module' | 'bytes' = 'module', rate = 48000) {
  vi.stubGlobal('AudioWorkletProcessor', class { readonly port = new Port(); });
  vi.stubGlobal('registerProcessor', (_: string, process: typeof Mixer) => { Mixer = process; });
  vi.stubGlobal('sampleRate', rate);
  vi.stubGlobal('currentFrame', 0);
  await import('../src/mixer.ts');
  const processorOptions = source === 'module' ? { module } : { bytes: Uint8Array.from(bytes).buffer };
  const mixer = new Mixer({ processorOptions });
  const worker = new Port();
  const send = (command: unknown) => mixer.port.receive(command);
  send({ t: 'gains', gains: new Float32Array(RINGS * 2).fill(1), master: 1 });
  send({ t: 'expectTracks', mask: [1] });
  send({ t: 'mixerPort', port: worker });

  const render = (frame: number, size = Q) => {
    vi.stubGlobal('currentFrame', frame);
    const channels = [new Float32Array(size), new Float32Array(size)] as const;
    mixer.process([], [[...channels]]);
    return channels;
  };

  const block = (t0: number) => {
    const stereo = new Float32Array(BLOCK * 2);
    for (let frame = t0; frame < t0 + BLOCK; frame += Q) {
      render(frame).forEach((channel, i) => stereo.set(channel, (frame - t0) * 2 + Q * i));
    }
    return stereo;
  };

  return {
    send,
    worker,
    mixer,
    render,
    block,
    replies: mixer.port.posted,
    workerBlock(token: number, t0: number, value: number) {
      worker.receive({ t: 'blk', track: 0, token, t0, data: new Float32Array(BLOCK * 2).fill(value) });
    },
    pcm(t0: number, value: number) {
      send({ t: 'blk', track: 0, t0, data: new Float32Array(BLOCK * 2).fill(value) });
    },
    expectBlock(t0: number, value: number) {
      expect(block(t0).every(sample => sample === value)).toBe(true);
    },
    starvation() {
      return mixer.port.posted.findLast(message => message.t === 'meters')?.starved?.[0];
    },
  };
}
