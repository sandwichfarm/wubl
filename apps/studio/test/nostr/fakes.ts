import './no-network.ts';
import { file, item, Settings, Signing, type NostrEvent, type PublishResult, type Review, type UnsignedEvent } from '@wubl/nostr';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { Observable } from 'rxjs';
import { Blossom, type Fetch } from '../../src/nostr/blossom.ts';
import { Ledger } from '../../src/nostr/ledger.ts';
import { PublishQueue, type BatchDecision, type BatchRequest, type QueueDeps } from '../../src/nostr/queue.ts';
import { memoryKV, type Clock, type KV } from '../../src/nostr/store.ts';
import { hex, slug, type Asset } from '../../src/nostr/assets.ts';

/** Shared order of observable effects across fakes: `upload:<sha>` and `send:<kind>:<d>@<relay>`. */
export const timeline: string[] = [];

export const RELAY_A = 'wss://relay-a.test/', RELAY_B = 'wss://relay-b.test/', RELAY_C = 'wss://relay-c.test/';
export const SERVER_S = 'https://blossom-s.test', SERVER_T = 'https://blossom-t.test';

/** Virtual time: sleeps resolve on the next macrotask and are recorded. */
export function fakeClock(start = Date.now()) {
  let now = start;
  const sleeps: number[] = [];
  const clock: Clock = {
    now: () => now,
    sleep: (ms, signal) => new Promise(resolve => {
      signal?.throwIfAborted();
      sleeps.push(ms);
      now += ms;
      setTimeout(resolve, 0);
    }),
  };
  return { clock, sleeps, advance: (ms: number) => { now += ms; } };
}

/** A signer account with an in-process key; counts every signature. */
export function fakeSigner() {
  const sk = generateSecretKey();
  const pubkey = getPublicKey(sk);
  const signed: NostrEvent[] = [];
  const account = {
    getPublicKey: async () => pubkey,
    signEvent: async (t: Omit<UnsignedEvent, 'pubkey'>) => { const e = finalizeEvent(t, sk); signed.push(e); return e; },
  };
  return { sk, pubkey, signed, account };
}

export type RelayBehaviour = (event: NostrEvent, relay: string, nth: number) => { ok: boolean; message?: string } | 'fail';

/** In-memory relays: records every send in order and the in-flight peak per relay. */
export function fakeRelays(behaviour: RelayBehaviour = () => ({ ok: true })) {
  const sends: { relay: string; event: NostrEvent; ok: boolean; message?: string }[] = [];
  const stored = new Map<string, NostrEvent[]>();
  const inflight = new Map<string, number>(), peak = new Map<string, number>(), counts = new Map<string, number>();
  let delay = 0;
  const publish = (event: NostrEvent, relays: string[]) => new Observable<PublishResult>(sub => {
    const relay = relays[0]!;
    inflight.set(relay, (inflight.get(relay) ?? 0) + 1);
    peak.set(relay, Math.max(peak.get(relay) ?? 0, inflight.get(relay)!));
    const nth = (counts.get(relay) ?? 0) + 1;
    counts.set(relay, nth);
    setTimeout(() => {
      inflight.set(relay, inflight.get(relay)! - 1);
      const out = behaviour(event, relay, nth);
      if (out === 'fail') { sends.push({ relay, event, ok: false, message: 'connection failed' }); sub.next({ relay, id: event.id, status: 'failed' }); }
      else {
        sends.push({ relay, event, ...out });
        timeline.push('send:' + event.kind + ':' + (event.tags.find(t => t[0] === 'd')?.[1] ?? '') + '@' + relay + (out.ok ? '' : ':' + out.message));
        if (out.ok) stored.set(relay, [...stored.get(relay) ?? [], event]);
        sub.next({ relay, id: event.id, status: out.ok ? 'accepted' : 'rejected', message: out.message });
      }
      sub.complete();
    }, delay);
  });
  return { publish, sends, stored, peak, setDelay: (ms: number) => { delay = ms; } };
}

/** In-memory Blossom servers behind a fake fetch. */
export function fakeBlossom(opts: {
  refuse?: (server: string, sha: string, nth: number) => { status: number; reason: string } | undefined;
  /** A server that never answers (until aborted): HEAD and/or PUT. */
  hang?: (server: string, method: string) => boolean;
} = {}) {
  const blobs = new Map<string, Set<string>>();
  const puts: { server: string; sha: string; auth: string }[] = [];
  const heads: { server: string; sha: string }[] = [];
  const requests: { url: string; init?: RequestInit }[] = [];
  let nth = 0;
  const fetch: Fetch = async (url, init) => {
    requests.push({ url, init });
    const u = new URL(url);
    const server = u.origin;
    const set = blobs.get(server) ?? new Set();
    blobs.set(server, set);
    if (opts.hang?.(server, init?.method ?? 'GET')) {
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true }));
    }
    if (init?.method === 'HEAD') {
      const sha = u.pathname.slice(1);
      heads.push({ server, sha });
      return new Response(null, { status: set.has(sha) ? 200 : 404 });
    }
    const headers = new Headers(init?.headers);
    const sha = headers.get('X-SHA-256')!;
    const body = init?.body as Uint8Array;
    if (hex(body) !== sha) return new Response(null, { status: 400, headers: { 'X-Reason': 'hash mismatch' } });
    const refused = opts.refuse?.(server, sha, ++nth);
    if (refused) return new Response(null, { status: refused.status, headers: { 'X-Reason': refused.reason } });
    puts.push({ server, sha, auth: headers.get('Authorization') ?? '' });
    timeline.push('upload:' + sha + '@' + server);
    set.add(sha);
    return Response.json({ url: server + '/' + sha, sha256: sha, size: body.length, type: headers.get('Content-Type') });
  };
  return { fetch, client: new Blossom(fetch), blobs, puts, heads, requests, seed: (server: string, sha: string) => {
    const set = blobs.get(server) ?? new Set(); set.add(sha); blobs.set(server, set);
  } };
}

export interface Harness {
  queue: PublishQueue;
  ledger: Ledger;
  signing: Signing;
  signer: ReturnType<typeof fakeSigner>;
  relays: ReturnType<typeof fakeRelays>;
  blossom: ReturnType<typeof fakeBlossom>;
  storage: KV & { data: Map<string, unknown> };
  clock: ReturnType<typeof fakeClock>;
  prompts: BatchRequest[];
  reviews: number;
  setDecision(d: BatchDecision): void;
}

/** A queue wired to the real `Signing` (with `queue.review` wrapping per-event review) and in-memory fakes. */
export async function harness(o: {
  relays?: string[]; servers?: string[]; behaviour?: RelayBehaviour; blossom?: ReturnType<typeof fakeBlossom>;
  signer?: ReturnType<typeof fakeSigner>; storage?: KV & { data: Map<string, unknown> }; decision?: BatchDecision;
  fallback?: Review; deps?: Partial<QueueDeps>;
} = {}): Promise<Harness> {
  timeline.length = 0;
  const signer = o.signer ?? fakeSigner();
  const storage = o.storage ?? memoryKV();
  const clock = fakeClock();
  const relays = fakeRelays(o.behaviour);
  const blossom = o.blossom ?? fakeBlossom();
  const ledger = await new Ledger(signer.pubkey, storage).load();
  const prompts: BatchRequest[] = [];
  let decision: BatchDecision = o.decision ?? 'sign';
  const h = { reviews: 0 } as Harness;
  const settings = new Settings(signer.pubkey);
  const queue: PublishQueue = new PublishQueue({
    owner: signer.pubkey,
    signing: () => ({ pubkey: signer.pubkey, sign: (e, o) => signing.sign(e, o), uploadPermit: (h, o) => signing.uploadPermit(h, o) }),
    publish: relays.publish,
    blossom: blossom.client,
    ledger, storage, clock: clock.clock,
    targets: () => ({ relays: o.relays ?? [RELAY_A, RELAY_B], servers: o.servers ?? [SERVER_S, SERVER_T] }),
    prompt: req => { prompts.push(req); return decision; },
    ...o.deps,
  });
  const signing: Signing = new Signing(settings, () => signer.account, queue.review(o.fallback ?? (() => { h.reviews++; return { approved: false }; })));
  return Object.assign(h, { queue, ledger, signing, signer, relays, blossom, storage, clock, prompts, setDecision: (d: BatchDecision) => { decision = d; } });
}

export const bytes = (text: string) => new TextEncoder().encode(text);

/** Real item() events: a sample (one WAV file), a preset (inline, bound to a built-in module) or a song (bundle files). */
export function testAsset(kind: 'sample' | 'preset' | 'song', key: string, files: string[] = [], dependsOn: string[] = [], content = key): Asset {
  const d = slug(key);
  const refs = files.map((f, i) => kind === 'song' && i === 0
    ? file(bytes(f), { role: 'project', path: 'project.json', m: 'application/vnd.wubl.project+json' })
    : file(bytes(f), { m: 'audio/wav', path: d + i + '.wav' }));
  const fs = refs.map((r, i) => ({ sha256: r.x, size: r.size, mime: r.m, path: r.path, load: async () => bytes(files[i]!) }));
  return {
    key, kind, title: key, contentHash: hex(bytes(content)), dependsOn, files: fs,
    build: (owner, createdAt) => [kind === 'sample'
      ? item(owner, { type: 'sample', d, title: key, subtype: 'one-shot', files: refs }, createdAt)
      : kind === 'preset'
        ? item(owner, { type: 'preset', d, title: key, role: 'instrument', params: 'c'.repeat(64),
          preset: { format: 'wubl.preset/1', module: 'wubl:device:keys', params: { cutoff: content.length } } }, createdAt)
        : item(owner, { type: 'song', d, title: key, files: refs }, createdAt)],
  };
}

/** Wait (on real macrotasks) until `ok()` holds. */
export async function until(ok: () => boolean, what = 'condition', tries = 500) {
  for (let i = 0; i < tries; i++) { if (ok()) return; await new Promise(r => setTimeout(r, 1)); }
  throw new Error('Timed out waiting for ' + what);
}
