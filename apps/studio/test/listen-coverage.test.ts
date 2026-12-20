import { expect, it } from 'vitest';
import type { AudioEvent } from '../src/audio/backend.ts';
import { Studio } from '../src/audio/studio.ts';

interface Capture {
  id: number; track: number | null; start: number; received: number; frame: number | null; songTick: number | null;
  pcm: Float32Array; allowGaps: boolean; missingFrames: number;
  gains: Map<number, [number, number, number, number]>; finish: (error?: string) => void;
}
interface StudioHarness {
  listening: Capture | null;
  scheduler: { songTickAtFrame(frame: number): number };
  gains: { rings: number[] };
  acceptListenBlock(message: Extract<AudioEvent, { t: 'listen' }>): void;
}

function capture(allowGaps: boolean) {
  let error: string | undefined;
  const value: Capture = {
    id: 1, track: 0, start: 0, received: 0, frame: null, songTick: null, pcm: new Float32Array(512 * 2),
    allowGaps, missingFrames: 0, gains: new Map(), finish: reason => { error = reason; },
  };
  return { value, error: () => error };
}

function studioFor(current: Capture): StudioHarness {
  const studio = Object.create(Studio.prototype) as StudioHarness;
  studio.listening = current;
  studio.scheduler = { songTickAtFrame: () => 0 };
  studio.gains = { rings: [] };
  return studio;
}

const block = (missingFrames: number) => ({ t: 'listen' as const, id: 1, frame: 0, data: new Float32Array(1024), missingFrames });

it('rejects gapped captures by default and returns explicit gap counts when opted in', () => {
  const strict = capture(false);
  studioFor(strict.value).acceptListenBlock(block(128));
  expect(strict.error()).toMatch(/missing block/);
  expect(strict.value.received).toBe(0);

  const diagnostic = capture(true);
  studioFor(diagnostic.value).acceptListenBlock(block(128));
  expect(diagnostic.error()).toBeUndefined();
  expect(diagnostic.value.missingFrames).toBe(128);
  expect(diagnostic.value.received).toBe(512);
});

it('keeps older gap-free listen events compatible', () => {
  const current = capture(false);
  studioFor(current.value).acceptListenBlock({ t: 'listen', id: 1, frame: 0, data: new Float32Array(1024) });
  expect(current.error()).toBeUndefined();
  expect(current.value.missingFrames).toBe(0);
  expect(current.value.received).toBe(512);
});

it('writes complete strips in place and preserves the full ramp slope in a partial tail', () => {
  const {value,error} = capture(false);
  value.pcm = new Float32Array((512 + 17) * 2);
  value.gains.set(0,[0,1,1,0]);
  value.gains.set(512,[1,0,0,1]);
  const studio = studioFor(value);
  const input = new Float32Array(1024).fill(1);
  studio.acceptListenBlock({...block(0),frame:0,raw:true,data:input});
  studio.acceptListenBlock({...block(0),frame:512,raw:true,data:input});
  expect(error()).toBeUndefined();
  expect([...value.pcm.slice(1022,1028)]).toEqual([511/512,1/512,1,0,511/512,1/512]);
  expect([...value.pcm.slice(-2)]).toEqual([496/512,16/512]);
  expect(input.every(v => v === 1)).toBe(true);
});
