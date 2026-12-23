import './nostr/no-network.ts';
import { getEventHash } from 'nostr-tools/pure';
import { expect, it, vi } from 'vitest';
import { fakeBlossom, fakeRelays, fakeSigner, harness, RELAY_A, SERVER_S, SERVER_T, testAsset, until } from './nostr/fakes.ts';

// Model a local signer that finishes without yielding to a browser task.
// Queue an actual timer during the first signature and charge 10 ms for it.
it.each(['playback', 'cancel', 'sign-out'])('lets %s run between signatures in one approved batch', async action => {
  const h = await harness({ deps: { busy: () => true } });
  const assets = ['one', 'two', 'three'].map(key => testAsset('preset', key));
  const job = await h.queue.enqueue({ title: 'Three parts', projectKey: 'song:test', assets, start: false });
  let elapsed = 0;
  let completed = -1;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => elapsed);
  const localSign = h.signer.account.signEvent;
  h.signer.account.signEvent = async template => {
    const event = await localSign(template);
    elapsed += 10;
    if (h.signer.signed.length === 1) setTimeout(() => {
      completed = h.signer.signed.length;
      if (action === 'cancel') h.queue.cancel(job.id);
      if (action === 'sign-out') h.queue.suspend();
    }, 0);
    return event;
  };
  try {
    await h.queue.start(job.id);
    expect(completed).toBe(1);
    expect(h.prompts).toHaveLength(1);
    expect(h.reviews).toBe(0);
    if (action === 'playback') {
      expect(job.stage).toBe('published');
      const reviewed = h.prompts[0]!.entries.map(({ template }) =>
        getEventHash({ ...template, tags: template.tags.map(t => [...t]) }));
      expect(h.signer.signed.map(e => e.id)).toEqual(reviewed);
    } else {
      expect(h.signer.signed).toHaveLength(1);
      expect(h.relays.sends).toEqual([]);
      expect(job.stage).toBe(action === 'cancel' ? 'cancelled' : 'needs-signature');
      expect(job.entries.filter(e => e.signed)).toHaveLength(action === 'cancel' ? 0 : 1);
    }
  } finally { clock.mockRestore(); }
});

it('keeps a simultaneous SIGN ALL approval private to that job, even for an identical preset', async () => {
  const signer = fakeSigner();
  const sign = signer.account.signEvent;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  // Hold the first job at the upload permit. Its approved preset is still waiting for a signature.
  const signing = vi.spyOn(signer.account, 'signEvent').mockImplementationOnce(async event => {
    await gate;
    return sign(event);
  });
  const { queue, relays, blossom } = await harness({
    signer, deps: { prompt: request => request.title === 'all' ? 'sign' : 'one-by-one' },
  });
  const preset = testAsset('preset', 'preset:keys:WARM');
  const song = testAsset('song', 'song:tram', ['{"bpm":124}'], [preset.key]);
  const first = await queue.enqueue({ title: 'all', projectKey: song.key, assets: [preset, song] });
  try {
    await until(() => signing.mock.calls.length === 1, 'upload permit');
    expect(signing.mock.calls[0]![0].kind).toBe(24242);
    const other = await queue.enqueue({ title: 'individual', projectKey: song.key, assets: [preset] });
    await queue.settled(other.id);
    expect(other.entries[0]!.template).toEqual(first.entries[0]!.template);
    // The harness declines a per-event review. It must not reach the signer or disturb the other job.
    expect(other).toMatchObject({ stage: 'needs-signature', error: 'Request declined' });
    expect(signing).toHaveBeenCalledTimes(1);
    expect(relays.sends).toEqual([]);
    expect(blossom.requests).toEqual([]);
  } finally {
    release();
    await queue.settled(first.id);
    signing.mockRestore();
  }
  expect(first.stage).toBe('published');
  expect(signer.signed.map(e => e.kind)).toEqual([24242, 33571, 33572]);
});

it('waits for destinations before consent, then reuses that signature when the relay transport recovers', async () => {
  const targets = vi.fn(async () => ({ relays: [RELAY_A], servers: [SERVER_S] }));
  targets.mockRejectedValueOnce(new Error('Account lookup unavailable'));
  const relays = fakeRelays();
  let connected = false;
  const h = await harness({ deps: {
    targets, publish: (e, urls) => connected ? relays.publish(e, urls) : Promise.reject(new Error('Relay worker closed')),
  } });
  const preset = testAsset('preset', 'preset:keys:WARM');
  const job = await h.queue.enqueue({ title: 'Warm', projectKey: preset.key, assets: [preset] });
  await h.queue.settled(job.id);
  expect(job).toMatchObject({ stage: 'failed', error: 'Account lookup unavailable' });
  expect(h.prompts).toEqual([]);
  expect(h.signer.signed).toEqual([]);
  await h.queue.retry(job.id);
  expect(job.stage).toBe('failed');
  expect(job.entries[0]!.relays[RELAY_A]?.message).toBe('Relay worker closed');
  connected = true;
  await h.queue.retry(job.id);
  expect(job.stage).toBe('published');
  expect(h.prompts).toHaveLength(1);
  expect(h.signer.signed).toHaveLength(1);
  expect(relays.sends[0]!.event.id).toBe(h.signer.signed[0]!.id);
});

it('keeps a deferred job unsigned when saving the local queue fails, then persists its completion', async () => {
  const h = await harness({ decision: 'later' });
  vi.spyOn(h.storage, 'set').mockRejectedValueOnce(new DOMException('Storage full', 'QuotaExceededError'));
  const preset = testAsset('preset', 'preset:keys:WARM');
  const job = await h.queue.enqueue({ title: 'Warm', projectKey: preset.key, assets: [preset] });
  await h.queue.settled(job.id);
  await h.queue.flush();
  expect(job.stage).toBe('needs-signature');
  expect(h.signer.signed).toEqual([]);
  expect(h.relays.sends).toEqual([]);
  h.setDecision('sign');
  await h.queue.start(job.id);
  await h.queue.flush();
  expect(job.stage).toBe('published');
  expect(h.signer.signed).toHaveLength(1);
  expect(await h.storage.get(h.queue.storageKey)).toEqual([]);
});

it('keeps accepted fallback uploads when the account server list arrives during a retry', async () => {
  let settled = false;
  const blossom = fakeBlossom({
    refuse: server => server === SERVER_T && !settled ? { status: 403, reason: 'Quota full' } : undefined,
  });
  const h = await harness({ blossom, deps: {
    targets: () => settled ? { relays: [RELAY_A], servers: [SERVER_T] }
      : { relays: [RELAY_A], servers: [SERVER_S, SERVER_T], fallback: { servers: 'timeout' } },
  } });
  const sample = testAsset('sample', 'sample:kick', ['RIFF-kick']);
  const job = await h.queue.enqueue({ title: 'Kick', projectKey: sample.key, assets: [sample] });
  await h.queue.settled(job.id);
  expect(job.stage).toBe('partial');
  expect(blossom.puts.map(p => p.server)).toEqual([SERVER_S]);
  settled = true;
  await h.queue.retry(job.id);
  expect(job.stage).toBe('published');
  expect(job.servers).toEqual([SERVER_T]);
  expect(job.files[0]!.servers[SERVER_S]?.status).toBe('uploaded');
  expect(blossom.puts.map(p => p.server)).toEqual([SERVER_S, SERVER_T]);
  expect(h.prompts).toHaveLength(1);
  expect(h.signer.signed.map(e => e.kind)).toEqual([24242, 33575]);
});
