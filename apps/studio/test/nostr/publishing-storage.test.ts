import './no-network.ts';
import { afterEach, expect, it, vi } from 'vitest';
import { encodeWav } from '@wubl/engine';
import { idbNostrKV } from '../../src/nostr/project-assets.ts';
import { rememberedRole, rememberRole } from '../../src/nostr/roles.ts';
import { phaseOf } from '../../src/nostr/states.ts';
import { memoryKV, realClock } from '../../src/nostr/store.ts';
import { harness, testAsset } from './fakes.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('cancels the publish retry delay before or during a wait without keeping a timer alive', async () => {
  vi.useFakeTimers();
  const stopped = new AbortController();
  const waiting = realClock.sleep(500, stopped.signal);
  expect(vi.getTimerCount()).toBe(1);
  stopped.abort(new Error('signed out'));
  await expect(waiting).rejects.toBe(stopped.signal.reason);
  await expect(realClock.sleep(500, stopped.signal)).rejects.toBe(stopped.signal.reason);
  expect(vi.getTimerCount()).toBe(0);
  const resumed = realClock.sleep(500);
  await vi.advanceTimersByTimeAsync(500);
  await expect(resumed).resolves.toBeUndefined();
});

it('shows only held queue entries as pending and clears the badge on cancellation', async () => {
  const { queue } = await harness({ servers: [] });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const asset = testAsset('preset', 'preset:keys');
  queue.pauseAll();
  const job = await queue.enqueue({ title: 'Keys', projectKey: 'keys', assets: [asset] });
  await vi.runOnlyPendingTimersAsync();
  expect(phaseOf(queue.getState(), asset.key)).toBe('queued');
  expect(phaseOf(queue.getState(), 'preset:pad')).toBeUndefined();
  queue.cancel(job.id);
  await queue.settled(job.id);
  expect(phaseOf(queue.getState(), asset.key)).toBeUndefined();
});

// Simulate the asynchronous requests used by the queue's one IndexedDB object store.
function browserStorage() {
  const data = new Map<string, unknown>();
  function request(result: unknown) {
    const req: { result: unknown; onsuccess?: () => void } = { result };
    queueMicrotask(() => req.onsuccess?.());
    return req;
  }
  const store = {
    get: (key: string) => request(structuredClone(data.get(key))),
    put: (value: unknown, key: string) => { data.set(key, value); return request(key); },
    delete: (key: string) => { data.delete(key); return request(undefined); },
  };
  vi.stubGlobal('indexedDB', { open: () => request({ transaction: () => ({ objectStore: () => store }) }) });
  return idbNostrKV();
}

it.each(['browser', 'memory'])('deletes only the chosen queue snapshot from %s storage', async where => {
  const kv = where === 'browser' ? browserStorage() : memoryKV();
  const entry = { jobs: ['pending'] };
  await kv.set('queue', entry);
  await kv.set('ledger', entry);
  entry.jobs.length = 0;
  expect(await kv.get('queue')).toEqual({ jobs: ['pending'] });
  await kv.delete('queue');
  expect(await kv.get('queue')).toBeUndefined();
  expect(await kv.get('ledger')).toEqual({ jobs: ['pending'] });
});

function damagedPreferences() {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? '{malformed',
    setItem: (key: string, value: string) => storage.set(key, value),
  });
}

it('rebuilds corrupt role preferences from a module hello', () => {
  damagedPreferences();
  expect(rememberedRole('poly')).toBeUndefined();
  rememberRole('poly', 'instrument');
  expect(rememberedRole('poly')).toBe('instrument');
});

it('recovers unreadable preferences and restores MP3 when the only attached master is removed', async () => {
  damagedPreferences();
  const state = (x: unknown) => x;
  vi.stubGlobal('$state', Object.assign(state, { raw: state }));
  const warn = vi.spyOn(console, 'warn').mockReturnValue(undefined);
  const { releaseAudio } = await import('../../src/nostr/release-audio.svelte.ts');
  releaseAudio.open('piano');
  expect(warn).toHaveBeenCalledOnce();
  expect(releaseAudio.render).toEqual(['audio/mpeg']);
  const wav = encodeWav(Float32Array.of(0.25, 0.125), 48000);
  await releaseAudio.attach(new File([wav], 'outside.wav', { type: 'audio/wav' }));
  releaseAudio.set({ mp3: false, wav: false });
  expect(releaseAudio.render).toEqual([]);
  releaseAudio.detach(releaseAudio.attached[0]!.sha256);
  expect(releaseAudio.attached).toHaveLength(0);
  expect(releaseAudio.render).toEqual(['audio/mpeg']);
});
