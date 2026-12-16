import { describe, expect, it } from 'vitest';
import { characterise } from '../src/analysis/sample.ts';
import { noteNumber, parseQuery, searchSamples } from '../src/sample-search.ts';
import type { SampleInfo, SampleTags } from '../src/samples.ts';
import { hat, kick, snare, SR, tone } from './fixtures-samples.ts';

let n = 0;
function info(name: string, pcm: Float32Array, about?: SampleTags, extra: Partial<SampleInfo> = {}): SampleInfo {
  const frames = pcm.length >> 1;
  n++;
  return { id: `sha256:${n.toString(16).padStart(64, '0')}`, name, frames, seconds: frames / SR, bytes: frames * 8, created: 1000 + n, traits: characterise(pcm), ...(about ? { about } : {}), ...extra };
}

const KICK = info('BD 01', kick(50), { license: 'cc0' });
const KICK2 = info('BD 02', kick(60), { license: 'cc-by-nc' });
const HAT = info('HH closed', hat(), { license: 'cc0', tags: ['crunchy'] });
const SNARE = info('SD 01', snare());
const BASS = info('Sub A', tone(55, 1.5), { license: 'own' });
const DUSTY = info('Dusty keys', tone(220, 2, { noise: 0.03, cut: 3000 }), { license: 'cc-by' });
const ALL = [KICK, KICK2, HAT, SNARE, BASS, DUSTY];
const ids = (hs: ReturnType<typeof searchSamples>) => hs.map((h) => h.info.id);

describe('sample search', () => {
  it('relevance is on a fixed 0..1 scale: the score over the most the query could score (#75)', () => {
    for (const q of ['warm soft', 'kick', 'short warm dusty kick', 'zzz crunchy']) {
      for (const h of searchSamples(ALL, { query: q, limit: 20 })) {
        expect(h.relevance).toBeGreaterThanOrEqual(0);
        expect(h.relevance).toBeLessThanOrEqual(1);
      }
    }
    // Two character words: at most 2 points, so relevance is score / 2.
    const warm = searchSamples(ALL, { query: 'warm soft', limit: 20 });
    for (const h of warm) expect(h.relevance).toBeCloseTo(Math.min(1, h.score / 2), 1);
    // A tag word found counts fully.
    expect(searchSamples(ALL, { query: 'crunchy' })[0]).toMatchObject({ relevance: 1 });
  });

  it('words: "short warm dusty kick" puts a kick first', () => {
    const hits = searchSamples(ALL, { query: 'short warm dusty kick' });
    expect(hits[0]!.info.traits!.category).toBe('kick');
    expect(hits[0]!.why).toContain('kick');
    expect(parseQuery('short warm dusty kick')).toMatchObject({ categories: ['kick'], character: ['short', 'warm', 'dusty'], free: [] });
  });

  it('filters: duration, fundamental, commercial-use licence', () => {
    const short = searchSamples(ALL, { filters: { duration_ms: [null, 300] }, limit: 20 });
    expect(ids(short).sort()).toEqual([HAT.id, SNARE.id].sort());
    const low = searchSamples(ALL, { filters: { fundamental_hz: [40, 70] }, limit: 20 });
    expect(ids(low)).toEqual(expect.arrayContaining([KICK.id, KICK2.id, BASS.id]));
    expect(ids(low)).not.toContain(HAT.id);
    const com = ids(searchSamples(ALL, { filters: { license: 'commercial-use' }, limit: 20 }));
    expect(com).toEqual(expect.arrayContaining([KICK.id, HAT.id, BASS.id, DUSTY.id]));
    expect(com).not.toContain(KICK2.id); // cc-by-nc
    expect(com).not.toContain(SNARE.id); // no licence
  });

  it('like: the other kick ranks above the hat', () => {
    const hits = ids(searchSamples(ALL, { like: KICK.id, limit: 20 }));
    expect(hits).not.toContain(KICK.id);
    expect(hits.indexOf(KICK2.id)).toBeLessThan(hits.indexOf(HAT.id));
    expect(hits[0]).toBe(KICK2.id);
  });

  it('unknown words match the name and the tags', () => {
    expect(ids(searchSamples(ALL, { query: 'closed' }))).toEqual([HAT.id]);
    expect(ids(searchSamples(ALL, { query: 'crunchy' }))).toEqual([HAT.id]);
    expect(searchSamples(ALL, { query: 'zebra' })).toEqual([]);
  });

  it('derived copies are never listed', () => {
    const copy = { ...KICK, id: `sha256:${'f'.repeat(64)}`, derived: { from: KICK.id } };
    expect(ids(searchSamples([...ALL, copy], { query: 'kick', limit: 20 }))).not.toContain(copy.id);
  });

  it('note names', () => {
    expect(noteNumber('C#3')).toBe(49);
    expect(noteNumber('A1')).toBe(33);
    expect(noteNumber('kick')).toBeNull();
  });
});
