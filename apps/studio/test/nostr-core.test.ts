import './nostr/no-network.ts';
import { describe, expect, it } from 'vitest';
import { GLYPH, itemStates, rollup, stateOf } from '../src/nostr/states.ts';
import { assetKey, Ledger, outcomeOf, type LedgerRecord } from '../src/nostr/ledger.ts';
import { Pacer, isRateLimited } from '../src/nostr/pacer.ts';
import { Blossom, base64url } from '../src/nostr/blossom.ts';
import { canonical, contentHash, hashChunked, hex, orderAssets, projectAssets } from '../src/nostr/assets.ts';
import { memoryKV, store } from '../src/nostr/store.ts';
import { fakeBlossom, fakeClock, fakeSigner, bytes, SERVER_S } from './nostr/fakes.ts';
import { blockedAttempts, NetworkBlocked } from './nostr/no-network.ts';

const rec = (over: Partial<LedgerRecord> = {}): LedgerRecord => ({
  coordinate: '33575:x:y', eventId: 'e', contentHash: 'h', publishedAt: 1, ignored: [],
  relays: { A: { status: 'accepted' }, B: { status: 'accepted' } },
  servers: { S: { f: 'uploaded' }, T: { f: 'present' } }, ...over,
});

describe('states', () => {
  it('has a glyph for each of the ten states', () => {
    expect(itemStates).toHaveLength(10);
    for (const s of itemStates) expect(GLYPH[s].label).toMatch(/^[A-Z -]+$/);
    expect(new Set(itemStates.map(s => GLYPH[s].shape + GLYPH[s].colour + GLYPH[s].mark)).size).toBe(10);
  });

  it('derives one state per item', () => {
    expect(stateOf({ builtIn: true, record: rec() })).toBe('built-in');
    expect(stateOf({ fromOthers: true })).toBe('from-others');
    expect(stateOf({ localHash: 'h' })).toBe('draft');
    expect(stateOf({ localHash: 'h', record: rec(), job: 'sending' })).toBe('sending');
    expect(stateOf({ localHash: 'h', record: rec() })).toBe('published');
    expect(stateOf({ localHash: 'changed', record: rec() })).toBe('modified');
    expect(stateOf({ localHash: 'h', record: rec({ relays: { A: { status: 'accepted' }, C: { status: 'rejected', message: 'blocked: pow' } } }) })).toBe('partial');
    expect(stateOf({ localHash: 'h', record: rec({ relays: { A: { status: 'rejected' } } }) })).toBe('failed');
    expect(stateOf({ localHash: 'h', record: rec({ servers: { S: { f: 'failed' }, T: { f: 'failed' } } }) })).toBe('failed');
    expect(stateOf({ localHash: 'h', record: rec({ servers: { S: { f: 'uploaded' }, T: { f: 'failed' } } }) })).toBe('partial');
    expect(stateOf({ localHash: 'h', record: rec({ servers: { S: { f: 'uploaded' }, T: { f: 'failed' } }, ignored: ['T'] }) })).toBe('published');
  });

  it('rolls a project up: MODIFIED wins over PUBLISHED, counts every part', () => {
    const r = rollup('published', [{ key: 'p', state: 'modified' }, { key: 'm', state: 'built-in' }, { key: 's', state: 'published' }]);
    expect(r).toMatchObject({ state: 'modified', toPublish: 1 });
    expect(r.counts).toMatchObject({ modified: 1, 'built-in': 1, published: 1, draft: 0 });
    expect(rollup('draft', [{ key: 'a', state: 'draft' }])).toMatchObject({ state: 'draft', toPublish: 2 });
    expect(rollup('partial', [{ key: 'a', state: 'draft' }]).state).toBe('partial');
    expect(rollup('published', [{ key: 'a', state: 'published' }])).toMatchObject({ state: 'published', toPublish: 0 });
  });
});

describe('ledger', () => {
  it('stores records per account, persists, ignores failing targets and isolates accounts', async () => {
    const kv = memoryKV();
    const a = await new Ledger('a', kv).load();
    const seen: number[] = [];
    a.subscribe(s => seen.push(Object.keys(s).length));
    await a.put(assetKey.sample('kick'), rec({ relays: { A: { status: 'accepted' }, C: { status: 'rejected' } } }));
    expect(outcomeOf(a.get('sample:kick')!)).toEqual({ outcome: 'partial', failing: ['C'] });
    await a.ignore('sample:kick');
    expect(outcomeOf(a.get('sample:kick')!).outcome).toBe('published');
    await a.update('missing', r => r);
    const again = await new Ledger('a', kv).load();
    expect(again.get('sample:kick')!.ignored).toEqual(['C']);
    expect((await new Ledger('b', kv).load()).getState()).toEqual({});
    await again.remove('sample:kick');
    await again.flush();
    expect((await new Ledger('a', kv).load()).getState()).toEqual({});
    expect(seen).toEqual([0, 1, 1]);
    expect([assetKey.song('p'), assetKey.module('ab'), assetKey.preset('keys', 'WARM'), assetKey.clip('p', 'c')])
      .toEqual(['song:p', 'module:sha256:ab', 'preset:keys:WARM', 'clip:p:c']);
    const broken = { ...memoryKV(), get: async () => 'garbage' };
    expect((await new Ledger('c', broken).load()).getState()).toEqual({});
  });
});

describe('pacer', () => {
  it('keeps 4 events in flight per relay and 2 uploads per server', async () => {
    const { clock } = fakeClock();
    const pacer = new Pacer({ clock });
    const tick = () => new Promise(r => setTimeout(r, 1));
    await Promise.all([
      ...Array.from({ length: 12 }, () => pacer.run('R', 'relay', async () => { await tick(); return 1; }, () => false)),
      ...Array.from({ length: 6 }, () => pacer.run('S', 'server', async () => { await tick(); return 1; }, () => false)),
    ]);
    expect(pacer.stats('R')).toEqual({ limit: 4, active: 0, peak: 4 });
    expect(pacer.stats('S').peak).toBe(2);
    expect(pacer.stats('none')).toEqual({ limit: 0, active: 0, peak: 0 });
  });

  it('halves on "rate-limited:", backs off 2/4/8 s, gives up after 3 retries and restores slowly', async () => {
    const { clock, sleeps } = fakeClock();
    const pacer = new Pacer({ clock, restoreAfter: 2 });
    let calls = 0;
    const limited = await pacer.run('R', 'relay', async () => ++calls, () => true);
    expect(limited).toBe(4);
    expect(sleeps).toEqual([2000, 4000, 8000]);
    expect(pacer.stats('R').limit).toBe(1);
    await pacer.run('R', 'relay', async () => 0, () => false);
    await pacer.run('R', 'relay', async () => 0, () => false);
    expect(pacer.stats('R').limit).toBe(2);
    expect(isRateLimited('rate-limited: slow down')).toBe(true);
    expect(isRateLimited('blocked: rate-limited:')).toBe(false);
    expect(isRateLimited(undefined)).toBe(false);
    const aborted = new AbortController();
    aborted.abort();
    await expect(pacer.run('R', 'relay', async () => 0, () => false, aborted.signal)).rejects.toBeDefined();
  });
});

describe('blossom', () => {
  it('HEADs before upload, sends BUD-11 auth and never sends credentials or a referrer', async () => {
    const fake = fakeBlossom();
    const b = new Blossom(fake.fetch);
    const data = bytes('kick');
    const sha = hex(data);
    expect(await b.has(SERVER_S + '/', sha)).toBe(false);
    const permit = { kind: 24242, content: 'Upload wubl files ✓' };
    const r = await b.upload(SERVER_S, data, sha, 'audio/wav', permit);
    expect(r).toMatchObject({ ok: true, descriptor: { sha256: sha, size: 4 } });
    expect(await b.has(SERVER_S, sha)).toBe(true);
    const put = fake.requests.find(x => x.init?.method === 'PUT')!;
    expect(put.url).toBe(SERVER_S + '/upload');
    expect(put.init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
    const auth = new Headers(put.init!.headers).get('Authorization')!;
    expect(JSON.parse(Buffer.from(auth.slice(6), 'base64url').toString())).toEqual(permit);
    expect(base64url('??>')).not.toMatch(/[+/=]/);
  });

  it('reports refusals, rate limits, network errors and mismatched descriptors', async () => {
    const data = bytes('snare'), sha = hex(data);
    const refusing = new Blossom(fakeBlossom({ refuse: () => ({ status: 413, reason: 'too large' }) }).fetch);
    expect(await refusing.upload(SERVER_S, data, sha, '', {})).toEqual({ ok: false, status: 413, reason: 'too large' });
    const limited = new Blossom(fakeBlossom({ refuse: () => ({ status: 429, reason: '' }) }).fetch);
    expect(await limited.upload(SERVER_S, data, sha, 'audio/wav', {})).toMatchObject({ status: 429, reason: 'rate-limited: too many requests' });
    const down = new Blossom(async () => { throw new Error('offline'); });
    expect(await down.has(SERVER_S, sha)).toBe(false);
    expect(await down.upload(SERVER_S, data, sha, 'audio/wav', {})).toEqual({ ok: false, status: 0, reason: 'offline' });
    const liar = new Blossom(async () => Response.json({ url: 'x', sha256: 'f'.repeat(64) }));
    expect(await liar.upload(SERVER_S, data, sha, 'audio/wav', {})).toMatchObject({ ok: false, reason: 'server returned a different blob' });
    const garbage = new Blossom(async () => new Response('not json', { status: 200 }));
    expect((await garbage.upload(SERVER_S, data, sha, 'audio/wav', {})).ok).toBe(false);
  });

  it('the harness blocks real network access', async () => {
    await expect(fetch('https://relay.damus.io/')).rejects.toBeInstanceOf(NetworkBlocked);
    expect(() => new WebSocket('wss://nos.lol/')).toThrow(NetworkBlocked);
    const net = await import('node:net');
    expect(() => net.connect(443, 'example.com')).toThrow(NetworkBlocked);
    // Even a swallowed attempt is recorded and fails the test in afterEach.
    expect(blockedAttempts.splice(0)).toHaveLength(3);
  });
});

describe('assets', () => {
  it('enumerates a project: parts first, song last, built-ins and addresses never built, no conversations', async () => {
    const { pubkey } = fakeSigner();
    const assets = await projectAssets({
      projectId: 'tram', title: 'late tram home',
      song: [
        { path: 'project.json', mime: 'application/vnd.wubl.project+json', role: 'project', bytes: bytes('{"bpm":82}') },
        { path: 'conversations.json', mime: 'application/json', bytes: bytes('[]') },
      ],
      modules: [{ source: 'built-in', id: 'keys' }, { source: 'address', address: '33570:' + 'b'.repeat(64) + ':torus' }],
      samples: [{ id: 'dust', title: 'Dust', bytes: bytes('RIFF') }],
      presets: [{ moduleKind: 'keys', name: 'WARM', role: 'instrument', params: 'c'.repeat(64),
        preset: { format: 'wubl.preset/1', module: 'wubl:device:keys', params: { cutoff: 0.4 } } }],
    });
    expect(assets.map(a => a.key)).toEqual(['builtin:keys', 'address:33570:' + 'b'.repeat(64) + ':torus', 'sample:dust', 'preset:keys:WARM', 'song:tram']);
    const song = assets.at(-1)!;
    expect(song.files.map(f => f.path)).toEqual(['project.json']);
    // The song names what it plays; the user's presets for its modules go on their own.
    expect(song.dependsOn).toEqual(['sample:dust']);
    expect(assets[0]!.build(pubkey)).toEqual([]);
    for (const a of assets.slice(2)) expect(a.build(pubkey, 1_800_000_000)).toHaveLength(1);
    expect(assets[2]!.build(pubkey)[0]!.kind).toBe(33575);
    expect(orderAssets([song, ...assets.slice(0, 4)]).at(-1)).toBe(song);
    expect(song.build(pubkey)[0]!.tags).toContainEqual(['i', 'wubl:device:keys']);
  });

  it('builds local modules (manifest, then listing) and clips; long keys never collide', async () => {
    const { pubkey } = fakeSigner();
    const html = bytes('<html>tape</html>');
    const sha = hex(html);
    const assets = await projectAssets({
      projectId: 'p'.repeat(70), title: 'long', song: [{ path: 'project.json', mime: 'application/vnd.wubl.project+json', role: 'project', bytes: bytes('{}') }],
      modules: [{ source: 'local', sha, title: 'Tape', role: 'effect', d: 'Tape Module',
        manifest: owner => ({ pubkey: owner, kind: 35129, created_at: 1_700_000_000, content: '', tags: [['d', 'tape'], ['x', sha]] }) }],
      clips: [{ id: 'c1', title: 'Riff', subtype: 'notes', clip: { format: 'wubl.clip/1', name: 'Riff', ppq: 960, lengthTicks: 3840, notes: [{ tick: 0, dur: 300, vel: 0.9, pitch: 60, fx: [] }], bpm: 82 } }],
      presets: ['A', 'B'].map(name => ({ moduleKind: 'sha256:' + sha, name, role: 'effect' as const, params: 'c'.repeat(64),
        preset: { format: 'wubl.preset/1' as const, module: 'wubl:sha256:' + sha, params: { drive: 1 } } })),
    });
    const [module, clip, a, b] = assets;
    const [manifest, listing] = module!.build(pubkey);
    expect([manifest!.kind, listing!.kind]).toEqual([35129, 33570]);
    expect(listing!.tags).toContainEqual(['impl', 'nip5d', '35129:' + pubkey + ':tape']);
    expect(clip!.build(pubkey)[0]!.kind).toBe(33574);
    const d = (x: typeof a) => x!.build(pubkey)[0]!.tags.find(t => t[0] === 'd')![1]!;
    expect(d(a)).not.toBe(d(b));
    expect(d(a).length).toBeLessThanOrEqual(64);
    expect(a!.dependsOn).toEqual([module!.key]);
    expect(await hashChunked(new Uint8Array(600_000), 100_000)).toBe(hex(new Uint8Array(600_000)));
    const pre = await projectAssets({ projectId: 'x', title: 'x', song: [{ path: 'project.json', mime: 'application/vnd.wubl.project+json', role: 'project', sha256: sha, size: 3, load: async () => html }] });
    expect(pre[0]!.files[0]).toMatchObject({ sha256: sha, size: 3 });
  });

  it('hashes canonical content so key order does not matter', () => {
    expect(canonical({ b: 1, a: [1, { d: 2, c: bytes('x') }] })).toBe(canonical({ a: [1, { c: bytes('x'), d: 2 }], b: 1 }));
    expect(contentHash({ a: 1 })).not.toBe(contentHash({ a: 2 }));
    expect(canonical(undefined)).toBe('null');
  });

  it('orders dependencies before dependants and tolerates cycles and unknown keys', () => {
    const a = (key: string, dependsOn: string[], kind: 'sample' | 'song' = 'sample') =>
      ({ key, kind, title: key, contentHash: '', dependsOn, files: [], build: () => [] });
    const out = orderAssets([a('song', ['x'], 'song'), a('p', ['m']), a('m', ['p', 'nope'])]);
    expect(out.map(x => x.key)).toEqual(['m', 'p', 'song']);
  });
});

describe('store', () => {
  it('notifies subscribers until they unsubscribe', () => {
    const s = store(1);
    const seen: number[] = [];
    const off = s.subscribe(v => seen.push(v));
    s.update(v => v + 1);
    off();
    s.set(5);
    expect(seen).toEqual([1, 2]);
    expect(s.getState()).toBe(5);
  });
});
