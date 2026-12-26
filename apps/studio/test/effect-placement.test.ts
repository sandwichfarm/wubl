import { beforeEach, expect, it, vi } from 'vitest';
import { emptyProject, MASTER_CHAIN, type DeviceRef, type Project } from '@wubl/engine';
import { EffectPlacement, wantedProcessors } from '../src/audio/effect-placement.ts';
import { workerEligible } from '../src/audio/module-source.ts';

vi.mock('../src/audio/module-source.ts', () => ({ workerEligible: vi.fn() }));
beforeEach(() => {
  vi.mocked(workerEligible).mockReset().mockImplementation(ref => ref.kind === 'reviewed');
});

function effect(i: number): DeviceRef {
  return { id: 'fx-' + i, kind: 'reviewed', params: {} };
}

function scene(count: number, offset = 0): Project {
  const project = emptyProject();
  const tracks = Array.from({ length: count }, (_, i) => ({
    ...project.tracks[0]!, id: 'track-' + i,
    instrument: { id: 'source-' + i, kind: 'voice', params: {} },
    effects: [effect(offset + i)],
  }));
  return { ...project, tracks };
}

function admitted(placement: EffectPlacement, project: Project, buses: number[] = []) {
  const wanted = wantedProcessors(project);
  placement.sync(wanted, project, buses);
  // Sources can complete in a different order than they were placed.
  return [...wanted.values()].reverse().filter(({ ref }) => placement.reserve(ref) === 'worker')
    .map(({ ref }) => ref.id).reverse();
}

it('keeps a frame-only control and skips eligibility when the entire project is too small', () => {
  expect(admitted(new EffectPlacement(Infinity), scene(48))).toEqual([]);
  expect(admitted(new EffectPlacement(), scene(15))).toEqual([]);
  expect(workerEligible).not.toHaveBeenCalled();
});

it.each([
  [31, []],
  [32, [0, 8, 16, 24]],
  [35, [0, 8, 17, 26]],
  [48, [0, 12, 24, 36]],
] as const)('elects a bounded, evenly spaced set at %i active effects', (count, indices) => {
  expect(admitted(new EffectPlacement(), scene(count))).toEqual(indices.map(i => effect(i).id));
});

it('counts active eligible slots including the master and excludes frozen tracks and empty chains', () => {
  const p = scene(36);
  const tracks = [...p.tracks];
  tracks[0] = { ...tracks[0]!, effects: [{ ...effect(0), bypass: true }] };
  tracks[1] = { ...tracks[1]!, frozen: { sample: 'frozen', frames: 512 } };
  tracks[2] = { ...tracks[2]!, instrument: null };
  tracks[3] = { ...tracks[3]!, effects: [{ ...effect(3), kind: 'unreviewed' }] };
  tracks[4] = { ...tracks[4]!, group: true, instrument: null };
  const song = { ...p, tracks, masterEffects: [effect(36)] };
  expect(admitted(new EffectPlacement(), song)).toEqual([]);
  expect(admitted(new EffectPlacement(), song, [MASTER_CHAIN])).toEqual(['fx-5', 'fx-13', 'fx-21', 'fx-29']);
  expect(admitted(new EffectPlacement(), song, [4])).toEqual(['fx-4', 'fx-12', 'fx-20', 'fx-28']);
  expect(wantedProcessors(song).has('fx-1')).toBe(false);
});

it('prevents slot migration, re-grant and an oversubscribed replacement during async launch', () => {
  const placement = new EffectPlacement(16);
  const song = scene(16);
  placement.sync(wantedProcessors(song), song, []);
  expect(placement.reserve({ ...effect(0), kind: 'replaced' })).toBeUndefined();
  expect(placement.reserve(effect(0))).toBe('worker');
  expect(placement.reserve(effect(0))).toBeUndefined();
  expect(admitted(placement, song)).toEqual(['fx-4', 'fx-8', 'fx-12']);
  expect(admitted(placement, scene(16, 16))).toEqual([]);
  placement.release('fx-4');
  expect(admitted(placement, scene(16, 16))).toEqual(['fx-16']);
  expect(admitted(placement, scene(16, 32))).toEqual([]);
});
