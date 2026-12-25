import './no-network.ts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { encodeWav, SAMPLE_RATE } from '@wubl/engine';
import { file, hash, item, kinds, parseEvent } from '@wubl/nostr';
import type { FeedItem } from '../../src/nostr/feed-items.ts';
import { projectRows } from '../../src/nostr/profile-projects.ts';
import type { SocialSession } from '../../src/nostr/social-client.ts';
import { getSample, resetSampleMemory } from '../../src/samples.ts';
import { song } from '../agent-session.ts';
import { now, person } from './discover-fakes.ts';

const author = person('keys');
const coordinate = kinds.song + ':' + author.pk + ':intro';
const account: { pubkey: string | null } = { pubkey: author.pk };
const openProject = vi.fn(), closeProfile = vi.fn();
let session: ReturnType<typeof connection>;
vi.mock('../../src/nostr/account.svelte.ts', () => ({
  account, nostrSocial: async () => session, waveformSource: () => 'auto',
}));
vi.mock('../../src/nostr/social-client.ts', () => ({ openSocial: async () => session }));
vi.mock('../../src/nostr/person.svelte.ts', () => ({ closeProfile: () => closeProfile() }));
vi.mock('../../src/nostr/publishing.svelte.ts', () => ({
  publishing: { ledger: { 'song:local': { coordinate, publishedAt: now } } },
}));
vi.mock('../../src/library.ts', () => ({
  library: { list: async () => [{ id: 'local' }] }, openId: () => 'current',
  openProject: (...args: unknown[]) => openProject(...args),
}));

function connection() {
  return {
    feed: vi.fn<SocialSession['feed']>().mockResolvedValue(),
    feedTarget: vi.fn<SocialSession['feedTarget']>(),
    closeFeed: vi.fn().mockResolvedValue(undefined),
    discover: vi.fn<SocialSession['discover']>().mockResolvedValue(),
    detail: vi.fn().mockResolvedValue(undefined),
    kind: vi.fn().mockResolvedValue(undefined),
    closeDiscover: vi.fn().mockResolvedValue(undefined),
    close: vi.fn(),
    open: vi.fn<SocialSession['open']>(),
    openUnlisted: vi.fn<SocialSession['openUnlisted']>(),
    entry: vi.fn<SocialSession['entry']>(),
    files: vi.fn<SocialSession['files']>(),
    audio: vi.fn<SocialSession['audio']>(),
    feedAudio: vi.fn<SocialSession['feedAudio']>(),
  };
}

function card(kind: number, type: FeedItem['type'], key = 'item'): FeedItem {
  return { kind, type, key, pubkey: author.pk, author: author.name, title: 'Intro', createdAt: now, revision: 'r1',
    target: key, play: { key, kind, revision: 'r1' }, meta: [], lightning: false };
}

beforeEach(() => {
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  session = connection();
  account.pubkey = author.pk;
});
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); resetSampleMemory(); });

it('drops anonymous discovery rows when signing in and ignores a late reply from that session', async () => {
  const { DiscoverModel } = await import('../../src/nostr/discover.svelte.ts');
  account.pubkey = null;
  const model = new DiscoverModel();
  await model.connect();
  const previous = session;
  const [ask, reply] = previous.discover.mock.calls[0]!;
  expect(ask.source).toBe('global');
  const row = { ...card(kinds.module, 'modules'), group: 'modules' as const, slot: 1, score: 0, subtitle: '', source: '',
    trust: { kind: 'unknown' as const, text: 'UNKNOWN', n: 0 } };
  const patch = { ...model.view, order: Int32Array.of(1), put: [row] };
  reply(patch);
  expect(model.row?.key).toBe(row.key);
  account.pubkey = author.pk;
  session = connection();
  await model.connect();
  reply(patch);
  expect(previous.close).toHaveBeenCalledOnce();
  expect(model.view.rows).toEqual([]);
  expect(model.selected).toBeNull();
  model.close();
  expect(session.closeDiscover).toHaveBeenCalledOnce();
});

it('filters discovery locally, normalises facets and debounces the last search, including errors', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const { DiscoverModel } = await import('../../src/nostr/discover.svelte.ts');
  const model = new DiscoverModel();
  await model.connect();
  model.setKind('samples');
  expect(session.kind).toHaveBeenCalledWith('samples');
  model.addFacet(' KEY:Am ');
  model.addFacet('key:am');
  model.addFacet('key:no spaces');
  expect(model.facets).toEqual(['key:am']);
  expect(session.discover).toHaveBeenCalledTimes(2);
  model.removeFacet('key:am');
  session.discover.mockRejectedValueOnce(new Error('relay offline'));
  model.setText('hat');
  model.setText(' hat loop ');
  await vi.runAllTimersAsync();
  expect(session.discover).toHaveBeenCalledTimes(4);
  expect(session.discover.mock.calls.at(-1)?.[0]).toMatchObject({ text: 'hat loop', kind: 'samples', facets: [] });
  expect(model.view.error).toBe('relay offline');
  model.close();
});

it('merges owned songs by ledger address, even when two local projects share a name', () => {
  const local = { id: 'local', name: 'Intro', created: 1, updated: 2, versions: [] };
  const songs = [{ key: coordinate, title: 'First mix', createdAt: now, bpm: '90', musicalKey: 'Dm' },
    { key: coordinate + '-alt', title: 'Intro', createdAt: now }];
  const published = vi.fn((id: string) => id === local.id
    ? { state: 'modified' as const, coordinate } : { state: 'draft' as const });
  const projects = [local, { ...local, id: 'copy' }];
  const rows = projectRows(true, songs, projects, published);
  expect(rows).toMatchObject([
    { id: local.id, state: 'modified', bpm: '90', musicalKey: 'Dm', song: songs[0] },
    { id: 'copy', state: 'draft' },
    { id: songs[1]!.key, state: 'published', when: now * 1000 },
  ]);
  expect(rows[1]).not.toHaveProperty('song');
  expect(projectRows(false, songs, projects, published).map(r => r.id)).toEqual(songs.map(s => s.key));
  expect(published).toHaveBeenCalledTimes(2);
});

it('opens an owned song locally from activity and requests the published song for a different author', async () => {
  const { FeedModel } = await import('../../src/nostr/feed.svelte.ts');
  const store = song(), panel = new FeedModel(store, author.pk);
  await panel.connect();
  const own = { ...card(kinds.song, 'songs', coordinate), song: coordinate };
  await panel.openProject(own);
  expect(openProject).toHaveBeenCalledWith(store, 'local');
  expect(session.open).not.toHaveBeenCalled();
  expect(closeProfile).toHaveBeenCalledOnce();
  const remote = person('guest').pk;
  const other = { ...card(kinds.track, 'mixes', 'mix'), pubkey: remote, song: kinds.song + ':' + remote + ':intro' };
  session.open.mockRejectedValueOnce(new Error('offline'));
  await panel.openProject(other);
  expect(session.open.mock.calls[0]?.[0]).toBe(other.song);
  expect(panel.notes.mix).toEqual({ ok: false, text: 'offline' });
  expect(panel.busy).toBeNull();
  panel.close();
});

it('fetches a song by this author when only a different edition is in the local library', async () => {
  const { FeedModel } = await import('../../src/nostr/feed.svelte.ts');
  const panel = new FeedModel(song(), author.pk);
  await panel.connect();
  const edition = coordinate + '-live';
  session.open.mockResolvedValueOnce({ ok: true, text: 'imported live edition' });
  await panel.openProject({ ...card(kinds.song, 'songs', edition), song: edition });
  expect(openProject).not.toHaveBeenCalled();
  expect(session.open).toHaveBeenCalledExactlyOnceWith(edition, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  expect(panel.notes[edition]).toEqual({ ok: true, text: 'imported live edition' });
  panel.close();
});

it('clears selection on a source switch and handles module actions only once while a request is pending', async () => {
  const { FeedModel } = await import('../../src/nostr/feed.svelte.ts');
  const store = song(), panel = new FeedModel(store);
  const load = vi.spyOn(store, 'loadAddress').mockResolvedValue(true);
  await panel.connect();
  const module = card(kinds.module, 'modules');
  panel.select(module.key);
  panel.setSource('global');
  panel.setSource('global');
  expect(panel.selected).toBeNull();
  expect(session.feed).toHaveBeenCalledTimes(2);
  session.feedTarget.mockResolvedValueOnce(null).mockResolvedValueOnce({ ok: false, reason: 'missing manifest' })
    .mockResolvedValueOnce({ ok: true, address: 'local-address' });
  await panel.act(module);
  expect(panel.notes.item?.ok).toBe(false);
  await panel.act(module);
  expect(panel.notes.item).toEqual({ ok: false, text: 'missing manifest' });
  await Promise.all([panel.act(module), panel.act(module)]);
  expect(load).toHaveBeenCalledExactlyOnceWith('local-address');
  expect(panel.notes.item?.ok).toBe(true);
  panel.close();
});

it('adds an inline clip through the feed and clears a failed preview without touching the imported clip', async () => {
  const { FeedModel } = await import('../../src/nostr/feed.svelte.ts');
  const store = song(), panel = new FeedModel(store);
  await panel.connect();
  const event = author.sign(item(author.pk, { type: 'clip', subtype: 'notes', d: 'keys', title: 'Keys',
    clip: { format: 'wubl.clip/1', ppq: 960, name: 'Keys', lengthTicks: 960,
      notes: [{ tick: 0, pitch: 60, dur: 240, vel: 1 }] } }, now));
  const parsed = parseEvent(event);
  session.entry.mockResolvedValue(parsed);
  await panel.act(card(kinds.clip, 'clips', parsed.key));
  expect(panel.notes[parsed.key]?.ok).toBe(true);
  expect(store.selectedClip?.notes).toMatchObject([{ pitch: 60 }]);
  Object.assign(store.studio, { ctx: {}, resume: vi.fn() });
  session.feedAudio.mockRejectedValue(new Error('sample unavailable'));
  await panel.audition.toggle({ key: 'drum', revision: 'r', group: 'samples' });
  expect(panel.audition.error).toBe('sample unavailable');
  expect(panel.audition.revision).toBeUndefined();
  expect(panel.audition.playing).toBe(false);
  expect(store.undoCount).toBe(1);
  panel.close();
});

it('recovers a damaged inline audio clip and fetches its sample separately through the same session', async () => {
  const { FeedModel } = await import('../../src/nostr/feed.svelte.ts');
  const store = song(), panel = new FeedModel(store);
  await panel.connect();
  const pcm = Float32Array.of(0.5, 0.25, 1, -0.5, 0.1, 0.2, 0, 0);
  const wav = file(encodeWav(pcm, SAMPLE_RATE, 'f32'), {
    m: 'audio/wav', path: 'loop.wav', role: 'sample', pcm: hash(new Uint8Array(pcm.buffer)),
  });
  const audio = { sample: 'sha256:' + wav.pcm, start: 1, frames: 2, gain: 0, bpm: 120 };
  const draft = item(author.pk, {
    type: 'clip', subtype: 'audio', d: 'loop', title: 'Loop', files: [wav],
    clip: { id: 'loop', name: 'Loop', lengthTicks: 960, audio, notes: [{ tick: 0, pitch: 60, dur: 960, vel: 1 }] },
  }, now);
  const inline = draft.tags.find(t => t[0] === 'inline')!;
  const bytes = new TextEncoder().encode(inline[3]);
  inline[3] = 'truncated';
  const parsed = parseEvent(author.sign(draft));
  if (parsed.data.family !== 'item') throw new Error('expected a clip');
  const ref = parsed.data.files.find(f => f.path === 'clip.json')!;
  session.entry.mockResolvedValueOnce(parsed);
  session.files.mockResolvedValueOnce(new Map([[ref.x, { file: ref, bytes, aliases: [] }]]));
  session.audio.mockResolvedValueOnce(pcm);
  await panel.act(card(kinds.clip, 'clips', parsed.key));
  expect(panel.notes[parsed.key]).toMatchObject({ ok: true });
  expect(session.files).toHaveBeenCalledExactlyOnceWith(parsed, [hash(bytes)], expect.objectContaining({ signal: expect.any(AbortSignal) }));
  expect(session.audio).toHaveBeenCalledExactlyOnceWith(parsed, wav.x, session.files.mock.calls[0]![2]);
  expect(store.selectedClip?.audio).toMatchObject(audio);
  expect(await getSample(audio.sample)).toEqual(pcm);
  expect(store.undoCount).toBe(1);
  panel.close();
});

it('hands only the sample id back to the session and retains the PCM in the local library', async () => {
  const { FeedModel } = await import('../../src/nostr/feed.svelte.ts');
  const panel = new FeedModel(song()), pcm = Float32Array.of(0.5, 0.25, 1, -0.5);
  await panel.connect();
  const saved = vi.fn();
  session.open.mockImplementationOnce(async (_key, { putSample, getSample }) => {
    const result = await putSample!(pcm, 'Clap');
    if (!result.ok) throw new Error(result.reason);
    saved(result, await getSample!(result.id));
    return { ok: true, text: 'added' };
  });
  await panel.act(card(kinds.sample, 'samples'));
  expect(saved).toHaveBeenCalledExactlyOnceWith({ ok: true, id: expect.stringMatching(/^sha256:/) }, pcm);
  expect(panel.notes.item?.ok).toBe(true);
  panel.close();
});

it('forgets a failed unlisted link when the listener switches to a different one', async () => {
  const { openLink } = await import('../../src/nostr/open-link.svelte.ts');
  const store = song();
  session.openUnlisted.mockRejectedValue(new Error('relay offline'));
  await openLink.start(store, '#unlisted=first');
  expect(openLink.problem).toMatchObject({ action: 'retry', text: 'relay offline' });
  openLink.another();
  expect(openLink.problem).toBeNull();
  await openLink.retry(store);
  expect(session.openUnlisted).toHaveBeenCalledOnce();
  openLink.close();
});
