/**
 * Factory presets reach agents. A module once kept its presets only in its own surface (piano's twelve pianos,
 * prism's patches, squash's three buttons) and the `presets` tool, which only knows what the module's hello says,
 * listed nothing but INIT. These tests hold the whole path: every bundled device's hello is valid, any device that
 * keeps a preset list declares it in its definition, and the tool lists and applies piano's presets from its hello.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDeviceCore, type DeviceDefinition } from '../../../packages/device/src/core.ts';
import { checkHello, type Hello } from '@wubl/protocol';
import { emptyProject, type DeviceRef, type Project } from '@wubl/engine';
import { bindProject } from '../src/agent/args.ts';
import { bindReturns } from '../src/agent/routing.ts';
import { LIBRARY_TOOLS } from '../src/agent/tools-library.ts';
import { currentPreset, listPresets, stepPreset } from '../src/presets.ts';
import type { Store } from '../src/state.svelte.ts';
import { definition as piano } from '../../../devices/piano/src/device.ts';
import { PRESETS as PRISM_SURFACE } from '../../../devices/prism/src/presets.ts';

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k),
};

const helloOf = (def: DeviceDefinition): Hello => createDeviceCore(def, () => {}).hello;

const definitions = import.meta.glob<{ definition?: DeviceDefinition }>('../../../devices/*/src/device.ts', { eager: true });
const sources = import.meta.glob<string>('../../../devices/*/src/**/*.ts', { eager: true, query: '?raw', import: 'default' });
const idOf = (path: string) => /devices\/([^/]+)\//.exec(path)![1]!;

describe('bundled devices and their presets', () => {
  const defs = Object.entries(definitions).filter(([, m]) => m.definition).map(([path, m]) => [idOf(path), m.definition!] as const);

  it('finds the bundled devices', () => { expect(defs.length).toBeGreaterThan(30); });

  for (const [id, def] of defs) {
    it(`${id}: hello is valid, presets included`, () => {
      const h = checkHello(helloOf(def));
      expect(typeof h === 'string' ? h : 'ok').toBe('ok');
    });
  }

  // The guard: a device that keeps a factory preset list anywhere in its source (a `PRESETS` constant, the
  // convention every device so far has used) must also declare presets in its definition, or the shell, the
  // BROWSER and agents never see them.
  // Exempt only with a reason and an issue: what these devices call presets are not param values.
  const NOT_PARAM_PRESETS: Record<string, string> = { torus: 'scenes of bodies and launches, not param values (#95)' };
  const keepsList = new Set(Object.entries(sources).filter(([, src]) => /\bPRESETS\b/.test(src)).map(([path]) => idOf(path)));
  for (const id of [...keepsList].filter((d) => !(d in NOT_PARAM_PRESETS))) {
    it(`${id}: its PRESETS reach the shell through hello.presets`, () => {
      const def = defs.find(([d]) => d === id)?.[1];
      expect(def, `${id} has no definition in src/device.ts`).toBeDefined();
      expect(helloOf(def!).presets?.length ?? 0, `${id} keeps a PRESETS list but its definition declares no presets`).toBeGreaterThan(0);
    });
  }

  it('piano, prism and squash declare what their surfaces show', () => {
    expect([...keepsList].sort()).toEqual(expect.arrayContaining(['fx-squash', 'piano', 'prism']));
    expect(helloOf(piano).presets!.map((p) => p.name)).toContain('CONCERT GRAND');
    const prism = defs.find(([d]) => d === 'prism')![1];
    expect(helloOf(prism).presets!.map((p) => p.name)).toEqual(PRISM_SURFACE.map((p) => p.name).filter((n) => n !== 'INIT'));
  });
});

describe('the presets tool on piano', () => {
  const tool = LIBRARY_TOOLS.find((t) => t.name === 'presets')!;
  const hello = helloOf(piano);
  let project: Project;
  const sent: [string, string, number][] = [];
  const store = {
    get project() { return project; },
    track: 0,
    hello: (ref: DeviceRef | null) => (ref?.kind === 'piano' ? hello : null),
    edit(fn: (p: Project) => Project) { project = fn(project); },
    studio: { scheduler: { param: (id: string, k: string, v: number) => void sent.push([id, k, v]) }, helloOfKind: (k: string) => (k === 'piano' ? hello : undefined) },
    loaded: [],
  } as unknown as Store;
  const run = (a: Record<string, unknown>) => tool.run(store, a) as Record<string, unknown>;
  const inst = () => project.tracks[0]!.instrument!;

  beforeEach(() => {
    mem.clear(); sent.length = 0;
    const p = emptyProject();
    project = { ...p, tracks: p.tracks.map((t, i) => (i === 0 ? { ...t, instrument: { id: 'pn1', kind: 'piano', params: {} }, effects: [] } : t)) };
    bindProject(() => project); bindReturns(() => 0);
  });
  afterEach(() => { bindProject(null); });

  it('lists INIT and every factory piano, with its note', () => {
    const out = run({ action: 'list', track: 1, module: 1 }) as { presets: { name: string; factory?: boolean; note?: string }[]; current: string };
    const names = out.presets.map((p) => p.name);
    expect(names[0]).toBe('INIT');
    expect(names).toEqual(['INIT', ...hello.presets!.map((p) => p.name)]);
    expect(names.length).toBeGreaterThan(10);
    expect(out.presets.find((p) => p.name === 'FELT UPRIGHT')).toMatchObject({ factory: true, note: expect.stringContaining('felt') });
    expect(out.current).toBe('CONCERT GRAND'); // the defaults: named, not INIT
  });

  it('applies a factory piano by name (any case) and reports it as current', () => {
    expect(run({ action: 'apply', track: 1, module: 1, name: 'felt upright' })).toEqual({ applied: 'FELT UPRIGHT' });
    expect(inst().params.felt).toBe(85);
    expect(inst().params.size).toBe(0);
    expect(sent.some(([id, k, v]) => id === 'pn1' && k === 'felt' && v === 85)).toBe(true);
    expect((run({ action: 'list', track: 1, module: 1 }) as { current: string }).current).toBe('FELT UPRIGHT');
  });

  it('finds factory pianos in search and will not save over one', () => {
    const hits = (run({ action: 'search', query: 'honky' }) as { results: { kind: string; preset?: string }[] }).results;
    expect(hits).toContainEqual(expect.objectContaining({ kind: 'piano', preset: 'HONKY TONK' }));
    expect(() => run({ action: 'save', track: 1, module: 1, name: 'jazz club' })).toThrow(/factory/);
  });
});

describe('stepping through piano\'s presets in PARAMS', () => {
  const hello = helloOf(piano);
  beforeEach(() => mem.clear());
  // CONCERT GRAND is the defaults, the same values as INIT: stepping must not get stuck between the two.
  for (const dir of [1, -1] as const) {
    it(`${dir > 0 ? '▶' : '◀'} visits every distinct preset and comes back`, () => {
      const list = listPresets('piano', hello.params, hello.presets);
      const seen: string[] = [];
      let now = currentPreset({ id: 'p', kind: 'piano', params: {} }, hello.params, hello.presets)!;
      for (let k = 0; k < hello.presets!.length; k++) {
        const next = stepPreset(list, now, dir, hello.params)!;
        now = currentPreset({ id: 'p', kind: 'piano', params: next.params }, hello.params, hello.presets)!;
        seen.push(now);
      }
      expect(new Set(seen)).toEqual(new Set(hello.presets!.map((p) => p.name)));
      expect(seen.at(-1)).toBe('CONCERT GRAND');
    });
  }
});

