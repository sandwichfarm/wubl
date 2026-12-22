import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { firstValueFrom, Subject, of } from 'rxjs';
import { matchFilters } from 'nostr-tools/filter';
import { kinds, NostrClient, type FeedChange, type NostrEvent, type ParsedEvent, type PublishResult, type RelayProgress, type UnsignedEvent } from '@wubl/nostr';
import { accountCalls } from '../../src/nostr/account-calls.ts';
import { personCalls } from '../../src/nostr/person-calls.ts';
import { newestContacts, readPerson, type PersonView } from '../../src/nostr/person-read.ts';
import { fakeRelays, HUB, OUT_A, OUT_B, OUT_C } from './discover-fakes.ts';

const me = 'a'.repeat(64), artist = 'b'.repeat(64), other = 'c'.repeat(64);
const event = (pubkey: string, kind: number, tags: string[][] = [], content = '', created_at = 100): NostrEvent => ({
  id: String(kind).padEnd(64, '0'), sig: '0'.repeat(128), pubkey, kind, tags, content, created_at,
});

// These are the fields already admitted to the catalogue. The tests exercise
// consumers of parsed events without generating keys or signing on their behalf.
function entry(e: NostrEvent, data: Partial<ParsedEvent['data']> = {}): ParsedEvent {
  const d = e.tags.find(t => t[0] === 'd')?.[1] ?? '';
  return { event: e, key: [e.kind, e.pubkey, d].join(':'), data: data as ParsedEvent['data'] };
}

const progress = (relay: string, outcome: 'eose' | 'timeout' = 'eose'): RelayProgress =>
  ({ type: 'relay', phase: 'results', relay, outcome, received: 0, rejected: 0 });

function reader(...rows: ParsedEvent[]) {
  const client = new NostrClient({ owner: me, settings: { relays: [HUB], lookupRelays: [OUT_C] }, io: fakeRelays().io });
  onTestFinished(() => client.close());
  vi.spyOn(client.catalog, 'query').mockImplementation(filters => rows.filter(r => matchFilters(filters, r.event)));
  const reads: Subject<FeedChange>[] = [];
  const discover = vi.spyOn(client, 'discover').mockImplementation(() => {
    const changes = new Subject<FeedChange>();
    reads.push(changes);
    return changes;
  });
  const authored = vi.spyOn(client, 'authored').mockResolvedValue({ events: [], answered: [], on: {} });
  const publish = vi.spyOn(client, 'publish').mockReturnValue(of({ relay: HUB, id: 'fixture', status: 'rejected' }));
  return { client, rows, reads, authored, discover, publish };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('account lists in a worker session', () => {
  it('coalesces both readers, distinguishes completed relays and drops the old callback on replacement', async () => {
    const { client, rows, reads, discover } = reader();
    const guest = accountCalls(client, null, 10);
    await guest.calls.lists(vi.fn());
    expect(discover).not.toHaveBeenCalled();
    const { calls, stop } = accountCalls(client, me, 10);
    const first = vi.fn(), second = vi.fn();
    const done = calls.lists(first);
    expect(discover.mock.calls[1]?.[0].filters).toEqual([{ kinds: [kinds.follows], authors: [me], limit: 1 }]);
    reads[0]!.next({ ...progress(OUT_A), phase: 'directory' });
    expect(first).toHaveBeenCalledWith({ settled: false, answered: [] });
    rows.push(
      entry(event(me, kinds.profile), { family: 'profile', name: 'before' }),
      entry(event(me, kinds.profile, [], '', 110), { family: 'profile', displayName: 'Ada' }),
      entry(event(me, kinds.relays, [['r', HUB], ['r', OUT_A, 'read'], ['r', OUT_B, 'write'], ['r']])),
      entry(event(me, kinds.servers, [['server', 'https://files.test'], ['server'], ['other', 'ignore']])),
      entry(event(me, kinds.follows, [['p', artist], ['p', artist], ['p', other], ['p']])),
    );
    for (const change of [progress(HUB), progress(HUB), progress(OUT_B, 'timeout')]) reads[0]!.next(change);
    reads[1]!.next(progress(OUT_A));
    reads[0]!.complete();
    await vi.runAllTimersAsync();
    expect(first).toHaveBeenCalledTimes(2);
    expect(first).toHaveBeenLastCalledWith({
      settled: true, answered: [HUB], profile: { name: 'Ada' }, writeRelays: [HUB, OUT_B],
      servers: ['https://files.test'], follows: 2,
    });
    const replaced = calls.lists(second);
    await done;
    expect(reads[1]!.observed).toBe(false);
    reads[2]!.error(Error('lookup closed'));
    reads[3]!.error(Error('contacts closed'));
    expect(second).toHaveBeenCalledWith(expect.objectContaining({ settled: true, answered: [] }));
    stop();
    await replaced;
  });
});

describe('profile and contact reads', () => {
  it('reads recent writing only after the list pass, preserving profile fields, song order and relay provenance', async () => {
    const write = [OUT_A, OUT_B, OUT_C, 'wss://four.test/', 'wss://five.test/'];
    const early = entry(event(artist, kinds.song, [['d', 'first']]), { d: 'first' });
    const latest = entry(event(artist, kinds.song, [['d', 'last']], '', 120),
      { title: 'After dark', facets: ['bpm:128', 'key:Am'] });
    const { client, reads, authored, rows } = reader(early, latest,
      entry(event(artist, kinds.profile), { family: 'profile', name: 'Ada', picture: 'https://art.test/a' }),
      entry(event(artist, kinds.follows, [['p', me], ['p', me], ['p', other], ['t', 'music']])),
      entry(event(artist, kinds.relays, [['r', HUB, 'read'], ...write.map(url => ['r', url, 'write'])])),
    );
    const note = event(artist, 1, [], 'New set');
    const article = event(artist, 30023, [['d', 'tour'], ['summary', 'Tour notes']]);
    authored.mockResolvedValueOnce({
      events: [event(artist, 0, [], '{"about":"new bio"}'), note, article],
      answered: [OUT_B, HUB], on: { [note.id]: [OUT_B], [article.id]: [HUB] },
    });
    const songs = new Map<string, ParsedEvent>(), views: PersonView[] = [];
    const page = readPerson(client, artist, me, v => views.push(v), songs);
    const initial = views[0]!;
    expect(initial).toMatchObject({ follows: 2, followed: false, writeRelays: write, note: null });
    expect(initial.songs.map(s => s.title)).toEqual(['After dark', 'first']);
    expect(initial.songs[0]).toMatchObject({ bpm: '128', musicalKey: 'Am' });
    expect(songs.get(latest.key)).toBe(latest);
    for (const change of [progress(HUB), progress(HUB), progress(OUT_B, 'timeout')]) reads[0]!.next(change);
    rows.splice(rows.indexOf(early), 1);
    reads[0]!.next({ type: 'remove', key: early.key, slot: 0 });
    expect([...songs.keys()]).toEqual([latest.key]);
    expect(authored).not.toHaveBeenCalled();
    reads[0]!.complete();
    await vi.runAllTimersAsync();
    expect(authored.mock.calls[0]?.[0]).toEqual({
      pubkey: artist, kinds: [0, 1, 30023], relays: [...write.slice(0, 4), HUB], limit: 10,
    });
    expect(views.at(-1)).toMatchObject({
      profile: { name: 'Ada', picture: 'https://art.test/a', about: 'new bio' },
      note: { text: 'New set', relays: [OUT_B] }, article: { identifier: 'tour', summary: 'Tour notes', relays: [HUB] },
      lists: { relays: 2, answered: 1, done: true }, latest: { relays: 5, answered: 2, done: true },
    });
    expect(initial.lists.done).toBe(false);
    rows.push(entry(event(me, kinds.follows, [['p', artist]])));
    page.refresh();
    expect(views.at(-1)?.followed).toBe(true);
    expect(views.at(-1)?.songs.map(s => s.key)).toEqual([latest.key]);
    page.stop();
  });

  it('replaces an errored guest lookup, cancels its pending note read and forgets the prior page’s songs', async () => {
    const { client, reads, authored } = reader(entry(event(artist, kinds.song)));
    const later = new Subject<Awaited<ReturnType<NostrClient['authored']>>>();
    authored.mockReturnValueOnce(firstValueFrom(later));
    const { calls, songs } = personCalls(client, null, 5);
    const first = vi.fn(), second = vi.fn();
    const closed = calls.person(artist, first);
    expect(songs.size).toBe(1);
    reads[0]!.error(Error('directory unavailable'));
    expect(authored.mock.calls[0]?.[0].relays).toEqual([HUB]);
    const next = calls.person(other, second);
    await closed;
    expect(authored.mock.calls[0]?.[1]?.aborted).toBe(true);
    expect(songs.size).toBe(0);
    later.next({ events: [event(artist, 1, [], 'late')], on: {}, answered: [HUB] });
    await vi.runAllTimersAsync();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledWith(expect.objectContaining({ pubkey: other, followed: null, note: null }));
    calls.closePerson();
    await next;
    expect(reads[1]!.observed).toBe(false);
  });

  it('combines relay sources once and chooses the newer contact revision even when a relay is behind', async () => {
    const cached = event(me, 3, [['p', other]]), newer = { ...cached, created_at: 103 };
    const { client, authored } = reader(entry(cached), entry(event(me, kinds.relays, [['r', OUT_A], ['r', HUB]])));
    authored.mockResolvedValueOnce({ events: [{ ...cached, created_at: 90 }], answered: [OUT_A], on: {} });
    expect(await newestContacts(client, me)).toEqual({ event: cached, answered: 1, asked: 3 });
    expect(authored.mock.calls[0]?.[0]).toEqual({ pubkey: me, kinds: [3], relays: [OUT_A, HUB, OUT_C] });
    authored.mockResolvedValueOnce({ events: [newer], answered: [HUB], on: {} });
    expect((await newestContacts(client, me)).event).toBe(newer);
    expect((await newestContacts(client, me)).event).toBe(cached);
  });

  it('requires an answered read and explicit creation, then reports acceptance and refreshes the open page', async () => {
    const { client, rows, authored, publish } = reader();
    const sign = vi.fn(async (e: UnsignedEvent) => ({ ...e, id: 'fixture', sig: 'fixture' }));
    const guest = personCalls(client, null, 1);
    expect(await guest.calls.setFollow(artist, true, true, sign)).toMatchObject({ ok: false });
    expect(authored).not.toHaveBeenCalled();
    const { calls, stop } = personCalls(client, me, 1);
    const shown = vi.fn();
    const open = calls.person(artist, shown);
    const follow = (create = false) => calls.setFollow(artist, true, create, sign);
    expect(await follow(true)).toMatchObject({ ok: false });
    authored.mockResolvedValue({ events: [], answered: [HUB], on: {} });
    expect(await follow()).toMatchObject({ ok: false, canCreate: true });
    expect(sign).not.toHaveBeenCalled();
    publish.mockImplementationOnce(signed => {
      rows.push(entry(signed as NostrEvent));
      const results: PublishResult[] = [{ relay: HUB, id: 'fixture', status: 'accepted' }, { relay: OUT_A, id: 'fixture', status: 'timeout' }];
      return of(...results);
    });
    expect(await follow(true)).toMatchObject({ ok: true, text: expect.stringContaining('1 of 2') });
    expect(sign).toHaveBeenCalledWith(expect.objectContaining({ pubkey: me, kind: 3, tags: [['p', artist]] }));
    await vi.runAllTimersAsync();
    expect(shown).toHaveBeenLastCalledWith(expect.objectContaining({ followed: true }));
    expect(await follow()).toMatchObject({ ok: true });
    expect(publish).toHaveBeenCalledTimes(1);
    expect(await calls.setFollow(artist, false, false, sign)).toMatchObject({ ok: false });
    expect(sign.mock.calls.at(-1)?.[0].tags).toEqual([]);
    publish.mockReturnValueOnce(of({ relay: HUB, id: 'fixture', status: 'accepted' }));
    expect(await calls.setFollow(artist, false, false, sign)).toMatchObject({ ok: true });
    stop();
    await open;
  });
});
