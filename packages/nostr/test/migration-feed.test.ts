import { expect, it, vi } from 'vitest';
import { firstValueFrom, lastValueFrom, of, Subject, toArray } from 'rxjs';
import { deletion, NostrClient, Settings, Signing, signMigration, type MigrationChangeEvent } from '../src/index.ts';
import { alice, bob, fakeRelay, hub, now, remote } from './fixtures.ts';

function legacy(d: string, createdAt = now, texture = false) {
  const event = alice.sample(d, createdAt);
  event.tags = event.tags.filter(t => !t[1]?.startsWith('rid:'));
  if (texture) event.tags.find(t => t[1] === 'type:one-shot')![1] = 'type:texture';
  return alice.sign(event);
}

it('only scans on request and emits one verified, owned legacy candidate without caching or publishing it', async () => {
  const good = legacy('good'), wrong = legacy('old', now - 60), current = alice.sample('valid');
  const malformed = legacy('bad', now, true);
  malformed.tags = malformed.tags.filter(t => t[0] !== 'file');
  const io = fakeRelay();
  const read = io.io.read;
  io.io.read = (url, filters, live, ms) => filters[0]?.kinds?.includes(33575) ?
    of(null, { ...good, content: 'fake' }, bob.sign(good), alice.sign(malformed), wrong, good, current, good) : read(url, filters, live, ms);
  const c = new NostrClient({ owner: alice.pk, io: io.io, settings: { relays: [hub, remote] } });
  const result = await lastValueFrom(c.migrations({ since: now }).pipe(toArray()));
  const proposals = result.filter(p => p.type === 'review');
  expect(proposals).toHaveLength(1);
  expect(proposals[0]?.plan).toMatchObject({ status: 'ready', original: { id: good.id } });
  expect(c.catalog.query([{}]).map(x => x.event.id)).toEqual([current.id]);
  expect(io.writes).toEqual([]);
  c.close();
});

it('withdraws stale previews in place and guards a review even after the relay scan completed', async () => {
  const arrivals = new Subject<unknown>();
  const f = fakeRelay();
  f.io.read = (_, filters) => filters[0]?.kinds?.includes(33575) ? arrivals : of('EOSE');
  const c = new NostrClient({ owner: alice.pk, io: f.io, settings: { lookupRelays: [], relays: [hub] } });
  const changes: MigrationChangeEvent[] = [];
  const sub = c.migrations({ limit: 2 }).subscribe(change => { if (change.type !== 'relay') changes.push(change); });
  const a = legacy('same'), b = legacy('same', now + 1, true), d = legacy('deleted');
  c.catalog.ingest(alice.sign(deletion(alice.pk, d)));
  for (const e of [a, b, d, a, alice.sample('same', now + 2), a, legacy('untouched')]) arrivals.next(e);
  arrivals.complete();
  expect(sub.closed).toBe(true);
  expect(changes.map(x => x.type === 'review' ? x.plan.status : x.type)).toEqual(['ready', 'choice', 'remove', 'ready']);
  const proposal = changes.at(-1)!;
  if (proposal.type !== 'review' || proposal.plan.status !== 'ready') throw new Error('Expected review');
  expect(proposal.currentId(proposal.plan.coordinate)).toBe(proposal.plan.original.id);
  const review = vi.fn(() => ({ approved: true }));
  const account = { getPublicKey: async () => alice.pk, signEvent: vi.fn() };
  const signing = new Signing(new Settings(alice.pk), () => account, review);
  c.catalog.ingest(alice.sign(deletion(alice.pk, proposal.plan.original, 'version')));
  await expect(signMigration(proposal.plan, signing, proposal)).rejects.toThrow('superseded');
  expect(review).not.toHaveBeenCalled();
  c.close();
});

it('bounds candidate count, handles in-flight deletions, cancellation and enforces owner scope', async () => {
  const a = legacy('a'), b = legacy('b');
  const f = fakeRelay({ [hub]: [a, b] });
  const guest = new NostrClient({ io: f.io });
  await expect(firstValueFrom(guest.migrations())).rejects.toThrow('owner');
  guest.close();
  const c = new NostrClient({ owner: alice.pk, io: f.io, settings: { lookupRelays: [], relays: [hub] } });
  await expect(firstValueFrom(c.migrations({ limit: -1 }))).rejects.toThrow('limit');
  expect(await lastValueFrom(c.migrations({ signal: AbortSignal.abort() }).pipe(toArray()))).toEqual([]);
  expect(f.reads).toEqual([]);
  const limited = await lastValueFrom(c.migrations({ limit: 1 }).pipe(toArray()));
  expect(limited.filter(x => x.type === 'review')).toHaveLength(1);
  const arrivals = new Subject<unknown>();
  f.io.read = () => arrivals;
  const changes: string[] = [];
  const sub = c.migrations().subscribe(x => changes.push(x.type));
  arrivals.next(a);
  c.catalog.ingest(alice.sign(deletion(alice.pk, a)));
  expect(changes).toEqual(['review', 'remove']);
  sub.unsubscribe();
  c.close();
});
