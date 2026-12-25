import { beforeEach, expect, it, vi } from 'vitest';
import { emptyArrangement, emptyClip, newRegion, SAMPLE_RATE, TICKS_PER_BAR as BAR } from '@wubl/engine';
import { dispatch, editingSong, runTool, tone } from './agent-dispatch.ts';
import { clearRenderCache } from '../src/ears.ts';

beforeEach(clearRenderCache);

function studio() {
  const s = editingSong();
  s.edit(p => ({ ...p, bpm: 120 }), { label: 'session' });
  Object.assign(s.studio, { health: () => [] });
  const render = vi.mocked(s.studio.renderBuffers).mockImplementation(async (what, _tail, outs, _update, opts) => {
    const ticks = 'endTick' in what ? what.endTick - (what.startTick ?? 0)
      : what.reduce((n, scene) => n + ('bars' in scene ? scene.bars * BAR : scene.lengthTicks), 0);
    const frames = Math.round(ticks * 2 * SAMPLE_RATE / BAR);
    const hz = (opts?.project ?? s.project).tracks[0]!.pan ? 330 : 220;
    return { frames, bodyFrames: frames, sampleRate: SAMPLE_RATE, pcm: outs.map(() => tone(frames, hz)), skipped: [], reports: [] };
  });
  return { s, render };
}

it('picks the current scene, arranged bars and active loop in that order as the session grows', async () => {
  const { s, render } = studio();
  s.scene = 2;
  const preview = (range?: object) => dispatch(s, 'render_preview', { range, fresh: true });
  const first = await preview();
  expect(first.result).toMatchObject({ label: 'scene 3', first_bar: 1 });
  expect(render.mock.calls[0]![0]).toEqual([{ row: 2, lengthTicks: BAR }]);
  const a = emptyArrangement(s.project.tracks.length);
  const lanes = a.lanes.map((lane, i) => i ? lane : [newRegion(2, 0, BAR * 1.5)]);
  s.edit(p => ({ ...p, arrangement: { ...a, lanes } }), { label: 'arrange' });
  expect((await preview()).result).toMatchObject({ label: 'bars 1–2' });
  const loop = { startTick: BAR, endTick: BAR * 2, on: true };
  s.edit(p => ({ ...p, arrangement: { ...a, lanes, loop } }), { label: 'loop' });
  for (const range of [undefined, { loop: true }]) {
    expect((await preview(range)).result).toMatchObject({ label: 'loop', first_bar: 2 });
    expect(render.mock.calls.at(-1)![0]).toEqual({ startTick: BAR, endTick: BAR * 2 });
  }
  expect(await runTool(s, 'render_preview', { range: { loop: false } }))
    .toMatchObject({ ok: false, error: expect.stringMatching(/exactly one/) });
  expect(render).toHaveBeenCalledTimes(4);
});

it('returns actual PNG and WAV data and compares a stored variant without swapping the live project', async () => {
  const { s, render } = studio();
  await dispatch(s, 'variant', { action: 'save', name: 'Before' });
  s.editTrack(0, track => ({ ...track, pan: .3 }));
  const live = s.project;
  const preview = await dispatch(s, 'render_preview', { stems: false, attach: ['spectrogram', 'audio'] });
  expect(preview.media).toMatchObject([
    { mime: 'image/png', data: expect.stringMatching(/^iVBOR/) },
    { mime: 'audio/wav', data: expect.stringMatching(/^UklGR/), caption: expect.stringContaining('16000 Hz') },
  ]);
  const compared = await dispatch(s, 'compare_audio', { variants: ['before'], attach: ['spectrogram', 'audio'] });
  expect(compared.media).toMatchObject([
    { type: 'image', caption: expect.stringContaining('of now') },
    { type: 'image', caption: expect.stringContaining('of Before') },
  ]);
  expect(compared.result).toMatchObject({ versions: [{ name: 'now' }, { name: 'Before' }] });
  expect(render.mock.calls.at(-1)![4]?.project?.tracks[0]?.pan).toBe(0);
  expect(s.project).toBe(live);
});

it('reports equal bass tones competing across the original song bars without rendering twice', async () => {
  const { s, render } = studio();
  s.addDevice('poly', 0);
  s.addDevice('poly', 1);
  s.renameTrack(0, 'LEAD');
  s.renameTrack(1, 'PAD');
  const preview = await dispatch(s, 'render_preview', { range: { bars: [3, 4] } });
  const { result } = await dispatch(s, 'analyse_audio', { what: 'masking' });
  expect(result).toMatchObject({
    render: s.ears!.id,
    clashes: expect.arrayContaining([expect.objectContaining({
      a: '1 LEAD', b: '2 PAD', band: 'bass', bars: '3–4', severity: 1,
    })]),
    in_time: expect.arrayContaining([expect.objectContaining({
      pair: '1 LEAD / 2 PAD', band: 'bass', bars: '3–4', kind: 'compete', simultaneous: 1, gap_db: 0,
    })]),
  });
  expect(preview.result).toMatchObject({ first_bar: 3, render: s.ears!.id });
  expect(render).toHaveBeenCalledOnce();
});

it('keeps the original stereo rate and song position when attaching a simulated live strip', async () => {
  const s = editingSong();
  const listen = vi.fn(async () => ({ pcm: tone(SAMPLE_RATE / 4), frame: 48_000, songTick: BAR }));
  Object.assign(s.studio, { listen });
  const out = await dispatch(s, 'listen_live', { track: 2, seconds: .25 });
  expect(listen).toHaveBeenCalledWith(.25, 1);
  expect(out.result).toMatchObject({ track: 2, start_frame: 48_000, start_song_tick: BAR, channels: 2 });
  const wav = Buffer.from(out.media![0]!.data, 'base64');
  expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
  expect(wav.readUInt32LE(24)).toBe(SAMPLE_RATE);
  expect(wav.readUInt16LE(22)).toBe(2);
});

it('analyses a clip, the active scene and selected timeline bars using the actual notes', async () => {
  const s = editingSong();
  s.setClip(0, 1, { ...emptyClip('Hook'), notes: [{ tick: 0, pitch: 60, dur: 240, vel: .8 }] });
  s.scene = 1;
  const analyse = async (scope?: object) => (await dispatch(s, 'analyse_music', { scope })).result;
  expect(await analyse()).toMatchObject({ scope: 'scene 2' });
  expect(await analyse({ clip: { track: 1, slot: 2 } })).toMatchObject({ scope: 'clip track 1 slot 2', tracks: [{ notes: 1 }] });
  const a = emptyArrangement(s.project.tracks.length);
  const lanes = a.lanes.map((lane, i) => i ? lane : [newRegion(1, BAR, 2 * BAR)]);
  s.edit(p => ({ ...p, arrangement: { ...a, lanes } }), { label: 'arrange' });
  expect(await analyse()).toMatchObject({ scope: 'timeline bars 1-3', tracks: [{ notes: 2 }] });
  expect(await analyse({ bars: [2, 2] })).toMatchObject({ scope: 'timeline bars 2-2', tracks: [{ notes: 1 }] });
  expect(await runTool(s, 'analyse_music', { scope: { bars: [2] } })).toMatchObject({ ok: false, error: 'scope.bars is [from, to]' });
});

it('validates structured objective criteria before measuring a default scene', async () => {
  const { s, render } = studio();
  const metrics = await dispatch(s, 'objective', { action: 'metrics' });
  expect(metrics.result).toMatchObject({
    metrics: expect.arrayContaining([expect.objectContaining({
      id: 'lufs', unit: 'LUFS', directions: expect.arrayContaining(['target']), default_direction: 'preserve',
    })]),
  });
  const start = (criterion: unknown) => runTool(s, 'objective', { action: 'start', goal: 'hold level', evaluate: [criterion] });
  for (const invalid of [null, {}, { direction: 'sideways' }, { metric: 'lufs', target: 'loud' }]) {
    expect(await start(invalid)).toMatchObject({ ok: false, error: expect.stringContaining('evaluate[0]') });
  }
  expect(render).not.toHaveBeenCalled();
  expect(await start({ metric: 'lufs', direction: 'target', target: -14, tolerance: 1, weight: 2 })).toMatchObject({ ok: true });
  expect(s.project.context?.objectives?.[0]).toMatchObject({ status: 'open', goal: 'hold level', criteria: [{ target: -14, weight: 2 }] });
  expect(render.mock.calls[0]![0]).toEqual([{ row: 0, lengthTicks: BAR }]);
});
