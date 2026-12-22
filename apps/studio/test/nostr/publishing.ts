import { afterAll, afterEach, beforeAll, beforeEach, expect, vi } from 'vitest';
import { emptyProject, type Project } from '@wubl/engine';
import { Settings, Signing, type Review } from '@wubl/nostr';
import type { LibraryLists, ProjectSources } from '../../src/nostr/project-assets.ts';
import type { Publishing } from '../../src/nostr/publishing.svelte.ts';
import { memoryKV } from '../../src/nostr/store.ts';
import { memoryBlobs } from '../../src/nostr/trees.ts';
import { fakeBlossom, fakeRelays, fakeSigner, RELAY_A, SERVER_S, until } from './fakes.ts';

// Keep the real queue, ledger, signing reviews, event builders and song encryption. Replace the
// browser stores, account and network at their boundaries, with a fresh profile for each test.
export let publishing: Publishing;
export let host: ReturnType<typeof profile>;
let review: Review;
vi.mock('../../src/nostr/account.svelte.ts', () => ({
  get account() { return host.account; },
  nostrSocial: () => host.social(), nostrSigning: () => host.getSigning(), nostrSettings: async () => null,
  setReview: (callback: Review) => { review = callback; },
}));
vi.mock('../../src/library.ts', () => ({ openId: () => host.projectId }));
vi.mock('../../src/settings/instance.ts', () => ({ settings: { get: () => 'LicenseRef-All-Rights-Reserved' } }));
vi.mock('../../src/nostr/social-client.ts', () => ({ sessionBlossom: () => host.blossom.client }));
vi.mock('../../src/nostr/trees.ts', async original => ({
  ...await original<typeof import('../../src/nostr/trees.ts')>(), idbBlobs: () => host.blobs,
}));
vi.mock('../../src/nostr/project-assets.ts', async original => ({
  ...await original<typeof import('../../src/nostr/project-assets.ts')>(), idbNostrKV: () => host.store,
}));

export const library: LibraryLists = { modules: [], samples: [], presetKinds: ['keys', 'reverb'] };
export const local: ProjectSources = {
  loadModule: async () => null, getSample: async () => null, sampleInfo: async () => null,
  role: kind => kind === 'keys' ? 'instrument' : 'effect',
  userPresets(kind): Record<string, Record<string, number>> {
    if (kind === 'keys') return { WARM: { cutoff: 0.35 } };
    return kind === 'reverb' ? { HALL: { size: 0.5 } } : {};
  },
};

function profile() {
  const account: Pick<typeof import('../../src/nostr/account.svelte.ts').account,
    'pubkey' | 'readOnly' | 'desktop' | 'profile' | 'writeRelays' | 'servers' | 'listsSettled' | 'listsAnswered'> = {
    pubkey: null, readOnly: false, desktop: true, profile: { name: 'Tram' },
    writeRelays: [RELAY_A], servers: [SERVER_S], listsSettled: true, listsAnswered: [RELAY_A],
  };
  const base = emptyProject('Late tram');
  const project: Project = { ...base, tracks: base.tracks.map((t, i) => i ? t : { ...t, instrument: { id: 'a', kind: 'keys', params: {} } }) };
  const signer = fakeSigner();
  const signing = new Signing(new Settings(signer.pubkey), () => signer.account, (request, signal) => review(request, signal));
  const social = vi.fn<() => Promise<ReturnType<typeof fakeRelays> | null>>().mockImplementation(async () => host.relays);
  return {
    account, project, projectId: 'tram' as string | null, busy: false, store: memoryKV(), blobs: memoryBlobs(),
    signer, signing, social, relays: fakeRelays(), blossom: fakeBlossom(),
    getSigning: vi.fn<() => Promise<Signing | null>>().mockResolvedValue(signing),
    sources: vi.fn<() => Promise<ProjectSources>>().mockResolvedValue(local),
    lists: vi.fn<() => Promise<LibraryLists>>().mockResolvedValue(library),
  };
}

// The unit project loads .svelte.ts without the rune transform. Notify initPublishing's effects
// explicitly when an account or project changes, as the Svelte host would.
const effects = new Set<() => void>();
export function notify() { for (const effect of effects) effect(); }
export function identify(pubkey: string | null, readOnly = false) {
  Object.assign(host.account, { pubkey, readOnly });
  notify();
}

export function installPublishing({ studioSources = false } = {}) {
  let init: typeof import('../../src/nostr/publishing.svelte.ts').initPublishing;
  let dispose: () => void;
  beforeAll(async () => {
    const identity = (value: unknown) => value;
    const effect = (run: () => void) => { effects.add(run); run(); };
    vi.stubGlobal('$state', Object.assign(identity, { raw: identity }));
    vi.stubGlobal('$effect', Object.assign(effect, { root: (run: () => void) => { run(); return () => effects.clear(); } }));
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
    ({ publishing, initPublishing: init } = await import('../../src/nostr/publishing.svelte.ts'));
  });
  beforeEach(() => {
    host = profile();
    dispose = init({
      project: () => host.project, busy: () => host.busy, debounceMs: 1,
      ...(studioSources ? {} : { sources: host.sources, library: host.lists }),
    });
  });
  afterEach(() => {
    identify(null);
    dispose();
    publishing.closePublish();
    publishing.closeProgress();
    publishing.closeQueue();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  afterAll(() => vi.unstubAllGlobals());
}

export async function ready() {
  identify(host.signer.pubkey);
  await until(() => publishing.plan !== null || publishing.status === 'error', 'publishing session', 3000);
  expect(publishing.error).toBeNull();
  expect(publishing.status).toBe('ready');
}

export async function pending(keys?: ReadonlySet<string>) {
  const job = await publishing.publish(keys);
  if (!job) throw new Error(publishing.error ?? 'No job enqueued');
  await until(() => job.stage === 'failed' || (publishing.prompts.some(p => p.request.jobId === job.id)
    && publishing.queue.jobs.some(j => j.id === job.id && j.stage === 'needs-signature')), 'batch review');
  expect(job.stage, job.error).toBe('needs-signature');
  return job;
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
