import './nostr/no-network.ts';
import { describe, expect, it } from 'vitest';
import { blossomServers, hash, parseEvent, type ByteProvider, type NostrEvent } from '@wubl/nostr';
import { unzipSync } from 'fflate';
import { Blossom, type Fetch } from '../src/nostr/blossom.ts';
import { projectAssets, type ProjectAssetsInput } from '../src/nostr/assets.ts';
import { planOf } from '../src/nostr/derive.ts';
import { assetKey } from '../src/nostr/ledger.ts';
import { openSong, openUnlisted } from '../src/nostr/open.ts';
import { PublishQueue } from '../src/nostr/queue.ts';
import { arrange, memoryBlobs, unlistedKey, unlistedLink, withTrees, type Visibility } from '../src/nostr/trees.ts';
import { client, fakeRelays, HUB } from './nostr/discover-fakes.ts';
import { harness, SERVER_S, SERVER_T, until } from './nostr/fakes.ts';

const text = (s: string) => new TextEncoder().encode(s);
const SECRET = 'late tram home';
const long = new Uint8Array(5 * 1024 * 1024 + 3).map((_, i) => i * 13 + (i >> 14));
function input(samples: number, withLong = true): ProjectAssetsInput {
  const wavs = Array.from({ length: samples }, (_, i) => ({ path: `samples/${SECRET} ${i}.wav`, mime: 'audio/wav', bytes: text('one shot ' + i) }));
  return { projectId: 'tram', title: SECRET, song: [{ path: 'project.json', mime: 'application/vnd.wubl.project+json', role: 'project', bytes: text(JSON.stringify({ name: SECRET })) }, ...wavs,
    ...(withLong ? [{ path: 'samples/vocal.wav', mime: 'audio/wav', bytes: long }] : [])],
    samples: wavs.map((w, i) => ({ id: 'sha256:' + hash(w.bytes), title: `${SECRET} ${i}`, bytes: w.bytes })),
    clips: wavs.map((w, i) => ({ id: 'c' + i, title: `${SECRET} clip ${i}`, subtype: 'audio', clip: { format: 'wubl.clip/1', ppq: 960, id: 'c' + i, name: 'c', lengthTicks: 960, notes: [], audio: { sample: 'sha256:' + hash(w.bytes), start: 0, frames: 4, gain: 1, bpm: 120 } } as never,
      sample: { id: 'sha256:' + hash(w.bytes), sha256: hash(w.bytes), size: w.bytes.length, load: async () => w.bytes } })) };
}

/** Two Blossom servers that keep bytes, count PUTs per hash and can lose the connection. */
function servers() {
  const blobs = new Map<string, Uint8Array>(), puts = new Map<string, number>(), seen: { url: string; headers: string; body: Uint8Array }[] = [];
  const state = { left: Infinity };
  const fetch: Fetch = async (url, init) => {
    const u = new URL(url), headers = new Headers(init?.headers), body = (init?.body as Uint8Array | undefined)?.slice() ?? new Uint8Array();
    seen.push({ url, headers: JSON.stringify([...headers]), body });
    if (init?.method === 'HEAD') return new Response(null, { status: blobs.has(u.origin + u.pathname) ? 200 : 404 });
    if (--state.left < 0) return new Promise((_, no) => init?.signal?.addEventListener('abort', () => no(init.signal!.reason), { once: true }));
    const sha = headers.get('X-SHA-256')!, id = u.origin + '/' + sha;
    expect(hash(body)).toBe(sha);
    puts.set(id, (puts.get(id) ?? 0) + 1); blobs.set(id, body);
    return Response.json({ url: id, sha256: sha, size: body.length });
  };
  const asked: string[] = [];
  const provider: ByteProvider = l => { asked.push(l.uri); return blobs.get(l.uri); };
  return { blobs, puts, seen, state, client: new Blossom(fetch), provider, asked };
}

async function publish(samples: number, visibility: Visibility, withLong = true) {
  const web = servers(), h = await harness({ blossom: { client: web.client } as never, servers: [SERVER_S, SERVER_T], relays: [HUB] } as never);
  const staged = memoryBlobs(), all = await projectAssets(input(samples, withLong)), offered = arrange(all, visibility);
  const assets = await withTrees(offered, staged);
  return { web, h, staged, all, offered, assets };
}
const songOf = (h: Awaited<ReturnType<typeof harness>>) => h.relays.sends.filter(s => s.event.kind === 33572).at(-1)!.event;
async function reader(event: NostrEvent, signer?: { account: { signEvent(t: never): Promise<NostrEvent> } }) {
  const list = signer ? [await signer.account.signEvent(blossomServers(event.pubkey, [SERVER_S, SERVER_T], event.created_at) as never)] : [];
  const relays = fakeRelays({ [HUB]: [event, ...list] }), c = client(relays.io), opened: Record<string, Uint8Array>[] = [];
  return { c, relays, opened, openSong: async (zip: Uint8Array) => { opened.push(unzipSync(zip)); return 'opened'; }, parts: memoryBlobs() };
}
const same = (got: Record<string, Uint8Array>, samples: number) =>
  expect(Object.fromEntries(Object.entries(got).map(([p, b]) => [p, hash(b)]))).toEqual(Object.fromEntries(input(samples).song.map(f => [f.path, hash((f as { bytes: Uint8Array }).bytes)])));

describe('publishing a song with a tree', () => {
  it('a 200-file song lists project.json and its tree, asks for few signatures and opens byte-identical', async () => {
    const w = await publish(200, 'public');
    const job = await w.h.queue.enqueue({ title: 't', projectKey: 'song:tram', assets: w.assets });
    await w.h.queue.start(job.id);
    expect(w.h.queue.getState().jobs[0]!.stage).toBe('published');
    const e = songOf(w.h);
    expect(e.tags.filter(t => t[0] === 'file')).toHaveLength(1);
    expect(e.tags.filter(t => t[0] === 'a')).toHaveLength(0);
    const hashes = new Set(job.files.map(f => f.sha)).size;
    expect(w.h.signer.signed).toHaveLength(Math.ceil(hashes / 100) + 1);
    expect(w.h.prompts).toHaveLength(1);
    expect([...w.web.puts.values()].every(n => n === 1)).toBe(true);
    const r = await reader(e, w.h.signer);
    expect(await openSong(parseEvent(e), { client: r.c, providers: { blossom: w.web.provider }, openSong: r.openSong, parts: r.parts })).toEqual({ ok: true, text: 'opened' });
    same(r.opened[0]!, 200);
    expect(r.parts.data.size).toBe(0);
    r.c.close();
  });

  it('a small song still lists every file, uploads short files once and long ones whole and in chunks', async () => {
    const w = await publish(3, 'public'), job = await w.h.queue.enqueue({ title: 't', projectKey: 'song:tram', assets: w.assets });
    await w.h.queue.start(job.id);
    const e = songOf(w.h);
    expect(e.tags.filter(t => t[0] === 'file')).toHaveLength(5);
    expect(job.files.filter(f => f.sha === hash(long))).toHaveLength(1);
    expect(job.files.filter(f => f.from)).toHaveLength(3);
    // A tree that cannot be read costs nothing: every file is listed too.
    for (const f of job.files.filter(f => f.from)) for (const s of [SERVER_S, SERVER_T]) w.web.blobs.delete(s + '/' + f.sha);
    const r = await reader(e, w.h.signer);
    const got = await openSong(parseEvent(e), { client: r.c, providers: { blossom: l => w.web.blobs.get(l.uri) ?? w.web.blobs.get(SERVER_S + '/' + l.x) }, openSong: r.openSong, parts: r.parts });
    expect(got).toEqual({ ok: true, text: 'opened' });
    same(r.opened[0]!, 3);
    r.c.close();
  });

  it('a song without long files is published exactly as before', async () => {
    const all = await projectAssets(input(3, false));
    expect(await withTrees(arrange(all, 'public'), memoryBlobs())).toEqual(all);
  });

  it('an upload cut midway continues after a reload and sends no finished part again', async () => {
    const w = await publish(200, 'unlisted');
    w.web.state.left = 130;
    const job = await w.h.queue.enqueue({ title: 't', projectKey: 'song:tram', assets: w.assets });
    await until(() => w.web.state.left < 0, 'the cut', 8000);
    w.h.queue.suspend();
    await w.h.queue.flush();
    const before = new Map(w.web.puts);
    expect(before.size).toBe(130);
    w.web.state.left = Infinity;
    const deps = (w.h.queue as unknown as { deps: ConstructorParameters<typeof PublishQueue>[0] }).deps;
    const asked: string[] = [];
    const again = new PublishQueue({ ...deps, loadFile: async sha => { asked.push(sha); return w.staged.get(sha); } });
    await again.restore();
    again.resumeAll(); // signed in again
    await until(() => ['published', 'failed', 'partial', 'needs-signature'].includes(again.getState().jobs.find(j => j.id === job.id)!.stage), 'the resumed job', 8000);
    expect(again.getState().jobs.find(j => j.id === job.id)!.stage).toBe('published');
    for (const [id] of before) expect(w.web.puts.get(id)).toBe(1);
    expect(w.web.puts.size).toBe(job.files.length * 2);
    expect(asked.length).toBeGreaterThan(0);
  });
});

describe('unlisted songs', () => {
  async function out() {
    const w = await publish(160, 'unlisted'), job = await w.h.queue.enqueue({ title: 't', projectKey: 'song:tram', assets: w.assets });
    await w.h.queue.start(job.id);
    const rec = w.h.ledger.get(unlistedKey(assetKey.song('tram')))!;
    return { ...w, job, rec, event: songOf(w.h), link: unlistedLink('https://wubl.one/app/', rec.coordinate, rec.link!.relays, rec.link!.key) };
  }

  it('opens with its link, keeps a public record apart and says what is wrong otherwise', async () => {
    const w = await out(), r = await reader(w.event);
    expect(w.h.ledger.get(assetKey.song('tram'))).toBeUndefined();
    expect(planOf(w.offered, w.h.ledger.getState()).rollup.state).toBe('published');
    const deps = { client: r.c, providers: { blossom: w.web.provider }, openSong: r.openSong, parts: r.parts };
    expect(await openUnlisted(w.link.replace(/&k=.*/, ''), deps)).toMatchObject({ ok: false, fault: 'key', text: 'This link has no key' });
    expect(await openUnlisted(w.link.slice(0, -3), deps)).toMatchObject({ ok: false, fault: 'key' });
    expect(await openUnlisted(w.link.slice(0, -64) + 'ab'.repeat(32), deps)).toMatchObject({ ok: false, fault: 'key' });
    expect(r.opened).toHaveLength(0);
    expect(await openUnlisted(w.link, deps)).toEqual({ ok: true, text: 'opened' });
    same(r.opened[0]!, 160);
    r.c.close();
  });

  it('sends nothing that names it: no key, title, file name or plaintext hash', async () => {
    const w = await out(), key = w.rec.link!.key;
    const raw = (h: string) => Buffer.from(h, 'hex'), forms = (h: string) => [h, raw(h).toString('base64').replace(/=+$/, ''), raw(h).toString('base64url')];
    const secrets = [SECRET, 'vocal.wav', 'samples/', 'project.json', ...forms(key), ...forms(key.slice(2)), ...input(160).song.flatMap(f => forms(hash((f as { bytes: Uint8Array }).bytes)))];
    const auth = w.h.signer.signed.map(e => JSON.stringify(e)), wire = [...auth, ...w.web.seen.map(s => s.url + s.headers), ...w.h.relays.sends.map(s => JSON.stringify(s.event))].join('\n');
    const bodies = Buffer.concat(w.web.seen.map(s => s.body));
    for (const s of secrets) { expect(wire).not.toContain(s); expect(bodies.includes(s)).toBe(false); }
    for (const f of input(160).song) expect(bodies.includes(raw(hash((f as { bytes: Uint8Array }).bytes)))).toBe(false);
    expect(bodies.includes(raw(key.slice(2)))).toBe(false);
    // The same search finds them in a public song, so it can find them.
    const p = await publish(3, 'public'), job = await p.h.queue.enqueue({ title: 't', projectKey: 'song:tram', assets: p.assets });
    await p.h.queue.start(job.id);
    const open = p.h.relays.sends.map(s => JSON.stringify(s.event)).join('\n');
    for (const s of [SECRET, 'project.json', hash(long)]) expect(open).toContain(s);
  });
});
