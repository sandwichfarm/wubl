import { describe, expect, it } from 'vitest';
import { torusBody, torusScene } from '@wubl/device-torus/performance';
import { newRegion, type Clip } from '@wubl/engine';
import { notePreview, overviewPath } from '../src/ui/timeline-preview.ts';

const note = {tick:120, pitch:52, dur:75, vel:.75};
const clip: Clip = {id:'c', name:'notes', lengthTicks:960, notes:[note]};
const region = newRegion(0, 0, 2000, 60);

describe('timeline preview geometry', () => {
  it('crops Torus bodies and snapshots at the region boundaries and repeats only looping performances', () => {
    const scene = torusScene();
    const performance: NonNullable<Clip['torus']> = {
      mode: 'reset', initial: scene, events: [
        { id: 'hit', tick: 0, action: 'spawn', body: torusBody(0) },
        { id: 'scene', tick: 60, action: 'snapshot', bodies: [], scene },
      ],
    };
    const torus: Clip = { ...clip, notes: [], torus: performance };
    const crop = { offsetTicks: 60, lengthTicks: 960 };
    const repeated = notePreview(torus, crop)!;
    expect(repeated.notes.split('M').slice(1).map(mark => mark.split('h')[0])).toEqual(['0 0.86', '900 0']);
    const once = notePreview({ ...torus, torus: { ...performance, once: true } }, crop)!;
    expect(once.notes).toBe(repeated.notes.split('M900')[0]);
    expect(once.loops).toBe(repeated.loops);
  });

  it('caches the crop across editor switches and invalidates on an offset or note edit', () => {
    const path = notePreview(clip, region);
    expect(path?.notes).toMatch(/^M60 /);
    expect(path?.loops).toContain('M900 ');
    expect(notePreview(clip, {...region})).toBe(path);
    expect(notePreview(clip, {...region, offsetTicks:0})?.notes).toMatch(/^M120 /);
    expect(notePreview({...clip, notes:[{...note,tick:300}]},region)?.notes).toMatch(/^M240 /);
  });

  it('bounds drawing without changing dense notes', () => {
    const dense = {...clip,notes:Array.from({length:2000}, () => note)};
    expect(notePreview(dense,region)?.notes.match(/M/g)).toHaveLength(600);
    expect(dense.notes).toHaveLength(2000);
    expect(notePreview(null,region)).toBeNull();
  });

  it('redraws an overview when an existing lane moves to a different row', () => {
    const lane = [region];
    expect(overviewPath(3,lane)).toMatch(/^M0 3\.12h2000/);
    expect(overviewPath(6,lane)).toMatch(/^M0 6\.12h2000/);
    expect(overviewPath(1,[])).toBe('');
  });
});
