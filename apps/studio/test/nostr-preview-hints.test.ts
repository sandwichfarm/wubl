import './nostr/no-network.ts';
import { neventEncode } from 'nostr-tools/nip19';
import publications from '../../../rust/verification/tests/publications.json';
import { describe, expect, it, vi } from 'vitest';
import { emptyArrangement, emptyClip, emptyProject, newRegion, sampleId, type Project } from '@wubl/engine';
import { hash, limit, NostrClient, parseEvent, treeTag, validateUnsigned, verifyPCM, type ParsedEvent } from '@wubl/nostr';
import { putSample } from '../src/samples.ts';
import { ALL_RIGHTS_RESERVED } from '../src/licenses/catalogue.ts';
import { licensedWav } from '../src/licenses/wav.ts';
import { projectAssets, type Asset } from '../src/nostr/assets.ts';
import { remote, type Port } from '../src/nostr/port.ts';
import { activityTag, readActivity, readWaveform, waveform, waveformTag } from '../src/nostr/preview-hints.ts';
import { PreviewReader } from '../src/nostr/preview-reader.ts';
import { clearWavCache, libraryInput, projectInput, type ProjectSources } from '../src/nostr/project-assets.ts';
import { arrange, memoryBlobs, withTrees } from '../src/nostr/trees.ts';
import type { WavApi } from '../src/nostr/wav.worker.ts';
import { fakeSigner } from './nostr/fakes.ts';

// A signed, pre-preview sample. It remains readable with its original signature and no migration.
const OLD = {
  pubkey: '762ca0e67357a64676eb57f84b9bdb32e947f5388da18772e80277f62d575011', kind: 33575, content: '', created_at: 1700000000,
  tags: [['d', 'pad'], ['title', 'Pad'], ['alt', 'wubl sample: Pad'], ['L', 'wubl'], ['l', 'rid:d0a38f8bf01e', 'wubl'],
    ['l', 'type:one-shot', 'wubl'], ['t', 'wubl'], ['t', 'wubl-sample'],
    ['file', 'x a9d1c5e07f9ed8d7cf0a3dbec9197bba6a61486074de254d1446cae402f218d9', 'm audio/wav', 'path pad.wav', 'size 52'],
    ['x', 'a9d1c5e07f9ed8d7cf0a3dbec9197bba6a61486074de254d1446cae402f218d9']],
  id: '4f8b0157fc010e328c276d6e80d06b92bade755fdf034c1b916961665c790cf4',
  sig: 'aa4056b15357edccd3f6db1ce5baa29a720c651ab93a23b9d5279fccfb882ecbf1ec8333b0320f2ca3a8da27fc4f6d8078e74d9f791e9b847825d5ff488391f1',
};

const sources: ProjectSources = {
  loadModule: async () => null, getSample: async () => null, sampleInfo: async () => ({ name: 'Dust' }), userPresets: () => ({}),
};

async function signed(asset: Asset) {
  const { account, pubkey } = fakeSigner();
  const template = asset.build(pubkey)[0]!;
  validateUnsigned(template);
  const entry = parseEvent(await account.signEvent(template));
  const { event, data } = entry;
  if (data.family !== 'item') throw new Error('expected a public item');
  return { entry, event, data };
}

async function preview(entry: ParsedEvent) {
  const client = new NostrClient(), reader = new PreviewReader(() => entry);
  try { return await reader.preview(entry.key, entry.event.id, 'publisher', { client }); }
  finally { reader.close(); client.close(); }
}

describe('published file previews', () => {
  it('uses the louder channel, saturates, preserves the last transient and expands sub-bin sounds', () => {
    const pcm = new Float32Array(2 * 385);
    pcm[0] = 0.1; pcm[3] = -0.5; pcm[4] = -2; pcm[8] = NaN; pcm[9] = Infinity; pcm[pcm.length - 1] = -0.25;
    const peaks = waveform(pcm);
    expect(peaks).toHaveLength(192);
    expect([...peaks.slice(0, 3)]).toEqual([128, 255, 0]);
    expect(peaks.at(-1)).toBe(64);
    expect(waveform(new Float32Array([0, -0.5]))).toEqual(new Uint8Array(192).fill(128));
    expect(waveform(new Float32Array())).toEqual(new Uint8Array(192));
  });

  it('ignores absent, malformed, ambiguous and unrelated hints independently of item validity', () => {
    const { event } = parseEvent(OLD);
    const x = event.tags.find(t => t[0] === 'x')![1]!;
    expect(readWaveform(event.tags, x)).toBeUndefined();
    const tag = waveformTag(x, new Uint8Array(192).fill(42));
    expect(readWaveform([tag], x)).toEqual(new Uint8Array(192).fill(42));
    expect(readWaveform([tag], 'd'.repeat(64))).toBeUndefined();
    expect(readWaveform([tag, tag], x)).toBeUndefined();
    expect(readWaveform([[...tag, 'extra']], x)).toBeUndefined();
    for (const bad of ['', '00', 'gg'.repeat(192), 'ff'.repeat(193), 'ff'.repeat(30_000)])
      expect(readWaveform([['waveform', x, bad]], x)).toBeUndefined();
  });

  it('reads and measures the WAV once in the worker, reuses it across items and signs the full-file hint', async () => {
    clearWavCache();
    const pcm = new Float32Array(480 * 2);
    pcm[0] = -1; pcm[400] = 0.7;
    // Published WAVs carry the licence in INFO (all rights reserved: the default when nothing is chosen).
    const id = await sampleId(pcm), bytes = licensedWav(pcm, ALL_RIGHTS_RESERVED);
    const { port1, port2 } = new MessageChannel();
    vi.stubGlobal('self', port1);
    try {
      await import('../src/nostr/wav.worker.ts');
      const { api } = remote<WavApi>(port2 as unknown as Port);
      await expect(api.measure('absent', ALL_RIGHTS_RESERVED)).resolves.toBeNull();
      await expect(api.bytes('absent', ALL_RIGHTS_RESERVED)).resolves.toBeNull();
      await putSample(pcm, 'Dust');
      const measureWav = vi.fn(api.measure);
      const src = { ...sources, measureWav, getSample: vi.fn(sources.getSample), wavBytes: vi.fn(api.bytes) };
      const p = emptyProject();
      const clip = { ...emptyClip(), audio: { sample: id, start: 190, frames: 40, gain: 0, reverse: true, bpm: 86.25 } };
      const tracks = [{ ...p.tracks[0]!, slots: [clip, { ...clip, id: 'again' }] }];
      const input = await projectInput({ ...p, tracks }, 'dust', src);
      const assets = await projectAssets(input);
      const library = await projectAssets(await libraryInput(src, { samples: [id], modules: [], presetKinds: [] }));
      for (const asset of [...assets, ...library].filter(a => a.kind === 'clip' || a.kind === 'sample')) {
        const { entry, event, data } = await signed(asset);
        const wav = data.files.find(f => f.m === 'audio/wav')!;
        expect(wav).toMatchObject({ x: hash(bytes), pcm: id.slice(7), frames: 480, dur: 0.01, ch: 2, rate: 48000 });
        expect(verifyPCM(wav, new Uint8Array(pcm.buffer))).toBe(true);
        expect(readWaveform(event.tags, wav.x)).toEqual(waveform(pcm));
        if (asset.kind === 'clip') {
          expect(data.clip?.audio).toMatchObject({ start: 190, frames: 40, reverse: true });
          expect(data.facets).toContain('bpm:86');
          expect(await preview(entry)).toMatchObject({ kind: 'audio', source: 'publisher', bpm: 86.25 });
        }
      }
      expect(assets.filter(a => a.kind === 'clip')).toHaveLength(2);
      expect(measureWav).toHaveBeenCalledTimes(1);
      expect(src.getSample).not.toHaveBeenCalled();
      expect(src.wavBytes).not.toHaveBeenCalled();
      // The test store is memory only. Restore what the worker evicted after measurement.
      await putSample(pcm, 'Dust');
      expect(await assets.find(a => a.kind === 'sample')!.files[0]!.load()).toEqual(bytes);
    } finally {
      clearWavCache();
      port1.close(); port2.close(); vi.unstubAllGlobals();
    }
  });
});

describe('public song and clip metadata', () => {
  const base = emptyProject('Days');
  const clip = { ...emptyClip('Three'), meter: { beats: 3, unit: 4 as const }, lengthTicks: 2880 };
  const tracks = [
    { ...base.tracks[0]!, slots: [clip, null, clip] },
    { ...base.tracks[1]!, slots: [null, clip, null] },
    { ...base.tracks[2]!, group: true as const },
  ];
  const scenes: Project = { ...base, bpm: 120, tracks, context: { brief: { key: 'Bb minor', text: 'private writing notes' } } };
  const timeline: Project = { ...scenes, arrangement: {
    ...emptyArrangement(), meter: [{ bar: 1, beats: 3, unit: 4 }], tempo: [{ tick: 5760, bpm: 60 }],
    lanes: [[newRegion(0, 0, 5760)], [newRegion(1, 8640, 2880)], []],
  } };

  it('signs actual region occupancy and meter-aware length, preserving the old clip identity', async () => {
    const input = await projectInput(timeline, 'days', sources);
    const assets = await projectAssets(input);
    const { entry, event, data } = await signed(assets.at(-1)!);
    expect(data.duration).toBe(9);
    expect(data.facets).toEqual(expect.arrayContaining(['bpm:120', 'sig:3/4', 'tracks:2', 'clips:3', 'bars:4', 'key:a#m']));
    expect(data.facets).toEqual(expect.arrayContaining(['modules:0', 'samples:0']));
    expect(await preview(entry)).toMatchObject({ kind: 'song', modules: 0, samples: 0 });
    expect(event.tags).toContainEqual(['activity', 'timeline', '32', '0000ffff', 'ff000000']);
    const activity = readActivity(event.tags)!;
    expect(activity.rows.map(row => [...row].join(''))).toEqual(['1'.repeat(16) + '0'.repeat(16), '0'.repeat(24) + '1'.repeat(8)]);
    expect(JSON.stringify(event)).not.toContain('private writing notes');
    const part = assets.find(a => a.kind === 'clip')!;
    const partData = (await signed(part)).data;
    expect(partData.facets).toEqual(expect.arrayContaining(['bpm:120', 'sig:3/4', 'bars:1']));
    const legacy = await projectAssets({ ...input, songPreview: undefined, clips: input.clips?.map(({ facets, ...c }) => c) });
    expect(assets.map(a => a.contentHash)).toEqual(legacy.map(a => a.contentHash));
  });

  it.each([
    { point: { tick: 0, bpm: 96 }, bpm: 96 },
    { point: { tick: 0, bpm: 96, ramp: 960 }, bpm: 114 },
  ])('signs the starting playback tempo of $bpm BPM for a timeline with $point', async ({ point, bpm }) => {
    const p = { ...timeline, arrangement: { ...timeline.arrangement!, tempo: [point] } };
    const assets = await projectAssets(await projectInput(p, 'days', sources));
    const { entry, data } = await signed(assets.at(-1)!);
    expect(data.facets).toContain('bpm:' + bpm);
    expect(await preview(entry)).toMatchObject({ kind: 'song', bpm });
  });

  it('counts shared parts once and leaves unknown totals blank on older tree listings', async () => {
    const pcm = Float32Array.of(0.5, 0, -0.5, 0);
    const { event, files } = publications[0]!;
    const shared = { ...clip, audio: { sample: await sampleId(pcm), start: 0, frames: 2, gain: 0, bpm: base.bpm } };
    const p = { ...base, tracks: base.tracks.slice(0, 3).map((t, i) => ({
      ...t, instrument: { id: 'm' + i, kind: i === 2 ? neventEncode({ id: event.id }) : 'sampler', params: {} },
      slots: [i === 2 ? null : shared],
    })) };
    const input = await projectInput(p, 'days', { ...sources, getSample: async () => pcm,
      addressCopy: async () => ({ title: 'Brush', event, blobs: new Map(files.map(f => [f.sha256, new Uint8Array(f.bytes)])) }) });
    const listed = await projectAssets({ ...input, songPreview: undefined });
    // The sample file is visible here, but the module count lives inside addresses.json.
    expect(await preview((await signed(listed.at(-1)!)).entry)).toMatchObject({ samples: 1, modules: undefined });
    const song = [...input.song, ...Array.from({ length: limit.files }, (_, i) =>
      ({ path: 'blobs/' + i, mime: 'application/octet-stream', bytes: Uint8Array.of(i) }))];
    for (const songPreview of [input.songPreview, undefined]) {
      const assets = await projectAssets({ ...input, song, songPreview });
      const bundled = await withTrees(arrange(assets, 'public'), memoryBlobs());
      const { entry, data } = await signed(bundled.at(-1)!);
      expect(data.files.map(f => f.path)).toEqual(['project.json']);
      expect(await preview(entry)).toMatchObject({ kind: 'song', files: song.length, partial: false,
        modules: songPreview ? 2 : undefined, samples: songPreview ? 1 : undefined });
    }
  });

  it('labels file count and size as listed only when a tree omits a total', async () => {
    const input = await projectInput(base, 'days', sources);
    const song = (await projectAssets({ ...input, songPreview: undefined })).at(-1)!;
    for (const totals of [{}, { files: 7 }, { bytes: 100000 }]) {
      const tag = treeTag({ root: 'f'.repeat(64), encrypted: false, ...totals });
      const { entry, data } = await signed({ ...song, build: owner => [song.withTree!(owner, tag)] });
      expect(await preview(entry)).toMatchObject({ files: 1, bytes: data.files[0]!.size, partial: true,
        samples: undefined, modules: undefined });
    }
  });

  it('shows scene slots without claiming a timeline duration and omits free-form keys', async () => {
    const input = await projectInput({ ...scenes, context: { brief: { key: 'private note' } } }, 'days', sources);
    const { event, data } = await signed((await projectAssets(input)).at(-1)!);
    expect(data.duration).toBeUndefined();
    expect(data.facets).toContain('sig:3/4');
    expect(data.facets.some(f => f.startsWith('key:'))).toBe(false);
    expect(readActivity(event.tags)).toEqual({ kind: 'scenes', rows: [Uint8Array.of(1, 0, 1), Uint8Array.of(0, 1, 0)] });
    expect(activityTag(base, 0)).toBeUndefined();
    const full = activityTag({ ...scenes, tracks: Array(30).fill(tracks[0]) }, 0)!;
    expect(readActivity([full])!.rows).toHaveLength(16);
    for (const bad of [['activity', 'scenes', '1', '00000002'], ['activity', 'timeline', '33', '00000001'],
      ['activity', 'scenes', '2', 'fffffffff'], [...full, '00000001']]) expect(readActivity([bad])).toBeUndefined();
    expect(readActivity([full, full])).toBeUndefined();
  });

  it('leaves room for signing and omits all public hints on unlisted songs', async () => {
    const input = await projectInput(timeline, 'days', sources);
    const large = await projectAssets({ ...input, title: 'X'.repeat(32_000) });
    const { event } = await signed(large.at(-1)!);
    expect(JSON.stringify(event).length).toBeLessThan(limit.event);
    expect(readActivity(event.tags)).toBeUndefined();
    const unlisted = await withTrees(arrange(await projectAssets(input), 'unlisted'), memoryBlobs());
    expect(unlisted).toHaveLength(1);
    const template = unlisted[0]!.build(OLD.pubkey)[0]!;
    validateUnsigned(template);
    expect(template.tags.map(t => t[0])).toEqual(['d', 'via', 'alt']);
  });
});
