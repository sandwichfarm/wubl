import { describe, expect, it } from 'vitest';
import { checkProject, emptyArrangement, emptyProject, newRegion, normalizeMeta, normalizeProject, TICKS_PER_BAR, withContext, type Project } from '@wubl/engine';
import { demoProject } from '../src/demo.ts';
import { duration, moduleName, songFacts, stampCreated, withInfo } from '../src/project-info.ts';
import { guardViolation } from '../src/agent/guard.ts';

describe('project meta in the song', () => {
  it('tidies untrusted meta and drops what is left empty', () => {
    expect(normalizeMeta({ authors: [' Ana  B ', 'ana b', 7, ''], tags: ['#LoFi', 'lofi', ' Night  Bus '], about: '  x  ', created: 5 })).toEqual({ authors: ['Ana B'], tags: ['lofi', 'night bus'], about: 'x', created: 5 });
    expect(normalizeMeta({ tags: [], about: '   ' })).toBeUndefined();
    expect(normalizeMeta('nope')).toBeUndefined();
  });

  it('travels through a song file and old files still load', () => {
    const p = { ...emptyProject('song'), meta: { authors: ['ana'], tags: ['dnb'] } };
    const back = checkProject(JSON.parse(JSON.stringify(p)));
    expect(typeof back).not.toBe('string');
    expect(normalizeProject(back as Project).meta).toEqual({ authors: ['ana'], tags: ['dnb'] });
    const old = JSON.parse(JSON.stringify(emptyProject('old')));
    expect(normalizeProject(checkProject(old) as Project).meta).toBeUndefined();
  });
});

describe('song facts', () => {
  it('reads tempo, length, tracks and modules off the song', () => {
    const p = demoProject();
    const f = songFacts(p);
    expect(f.bpm).toBe(p.bpm);
    expect(f.seconds).toBeGreaterThan(30);
    expect(f.bars).toBeGreaterThan(8);
    expect(f.tracks).toBeGreaterThan(2);
    expect(f.clips).toBeGreaterThan(0);
    expect(f.modules.length).toBeGreaterThan(0);
  });

  it('a song with nothing on the timeline is scenes only; the key comes from the brief', () => {
    const p = withContext(emptyProject('s'), (c) => ({ ...c, brief: { key: 'F minor' } }));
    const f = songFacts(p);
    expect([f.seconds, f.bars, duration(f.seconds)]).toEqual([null, null, 'scenes only']);
    expect([f.key, f.keyFrom]).toEqual(['F minor', 'brief']);
  });

  it('length follows the tempo map', () => {
    const p = emptyProject('t');
    const arr = emptyArrangement(p.tracks.length);
    const placed: Project = { ...p, bpm: 120, arrangement: { ...arr, lanes: arr.lanes.map((l, i) => (i === 0 ? [newRegion(0, 0, 4 * TICKS_PER_BAR)] : l)) } };
    expect(songFacts(placed).seconds).toBe(8);
    expect(duration(166)).toBe('2:46');
  });

  it('names modules for people', () => {
    expect(moduleName('sha256:abcd')).toBe('studio module');
    expect(moduleName('naddr1xyz/keys')).toBe('keys');
  });
});

describe('writing the info', () => {
  it('writes title and meta, refuses a blank title, keeps created', () => {
    const p = stampCreated(emptyProject('a'), 42);
    const next = withInfo(p, { title: '  late   tram ', tags: ['LoFi', 'lofi'], authors: ['ana'], about: 'rain' }) as Project;
    expect(next.name).toBe('late tram');
    expect(next.meta).toEqual({ authors: ['ana'], tags: ['lofi'], about: 'rain', created: 42 });
    expect(withInfo(p, { title: '   ' })).toMatch(/title/);
    expect((withInfo(next, { tags: [] }) as Project).meta?.tags).toBeUndefined();
    expect(stampCreated(next, 99).meta?.created).toBe(42);
  });

  it('the info lock holds the title and meta against agents', () => {
    const p = withContext(emptyProject('a'), (c) => ({ ...c, locks: ['info'] }));
    const rules = { mode: 'autopilot' as const, scope: [] };
    expect(guardViolation(p, withInfo(p, { tags: ['x'] }) as Project, rules)).toMatch(/project info is locked/);
    expect(guardViolation(p, withInfo(p, { title: 'b' }) as Project, rules)).toMatch(/project info is locked/);
    expect(guardViolation(p, { ...p, bpm: 99 }, rules)).toBeNull();
  });
});
