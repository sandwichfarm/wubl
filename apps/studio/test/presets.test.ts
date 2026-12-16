import { beforeEach, describe, expect, it } from 'vitest';
import type { ParamSpec } from '@wubl/protocol';
import { currentPreset, deletePreset, INIT, listPresets, presetName, presetNames, savePreset, search, stepPreset, userPresets } from '../src/presets.ts';

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k),
};
const specs = [{ id: 'cut', name: 'CUT', min: 0, max: 1, default: 0.5 }, { id: 'res', name: 'RES', min: 0, max: 1, default: 0.2 }] as unknown as ParamSpec[];
const ref = (params: Record<string, number>) => ({ id: 'x1', kind: 'acid', params });

describe('presets', () => {
  beforeEach(() => mem.clear());
  it('always offers INIT with every default', () => {
    expect(listPresets('acid', specs, undefined)).toEqual([{ name: INIT, params: { cut: 0.5, res: 0.2 }, user: false }]);
    expect(currentPreset(ref({}), specs, undefined)).toBe(INIT);
    expect(currentPreset(ref({ cut: 0.9 }), specs, undefined)).toBeNull();
  });
  it('saves, matches, steps and deletes user presets per kind', () => {
    expect(savePreset('acid', ' squelch ', { cut: 0.9, res: 0.8 }, undefined)).toBe('SQUELCH');
    expect(savePreset('acid', 'init', { cut: 1 }, undefined)).toBeNull();
    expect(Object.keys(userPresets('acid'))).toEqual(['SQUELCH']);
    expect(userPresets('poly')).toEqual({});
    const list = listPresets('acid', specs, undefined);
    expect(list.map((p) => p.name)).toEqual([INIT, 'SQUELCH']);
    expect(currentPreset(ref({ cut: 0.9, res: 0.8 }), specs, undefined)).toBe('SQUELCH');
    expect(stepPreset(list, INIT, 1)!.name).toBe('SQUELCH');
    expect(stepPreset(list, INIT, -1)!.name).toBe('SQUELCH');
    expect(stepPreset(list, null, 1)!.name).toBe(INIT);
    expect(deletePreset('acid', 'squelch')).toBe(true);
    expect(deletePreset('acid', 'squelch')).toBe(false);
    expect(mem.size).toBe(0);
  });
  it('names are upper case and short', () => { expect(presetName('  wide   glass pad and more ')).toBe('WIDE GLASS PAD A'); });
  it('searches modules and presets by every word', () => {
    savePreset('poly', 'glass pad', { cut: 0.1 }, undefined);
    const mods = [{ kind: 'poly', title: 'poly', role: 'instrument' as const }, { kind: 'reverb', title: 'reverb', role: 'effect' as const }];
    const hits = search('pad', mods, (k) => Object.keys(userPresets(k)));
    expect(hits).toEqual([{ kind: 'poly', title: 'poly', role: 'instrument', preset: 'GLASS PAD' }]);
    expect(search('effect', mods, () => []).map((h) => h.kind)).toEqual(['reverb']);
    expect(search('  ', mods, () => [])).toEqual([]);
  });

  // A module's factory presets come from its hello. Before they did, piano's twelve pianos were only in its own
  // surface and agents (presets list) saw nothing but INIT.
  const factory = [
    { name: 'BRIGHT', values: { cut: 0.9 }, note: 'Open filter.' },
    { name: 'FULL', values: { cut: 0.5, res: 0.2 } },
  ];
  it('lists factory presets after INIT and before the musician\'s, with their notes', () => {
    savePreset('acid', 'mine', { cut: 0.1 }, factory);
    const list = listPresets('acid', specs, factory);
    expect(list.map((p) => [p.name, p.user, !!p.factory])).toEqual([[INIT, false, false], ['BRIGHT', false, true], ['FULL', false, true], ['MINE', true, false]]);
    expect(list[1]!.note).toBe('Open filter.');
    expect(presetNames('acid', factory)).toEqual(['BRIGHT', 'FULL', 'MINE']);
  });
  it('matches a factory preset, preferring a named one over INIT when both fit', () => {
    expect(currentPreset(ref({ cut: 0.9 }), specs, factory)).toBe('BRIGHT');
    expect(currentPreset(ref({}), specs, factory)).toBe('FULL');
    expect(currentPreset(ref({}), specs, undefined)).toBe(INIT);
  });
  it('will not save over a factory preset, and a stale user copy of one is hidden', () => {
    expect(savePreset('acid', 'bright', { cut: 0.2 }, factory)).toBeNull();
    savePreset('acid', 'bright', { cut: 0.2 }, undefined);
    const list = listPresets('acid', specs, factory);
    expect(list.filter((p) => p.name === 'BRIGHT')).toHaveLength(1);
    expect(list.find((p) => p.name === 'BRIGHT')!.params).toEqual({ cut: 0.9 });
  });
});
