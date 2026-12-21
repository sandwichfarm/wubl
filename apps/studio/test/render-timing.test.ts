import { describe, expect, it, vi } from 'vitest';
import { emptyArrangement, emptyClip, emptyProject, frameAt, newRegion, SAMPLE_RATE, sceneBarTicks, TICKS_PER_BAR, type Clip, type Project } from '@wubl/engine';
import { rangeOf, EARS_TOOLS } from '../src/agent/tools-ears.ts';
import { AudioWork } from '../src/audio-work.ts';
import type { RenderWhat } from '../src/audio/studio.ts';
import { plan, render } from '../src/ears.ts';
import { plan as exportPlan, seconds, wavBytes } from '../src/export.ts';
import type { Store } from '../src/state.svelte.ts';

const sixEight = { beats: 6, unit: 8 } as const;
const sevenEight = { beats: 7, unit: 8, groups: [2, 2, 3] } as const;

function fixture(clips: readonly Clip[]) {
  const project = emptyProject();
  const p: Project = {
    ...project,
    bpm: 123,
    tracks: project.tracks.map((t, i) => {
      const clip = clips[i];
      return clip ? {
        ...t,
        instrument: { id: `test-${i}`, kind: 'test', params: {} },
        slots: t.slots.map((c, r) => r === 0 ? clip : c),
      } : t;
    }),
  };
  const renderBuffers = vi.fn(async (what: RenderWhat, tail: number) => {
    if (!Array.isArray(what) || !('lengthTicks' in what[0]!)) throw new Error('expected a tick-exact scene plan');
    const bodyFrames = frameAt({ tick0: 0, frame0: 0, bpm: p.bpm }, what[0]!.lengthTicks, SAMPLE_RATE);
    const frames = bodyFrames + Math.round(tail * SAMPLE_RATE);
    return { bodyFrames, frames, sampleRate: SAMPLE_RATE, pcm: [new Float32Array(frames * 2)], skipped: [], reports: [] };
  });
  const state = {
    project: p,
    scene: 0,
    devices: [],
    studio: { health: () => [], exporting: false, renderBuffers },
    edit(fn: (project: Project) => Project) { this.project = fn(this.project); },
    select: vi.fn(),
    flash: vi.fn(),
  };
  return { state, store: state as unknown as Store, renderBuffers };
}

const compound = () => [
  { ...emptyClip('Six'), lengthTicks: 2880, meter: sixEight },
  { ...emptyClip('Seven'), lengthTicks: 3360, meter: sevenEight },
];

describe('export timing', () => {
  it('estimates the exact WAV duration and file size in the export window', () => {
    const { store, state } = fixture([compound()[1]!]);
    state.project = { ...state.project, bpm: 120 };
    const job = exportPlan(store, 'scene');
    if (typeof job === 'string') throw new Error(job);
    const duration = seconds(store, job, 2);
    expect(duration).toBe(9);
    expect(wavBytes(duration)).toBe(44 + 9 * SAMPLE_RATE * 4);
  });

  it('repeats exact passes of the longest clip and skips empty rows', () => {
    const { store, state } = fixture(compound());
    state.project = { ...state.project, tracks: state.project.tracks.map((t, i) => i ? t : {
      ...t, slots: t.slots.map((c, r) => r === 2 ? emptyClip('Common') : c),
    }) };
    const sequence = [{ row: 0, lengthTicks: 6720 }, { row: 2, lengthTicks: 2 * TICKS_PER_BAR }];
    expect(exportPlan(store, 'song')).toEqual(sequence);
    expect(exportPlan(store, 'scenes')).toEqual(sequence);
    expect(exportPlan(store, 'scene')).toEqual([{ row: 0, lengthTicks: 13440 }]);
    state.scene = 1;
    expect(exportPlan(store, 'scene')).toMatch(/nothing to export/);
  });

  it('uses the timeline for a song with regions and respects its grid when a scene has none', () => {
    const { store, state } = fixture([emptyClip()]);
    const arrangement = {
      ...emptyArrangement(), meter: [{ bar: 2, ...sevenEight }],
      lanes: [[newRegion(0, TICKS_PER_BAR, 3360)]],
      loop: { on: true, startTick: TICKS_PER_BAR, endTick: 7200 },
    };
    state.project = { ...state.project, arrangement };
    Object.assign(store, { hasTimeline: true, arrangement });
    expect(exportPlan(store, 'song')).toEqual({ endTick: 7200 });
    expect(exportPlan(store, 'loop')).toEqual({ startTick: TICKS_PER_BAR, endTick: 7200 });
    expect(exportPlan(store, 'scenes')).toEqual([{ row: 0, lengthTicks: 2 * TICKS_PER_BAR }]);
    expect(sceneBarTicks(store.project, 0, 0)).toBe(TICKS_PER_BAR);
    expect(sceneBarTicks(store.project, 0, TICKS_PER_BAR)).toBe(3360);
  });
});

describe('preview timing', () => {
  it('rejects impossibly long previews before enumerating bars', () => {
    const { store } = fixture([{ ...emptyClip(), lengthTicks: Number.MAX_SAFE_INTEGER }]);
    expect(() => plan(store, { kind: 'clip', track: 0, slot: 0 })).toThrow(/at most 180 s/);
    expect(() => plan(store, { kind: 'bars', from: 1, to: 4096 })).toThrow(/at most 180 s/);
  });

  it('uses the longest clip for the scene and the scene grid for explicit bar counts', () => {
    const { store } = fixture(compound());
    expect(plan(store, { kind: 'scene', row: 0 })).toMatchObject({
      what: [{ row: 0, lengthTicks: 3360 }], ticks: [0, 2880, 3360], firstBar: 1,
    });

    const renderPreview = EARS_TOOLS.find((tool) => tool.name === 'render_preview');
    expect(renderPreview?.inputSchema.properties.range).toMatchObject({
      properties: { bars: { anyOf: [expect.objectContaining({ type: 'array' }), expect.objectContaining({ type: 'integer' })] } },
    });
    expect(plan(store, rangeOf(store, { scene: 1, bars: 2 }))).toMatchObject({
      what: [{ row: 0, lengthTicks: 5760 }], ticks: [0, 2880, 5760],
    });
  });

  it('uses the renderer frame conversion and distinguishes the clip and scene grids', async () => {
    const { store, renderBuffers } = fixture(compound());
    const scene = await render(store, { kind: 'scene', row: 0 }, { stems: false, tail: 0.1 });
    const clip = await render(store, { kind: 'clip', track: 1, slot: 0 }, { stems: false, tail: 0.1 });
    expect(scene.bars).toEqual([0, 70243, 81951]);
    expect(clip.bars).toEqual([0, 81951]);
    expect(clip.master.length / 2).toBe(81951 + 4800);
    expect(renderBuffers).toHaveBeenCalledTimes(2);
  });

  it('keeps edits made while comparing a saved variant, even if its render fails', async () => {
    const { store, state, renderBuffers } = fixture([emptyClip('Live')]);
    const saved = { ...state.project, bpm: 90 };
    const live: Project = { ...state.project, context: { variants: [{ id: 'a', name: 'A', project: saved, by: 'agent', at: 1 }] } };
    state.project = live;
    Object.assign(store, { swapProject: state.edit });
    renderBuffers.mockImplementationOnce(async () => {
      state.edit(p => ({ ...p, name: 'my edit' }));
      throw new Error('module stopped');
    });
    const compare = EARS_TOOLS.find(t => t.name === 'compare_audio')!;
    await expect(compare.run(store, { variants: ['A'], include_now: false, range: { scene: 1 } })).rejects.toThrow('module stopped');
    expect(state.project).toEqual({ ...live, name: 'my edit' });
    expect(renderBuffers).toHaveBeenCalledWith(
      expect.any(Array), 0, [{ only: null }], undefined, expect.objectContaining({ project: expect.objectContaining({ bpm: 90 }) }),
    );
  });

  it('retains the ordinary 4/4 bar grid', () => {
    const { store } = fixture([emptyClip('Common', 2)]);
    const expected = { what: [{ row: 0, lengthTicks: 2 * TICKS_PER_BAR }], ticks: [0, TICKS_PER_BAR, 2 * TICKS_PER_BAR] };
    expect(plan(store, { kind: 'scene', row: 0 })).toMatchObject(expected);
    expect(plan(store, { kind: 'clip', track: 0, slot: 0 })).toMatchObject(expected);
  });
});

describe('bounce timing', () => {
  it.each([
    { source: 'clip', lengthTicks: 3360, meter: sevenEight },
    { source: 'scene', lengthTicks: 3360, meter: sixEight },
  ] as const)('preserves the $source duration and meter in the new clip', async ({ source, lengthTicks, meter }) => {
    const { store, state, renderBuffers } = fixture(compound());
    const audio = new AudioWork(store);
    vi.spyOn(audio, 'projectChanged').mockImplementation(() => {});
    const tail = 0.1;
    const result = await audio.bounce({ what: source, ...(source === 'clip' ? { track: 1, slot: 0 } : { row: 0 }), into: { track: 2, slot: 0 }, tail });
    expect(result).toMatchObject({ ok: true, track: 2, slot: 0 });
    expect(renderBuffers).toHaveBeenCalledWith(
      [{ row: 0, lengthTicks }],
      tail,
      source === 'clip' ? [{ only: new Set([1]), tap: 'post-fx' }] : [{ only: null, tap: 'post-fader' }],
      expect.any(Function),
    );
    expect(state.project.tracks[2]?.slots[0]).toMatchObject({
      lengthTicks, meter, notes: [{ tick: 0, dur: lengthTicks }], audio: { frames: 81951 + 4800 },
    });
  });
});
