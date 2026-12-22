import { afterEach, expect, it, vi } from 'vitest';
import { emptyArrangement, emptyClip, emptyProject, encodeWav, newRegion } from '@wubl/engine';
import { Studio } from '../src/audio/studio.ts';

const range = { startTick: 32, endTick: 544 }; // 12,800 frames at 120 BPM.
const body = 12800;
const tail = 240;

function frozenStudio() {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('AudioContext', class {});
  vi.stubGlobal('scheduler', { yield: async () => Promise.resolve() });
  const project = emptyProject();
  const tracks = project.tracks.slice(0, 2).map((track, i) => ({
    ...track, volume: 0, pan: 0,
    slots: [emptyClip(), ...track.slots.slice(1)],
    frozen: { sample: 'pcm' + i, frames: 24000 },
  }));
  const arrangement = { ...emptyArrangement(2), lanes: tracks.map(() => [newRegion(0, 0, 960)]) };
  const studio = new Studio({ ...project, tracks, arrangement, bpm: 120, masterVolume: 0 }, {} as HTMLElement);
  for (const [i, level] of [0.125, -0.0625].entries()) {
    const pcm = new Float32Array(2 * 24000).fill(level);
    pcm.fill(0.5, 0, 2 * 800); // Pre-roll must stay out of an export starting at tick 32.
    studio.holdFrozen('pcm' + i, pcm);
  }
  return studio;
}

afterEach(() => vi.unstubAllGlobals());

it('mixes once, then encodes the master and requested stems in order with identical tails', async () => {
  const studio = frozenStudio();
  const mix = vi.spyOn(studio, 'renderBuffers');
  const missing = vi.fn();
  const files = await studio.exportStems(range, tail / 48000, [1, 0, 1], undefined, true, { onMissing: missing });
  expect(mix).toHaveBeenCalledOnce();
  expect(missing).not.toHaveBeenCalled();
  expect(files).toHaveLength(4);
  for (const [i, level] of [0.0625, -0.0625, 0.125, -0.0625].entries()) {
    const pcm = new Float32Array(2 * (body + tail));
    pcm.fill(level, 0, 2 * body);
    const file = files[i]!;
    expect(file.type).toBe('audio/wav');
    expect(Buffer.compare(Buffer.from(await file.arrayBuffer()), Buffer.from(encodeWav(pcm, 48000)))).toBe(0);
  }
});

it('drops cancelled rows and releases the renderer for the next isolated bounce', async () => {
  const studio = frozenStudio();
  const stop = new AbortController();
  const job = studio.exportStems(range, 0, [0, 1], () => stop.abort(), false, { signal: stop.signal });
  await expect(job).rejects.toMatchObject({ diagnostic: { error: 'cancelled', stage: 'rendering', progress: {
    rendered_frames: 512, total_frames: body, last_completed_block: 0,
  } } });
  expect(studio.exporting).toBe(false);
  const only = new Set([0]);
  const bounce = await studio.renderBuffers(range, 0, [{ only, tap: 'post-fx' }], undefined, { isolate: only });
  expect(bounce.pcm[0]?.length).toBe(body * 2);
  expect(bounce.pcm[0]?.every(sample => sample === 0.125)).toBe(true);
});
