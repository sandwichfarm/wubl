import { describe, expect, it } from 'vitest';
import { newRegion, type Clip } from '@wubl/engine';
import { notePreview, overviewPath } from '../src/ui/timeline-preview.ts';

const note = {tick:120, pitch:52, dur:75, vel:.75};
const clip: Clip = {id:'c', name:'notes', lengthTicks:960, notes:[note]};
const region = newRegion(0, 0, 2000, 60);

describe('timeline preview geometry', () => {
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
