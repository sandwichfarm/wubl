import { afterEach, describe, expect, it } from 'vitest';
import { kinds } from '@wubl/nostr';
import { expose, remote, transferViews, type Port, type Remote } from '../../src/nostr/port.ts';
import { social, type DetailView, type FeedPatch, type Social } from '../../src/nostr/social.ts';
import { sessionBlossom } from '../../src/nostr/social-client.ts';
import { fakeRelays, HUB, now, OUT_A, person, until } from './discover-fakes.ts';

const closers: (() => void)[] = [];
afterEach(() => { for (const c of closers.splice(0)) c(); });

/** Two ends of a real message channel: everything is structured-cloned, as between the studio and its worker. */
function over<T extends object>(api: T): Remote<T> {
  const { port1, port2 } = new MessageChannel();
  expose(port1 as unknown as Port, api);
  const r = remote<T>(port2 as unknown as Port);
  closers.push(() => { r.close('closed'); port1.close(); port2.close(); });
  return r.api;
}

describe('port', () => {
  it('delivers an already aborted signal before a worker can start reading', async () => {
    let reads = 0;
    const api = over({ read: ({ signal }: { signal: AbortSignal }) => { signal.throwIfAborted(); reads++; } });
    await expect(api.read({ signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' });
    expect(reads).toBe(0);
  });

  it('only transfers callback channels explicitly handed over by their owner', async () => {
    const api = over({ first: async (channels: () => Promise<Float32Array[]>) => (await channels()).map(x => x[0]) });
    const shared = [new Float32Array(20000).fill(0.5)];
    expect(await api.first(async () => shared)).toEqual([0.5]);
    expect(shared[0]!.length).toBe(20000);
    const decoded = [new Float32Array([0.75]), new Float32Array([-0.5])];
    expect(await api.first(async () => transferViews(decoded))).toEqual([0.75, -0.5]);
    expect(decoded.map(x => x.byteLength)).toEqual([0, 0]);
  });

  it('runs callbacks on the caller\'s side, aborts across it and keeps an error\'s fault', async () => {
    const api = over({
      twice: async (n: number, o: { ask: (n: number) => Promise<number> }) => await o.ask(n) + await o.ask(n),
      wait: (s: AbortSignal) => new Promise<string>((ok) => { s.addEventListener('abort', () => ok('stopped')); }),
      fail: () => { throw Object.assign(new Error('gone'), { fault: 'missing' }); },
    });
    expect(await api.twice(4, { ask: async (n) => n * 10 })).toBe(80);
    const stop = new AbortController(), waiting = api.wait(stop.signal);
    stop.abort();
    expect(await waiting).toBe('stopped');
    await expect(api.fail()).rejects.toMatchObject({ message: 'gone', fault: 'missing' });
    await expect((api as unknown as Record<string, () => Promise<unknown>>).toString!()).rejects.toThrow(/No such call/);
  });
});

describe('a Nostr session across a worker boundary', () => {
  const me = person('me'), alice = person('alice'), coord = `${kinds.module}:${alice.pk}:wobble`;
  const session = (s: Social) => { closers.push(() => s.close()); return over(s); };

  it('sends every row once, then only what changed, and the detail with nothing left to look up', async () => {
    const relays = fakeRelays({ [HUB]: [me.follows([alice]), alice.writes([OUT_A]), alice.profile()],
      [OUT_A]: [alice.module('wobble', 'Wobble'), alice.preset('warm', coord, { depth: 2 })] });
    const s = session(social({ owner: me.pk, settings: { relays: [HUB], lookupRelays: [] }, io: relays.io, paceMs: 5 }));
    const patches: FeedPatch[] = [];
    s.discover({ source: 'following', kind: 'everything', facets: [], text: '' }, (p) => { patches.push(p); }).catch(() => {});
    await until(() => patches.at(-1)?.progress.done === true && patches.at(-1)?.order.length === 2, 'both rows');
    const rows = new Map(patches.flatMap((p) => p.put).map((r) => [r.key, r]));
    expect(rows.get(coord)).toMatchObject({ title: 'Wobble', author: 'alice', trust: { text: 'FOLLOWED' } });
    expect(rows.get(coord)).not.toHaveProperty('entry');
    const before = patches.length;
    relays.push(OUT_A, alice.module('second', 'Second', now + 5));
    await until(() => patches.at(-1)?.order.length === 3, 'the new row');
    expect(patches.slice(before).flatMap((p) => p.put).map((r) => r.title)).toEqual(['Second']);

    let d: DetailView | undefined;
    s.detail(coord, (x) => { d = x; }).catch(() => {});
    await until(() => !!d?.checked && d.presets.length === 1, 'detail');
    expect(d).toMatchObject({ key: coord, target: { ok: true }, manifests: [`${kinds.manifest}:${alice.pk}:wobble`] });
    expect(d!.presets[0]).toMatchObject({ name: 'WARM', use: { params: { depth: 2 } } });
  });

  it('waits for the studio to take a patch before it sends the next', async () => {
    const relays = fakeRelays({ [HUB]: [alice.module('a', 'A')] });
    const s = session(social({ owner: null, settings: { relays: [HUB], lookupRelays: [] }, io: relays.io, paceMs: 1 }));
    let taken = 0, free = () => {};
    s.discover({ source: 'global', kind: 'everything', facets: [], text: '' }, () => { taken++; return new Promise<void>((ok) => { free = ok; }); }).catch(() => {});
    await until(() => taken === 1, 'the first patch');
    for (let i = 0; i < 20; i++) relays.push(HUB, alice.module(`m${i}`, `M${i}`, now + i));
    await new Promise((r) => setTimeout(r, 40));
    expect(taken).toBe(1);
    free();
    await until(() => taken === 2, 'one patch for all of it');
  });

  it('a file to upload crosses in parts and arrives whole', async () => {
    const s = social({ owner: null }), seen: number[] = [], file = Uint8Array.from({ length: 2500 }, (_, i) => i % 251);
    closers.push(() => s.close());
    let got: Uint8Array | undefined;
    const store = new Map<string, Uint8Array>();
    const b = sessionBlossom(over({ ...s, part: (id: string, size: number, at: number, x: Uint8Array) => { seen.push(x.length); const w = store.get(id) ?? new Uint8Array(size); w.set(x, at); store.set(id, w); },
      upload: async (_server: string, id: string, sha: string) => { got = store.get(id); return { ok: true as const, descriptor: { url: '', sha256: sha, size: 0 } }; } }) as never, 1000);
    expect((await b.upload('https://b.test', file, 'x', 'audio/wav', {})).ok).toBe(true);
    expect(seen).toEqual([1000, 1000, 500]);
    expect(got).toEqual(file);
  });
});
