import { afterEach, expect, it, vi } from 'vitest';
import * as engine from '@wubl/engine';
import { BLOCK, Studio } from '../src/audio/studio.ts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('plans once per block across frozen stems, including mid-block tempo changes and different sample tails', async () => {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('AudioContext', class {});
  const project = engine.emptyProject();
  const lengths = [2400, 700, 1600];
  const tracks = lengths.map((frames, i) => ({
    ...project.tracks[i]!,
    frozen: { sample: 'stem-' + i, frames },
    slots: [engine.emptyClip(), ...project.tracks[i]!.slots.slice(1)],
  }));
  const arrangement = {
    ...engine.emptyArrangement(tracks.length),
    lanes: tracks.map(() => [engine.newRegion(0, 0, 96)]),
    tempo: [{ tick: 16, bpm: 60 }, { tick: 32, bpm: 240 }],
  };
  const studio = new Studio({ ...project, tracks, arrangement, bpm: 120 }, {} as HTMLElement);
  const inputs = lengths.map((frames, i) => Float32Array.from({ length: 2 * frames }, (_, j) => (j + i) / 8192));
  for (const [i, input] of inputs.entries()) studio.holdFrozen('stem-' + i, input);
  const reader = vi.spyOn(engine, 'frozenBlockReader');
  const stems = tracks.map((_, i) => ({ only: new Set([i]), tap: 'post-fx' as const }));
  const render = await studio.renderBuffers({ startTick: 4, endTick: 64 }, 0, stems, undefined, { isolate: new Set(tracks.keys()) });
  // Source frames 100 through 1599. Tempo changes at output frames 300 and 1100.
  expect(render.bodyFrames).toBe(1500);
  expect(reader).toHaveBeenCalledTimes(Math.ceil(1500 / BLOCK));
  for (const [i, input] of inputs.entries()) {
    const expected = new Float32Array(2 * 1500);
    expected.set(input.subarray(2 * 100, 2 * 1600));
    expect(render.pcm[i]).toEqual(expected);
  }
});
