import { afterEach, describe, expect, it, vi } from 'vitest';
import { Observable } from 'rxjs';
import { encodeWav, MAX_SAMPLE_FRAMES, SAMPLE_RATE } from '@wubl/engine';
import { file, hash, item, kinds, parseEvent, treeTag, type ByteProvider, type FileRef, type NostrEvent, type UnsignedEvent } from '@wubl/nostr';
import { expose, remote, transferViews, type Port, type Remote } from '../../src/nostr/port.ts';
import { waveform, waveformTag } from '../../src/nostr/preview-hints.ts';
import type { AudioPreview } from '../../src/nostr/preview-reader.ts';
import { social, type RowView, type Social } from '../../src/nostr/social.ts';
import { fakeRelays, HUB, now, person, until } from './discover-fakes.ts';

const author = person('keys');
const server = { transport: 'blossom' as const, uri: 'https://files.test' };
const note = { pitch: 65, tick: 120, dur: 480, vel: 0.75 };
const pcm = new Float32Array([0.25, -0.5, 0.125, 0.75, -0.25, 1, 0, 0]);
const wav = encodeWav(pcm, SAMPLE_RATE, 'f32');
const sample = file(wav, { m: 'audio/wav', path: 'a.wav', pcm: hash(new Uint8Array(pcm.buffer)), dur: pcm.length / (2 * SAMPLE_RATE) });
function sound(d: string, f: FileRef = sample, more: FileRef[] = [], at = now) {
  return item(author.pk, { type: 'sample', subtype: 'one-shot', title: d, d, files: [...more, f],
    facets: ['key:f#m', 'bpm:96'], locators: [server] }, at);
}
function signed(e: UnsignedEvent, ...tags: string[][]) {
  return author.sign({ ...e, tags: [...e.tags, ...tags] });
}
function clip(d: string, facets: string[], bpm?: number) {
  return item(author.pk, { type: 'clip', subtype: 'notes', title: d, d, facets, locators: [server],
    clip: { id: 'local', name: d, lengthTicks: 2880, notes: [{ ...note, fx: [{ id: 'p:gain', value: 7 }] }], bpm } }, now);
}
const closers: (() => void)[] = [];
afterEach(() => { for (const close of closers.splice(0)) close(); });

/** Exercise the real session API and transfer list, including callbacks and cancellation. */
async function world(events: NostrEvent[], blossom: ByteProvider = () => wav) {
  const relays = fakeRelays({ [HUB]: events });
  const session = social({ owner: null, providers: { blossom }, settings: { relays: [HUB], lookupRelays: [] }, io: relays.io, paceMs: 1 });
  const { port1, port2 } = new MessageChannel();
  expose(port1 as unknown as Port, session);
  const channel = remote<Social>(port2 as unknown as Port);
  const s: Remote<Social> = channel.api;
  closers.push(() => { session.close(); channel.close('closed'); port1.close(); port2.close(); });
  const rows = new Map<string, RowView>();
  s.discover({ source: 'global', kind: 'everything', facets: [], text: '' }, p => {
    for (const r of p.put) rows.set(r.key, r);
  }).catch(() => {});
  await until(() => rows.size === events.length, 'real signed results');
  const id = (e: NostrEvent) => [parseEvent(e).key, e.id] as const;
  return { s, rows, id, relays };
}

describe('visible Discover previews in the session worker', () => {
  it('only sends revision ids in the feed, then reads musical metadata and activity without fetching a project', async () => {
    const project = file('{}', { role: 'project', path: 'project.json', m: 'application/vnd.wubl.project+json' });
    const base = { type: 'song' as const, title: 'Closer', files: [project, sample], external: ['wubl:device:poly'],
      links: [{ marker: 'sample' as const, target: kinds.sample + ':' + author.pk + ':kick' }], locators: [server] };
    const recent = signed(item(author.pk, { ...base, d: 'recent', duration: 96, facets: [
      'sig:6/8', 'bpm:105', 'key:am', 'tracks:8', 'clips:41', 'bars:56',
    ] }, now), ['activity', 'scenes', '3', '00000005'], treeTag({ root: 'a'.repeat(64), encrypted: false, files: 4, bytes: 42 }));
    const old = signed(item(author.pk, { ...base, d: 'old', facets: ['tracks:many', 'clips:1e30'] }, now));
    const get = vi.fn();
    const { rows, s, id } = await world([old, recent], get);
    const r = rows.get(id(recent)[0])!;
    expect(r.revision).toBe(recent.id);
    expect(r).not.toHaveProperty('activity');
    expect(r).not.toHaveProperty('entry');
    expect(await s.preview(...id(recent), 'auto')).toMatchObject({
      kind: 'song', bpm: 105, sig: '6/8', bars: 56, duration: 96, key: 'am', tracks: 8, clips: 41, files: 4, bytes: 42,
      activity: { kind: 'scenes', rows: [new Uint8Array([1, 0, 1])] },
    });
    expect(await s.preview(...id(old), 'local')).toMatchObject({
      kind: 'song', modules: 1, samples: 1, files: 2, bytes: project.size + sample.size, tracks: undefined, clips: undefined,
    });
    expect(get).not.toHaveBeenCalled();
  });

  it('shows checked notes, ignores out-of-range timing and recovers damaged inline data via clip.json only', async () => {
    const good = signed(clip('good', ['bpm:120', 'sig:3/4', 'bars:1']));
    const bad = signed(clip('odd', ['bpm:999', 'sig:120/4'], 0.01));
    const repair = clip('repair', [], 127);
    const inline = repair.tags.find(t => t[0] === 'inline')!;
    const content = new TextEncoder().encode(inline[3]);
    inline[3] = 'bad';
    const damaged = signed(repair);
    const get = vi.fn(() => content);
    const { s, id } = await world([good, bad, damaged], get);
    expect(await s.preview(...id(good), 'auto')).toEqual({ kind: 'notes', notes: [note], lengthTicks: 2880, bpm: 120, sig: '3/4', bars: 1 });
    expect(await s.preview(...id(bad), 'local')).toMatchObject({ kind: 'notes', bpm: undefined, sig: undefined });
    expect(get).not.toHaveBeenCalled();
    expect(await s.preview(...id(damaged), 'auto')).toMatchObject({ kind: 'notes', notes: [note], bpm: 127 });
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(expect.objectContaining({ x: hash(content) }), expect.anything(), expect.anything(), expect.anything());
  });

  it('prefers a publisher hint in Auto, but local rendering and playback always use verified audio', async () => {
    const spoof = new Uint8Array(192).fill(17);
    const e = signed(sound('hit', sample, [file('ignore this', { m: 'text/plain', path: 'notes.txt' })]), waveformTag(sample.x, spoof));
    const get = vi.fn(() => wav);
    const { s, id } = await world([e], get);
    for (const mode of ['auto', 'publisher'] as const) {
      expect(await s.preview(...id(e), mode)).toMatchObject({ kind: 'audio', source: 'publisher', peaks: spoof, bpm: 96, key: 'f#m' });
    }
    expect(get).not.toHaveBeenCalled();
    const actual = { kind: 'audio', source: 'local', peaks: waveform(pcm), duration: pcm.length / (2 * SAMPLE_RATE) };
    const update = vi.fn();
    expect(await s.previewAudio(...id(e), { onWaveform: update })).toEqual(new Float32Array([0.25, 0.125, -0.25, 0, -0.5, 0.75, 1, 0]));
    expect(update).toHaveBeenCalledWith(expect.objectContaining(actual));
    expect(await s.preview(...id(e), 'local')).toMatchObject(actual);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('uses the verified local store for absent, unrelated or malformed hints, and never fetches a missing Publisher hint', async () => {
    const events = [signed(sound('absent')), signed(sound('mismatch'), waveformTag('b'.repeat(64), waveform(pcm))),
      signed(sound('bad'), ['waveform', sample.x, '00'])];
    const getSample = vi.fn(async () => pcm), provider = vi.fn();
    const { s, id } = await world(events, provider);
    for (const e of events) {
      expect(await s.preview(...id(e), 'publisher', { getSample })).toMatchObject({ kind: 'audio', source: 'none' });
    }
    expect(getSample).not.toHaveBeenCalled();
    for (const e of events) {
      expect(await s.preview(...id(e), 'auto', { getSample })).toMatchObject({ source: 'local', peaks: waveform(pcm) });
    }
    expect(getSample).toHaveBeenCalledExactlyOnceWith('sha256:' + sample.pcm);
    expect(provider).not.toHaveBeenCalled();
  });

  it('only repairs a missing audio region on Play in Publisher mode', async () => {
    const raw = item(author.pk, { d: 'repair', type: 'clip', subtype: 'audio', title: 'repair', locators: [server],
      files: [{ ...sample, role: 'sample' }], clip: { id: 'repair', name: 'repair', lengthTicks: 960, notes: [], audio: {
        sample: 'sha256:' + sample.pcm, start: 1, frames: 2,
      } } }, now);
    const inline = raw.tags.find(t => t[0] === 'inline')!;
    const content = new TextEncoder().encode(inline[3]);
    inline[3] = 'bad';
    const e = signed(raw, waveformTag(sample.x, waveform(pcm)));
    const provider = vi.fn(({ x }: { x: string }) => x === sample.x ? wav : content);
    const { s, id } = await world([e], provider);
    expect(await s.preview(...id(e), 'publisher')).toMatchObject({ kind: 'audio', source: 'none', reason: 'Press Play to load clip details' });
    expect(provider).not.toHaveBeenCalled();
    expect(await s.previewAudio(...id(e))).toEqual(new Float32Array([0.125, -0.25, 0.75, 1]));
    expect(provider.mock.calls.map(([f]) => f.x)).toEqual([hash(content), sample.x]);
  });

  it('refuses corrupt downloads or conflicting PCM claims even with a valid hint, alias and cached verified file', async () => {
    const honest = signed(sound('ok'));
    const wrong = signed(sound('wrong', { ...sample, pcm: 'a'.repeat(64) }, [file(wav, { m: 'application/octet-stream', path: 'first.bin' })]));
    const other = file('different', { m: 'audio/wav' });
    const corrupt = signed(sound('corrupt', other), waveformTag(other.x, waveform(pcm)));
    const { s, id } = await world([honest, wrong, corrupt]);
    expect(await s.preview(...id(honest), 'local')).toMatchObject({ source: 'local' });
    await expect(s.previewAudio(...id(wrong))).rejects.toThrow(/decoded audio does not match/);
    await expect(s.previewAudio(...id(corrupt))).rejects.toThrow(/published hash/);
    expect(await s.preview(...id(corrupt), 'local')).toMatchObject({ source: 'none', reason: expect.stringMatching(/published hash/) });
  });

  it('crops and reverses the publisher hint and the actual stereo region without changing cached sample data', async () => {
    const region = (d: string, frames: number) => signed(item(author.pk, { d, type: 'clip', subtype: 'audio', title: d, locators: [server],
      files: [{ ...sample, role: 'sample' }], clip: { id: d, name: d, lengthTicks: 960, notes: [], audio: {
        sample: 'sha256:' + sample.pcm, start: 1, frames, reverse: true, bpm: 100, gain: -20,
      } } }, now), waveformTag(sample.x, waveform(pcm)));
    const clip = region('tail', 2), bad = region('long', 9), full = signed(sound('all'));
    const get = vi.fn(() => wav);
    const { s, id } = await world([clip, bad, full], get);
    const preview = await s.preview(...id(clip), 'auto');
    expect(preview).toMatchObject({ kind: 'audio', source: 'publisher', duration: 2 / SAMPLE_RATE, bpm: 100 });
    const peaks = (preview as AudioPreview).peaks!;
    expect([peaks.length, peaks[0], peaks.at(-1)]).toEqual([96, 26, 19]);
    expect(get).not.toHaveBeenCalled();
    expect(await s.previewAudio(...id(clip))).toEqual(new Float32Array([-0.025, 0.0125, 0.1, 0.075]));
    await expect(s.previewAudio(...id(bad))).rejects.toThrow(/past the end/);
    expect(await s.preview(...id(full), 'local')).toMatchObject({ source: 'local', peaks: waveform(pcm) });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('measures reversed, boosted quiet audio before quantizing the local waveform', () => {
    const quiet = new Float32Array([0.001, 0, 0.0001, 0, 0.0015, 0, 0.0003, 0, 0, 0.0008]);
    const boosted = new Float32Array([0, 0.008, 0.003, 0, 0.015, 0, 0.001, 0, 0.01, 0]);
    expect(waveform(quiet).every(n => n === 0)).toEqual(true);
    expect(waveform(quiet, 10, true)).toEqual(waveform(boosted));
  });

  it('keeps large files out of automatic reads, transfers decoded playback without detaching the cache', async () => {
    const long = new Float32Array(2 ** 21);
    long[0] = 0.25; long[long.length - 1] = -0.75;
    const bytes = encodeWav(long, SAMPLE_RATE, 'f32');
    const e = signed(sound('long', file(bytes, { m: 'audio/wav' })));
    const get = vi.fn(() => bytes);
    const { s, id } = await world([e], get);
    expect(await s.preview(...id(e), 'auto')).toMatchObject({ source: 'none', reason: expect.stringMatching(/Play/) });
    expect(get).not.toHaveBeenCalled();
    const update = vi.fn();
    const a = await s.previewAudio(...id(e), { onWaveform: update });
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ source: 'local', peaks: waveform(long) }));
    expect(a.length).toBe(long.length);
    a.fill(0);
    const b = await s.previewAudio(...id(e));
    expect([b[0], b.at(-1)]).toEqual([0.25, -0.75]);
    expect(await s.preview(...id(e), 'local')).toMatchObject({ source: 'local' });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('defers compressed and unknown formats to Play, then reuses verified PCM for local previews', async () => {
    const bytes = new Uint8Array(65537).fill(5);
    const events = ['audio/mpeg', 'audio/flac', 'audio/unknown'].map((m, i) => signed(sound('mono' + i, file(bytes, { m, path: 'mono.mp3' }))));
    const provider = vi.fn(() => bytes);
    const { s, id } = await world(events, provider);
    const decodeAudio = vi.fn(async () => [new Float32Array([2, -3, 0.5, NaN, Infinity])]);
    for (const e of events) for (const mode of ['auto', 'local'] as const) {
      expect(await s.preview(...id(e), mode, { decodeAudio })).toMatchObject({ source: 'none', reason: 'Press Play to load this waveform' });
    }
    expect(provider).not.toHaveBeenCalled();
    expect(decodeAudio).not.toHaveBeenCalled();
    const e = events[0]!;
    expect(await s.previewAudio(...id(e), { decodeAudio })).toEqual(new Float32Array([1, -1, 0.5, 0, 0, 1, -1, 0.5, 0, 0]));
    expect(decodeAudio).toHaveBeenCalledWith(bytes, 'mono.mp3', MAX_SAMPLE_FRAMES);
    expect(await s.preview(...id(e), 'local', { decodeAudio })).toMatchObject({ source: 'local' });
    expect(provider).toHaveBeenCalledTimes(1);
    expect(decodeAudio).toHaveBeenCalledTimes(1);
  });

  it('checks the actual WAV frame and channel budgets before any automatic browser decode', async () => {
    const valid = encodeWav(pcm, SAMPLE_RATE, 's16');
    const bad = (offset: number, value: number) => {
      const copy = valid.slice();
      new DataView(copy.buffer).setUint16(offset, value, true);
      return copy;
    };
    const files = [new Uint8Array(44), bad(20, 0x55), bad(22, 256), bad(24, 1), bad(32, 2), bad(40, 65535),
      encodeWav(new Float32Array(360000), 8000, 's16'), valid];
    const events = files.map((bytes, i) => signed(sound('wav' + i, file(bytes, { m: 'audio/wav' }))));
    const byHash = new Map(files.map(b => [hash(b), b]));
    const { s, id } = await world(events, ({ x }) => byHash.get(x));
    const decodeAudio = vi.fn(async () => [new Float32Array([0.5])]);
    for (const e of events.slice(0, -1)) {
      expect(await s.preview(...id(e), 'auto', { decodeAudio })).toMatchObject({ source: 'none', reason: 'Press Play to load this waveform' });
    }
    expect(decodeAudio).not.toHaveBeenCalled();
    expect(await s.preview(...id(events.at(-1)!), 'auto', { decodeAudio })).toMatchObject({ source: 'local' });
    expect(decodeAudio).toHaveBeenCalledExactlyOnceWith(valid, expect.any(String), 1048576);
  });

  it('still measures metadata-bearing float WAVs in the worker without calling the browser decoder', async () => {
    const bytes = new Uint8Array(wav.byteLength + 8);
    bytes.set(wav.subarray(0, 36));
    new DataView(bytes.buffer).setUint32(4, bytes.length - 8, true);
    bytes.set(new TextEncoder().encode('JUNK'), 36);
    bytes.set(wav.subarray(36), 44);
    const e = signed(sound('extra', file(bytes, { m: 'audio/wav' })));
    const { s, id } = await world([e], () => bytes);
    const decodeAudio = vi.fn();
    expect(await s.preview(...id(e), 'auto', { decodeAudio })).toMatchObject({ source: 'local', peaks: waveform(pcm) });
    expect(decodeAudio).not.toHaveBeenCalled();
  });
});

describe('cancellable worker scheduling', () => {
  function deferred() {
    const waiting = new Map<string, () => void>(), starts: string[] = [], cancelled: string[] = [];
    const bytes = Array.from({ length: 5 }, (_, i) => encodeWav(new Float32Array([i / 10, 0.1]), SAMPLE_RATE, 'f32'));
    const files = bytes.map(b => file(b, { m: 'audio/wav' }));
    const events = files.map((f, i) => signed(sound('s' + i, f)));
    const provider: ByteProvider = ({ x }, signal) => new Promise<Uint8Array | undefined>(resolve => {
      starts.push(x);
      const cancel = () => { waiting.delete(x); cancelled.push(x); resolve(undefined); };
      signal.addEventListener('abort', cancel, { once: true });
      waiting.set(x, () => {
        signal.removeEventListener('abort', cancel);
        waiting.delete(x);
        resolve(bytes[files.findIndex(f => f.x === x)]);
      });
    });
    const finish = (i: number) => waiting.get(files[i]!.x)!();
    return { events, files, provider, waiting, starts, cancelled, finish };
  }

  it('limits background work to two, lets Play jump the queue and skips departed rows', async () => {
    const { events, provider, waiting, starts, cancelled, finish } = deferred();
    const { s, id } = await world(events, provider);
    const stops = events.map(() => new AbortController());
    const previews = events.map((e, i) => s.preview(...id(e), 'auto', { signal: stops[i]!.signal }).catch(() => 'cancelled'));
    await until(() => waiting.size === 2, 'two automatic file reads');
    const play = s.previewAudio(...id(events[4]!));
    await until(() => waiting.size === 3, 'play promoted ahead of the others');
    stops[2]!.abort();
    stops[0]!.abort();
    await until(() => cancelled.length === 1, 'aborting an in-flight provider');
    finish(4);
    expect(await play).toEqual(new Float32Array([0.4, 0.1]));
    await until(() => starts.length === 4, 'one more visible row');
    finish(1);
    finish(3);
    expect(await Promise.all(previews)).toMatchObject([
      'cancelled', { source: 'local' }, 'cancelled', { source: 'local' }, { source: 'local' },
    ]);
    expect(starts).toHaveLength(4);
  });

  it('shares matching files, but retries a failed lookup with the other event’s own server', async () => {
    const raw = sound('other');
    raw.tags.find(t => t[0] === 'server')![1] = 'https://other.test';
    const dead = signed(sound('missing')), working = signed(raw);
    let release!: () => void;
    const gate = new Promise<void>(ok => { release = ok; });
    const provider = vi.fn(async ({ uri }: { uri: string }) => {
      await gate;
      return uri.startsWith('https://other.test/') ? wav : undefined;
    });
    const { s, id } = await world([dead, working], provider);
    const first = s.preview(...id(dead), 'auto');
    await until(() => provider.mock.calls.length === 1);
    const second = s.preview(...id(working), 'local');
    const play = s.previewAudio(...id(working));
    await s.entry(id(working)[0]);
    release();
    expect(await first).toMatchObject({ source: 'none' });
    expect(await second).toMatchObject({ source: 'local', peaks: waveform(pcm) });
    expect((await play).length).toBe(pcm.length);
    expect(await s.preview(...id(dead), 'local')).toMatchObject({ source: 'local' });
    expect(provider.mock.calls.map(([f]) => f.uri)).toEqual([server.uri + '/' + sample.x, 'https://other.test/' + sample.x]);
  });

  it('deduplicates concurrent valid reads across two listings of the same file', async () => {
    const { events, files, provider, starts, finish } = deferred();
    const first = events[0]!, other = signed(sound('also', files[0]!));
    const { s, id } = await world([first, other], provider);
    const a = s.preview(...id(first), 'auto'), b = s.previewAudio(...id(other));
    await until(() => starts.length > 0);
    await s.entry(id(other)[0]);
    expect(starts).toHaveLength(1);
    finish(0);
    expect(await a).toMatchObject({ source: 'local' });
    expect(await b).toEqual(new Float32Array([0, 0.1]));
  });

  it('keeps a shared download alive for Play after its row scrolls away, and drops PCM when Discover closes', async () => {
    const { events, provider, waiting, starts, cancelled, finish } = deferred();
    const e = events[0]!, { s, id } = await world([e], provider);
    const stop = new AbortController();
    const result = s.preview(...id(e), 'local', { signal: stop.signal }).catch(() => 'cancelled');
    await until(() => waiting.size === 1);
    const play = s.previewAudio(...id(e));
    stop.abort();
    await s.entry(id(e)[0]);
    expect(cancelled).toEqual([]);
    finish(0);
    expect(await result).toBe('cancelled');
    expect(await play).toEqual(new Float32Array([0, 0.1]));
    expect(starts).toHaveLength(1);
    await s.closeDiscover();
    let seen = false;
    s.discover({ source: 'global', kind: 'everything', facets: [], text: '' }, p => { if (p.put.length) seen = true; }).catch(() => {});
    await until(() => seen);
    const again = s.preview(...id(e), 'local').catch(() => 'closed');
    await until(() => starts.length === 2, 'cache discarded on close');
    await s.closeDiscover();
    expect(await again).toBe('closed');
    expect(cancelled).toHaveLength(1);
  });

  it('lets Play reuse a limited browser decode even after the original row leaves', async () => {
    const bytes = encodeWav(new Float32Array(40000), SAMPLE_RATE, 's16'), provider = vi.fn(() => bytes);
    const e = signed(sound('pcm', file(bytes, { m: 'audio/wav' })));
    const { s, id } = await world([e], provider);
    let resume: (() => void) | undefined;
    const seen: number[] = [];
    const decodeAudio = async (data: Uint8Array, _name: string, limit: number) => {
      seen.push(limit);
      if (hash(data) !== hash(bytes)) throw new Error('transfer detached the retry bytes');
      if (limit < MAX_SAMPLE_FRAMES) {
        await new Promise<void>(ok => { resume = ok; });
        throw new Error('Press Play to load this waveform');
      }
      return transferViews([new Float32Array([0.75]), new Float32Array([-0.25])]);
    };
    const stop = new AbortController();
    const automatic = s.preview(...id(e), 'auto', { decodeAudio, signal: stop.signal }).catch(() => 'cancelled');
    await until(() => !!resume);
    const play = s.previewAudio(...id(e), { decodeAudio });
    stop.abort();
    await s.entry(id(e)[0]);
    resume!();
    expect(await automatic).toBe('cancelled');
    expect(await play).toEqual(new Float32Array([0.75, -0.25]));
    expect(seen).toEqual([1048576, MAX_SAMPLE_FRAMES]);
    expect(provider).toHaveBeenCalledTimes(1);
  });

  it('aborts a slow server-list lookup before any file is requested', async () => {
    const e = sound('no-hints');
    e.tags = e.tags.filter(t => t[0] !== 'server');
    const event = signed(e), provider = vi.fn(), cancelled = vi.fn();
    const { s, id, relays } = await world([event], provider);
    let active = 0;
    relays.io.read = () => new Observable(() => { active++; return cancelled; });
    const stop = new AbortController();
    const read = s.preview(...id(event), 'auto', { signal: stop.signal });
    await until(() => active > 0, 'looking for the author’s servers');
    stop.abort();
    await expect(read).rejects.toThrow();
    expect(cancelled).toHaveBeenCalledTimes(active);
    expect(provider).not.toHaveBeenCalled();
  });

  it('rejects a superseded revision even when it finishes while a newer one is already listed', async () => {
    const { events, provider, waiting, starts, finish } = deferred();
    const old = events[0]!, fresh = signed(sound('s0', sample, [], now + 1));
    const { s, id, relays, rows } = await world([old], provider);
    const update = vi.fn();
    const play = s.previewAudio(...id(old), { onWaveform: update });
    await until(() => waiting.size === 1);
    relays.push(HUB, fresh);
    await until(() => rows.get(id(fresh)[0])?.revision === fresh.id, 'the newer revision');
    finish(0);
    await expect(play).rejects.toThrow(/changed/);
    await expect(s.preview(...id(old), 'auto')).rejects.toThrow(/changed/);
    expect(update).not.toHaveBeenCalled();
    expect(starts).toHaveLength(1);
  });
});

it('evicts the least recently played sample after the 64-file cache fills', async () => {
  const files = new Map<string, Uint8Array>();
  const events = Array.from({ length: 65 }, (_, i) => {
    const data = Float32Array.of(i / 128, -i / 128);
    const bytes = encodeWav(data, SAMPLE_RATE, 'f32');
    const f = file(bytes, { m: 'audio/wav', path: 'tick.wav', pcm: hash(new Uint8Array(data.buffer)) });
    files.set(f.x, bytes);
    return signed(sound('tick-' + i, f));
  });
  const get = vi.fn<ByteProvider>(loc => files.get(loc.x));
  const { s, id } = await world(events, get);
  const play = (i: number) => s.previewAudio(...id(events[i]!));
  for (let i = 0; i < 64; i++) await play(i);
  await play(0);
  await play(64);
  await play(0);
  expect(get).toHaveBeenCalledTimes(65);
  expect(await play(1)).toEqual(Float32Array.of(1 / 128, -1 / 128));
  expect(get).toHaveBeenCalledTimes(66);
});
