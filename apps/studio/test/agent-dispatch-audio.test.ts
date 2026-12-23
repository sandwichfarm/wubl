import { expect, it, vi } from 'vitest';
import { SAMPLE_RATE } from '@wubl/engine';
import { dispatch, runTool, sampleSong, tone } from './agent-dispatch.ts';
import * as samples from '../src/samples.ts';

it('trims silence in place, leaves a missing sample alone and restores the original region on undo', async () => {
  const pcm = new Float32Array(SAMPLE_RATE * 2);
  pcm.fill(.25, SAMPLE_RATE / 2, 3 * SAMPLE_RATE / 2);
  const { s, info, read } = await sampleSong(pcm);
  const target = { track: 1, slot: 2 };
  await dispatch(s, 'clip', { ...target, action: 'audio', sample: info.name, gain_db: -3 });
  const before = s.project;
  const tidy = () => dispatch(s, 'sample', { ...target, action: 'tidy' });
  read.mockResolvedValueOnce(null);
  expect((await tidy()).result).toMatchObject({ ok: false, reason: expect.stringMatching(/sample is not on this machine/) });
  expect(s.project).toBe(before);
  // The trim keeps 2 ms before the signal and 8 ms after it.
  expect((await tidy()).result).toMatchObject({
    ok: true, ...target, sample: info.id, start_seconds: .248, length_seconds: .51, gain_db: -3,
  });
  expect(s.project.tracks[0]!.slots[1]!.audio).toMatchObject({ sample: info.id, start: 11904, frames: 24480 });
  s.undo();
  expect(s.project).toBe(before);
});

it('snaps stereo clip edges independently and undoes the last trim without copying the sample', async () => {
  // A 100 Hz square wave at 48 kHz changes sign every 240 frames.
  const pcm = Float32Array.from({ length: 2 * SAMPLE_RATE }, (_, i) => i % 960 < 480 ? .2 : -.2);
  const { s, info, read } = await sampleSong(pcm);
  const trim = (args: object) => dispatch(s, 'clip', { action: 'audio', track: 1, slot: 2, snap: true, ...args });
  const audio = () => s.project.tracks[0]!.slots[1]!.audio;
  await trim({ sample: info.name, start_seconds: .102, length_seconds: .299 });
  expect(audio()).toMatchObject({ sample: info.id, start: 4800, frames: 14400 });
  await trim({ start_seconds: .151 });
  expect(audio()).toMatchObject({ start: 7200, frames: 14400 });
  const before = audio();
  await trim({ length_seconds: .201 });
  expect(audio()).toMatchObject({ start: 7200, frames: 9600 });
  expect(read).toHaveBeenLastCalledWith(info.id);
  s.undo();
  expect(audio()).toBe(before);
});

it('preserves the sample licence while describing a sound and adding a second kit key', async () => {
  const { s, info } = await sampleSong(tone(SAMPLE_RATE / 4));
  const update = vi.spyOn(samples, 'updateSampleInfo').mockImplementation(async (_id, patch) => ({
    ...info, name: patch.name ?? info.name, about: patch.about ?? undefined,
  }));
  const description = await dispatch(s, 'sample', { action: 'describe', sample: info.name, category: 'Keys', tags: ['bright'] });
  const about = { category: 'keys', tags: ['bright'], license: 'own' };
  expect(description.result).toMatchObject({ ok: true, about });
  expect(update).toHaveBeenCalledWith(info.id, { about });
  const map = (base: number, add: boolean) => dispatch(s, 'sample', { action: 'map', layout: 'kit', samples: [info.id], track: 1, base, add });
  await map(36, false);
  const second = await map(38, true);
  expect(second.result).toMatchObject({ sampler_added: false, keymap: { zones: [{ sample: info.id }, { sample: info.id }] } });
  const keys = () => s.project.tracks[0]!.instrument?.keymap?.zones.map(z => z.lo);
  expect(keys()).toEqual([36, 38]);
  s.undo();
  expect(keys()).toEqual([36]);
});

it('rolls back earlier batch edits when the requested library sample is unavailable', async () => {
  const { s } = await sampleSong(tone(SAMPLE_RATE / 8));
  const before = s.project;
  vi.mocked(samples.sampleInfo).mockResolvedValue(null);
  const operations = [
    { tool: 'track', input: { action: 'rename', track: 1, name: 'DRUMS' } },
    { tool: 'sample', input: { action: 'map', track: 1, layout: 'kit', samples: ['sha256:' + 'ee'.repeat(32)] } },
  ];
  expect(await runTool(s, 'batch_edit', { operations })).toMatchObject({
    ok: false, error: expect.stringMatching(/operation 2 .*nothing in the batch was changed: no sample/),
  });
  expect(s.project).toBe(before);
  expect(s.history).toEqual([]);
});
