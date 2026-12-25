import './nostr/no-network.ts';
import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { emptyProject, encodeWav } from '@wubl/engine';
import { parseEvent, type UnsignedEvent } from '@wubl/nostr';
import { orderAssets, type Asset } from '../src/nostr/assets.ts';
import { mixAsset, onServers, partNames, stemsAsset, type MadeFile, type ReleaseInput } from '../src/nostr/release-assets.ts';
import { mixKey, stemsKey } from '../src/nostr/release-keys.ts';
import { encodeMp3, mixFiles, peaksOf, readWav16 } from '../src/nostr/mix-encode.ts';
import { remote } from '../src/nostr/port.ts';
import type { MixApi } from '../src/nostr/mix.worker.ts';
import { readWaveform } from '../src/nostr/preview-hints.ts';
import { coverLayout } from '../src/nostr/cover.ts';
import { planAudio, prepareAudio, type ReleaseAudio } from '../src/nostr/release-plan.ts';
import { memoryBlobs } from '../src/nostr/trees.ts';
import { assetKey } from '../src/nostr/ledger.ts';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';

const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const file = (text: string, mime: string): MadeFile => { const b = new TextEncoder().encode(text); return { sha256: sha(b), size: b.length, mime, load: async () => b }; };
const sk = generateSecretKey();
const owner = getPublicKey(sk);
const input: ReleaseInput = { projectId: 'p1', songD: 'p1', songHash: 'h1', title: 'Late Tram', artist: 'Sandwich', license: 'CC-BY-4.0', about: 'A late tram home.',
  topics: ['lofi'], facets: ['bpm:84', 'key:am'], servers: () => ['https://one.example', 'https://two.example'] };
const sign = (e: UnsignedEvent) => finalizeEvent({ kind: e.kind, created_at: e.created_at, tags: e.tags, content: e.content }, sk);
const tone = (seconds: number) => { const x = new Float32Array(Math.round(seconds * 48000) * 2); for (let i = 0; i < x.length; i++) x[i] = Math.sin(i * 0.02) * 0.4; return x; };

describe('mix', () => {
  const mp3 = file('mp3 bytes', 'audio/mpeg'), wav = file('wav bytes', 'audio/wav'), flac = file('flac master', 'audio/flac'), cover = file('png', 'image/png');
  const rendered = { seconds: 92.4, files: [wav, mp3], cover };

  it('is a track and a one-track single, linked both ways and to the song and stems', () => {
    const [t, single] = mixAsset(input, { render: ['audio/mpeg', 'audio/wav'], attached: [flac] }, { song: true, stems: true }, rendered).build(owner, 1797379200);
    const track = parseEvent(sign(t!)).data, album = parseEvent(sign(single!)).data;
    expect(t!.kind).toBe(36787);
    expect(track).toMatchObject({ type: 'track', artist: 'Sandwich', formats: ['mp3', 'flac', 'wav'], accessMode: 'free', duration: 92 });
    expect(t!.tags).toEqual(expect.arrayContaining([['url', `https://one.example/${mp3.sha256}.mp3`], ['format', 'mp3'], ['client', 'wubl'],
      ['image', `https://one.example/${cover.sha256}.png`, cover.sha256], ['released', '2026-12-16'], ['album', 'Late Tram'],
      ['a', '34139:' + owner + ':p1-single', ''], ['a', '33572:' + owner + ':p1', '', 'source'], ['a', '33573:' + owner + ':p1-stems', '', 'source'],
      ['l', 'bpm:84', 'wubl'], ['t', 'music'], ['t', 'lofi'], ['license', 'CC-BY-4.0']]));
    expect(album).toMatchObject({ type: 'album', releaseType: 'single', tracks: ['36787:' + owner + ':p1'], publishedAt: 1797379200 });
    expect(single!.tags).toContainEqual(['alt', 'Album: Late Tram by Sandwich']);
    expect(single!.tags).toContainEqual(['license', 'CC-BY-4.0']);
  });

  it('puts the most playable file in url, whatever the musician attached', () => {
    const [t] = mixAsset(input, { render: [], attached: [flac, file('aac', 'audio/mp4')] }, { song: false, stems: false }, { seconds: 3, files: [] }).build(owner);
    expect(t!.tags.find(x => x[0] === 'url')![1]).toMatch(/\.m4a$/);
    expect(t!.tags.filter(x => x[0] === 'a').map(x => x[1])).toEqual(['34139:' + owner + ':p1-single']);
  });

  it('is planned with the song’s hash, so it shows MODIFIED when the song changes, and builds with zero hashes before rendering', () => {
    const a = mixAsset(input, { render: ['audio/mpeg'], attached: [] }, { song: true, stems: false });
    const b = mixAsset({ ...input, songHash: 'h2' }, { render: ['audio/mpeg'], attached: [] }, { song: true, stems: false });
    expect(a.contentHash).not.toBe(b.contentHash);
    expect(a.contentHash).not.toBe(mixAsset({ ...input, license: 'CC0-1.0' }, { render: ['audio/mpeg'], attached: [] }, { song: true, stems: false }).contentHash);
    expect(a.contentHash).toBe(mixAsset(input, { render: ['audio/mpeg'], attached: [] }, { song: true, stems: false }, rendered).contentHash);
    expect(a.files).toEqual([]);
    expect(a.build(owner)[0]!.tags).toContainEqual(['x', '0'.repeat(64)]);
  });
});

describe('stems', () => {
  it('names each part, links the song and validates as a stem set', () => {
    const stems = [{ ...file('d', 'audio/wav'), part: 'drums', seconds: 92.4 }, { ...file('b', 'audio/wav'), part: 'bass', seconds: 92.4 }];
    const asset = stemsAsset(input, stems, { song: true, stems: false }, stems);
    const [e] = asset.build(owner);
    expect(parseEvent(sign(e!)).data).toMatchObject({ type: 'stems', d: 'p1-stems', license: 'CC-BY-4.0' });
    expect(e!.tags.filter(t => t[0] === 'file').map(t => t.find(v => v.startsWith('path '))))
      .toEqual(['path stems/01-drums.wav', 'path stems/02-bass.wav']);
    expect(asset.files.map(f => f.path)).toEqual(['stems/01-drums.wav', 'stems/02-bass.wav']);
    expect(partNames(['Drums', 'drums', '', 'Bass 808!'])).toEqual(['drums', 'drums-2', 'track-3', 'bass-808']);
  });
});

it('moves file URLs to the job’s servers once they are known, and leaves other events alone', () => {
  const mp3 = file('m', 'audio/mpeg');
  const [t] = mixAsset(input, { render: ['audio/mpeg'], attached: [] }, { song: false, stems: false }, { seconds: 1, files: [mp3] }).build(owner);
  const moved = onServers(t!, ['https://a.example/', 'https://b.example']);
  expect(moved.tags).toEqual(expect.arrayContaining([['url', `https://a.example/${mp3.sha256}.mp3`], ['audio', `https://a.example/${mp3.sha256}.mp3`, 'audio/mpeg'],
    ['fallback', `https://b.example/${mp3.sha256}.mp3`]]));
  expect(() => parseEvent(sign(moved))).not.toThrow();
  const song = { ...t!, kind: 33572 };
  expect(onServers(song, ['https://a.example'])).toBe(song);
});

it('orders the song, then its stems, then the mix that names both', () => {
  const a = (key: string, kind: Asset['kind']): Asset => ({ key, kind, title: key, contentHash: key, dependsOn: [], files: [], build: () => [] });
  expect(orderAssets([a('m', 'mix'), a('s', 'stems'), a('song', 'song'), a('x', 'sample')]).map(x => x.key)).toEqual(['x', 'song', 's', 'm']);
});

it('keeps the mix worker usable after a WAV with no data chunk', async () => {
  const { port1, port2 } = new MessageChannel();
  const channel = remote<MixApi>(port2);
  vi.stubGlobal('self', port1);
  try {
    await import('../src/nostr/mix.worker.ts');
    const wav = encodeWav(tone(0.01), 48000);
    await expect(channel.api.mixFiles(wav.slice(0, 36), false)).rejects.toThrow(/no audio/);
    const mix = await channel.api.mixFiles(wav, false);
    expect(mix.wavSha).toBe(sha(wav));
    expect(mix.seconds).toBeCloseTo(0.01, 5);
    expect(await channel.api.sha256Hex(wav)).toBe(mix.wavSha);
    expect(mix.wave).toEqual((await mixFiles(wav, false)).wave);
  } finally {
    channel.close('test finished');
    port1.close();
    port2.close();
    vi.unstubAllGlobals();
  }
});

describe('encoding', () => {
  it('reads the export’s WAV and encodes an MP3 every player opens', async () => {
    const wav = encodeWav(tone(1), 48000, 's16');
    const pcm = readWav16(wav);
    expect(pcm).toMatchObject({ rate: 48000, channels: 2 });
    expect(Math.max(...peaksOf(pcm))).toBeGreaterThan(0.35);
    const mp3 = await encodeMp3(pcm);
    expect(mp3[0]).toBe(0xff);
    expect(mp3[1]! & 0xe0).toBe(0xe0);
    expect(mp3.length).toBeGreaterThan(30_000);
    const all = await mixFiles(wav, true);
    expect(all.seconds).toBeCloseTo(1, 3);
    expect(all.mp3!.sha256).toBe(sha(all.mp3!.bytes));
    expect(() => readWav16(encodeWav(tone(0.01), 48000, 'f32'))).toThrow('16-bit');
  });

  it('lays the cover out inside its square', () => {
    const l = coverLayout(Array.from({ length: 160 }, (_, i) => (i % 10) / 10), 'A very long title that will not fit on the cover', 'K');
    expect(l.title.length).toBeLessThanOrEqual(28);
    expect(l.bars.every(b => b.x >= l.pad && b.x + b.w <= l.size - l.pad + 1 && b.y >= 0 && b.y + b.h <= l.size)).toBe(true);
  });
});

describe('publish session', () => {
  const song: Asset = { key: assetKey.song('p1'), kind: 'song', title: 'Late Tram', contentHash: 'h1', dependsOn: [], files: [], build: () => [] };
  const project = { ...emptyProject('Late Tram'), meta: { authors: ['Sandwich'], tags: ['lofi'] } };
  const renders: number[][] = [];
  const sources = [{ track: 0, name: 'Drums' }, { track: 1, name: 'Bass' }];
  const releaseAudio: ReleaseAudio & { set(p: Partial<ReleaseAudio['choice']>): void } = {
    choice: { mix: true, mp3: true, wav: false, stems: false, skip: [] }, attached: [], progress: null, projectId: 'p1',
    get stemTracks() { return sources.filter(s => !this.choice.skip.includes(s.track)); },
    get render() { return this.choice.mp3 ? ['audio/mpeg'] : []; },
    set(p) { this.choice = { ...this.choice, ...p }; },
    renderer: {
      project: () => project,
      stemSources: () => sources,
      async render(tracks, onProgress) {
        renders.push([...tracks]); onProgress(0.5);
        const blob = (s: number) => new Blob([encodeWav(tone(s), 48000, 's16') as Uint8Array<ArrayBuffer>]);
        return { mix: blob(0.5), stems: tracks.map(track => ({ track, blob: blob(0.5) })) };
      },
    },
  };
  const who = { artist: 'npub1…', servers: () => ['https://one.example'] };

  it('plans the mix by default and stems only when asked, never for an unlisted song', () => {
    expect(planAudio(releaseAudio, [song], who).map(a => a.key)).toEqual([song.key, mixKey('p1')]);
    releaseAudio.set({ stems: true, skip: [1] });
    expect(planAudio(releaseAudio, [song], who).map(a => a.key)).toEqual([song.key, stemsKey('p1'), mixKey('p1')]);
    expect(planAudio(releaseAudio, [{ ...song, key: 'unlisted:' + song.key }], who)).toHaveLength(1);
  });

  it('renders once at PUBLISH, keeps every file in the upload store and links only what is out', async () => {
    const store = memoryBlobs();
    const pool = planAudio(releaseAudio, [song], who);
    const chosen = pool.filter(a => a.kind !== 'song');
    const ready = await prepareAudio(releaseAudio, { pool, chosen, ledger: {}, store, who });
    expect(renders).toEqual([[0]]);
    const mix = ready.find(a => a.kind === 'mix')!, stems = ready.find(a => a.kind === 'stems')!;
    expect(mix.files.map(f => f.mime)).toEqual(['audio/mpeg']);
    expect(stems.files.map(f => f.path)).toEqual(['stems/01-drums.wav']);
    for (const f of [...mix.files, ...stems.files]) expect(await store.get(f.sha256)).toBeDefined();
    const [t] = mix.build(owner);
    // The song is neither ticked nor out, so the track does not name it; the stems go in the same job, so it names them.
    expect(t!.tags.filter(x => x[3] === 'source').map(x => x[1]?.split(':')[0])).toEqual(['33573']);
    expect(t!.tags).toContainEqual(['artist', 'Sandwich']);
    // The rendered mix carries its waveform, so a feed draws it before Play.
    const peaks = readWaveform(t!.tags, mix.files[0]!.sha256);
    expect(peaks).toHaveLength(192);
    expect(Math.max(...peaks!)).toBeGreaterThan(80);
    expect(releaseAudio.progress).toBeNull();
  });
});
