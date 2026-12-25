import { afterEach, expect, it, vi } from 'vitest';

interface Data {
  t: string;
  data: Float32Array;
  peak: number;
  sampleRate: number;
}

class Port {
  onmessage?: (event: { data: { t: string } }) => void;
  records: Data[] = [];
  postMessage(message: Data, transfer: ArrayBuffer[]) {
    this.records.push(structuredClone(message, { transfer }));
  }
}

interface Processor {
  port: Port;
  process(inputs: Float32Array[][]): boolean;
}

let Capture: new () => Processor;

async function start() {
  vi.stubGlobal('AudioWorkletProcessor', class { readonly port = new Port(); });
  vi.stubGlobal('registerProcessor', (name: string, processor: typeof Capture) => {
    expect(name).toBe('wubl-capture');
    Capture = processor;
  });
  vi.stubGlobal('sampleRate', 48000);
  await import('../src/' + 'capture.ts');
  return new Capture();
}

afterEach(() => vi.unstubAllGlobals());

it('duplicates mono, carries short input across quanta and transfers independent blocks', async () => {
  const capture = await start();
  expect(capture.process([])).toBe(true);
  expect(capture.process([[]])).toBe(true);
  capture.process([[new Float32Array(257).fill(-0.25)]]);
  expect(capture.port.records).toHaveLength(0);
  capture.process([[new Float32Array(255).fill(0.5)]]);
  capture.process([[new Float32Array(512).fill(0.01)]]);
  expect(capture.port.records).toHaveLength(2);
  const [a, b] = capture.port.records;
  expect(a).toMatchObject({ t: 'live', sampleRate: 48000, peak: 0.5 });
  expect(a!.data.slice(0, 514).every(s => s === -0.25)).toBe(true);
  expect(a!.data.slice(514).every(s => s === 0.5)).toBe(true);
  expect(b!.peak).toBe(Math.fround(0.01));
  expect(b!.data.buffer).not.toBe(a!.data.buffer);
});

it('reports the louder stereo channel and stops on explicit disarm', async () => {
  const capture = await start();
  capture.port.onmessage?.({ data: { t: 'unknown' } });
  expect(capture.process([[new Float32Array(512).fill(0.25), new Float32Array(512).fill(-0.75)]])).toBe(true);
  const block = capture.port.records[0]!;
  expect(block.peak).toBe(0.75);
  expect(block.data.slice(0, 4)).toEqual(Float32Array.of(0.25, -0.75, 0.25, -0.75));
  capture.port.onmessage?.({ data: { t: 'stop' } });
  expect(capture.process([])).toBe(false);
});
