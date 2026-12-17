import './nostr/no-network.ts';
import { describe, expect, it } from 'vitest';
import { phaseOf, stateOf } from '../src/nostr/states.ts';
import { memoryKV } from '../src/nostr/store.ts';
import { fakeBlossom, fakeSigner, harness, testAsset, timeline, until, RELAY_A, RELAY_B, RELAY_C, SERVER_S, SERVER_T } from './nostr/fakes.ts';

const song = (deps: string[], files = ['{"bpm":82}']) => testAsset('song', 'song:tram', files, deps);

describe('publish queue', () => {
  it('uploads files, then sends parts, then the song last, with one batch approval', async () => {
    const h = await harness();
    const sample = testAsset('sample', 'sample:dust', ['RIFF-dust']);
    const preset = testAsset('preset', 'preset:keys:WARM');
    const job = await h.queue.enqueue({ title: 'late tram home', projectKey: 'song:tram', assets: [song([sample.key, preset.key]), preset, sample] });
    await h.queue.settled(job.id);
    expect(h.queue.job(job.id)!.stage).toBe('published');
    expect(h.prompts).toHaveLength(1);
    expect(h.prompts[0]!.entries.map(e => e.kind)).toEqual([33571, 33575, 33572]);
    expect(h.prompts[0]!.permit!.hashes).toHaveLength(2);
    expect(h.reviews).toBe(0);
    expect(h.signer.signed.map(e => e.kind)).toEqual([24242, 33571, 33575, 33572]);
    const firstSend = timeline.findIndex(t => t.startsWith('send:'));
    expect(timeline.slice(0, firstSend).every(t => t.startsWith('upload:'))).toBe(true);
    expect(timeline.filter(t => t.startsWith('upload:'))).toHaveLength(4);
    const songSends = timeline.map((t, i) => [t, i] as const).filter(([t]) => t.startsWith('send:33572'));
    const partSends = timeline.map((t, i) => [t, i] as const).filter(([t]) => /^send:3357[15]/.test(t));
    expect(songSends).toHaveLength(2);
    expect(Math.min(...songSends.map(([, i]) => i))).toBeGreaterThan(Math.max(...partSends.map(([, i]) => i)));
    const rec = h.ledger.get('song:tram')!;
    expect(rec.relays).toEqual({ [RELAY_A]: { status: 'accepted' }, [RELAY_B]: { status: 'accepted' } });
    expect(stateOf({ localHash: song([]).contentHash, record: rec })).toBe('published');
    // Nothing changed: a second publish plans no work.
    const again = await h.queue.enqueue({ title: 'again', projectKey: 'song:tram', assets: [song([sample.key, preset.key]), preset, sample] });
    await h.queue.settled(again.id);
    expect(again.entries).toHaveLength(0);
  });

  it('one relay refusing is PARTIAL, not FAILED; IGNORE makes it PUBLISHED with the relay noted', async () => {
    const h = await harness({ relays: [RELAY_A, RELAY_C], behaviour: (_, relay) => relay === RELAY_C ? { ok: false, message: 'blocked: pow of 20 required' } : { ok: true } });
    const preset = testAsset('preset', 'preset:keys:WARM');
    const job = await h.queue.enqueue({ title: 'WARM', projectKey: 'preset:keys:WARM', assets: [preset] });
    await h.queue.settled(job.id);
    expect(h.queue.job(job.id)!.stage).toBe('partial');
    expect(stateOf({ localHash: preset.contentHash, record: h.ledger.get(preset.key) })).toBe('partial');
    expect(h.ledger.get(preset.key)!.relays[RELAY_C]).toEqual({ status: 'rejected', message: 'blocked: pow of 20 required' });
    await h.queue.ignore(job.id);
    expect(h.queue.job(job.id)!.stage).toBe('published');
    expect(h.ledger.get(preset.key)!.ignored).toEqual([RELAY_C]);
    expect(stateOf({ localHash: preset.contentHash, record: h.ledger.get(preset.key) })).toBe('published');
  });

  it('no relay accepting is FAILED and the song is held back; retry resends the same signatures', async () => {
    let down = true;
    const h = await harness({ relays: [RELAY_A], behaviour: () => down ? 'fail' : { ok: true } });
    const preset = testAsset('preset', 'preset:keys:WARM');
    const job = await h.queue.enqueue({ title: 't', projectKey: 'song:tram', assets: [preset, song([preset.key])] });
    await h.queue.settled(job.id);
    expect(h.queue.job(job.id)).toMatchObject({ stage: 'failed', error: expect.stringMatching(/waits/) });
    expect(h.relays.sends.map(s => s.event.kind)).toEqual([33571]);
    expect(stateOf({ localHash: preset.contentHash, record: h.ledger.get(preset.key) })).toBe('failed');
    const ids = h.queue.job(job.id)!.entries.map(e => e.signed!.id);
    const signatures = h.signer.signed.length;
    down = false;
    await h.queue.retry(job.id);
    expect(h.queue.job(job.id)!.stage).toBe('published');
    expect(h.signer.signed).toHaveLength(signatures);
    expect(h.prompts).toHaveLength(1);
    expect(h.relays.sends.filter(s => s.ok).map(s => s.event.id)).toEqual(ids);
  });

  it('a file reaching no server is FAILED; on one of two servers is PARTIAL', async () => {
    const blossom = fakeBlossom({ refuse: server => server === SERVER_T ? { status: 507, reason: 'full' } : undefined });
    const h = await harness({ blossom });
    const sample = testAsset('sample', 'sample:dust', ['RIFF']);
    const job = await h.queue.enqueue({ title: 's', projectKey: 'sample:dust', assets: [sample] });
    await h.queue.settled(job.id);
    expect(h.queue.job(job.id)!.stage).toBe('partial');
    expect(h.ledger.get(sample.key)!.servers[SERVER_T]).toEqual({ [sample.files[0]!.sha256]: 'failed' });
    const none = await harness({ blossom: fakeBlossom({ refuse: () => ({ status: 401, reason: 'no' }) }) });
    const j2 = await none.queue.enqueue({ title: 's', projectKey: 'sample:dust', assets: [sample] });
    await none.queue.settled(j2.id);
    expect(none.queue.job(j2.id)!.stage).toBe('failed');
    expect(stateOf({ localHash: sample.contentHash, record: none.ledger.get(sample.key) })).toBe('failed');
  });

  it('skips files a server already has (HEAD) and uploads nothing there', async () => {
    const blossom = fakeBlossom();
    const sample = testAsset('sample', 'sample:dust', ['RIFF']);
    blossom.seed(SERVER_S, sample.files[0]!.sha256);
    const h = await harness({ blossom });
    const job = await h.queue.enqueue({ title: 's', projectKey: 'k', assets: [sample] });
    await h.queue.settled(job.id);
    expect(blossom.puts.map(p => p.server)).toEqual([SERVER_T]);
    expect(h.queue.job(job.id)!.files[0]!.servers[SERVER_S]!.status).toBe('present');
  });

  it('paces a rate-limiting relay: at most 4 in flight, backs off and every part ends OK', async () => {
    const limited = new Set<number>([5, 6, 7]);
    const h = await harness({ relays: [RELAY_A], behaviour: (_, __, nth) => limited.has(nth) ? { ok: false, message: 'rate-limited: slow down' } : { ok: true } });
    h.relays.setDelay(2);
    const parts = Array.from({ length: 30 }, (_, i) => testAsset('preset', 'preset:keys:P' + i));
    const job = await h.queue.enqueue({ title: 'big', projectKey: 'song:tram', assets: [...parts, song(parts.map(p => p.key))] });
    await h.queue.settled(job.id);
    expect(h.relays.peak.get(RELAY_A)).toBeLessThanOrEqual(4);
    expect(h.clock.sleeps).toContain(2000);
    expect(h.queue.job(job.id)!.stage).toBe('published');
    expect(h.queue.job(job.id)!.entries.every(e => e.relays[RELAY_A]!.status === 'accepted')).toBe(true);
    expect(h.relays.sends.at(-1)!.event.kind).toBe(33572);
  });

  it('LATER leaves the job waiting for a signature without touching the signer; SIGN continues it', async () => {
    const h = await harness({ decision: 'later' });
    const preset = testAsset('preset', 'preset:keys:WARM');
    const job = await h.queue.enqueue({ title: 'p', projectKey: 'p', assets: [preset] });
    await h.queue.settled(job.id);
    expect(h.queue.getState().jobs[0]!.stage).toBe('needs-signature');
    expect(phaseOf(h.queue.getState(), preset.key)).toBe('needs-signature');
    expect(h.signer.signed).toHaveLength(0);
    h.setDecision('sign');
    await h.queue.start(job.id);
    expect(h.queue.job(job.id)!.stage).toBe('published');
    expect(phaseOf(h.queue.getState(), preset.key)).toBeUndefined();
  });

  it('CANCEL in the batch prompt cancels the job; a declined signer leaves it waiting with the reason', async () => {
    const h = await harness({ decision: 'cancel' });
    const job = await h.queue.enqueue({ title: 'p', projectKey: 'p', assets: [testAsset('preset', 'preset:a')] });
    await h.queue.settled(job.id);
    expect(h.queue.job(job.id)!.stage).toBe('cancelled');
    const refusing = await harness();
    refusing.signer.account.signEvent = async () => { throw new Error('signer locked'); };
    const j = await refusing.queue.enqueue({ title: 'p', projectKey: 'p', assets: [testAsset('preset', 'preset:a')] });
    await refusing.queue.settled(j.id);
    expect(refusing.queue.job(j.id)).toMatchObject({ stage: 'needs-signature', error: 'signer locked' });
  });

  it('only batch-approved templates skip review; anything else goes to the normal prompt', async () => {
    const h = await harness();
    const other = testAsset('preset', 'preset:other').build(h.signer.pubkey)[0]!;
    await expect(h.signing.sign(other)).rejects.toMatchObject({ name: 'AbortError' });
    expect(h.reviews).toBe(1);
  });

  it('pause holds a job, resume continues; pause all holds every job', async () => {
    const h = await harness({ servers: [] });
    h.queue.pauseAll();
    const job = await h.queue.enqueue({ title: 'p', projectKey: 'p', assets: [testAsset('preset', 'preset:a')] });
    await new Promise(r => setTimeout(r, 5));
    expect(h.prompts).toHaveLength(0);
    expect(h.queue.getState().paused).toBe(true);
    h.queue.pause(job.id);
    h.queue.resumeAll();
    await new Promise(r => setTimeout(r, 5));
    expect(h.prompts).toHaveLength(0);
    expect(h.queue.getState().jobs[0]!.paused).toBe(true);
    h.queue.resume(job.id);
    await h.queue.settled(job.id);
    expect(h.queue.job(job.id)!.stage).toBe('published');
    h.queue.remove(job.id);
    expect(h.queue.getState().jobs).toHaveLength(0);
  });

  it('cancel stops a running job', async () => {
    const h = await harness({ servers: [] });
    h.queue.pauseAll();
    const job = await h.queue.enqueue({ title: 'p', projectKey: 'p', assets: [testAsset('preset', 'preset:a')] });
    h.queue.cancel(job.id);
    await h.queue.settled(job.id);
    expect(h.queue.job(job.id)!.stage).toBe('cancelled');
    h.queue.resumeAll();
    expect(h.relays.sends).toHaveLength(0);
  });

  it('after a reload, signed events are sent without asking again and unsigned jobs wait', async () => {
    const storage = memoryKV();
    const signer = fakeSigner();
    let pauseAfterApproval = () => {};
    // Approve, then let the signer finish while the queue is paused: three signed events, none sent.
    const first = await harness({ storage, signer, deps: { prompt: () => { pauseAfterApproval(); return 'sign'; } } });
    pauseAfterApproval = () => first.queue.pauseAll();
    const parts = [testAsset('preset', 'preset:a'), testAsset('preset', 'preset:b')];
    const songAsset = testAsset('song', 'song:tram', ['{}'], parts.map(p => p.key));
    const signed = await first.queue.enqueue({ title: 'signed', projectKey: 'song:tram', assets: [...parts, songAsset] });
    await until(() => first.queue.job(signed.id)!.entries.every(e => e.signed), 'signatures');
    const unsigned = await first.queue.enqueue({ title: 'unsigned', projectKey: 'preset:c', assets: [testAsset('preset', 'preset:c')], start: false });
    await first.queue.flush();
    expect(first.relays.sends).toHaveLength(0);
    const persisted = memoryKV(Object.fromEntries(storage.data));
    first.queue.cancel(signed.id); // the old tab goes away

    const second = await harness({ storage: persisted, signer, deps: { loadFile: sha => songAsset.files.find(f => f.sha256 === sha)!.load() } });
    expect(second.queue.getState().jobs).toHaveLength(0);
    await second.queue.restore();
    await until(() => second.queue.job(signed.id)?.stage === 'published', 'resume');
    expect(second.prompts).toHaveLength(0);
    expect(second.relays.sends.map(s => s.event.id).sort()).toEqual(
      second.queue.job(signed.id)!.entries.flatMap(e => [e.signed!.id, e.signed!.id]).sort());
    expect(signer.signed.map(e => e.kind)).toEqual([24242, 33571, 33571, 33572]);
    expect(second.queue.job(unsigned.id)!.stage).toBe('needs-signature');
    await second.queue.restore();
    expect(second.queue.getState().jobs).toHaveLength(2);
  });
});

describe('upload permits', () => {
  it('renews an expired permit once, through the batch prompt, without unreviewed signatures', async () => {
    let pauseAfterApproval = () => {};
    const h = await harness({ deps: { prompt: req => { h.prompts.push(req); pauseAfterApproval(); return 'sign'; } } });
    pauseAfterApproval = () => { h.queue.pauseAll(); pauseAfterApproval = () => {}; };
    const samples = [testAsset('sample', 'sample:a', ['RIFF a']), testAsset('sample', 'sample:b', ['RIFF b'])];
    const job = await h.queue.enqueue({ title: 's', projectKey: 'k', assets: samples });
    await until(() => h.queue.job(job.id)!.entries.every(e => e.signed), 'signatures');
    h.clock.advance(11 * 60 * 1000);
    h.queue.resumeAll();
    await h.queue.settled(job.id);
    expect(h.queue.job(job.id)!.stage).toBe('published');
    expect(h.prompts).toHaveLength(2);
    expect(h.prompts[1]!.entries).toHaveLength(0);
    expect(h.prompts[1]!.permit!.hashes.sort()).toEqual(samples.map(s => s.files[0]!.sha256).sort());
    expect(h.signer.signed.filter(e => e.kind === 24242)).toHaveLength(2);
    expect(h.reviews).toBe(0);
  });

  it('splits more than 100 new files into several permits', async () => {
    const h = await harness({ servers: [SERVER_S] });
    const many = Array.from({ length: 101 }, (_, i) => testAsset('sample', 'sample:s' + i, ['RIFF ' + i]));
    const job = await h.queue.enqueue({ title: 'many', projectKey: 'k', assets: many });
    await h.queue.settled(job.id);
    expect(h.queue.job(job.id)!.stage).toBe('published');
    expect(h.signer.signed.filter(e => e.kind === 24242).map(e => e.tags.filter(t => t[0] === 'x').length)).toEqual([100, 1]);
  });

  it('after a reload, an expired permit waits for approval instead of prompting', async () => {
    const storage = memoryKV();
    const signer = fakeSigner();
    let pause = () => {};
    const first = await harness({ storage, signer, deps: { prompt: () => { pause(); return 'sign'; } } });
    pause = () => first.queue.pauseAll();
    const s = testAsset('sample', 'sample:a', ['RIFF a']);
    const job = await first.queue.enqueue({ title: 's', projectKey: 'k', assets: [s] });
    await until(() => first.queue.job(job.id)!.entries.every(e => e.signed), 'signatures');
    await first.queue.flush();
    const second = await harness({ storage: memoryKV(Object.fromEntries(storage.data)), signer, deps: { loadFile: () => s.files[0]!.load() } });
    second.clock.advance(11 * 60 * 1000);
    await second.queue.restore();
    await second.queue.settled(job.id);
    expect(second.queue.job(job.id)!.stage).toBe('needs-signature');
    expect(second.prompts).toHaveLength(0);
    await second.queue.start(job.id);
    expect(second.queue.job(job.id)!.stage).toBe('published');
  });
});
