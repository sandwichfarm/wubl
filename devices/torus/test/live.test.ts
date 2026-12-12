import { expect, it } from 'vitest';
import { StageAudio } from '../src/live.ts';
import { definition, stage } from '../src/device.ts';

function feed(fifo: StageAudio, frames: number, level: number) {
  fifo.push(new Float32Array(frames).fill(level), new Float32Array(frames).fill(-level));
}

it('mixes interleaved stereo at the requested offset and re-primes after underrun', () => {
  const fifo = new StageAudio();
  const out = new Float32Array(6).fill(0.5);
  feed(fifo, 2048, 0.25);
  fifo.mix(out, 1, 1);
  expect([...out]).toEqual(Array(6).fill(0.5));
  feed(fifo, 1024, 0.125);
  fifo.mix(out, 1, 1);
  expect([...out]).toEqual([0.5, 0.5, 0.75, 0.25, 0.5, 0.5]);
  fifo.mix(new Float32Array(3076 * 2), 0, 3076);
  feed(fifo, 1024, 0.25);
  fifo.mix(out, 0, 1);
  expect(out[0]).toBe(0.5);
});

it('drops stale audio on stalls and waits for interaction after panic', () => {
  const fifo = new StageAudio();
  const out = new Float32Array(6);
  feed(fifo, 8192, 0.125);
  feed(fifo, 3072, 0.25);
  fifo.mix(out, 0, 1);
  fifo.panic();
  feed(fifo, 3072, 0.25);
  fifo.wake();
  fifo.mix(out, 1, 1);
  feed(fifo, 3072, 0.5);
  fifo.mix(out, 2, 1);
  expect([...out]).toEqual([0.25, -0.25, 0, 0, 0.5, -0.5]);
});

it('bounces scheduled notes without consuming live stage audio', () => {
  const ctx = { sampleRate: 48000, frame: 0, bpm: 120, playing: true, input: null, sidechain: null };
  const proc = definition.create({ ...ctx, blockFrames: 512 });
  const out = new Float32Array(1024);
  stage.wake();
  feed(stage, 3072, 0.125);
  proc.noteOn!(60, 0.9);
  proc.render(out, 0, 512, { ...ctx, offline: true });
  expect(out.some((x) => x !== 0)).toBe(true);
  for (let i = 0; i < out.length; i += 2) expect(out[i]).toBe(out[i + 1]);
  out.fill(0);
  proc.render(out, 0, 512, ctx);
  expect(out[0]! - out[1]!).toBeCloseTo(0.25);
  proc.panic!();
});
