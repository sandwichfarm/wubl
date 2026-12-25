import { afterEach, expect, it, vi } from 'vitest';
import { moduleSource } from '../src/module-source.ts';
import { userPresets } from '../src/presets.ts';
import { install } from '../src/ui/e2e-hooks.ts';
import { presetGlyph, rootKind } from '../src/ui/nostr-state.ts';

type PlanRow = { key: string; kind: string; state: string; send: boolean };
type Write = (pcm: Float32Array, name: string) => Promise<{ ok: true; id: string } | { ok: false; reason: string }>;

const { account, lineage, publishing, putSample } = vi.hoisted(() => ({
  account: {},
  lineage: vi.fn(),
  publishing: {
    status: 'ready',
    plan: null as { items: PlanRow[] } | null,
    presetState: vi.fn(() => 'modified'),
    moduleState: vi.fn(() => 'modified'),
    refresh: vi.fn(),
  },
  putSample: vi.fn<Write>(),
}));

vi.mock('../src/modules.ts', async original => ({
  ...await original<typeof import('../src/modules.ts')>(), lineage,
}));
vi.mock('../src/samples.ts', () => ({ putSample }));
vi.mock('../src/nostr/account.svelte.ts', () => ({ account }));
vi.mock('../src/nostr/publishing.svelte.ts', () => ({ publishing }));
vi.mock('../src/nostr/discover.svelte.ts', () => ({ shown: { model: null } }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  publishing.plan = null;
});

function header() {
  const store = { loadBytes: vi.fn(), placeSample: vi.fn() };
  vi.stubGlobal('window', { __wubl: store });
  install();
  return { store, hooks: window.__wublE2E! };
}

it('files user presets under the oldest local ancestor after looking up a patched module once', async () => {
  const patch = 'sha256:' + 'a'.repeat(64);
  const parent = 'sha256:' + 'b'.repeat(64);
  const root = 'sha256:' + 'c'.repeat(64);
  const ready = Promise.resolve([patch, parent, root].map(kind => ({ kind })));
  lineage.mockReturnValueOnce(ready);
  expect(rootKind(patch)).toBe(patch);
  expect(rootKind(patch)).toBe(patch);
  await ready;
  expect(rootKind(patch)).toBe(root);
  expect(presetGlyph(patch, { name: 'WARM', user: true })).toBe('modified');
  expect(publishing.presetState).toHaveBeenCalledExactlyOnceWith(root, 'WARM');
  expect(presetGlyph(patch, { name: 'FACTORY' })).toBeNull();
  expect(publishing.moduleState).toHaveBeenCalledWith(patch, [parent, root]);
  expect(lineage).toHaveBeenCalledExactlyOnceWith(patch);
});

it('seeds the headless header with a read-only account, projects only public plan fields and clears on logout', async () => {
  const { hooks } = header();
  hooks.signIn({ name: 'Mixer', toPublish: 3 });
  expect(account).toMatchObject({ readOnly: true, profile: { name: 'Mixer' } });
  expect(publishing.plan).toMatchObject({ rollup: { state: 'draft', toPublish: 3 } });
  const items = [
    { key: 'preset:bass:SUB', kind: 'preset', state: 'modified', send: true },
    { key: 'module:bass', kind: 'module', state: 'built-in', send: false },
  ];
  publishing.plan = { items };
  publishing.refresh.mockResolvedValueOnce(publishing.plan);
  expect(await hooks.replan()).toBe(1);
  expect(hooks.planRows()).toEqual([
    { key: 'preset:bass:SUB', kind: 'preset', state: 'modified' },
    { key: 'module:bass', kind: 'module', state: 'built-in' },
  ]);
  hooks.signOut();
  expect(account).toMatchObject({ status: 'idle', pubkey: null, profile: {}, readOnly: false });
  expect(hooks.planRows()).toEqual([]);
});

it('seeds a local module with recoverable code and a preset for exactly its returned kind', async () => {
  const { store, hooks } = header();
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key),
    setItem: (key: string, value: string) => saved.set(key, value),
  });
  const kind = 'sha256:' + 'd'.repeat(64);
  const name = 'Keys & Pads';
  const code = 'wubl.runDevice({name: "Keys & Pads"})';
  store.loadBytes.mockResolvedValueOnce({ ok: true, kind, track: 2 });
  const result = await hooks.addModule({ name, code, track: 2 });
  expect(result).toEqual({ ok: true, kind });
  expect(store.loadBytes).toHaveBeenCalledExactlyOnceWith(expect.any(String), { title: name, track: 2 });
  expect(moduleSource({ html: store.loadBytes.mock.calls[0]![0] })).toBe(code);
  const params = { attack: 0.1 };
  expect(hooks.savePreset({ kind: result.kind!, name: '  soft ', params })).toBe('SOFT');
  expect(userPresets(kind)).toEqual({ SOFT: params });
});

it('places a decaying 48 kHz stereo tone only after storage succeeds and preserves failures at either stage', async () => {
  const { store, hooks } = header();
  const clip = { name: 'test tone', seconds: 0.01, track: 2, slot: 1 };
  putSample.mockResolvedValueOnce({ ok: false, reason: 'quota' }).mockResolvedValueOnce({ ok: true, id: 'pcm' });
  expect(await hooks.addSample(clip)).toEqual({ ok: false, reason: 'quota' });
  expect(store.placeSample).not.toHaveBeenCalled();
  store.placeSample.mockResolvedValueOnce({ ok: false, reason: 'occupied' });
  expect(await hooks.addSample(clip)).toEqual({ ok: false, id: 'pcm', reason: 'occupied' });
  expect(store.placeSample).toHaveBeenCalledExactlyOnceWith('pcm', 2, 1);
  const [pcm, name] = putSample.mock.calls[1]!;
  expect(name).toBe(clip.name);
  expect(pcm).toBeInstanceOf(Float32Array);
  expect(pcm).toHaveLength(960);
  const left = pcm.filter((_, i) => i % 2 === 0);
  expect(left).toEqual(pcm.filter((_, i) => i % 2 === 1));
  expect(Math.max(...left.slice(0, 100))).toBeGreaterThan(0.2);
  expect(Math.max(...left.slice(-100))).toBeLessThan(0.03);
});
