import './nostr/no-network.ts';
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { emptyProject, type Clip, type DeviceRef, type Project } from '@wubl/engine';
import { unzipSync } from 'fflate';
import { newAudioClip } from '../src/audio-clips.ts';
import { packSong, type SampleBytes } from '../src/song-file.ts';
import { projectAssets, type Asset } from '../src/nostr/assets.ts';
import { DEFAULT_BLOSSOM, projectInput, resolveTargets, storeKV, type ProjectSources } from '../src/nostr/project-assets.ts';
import { assetKey, type LedgerRecord } from '../src/nostr/ledger.ts';
import type { Job, QueueState } from '../src/nostr/queue.ts';
import { assetProgress, chipOf, lanesOf, matrixOf, moduleState, planOf, presetState, projectState, reasonWord, sampleState, wouldSend } from '../src/nostr/derive.ts';
import { fakeSigner } from './nostr/fakes.ts';

const kindOf = (html: string) => `sha256:${createHash('sha256').update(html, 'utf8').digest('hex')}`;
const synth = '<!doctype html><title>synth</title>';
const fuzz = '<!doctype html><title>fuzz</title>';
const SYNTH = kindOf(synth), FUZZ = kindOf(fuzz);
const dev = (id: string, kind: string): DeviceRef => ({ id, kind, params: {} });
const pcm = (seed: number, frames = 480) => { const x = new Float32Array(frames * 2); for (let i = 0; i < x.length; i++) x[i] = Math.sin(i * 0.01 * seed) * 0.5; return x; };
const idOf = (x: Float32Array) => `sha256:${createHash('sha256').update(new Uint8Array(x.buffer, x.byteOffset, x.byteLength)).digest('hex')}`;
const KICK = pcm(1);
const KICK_ID = idOf(KICK);
const GONE = 'sha256:' + 'f'.repeat(64);

function song(): Project {
  const p = emptyProject('late tram');
  const audio: Clip = newAudioClip('k', { sample: KICK_ID, start: 0, frames: 480, gain: 1, bpm: 120 }, 120, { id: 'k' });
  const notes: Clip = { id: 'n', name: 'riff', lengthTicks: 3840, notes: [{ tick: 0, dur: 240, pitch: 60, vel: 0.8 }] };
  const tracks = p.tracks.map((t, i) => i === 0 ? { ...t, instrument: dev('a', SYNTH), effects: [dev('b', 'reverb')], slots: t.slots.map((c, j) => j === 0 ? notes : c) }
    : i === 1 ? { ...t, instrument: dev('c', 'drums'), effects: [dev('d', FUZZ)], slots: t.slots.map((c, j) => j === 0 ? audio : c) } : t);
  const empty: Clip = { id: 'e', name: '', lengthTicks: 960, notes: [] };
  const warped: Clip = newAudioClip('w', { sample: KICK_ID, start: 0, frames: 480, gain: 1, bpm: 120, warp: true, stretched: { sample: GONE, bpm: 90 } }, 90, { id: 'w' });
  const withMore = tracks.map((t, i) => i === 2 ? { ...t, slots: t.slots.map((c, j) => j === 0 ? empty : j === 1 ? warped : c) } : t);
  return { ...p, tracks: withMore, masterEffects: [dev('e', FUZZ)] };
}

const sources = (over: Partial<ProjectSources> = {}): ProjectSources => ({
  loadModule: async k => k === SYNTH ? { html: synth, title: 'Synth', at: 5 } : k === FUZZ ? { html: fuzz, title: 'Fuzz', parent: SYNTH } : null,
  getSample: async id => id === KICK_ID ? KICK : null,
  sampleInfo: async id => id === KICK_ID ? { name: 'kick' } : null,
  userPresets: k => k === 'reverb' ? { HALL: { size: 0.8 } } : k === SYNTH ? { WARM: { cutoff: 0.3 } } : {},
  ...over,
});

describe('project assets', () => {
  it('maps a project: bundle in packSong layout, modules by role, samples, clips and presets', async () => {
    const p = song();
    const input = await projectInput(p, 'tram', sources());
    const packed = packSong(p, {
      modules: new Map([[SYNTH, { html: synth, title: 'Synth', at: 5 }], [FUZZ, { html: fuzz, title: 'Fuzz', parent: SYNTH }]]),
      samples: new Map<string, SampleBytes>([[KICK_ID, { pcm: KICK, name: 'kick' }]]),
    }, 'late-tram');
    const files = unzipSync(packed.bytes);
    expect(input.song.map(f => f.path).sort()).toEqual(Object.keys(files).sort());
    const published = input.song.find(f => f.path === 'project.json')!;
    expect('bytes' in published ? published.bytes : await published.load()).toEqual(files['project.json']);
    expect(input.title).toBe('late tram');
    const local = input.modules!.filter(m => m.source === 'local');
    expect(local.map(m => [m.sha, m.role])).toEqual([[SYNTH.slice(7), 'instrument'], [FUZZ.slice(7), 'effect']].sort((a, b) => a[0]!.localeCompare(b[0]!)));
    expect(input.modules!.filter(m => m.source === 'built-in').map(m => m.id).sort()).toEqual(['drums', 'reverb']);
    expect(input.samples!.map(s => s.id)).toEqual([KICK_ID]);
    expect(input.clips!.map(c => [c.id, c.subtype])).toEqual([['n', 'notes'], ['k', 'audio'], ['e', 'notes'], ['w', 'audio']]);
    expect(input.presets!.map(x => [x.moduleKind, x.name, x.preset.module])).toEqual(expect.arrayContaining([
      ['reverb', 'HALL', 'wubl:device:reverb'], [SYNTH, 'WARM', 'wubl:' + SYNTH]]));
    expect(input.missing).toEqual([]);
  });

  it('builds every event, links the song to its parts and dedups the sample upload', async () => {
    const { pubkey } = fakeSigner();
    const assets = await projectAssets(await projectInput(song(), 'tram', sources()));
    for (const a of assets) expect(() => a.build(pubkey, 1_800_000_000)).not.toThrow();
    const songAsset = assets.at(-1)!;
    const e = songAsset.build(pubkey, 1_800_000_000)[0]!;
    const links = e.tags.filter(t => t[0] === 'a').map(t => [t[1]!.split(':')[0], t[3]]);
    expect(links).toEqual(expect.arrayContaining([['33570', 'module'], ['33575', 'sample']]));
    expect(links.some(l => l[1] === 'preset')).toBe(false); // presets go on their own, never locked in by the song
    expect(links.filter(l => l[1] === 'module')).toHaveLength(2);
    expect(e.tags).toContainEqual(['i', 'wubl:device:reverb']);
    const sample = assets.find(a => a.kind === 'sample')!;
    expect(songAsset.files.map(f => f.sha256)).toContain(sample.files[0]!.sha256);
    const sampleD = sample.build(pubkey)[0]!.tags.find(t => t[0] === 'd')![1];
    expect(e.tags.some(t => t[0] === 'a' && t[1] === '33575:' + pubkey + ':' + sampleD && t[3] === 'sample')).toBe(true);
    const clip = assets.find(a => a.key === assetKey.clip('tram', 'k'))!;
    expect(clip.files[0]!.sha256).toBe(sample.files[0]!.sha256);
    expect(clip.dependsOn).toEqual([sample.key]);
    expect(clip.build(pubkey)[0]!.tags.find(t => t[0] === 'a')?.[3]).toBe('source');
    expect(await sample.files[0]!.load()).toBeInstanceOf(Uint8Array);
  });

  it('reports what the browser no longer has and leaves it out', async () => {
    const p = song();
    const q = { ...p, tracks: p.tracks.map((t, i) => i === 2 ? { ...t, frozen: { sample: GONE, frames: 10 } } : t) } as Project;
    const input = await projectInput(q, 'tram', sources({ loadModule: async () => null }));
    expect(input.missing).toEqual(expect.arrayContaining([SYNTH, FUZZ, GONE]));
    expect(input.modules!.some(m => m.source === 'local')).toBe(false);
  });

  it('adapts a store KV with a prefix and resolves targets with fallbacks', async () => {
    const data = new Map<string, unknown>();
    const kv = storeKV({ get: async (s, k) => data.get(s + '/' + k), put: async (s, k, v) => { data.set(s + '/' + k, v); }, del: async (s, k) => { data.delete(s + '/' + k); } }, 'versions');
    await kv.set('ledger:x', { a: 1 });
    expect([...data.keys()]).toEqual(['versions/nostr:ledger:x']);
    expect(await kv.get('ledger:x')).toEqual({ a: 1 });
    await kv.delete('ledger:x');
    expect(data.size).toBe(0);
    expect(resolveTargets({ writeRelays: ['wss://mine/'], servers: ['https://b'] }, { relays: ['wss://boot/'] })).toEqual({ relays: ['wss://mine/'], servers: ['https://b'] });
    expect(resolveTargets({}, { relays: ['wss://boot/', 'wss://bad/'], blockedRelays: ['wss://bad/'] })).toEqual({ relays: ['wss://boot/'], servers: [...DEFAULT_BLOSSOM] });
  });
});

const rec = (over: Partial<LedgerRecord> = {}): LedgerRecord => ({
  coordinate: 'c', eventId: 'e', contentHash: 'h', publishedAt: 1, ignored: [],
  relays: { A: { status: 'accepted' } }, servers: {}, ...over,
});
const asset = (key: string, kind: Asset['kind'], contentHash = 'h', extra: Partial<Asset> = {}): Asset =>
  ({ key, kind, title: key, contentHash, dependsOn: [], files: [], build: () => [], ...extra });

function job(over: Partial<Job> = {}): Job {
  return {
    id: 'j1', title: 'late tram', projectKey: 'song:tram', createdAt: 1, stage: 'sending', paused: false,
    relays: ['wss://r1/', 'wss://r2/'], servers: ['https://s1'], permits: [],
    entries: [
      { assetKey: 'sample:a', role: 'part', label: 'kick', contentHash: 'h', template: {} as never, signed: {} as never,
        relays: { 'wss://r1/': { status: 'accepted', attempts: 1 }, 'wss://r2/': { status: 'rejected', message: 'blocked: pow of 20 required', attempts: 1 } } },
      { assetKey: 'song:tram', role: 'song', label: 'late tram', contentHash: 'h', template: {} as never,
        relays: { 'wss://r1/': { status: 'pending', attempts: 0 }, 'wss://r2/': { status: 'timeout', attempts: 1 } } },
    ],
    files: [{ sha: 'x', size: 2_000_000, mime: 'audio/wav', assetKeys: ['sample:a', 'song:tram'], servers: { 'https://s1': { status: 'uploaded' } } }],
    ...over,
  };
}

describe('derived publishing state', () => {
  it('plans a project: states, progress, roll-up and totals', () => {
    const assets = [asset('builtin:keys', 'module', '', { builtIn: true }), asset('sample:a', 'sample', 'h', { files: [{ sha256: 'x', size: 10, mime: 'audio/wav', load: async () => new Uint8Array() }] }),
      asset('preset:keys:WARM', 'preset', 'new'), asset('song:tram', 'song', 'h')];
    const ledger = { 'sample:a': rec(), 'preset:keys:WARM': rec(), 'song:tram': rec() };
    const plan = planOf(assets, ledger);
    expect(plan.items.map(i => i.state)).toEqual(['built-in', 'published', 'modified', 'published']);
    expect(plan.rollup).toMatchObject({ state: 'modified', toPublish: 1 });
    expect(plan.totals).toEqual({ items: 1, events: 1, files: 0, bytes: 0 });
    const queue: QueueState = { paused: false, jobs: [job()] };
    const sending = planOf(assets, {}, queue);
    expect(sending.items[1]).toMatchObject({ state: 'sending', progress: 1 });
    expect(sending.items[3]!.progress).toBeCloseTo(2 / 3);
    expect(planOf(assets, {}).totals).toEqual({ items: 3, events: 3, files: 1, bytes: 10 });
  });

  it('looks up modules, samples, presets and projects', () => {
    const hex = 'a'.repeat(64), parent = 'b'.repeat(64);
    const ledger = { [assetKey.module(parent)]: rec({ contentHash: parent }), [assetKey.sample('s')]: rec({ relays: { A: { status: 'failed' } } }),
      [assetKey.preset('keys', 'WARM')]: rec(), [assetKey.song('tram')]: rec({ relays: { A: { status: 'accepted' }, B: { status: 'timeout' } } }) };
    expect(moduleState('keys', ledger)).toBe('built-in');
    expect(moduleState('naddr1qqxyz', ledger)).toBe('from-others');
    expect(moduleState('sha256:' + hex, ledger)).toBe('draft');
    expect(moduleState('sha256:' + hex, ledger, undefined, ['sha256:' + parent])).toBe('modified');
    expect(moduleState('sha256:' + parent, ledger)).toBe('published');
    expect(sampleState('s', ledger)).toBe('failed');
    expect(presetState('keys', 'WARM', ledger)).toBe('published');
    expect(presetState('keys', 'WARM', ledger, undefined, 'other')).toBe('modified');
    expect(projectState('tram', ledger)).toBe('partial');
    expect(projectState('new', ledger)).toBe('draft');
    expect(projectState('tram', {}, { paused: false, jobs: [job({ stage: 'needs-signature' })] })).toBe('needs-signature');
    expect(wouldSend(asset('song:tram', 'song'), ledger)).toBe(true);
    expect(wouldSend(asset(assetKey.preset('keys', 'WARM'), 'preset'), ledger)).toBe(false);
  });

  it('fills the progress matrix: OK, %, WAIT, reasons, TIMEOUT and —', () => {
    const j = job({ files: [
      { sha: 'x', size: 1, mime: 'audio/wav', assetKeys: ['sample:a'], servers: { 'https://s1': { status: 'uploaded' } } },
      { sha: 'y', size: 1, mime: 'audio/wav', assetKeys: ['song:tram'], servers: { 'https://s1': { status: 'uploaded' } } },
      { sha: 'z', size: 1, mime: 'audio/wav', assetKeys: ['song:tram'], servers: { 'https://s1': { status: 'uploading' } } },
    ] });
    const m = matrixOf(j);
    expect(m.columns.map(c => c.kind + ':' + c.host)).toEqual(['server:s1', 'relay:r1', 'relay:r2']);
    expect(m.rows.map(r => r.cells.map(c => c.text))).toEqual([['OK', 'OK', 'POW'], ['50%', 'WAIT', 'TIMEOUT']]);
    expect(m.rows[0]!.state).toBe('partial');
    expect(m.failed).toBe(2);
    const noFiles = matrixOf(job({ files: [] }));
    expect(noFiles.rows[0]!.cells[0]).toEqual({ text: '—', tone: 'none' });
    const failed = matrixOf(job({ stage: 'failed' }));
    expect(failed.rows[1]!.cells.map(c => c.text)).toEqual(['OK', '—', 'TIMEOUT']);
    expect(failed.rows[1]!.state).toBe('failed');
    expect(reasonWord('rate-limited: slow down')).toBe('WAIT');
    expect(reasonWord('invalid: bad sig')).toBe('INVALID');
    expect(reasonWord('')).toBe('REFUSED');
    expect(assetProgress(j, 'nothing')).toBe(0);
  });

  it('groups jobs into lanes and counts the status chip', () => {
    const queue: QueueState = { paused: false, jobs: [
      job({ id: 'a', stage: 'needs-signature' }), job({ id: 'b', stage: 'uploading', files: [{ sha: 'x', size: 2_000_000, mime: 'audio/wav', assetKeys: ['sample:a'], servers: { 'https://s1': { status: 'uploading' } } }] }),
      job({ id: 'c', stage: 'sending' }), job({ id: 'd', stage: 'queued' }), job({ id: 'e', stage: 'published' })] };
    const l = lanesOf(queue);
    expect(l.lanes.map(x => [x.label, x.jobs.map(j => j.id), x.count])).toEqual([['SIGNING', ['a'], 1], ['UPLOADING', ['b'], 1], ['SENDING', ['c'], 1]]);
    expect(l.lanes[0]!.summary).toBe('1 job waits for you');
    expect(l.lanes[1]!.summary).toBe('0.0 of 2.0 MB');
    expect(l.queued.map(j => j.id)).toEqual(['d']);
    expect(l.finished.map(j => j.id)).toEqual(['e']);
    expect(chipOf(queue)).toEqual({ signing: 1, done: 4, total: 8, active: true });
  });
});
