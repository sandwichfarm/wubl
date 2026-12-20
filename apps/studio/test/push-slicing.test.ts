import { describe, expect, it, vi } from 'vitest';
import { emptyProject, meterMap, type Clip } from '@wubl/engine';
import { newAudioClip, patchAudio, sliceClip, slicePoints, withSampler, type AudioPatch, type SliceMode } from '../src/audio-clips.ts';
import type { SliceResult } from '../src/audio-work.ts';
import { PushSurface } from '../src/push/surface.ts';
import type { Layout, Store } from '../src/state.svelte.ts';

const audio = () => newAudioClip('LOOP', {
  sample: 'sha256:' + 'a'.repeat(64), frames: 96000, start: 0, gain: 0, bpm: 120,
}, 120);

/** Real clip transforms, a call log in place of sample storage and the audio engine. */
function rig(model: 'push1' | 'push2' = 'push2') {
  const project = { ...withSampler(emptyProject(), 0) };
  const replace = (clip: Clip) => {
    const [t, ...rest] = project.tracks;
    project.tracks = [{ ...t!, slots: [clip, ...t!.slots.slice(1)] }, ...rest];
  };
  replace(audio());
  const s = {
    project, track: 0, scene: 0, bus: null, projectEpoch: 0, selectedRegion: null as { clip: Clip } | null,
    meter: meterMap(), cue: 0, octave: 4, velocity: 0.8, tracks: [], selectedDevice: null,
    get selectedTrack() { return this.project.tracks[this.track]!; },
    get selectedClip() { return this.selectedRegion?.clip ?? this.selectedTrack.slots[this.scene] ?? null; },
    isDrumTrack: () => false,
    layout: { bottom: { open: false, view: null, max: false }, centre: { view: 'groove' } } as Layout,
    setLayout(fn: (l: Layout) => Layout) { this.layout = fn(this.layout); },
    flash: vi.fn(), createClip: vi.fn(), duplicateClip: vi.fn(), placeClip: vi.fn(), placeScene: vi.fn(),
    setAudio: vi.fn((_track: number, _slot: number, patch: AudioPatch, _key?: string) => {
      replace(patchAudio(project.tracks[0]!.slots[0]!, patch, 120));
      return { ok: true };
    }),
    sliceClip: vi.fn(async (_track: number, _slot: number, mode: SliceMode, _snap: boolean): Promise<SliceResult> => {
      const c = project.tracks[0]!.slots[0]!;
      const points = slicePoints(c, mode);
      if (typeof points === 'string') return { ok: false, reason: points };
      const next = sliceClip(c, points, 120);
      replace(next);
      return { ok: true, slices: next.audio?.slices?.length ?? 0 };
    }),
  };
  const surface = new PushSurface(s as unknown as Store, model);
  const send = (cc: number, value: number) => surface.handle([176, cc, value]);
  const tap = (cc: number) => { send(cc, 127); send(cc, 0); };
  const chord = (held: number, cc: number) => { send(held, 127); tap(cc); send(held, 0); };
  return { s, surface, replace, send, tap, chord, frame: () => surface.frame() };
}

describe.each(['push1', 'push2'] as const)('%s sample page', model => {
  it('requires Shift, routes all eight cuts, opens STEPS and returns to WAVE without erasing an unsliced clip', async () => {
    const { s, tap, chord, frame } = rig(model);
    if (model === 'push2') tap(35);
    else chord(49, 113);
    expect(frame().lines[0]).toContain('SLICE');
    expect(frame().buttons[50]).toBe('white');
    expect(frame().buttons[35]).toBe('white');
    expect(s.layout.bottom).toMatchObject({ view: 'wave', open: true });
    for (let i = 102; i < 110; i++) tap(i);
    expect(s.flash).toHaveBeenLastCalledWith(expect.stringContaining('Shift'));
    chord(49, 109);
    expect(s.sliceClip).not.toHaveBeenCalled();
    chord(49, 102);
    await Promise.resolve();
    expect(s.flash).toHaveBeenLastCalledWith('the sample is not loaded');
    for (const [i, count] of [4, 8, 16, 4, 8, 16].entries()) {
      chord(49, 103 + i);
      await Promise.resolve();
      expect(s.selectedClip?.notes).toHaveLength(count);
      expect(s.layout.bottom.view).toBe('steps');
      expect(s.flash).toHaveBeenLastCalledWith(`${count} slices`);
      expect(frame().padText[56]).toBe('SL 1');
    }
    chord(49, 109);
    await Promise.resolve();
    expect(s.sliceClip.mock.calls.map(args => args[2])).toEqual(['transients', 4, 8, 16, '1/4', '1/8', '1/16', 'off']);
    expect(s.layout.bottom.view).toBe('wave');
    expect(s.flash).toHaveBeenLastCalledWith('Slices off');
    expect(s.selectedClip?.notes).toHaveLength(1);
  });

  it('uses a single clip gain gesture, toggles reverse both ways and applies zero snap only to cuts', async () => {
    const { s, send, chord, frame } = rig(model);
    chord(49, 113);
    expect(frame().encoderLabels).toEqual(['Gain', 'Reverse', 'Snap', 'Velocity', 'Grid', 'Launch', 'Swing', 'Cue']);
    send(71, 2);
    send(49, 127); send(71, 127); send(49, 0);
    expect(s.selectedClip?.audio?.gain).toBe(0.9);
    const key = 'push:gain:' + s.selectedClip?.id;
    expect(s.setAudio.mock.calls.map(args => args[3])).toEqual([key, key]);
    send(72, 1);
    expect(s.selectedClip?.audio?.reverse).toBe(true);
    send(72, 127);
    expect(s.selectedClip?.audio?.reverse).toBeFalsy();
    send(73, 1);
    expect(frame().encoderValues[2]).toBe('Zero');
    chord(49, 104);
    await Promise.resolve();
    chord(49, 109);
    expect(s.sliceClip.mock.calls).toEqual([[0, 0, 8, true], [0, 0, 'off', false]]);
  });

  it('consumes clip modifiers in Note without switching grid or firing tap actions', () => {
    const { s, chord, frame } = rig(model);
    chord(49, 113);
    for (const key of [87, 88]) {
      chord(key, 43);
      chord(key, 104);
    }
    expect(frame().encoderValues[4]).toBe('1/16');
    expect(s.duplicateClip).not.toHaveBeenCalled();
    expect(s.createClip).not.toHaveBeenCalled();
    expect(s.sliceClip).not.toHaveBeenCalled();
  });
});

it('refuses independent regions, frozen tracks and empty slots', () => {
  const { s, tap, frame } = rig();
  s.selectedRegion = { clip: audio() };
  tap(35);
  s.selectedRegion = null;
  s.scene = 1;
  tap(35);
  s.scene = 0;
  s.project = { ...s.project, tracks: [{ ...s.selectedTrack, frozen: { sample: 'render', frames: 1 } }] };
  tap(35);
  expect(s.flash).toHaveBeenCalledTimes(3);
  expect(s.layout.bottom.open).toBe(false);
  expect(frame().buttons[51]).toBe('white');
});

it('does not redirect the pending action to a replacement clip or placement command', () => {
  const { s, tap, chord, replace, frame, send } = rig();
  tap(35);
  replace(audio());
  chord(49, 108);
  chord(49, 109);
  send(71, 3);
  expect(frame().lines[0]).toContain('RESELECT');
  expect(s.sliceClip).not.toHaveBeenCalled();
  expect(s.setAudio).not.toHaveBeenCalled();
  expect(s.placeClip).not.toHaveBeenCalled();
  expect(s.placeScene).not.toHaveBeenCalled();
});

it('rejects overlapping sample operations and ignores a stale completion after changing selection', async () => {
  const { s, tap, chord, send, frame } = rig();
  let finish!: (result: SliceResult) => void;
  const request = new Promise<SliceResult>(resolve => { finish = resolve; });
  s.sliceClip.mockReturnValueOnce(request);
  tap(35);
  chord(49, 102);
  chord(49, 106);
  send(71, 3);
  expect(s.sliceClip).toHaveBeenCalledOnce();
  expect(s.setAudio).not.toHaveBeenCalled();
  expect(frame().lines[0]).toContain('SLICE WAIT');
  s.scene = 1;
  finish({ ok: true, slices: 4 });
  await request;
  expect(s.layout.bottom.view).toBe('wave');
});
