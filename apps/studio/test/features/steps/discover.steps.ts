import { After, Given, Then, When } from 'quickpickle';
import { expect } from 'vitest';
import { deletion, type NostrClient, type NostrEvent } from '@wubl/nostr';
import { DiscoverFeed, type Source } from '../../../src/nostr/discover.ts';
import { client, fakeRelays, HUB, now, OUT_A, OUT_B, person, until, type Person } from '../../nostr/discover-fakes.ts';

/** Scenario state for DISCOVER: in-memory relays only (HUB is the wubl relay set; A and B are outboxes). */
interface World {
  me: Person | null;
  people: Record<string, Person>;
  hub: NostrEvent[];
  outbox: Record<string, NostrEvent[]>;
  modules: Record<string, NostrEvent>;
  relays?: ReturnType<typeof fakeRelays>;
  client?: NostrClient;
  feed?: DiscoverFeed;
}
const w = (state: unknown) => {
  const s = state as Partial<World> & Record<string, unknown>;
  if (!s.people) Object.assign(s, { me: person('me'), people: {}, hub: [], outbox: {}, modules: {} });
  return s as World;
};
const who = (s: World, name: string) => (s.people[name] ??= person(name));
const relayOf: Record<string, string> = { A: OUT_A, B: OUT_B };

async function open(s: World, source: Source) {
  s.relays ??= fakeRelays({ [HUB]: s.hub, ...s.outbox });
  s.client ??= client(s.relays.io, s.me?.pk);
  s.feed?.close();
  s.feed = new DiscoverFeed({ client: s.client, owner: s.me?.pk ?? null, live: true });
  s.feed.source = source;
  s.feed.start();
  await until(() => s.feed!.directory !== 'loading' && s.feed!.view().progress.answered > 0, 'relays to answer');
  await new Promise((r) => setTimeout(r, 20));
}
const titles = (s: World) => s.feed!.view().rows.map((r) => r.title);

Given('I follow alice and bob', (state) => {
  const s = w(state);
  s.hub.push(s.me!.follows([who(s, 'alice'), who(s, 'bob')]));
});
Given('alice writes only to relay A, bob only to relay B', (state) => {
  const s = w(state);
  for (const [name, r] of [['alice', 'A'], ['bob', 'B']] as const) {
    const p = who(s, name);
    s.hub.push(p.writes([relayOf[r]!]));
    const m = p.module(name + '-mod', `${name} module`);
    s.modules[name] = m;
    (s.outbox[relayOf[r]!] ??= []).push(m);
  }
});
Given('I am not signed in', (state) => {
  const s = w(state);
  s.me = null;
  const stranger = who(s, 'stranger');
  s.hub.push(stranger.module('hum', 'Hum'));
});
Given('alice and bob both follow carol, bob follows dan', (state) => {
  const s = w(state);
  s.hub.push(who(s, 'alice').follows([who(s, 'carol')]), who(s, 'bob').follows([who(s, 'carol'), who(s, 'dan')]));
});
Given('alice, carol, dan and a stranger each published a module', (state) => {
  const s = w(state);
  // The newest first would win on recency alone: the stranger's is newest, alice's oldest.
  ['alice', 'carol', 'dan', 'stranger'].forEach((name, i) => s.hub.push(who(s, name).module(name + '-mod', `${name} module`, now - 30 + i * 10)));
});

When('I open DISCOVER on {word}', async (state, source: string) => {
  await open(w(state), source === 'FOLLOWS' ? 'following' : source === 'GLOBAL' ? 'global' : 'network');
});
When('alice deletes her module', async (state) => {
  const s = w(state);
  const alice = who(s, 'alice');
  // The catalogue learns of the deletion (from any subscription): the live feed drops only that row.
  s.client!.catalog.ingest(alice.sign(deletion(alice.pk, s.modules.alice!)));
  await until(() => !titles(s).includes('alice module'), 'removal');
});

Then('I see modules from alice and bob', (state) => {
  const s = w(state);
  expect(titles(s).sort()).toEqual(['alice module', 'bob module']);
  expect(s.feed!.view().rows.every((r) => r.trust.text === 'FOLLOWED')).toBe(true);
});
Then('relay A was asked only about alice', (state) => {
  const s = w(state);
  const asked = s.relays!.authorsAsked(OUT_A);
  expect([...asked.authors]).toEqual([who(s, 'alice').pk]);
  expect(asked.authorless).toBe(false);
});
Then('FOLLOWS asks me to sign in or paste an npub', async (state) => {
  const s = w(state);
  s.relays ??= fakeRelays({ [HUB]: s.hub });
  s.client ??= client(s.relays.io);
  s.feed = new DiscoverFeed({ client: s.client, owner: null });
  s.feed.source = 'following';
  s.feed.start();
  expect(s.feed.view().needsAccount).toBe(true);
  expect(s.relays.reads).toEqual([]);
});
Then('GLOBAL lists items from the wubl relay set', async (state) => {
  const s = w(state);
  await open(s, 'global');
  expect(titles(s)).toEqual(['Hum']);
  expect(s.relays!.reads.every((r) => r.url === HUB)).toBe(true);
});
Then('the modules are ranked {word} {word} {word} {word}', (state, ...names: string[]) => {
  expect(titles(w(state))).toEqual(names.map((n) => n.replace(/,$/, '') + ' module'));
});
Then('their trust reads {string}, {string}, {string}, {string}', (state, ...labels: string[]) => {
  expect(w(state).feed!.view().rows.map((r) => r.trust.text)).toEqual(labels);
});
Then("I see only bob's module", (state) => {
  expect(titles(w(state))).toEqual(['bob module']);
});

After((state) => {
  const s = state as Partial<World>;
  s.feed?.close();
  s.client?.close();
});
