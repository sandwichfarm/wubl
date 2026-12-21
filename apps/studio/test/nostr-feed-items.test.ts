import './nostr/no-network.ts';
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { album, comment, file, item, kinds, parseEvent, type NostrEvent, type ParsedEvent } from '@wubl/nostr';
import { commentPosition, feedItems, feedQuery, missingRoots, ofTypes, typeOf, type FeedPeople } from '../src/nostr/feed-items.ts';
import { mixAsset, stemsAsset, type MadeFile, type ReleaseInput } from '../src/nostr/release-assets.ts';
import { now, person } from './nostr/discover-fakes.ts';

const nadia = person('nadia'), joe = person('joe');
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const made = (text: string, mime: string): MadeFile => { const b = new TextEncoder().encode(text); return { sha256: sha(b), size: b.length, mime, load: async () => b }; };
const input = (d: string, title: string): ReleaseInput => ({ projectId: d, songD: d, songHash: 'h-' + d, title, artist: 'nadia',
  facets: ['bpm:84', 'key:fm'], servers: () => ['https://files.test'] });
const project = new TextEncoder().encode('{"name":"tram"}');
const song = (d: string, title: string, at: number) => nadia.sign(item(nadia.pk, { type: 'song', d, title, license: 'CC-BY-4.0', facets: ['bpm:84', 'key:fm'],
  files: [file(project, { m: 'application/vnd.wubl.project+json', path: 'project.json', role: 'project' })] }, at));
/** A mix and its one-track single, as PUBLISH builds them. */
const release = (d: string, title: string, at: number, linked = true) => mixAsset(input(d, title), { render: ['audio/wav'], attached: [] },
  { song: linked, stems: false }, { seconds: 92.4, files: [made('wav ' + d, 'audio/wav')] }).build(nadia.pk, at).map((e) => nadia.sign(e));

const parse = (es: NostrEvent[]) => es.map((e) => parseEvent(e));
function people(es: ParsedEvent[], extra: ParsedEvent[] = []): FeedPeople {
  const all = new Map([...es, ...extra].map((e) => [e.key, e]));
  return { owner: null, label: (pk) => pk === nadia.pk ? 'nadia' : pk === joe.pk ? 'joe' : 'anon', picture: () => undefined,
    lightning: (pk) => pk === nadia.pk, lookup: (k) => all.get(k) };
}

describe('FEED cards', () => {
  const tram = song('tram', 'Late Tram', now - 50);
  const [tramMix, tramSingle] = release('tram', 'Late Tram', now - 40);
  const [soloMix, soloSingle] = release('solo', 'Solo', now - 30, false);

  it('makes a song and its mix one SONG card that plays the mix, and hides the single that only holds it', () => {
    const es = parse([tram, tramMix!, tramSingle!]);
    const items = feedItems(es, people(es));
    expect(items).toHaveLength(1);
    const [card] = items;
    const mixKey = `${kinds.track}:${nadia.pk}:tram`;
    expect(card).toMatchObject({ key: `${kinds.song}:${nadia.pk}:tram`, type: 'songs', title: 'Late Tram', author: 'nadia', duration: 92,
      target: mixKey, song: `${kinds.song}:${nadia.pk}:tram`, lightning: true, createdAt: now - 40,
      play: { key: mixKey, revision: tramMix!.id, kind: kinds.track }, meta: ['84 BPM', 'F MIN', 'CC BY 4.0'] });
    expect(structuredClone(items)).toEqual(items);
  });

  it('shows a mix without its song as a MIX card, linked to its song when it names one', () => {
    const es = parse([soloMix!, tramMix!]);
    const items = feedItems(es, people(es));
    expect(items.map((i) => [i.type, i.title, i.song])).toEqual([['mixes', 'Solo', undefined], ['mixes', 'Late Tram', `${kinds.song}:${nadia.pk}:tram`]]);
    expect(items[1]!.target).toBe(items[1]!.key);
  });

  it('keeps a release whose tracks are not all shown', () => {
    const other = nadia.sign(album(nadia.pk, { d: 'ep', title: 'EP', tracks: [`${kinds.track}:${nadia.pk}:tram`, `${kinds.track}:${nadia.pk}:gone`], releaseType: 'ep', publishedAt: now }, now));
    const es = parse([tramMix!, soloSingle!, other]);
    const items = feedItems(es, people(es));
    expect(items.filter((i) => i.type === 'releases').map((i) => [i.title, i.meta])).toEqual([['EP', ['2 TRACKS']], ['Solo', ['1 TRACK']]]);
  });

  it('links stems to their song', () => {
    const [stems] = stemsAsset(input('tram', 'Late Tram'), [{ part: 'drums' }], { song: true, stems: true }).build(nadia.pk, now);
    const items = feedItems(parse([nadia.sign(stems!)]), people([]));
    expect(items[0]).toMatchObject({ type: 'stems', song: `${kinds.song}:${nadia.pk}:tram` });
  });

  it('names what a comment is about and plays it from the comment’s position', () => {
    const c = joe.sign(comment(joe.pk, tramMix!, 'that bass drop', { position: 72.5 }, now - 10));
    const es = parse([c]), roots = parse([tramMix!]);
    const [card] = feedItems(es, people(es, roots));
    expect(card).toMatchObject({ type: 'comments', author: 'joe', title: 'Late Tram', target: c.id,
      comment: { text: 'that bass drop', position: 72.5, rootKey: roots[0]!.key, root: { title: 'Late Tram', author: 'nadia', kind: kinds.track } },
      play: { key: roots[0]!.key, revision: tramMix!.id, kind: kinds.track } });
    expect(missingRoots(es, people(es, roots).lookup)).toEqual([]);
    const lonely = feedItems(es, people(es));
    expect(lonely[0]!.comment!.root).toBeNull();
    expect(missingRoots(es, people(es).lookup)).toEqual([roots[0]!.key]);
  });

  it('is newest first, and the type toggles filter what was read without changing what is hidden', () => {
    const c = joe.sign(comment(joe.pk, tramMix!, 'late', {}, now));
    const es = parse([tram, tramMix!, tramSingle!, soloMix!, c]);
    const items = feedItems(es, people(es));
    expect(items.map((i) => i.type)).toEqual(['comments', 'mixes', 'songs']);
    expect(ofTypes(items, ['songs', 'releases']).map((i) => i.type)).toEqual(['songs']);
    expect(ofTypes(items, ['comments']).map((i) => i.comment?.text)).toEqual(['late']);
  });

  it('reads every wubl kind and the comments on them, for everyone or one author', () => {
    expect(typeOf(kinds.track)).toBe('mixes');
    expect(typeOf(kinds.manifest)).toBe('modules');
    expect(typeOf(1)).toBeNull();
    const all = feedQuery(), theirs = feedQuery(nadia.pk);
    expect(all.filters.at(-1)).toMatchObject({ kinds: [kinds.comment], '#K': expect.arrayContaining(['33572', '36787', '34139']) });
    expect(all.filters.flatMap((f) => f.kinds ?? [])).toEqual(expect.arrayContaining([33570, 33571, 33572, 33573, 33574, 33575, 33576, 34139, 35129, 36787, 1111]));
    expect(theirs.filters.every((f) => f.authors?.[0] === nadia.pk)).toBe(true);
  });
});

describe('a comment’s position', () => {
  it('is seconds to 0.1, inside the audio, never exponent notation', () => {
    expect(commentPosition(12.345)).toBe(12.3);
    expect(commentPosition(-3)).toBe(0);
    expect(commentPosition(1e-7)).toBe(0);
    expect(commentPosition(1000, 92.46)).toBe(92.4);
    expect(commentPosition(92.46, 92.46)).toBe(92.4);
    expect(commentPosition(Number.NaN)).toBeUndefined();
    expect(commentPosition(1e30)).toBe(86400);
    for (const s of [0.1, 0.7, 3.05, 59.95, 1e-9, 123456.78]) {
      const c = comment(joe.pk, release('p', 'P', now)[0]!, 'x', { position: commentPosition(s, 200000) });
      expect(c.tags.find((t) => t[0] === 'position')![1]).toMatch(/^\d+(\.\d+)?$/);
    }
  });
});
