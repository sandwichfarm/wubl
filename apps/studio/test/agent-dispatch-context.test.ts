import { expect, it } from 'vitest';
import { emptyArrangement, emptyClip, newRegion, SAMPLE_RATE, TICKS_PER_BAR as BAR } from '@wubl/engine';
import { dispatch, editingSong, runTool, sampleSong, tone } from './agent-dispatch.ts';

function session() {
  const s = editingSong();
  const clip = emptyClip('HOOK');
  const instrument = { id: 'lead', kind: 'poly', params: { cutoff: 600 } };
  const delay = { id: 'echo', kind: 'fx-delay', params: {} };
  const arrangement = emptyArrangement(s.project.tracks.length);
  const lanes = arrangement.lanes.map((lane, i) => i ? lane : [newRegion(0, 2 * BAR, BAR)]);
  s.edit(p => ({
    ...p, bpm: 115, arrangement: { ...arrangement, lanes, tempo: [{ tick: 2 * BAR, bpm: 120 }] },
    tracks: p.tracks.map((t, i) => i ? t : {
      ...t, name: 'KEYS', instrument, effects: [delay], slots: t.slots.map((c, j) => j ? c : clip),
    }),
  }), { label: 'load keys' });
  s.clearHistory();
  return { s, clip, delay, instrument };
}

it('reports the musician’s scope, including a locked clip, module, parameter and a removed effect', async () => {
  const { s, clip, delay } = session();
  const brief = (action: string, fields = {}) => dispatch(s, 'brief', { action, ...fields });
  await brief('motif', { name: 'Hook', track: 1, slot: 1 });
  expect((await brief('forget_motif', { name: ' hook ' })).result).toMatchObject({ motifs: [] });
  await dispatch(s, 'variant', { action: 'save', name: 'Take' });
  s.editTrack(0, t => ({ ...t, effects: [delay, { ...delay, id: 'retired' }] }));
  for (const id of [clip.id, delay.id, 'lead:cutoff', 'retired']) s.setLock(id, true);
  s.editTrack(0, t => ({ ...t, effects: [delay] }));
  s.agentMode = 'assist';
  const other = s.project.tracks[1]!;
  s.toggleAgentScope(s.project.tracks[0]!.id);
  s.toggleAgentScope(other.id);
  expect((await brief('get')).result).toMatchObject({ may_change: ['track 1 KEYS', `track 2 ${other.name}`] });
  s.toggleAgentScope(other.id);
  expect((await brief('get')).result).toMatchObject({
    variants: ['Take'], may_change: ['track 1 KEYS'],
    locked: ['clip HOOK (track 1 slot 1)', 'fx-delay (track 1 chain 1)', 'param cutoff of poly (track 1 chain 0)', 'retired'],
  });
});

it('derives targets from a stored reference and preserves the chosen profile across edits', async () => {
  const { s, info, read } = await sampleSong(tone(SAMPLE_RATE));
  const targets = (fields: object) => runTool(s, 'brief', { action: 'targets', ...fields });
  await dispatch(s, 'brief', { action: 'set', fields: { title: 'Source' } });
  expect(await targets({ profile: 'ambient', targets: { lufs: { max: -12 } } })).toMatchObject({ ok: true });
  const before = s.project;
  for (const invalid of [[], { gain: { min: 0 } }]) {
    expect(await targets({ targets: invalid })).toMatchObject({ ok: false, error: expect.stringMatching(/target/) });
  }
  read.mockResolvedValueOnce(null);
  expect(await targets({ from_sample: info.name })).toMatchObject({ ok: false, error: expect.stringMatching(/not in this browser/) });
  expect(s.project).toBe(before);
  const measured = await targets({ from_sample: info.name, targets: { true_peak: { max: -1 } } });
  expect(measured).toMatchObject({ ok: true, result: { brief: { targets: {
    from: info.name, profile: 'ambient', true_peak: { max: -1 }, lufs: { min: expect.any(Number), max: expect.any(Number) },
  } } } });
  expect(read).toHaveBeenLastCalledWith(info.id);
  expect(await targets({ clear: true })).toMatchObject({ ok: true });
  expect(s.project.context?.brief).toEqual({ title: 'Source' });
});

it('resizes and moves a section with its regions and a section-relative mix curve', async () => {
  const { s } = session();
  const sections = async (action: string, args = {}) => (await dispatch(s, 'sections', { action, ...args })).result;
  await sections('set', { sections: [{ name: 'Intro', bars: 2 }, { name: 'Hook', bars: 2 }] });
  const grow = await sections('edit', { section: 'intro', name: 'Build', bars: 4, energy: .7, description: 'rising' });
  expect(grow).toMatchObject({ sections: [
    { name: 'Build', bars: 4, energy: .7, description: 'rising' }, { name: 'Hook', start_bar: 5 },
  ] });
  expect(s.arrangement.lanes[0]![0]!.startTick).toBe(4 * BAR);
  await sections('edit', { section: 'Build', bars: 2 });
  await dispatch(s, 'automation', {
    action: 'curve', track: 1, chain: 'mix', param: 'volume', section: 'hook',
    offset_bars: .5, length_bars: 1, from: -12, to: -3,
  });
  const points = () => s.arrangement.automation![0]!.points;
  expect(points()[0]).toEqual({ tick: 2.5 * BAR, value: -12 });
  expect(points().at(-1)).toEqual({ tick: 3.5 * BAR, value: -3 });
  const prior = s.project;
  expect(await runTool(s, 'sections', { action: 'move_to', section: 'Hook', to_bar: 4 }))
    .toMatchObject({ ok: false, error: expect.stringMatching(/inside/) });
  expect(s.project).toBe(prior);
  expect(await sections('move_to', { section: 'Hook', to_bar: 1 }))
    .toMatchObject({ sections: [{ name: 'Hook', start_bar: 1 }, { name: 'Build', start_bar: 3 }] });
  expect(s.arrangement.lanes[0]![0]!.startTick).toBe(0);
  expect(points()[0]!.tick).toBe(.5 * BAR);
  await sections('move_to', { section: 'Hook', to_bar: 5 });
  expect(s.arrangement.lanes[0]![0]!.startTick).toBe(2 * BAR);
  expect(await sections('remove', { section: 'Hook' })).toMatchObject({ sections: [{ name: 'Build' }] });
  expect(s.arrangement.lanes[0]).toEqual([]);
  expect(await sections('list')).toMatchObject({ sections: [{ name: 'Build', start_bar: 1 }] });
  s.undo();
  expect(s.arrangement.lanes[0]![0]!.startTick).toBe(2 * BAR);
});

it('adopts clips, individual modules, tempo and arrangement without replacing the live mix', async () => {
  const { s, clip, delay, instrument } = session();
  const variant = async (action: string, args = {}) => (await dispatch(s, 'variant', { action, variant: 'demo', ...args })).result;
  await variant('save', { name: 'Demo', note: 'before the breakdown' });
  const snapshot = s.project;
  const extra = { ...delay, id: 'extra' };
  s.edit(p => ({
    ...p, bpm: 96, swing: .2, arrangement: emptyArrangement(p.tracks.length),
    tracks: p.tracks.map((t, i) => i ? t : {
      ...t, volume: -9, instrument: null, effects: [{ ...delay, id: 'dry' }, extra], slots: t.slots.map(() => null),
    }),
  }), { label: 'strip back' });
  const listing = await variant('list');
  expect(listing).toMatchObject({ variants: [{ name: 'Demo', note: 'before the breakdown', differs_from_now: expect.arrayContaining(['tempo 96 → 115']) }] });
  const track = () => s.project.tracks[0]!;
  await variant('adopt', { what: 'clip', track: 1, slot: 1 });
  expect(track().slots[0]).toEqual(clip);
  expect(track().instrument).toBeNull();
  for (const chain of [0, 1, 2]) await variant('adopt', { what: 'module', track: 1, chain });
  expect(track()).toMatchObject({ instrument, effects: [delay], volume: -9 });
  await variant('adopt', { what: 'tempo' });
  expect(s.project).toMatchObject({ bpm: 115, swing: snapshot.swing });
  expect(s.arrangement.tempo).toEqual(snapshot.arrangement!.tempo);
  expect(s.arrangement.lanes[0]).toEqual([]);
  await variant('adopt', { what: 'arrangement' });
  expect(s.arrangement).toEqual(snapshot.arrangement);
  expect(track().volume).toBe(-9);
  expect(await variant('delete')).toEqual({ ok: true, variants: [] });
  s.undo();
  expect(s.project.context?.variants?.[0]?.name).toBe('Demo');
});
