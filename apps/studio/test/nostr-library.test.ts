import './nostr/no-network.ts';
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { emptyProject } from '@wubl/engine';
import { projectAssets } from '../src/nostr/assets.ts';
import { libraryInput, projectInput, type LocalModuleLike, type ProjectSources } from '../src/nostr/project-assets.ts';
import { wouldSend } from '../src/nostr/derive.ts';

const kindOf = (html: string) => `sha256:${createHash('sha256').update(html, 'utf8').digest('hex')}`;
const V1 = '<!doctype html><title>tape v1</title>', V2 = '<!doctype html><title>tape v2</title>', PAD = '<!doctype html><title>pad</title>';
const K1 = kindOf(V1), K2 = kindOf(V2), KP = kindOf(PAD);
const MODS: Record<string, LocalModuleLike> = {
  [K1]: { html: V1, title: 'Tape', at: 1 },
  [K2]: { html: V2, title: 'Tape II', parent: K1, at: 2 },
  [KP]: { html: PAD, title: 'glass pad', at: 3 },
};
const SAMPLE = 'sha256:' + 'ab'.repeat(32);
const sources = (): ProjectSources => ({
  loadModule: async k => MODS[k] ?? null,
  getSample: async id => id === SAMPLE ? new Float32Array([0, 0.5, -0.5, 0]) : null,
  sampleInfo: async id => id === SAMPLE ? { name: 'vinyl-dust' } : null,
  userPresets: k => k === K2 ? { WARM: { drive: 0.4 } } : k === 'keys' ? { DUSTY: { tone: 0.2 } } : {},
});

describe('EVERYTHING OF MINE: what this browser keeps', () => {
  it('lists the latest version of each local module under its root, samples and user presets; no song, nothing built-in', async () => {
    const input = await libraryInput(sources(), { modules: [K1, K2, KP, 'address:naddr1x', 'keys'], samples: [SAMPLE, 'sha256:' + 'cd'.repeat(32)], presetKinds: [K2, 'keys'] });
    expect(input.missing).toEqual(['sha256:' + 'cd'.repeat(32)]);
    const assets = (await projectAssets(input)).filter(a => a.kind !== 'song');
    const mods = assets.filter(a => a.kind === 'module');
    expect(mods.map(m => m.key).sort()).toEqual([`module:${K1}`, `module:${KP}`].sort());
    expect(mods.find(m => m.key === `module:${K1}`)!.title).toBe('Tape II');
    expect(mods.every(m => !m.builtIn && !m.fromOthers)).toBe(true);
    expect(assets.filter(a => a.kind === 'sample').map(a => a.title)).toEqual(['vinyl-dust']);
    expect(assets.filter(a => a.kind === 'preset').map(a => a.key).sort()).toEqual([`preset:${K1}:WARM`, 'preset:keys:DUSTY'].sort());
    expect(assets.every(a => wouldSend(a, {}))).toBe(true);
  });

  it('keys match the ones a song uses, so states line up', async () => {
    const p = emptyProject('tram');
    const song = { ...p, tracks: p.tracks.map((t, i) => i === 0 ? { ...t, effects: [{ id: 'e', kind: K2, params: {} }] } : t) };
    const fromSong = await projectAssets(await projectInput(song, 'tram', sources()));
    const lib = await projectAssets(await libraryInput(sources(), { modules: [K1, K2], samples: [], presetKinds: [K2] }));
    const key = (as: typeof lib, kind: string) => as.find(a => a.kind === kind)!.key;
    expect(key(lib, 'module')).toBe(key(fromSong, 'module'));
    expect(key(lib, 'module')).toBe(`module:${K1}`);
    expect(key(lib, 'preset')).toBe(key(fromSong, 'preset'));
  });

  it('an instrument preset kept outside the song reads the same as in the song: published there, not MODIFIED here', async () => {
    const p = emptyProject('tram');
    // K2 plays as the track's instrument in the song; outside a song only its hello says so.
    const song = { ...p, tracks: p.tracks.map((t, i) => i === 0 ? { ...t, instrument: { id: 'i', kind: K2, params: {} } } : t) };
    const fromSong = await projectAssets(await projectInput(song, 'tram', sources()));
    const published = fromSong.find(a => a.kind === 'preset')!;
    for (const role of [undefined, 'instrument' as const]) {
      const src = { ...sources(), role: () => role };
      const lib = await projectAssets(await libraryInput(src, { modules: [K1, K2], samples: [], presetKinds: [K2] }));
      const preset = lib.find(a => a.kind === 'preset')!;
      expect(preset.key).toBe(published.key);
      expect(preset.contentHash).toBe(published.contentHash);
    }
    // The event itself carries the module's own role when it is known.
    const known = await projectAssets(await libraryInput({ ...sources(), role: () => 'instrument' }, { modules: [K1, K2], samples: [], presetKinds: [K2] }));
    const tags = known.find(a => a.kind === 'preset')!.build('f'.repeat(64), 1)[0]!.tags;
    expect(tags.some(t => t.includes('role:instrument'))).toBe(true);
  });

  it('a clip that sits in several slots is one item (scenes share it), so plan rows keep unique keys', async () => {
    const p = emptyProject('tram');
    const clip = { id: 'riff', name: 'RIFF', lengthTicks: 96, notes: [{ tick: 0, dur: 24, pitch: 60, vel: 100 }] };
    const song = { ...p, tracks: p.tracks.map((t, i) => i === 0 ? { ...t, slots: t.slots.map((_, s) => s < 3 ? clip : null) } : t) };
    const input = await projectInput(song as typeof p, 'tram', sources());
    expect(input.clips?.map(c => c.id)).toEqual(['riff']);
    const keys = (await projectAssets(input)).map(a => a.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
