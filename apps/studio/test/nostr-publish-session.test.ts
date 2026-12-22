import './nostr/no-network.ts';
import { describe, expect, it, vi } from 'vitest';
import type { Signing } from '@wubl/nostr';
import { newAudioClip } from '../src/audio-clips.ts';
import { hex } from '../src/nostr/assets.ts';
import { assetKey, unlistedKey } from '../src/nostr/ledger.ts';
import type { LibraryLists, ProjectSources } from '../src/nostr/project-assets.ts';
import { mixKey } from '../src/nostr/release-keys.ts';
import { parseLink } from '../src/nostr/trees.ts';
import { fakeBlossom, fakeRelays, fakeSigner, RELAY_A, RELAY_B, SERVER_S, until } from './nostr/fakes.ts';
import { deferred, host, identify, installPublishing, library, local, notify, pending, publishing, ready } from './nostr/publishing.ts';

installPublishing();
const preset = assetKey.preset('keys', 'WARM');
const hall = assetKey.preset('reverb', 'HALL');
const parts = new Set([preset]);
const song = assetKey.song('tram');

function expireUploadPermit() {
  const permit = publishing.progressJob!.permits[0]!;
  const expires = Number(permit.tags.find(tag => tag[0] === 'expiration')![1]);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime((expires + 1) * 1000);
}

it.each(['client', 'ledger', 'signer', 'queue'])('stays signed out when the old %s lookup finishes', async step => {
  const started = deferred<void>();
  const finish = deferred<void>();
  const hold = async () => { started.resolve(); await finish.promise; };
  if (step === 'client') {
    host.social.mockImplementationOnce(async () => { await hold(); throw new Error('Session closed'); });
  } else if (step === 'signer') {
    host.getSigning.mockImplementationOnce(async () => { await hold(); return null; });
  } else {
    const read = host.store.get;
    vi.spyOn(host.store, 'get').mockImplementation(async key => {
      if (key === 'nostr-' + step + ':' + host.signer.pubkey) await hold();
      return read(key);
    });
  }
  identify(host.signer.pubkey);
  await started.promise;
  identify(null);
  finish.resolve();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(publishing.status).toBe('off');
  expect(publishing.owner).toBeNull();
  expect(publishing.error).toBeNull();
  expect(host.sources).not.toHaveBeenCalled();
  expect(host.signer.signed).toEqual([]);
});

describe('Publishing session and local drafts', () => {
  it('keeps read-only accounts offline, reports a missing client, and can restart', async () => {
    identify(host.signer.pubkey, true);
    expect(publishing.status).toBe('off');
    expect(publishing.selectable).toEqual([]);
    expect(publishing.rate).toBe(0);
    expect(await publishing.dryRun()).toBeNull();
    expect(await publishing.loadMine()).toBeNull();
    expect(await publishing.publish()).toBeNull();
    expect(host.social).not.toHaveBeenCalled();
    host.social.mockResolvedValueOnce(null);
    identify(host.signer.pubkey);
    await until(() => publishing.status === 'error', 'sign-in failure');
    expect(publishing.error).toBe('No nostr client');
    identify(null);
    await ready();
    expect(publishing.owner).toBe(host.signer.pubkey);
    expect(publishing.projectState('tram')).toBe('draft');
    expect(publishing.moduleState('keys')).toBe('built-in');
    expect(publishing.fileName('songs/project.json')).toBe('project.json');
  });

  it('discards late startup and library results after sign-out', async () => {
    const client = deferred<typeof host.relays | null>();
    host.social.mockReturnValueOnce(client.promise);
    identify(fakeSigner().pubkey);
    expect(publishing.status).toBe('starting');
    identify(null);
    await ready();
    client.resolve(null);
    const pendingLists = deferred<LibraryLists>();
    host.lists.mockReturnValueOnce(pendingLists.promise);
    const loading = publishing.loadMine();
    await until(() => host.lists.mock.calls.length === 1, 'library lookup');
    expect(publishing.owner).toBe(host.signer.pubkey);
    expect(publishing.error).toBeNull();
    identify(null);
    pendingLists.resolve(library);
    expect(await loading).toBeNull();
    expect(publishing.loadingMine).toBe(false);
    expect(publishing.minePlan).toBeNull();
    expect(publishing.plan).toBeNull();
  });

  it('clears stale previews as soon as the project changes and ignores the earlier lookup', async () => {
    await ready();
    expect((await publishing.dryRun(parts))?.events.map(e => e.key)).toEqual([preset]);
    const slow = deferred<ProjectSources>();
    host.sources.mockReturnValueOnce(slow.promise);
    const stale = publishing.refresh();
    host.projectId = 'last-train';
    publishing.openPublish();
    expect(publishing.publishOpen).toBe(true);
    expect(publishing.dry).toBeNull();
    expect(publishing.plan).toBeNull();
    await until(() => !!publishing.plan, 'new song');
    slow.resolve(local);
    expect(await stale).toBeNull();
    expect(publishing.plan?.song?.key).toBe(assetKey.song('last-train'));
    host.projectId = 'night-bus';
    notify();
    notify();
    await until(() => publishing.plan?.song?.key === assetKey.song('night-bus'), 'debounced edit');
    expect(host.signer.signed).toEqual([]);
  });

  it('surfaces local read and mix render errors without starting a batch', async () => {
    await ready();
    host.sources.mockRejectedValueOnce(new Error('Cannot read the sample store'));
    expect(await publishing.publish()).toBeNull();
    expect(publishing.error).toBe('Cannot read the sample store');
    expect(publishing.planning).toBe(false);
    host.lists.mockRejectedValueOnce(new Error('Cannot load the preset index'));
    expect(await publishing.loadMine()).toBeNull();
    expect(publishing.error).toBe('Cannot load the preset index');
    expect(publishing.loadingMine).toBe(false);
    const { releaseAudio } = await import('../src/nostr/release-audio.svelte.ts');
    const disconnect = releaseAudio.connect({
      project: () => host.project, stemSources: () => [],
      render: async () => { throw new Error('Offline render failed'); },
    });
    try {
      expect(await publishing.publish()).toBeNull();
      expect(publishing.error).toBe('Offline render failed');
      expect(releaseAudio.progress).toBeNull();
      expect(publishing.preparing).toBe(false);
      expect(publishing.queue.jobs).toEqual([]);
      expect(host.signer.signed).toEqual([]);
      expect(host.blossom.requests).toEqual([]);
    } finally { disconnect(); }
  });

  it('updates the mix preview after release choices without rendering or sending it', async () => {
    host.account.profile = {};
    await ready();
    const { releaseAudio } = await import('../src/nostr/release-audio.svelte.ts');
    const render = vi.fn(async () => { throw new Error('Dry runs cannot render'); });
    const disconnect = releaseAudio.connect({ project: () => host.project, stemSources: () => [], render });
    try {
      releaseAudio.set({ mix: true });
      const dry = await publishing.dryRun(new Set([mixKey('tram')]));
      expect(dry?.events).toHaveLength(2);
      expect(dry?.events[0]?.template.tags).toContainEqual(['url', expect.stringContaining(SERVER_S)]);
      releaseAudio.set({ mix: false });
      expect(publishing.dry).toBeNull();
      expect(publishing.selectable.some(i => i.kind === 'mix')).toBe(false);
      expect(render).not.toHaveBeenCalled();
      expect(host.signer.signed).toEqual([]);
      expect(host.blossom.requests).toEqual([]);
      identify(null);
    } finally { releaseAudio.set({ mix: true }); disconnect(); }
    expect(publishing.plan).toBeNull();
  });

  it('keeps unlisted songs out of the library scope and signs only selected drafts', async () => {
    await ready();
    publishing.setScope('mine');
    await until(() => !publishing.loadingMine, 'drafts');
    expect(publishing.selectable.map(i => i.key).sort()).toEqual([preset, hall, song].sort());
    publishing.setVisibility('unlisted');
    publishing.openPublish();
    await until(() => !publishing.loadingMine, 'unlisted drafts');
    expect(publishing.selectable.map(i => i.key).sort()).toEqual([preset, hall].sort());
    const onlyHall = new Set([hall]);
    const preview = await publishing.dryRun(onlyHall);
    expect(preview?.events.map(e => e.key)).toEqual([hall]);
    expect(preview?.targets).toEqual({ relays: [RELAY_A], servers: [SERVER_S] });
    expect(host.signer.signed).toEqual([]);
    const { id } = await pending(onlyHall);
    const run = publishing.sign(id);
    await publishing.decide('sign');
    await run;
    expect(publishing.presetState('reverb', 'HALL')).toBe('published');
    expect((await publishing.loadMine())?.items.map(i => i.key)).toEqual([preset]);
    publishing.setScope('song');
    expect(publishing.selectable.map(i => i.key)).toEqual([unlistedKey(song)]);
    expect(await publishing.publish(onlyHall)).toBeNull();
    expect(host.relays.sends).toHaveLength(1);
    expect(host.blossom.requests).toEqual([]);
  });
});

describe('Batch consent, interruption and recovery', () => {
  it('keeps the head prompt while locked, defers without signing, then retries only the refused relay', async () => {
    host.account.writeRelays.push(RELAY_B);
    host.getSigning.mockResolvedValueOnce(null);
    host.relays = fakeRelays((_event, relay) => relay === RELAY_B ? { ok: false, message: 'blocked: write policy' } : { ok: true });
    await ready();
    host.busy = true;
    const { id } = await pending(parts);
    expect(publishing.busy).toBe(true);
    expect(publishing.lanes.waitingForYou).toBe(1);
    expect(publishing.chip).toMatchObject({ active: true, signing: 1 });
    const head = publishing.pending;
    host.getSigning.mockResolvedValueOnce(null);
    expect(await publishing.decide('sign')).toBe(false);
    expect(publishing.needsUnlock).toBe(true);
    expect(publishing.batch).toBe(head);
    const deferredRun = publishing.sign(id);
    expect(await publishing.decide('later')).toBe(true);
    await deferredRun;
    expect(await publishing.decide('sign')).toBe(false);
    expect(publishing.presetState('keys', 'WARM')).toBe('needs-signature');
    expect(host.signer.signed).toEqual([]);
    host.busy = false;
    const run = publishing.sign(id);
    await until(() => !!publishing.batch, 'deferred signature');
    expect(await publishing.decide('sign')).toBe(true);
    await run;
    expect(publishing.needsUnlock).toBe(false);
    expect(publishing.progressJob?.stage).toBe('partial');
    expect(publishing.matrix(id)?.failed).toBe(1);
    await publishing.retry(id);
    expect(host.signer.signed).toHaveLength(1);
    expect(host.relays.sends.filter(s => s.relay === RELAY_A)).toHaveLength(1);
    expect(host.relays.sends.filter(s => s.relay === RELAY_B)).toHaveLength(2);
    await publishing.ignore(id);
    expect(publishing.ledger[preset]?.ignored).toEqual([RELAY_B]);
    expect(publishing.presetState('keys', 'WARM')).toBe('published');
    publishing.remove(id);
    expect(publishing.progressJobId).toBeNull();
    expect(publishing.matrix(id)).toBeNull();
  });

  it('cancels just one waiting batch and clears the remaining one on sign-out', async () => {
    await ready();
    const first = await pending(new Set([song]));
    publishing.closeProgress();
    expect(publishing.progressJob).toBeNull();
    publishing.openQueue();
    expect(publishing.queueOpen).toBe(true);
    const next = await pending(parts);
    expect(publishing.pending?.request.jobId).toBe(first.id);
    const firstRun = publishing.sign(first.id);
    const key = deferred<Signing>();
    host.getSigning.mockReturnValueOnce(key.promise);
    const deciding = publishing.decide('sign', { oneByOne: true, skipUploads: true });
    publishing.cancel(first.id);
    key.resolve(host.signing);
    expect(await deciding).toBe(false);
    expect(publishing.skipUploadReview).toBe(false);
    await firstRun;
    expect(publishing.pending?.request.jobId).toBe(next.id);
    expect(publishing.lanes.finished.map(j => j.id)).toEqual([first.id]);
    publishing.toggleQueue();
    expect(publishing.queueOpen).toBe(false);
    const otherRun = publishing.sign(next.id);
    identify(null);
    await otherRun;
    expect(publishing.pending).toBeNull();
    expect(publishing.queue.jobs).toEqual([]);
    expect(host.signer.signed).toEqual([]);
    await ready();
    expect(publishing.queue.jobs.map(j => j.id)).toEqual([next.id]);
    expect(publishing.progressJob).toMatchObject({ stage: 'needs-signature', pausedBy: 'sign-out' });
    expect(publishing.batch).toBeNull();
    expect(host.blossom.requests).toEqual([]);
  });

  it('reviews the first event before signing, resends the same request and aborts it on Stop', async () => {
    await ready();
    const { id } = await pending(parts);
    const template = publishing.batch!.request.entries[0]!.template;
    await publishing.decide('sign', { oneByOne: true });
    await until(() => !!publishing.review || publishing.progressJob?.stage === 'published', 'first individual review');
    expect({
      review: !!publishing.review, signed: host.signer.signed.map(e => e.kind), relayed: host.relays.sends.map(s => s.event.kind),
    }).toEqual({ review: true, signed: [], relayed: [] });
    const first = publishing.review;
    expect(first?.request.event).toEqual(template);
    const run = publishing.sign(id);
    expect(publishing.resend(id)).toBe(true);
    await until(() => !!publishing.review && publishing.review !== first, 'replacement review');
    expect(publishing.review?.request.event).toEqual(template);
    publishing.cancel(id);
    await run;
    expect(publishing.resend(id)).toBe(false);
    expect(publishing.review).toBeNull();
    expect(publishing.progressJob?.stage).toBe('cancelled');
    expect(host.signer.signed).toEqual([]);
    expect(host.relays.sends).toEqual([]);
  });

  it.each([false, true])('reviews the song even when upload consent is %s, then honors a batch retry', async skipUploads => {
    await ready();
    const { id } = await pending(new Set([song]));
    const template = publishing.batch!.request.entries[0]!.template;
    const run = publishing.sign(id);
    await publishing.decide('sign', { oneByOne: true, skipUploads });
    if (!skipUploads) {
      await until(() => !!publishing.review?.upload, 'permit review');
      expect(host.signer.signed).toEqual([]);
      publishing.answer(true);
    }
    await until(() => publishing.review?.upload === false, 'song review');
    expect(publishing.review?.request.event).toEqual(template);
    expect(host.signer.signed.map(e => e.kind)).toEqual([24242]);
    publishing.answer(false);
    await run;
    expect(publishing.progressJob?.stage).toBe('needs-signature');
    expect(host.blossom.requests).toEqual([]);
    expect(host.relays.sends).toEqual([]);
    const retry = publishing.sign(id);
    await until(() => !!publishing.batch, 'batch retry');
    await publishing.decide('sign');
    await retry;
    expect(publishing.review).toBeNull();
    expect(host.signer.signed.map(e => e.kind)).toEqual([24242, template.kind]);
    expect(host.relays.sends).toHaveLength(1);
  });

  it('remembers upload consent only until sign-out, and declines outstanding reviews', async () => {
    await ready();
    const permit = () => host.signing.uploadPermit(['f'.repeat(64)], { server: ['blossom-s.test'] });
    const first = permit();
    expect(publishing.review?.upload).toBe(true);
    publishing.answer(true, { skipUploads: true });
    await expect(first).resolves.toMatchObject({ kind: 24242 });
    await expect(permit()).resolves.toMatchObject({ kind: 24242 });
    expect(publishing.review).toBeNull();
    identify(null);
    await ready();
    expect(publishing.skipUploadReview).toBe(false);
    const outstanding = permit();
    expect(publishing.review?.upload).toBe(true);
    notify();
    identify(null);
    await expect(outstanding).rejects.toThrow('Request declined');
    await expect(permit()).rejects.toThrow('Request declined');
    expect(publishing.review).toBeNull();
    expect(host.signer.signed).toHaveLength(2);
    expect(host.relays.sends).toEqual([]);
  });
});

describe('Uploads and staged files', () => {
  it('holds a signed song when the user defers a permit renewal after a long pause', async () => {
    await ready();
    const { id } = await pending(new Set([song]));
    publishing.pause(id);
    const run = publishing.sign(id);
    await publishing.decide('sign', { skipUploads: false });
    await until(() => !!publishing.progressJob?.entries[0]?.signed, 'signed song');
    expireUploadPermit();
    publishing.resume(id);
    await until(() => !!publishing.batch, 'renewal');
    expect(publishing.batch?.request.entries).toEqual([]);
    expect(publishing.batch?.request.permit?.hashes).toHaveLength(1);
    await publishing.decide('later');
    await run;
    expect(publishing.progressJob?.stage).toBe('failed');
    expect(host.blossom.puts).toEqual([]);
    expect(host.relays.sends).toEqual([]);
    expect(host.signer.signed.filter(e => e.kind === 24242)).toHaveLength(1);
  });

  it('recovers from a full staging store without leaving an unlisted job behind', async () => {
    await ready();
    publishing.setVisibility('unlisted');
    vi.spyOn(host.blobs, 'put').mockRejectedValueOnce(new DOMException('Storage is full', 'QuotaExceededError'));
    expect(await publishing.publish()).toBeNull();
    expect(publishing.error).toContain('Storage is full');
    expect(publishing.preparing).toBe(false);
    expect(publishing.queue.jobs).toEqual([]);
    expect(publishing.prompts).toEqual([]);
    const { id } = await pending();
    expect(publishing.error).toBeNull();
    const run = publishing.sign(id);
    await publishing.decide('cancel');
    await run;
    await until(() => !host.blobs.data.size, 'discarding cancelled parts');
    expect(host.signer.signed).toEqual([]);
    expect(host.blossom.requests).toEqual([]);
  });

  it('renews an expired permit on retry without authorizing the sample again', async () => {
    const pcm = new Float32Array(960);
    const hash = hex(new Uint8Array(pcm.buffer));
    const sample = 'sha256:' + hash;
    const clip = newAudioClip('kick', { sample, start: 0, frames: 480, gain: 1, bpm: 120 }, 120, { id: 'hit' });
    host.project = { ...host.project, tracks: host.project.tracks.map((t, i) => i ? t : { ...t, slots: [clip, ...t.slots.slice(1)] }) };
    host.sources.mockResolvedValue({ ...local, getSample: async () => pcm, sampleInfo: async () => ({ name: 'kick' }) });
    host.blossom = fakeBlossom({ refuse: (_server, _sha, n) => n === 1 ? { status: 403, reason: 'Quota full' } : undefined });
    await ready();
    expect(publishing.fileName('samples/' + hash + '.wav')).toBe('kick.wav');
    const { id } = await pending(new Set([assetKey.sample(sample)]));
    const first = publishing.sign(id);
    await publishing.decide('sign', { skipUploads: true });
    await first;
    expect(publishing.progressJob?.stage).toBe('failed');
    expect(publishing.sampleState(sample)).toBe('failed');
    expireUploadPermit();
    await publishing.retry(id);
    expect(publishing.progressJob?.stage).toBe('published');
    expect(publishing.sampleState(sample)).toBe('published');
    expect(host.signer.signed.filter(e => e.kind === 24242)).toHaveLength(2);
    expect(new Set(host.relays.sends.map(s => s.event.id))).toEqual(new Set(host.signer.signed.filter(e => e.kind !== 24242).map(e => e.id)));
    expect(host.signer.signed.filter(e => e.kind !== 24242)).toHaveLength(1);
    expect(publishing.batch).toBeNull();
  });

  it('aborts an in-flight upload on Stop and discards all signed material for the cancelled job', async () => {
    host.blossom = fakeBlossom({ hang: (_server, method) => method === 'PUT' });
    await ready();
    const { id } = await pending(new Set([song]));
    const run = publishing.sign(id);
    publishing.pauseAll();
    await publishing.decide('sign');
    await until(() => publishing.progressJob?.stage === 'signing', 'signed, pending resume');
    expect(host.blossom.requests).toEqual([]);
    publishing.resumeAll();
    const upload = () => host.blossom.requests.find(r => r.init?.method === 'PUT');
    await until(() => !!upload(), 'in-flight upload');
    publishing.cancel(id);
    await run;
    expect(upload()?.init?.signal?.aborted).toBe(true);
    expect(publishing.progressJob).toMatchObject({ stage: 'cancelled', permits: [] });
    expect(publishing.progressJob?.entries.every(e => !e.signed)).toBe(true);
    expect(publishing.rate).toBe(0);
    expect(publishing.rateText).toBe('');
    expect(host.relays.sends).toEqual([]);
    expect(publishing.ledger[song]).toBeUndefined();
  });

  it('restores encrypted parts for their owner, exposing the link only once a relay has the song', async () => {
    await ready();
    publishing.setVisibility('unlisted');
    const preview = await publishing.dryRun();
    expect(preview?.events).toHaveLength(1);
    expect(host.blobs.data.size).toBe(0);
    const { id } = await pending();
    expect(publishing.linkOf('tram')).toBeNull();
    expect(host.blobs.data.size).toBeGreaterThan(0);
    publishing.pause(id);
    const run = publishing.sign(id);
    await publishing.decide('sign', { skipUploads: true });
    await until(() => !!publishing.progressJob?.entries.every(e => !!e.signed), 'signed song');
    expect(host.blossom.requests).toEqual([]);
    const signatures = host.signer.signed.length;
    identify(null);
    await run;
    await ready();
    publishing.openProgress(id);
    expect(publishing.progressJob?.paused).toBe(true);
    publishing.resume(id);
    await until(() => publishing.progressJob?.stage === 'published', 'restored song');
    expect(host.signer.signed).toHaveLength(signatures);
    expect(host.blossom.puts.length).toBeGreaterThan(0);
    expect(publishing.isUnlisted('tram')).toBe(true);
    const link = publishing.linkOf('tram')!;
    expect(link).toMatch(/^https:\/\/wubl\.one\/app\/#unlisted=/);
    const decoded = parseLink(link);
    expect(decoded).toMatchObject({ pubkey: host.signer.pubkey, relays: [RELAY_A] });
    expect(host.relays.sends).toHaveLength(1);
    expect(JSON.stringify(host.signer.signed)).not.toContain(decoded.key);
    expect(JSON.stringify(host.relays.sends)).not.toContain(decoded.key);
    expect(JSON.stringify(host.blossom.puts)).not.toContain(decoded.key);
    expect(host.relays.sends[0]!.event.tags).not.toEqual(preview?.events[0]?.template.tags);
    await until(() => !host.blobs.data.size, 'discarding finished staged parts');
    publishing.setVisibility('public');
    expect(publishing.plan?.song?.key).toBe(song);
    expect(publishing.projectState('tram')).toBe('draft');
    identify(null);
    expect(publishing.linkOf('tram')).toBeNull();
    await ready();
    expect(publishing.visibility).toBe('unlisted');
    expect(publishing.linkOf('tram')).toBe(link);
    host.account.desktop = false;
    vi.stubGlobal('location', new URL('https://studio.test/music/?project=tram'));
    expect(publishing.linkOf('tram')).toBe('https://studio.test/music/' + new URL(link).hash);
  });
});
