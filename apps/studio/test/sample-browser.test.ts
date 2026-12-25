import { afterEach, expect, it, vi } from 'vitest';
import { sampleId } from '@wubl/engine/audio';
import { characterise } from '../src/analysis/sample.ts';
import { deletePreset, listPresets, presetKinds, savePreset, stepPreset } from '../src/presets.ts';
import { searchSamples } from '../src/sample-search.ts';
import { getSample, listSamples, putSample, regionMono, resetSampleMemory, sampleUsage } from '../src/samples.ts';
import { hat, tone } from './fixtures-samples.ts';

afterEach(() => {
  resetSampleMemory();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function measured(name: string, pcm: Float32Array) {
  const saved = await putSample(pcm, name);
  if (!saved.ok) throw new Error(saved.reason);
  return { ...saved.info, traits: characterise(pcm) };
}

it('ranks pitched samples within two semitones of the requested note ahead of unpitched sounds', async () => {
  const entries = await Promise.all([
    measured('target', tone(440, 0.4)), measured('lower', tone(415.305, 0.4)),
    measured('upper', tone(493.883, 0.4)), measured('outside', tone(523.251, 0.4)),
    measured('hat', hat()),
  ]);
  const hits = searchSamples(entries, { query: 'A4' });
  expect(hits.map(x => x.info.name)).toEqual(['target', 'lower', 'upper']);
  expect(hits.map(x => x.score)).toEqual([2, 1.25, 0.5]);
  expect(hits[0]!.why).toContain('A4');
});

it('separates a long low sine from a brief noisy transient by measured character', async () => {
  const pad = await measured('sine', tone(220, 2.2, { cut: 220, attack: 160 }));
  const tick = await measured('tick', hat());
  const top = (query: string) => searchSamples([tick, pad], { query })[0]!;
  const sustained = top('dark long tonal clean');
  const transient = top('bright punchy');
  expect(sustained.info).toBe(pad);
  expect(sustained.why).toEqual(expect.arrayContaining(['dark', 'long', 'tonal', 'clean']));
  expect(transient.info).toBe(tick);
  expect(transient.why).toEqual(expect.arrayContaining(['bright', 'punchy']));
  const hiss = await measured('hiss', tone(220, 0.25, { amp: 0, noise: 0.5 }));
  expect(searchSamples([pad, hiss], { query: 'noisy' })[0]!.info).toBe(hiss);
});

it('averages only the clipped stereo region when searching for slice points', () => {
  const pcm = Float32Array.of(1, 1, 0.5, -0.5, 0, -0.75);
  expect(regionMono(pcm, 1, 8)).toEqual(Float32Array.of(0, -0.375));
  expect(regionMono(pcm, 3, 10)).toHaveLength(0);
});

it('removes failed sample writes from usage, metadata and the PCM cache so a retry can succeed', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const transaction = vi.fn(() => { throw new DOMException('disk full', 'QuotaExceededError'); });
  vi.stubGlobal('indexedDB', { open() {
    const req = { result: { transaction }, onsuccess: () => undefined };
    queueMicrotask(() => req.onsuccess());
    return req;
  } });
  const pcm = hat();
  const id = await sampleId(pcm);
  expect(await putSample(pcm, 'Crash', { id })).toEqual({ ok: false, reason: 'could not store the sample: disk full' });
  expect(await listSamples()).toEqual([]);
  expect((await sampleUsage()).used).toBe(0);
  expect(await getSample(id)).toBeNull();
  expect(warn.mock.calls.map(c => c[0])).toEqual(['[wubl] sample store unavailable', '[wubl] could not keep sample']);
  vi.unstubAllGlobals();
  expect(await putSample(pcm, 'Crash', { id })).toMatchObject({ ok: true, existed: false });
  expect((await sampleUsage()).used).toBe(pcm.byteLength);
});

it('enumerates only module kinds with readable user presets and cycles all-identical patches', () => {
  const data = new Map([['wubl.presets.bad', '{'], ['wubl.presets.empty', '{}'], ['wubl.other', '{}']]);
  vi.stubGlobal('localStorage', {
    get length() { return data.size; },
    key: (i: number) => Array.from(data.keys())[i] ?? null,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
    removeItem: (k: string) => data.delete(k),
  });
  const specs = [{ id: 'level', name: 'LEVEL', min: 0, max: 1, default: 0.25 }];
  savePreset('keys', 'Quiet', { level: 0.25 }, undefined);
  expect(presetKinds()).toEqual(['keys']);
  const list = listPresets('keys', specs, undefined);
  expect(stepPreset(list, 'INIT', -1, specs)?.name).toBe('QUIET');
  expect(stepPreset(list, 'QUIET', 1, specs)?.name).toBe('INIT');
  expect(deletePreset('keys', 'Quiet')).toBe(true);
  expect(presetKinds()).toEqual([]);
});
