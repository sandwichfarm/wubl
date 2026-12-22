import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { firstValueFrom, lastValueFrom, toArray } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Catalog } from '../src/catalog.ts';
import { file, type FileRef, type Locator } from '../src/files.ts';
import { item } from '../src/items.ts';
import { parseEvent } from '../src/parse.ts';
import { availability, blossomServers, track } from '../src/releases.ts';
import { httpBytes, planFiles, rawCid, resolveFiles, type ByteProvider, type FileLocation, type FileResult } from '../src/resolution.ts';
import { hash, releaseId, utf8, type UnsignedEvent } from '../src/wire.ts';

const keys = Array.from({ length: 4 }, () => generateSecretKey());
const [author, reader, friend, stranger] = keys.map(getPublicKey) as [string, string, string, string];
const when = 1765000000;
const read = (e: UnsignedEvent) => parseEvent(finalizeEvent(e, keys.find(sk => getPublicKey(sk) === e.pubkey)!));
const pack = (files: FileRef[], locators?: Locator[]) => item(author, {
  type: 'pack', subtype: 'mixed', d: 'dusty', title: 'Kit', files, locators,
}, when);
const kick = file('x', { m: 'audio/wav', path: 'drums/Ø +#.wav' });
const server = (name: string): Locator => ({ transport: 'blossom', uri: 'https://' + name + '.example' });
const pending = () => new Promise<Uint8Array>(() => {});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('verified file planning', () => {
  it('uses the hash from the signed event, not mutable parsed fields or an address-only claim', () => {
    const target = read(pack([kick], [server('original')]));
    const rid = releaseId(target.key);
    const catalog = new Catalog();
    const put = (e: UnsignedEvent) => catalog.ingest(read(e).event);
    put(blossomServers(author, [server('original').uri, server('author').uri], when));
    put(blossomServers(reader, [server('mine').uri], when));
    put(blossomServers(stranger, [server('unrelated').uri], when));
    for (const [pk, name] of [[author, 'other'], [friend, 'trusted'], [stranger, 'untrusted']] as const) {
      put(availability(pk, { d: 'blossom:' + rid, hashes: [kick.x], locators: [server(name)] }, when));
    }
    put(availability(reader, {
      d: 'blossom:' + rid, hashes: [hash('other bytes')], locators: [server('wrong')], items: [target.key],
    }, when));
    put(availability(friend, {
      d: 'https:' + rid, hashes: [kick.x], locators: [{ transport: 'https', uri: 'https://mirror.example/base/' }],
      files: [{ ...kick, path: 'mapped/ü%.wav' }], items: [target.key],
    }, when));
    const options = { catalog, reader, trust: (p: string) => p === friend ? 1 : 0 };
    if (target.data.family === 'item') target.data.files[0]!.x = hash('edited');
    const [plan] = planFiles(target, options);
    expect(plan?.locations.map(l => l.uri)).toEqual([
      ...['original', 'author', 'other', 'trusted', 'untrusted', 'mine'].map(n => server(n).uri + '/' + kick.x),
      'https://mirror.example/base/mapped/%C3%BC%25.wav',
    ]);
    expect(plan?.locations.at(-1)).toMatchObject({ publisher: friend, path: 'mapped/ü%.wav' });
    expect(planFiles(target, { catalog })[0]!.locations.some(l => l.publisher === reader)).toBe(false);
    put(availability(friend, { d: 'https:' + rid, hashes: [], locators: [] }, when + 1));
    expect(planFiles(target, options)[0]!.locations.some(l => l.transport === 'https')).toBe(false);
    catalog.close();
    target.event.content = 'not signed';
    expect(() => planFiles(target)).toThrow(/id or signature/);
    expect(() => planFiles(read(blossomServers(author, [], when)))).toThrow(/file-bearing/);
  });

  it('respects transport order, percent-encodes segments and preserves opaque container metadata', () => {
    const root = rawCid(hash('root'));
    const direct = rawCid(hash('hello world'));
    expect(direct).toBe('bafkreifzjut3te2nhyekklss27nh3k72ysco7y32koao5eei66wof36n5e');
    expect(() => rawCid('bad')).toThrow();
    const magnet = 'magnet:?xt=urn:btih:' + 'f'.repeat(40);
    const nzb = 'blossom:' + hash('nzb') + '.nzb?xs=blossom.example';
    const target = read(pack([{ ...kick, cid: direct, urls: ['https://single.example/a.wav'] }], [
      server('original'), { transport: 'https', uri: 'https://files.example/kit/' },
      { transport: 'ipfs', uri: 'ipfs://' + root }, { transport: 'bittorrent', uri: magnet, torrent: hash('torrent') },
      { transport: 'usenet', uri: nzb, group: 'alt.binaries.audio' },
    ]));
    const [plan] = planFiles(target, {
      deriveCid: true, settings: { transports: ['ipfs', 'usenet', 'https', 'bittorrent'] },
    });
    const suffix = '/drums/%C3%98%20%2B%23.wav';
    expect(plan?.locations.map(l => l.uri)).toEqual([
      'ipfs://' + direct, 'ipfs://' + root + suffix, 'ipfs://' + rawCid(kick.x), nzb,
      'https://single.example/a.wav', 'https://files.example/kit' + suffix, magnet,
    ]);
    expect(plan?.locations[3]).toMatchObject({ group: 'alt.binaries.audio', path: kick.path });
    expect(plan?.locations.at(-1)).toMatchObject({ torrent: hash('torrent'), path: kick.path });
    const big = read(pack([{ ...kick, size: 262145 }]));
    expect(planFiles(big, { deriveCid: true })[0]!.locations).toEqual([]);
  });

  it('bounds untrusted hints per transport, applies private-host policy and supports track renditions', () => {
    const origin = 'http://127.0.0.1';
    const target = read(pack([kick], [{ transport: 'blossom', uri: origin },
      ...Array.from({ length: 40 }, (_, i) => server('s' + i)), { transport: 'https', uri: 'https://files.example/' }]));
    const [plan] = planFiles(target);
    expect(plan?.locations).toHaveLength(33);
    expect(plan?.locations[0]!.uri).toBe(server('s0').uri + '/' + kick.x);
    expect(planFiles(target, { settings: { allowPrivateHints: true } })[0]!.locations[0]!.uri).toBe(origin + '/' + kick.x);
    const long = read(pack([{ ...kick, urls: [origin + '/blob'] }], [
      { transport: 'https', uri: 'https://files.example/' + 'a'.repeat(4060) + '/' },
    ]));
    expect(planFiles(long)[0]!.locations).toEqual([]);
    const url = server('music').uri + '/' + kick.x + '.wav';
    const song = read(track(author, { d: 'komet', artist: 'H', title: 'Komet', duration: 7, audio: { ...kick, url } }, when));
    expect(planFiles(song)[0]!.locations[0]).toMatchObject({ uri: url, x: kick.x, path: kick.x + '.wav' });
  });
});

describe('cold per-file resolution', () => {
  it('only reads selected hashes, preserving aliases and checking against the signed item', async () => {
    const target = read(pack([kick, { ...kick, path: 'copy.wav' }, file('y', { path: 'other.wav', m: 'audio/wav' })], [server('original')]));
    const local = vi.fn(), blossom = vi.fn(() => utf8('x'));
    const selected = (hashes: Set<string>) => lastValueFrom(resolveFiles(target, { hashes, local, providers: { blossom } }).pipe(toArray()));
    expect(await selected(new Set())).toEqual([]);
    expect(await selected(new Set([hash('unknown')]))).toEqual([]);
    expect(await selected(new Set([kick.x]))).toMatchObject([{ x: kick.x, aliases: ['copy.wav'], status: 'verified' }]);
    expect(local).toHaveBeenCalledTimes(1);
    expect(blossom).toHaveBeenCalledTimes(1);
    target.event.content = 'changed';
    await expect(selected(new Set([kick.x]))).rejects.toThrow(/id or signature/);
  });

  it('skips the network by default and hashes local hits, including signed but damaged inline content', async () => {
    const embedded = file('note', { m: 'text/plain', path: 'note.txt' }, true);
    const target = read(pack([kick, embedded], [server('original')]));
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const offline = await lastValueFrom(resolveFiles(target).pipe(toArray()));
    expect(offline).toMatchObject([
      { x: kick.x, path: kick.path, status: 'missing', reason: 'unavailable' },
      { x: embedded.x, status: 'verified', source: 'inline', bytes: utf8('note') },
    ]);
    expect(fetch).not.toHaveBeenCalled();
    const broken = pack([embedded], [server('original')]);
    broken.tags.find(t => t[0] === 'inline')![3] = 'fake';
    const local = vi.fn(() => utf8('note'));
    const remote = vi.fn();
    const stream = resolveFiles(read(broken), { local, providers: { blossom: remote } });
    expect(local).not.toHaveBeenCalled();
    expect(await firstValueFrom(stream)).toMatchObject({ status: 'verified', source: 'local', bytes: utf8('note') });
    expect(remote).not.toHaveBeenCalled();
  });

  it('rejects short, corrupt and failed responses, copies the first verified bytes and reads aliases once', async () => {
    const copy = { ...kick, path: 'backup.wav' };
    const target = read(pack([kick, copy], [server('empty'), server('throws'), server('ok'), server('skip')]));
    const good = utf8('x');
    const local = vi.fn(() => utf8('y'));
    const provider = vi.fn((l: FileLocation) => {
      if (l.uri.includes('empty')) return utf8('');
      if (l.uri.includes('throws')) throw new Error('offline');
      return good;
    });
    const events = await lastValueFrom(resolveFiles(target, { local, providers: { blossom: provider } }).pipe(toArray()));
    good[0] = 0;
    expect(events).toMatchObject([{
      x: kick.x, path: kick.path, aliases: [copy.path], status: 'verified', bytes: utf8('x'),
      source: { uri: server('ok').uri + '/' + kick.x },
    }]);
    expect(local).toHaveBeenCalledTimes(1);
    expect(provider).toHaveBeenCalledTimes(3);
  });

  it('keeps unsupported transports optional, and refuses oversize files before contacting providers', async () => {
    const target = read(pack([kick], [{ transport: 'ipfs', uri: 'ipfs://' + rawCid(kick.x) }]));
    const local = vi.fn(() => utf8('z'));
    expect(await firstValueFrom(resolveFiles(target, { local }))).toMatchObject({ status: 'missing', reason: 'unavailable' });
    expect(await firstValueFrom(resolveFiles(target, { local, maxBytes: 0 }))).toMatchObject({ status: 'missing', reason: 'size-limit' });
    expect(local).toHaveBeenCalledTimes(1);
    for (const options of [{ concurrency: 0 }, { concurrency: 33 }, { hedgeMs: -1 }, { bigHedgeMs: -1 }, { stallMs: 0 }, { maxBytes: NaN }])
      await expect(firstValueFrom(resolveFiles(target, options))).rejects.toThrow(/budget/);
  });

  it('emits fast hits before stalled files, hedges and cancels slower providers immediately', async () => {
    vi.useFakeTimers();
    const second = file('s', { path: 'snare.wav', m: 'audio/wav' });
    const target = read(pack([kick, second], [server('backup')]));
    const results: FileResult[] = [];
    let blocked!: AbortSignal;
    const local = (x: string, signal: AbortSignal) => {
      if (x === second.x) return utf8('s');
      blocked = signal;
      return pending();
    };
    const provider = vi.fn(() => utf8('x'));
    const subscription = resolveFiles(target, { local, hedgeMs: 20, providers: { blossom: provider } })
      .subscribe(value => results.push(value));
    await vi.advanceTimersByTimeAsync(19);
    expect(results).toMatchObject([{ x: second.x, status: 'verified', source: 'local' }]);
    expect(provider).not.toHaveBeenCalled();
    expect(blocked.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(results[1]).toMatchObject({ x: kick.x, status: 'verified', source: { transport: 'blossom' } });
    expect(blocked.aborted && subscription.closed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('times out hanging readers and aborts active work on external cancellation or unsubscribe', async () => {
    vi.useFakeTimers();
    const target = read(pack([kick], [server('s1'), server('s2')]));
    const options = { local: vi.fn(pending), settings: { timeoutMs: 30 } };
    const localMiss = firstValueFrom(resolveFiles(target, options));
    const allMiss = firstValueFrom(resolveFiles(target, { ...options, providers: { blossom: pending } }));
    await vi.advanceTimersByTimeAsync(30);
    for (const result of [await localMiss, await allMiss]) expect(result).toMatchObject({ status: 'missing', reason: 'timeout' });
    const controller = new AbortController();
    const signals: AbortSignal[] = [];
    const local = (_: string, signal: AbortSignal) => { signals.push(signal); return pending(); };
    const abortable = resolveFiles(target, { local, signal: controller.signal });
    const active = lastValueFrom(abortable.pipe(toArray()));
    controller.abort();
    expect(await active).toEqual([]);
    expect(await lastValueFrom(abortable.pipe(toArray()))).toEqual([]);
    resolveFiles(target, { local }).subscribe().unsubscribe();
    expect(signals).toHaveLength(2);
    expect(signals.every(s => s.aborted)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ignores late progress from a retired provider while its replacement is stalled', async () => {
    vi.useFakeTimers();
    const target = read(pack([kick], [server('first'), server('next')]));
    const signals: AbortSignal[] = [];
    let late: (() => void) | undefined;
    const blossom: ByteProvider = (_, signal, _policy, progress) => {
      signals.push(signal);
      if (signals.length > 1) return pending();
      late = progress;
      return new Promise<undefined>(resolve => setTimeout(resolve, 20));
    };
    const results: FileResult[] = [];
    const sub = resolveFiles(target, { settings: { timeoutMs: 100 }, stallMs: 100, providers: { blossom } })
      .subscribe(value => results.push(value));
    await vi.advanceTimersByTimeAsync(40);
    expect(signals.map(s => s.aborted)).toEqual([true, false]);
    late!();
    // The global silence timeout still starts at 0. The second provider's own deadline is at 120.
    await vi.advanceTimersByTimeAsync(60);
    expect(results).toMatchObject([{ status: 'missing', reason: 'timeout' }]);
    expect(sub.closed && signals[1]!.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('slow and stalled transfers', () => {
  const SIZE = 3 * 1024 * 1024;
  const recording = new Uint8Array(SIZE).map((_, i) => i * 31);
  const take = file(recording, { m: 'audio/wav', path: 'take.wav' });
  const servers = (n: number) => read(pack([take], Array.from({ length: n }, (_, i) => server('s' + i))));
  /** A body sent in `steps` equal parts, one a second, then `hang` or the end. */
  const body = (steps: number, until = steps) => {
    let i = 0, t: ReturnType<typeof setTimeout>;
    return new ReadableStream<Uint8Array>({
      pull: c => new Promise<void>(done => {
        if (i === until && until < steps) return;
        t = setTimeout(() => {
          c.enqueue(recording.slice(Math.floor(SIZE * i / steps), Math.floor(SIZE * ++i / steps)));
          if (i === steps) c.close();
          done();
        }, 1000);
      }),
      cancel: () => clearTimeout(t),
    });
  };
  const run = async (n: number, fetch: (url: string) => Promise<Response>, seconds: number) => {
    vi.useFakeTimers();
    const spy = vi.fn(fetch);
    vi.stubGlobal('fetch', spy);
    let result: FileResult | undefined;
    const sub = resolveFiles(servers(n), { providers: { blossom: httpBytes } }).subscribe(r => { result = r; });
    for (let s = 0; s < seconds && !result; s++) await vi.advanceTimersByTimeAsync(1000);
    sub.unsubscribe();
    return { result, asked: spy.mock.calls.map(([url]) => new URL(url).hostname.split('.')[0]), timers: vi.getTimerCount() };
  };

  it.each([1, 4])('a 40 s transfer succeeds with %i server(s), read once', async n => {
    const { result, asked, timers } = await run(n, async () => new Response(body(40)), 60);
    expect(result).toMatchObject({ status: 'verified', x: take.x });
    expect(asked).toEqual(['s0']);
    expect(timers).toBe(0);
  });

  it('a transfer longer than the whole timeout succeeds while bytes keep coming', async () => {
    const { result } = await run(2, async () => new Response(body(150)), 200);
    expect(result).toMatchObject({ status: 'verified' });
  });

  it('a transfer that stops midway is given up and the next server takes over', async () => {
    const { result, asked } = await run(2, async url => new Response(url.includes('s0') ? body(40, 10) : body(5)), 60);
    expect(result).toMatchObject({ status: 'verified', source: { uri: server('s1').uri + '/' + take.x } });
    expect(asked).toEqual(['s0', 's1']);
  });

  it('a list of servers that never answer ends as a timeout', async () => {
    const { result } = await run(32, () => new Promise<Response>(() => {}), 61);
    expect(result).toMatchObject({ status: 'missing', reason: 'timeout' });
  });

  it('a server that drips bytes to look alive is bounded by the slowest useful rate', async () => {
    vi.useFakeTimers();
    let result: FileResult | undefined;
    const drip = (_: unknown, signal: AbortSignal, __: unknown, progress?: () => void) => new Promise<undefined>(() => {
      const t = setInterval(() => progress?.(), 10_000);
      signal.addEventListener('abort', () => clearInterval(t));
    });
    resolveFiles(servers(1), { providers: { blossom: drip } }).subscribe(r => { result = r; });
    await vi.advanceTimersByTimeAsync(60_000 + SIZE / 4096 * 1000 - 1);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(2);
    expect(result).toMatchObject({ status: 'missing', reason: 'timeout' });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('opt-in bounded HTTP and Blossom reader', () => {
  const target = read(pack([kick], [server('original')]));
  const location = planFiles(target)[0]!.locations[0]!;
  const policy = { allowPrivateHints: false, maxBytes: 16 };

  it('omits credentials and redirects and still verifies HTTP response bytes in the resolver', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response('x')).mockResolvedValueOnce(new Response('y'));
    vi.stubGlobal('fetch', fetch);
    const resolve = () => firstValueFrom(resolveFiles(target, { providers: { blossom: httpBytes } }));
    expect(await resolve()).toMatchObject({ status: 'verified', bytes: utf8('x') });
    expect(fetch).toHaveBeenCalledWith(location.uri, expect.objectContaining({
      credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store',
    }));
    expect(await resolve()).toMatchObject({ status: 'missing', reason: 'unavailable' });
  });

  it('checks protocol, host, userinfo, size and cancellation before calling fetch', async () => {
    const fetch = vi.fn(async () => new Response('x'));
    vi.stubGlobal('fetch', fetch);
    const signal = new AbortController().signal;
    const local = { ...location, uri: 'http://127.0.0.1/blob' };
    for (const hint of [local, { ...location, uri: 'https://me:secret@files.example/x' },
      { ...location, size: 17 }, { ...location, size: -1 }, { ...location, transport: 'ipfs' as const }]) {
      expect(await httpBytes(hint, signal, policy)).toBeUndefined();
    }
    expect(await httpBytes(location, AbortSignal.abort(), policy)).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
    expect(await httpBytes(local, signal, { ...policy, allowPrivateHints: true })).toEqual(utf8('x'));
  });

  it('rejects non-success, empty, oversized and truncated responses without consuming unlimited data', async () => {
    const signal = new AbortController().signal;
    const hint = { ...location, transport: 'https' as const };
    for (const response of [
      new Response('x', { status: 403 }), new Response(null), new Response(''),
      new Response('x', { headers: { 'content-length': '2' } }), new Response('xx'),
    ]) {
      vi.stubGlobal('fetch', async () => response);
      expect(await httpBytes(hint, signal, policy)).toBeUndefined();
      expect(response.body?.locked).toBeFalsy();
    }
  });

  it('returns only received manifest bytes and ignores empty chunks for progress', async () => {
    const bytes = utf8('x');
    const response = new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array());
        controller.enqueue(bytes);
        controller.close();
      },
    }));
    vi.stubGlobal('fetch', async () => response);
    const progress = vi.fn();
    const manifest = { ...location, size: policy.maxBytes };
    const result = await httpBytes(manifest, new AbortController().signal, { ...policy, atMost: true }, progress);
    expect(result).toEqual(bytes);
    expect(result?.buffer.byteLength).toBe(bytes.length);
    expect(progress).toHaveBeenCalledTimes(2); // Headers and one non-empty chunk.
    expect(response.body?.locked).toBe(false);
  });

  it('cancels a pending body read and releases its lock even when the stream refuses cancellation', async () => {
    const controller = new AbortController();
    const cancel = vi.fn(() => Promise.reject(new Error('late disconnect')));
    const response = new Response(new ReadableStream({ cancel }));
    vi.stubGlobal('fetch', async () => response);
    const reading = httpBytes(location, controller.signal, policy);
    await Promise.resolve();
    expect(response.body?.locked).toBe(true);
    controller.abort();
    expect(await reading).toBeUndefined();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(response.body?.locked).toBe(false);
  });
});
