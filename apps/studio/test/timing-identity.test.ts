import { expect, it } from 'vitest';
import { BLOCK, type AudioEvent } from '../src/audio/backend.ts';
import { timingKey } from '../src/audio/sessions.ts';
import { builtinPin } from '../src/builtin-projection.ts';
import { attach, playable, rig } from './simulated-studio.ts';

const js = { id: 'frame', kind: 'acid', pin: builtinPin('acid'), params: {} };
const wasm = { ...js, id: 'compiled', pin: builtinPin('acid', 'wasm') };
const meters: Extract<AudioEvent, { t: 'meters' }> = { t: 'meters', frame: 0, peaks: [], master: [0, 0], starved: [] };
const reply = (t0: number, ms: unknown) => ({ type: 'block', frames: BLOCK, pcm: new Float32Array(BLOCK * 2), t0, ms });

it('keeps implementation costs separate and does not infer a measurement from a missing duration', async () => {
  const song = playable(js);
  const tracks = song.tracks.with(1, { ...song.tracks[1]!, instrument: wasm });
  const { studio } = rig({ ...song, tracks });
  const frame = await attach(studio, js);
  const compiled = await attach(studio, wasm);
  const governor = studio['governor'];
  governor.calibration.state = 'ready';
  const plan = studio.scheduler.next();
  studio['dispatch'](plan);
  frame.reply(reply(plan.t0, 2));
  compiled.reply(reply(plan.t0, null));
  studio['observeLoad'](100, meters);
  expect(governor.report).toMatchObject({ unmeasured: 1, tracks: [{ track: 0, ms: 2 }] });
  expect(studio.projectedLoadBasis('acid')).toBe('measured-kind');
  expect(studio.projectedLoadBasis('acid', wasm.pin)).toBe('poly-reference');
  expect(studio.projectedLoadBasis('acid', null)).toBe('poly-reference');
  expect(studio.healthOf(wasm.id)).toMatchObject({ ms_per_block: null, ms_peak: null });
  const next = studio.scheduler.next();
  studio['dispatch'](next);
  frame.reply(reply(next.t0, 2));
  compiled.reply(reply(next.t0, 0.5));
  studio['observeLoad'](400, meters);
  expect(governor.report.unmeasured).toBe(0);
  expect(studio.healthOf(wasm.id)).toMatchObject({ ms_per_block: 0.5, ms_peak: 0.5 });
  expect(studio.projectedLoadBasis('acid', wasm.pin)).toBe('measured-kind');
  expect(studio.projectedLoad('acid')).toBeGreaterThan(studio.projectedLoad('acid', wasm.pin));
  expect(timingKey('acid', js.pin, 'worker')).not.toBe(timingKey('acid'));
  expect(timingKey('acid', { ...js.pin!, hash: 'prior' })).not.toBe(timingKey('acid'));
});

it('admits a measured zero while refusing omitted, non-numeric and invalid durations', async () => {
  const { studio } = rig(playable(js));
  const port = await attach(studio, js);
  studio['governor'].calibration.state = 'ready';
  for (const duration of [undefined, '', false, -1, Infinity, NaN, 0]) {
    const plan = studio.scheduler.next();
    studio['dispatch'](plan);
    port.reply(reply(plan.t0, duration));
    expect(studio.healthOf(js.id).ms_per_block).toBe(duration === 0 ? 0 : null);
  }
  studio['observeLoad'](100, meters);
  expect(studio.projectedLoadBasis('acid')).toBe('measured-kind');
  expect(studio['governor'].report.tracks).toEqual([{ track: 0, ms: 0 }]);
});
