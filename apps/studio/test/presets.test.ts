import { beforeEach, describe, expect, it } from 'vitest';
import type { ParamSpec } from '@wubl/protocol';
import { currentPreset, deletePreset, INIT, listPresets, presetName, savePreset, search, stepPreset, userPresets } from '../src/presets.ts';

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k),
};
const specs = [{ id: 'cut', name: 'CUT', min: 0, max: 1, default: 0.5 }, { id: 'res', name: 'RES', min: 0, max: 1, default: 0.2 }] as unknown as ParamSpec[];
const ref = (params: Record<string, number>) => ({ id: 'x1', kind: 'acid', params });

describe('presets', () => {
  beforeEach(() => mem.clear());
  it('always offers INIT with every default', () => {
    expect(listPresets('acid', specs)).toEqual([{ name: INIT, params: { cut: 0.5, res: 0.2 }, user: false }]);
    expect(currentPreset(ref({}), specs)).toBe(INIT);
    expect(currentPreset(ref({ cut: 0.9 }), specs)).toBeNull();
  });
  it('saves, matches, steps and deletes user presets per kind', () => {
    expect(savePreset('acid', ' squelch ', { cut: 0.9, res: 0.8 })).toBe('SQUELCH');
    expect(savePreset('acid', 'init', { cut: 1 })).toBeNull();
    expect(Object.keys(userPresets('acid'))).toEqual(['SQUELCH']);
    expect(userPresets('poly')).toEqual({});
    const list = listPresets('acid', specs);
    expect(list.map((p) => p.name)).toEqual([INIT, 'SQUELCH']);
    expect(currentPreset(ref({ cut: 0.9, res: 0.8 }), specs)).toBe('SQUELCH');
    expect(stepPreset(list, INIT, 1)!.name).toBe('SQUELCH');
    expect(stepPreset(list, INIT, -1)!.name).toBe('SQUELCH');
    expect(stepPreset(list, null, 1)!.name).toBe(INIT);
    expect(deletePreset('acid', 'squelch')).toBe(true);
    expect(deletePreset('acid', 'squelch')).toBe(false);
    expect(mem.size).toBe(0);
  });
  it('names are upper case and short', () => { expect(presetName('  wide   glass pad and more ')).toBe('WIDE GLASS PAD A'); });
  it('searches modules and presets by every word', () => {
    savePreset('poly', 'glass pad', { cut: 0.1 });
    const mods = [{ kind: 'poly', title: 'poly', role: 'instrument' as const }, { kind: 'reverb', title: 'reverb', role: 'effect' as const }];
    const hits = search('pad', mods, (k) => Object.keys(userPresets(k)));
    expect(hits).toEqual([{ kind: 'poly', title: 'poly', role: 'instrument', preset: 'GLASS PAD' }]);
    expect(search('effect', mods, () => []).map((h) => h.kind)).toEqual(['reverb']);
    expect(search('  ', mods, () => [])).toEqual([]);
  });
});
