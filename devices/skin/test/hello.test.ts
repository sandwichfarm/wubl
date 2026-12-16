import { describe, expect, it } from 'vitest';
import { checkHello, type Hello } from '@wubl/device';
import { harness } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';
import { definition as drums } from '../../drums/src/device.ts';
import { VOICES } from '../src/params.ts';

describe('skin: hello', () => {
  const hello = checkHello(harness(definition).out[0]) as Hello;
  it('is valid', () => expect(typeof hello).toBe('object'));
  it('declares its performance and reports (protocol 0.5)', () => {
    const h = hello as unknown as { performance: { range: { lowest: number; highest: number }; articulationFx: string; performer: { param: string } }; reports: boolean };
    expect(h.reports).toBe(true);
    expect(h.performance.range).toMatchObject({ lowest: 36, highest: 55 });
    expect(h.performance.articulationFx).toBe('art');
    expect(h.performance.performer.param).toBe('performer');
  });
  it('maps voices from note 36, the first eight in the drums device order (§11.16, §14.1)', () => {
    expect(hello.voices).toEqual([...VOICES]);
    expect(hello.voices!.slice(0, 8)).toEqual([...drums.voices!]);
    expect(VOICES.length).toBe(20);
  });
  it('has the shared pages first and last (§5) and the chapter 11 pages', () => {
    const names = definition.pages.map((p) => p.name);
    expect(names[0]).toBe('CHARACTER');
    expect(names.slice(-2)).toEqual(['RECORD', 'ADVANCED']);
    for (const n of ['KIT', 'PERFORM', 'HANDS', 'KICK', 'SNARE', 'HATS', 'TOMS', 'CYMBALS', 'BRUSH', 'SHAKER', 'MICS']) expect(names).toContain(n);
    const page = (n: string) => definition.pages.find((p) => p.name === n)!.params.map((id) => definition.params.find((p) => p.id === id)!.name);
    expect(page('CHARACTER')).toEqual(['WARMTH', 'TOUCH', 'LIFE', 'BODY']);
    expect(page('RECORD')).toEqual(['DISTANCE', 'POSITION', 'WIDTH', 'AIR']);
    expect(page('ADVANCED')).toEqual(['MODEL', 'IDENTITY', 'AGE', 'QUALITY']);
    expect(page('KIT')).toEqual(['MODEL', 'SIZE', 'DAMPING', 'COUPLING']);
    expect(page('PERFORM')).toEqual(['POCKET', 'SWING', 'ENERGY', 'MOVEMENT']);
    expect(page('HANDS')).toEqual(['DOMINANT', 'REBOUND', 'GRIP', 'ACCENT']);
    expect(page('HATS')).toEqual(['OPEN', 'PRESSURE', 'SIZE', 'WEIGHT']);
    expect(page('MICS')).toEqual(['CLOSE', 'OVERHEAD', 'ROOM', 'BLEED']);
  });
  it('labels are uppercase and at most 8 characters; note fx names at most 3; every param is on a page', () => {
    const paged = new Set(definition.pages.flatMap((p) => p.params));
    for (const p of definition.params) { expect(p.name.length, p.id).toBeLessThanOrEqual(8); expect(p.name).toBe(p.name.toUpperCase()); expect(paged.has(p.id), p.id).toBe(true); }
    for (const pg of definition.pages) { expect(pg.params.length).toBeLessThanOrEqual(4); expect(pg.name).toBe(pg.name.toUpperCase()); }
    for (const f of definition.noteFx!) expect(f.name.length).toBeLessThanOrEqual(3);
  });
});
