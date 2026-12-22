import './nostr/no-network.ts';
import { expect, it, vi } from 'vitest';
import { emptyProject } from '@wubl/engine';
import { newAudioClip } from '../src/audio-clips.ts';
import { hex } from '../src/nostr/assets.ts';
import { assetKey } from '../src/nostr/ledger.ts';
import { CHUNK } from '../src/nostr/trees.ts';
import { host, identify, installPublishing, library, local, notify, pending, publishing, ready } from './nostr/publishing.ts';
import { until } from './nostr/fakes.ts';

// A recording just over one tree part. Its published WAV and the restored chunks are built for real.
const pcm = new Float32Array(CHUNK / Float32Array.BYTES_PER_ELEMENT + 2048);
const sample = 'sha256:' + hex(new Uint8Array(pcm.buffer));
vi.mock('../src/modules.ts', () => ({ listLocalModules: async () => [], loadLocalModule: async () => null }));
vi.mock('../src/samples.ts', () => ({
  listSamples: async () => [{ id: sample }],
  getSample: async (id: string) => id === sample ? pcm : null,
  sampleInfo: async (id: string) => id === sample ? { name: 'Room' } : null,
}));
vi.mock('../src/presets.ts', () => ({ userPresets: local.userPresets, presetKinds: () => library.presetKinds }));
vi.mock('../src/generated/devices.ts', () => ({ BUNDLED_DEVICES: [{ id: 'keys', role: 'instrument' }] }));
installPublishing({ studioSources: true });

it('plans stored recordings and presets outside the open project without contacting a signer', async () => {
  await ready();
  const hall = assetKey.preset('reverb', 'HALL');
  const recording = assetKey.sample(sample);
  expect(publishing.selectable.some(i => i.key === recording)).toBe(false);
  publishing.setScope('mine');
  await until(() => !publishing.loadingMine, 'stored recordings and presets', 3000);
  expect(publishing.selectable).toContainEqual(expect.objectContaining({ key: recording, title: 'Room' }));
  const dry = await publishing.dryRun(new Set([recording, hall]));
  expect(dry?.events.map(e => e.key).sort()).toEqual([hall, recording].sort());
  expect(dry?.events.find(e => e.key === hall)?.template.tags).toContainEqual(['l', 'role:effect', 'wubl']);
  expect(host.signer.signed).toEqual([]);
  expect(host.blossom.requests).toEqual([]);
});

it('recovers signed plain chunks from local audio when a song is reopened and resumed before replanning', async () => {
  const clip = newAudioClip('Room', { sample, start: 0, frames: pcm.length / 2, gain: 1, bpm: 120 }, 120, { id: 'take' });
  const tracks = host.project.tracks.map((t, i) => i ? t : { ...t, slots: [clip, ...t.slots.slice(1)] });
  const recorded = { ...host.project, tracks };
  host.project = recorded;
  await ready();
  const job = await pending();
  const chunks = job.files.filter(f => f.from);
  expect(chunks.map(f => f.from!.offset).sort((a, b) => a - b)).toEqual([0, CHUNK]);
  publishing.pause(job.id);
  const run = publishing.sign(job.id);
  await publishing.decide('sign');
  await until(() => !!publishing.progressJob?.entries.every(e => !!e.signed), 'signed recordings');
  const signed = host.signer.signed.map(e => e.id);
  identify(null);
  await run;
  host.projectId = 'bus';
  host.project = emptyProject('Night bus');
  await ready();
  expect(host.blossom.requests).toEqual([]);
  host.projectId = 'tram';
  host.project = recorded;
  notify();
  publishing.resumeAll();
  await until(() => publishing.progressJob?.stage === 'published', 'restored recording', 3000);
  expect(host.blossom.puts.map(p => p.sha).sort()).toEqual(job.files.map(f => f.sha).sort());
  expect(host.signer.signed.map(e => e.id)).toEqual(signed);
  expect(publishing.pending).toBeNull();
  host.projectId = 'bus';
  host.project = emptyProject('Night bus');
  await publishing.refresh();
  expect(publishing.projectState('tram')).toBe('published');
  expect(publishing.projectState('bus')).toBe('draft');
});
