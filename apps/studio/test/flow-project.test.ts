import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { editModule, type DevicePin } from '@wubl/engine';
import { PROTOCOL_VERSION, type Hello } from '@wubl/protocol';
import { torusScene } from '@wubl/device-torus/performance';
import { pinOf } from '../src/audio/module-source.ts';
import { builtinPin } from '../src/builtin-projection.ts';
import { BUNDLED_DEVICES } from '../src/generated/devices.ts';
import { parseLocalKind } from '../src/module-kind.ts';
import { loadLocalModule } from '../src/modules.ts';
import { starterProject } from '../src/starter.ts';
import { moduleMenu } from '../src/ui/menus.ts';
import { song } from './agent-session.ts';

const tone = { id: 'tone', name: 'Tone', min: 0, max: 1, default: 0.3 };
const hello: Hello = {
  type: 'hello', protocol: PROTOCOL_VERSION, name: 'Voice', role: 'instrument',
  params: [tone], pages: [], encodings: ['f32'],
};
const effect: Hello = { ...hello, role: 'effect' };
const result = (pin: DevicePin, description = hello) => ({
  ok: true as const, hello: description, title: description.name, hash: pin.hash, pin,
});

function session() {
  const store = song();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
  vi.stubGlobal('indexedDB', undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const probe = vi.fn<typeof store.studio.probeSource>().mockImplementation(async src => result(pinOf(src)));
  store.studio.probeSource = probe;
  const surface = vi.spyOn(store, 'hello').mockReturnValue(hello);
  const flash = vi.spyOn(store, 'flash').mockImplementation(() => undefined);
  store.addDevice('acid');
  const { id } = store.selectedTrack.instrument!;
  store.edit(p => editModule(p, id, d => ({ ...d, params: { tone: 0.2 }, state: 'saved' })));
  return { store, probe, flash, surface, id, ref: store.selectedTrack.instrument! };
}

it('retains fifty library choices and selects only authenticated implementations by exact digest', async () => {
  const store = song();
  for (const track of starterProject().tracks) {
    for (const ref of [track.instrument, ...track.effects]) if (ref) expect(ref.pin).toEqual(store.builtinPin(ref.kind));
  }
  expect(new Set(BUNDLED_DEVICES.map(d => d.id)).size).toBe(50);
  const dual = BUNDLED_DEVICES.filter(d => builtinPin(d.id, 'wasm'));
  expect(dual.map(d => d.id).sort()).toEqual(['acid', 'fx-saturate']);
  for (const { id } of BUNDLED_DEVICES) {
    const pin = store.builtinPin(id)!;
    const source = await store.moduleBytes(id, pin);
    expect(pin).toEqual({ hash: createHash('sha256').update(source!.html!).digest('hex'), protocol: 'flow', projection: 'iframe' });
  }
  for (const { id } of dual) {
    const pin = store.builtinPin(id, 'wasm')!;
    const source = await store.moduleBytes(id, pin);
    expect(pin).toEqual({ hash: createHash('sha256').update(source!.wasm!).digest('hex'), protocol: 'flow', projection: 'wasm' });
    const old = await store.moduleBytes(id, null);
    expect(old?.protocol).toBe('napplet');
    expect(await store.moduleBytes(id, pinOf(old!))).toStrictEqual(old);
    expect(await store.moduleBytes(id, { ...pin, hash: old!.hash })).toBeNull();
  }
  expect(await store.moduleBytes('drums', builtinPin('acid', 'wasm'))).toBeNull();
  expect(builtinPin('__proto__')).toBeUndefined();
  expect(builtinPin('acid', JSON.parse('"unknown"'))).toBeUndefined();
});

it('applies an ordered 256-control preset to the project in one undo step', () => {
  const { store, ref, id } = session();
  const param = vi.fn();
  Object.assign(store.studio.scheduler, { param });
  const changes = Array.from({ length: 256 }, (_, i) => ({ id: 'knob' + i, value: (i + 1) / 256 }));
  const snapshot = vi.spyOn(store, 'edit');
  store.studio.onParamBatch!(id, changes);
  expect(snapshot).toHaveBeenCalledOnce();
  const updated = store.selectedTrack.instrument!;
  expect(updated.params).toEqual({ tone: 0.2, ...Object.fromEntries(changes.map(m => [m.id, m.value])) });
  expect(updated.state).toBe('saved');
  expect(param.mock.calls).toEqual(changes.map(m => [id, m.id, m.value]));
  store.undo();
  expect(store.selectedTrack.instrument).toEqual(ref);
  store.redo();
  expect(store.selectedTrack.instrument).toEqual(updated);
});

it('keeps knob drags separate from a preset and ignores changes to a frozen track', () => {
  const { store, id } = session();
  const param = vi.fn();
  const restoreState = vi.fn();
  Object.assign(store.studio, { restoreState });
  Object.assign(store.studio.scheduler, { param });
  store.studio.onSurfaceParam!(id, 'tone', 0.1);
  store.studio.onSurfaceParam!(id, 'tone', 0.4);
  store.studio.onSurfaceState!(id, 'drag');
  const before = store.selectedTrack.instrument!;
  expect(before).toMatchObject({ params: { tone: 0.4 }, state: 'drag' });
  const changes = [{ id: 'tone', value: 0.6 }];
  store.studio.onParamBatch!(id, changes);
  expect(store.selectedTrack.instrument!.params.tone).toBe(0.6);
  store.undo();
  expect(store.selectedTrack.instrument).toEqual(before);
  store.undo();
  expect(store.selectedTrack.instrument).toMatchObject({ params: { tone: 0.2 }, state: 'saved' });
  expect(restoreState).toHaveBeenCalledExactlyOnceWith(store.selectedTrack.instrument);
  vi.spyOn(store, 'frozenGuard').mockReturnValue(true);
  param.mockClear();
  store.studio.onParamBatch!(id, changes);
  store.studio.onSurfaceParam!(id, 'tone', 0.8);
  expect(store.selectedTrack.instrument!.params.tone).toBe(0.2);
  expect(param).not.toHaveBeenCalled();
});

it('keeps Torus edits 300 ms apart together and starts a new undo step after 301 ms', ({ onTestFinished }) => {
  const store = song();
  store.addDevice('torus');
  const { id } = store.selectedTrack.instrument!;
  const steps = store.undoCount;
  Object.assign(store.studio.scheduler, { param: vi.fn() });
  Object.assign(store.studio, { restoreState: vi.fn() });
  const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
  onTestFinished(() => { now.mockRestore(); });
  store.studio.onSurfaceParam!(id, 'voice', 3);
  now.mockReturnValue(1300);
  store.studio.onSurfaceState!(id, 'bell');
  now.mockReturnValue(1600);
  store.studio.onSurfaceParam!(id, 'grid', 12);
  const bell = store.selectedTrack.instrument!;
  expect(bell).toMatchObject({ params: { voice: 3, grid: 12 }, state: 'bell' });
  expect(store.undoCount).toBe(steps + 1);

  now.mockReturnValue(1901);
  store.studio.onSurfaceParam!(id, 'voice', 13);
  now.mockReturnValue(2201);
  store.studio.onSurfaceState!(id, 'aurora');
  const aurora = store.selectedTrack.instrument!;
  expect(aurora).toMatchObject({ params: { voice: 13 }, state: 'aurora' });
  expect(store.undoCount).toBe(steps + 2);
  store.undo();
  expect(store.selectedTrack.instrument).toEqual(bell);
  store.redo();
  expect(store.selectedTrack.instrument).toEqual(aurora);
});

it('commits the whole Torus scene before any scheduled echo, separately from adjacent edits', ({ onTestFinished }) => {
  const store = song();
  store.addDevice('torus');
  const { id } = store.selectedTrack.instrument!;
  const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
  onTestFinished(() => { now.mockRestore(); });
  const param = vi.fn();
  Object.assign(store.studio.scheduler, { param });
  Object.assign(store.studio, { restoreState: vi.fn() });
  store.studio.onSurfaceParam!(id, 'voice', 3);
  store.studio.onSurfaceState!(id, 'bell');
  const bell = store.selectedTrack.instrument!;
  const steps = store.undoCount;
  param.mockImplementation(() => {
    expect(store.selectedTrack.instrument).toMatchObject({ params: { voice: 13, grid: 26 }, state: 'aurora' });
    now.mockReturnValue(performance.now() + 900);
  });
  store.studio.onParamBatch!(id, [{ id: 'voice', value: 13 }, { id: 'grid', value: 26 }], 'aurora');
  const aurora = store.selectedTrack.instrument!;
  expect(param).toHaveBeenCalledTimes(3);
  expect(store.undoCount).toBe(steps + 1);
  store.studio.onParamBatch!(id, [], 'other scene');
  store.studio.onSurfaceState!(id, 'drag');
  expect(store.undoCount).toBe(steps + 3);
  store.undo();
  expect(store.selectedTrack.instrument!.state).toBe('other scene');
  store.undo();
  expect(store.selectedTrack.instrument).toEqual(aurora);
  store.undo();
  expect(store.selectedTrack.instrument).toEqual(bell);
  store.redo();
  expect(store.selectedTrack.instrument).toEqual(aurora);
});

it('records a Torus tilt at the host frame for that sample even when the reply is delayed', () => {
  const store = song();
  store.addDevice('torus');
  store.createClip(0, 0);
  store.rec = true;
  const tickAtFrame = vi.fn((frame: number) => frame + 100);
  const trackAt = vi.fn().mockReturnValue({ slot: 0, startTick: 100 });
  Object.assign(store.studio.scheduler, { tickAtFrame, trackAt });
  const before = { action: 'snapshot' as const, bodies: [], scene: torusScene() };
  const tilt = { action: 'scene' as const, scene: { ...before.scene, gy: 2 } };
  store.studio.onTorusGesture!(store.selectedTrack.instrument!.id, before, [tilt], 48);
  expect(tickAtFrame).toHaveBeenCalledExactlyOnceWith(48);
  expect(trackAt).toHaveBeenCalledExactlyOnceWith(0, 48);
  expect(store.selectedTrack.slots[0]!.torus?.events[0]).toMatchObject({ ...tilt, tick: 48 });
});

it('auditions the saved patch, remounts on the same ID and restores the exact implementation on undo and redo', async () => {
  const { store, ref, id, probe } = session();
  const pin = store.builtinPin('acid', 'wasm');
  const compiled = { ...ref, pin };
  vi.mocked(store.studio.syncDevices).mockClear();
  expect(await store.setProjection(id, 'wasm')).toBe(true);
  expect(probe).toHaveBeenCalledWith(await store.moduleBytes('acid', pin), { exercise: true, restore: ref });
  expect(store.selectedTrack.instrument).toStrictEqual(compiled);
  expect(await store.setProjection(id, 'wasm')).toBe(true);
  expect(probe).toHaveBeenCalledTimes(1);
  store.undo();
  expect(store.selectedTrack.instrument).toEqual(ref);
  store.redo();
  expect(store.selectedTrack.instrument).toEqual(compiled);
  expect(store.studio.syncDevices).toHaveBeenCalledTimes(3);
});

it('offers the Engine row only for the two dual builds with the selected choice checked', async () => {
  const { store, ref, surface, probe } = session();
  const engine = (slot: number, device = ref) => moduleMenu(store, 0, slot, device).flatMap(e =>
    'row' in e && e.label === 'Engine' ? e.row : []);
  expect(engine(0).map(e => [e.label, e.on])).toEqual([['HTML', true], ['WASM', false]]);
  expect(engine(0, { ...ref, kind: 'drums' })).toEqual([]);
  store.addDevice('fx-saturate', 0, 'wasm');
  const fx = store.selectedTrack.effects[0]!;
  expect(engine(1, fx).map(e => e.on)).toEqual([false, true]);
  surface.mockReturnValue(effect);
  probe.mockResolvedValueOnce(result(store.builtinPin(fx.kind)!, effect));
  const switcher = vi.spyOn(store, 'setProjection');
  engine(1, fx)[0]!.run();
  expect(await switcher.mock.results[0]!.value).toBe(true);
  expect(store.selectedTrack.effects[0]?.pin).toEqual(store.builtinPin(fx.kind));
});

it('preserves the live module if validation, binding, role, control or note-effect parity fails', async () => {
  const { store, ref, id, probe, flash } = session();
  const wasm = store.builtinPin('acid', 'wasm')!;
  probe.mockResolvedValueOnce({ ok: false, reason: 'failed trial' })
    .mockResolvedValueOnce(result(ref.pin!))
    .mockResolvedValueOnce(result(wasm, effect))
    .mockResolvedValueOnce(result(wasm, { ...hello, params: [{ ...tone, step: 0.1 }] }))
    .mockResolvedValueOnce(result(wasm, { ...hello, noteFx: [tone] }));
  vi.spyOn(store, 'moduleBytes').mockResolvedValueOnce(null);
  for (let i = 0; i < 6; i++) expect(await store.setProjection(id, 'wasm')).toBe(false);
  expect(flash).toHaveBeenCalledTimes(6);
  expect(store.selectedTrack.instrument).toBe(ref);
  expect(await store.setProjection('missing', 'wasm')).toBe(false);
  store.addDevice('drums');
  expect(await store.setProjection(store.selectedTrack.instrument!.id, 'wasm')).toBe(false);
});

it('rejects late replies after a newer choice, render lock or slot replacement', async () => {
  const { store, ref, id, probe, surface } = session();
  const pending = store.setProjection(id, 'wasm');
  expect(await store.setProjection(id, 'iframe')).toBe(true);
  expect(await pending).toBe(false);
  const during = store.setProjection(id, 'wasm');
  store.liveRender = true;
  expect(await during).toBe(false);
  store.liveRender = false;
  expect(store.selectedTrack.instrument).toBe(ref);
  surface.mockReturnValue(null);
  probe.mockResolvedValueOnce(result(store.builtinPin('acid', 'wasm')!, { ...hello, params: [] }));
  expect(await store.setProjection(id, 'wasm')).toBe(false);
  const replaced = store.setProjection(id, 'wasm');
  store.addDevice('drums');
  expect(await replaced).toBe(false);
});

it('keeps content, binding and source together for local placement, version swaps and the third inserted effect', async () => {
  const { store, id, probe } = session();
  const html = '<title>Hall</title>';
  const loaded = await store.loadBytes(html, { protocol: 'flow', source: html, sourceFormat: 'html', place: false });
  if (!loaded.ok) throw new Error(loaded.reason);
  const pin = parseLocalKind(loaded.kind);
  expect(await loadLocalModule(loaded.kind)).toMatchObject({ html, source: html, sourceFormat: 'html' });
  expect(await store.moduleBytes(loaded.kind, pin)).toMatchObject({ html, protocol: 'flow', projection: 'iframe' });
  expect(await store.moduleBytes(loaded.kind, null)).toBeNull();
  store.swapModule('acid', loaded.kind, [tone], id);
  expect(store.selectedTrack.instrument).toMatchObject({ id, pin, kind: loaded.kind, params: { tone: 0.2 } });
  store.addLoaded(store.loaded[0]!);
  expect(store.selectedTrack.instrument?.pin).toEqual(pin);
  store.addModuleAt('fx-saturate', { track: 0, slot: 1 });
  store.addDevice('fx-saturate');
  probe.mockImplementationOnce(async src => result(pinOf(src), effect));
  const wasm = Uint8Array.of(0, 97, 115, 109);
  const binary = await store.loadBytes(wasm, { protocol: 'flow' });
  if (!binary.ok) throw new Error(binary.reason);
  expect(store.deviceSlot).toBe(3);
  expect(store.selectedTrack.effects.map(d => d.pin)).toEqual([
    builtinPin('fx-saturate'), builtinPin('fx-saturate'), parseLocalKind(binary.kind),
  ]);
  expect(await store.moduleBytes(binary.kind)).toMatchObject({ wasm, protocol: 'flow', projection: 'wasm' });
});

it('remembers the signed event chosen in LOAD when reused from the library', async () => {
  const { store } = session();
  const address = 'nevent1example';
  const pin = { ...builtinPin('acid')!, eventId: '4'.repeat(64) };
  store.studio.probe = vi.fn().mockResolvedValue(result(pin));
  expect(await store.loadAddress('nostr:' + address)).toBe(true);
  expect(store.selectedTrack.instrument?.pin).toEqual(pin);
  store.addLoaded(store.loaded[0]!);
  expect(store.selectedTrack.instrument).toMatchObject({ kind: address, pin });
});

it.each([true, false])('refreshes the saved library row only after a new successful LOAD (previous pin: %s)', async pinned => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  const address = 'naddr1voice';
  const previous = { ...builtinPin('acid')!, eventId: '4'.repeat(64) };
  const latest = { ...builtinPin('drums')!, eventId: '5'.repeat(64) };
  const first = song();
  first.studio.probe = vi.fn().mockResolvedValue(result(previous));
  expect(await first.loadAddress(address)).toBe(true);
  if (!pinned) storage.set('wubl.loaded', JSON.stringify([{ ...first.loaded[0], pin: undefined }]));

  const current = song();
  const saved = current.loaded[0]!;
  expect(saved.pin).toEqual(pinned ? previous : undefined);
  current.studio.probe = vi.fn().mockResolvedValueOnce({ ok: false, reason: 'invalid signature' })
    .mockResolvedValue(result(latest, { ...effect, name: 'Echo', color: '#123456' }));
  expect(await current.loadAddress(address)).toBe(false);
  expect(current.loaded[0]).toBe(saved);
  expect(song().loaded[0]).toEqual(saved);
  expect(await current.loadAddress('nostr:' + address)).toBe(true);
  expect(current.selectedTrack.effects[0]).toMatchObject({ kind: address, pin: latest });
  expect(current.loaded).toEqual([{ address, title: 'Echo', role: 'effect', color: '#123456', pin: latest }]);
  expect(first.selectedTrack.instrument?.pin).toEqual(previous);

  const reopened = song();
  expect(reopened.loaded).toEqual(current.loaded);
  reopened.addLoaded(reopened.loaded[0]!);
  expect(reopened.selectedTrack.effects[0]).toMatchObject({ kind: address, pin: latest });
});
