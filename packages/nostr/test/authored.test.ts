import { describe, expect, it } from 'vitest';
import { throwError } from 'rxjs';
import { NostrClient, type NostrEvent } from '../src/index.ts';
import { alice, bob, fakeRelay, hub, now, remote } from './fixtures.ts';

const note = (who: typeof alice, content: string, at: number, kind = 1): NostrEvent => who.sign({ pubkey: who.pk, kind, created_at: at, tags: [], content });

describe('NostrClient.authored', () => {
  it('reads one author’s kinds the catalogue does not list, newest first, once each, and says who answered', async () => {
    const old = note(alice, 'old', now - 50), fresh = note(alice, 'fresh', now), article = note(alice, '# hi', now - 10, 30023);
    const relay = fakeRelay({ [hub]: [old, fresh, article, note(bob, 'not hers', now + 5)], [remote]: [fresh] });
    const read = relay.io.read;
    relay.io.read = (url, filters, live) => url === 'wss://down.example/' ? throwError(() => new Error('down')) : read(url, filters, live);
    const client = new NostrClient({ io: relay.io, settings: { relays: [hub] } });
    const r = await client.authored({ pubkey: alice.pk, kinds: [1, 30023], relays: [hub, remote, 'wss://down.example/'], limit: 5 });
    expect(r.events.map(e => e.content)).toEqual(['fresh', '# hi', 'old']);
    expect(r.answered.sort()).toEqual([hub, remote].sort());
    expect(r.on[fresh.id]!.sort()).toEqual([hub, remote].sort());
    expect(client.catalog.query([{ authors: [alice.pk] }])).toEqual([]);
    client.close();
  });
  it('drops events that are not signed by the author or are of another kind', async () => {
    const forged = { ...note(alice, 'x', now), content: 'changed' };
    const relay = fakeRelay({ [hub]: [forged, note(alice, 'profile', now, 0)] });
    const client = new NostrClient({ io: relay.io });
    expect((await client.authored({ pubkey: alice.pk, kinds: [1], relays: [hub] })).events).toEqual([]);
    client.close();
  });
});
