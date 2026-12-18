import './nostr/no-network.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hash, parseEvent, readTreeRef, type FileRef } from '@wubl/nostr';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { bundleSong, fetchTree, memoryBlobs, unlistedEvent, type SongFile } from '../src/nostr/trees.ts';

const CHUNK = 2 * 1024 * 1024, A = 'https://a.test', B = 'https://b.test';
const entry = (path: string, bytes: Uint8Array): SongFile & { bytes: Uint8Array } => ({ bytes, load: async () => bytes, ref: { path, x: hash(bytes), size: bytes.length, m: 'audio/wav' } as FileRef });
const song = [entry('project.json', new TextEncoder().encode('{}')), entry('samples/long.wav', new Uint8Array(CHUNK * 3 + 9).map((_, i) => i * 3 + (i >> 15))),
  ...Array.from({ length: 180 }, (_, i) => entry(`samples/s${i}.wav`, new TextEncoder().encode('one shot ' + i)))];
afterEach(() => vi.unstubAllGlobals());

async function published(unlisted: boolean) {
  const made = memoryBlobs(), bundle = await bundleSong(song, unlisted, made), served = new Map<string, Uint8Array>(), asked: string[] = [];
  for (const u of bundle.uploads) { const b = await u.load(); expect([hash(b), b.length]).toEqual([u.sha256, u.size]); served.set(u.sha256, b); }
  let cut = Infinity;
  vi.stubGlobal('fetch', async (url: string) => {
    const sha = url.split('/').pop()!, b = url.startsWith(B) ? served.get(sha) : undefined;
    asked.push(url);
    if (b && --cut < 0) throw new Error('connection lost');
    return b ? new Response(b.slice()) : new Response(null, { status: 404 });
  });
  return { bundle, served, asked, cutAfter: (n: number) => { cut = n; }, options: { servers: [A, B], store: memoryBlobs(), maxBytes: 1 << 29, key: bundle.key } };
}

describe('a song as a tree, over the real byte reader', () => {
  it.each([false, true])('comes back byte-identical (unlisted: %s)', async unlisted => {
    const w = await published(unlisted), got = await fetchTree(readTreeRef({ tags: [w.bundle.tag] })!, w.options);
    expect(new Map(got.files.map(f => [f.file.path, hash(f.bytes)]))).toEqual(new Map(song.map(f => [f.ref.path, f.ref.x])));
    expect(w.bundle.uploads.every(u => u.mime === 'application/octet-stream' && (!unlisted || u.path === undefined))).toBe(true);
  });

  it('a download cut midway continues without asking again for a finished part', async () => {
    const w = await published(true), tree = readTreeRef({ tags: [w.bundle.tag] })!;
    w.cutAfter(90);
    await expect(fetchTree(tree, w.options)).rejects.toMatchObject({ fault: 'missing' });
    const finished = new Set(w.options.store.data.keys());
    expect(finished.size).toBe(90);
    w.cutAfter(Infinity); w.asked.length = 0;
    expect((await fetchTree(tree, w.options)).files).toHaveLength(song.length);
    expect(w.asked.some(u => finished.has(u.split('/').pop()!))).toBe(false);
  });

  it('refuses a tampered part, a missing key and another version', async () => {
    const w = await published(true), tree = readTreeRef({ tags: [w.bundle.tag] })!;
    await expect(fetchTree(tree, { ...w.options, key: undefined })).rejects.toMatchObject({ fault: 'key' });
    await expect(fetchTree({ ...tree, supported: false }, w.options)).rejects.toThrow(/newer wubl/);
    const big = [...w.served].find(([, b]) => b.length > CHUNK)!;
    w.served.set(big[0], big[1].map((v, i) => i === 50 ? v ^ 1 : v));
    await expect(fetchTree(tree, w.options)).rejects.toThrow(/1 of 182 files can’t be found: samples\/long\.wav/);
    expect(w.options.store.data.has(big[0])).toBe(false);
  });

  it('an unlisted event is one the published parser rejects, so no client lists it', async () => {
    const sk = generateSecretKey(), w = await published(true), now = Math.floor(Date.now() / 1000);
    const e = finalizeEvent(unlistedEvent(getPublicKey(sk), '0f'.repeat(16), w.bundle.tag, [A], now), sk);
    expect(() => parseEvent(e)).toThrow();
    const text = JSON.stringify(e);
    for (const secret of [w.bundle.key!, w.bundle.key!.slice(2), 'samples', 'project.json', ...song.map(f => f.ref.x)]) expect(text).not.toContain(secret);
  });
});
