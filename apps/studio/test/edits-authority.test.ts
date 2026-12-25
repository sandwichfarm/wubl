import { describe, expect, it } from 'vitest';
import { emptyArrangement, emptyClip, emptyProject, mixDevice, newRegion, type Project } from '@wubl/engine';
import { guardViolation } from '../src/agent/guard.ts';

const instrument = { id: 'synth', kind: 'poly', params: { cutoff: 100, drive: 0.1 } };
const song = emptyProject();
const effect = { id: 'delay', kind: 'fx-delay', params: {} };
const first = { ...song.tracks[0]!, effects: [effect], id: 'one', name: 'CHORDS', instrument };
const clip = { ...emptyClip('INTRO'), id: 'clip' };
const second = { ...song.tracks[1]!, id: 'two', name: 'BASS', slots: [clip] };
const arrangement = emptyArrangement(2);
const project: Project = { ...song, tracks: [first, second], arrangement };

function guarded(locks: string[], edit: (p: Project) => Project, scope?: string[]) {
  const p = { ...project, context: { locks } };
  return guardViolation(p, edit(p), { mode: scope ? 'assist' : 'autopilot', scope: scope ?? [] });
}

function automated(device: string, param: string) {
  const automation = [{ device, param, points: [{ tick: 0, value: 1 }] }];
  return (p: Project) => ({ ...p, arrangement: { ...arrangement, automation } });
}

function state(value: unknown) {
  return (p: Project) => ({ ...p, tracks: [{ ...first, instrument: { ...instrument, state: value } }, second] });
}

describe('edit permissions', () => {
  it('reports the first lock before scope and distinguishes global fields', () => {
    const changed = (p: Project) => ({ ...p, swing: .2, name: 'TITLE' });
    expect(guarded(['one', 'tempo', 'info'], changed, [])).toBe('the tempo is locked');
    expect(guarded(['info', 'tempo'], changed, [])).toBe('the project info is locked');
    expect(guarded(['tempo'], p => ({ ...p, arrangement: { ...arrangement, tempo: [{ tick: 0, bpm: 90 }] } })))
      .toBe('the tempo is locked');
    expect(guarded(['brief'], p => ({ ...p, context: { ...p.context, brief: { title: 'brief' } } })))
      .toBe('the brief is locked');
    expect(guarded(['arrangement'], p => ({ ...p, arrangement: { ...arrangement, markers: [{ tick: 2, name: 'START' }] } })))
      .toBe('the arrangement is locked');
    expect(guarded(['arrangement'], p => ({ ...p, arrangement: { ...arrangement, meter: [{ bar: 2, beats: 3, unit: 4 }] } })))
      .toBe('the arrangement is locked');
    expect(guarded(['arrangement'], p => ({ ...p, context: { ...p.context, sections: [] } })))
      .toBe('the arrangement is locked');
    expect(guarded(['arrangement'], automated('synth', 'cutoff'))).toBeNull();
    expect(guarded(['arrangement'], p => ({ ...p, context: {} }))).toMatch(/cannot add or remove/);
  });

  it('keeps mount, automation and parameter permissions independent', () => {
    const moved = (p: Project) => ({ ...p, tracks: [second, first] });
    expect(guarded(['synth'], moved)).toBe('module poly is locked');
    expect(guarded(['synth:cutoff'], moved)).toBeNull();
    expect(guarded(['synth'], automated('synth', 'drive'))).toBe('module poly is locked');
    expect(guarded(['synth:cutoff'], automated('synth', 'drive'))).toBeNull();
    expect(guarded(['synth:cutoff'], automated('synth', 'cutoff'))).toBe('parameter cutoff of poly is locked');
    const removed = (p: Project) => ({ ...p, tracks: [second] });
    expect(guarded(['synth:drive'], removed)).toBe('parameter drive of poly is locked');
    expect(guarded(['missing', 'one'], removed)).toBe('track "CHORDS" is locked');
    expect(guarded(['clip'], removed)).toBeNull();
    expect(guarded(['clip'], p => ({ ...p, tracks: [first] }))).toBe('clip "INTRO" is locked');
  });

  it('protects every use of a locked clip, including a shared starter slot', () => {
    const withSlots = (...slots: typeof second.slots): Project => ({
      ...project, context: { locks: [clip.id] }, tracks: [first, { ...second, slots }],
    });
    const previous = withSlots(clip, clip);
    const renamed = { ...clip, name: 'changed' };
    for (const mode of ['assist', 'collaborate', 'autopilot'] as const) {
      const rules = { mode, scope: [second.id] };
      for (const next of [withSlots(renamed, clip), withSlots(clip, renamed), withSlots(clip)]) {
        expect(guardViolation(previous, next, rules)).toBe('clip "INTRO" is locked');
      }
      expect(guardViolation(previous, withSlots({ ...clip }, { ...clip }), rules)).toBeNull();
      const unlocked = { ...renamed, id: 'independent' };
      expect(guardViolation(previous, withSlots(clip, unlocked, clip), rules)).toBeNull();
    }
  });

  it('a track owns its timeline lane, strip and device automation', () => {
    const placed = (p: Project) => ({ ...p, arrangement: { ...arrangement, lanes: [[newRegion(0, 0, 480)], []] } });
    for (const change of [placed, automated(mixDevice(first.id), 'volume'), automated('synth', 'drive'), automated('delay', 'wet')]) {
      expect(guarded(['one'], change)).toBe('track "CHORDS" is locked');
      expect(guarded(['two'], change)).toBeNull();
      expect(guarded([], change, ['one'])).toBeNull();
      expect(guarded([], change, ['two'])).toMatch(/only BASS/);
      expect(guarded([], change, ['unknown'])).toMatch(/only the picked tracks/);
    }
    expect(guarded([], placed, [])).toMatch(/no tracks picked/);
    expect(guarded([], p => p, [])).toBeNull();
  });

  it('preserves ordered keys, omitted fields and JSON array semantics in opaque state', () => {
    const original = state({ z: [undefined, -Infinity], a: 2, absent: undefined })(project);
    const p = { ...original, context: { locks: ['synth'] } };
    const check = (v: unknown) => guardViolation(p, state(v)(p), { mode: 'collaborate', scope: [] });
    expect(check({ z: [null, null], a: 2 })).toBeNull();
    expect(check({ z: [undefined, undefined], a: 2 })).toBeNull();
    expect(check(Object.assign(Object.create(null), { z: [null, null], a: 2 }))).toBeNull();
    expect(check({ a: 2, z: [null, null] })).toBe('module poly is locked');
    expect(check({ z: [null], a: 2 })).toBe('module poly is locked');
    expect(check({ z: [null, 1], a: 2 })).toBe('module poly is locked');
    expect(check({ z: [null, null], a: 2, absent: null })).toBe('module poly is locked');
  });
});
