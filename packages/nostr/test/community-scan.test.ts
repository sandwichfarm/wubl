import { afterEach, expect, it, vi } from 'vitest';
import { concat, firstValueFrom, lastValueFrom, of, Subject, throwError, toArray } from 'rxjs';
import { Catalog, follows, kinds, NostrClient, parseEvent, relayList, report, validateSettings } from '../src/index.ts';
import { discover, type Coverage } from '../src/discovery.ts';
import { migrationFeed } from '../src/migration-feed.ts';
import * as network from '../src/network.ts';
import * as routing from '../src/routing.ts';
import { plans, relayJobs, Requests, type Session } from '../src/scan.ts';
import { alice, bob, carol, dan, fakeRelay, hub, inbox, now, remote } from './fixtures.ts';

const catalogs: Catalog[] = [];

function session(io: network.RelayIO, relays = [hub]): Session {
  const settings = validateSettings({ relays, maxRelays: 1, lookupRelays: [] });
  const catalog = new Catalog();
  catalogs.push(catalog);
  return { io, settings, catalog, owner: alice.pk };
}

afterEach(() => {
  for (const catalog of catalogs.splice(0)) catalog.close();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('reclaims a full relay slot and aborts its old jobs before assigning the replacement', () => {
  const requests = new Requests(1);
  const first = requests.add(hub, [{}], true);
  expect(requests.add(remote, [{}])).toEqual([]);
  expect(first[0]?.signal?.aborted).toBe(false);
  requests.retain([remote]);
  expect(first[0]?.signal?.aborted).toBe(true);
  expect(requests.add(remote, [{}])).toMatchObject([{ url: remote }]);
});

it('charges invalid and duplicate frames before parsing, separately for every relay', async () => {
  const valid = alice.sample('one');
  const relay = fakeRelay();
  relay.io.read = url => url === hub ? of(null, valid, valid, bob.sample('late')) : of(valid);
  const active = session(relay.io);
  active.settings = validateSettings({ maxEventsPerRequest: 3 });
  const jobs = [hub, remote].map(url => ({ url, filters: [{ kinds: [kinds.sample] }] }));
  const events = await lastValueFrom(relayJobs(active, jobs, 'results').pipe(toArray()));
  expect(events.filter(v => v.type === 'relay')).toMatchObject([
    { relay: hub, outcome: 'limited', received: 3, rejected: 1 },
    { relay: remote, outcome: 'eose', received: 1, rejected: 0 },
  ]);
  expect(active.catalog.query([{}]).map(p => p.event.id)).toEqual([valid.id]);
});

it('a relay that answered before disconnecting gets its remaining requests', async () => {
  const relay = fakeRelay();
  const valid = alice.sample('one');
  relay.io.read = () => concat(of(valid), throwError(() => Error('lost connection')));
  const jobs = [1, 2, 3].map(limit => ({ url: hub, filters: [{ limit }] }));
  const events = await lastValueFrom(relayJobs(session(relay.io), jobs, 'results').pipe(toArray()));
  expect(events.filter(v => v.type === 'relay').map(p => p.outcome)).toEqual(['failed', 'failed', 'failed']);
});

it('keeps waiting when a new directory snapshot needs no additional relay jobs', () => {
  vi.useFakeTimers();
  const stream = new Subject<unknown>();
  const relay = fakeRelay();
  relay.io.read = () => stream;
  const snapshots: number[] = [];
  const changes = plans(session(relay.io), lookup => lookup([{ authors: [alice.pk], kinds: [kinds.follows] }]));
  const feed = changes.subscribe(rows => snapshots.push(rows.length));
  stream.next(alice.sign(follows(alice.pk, [bob.pk])));
  vi.advanceTimersByTime(8);
  expect(snapshots).toEqual([0, 1]);
  expect(feed.closed).toBe(false);
  stream.complete();
  expect(feed.closed).toBe(true);
});

it('propagates migration callback errors without admitting the legacy source', async () => {
  const source = alice.sample('legacy');
  source.tags = source.tags.filter(t => !t[1]?.startsWith('rid:'));
  const relay = fakeRelay({ [hub]: [alice.sign(source)] });
  const active = session(relay.io);
  active.legacy = () => { throw Error('review unavailable'); };
  const jobs = [{ url: hub, filters: [{ authors: [alice.pk], since: source.created_at, until: source.created_at }] }];
  await expect(firstValueFrom(relayJobs(active, jobs, 'results'))).rejects.toThrow('review unavailable');
  expect(active.catalog.query([{}])).toEqual([]);
});

it('propagates a failed version check through discovery without creating a migration review', async () => {
  const source = alice.sample('review');
  source.tags = source.tags.filter(tag => !tag[1]?.startsWith('rid:'));
  const relay = fakeRelay({ [hub]: [alice.sign(source)] });
  const active = session(relay.io);
  vi.spyOn(active.catalog, 'superseded').mockImplementation(() => { throw Error('version lookup failed'); });
  await expect(lastValueFrom(migrationFeed(active, {}))).rejects.toThrow('version lookup failed');
  expect(relay.writes).toEqual([]);
});

it('forwards offline catalogue errors without opening a socket', async () => {
  const relay = fakeRelay();
  const active = session(relay.io);
  const stream = vi.spyOn(active.catalog, 'stream').mockReturnValue(throwError(() => Error('corrupt catalogue')));
  const feed = discover(active, { filters: [{}] }, { offline: true });
  await expect(lastValueFrom(feed)).rejects.toThrow('corrupt catalogue');
  stream.mockImplementationOnce(() => { throw Error('catalogue unavailable'); });
  await expect(lastValueFrom(feed)).rejects.toThrow('catalogue unavailable');
  expect(relay.reads).toEqual([]);
});

it('counts authors covered by a broad relay request even when their own filter already has a slot', async () => {
  const relay = fakeRelay({ [hub]: [bob.sample('new')] });
  const active = session(relay.io);
  active.catalog.ingest(bob.sign(relayList(bob.pk, { read: [], write: [hub] })));
  const filters = [{ kinds: [kinds.sample] }, { kinds: [kinds.sample], authors: [bob.pk] }];
  const progress: Coverage[] = [];
  const results = await lastValueFrom(discover(active, { filters }, { coverage: row => progress.push(row) }).pipe(toArray()));
  expect(results.filter(v => v.type === 'insert')).toHaveLength(1);
  expect(progress.at(-1)).toMatchObject({ people: 1, reached: 1, done: true });
});

it('drops foreign catalogue changes during review and cancels a late live retry on shutdown', async () => {
  vi.useFakeTimers();
  const relay = fakeRelay();
  const stream = new Subject<unknown>();
  relay.io.read = () => stream;
  const active = session(relay.io);
  const reviews = vi.fn();
  const review = migrationFeed(active, {}).subscribe(reviews);
  active.catalog.ingest(bob.sample('foreign'));
  expect(reviews).not.toHaveBeenCalled();
  review.unsubscribe();
  const feed = discover(active, { filters: [{ kinds: [kinds.sample] }] }, { live: true });
  const completion = expect(lastValueFrom(feed)).rejects.toThrow('Catalogue closed');
  stream.next('EOSE');
  stream.complete();
  active.catalog.close();
  await vi.advanceTimersByTimeAsync(5000);
  await completion;
});

it('propagates directory setup errors and a catalogue closed during a pending replan', async () => {
  vi.useFakeTimers();
  const contacts = alice.sign(follows(alice.pk, [bob.pk]));
  const active = session(fakeRelay({ [hub]: [contacts] }).io);
  const project = (lookup: routing.Lookup) => lookup([{ kinds: [kinds.follows], authors: [alice.pk] }]);
  vi.spyOn(network, 'readRelay').mockImplementationOnce(() => { throw Error('worker initialization failed'); });
  await expect(lastValueFrom(plans(active, project))).rejects.toThrow('worker initialization failed');
  const done = expect(lastValueFrom(plans(active, project))).rejects.toThrow('Catalogue closed');
  active.catalog.close();
  await vi.runAllTimersAsync();
  await done;
});

it('bounds directory fanout and ignores missing lists and unrelated catalogue rows', async () => {
  const relay = fakeRelay();
  const active = session(relay.io, [hub, remote, inbox]);
  const contacts = parseEvent(alice.sign(follows(alice.pk, [bob.pk])));
  const lists = parseEvent(alice.sign(relayList(alice.pk, { read: [], write: [inbox] })));
  vi.spyOn(active.catalog, 'query').mockReturnValue([contacts, lists]);
  const select = vi.spyOn(routing, 'listRelays').mockReturnValue([{ pubkey: alice.pk }]);
  const result = plans(active, lookup => lookup([
    { kinds: [kinds.relays] }, { kinds: [kinds.profile] }, { authors: [alice.pk], kinds: [kinds.follows] },
  ]));
  expect(await lastValueFrom(result)).toEqual([contacts, lists]);
  expect(select).toHaveBeenCalledWith([{ pubkey: alice.pk, relays: [inbox] }], alice.pk, 1);
  expect(relay.reads.map(r => r.url)).toEqual([hub, remote]);
});

it('treats a raw EOSE as a marker and never records a cancelled request as answered', async () => {
  const relay = fakeRelay();
  const client = new NostrClient({ io: relay.io });
  const read = { pubkey: alice.pk, kinds: [kinds.sample], relays: [hub] };
  expect((await client.authored(read, AbortSignal.abort())).answered).toEqual([]);
  expect(relay.reads).toEqual([]);
  const entry = alice.sample('raw');
  vi.spyOn(network, 'readRelay').mockReturnValueOnce(of(entry, 'EOSE'));
  expect(await client.authored(read)).toMatchObject({ events: [{ id: entry.id }], answered: [hub] });
  client.close();
});

it('does not grant trust to an unknown identity on a consumer copy and forwards context errors', async () => {
  const target = parseEvent(alice.sample('song'));
  const client = new NostrClient({ owner: bob.pk, io: fakeRelay().io });
  const own = bob.sign(report(bob.pk, target.event, 'spam', '', {}, now + 1));
  client.catalog.ingest(own);
  client.catalog.ingest(carol.sign(report(carol.pk, target.event, 'spam', '', {}, now)));
  const counts: number[] = [];
  await new Promise<void>((resolve, reject) => client.context(target, { offline: true }).subscribe({
    next(summary) {
      counts.push(summary.trustedReports.length);
      if (summary.reports.length === 1) summary.reports[0]!.event.pubkey = dan.pk;
    },
    complete: resolve, error: reject,
  }));
  expect(counts).toEqual([0, 1, 0]);
  expect(client.catalog.query([{ ids: [own.id] }])[0]?.event.pubkey).toBe(bob.pk);
  client.close();
  await expect(lastValueFrom(client.context(target))).rejects.toThrow('Client closed');
});
