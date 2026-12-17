import './nostr/no-network.ts';
import { describe, expect, it } from 'vitest';
import { DEFAULT_BLOSSOM, resolveTargets } from '../src/nostr/project-assets.ts';
import { formatRate, listStates, RateMeter, targetResolver } from '../src/nostr/queue.ts';
import { fallbackNote } from '../src/nostr/derive.ts';
import type { Clock } from '../src/nostr/store.ts';
import { fakeSigner, harness, testAsset, timeline, until, RELAY_A, RELAY_B, RELAY_C, SERVER_S, SERVER_T } from './nostr/fakes.ts';

const song = (deps: string[], files = ['{"bpm":82}']) => testAsset('song', 'song:tram', files, deps);
const manual = (start = 0) => { let now = start; const clock: Clock = { now: () => now, sleep: async ms => { now += ms; } }; return { clock, advance: (ms: number) => { now += ms; } }; };

/** A signer that holds every signature until `release()` (a phone that has not answered yet). */
function slowSigner() {
  const s = fakeSigner();
  const waiting: (() => void)[] = [];
  const sign = s.account.signEvent;
  s.account.signEvent = t => new Promise(resolve => waiting.push(() => resolve(sign(t))));
  return Object.assign(s, { waiting, release: () => { for (const w of waiting.splice(0)) w(); }, fast: () => { s.account.signEvent = sign; } });
}

describe('publish queue: STOP on the phone prompt', () => {
  it('cancels the job while the signer waits: nothing is sent and signatures so far are dropped', async () => {
    const signer = slowSigner();
    const h = await harness({ signer });
    const parts = [testAsset('preset', 'preset:a'), testAsset('preset', 'preset:b')];
    const job = await h.queue.enqueue({ title: 'tram', projectKey: 'song:tram', assets: [...parts, song(parts.map(p => p.key))] });
    await until(() => signer.waiting.length === 1, 'upload permit asked');
    signer.release();
    await until(() => signer.waiting.length === 1, 'first event asked');
    signer.release();
    await until(() => h.queue.job(job.id)!.entries[0]!.signed !== undefined && signer.waiting.length === 1, 'second asked');
    h.queue.cancel(job.id);
    await h.queue.settled(job.id);
    signer.release(); // the phone answers late
    await new Promise(r => setTimeout(r, 5));
    const after = h.queue.job(job.id)!;
    expect(after.stage).toBe('cancelled');
    expect(after.entries.every(e => !e.signed)).toBe(true);
    expect(after.permits).toEqual([]);
    expect(h.relays.sends).toHaveLength(0);
    expect(timeline).toHaveLength(0);
    await h.queue.flush();
    expect(h.storage.data.get(h.queue.storageKey)).toEqual([]);
  });
});

describe('publish queue: sign-out and the job owner', () => {
  it('sign-out pauses running jobs; only the same account can resume', async () => {
    const signer = slowSigner();
    const h = await harness({ signer, servers: [] });
    const job = await h.queue.enqueue({ title: 'tram', projectKey: 'preset:a', assets: [testAsset('preset', 'preset:a')] });
    expect(h.queue.job(job.id)!.owner).toBe(signer.pubkey);
    await until(() => signer.waiting.length === 1, 'signing');
    h.queue.suspend();
    await h.queue.settled(job.id);
    signer.release();
    let j = h.queue.job(job.id)!;
    expect(j.paused).toBe(true);
    expect(j.pausedBy).toBe('sign-out');
    expect(j.stage).toBe('needs-signature');
    expect(h.relays.sends).toHaveLength(0);

    h.queue.setAccount(fakeSigner().pubkey);
    expect(h.queue.resume(job.id)).toBe(false);
    expect(h.queue.job(job.id)!.paused).toBe(true);
    h.queue.resumeAll();
    expect(h.queue.job(job.id)!.paused).toBe(true);
    await h.queue.retry(job.id);
    expect(h.relays.sends).toHaveLength(0);

    h.queue.setAccount(signer.pubkey);
    signer.fast();
    expect(h.queue.resume(job.id)).toBe(true);
    j = h.queue.job(job.id)!;
    expect(j.paused).toBe(false);
    await h.queue.settled(job.id);
    await h.queue.start(job.id);
    expect(h.queue.job(job.id)!.stage).toBe('published');
  });

  it('never signs with a signer for another account', async () => {
    const other = fakeSigner();
    const h = await harness();
    const signing = h.signing;
    const job = await h.queue.enqueue({ title: 't', projectKey: 'preset:a', assets: [testAsset('preset', 'preset:a')], start: false });
    const q = h.queue as unknown as { deps: { signing: () => unknown } };
    q.deps.signing = () => ({ pubkey: other.pubkey, sign: (e: never, o: never) => signing.sign(e, o), uploadPermit: (x: never, o: never) => signing.uploadPermit(x, o) });
    await h.queue.start(job.id);
    const j = h.queue.job(job.id)!;
    expect(j.stage).toBe('needs-signature');
    expect(j.error).toBe('Signer belongs to another account');
    expect(h.signer.signed).toHaveLength(0);
    expect(other.signed).toHaveLength(0);
    expect(h.relays.sends).toHaveLength(0);
  });
});

describe('publish queue: targets at send time', () => {
  it('reads relays and servers when the job runs, not when it is queued', async () => {
    let lists = { relays: [RELAY_A], servers: [SERVER_S] };
    let calls = 0;
    const h = await harness({ deps: { targets: () => { calls++; return lists; } } });
    const job = await h.queue.enqueue({ title: 't', projectKey: 'sample:a', assets: [testAsset('sample', 'sample:a', ['RIFF'])], start: false });
    expect(calls).toBe(0);
    expect(h.queue.job(job.id)!.relays).toEqual([]);
    lists = { relays: [RELAY_A, RELAY_B], servers: [SERVER_S] };
    await h.queue.start(job.id);
    const j = h.queue.job(job.id)!;
    expect(calls).toBe(1);
    expect(j.relays).toEqual([RELAY_A, RELAY_B]);
    expect(Object.keys(j.entries[0]!.relays)).toEqual([RELAY_A, RELAY_B]);
    expect(Object.keys(j.files[0]!.servers)).toEqual([SERVER_S]);
    expect(j.stage).toBe('published');
    expect(j.fallback).toBeUndefined();
  });

  it('keeps the fallback note on the job', async () => {
    const h = await harness({ deps: { targets: () => ({ relays: [RELAY_A], servers: [SERVER_S], fallback: { relays: 'timeout' } }) } });
    const job = await h.queue.enqueue({ title: 't', projectKey: 'preset:a', assets: [testAsset('preset', 'preset:a')] });
    await h.queue.settled(job.id);
    expect(h.queue.job(job.id)!.fallback).toEqual({ relays: 'timeout' });
  });

  it('waits for the account lists, then falls back with a note', async () => {
    const { clock } = manual();
    let lists = { relays: [] as string[], servers: [] as string[] };
    let polls = 0;
    const resolve = (l: { relays: readonly string[]; servers: readonly string[] }) =>
      ({ relays: l.relays.length ? [...l.relays] : ['wss://bootstrap.test/'], servers: l.servers.length ? [...l.servers] : ['https://default.test'] });
    const late = targetResolver({ lists: () => { if (++polls === 3) lists = { relays: [RELAY_A], servers: [SERVER_S] }; return lists; }, resolve, clock, timeoutMs: 3000 });
    expect(await late()).toEqual({ relays: [RELAY_A], servers: [SERVER_S] });

    lists = { relays: [], servers: [] };
    const start = clock.now();
    const never = targetResolver({ lists: () => lists, resolve, clock, timeoutMs: 3000, pollMs: 100 });
    expect(await never()).toEqual({ relays: ['wss://bootstrap.test/'], servers: ['https://default.test'], fallback: { relays: 'timeout', servers: 'timeout' } });
    expect(clock.now() - start).toBe(3000);
    // Only the first job waits.
    const again = clock.now();
    await never();
    expect(clock.now()).toBe(again);
  });
});

describe('send targets as the studio wires them', () => {
  const settings = { relays: ['wss://bootstrap.test/'] };
  const wired = (lists: { relays: string[]; servers: string[] }, clock: Clock) => targetResolver({
    lists: () => lists, clock, timeoutMs: 2000,
    resolve: l => resolveTargets({ writeRelays: l.relays, servers: l.servers }, settings),
  });
  it('uses the account write relays and Blossom list when they are there', async () => {
    const t = await wired({ relays: [RELAY_A], servers: [SERVER_S] }, manual().clock)();
    expect(t).toEqual({ relays: [RELAY_A], servers: [SERVER_S] });
  });
  it('falls back to bootstrap relays and default servers with the note', async () => {
    const t = await wired({ relays: [], servers: [] }, manual().clock)();
    expect(t.relays).toEqual(['wss://bootstrap.test/']);
    expect(t.servers).toEqual([...DEFAULT_BLOSSOM]);
    expect(t.fallback).toEqual({ relays: 'timeout', servers: 'timeout' });
  });
  it('the wait counts from the session start, not from the first send', async () => {
    const { clock, advance } = manual();
    const resolve = wired({ relays: [RELAY_A], servers: [] }, clock);
    advance(5000);
    const at = clock.now();
    expect((await resolve()).fallback).toEqual({ servers: 'timeout' });
    expect(clock.now()).toBe(at);
  });
});

describe('default Blossom servers and NIP-65 write relays', () => {
  const settings = { relays: ['wss://bootstrap.test/'] };
  type L = { relays: string[]; servers: string[]; settled?: boolean; answered?: string[] };
  const wired = (lists: () => L, clock: Clock, timeoutMs = 15_000) => targetResolver({
    lists, clock, timeoutMs, resolve: l => resolveTargets({ writeRelays: l.relays, servers: l.servers }, settings),
  });

  it('are exactly the four servers, in order', () => {
    expect(DEFAULT_BLOSSOM).toEqual(['https://blossom.primal.net', 'https://nostr.download', 'https://blssm.us', 'https://cdn.hzrd149.com']);
  });
  it('an account with a 10063 uploads only to its own servers; one without gets the four', () => {
    expect(resolveTargets({ writeRelays: [RELAY_A], servers: [SERVER_S] }, settings).servers).toEqual([SERVER_S]);
    expect(resolveTargets({ writeRelays: [RELAY_A], servers: [] }, settings).servers).toEqual([...DEFAULT_BLOSSOM]);
    expect(resolveTargets({ writeRelays: [RELAY_A] }, settings, ['https://d.test']).servers).toEqual(['https://d.test']);
  });
  it('an account with a 10002 publishes only to its write relays; the bootstrap relays only without one', () => {
    expect(resolveTargets({ writeRelays: [RELAY_A, RELAY_B], servers: [SERVER_S] }, settings).relays).toEqual([RELAY_A, RELAY_B]);
    expect(resolveTargets({ writeRelays: [], servers: [SERVER_S] }, settings).relays).toEqual(['wss://bootstrap.test/']);
    // A blocked write relay is left out; when that empties the list the bootstrap relays are used.
    expect(resolveTargets({ writeRelays: [RELAY_A, RELAY_B] }, { ...settings, blockedRelays: [RELAY_B] }).relays).toEqual([RELAY_A]);
  });

  it('list states: found, missing only once the lookup ended with an answer, unknown when nobody answered', () => {
    expect(listStates({ relays: [], servers: [] })).toEqual({ relays: 'pending', servers: 'pending' });
    // The 10002 is in but the write relay that keeps the 10063 has not answered: not missing yet.
    expect(listStates({ relays: [RELAY_A], servers: [], answered: ['wss://bootstrap.test/'] })).toEqual({ relays: 'found', servers: 'pending' });
    expect(listStates({ relays: [RELAY_A], servers: [], settled: true, answered: ['wss://relay-a.test'] })).toEqual({ relays: 'found', servers: 'absent' });
    // Only the bootstrap relays answered, the account's own write relay failed: the 10063 may be there.
    expect(listStates({ relays: [RELAY_A], servers: [], settled: true, answered: ['wss://bootstrap.test/'] })).toEqual({ relays: 'found', servers: 'unknown' });
    expect(listStates({ relays: [], servers: [], settled: true, answered: ['wss://bootstrap.test/'] })).toEqual({ relays: 'absent', servers: 'absent' });
    expect(listStates({ relays: [], servers: [], settled: true, answered: [] })).toEqual({ relays: 'unknown', servers: 'unknown' });
    expect(listStates({ relays: [], servers: [SERVER_S], settled: true, answered: ['wss://bootstrap.test/'] })).toEqual({ relays: 'absent', servers: 'found' });
  });

  it('no 10002 and no 10063 (lookup answered): bootstrap relays and the four servers at once, flagged absent', async () => {
    const { clock } = manual();
    const t = await wired(() => ({ relays: [], servers: [], settled: true, answered: ['wss://bootstrap.test/'] }), clock)();
    expect(t).toEqual({ relays: ['wss://bootstrap.test/'], servers: [...DEFAULT_BLOSSOM], fallback: { relays: 'absent', servers: 'absent' } });
    expect(clock.now()).toBe(0);
  });

  it('a slow relay is waited for: the 10002 found after 9 s still wins over the bootstrap relays', async () => {
    const { clock } = manual();
    const lists = (): L => clock.now() < 9000 ? { relays: [], servers: [] }
      : clock.now() < 11_000 ? { relays: [RELAY_C], servers: [] }
      : { relays: [RELAY_C], servers: [SERVER_T], settled: true, answered: [RELAY_C] };
    const t = await wired(lists, clock)();
    expect(t).toEqual({ relays: [RELAY_C], servers: [SERVER_T] });
    expect(clock.now()).toBe(11_000);
  });

  it('a lookup that never ends: at the deadline, what is in is used and the rest falls back flagged timeout', async () => {
    const { clock } = manual();
    const t = await wired(() => ({ relays: [RELAY_C], servers: [], answered: ['wss://bootstrap.test/'] }), clock, 15_000)();
    expect(t).toEqual({ relays: [RELAY_C], servers: [...DEFAULT_BLOSSOM], fallback: { servers: 'timeout' } });
    expect(clock.now()).toBe(15_000);
  });

  it('the Progress note says which list is missing and which did not load', () => {
    expect(fallbackNote({ relays: 'absent' })).toBe('You have no relay list (kind 10002), so this goes to the bootstrap relays.');
    expect(fallbackNote({ servers: 'timeout' })).toBe('Your Blossom server list (kind 10063) did not load in time, so this goes to the default Blossom servers.');
    expect(fallbackNote({ relays: true, servers: 'absent' })).toContain('did not load in time');
    expect(fallbackNote(undefined)).toBe('');
  });

  it('a job that fell back is sent to the account write relays on retry once the 10002 has loaded', async () => {
    let t: { relays: string[]; servers: string[]; fallback?: { relays?: 'timeout' } } = { relays: [RELAY_A], servers: [SERVER_S], fallback: { relays: 'timeout' } };
    const h = await harness({ behaviour: (_e, relay) => relay === RELAY_A ? 'fail' : { ok: true }, deps: { targets: () => t } });
    const job = await h.queue.enqueue({ title: 't', projectKey: 'preset:a', assets: [testAsset('preset', 'preset:a')] });
    await h.queue.settled(job.id);
    expect(h.queue.job(job.id)!.stage).toBe('failed');
    expect(h.queue.job(job.id)!.fallback).toEqual({ relays: 'timeout' });
    const before = h.relays.sends.length;
    t = { relays: [RELAY_C], servers: [SERVER_S] };
    await h.queue.retry(job.id);
    const j = h.queue.job(job.id)!;
    expect(h.relays.sends.slice(before).map(x => x.relay)).toEqual([RELAY_C]);
    expect(j.relays).toEqual([RELAY_C]);
    expect(Object.keys(j.entries[0]!.relays)).toEqual([RELAY_C]);
    expect(j.fallback).toBeUndefined();
    expect(j.stage).toBe('published');
  });

  it('a fallback relay that already took an event stays on record, but is not sent to again', async () => {
    let t: { relays: string[]; servers: string[]; fallback?: { relays?: 'timeout' } } = { relays: [RELAY_A, RELAY_B], servers: [SERVER_S], fallback: { relays: 'timeout' } };
    const h = await harness({ behaviour: (_e, relay) => relay === RELAY_B ? 'fail' : { ok: true }, deps: { targets: () => t } });
    const job = await h.queue.enqueue({ title: 't', projectKey: 'preset:a', assets: [testAsset('preset', 'preset:a')] });
    await h.queue.settled(job.id);
    expect(h.queue.job(job.id)!.stage).toBe('partial');
    const before = h.relays.sends.length;
    t = { relays: [RELAY_C], servers: [SERVER_S] };
    await h.queue.retry(job.id);
    const j = h.queue.job(job.id)!;
    expect(h.relays.sends.slice(before).map(x => x.relay)).toEqual([RELAY_C]);
    expect(Object.keys(j.entries[0]!.relays).sort()).toEqual([RELAY_A, RELAY_C].sort());
    expect(j.stage).toBe('published');
  });

  it('a job on its own lists is not re-targeted on retry', async () => {
    let t = { relays: [RELAY_A], servers: [SERVER_S] };
    let calls = 0;
    const h = await harness({ behaviour: () => 'fail', deps: { targets: () => { calls++; return t; } } });
    const job = await h.queue.enqueue({ title: 't', projectKey: 'preset:a', assets: [testAsset('preset', 'preset:a')] });
    await h.queue.settled(job.id);
    t = { relays: [RELAY_C], servers: [SERVER_S] };
    await h.queue.retry(job.id);
    expect(calls).toBe(1);
    expect(h.queue.job(job.id)!.relays).toEqual([RELAY_A]);
  });
});

describe('upload rate', () => {
  it('smooths bytes per second with an EMA over uneven samples', () => {
    const { clock, advance } = manual(1000);
    const m = new RateMeter(clock, 2000);
    expect(m.value).toBe(0);
    advance(1000); m.add(2_000_000);
    expect(m.value).toBeCloseTo(2e6 * (1 - Math.exp(-0.5)), 0);
    for (let i = 0; i < 20; i++) { advance(1000); m.add(2_000_000); }
    expect(m.value).toBeGreaterThan(1.99e6);
    expect(m.value).toBeLessThanOrEqual(2e6);
    m.add(500_000); // same instant: held until time passes
    expect(m.value).toBeLessThanOrEqual(2e6);
    advance(500); m.add(1_000_000);
    expect(m.value).toBeGreaterThan(2e6);
    advance(60_000); m.restart(); advance(1000); m.add(1_000_000);
    expect(m.value).toBeLessThan(2.1e6);
  });

  it('formats MB/s for the lanes and the status chip', () => {
    expect(formatRate(0)).toBe('');
    expect(formatRate(undefined)).toBe('');
    expect(formatRate(2_400_000)).toBe('2.4 MB/s');
    expect(formatRate(12_600_000)).toBe('13 MB/s');
    expect(formatRate(46_000)).toBe('0.05 MB/s');
  });

  it('the queue reports a rate while files upload and 0 when idle', async () => {
    const h = await harness({ relays: [RELAY_A], servers: [SERVER_S] });
    const rates: number[] = [];
    h.queue.subscribe(s => rates.push(s.rate ?? 0));
    const job = await h.queue.enqueue({ title: 't', projectKey: 'sample:a', assets: [testAsset('sample', 'sample:a', ['RIFF-a'])] });
    await h.queue.settled(job.id);
    expect(h.queue.getState().rate).toBe(0);
    expect(rates.every(r => Number.isFinite(r) && r >= 0)).toBe(true);
  });
});

describe('publish queue: RESEND on the phone prompt', () => {
  it('asks the signer again for the same event; the job still publishes each event once', async () => {
    const signer = slowSigner();
    const asked: string[] = [];
    const sign = signer.account.signEvent;
    signer.account.signEvent = t => { asked.push(JSON.stringify(t)); return sign(t); };
    const h = await harness({ signer });
    const parts = [testAsset('preset', 'preset:a')];
    const job = await h.queue.enqueue({ title: 'tram', projectKey: 'song:tram', assets: [...parts, song(parts.map(p => p.key))] });
    await until(() => signer.waiting.length === 1, 'upload permit asked');
    signer.release();
    await until(() => signer.waiting.length === 1, 'first event asked');
    expect(h.queue.resend('nope')).toBe(false);
    expect(h.queue.resend(job.id)).toBe(true); // the phone never saw it: ask again
    await until(() => signer.waiting.length === 2, 'asked again');
    expect(asked.at(-1)).toBe(asked.at(-2)); // the same unsigned event, so the same id
    signer.release(); // both answers arrive; the old one is dropped
    signer.fast();
    await h.queue.settled(job.id);
    const after = h.queue.job(job.id)!;
    expect(after.stage).toBe('published');
    const ids = h.relays.sends.filter(x => x.relay === RELAY_A).map(x => x.event.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(2);
  });

  it('asks again for a lost upload permit (the first request when there are files)', async () => {
    const signer = slowSigner();
    const asked: number[] = [];
    const sign = signer.account.signEvent;
    signer.account.signEvent = t => { asked.push(t.kind); return sign(t); };
    const h = await harness({ signer });
    const parts = [testAsset('preset', 'preset:a')];
    const job = await h.queue.enqueue({ title: 'tram', projectKey: 'song:tram', assets: [...parts, song(parts.map(p => p.key))] });
    await until(() => signer.waiting.length === 1, 'upload permit asked');
    expect(asked).toEqual([24242]);
    expect(h.queue.resend(job.id)).toBe(true); // the phone never saw the permit request: ask again
    await until(() => signer.waiting.length === 2, 'permit asked again');
    expect(asked).toEqual([24242, 24242]);
    signer.fast();
    signer.release();
    await h.queue.settled(job.id);
    expect(h.queue.job(job.id)!.stage).toBe('published');
  });
});
