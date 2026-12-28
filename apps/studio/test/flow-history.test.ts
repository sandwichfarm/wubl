import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { emptyProject, type DevicePin, type DeviceRef } from '@wubl/engine';
import * as host from '@wubl/host';
import { archivePermit } from '@wubl/host/archive';
import { builtinPin } from '../src/builtin-projection.ts';
import { BUNDLED_WASM } from '../src/generated/wasm-devices.ts';
import * as modules from '../src/modules.ts';
import { packSong, unpackSong } from '../src/song-file.ts';
import { SAMPLE_RATE } from '../src/audio/backend.ts';
import { mountProcessor, pinOf, ProcessorAdmissions, processorSource, workerEligible } from '../src/audio/module-source.ts';
import { acceptsTorusControls, verifiedBuiltin } from '../src/audio/sessions.ts';
import { channel, instrument, playable, rig } from './simulated-studio.ts';

const brass = [
  '8ac83340255ab5f0795745f8c4ee6882d72fe677e847a89a15dfcc26e862a940',
  'b8bdf82d50be9ec29488aa8726d407c246f3c815c9a0dbe7ce28a4cdaa971821',
  'f6f25ad6c048b430e5adc72e599b6a540e487311cff72775772feaaf29f85844',
  'e651792075277eac1aec7aca13f1b2a4a3d9546a93f23c408da6d48daa5f4219',
  '5d41a2484d97d188e510ba8ed1f7fd104d4687e91290bd5f57d33946d03633cd',
  '4c61f06cf826b10ed1792e1326c1eb7ea076c0b4ad95cd3b7ebdf6ccf2e31364',
];
const pin = (hash: string, projection: DevicePin['projection'] = 'iframe'): DevicePin => ({ protocol: 'flow', projection, hash });
const ref = (kind: string, pin?: DevicePin): DeviceRef => ({ kind, pin, params: {}, id: 'song-' + kind });
const torus = pin('19be96dec75521d50aba0c179e5f4ad80763d2ace28d017ca5278ad02183f630');
const saturate = pin('ce78b7e10f29993aab5b24c556a953a4bfaab6f968ab8699e2094cd588e0e2f9', 'wasm');
const oldEffect = pin('2627c1944de47336df82be070a2954330b8ecb941ac4220d09013c05f9c2c456');

it.each(brass)('reopens Brass %s and a separately pinned compiled insert offline', async hash => {
  const project = playable(ref('brass', pin(hash)), [ref('fx-saturate', saturate)]);
  const file = packSong(project, {}, 'Versions');
  const track = unpackSong(file.bytes).project.tracks[0]!;
  const resolve = vi.fn();
  for (const device of [track.instrument!, track.effects[0]!]) {
    const source = await processorSource(device.kind, resolve, device.pin);
    const contents = source.projection === 'wasm' ? source.wasm : source.html;
    expect(createHash('sha256').update(contents).digest('hex')).toBe(device.pin!.hash);
    expect(pinOf(source)).toEqual(device.pin);
  }
  expect(resolve).not.toHaveBeenCalled();
  expect(file.modules).toBe(0);
});

it('keeps new selections on the current release and unpinned projects on their original binding', async () => {
  const newest = await processorSource('brass', vi.fn());
  expect(pinOf(newest)).toEqual(builtinPin('brass'));
  expect(archivePermit(newest)).toBeUndefined();
  const original = await processorSource('brass', vi.fn(), null);
  expect(original.protocol).toBe('napplet');
  expect(archivePermit(original)).toBeUndefined();
});

it('never repairs an unknown or missing local document with archived application bytes', async () => {
  const resolve = vi.fn();
  vi.spyOn(modules, 'loadLocalModule').mockResolvedValue(null);
  await expect(processorSource('missing', resolve)).rejects.toThrow(/unknown device/);
  await expect(processorSource('flow:' + torus.hash, resolve, torus)).rejects.toThrow(/not on this machine/);
  expect(resolve).not.toHaveBeenCalled();
});

it('stops when a selected registry is incomplete even if a different release is available', async () => {
  vi.resetModules();
  vi.doMock('../src/generated/legacy-devices.ts', () => ({ LEGACY_DEVICES: [] }));
  vi.doMock('../src/generated/wasm-devices.ts', async original => ({
    ...await original<typeof import('../src/generated/wasm-devices.ts')>(), BUNDLED_WASM: {},
  }));
  try {
    const isolated = await import('../src/audio/module-source.ts');
    await expect(isolated.processorSource('acid', vi.fn(), null)).rejects.toThrow(/original module is unavailable/);
    await expect(isolated.processorSource('acid', vi.fn(), builtinPin('acid', 'wasm'))).rejects.toThrow(/compiled module is unavailable/);
  } finally {
    vi.doUnmock('../src/generated/legacy-devices.ts');
    vi.doUnmock('../src/generated/wasm-devices.ts');
    vi.resetModules();
  }
});

it('cancels a retired historical selection during its asynchronous read without launching a stale guest', async () => {
  const device = ref('brass', pin(brass[0]!));
  let project = playable(device);
  const { studio } = rig(project);
  const mount = vi.spyOn(studio.host, 'mount');
  const open = vi.fn((candidate: DeviceRef, signal: AbortSignal) => studio['mountDevice'](candidate, signal));
  const gate = new ProcessorAdmissions(() => project, open);
  const pending = gate.launch(device);
  const signal = open.mock.calls[0]![1];
  gate.cancelSuperseded(new Map([[device.id, { ref: { ...device } }]]));
  expect(signal.aborted).toBe(false);
  project = emptyProject();
  gate.cancelSuperseded(new Map());
  expect(signal.aborted).toBe(true);
  await pending;
  expect(open).toHaveBeenCalledTimes(1);
  expect(mount).not.toHaveBeenCalled();
  expect(studio.failed.size).toBe(0);
});

it('uses the single fresh allocation from a current compiled registry and permits detachment', async () => {
  const getter = vi.spyOn(BUNDLED_WASM.acid!, 'wasm', 'get');
  const current = builtinPin('acid', 'wasm')!;
  const source = await processorSource('acid', vi.fn(), current);
  if (source.projection !== 'wasm') throw new Error('expected Wasm');
  expect(getter).toHaveBeenCalledTimes(1);
  expect(source.wasm).toBe(getter.mock.results[0]!.value);
  structuredClone(source.wasm, { transfer: [source.wasm.buffer] });
  expect(source.wasm.byteLength).toBe(0);
  const next = await processorSource('acid', vi.fn(), current);
  expect(createHash('sha256').update(next.wasm!).digest('hex')).toBe(current.hash);
});

it('never lends the shared signed-resolution backing to a caller', async () => {
  const wasm = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0);
  const hash = createHash('sha256').update(wasm).digest('hex');
  const signed = { ...pin(hash, 'wasm'), eventId: '4'.repeat(64) };
  const resolve = vi.fn().mockResolvedValue({ ...signed, wasm, title: 'Signed', dTag: '', fromCopy: true });
  const source = await processorSource('nevent1signed', resolve, signed);
  expect(source.fromCopy).toBe(true);
  expect(source.wasm).not.toBe(wasm);
  source.wasm!.fill(1);
  expect(createHash('sha256').update(wasm).digest('hex')).toBe(hash);
});

it('requires an exact built-in identity with no implicit repair or relay fallback', async () => {
  const resolve = vi.fn();
  for (const wrong of [pin('0'.repeat(64)), torus, pin(brass[0]!, 'wasm'), { ...pin(brass[0]!), eventId: '4'.repeat(64) }]) {
    await expect(processorSource('brass', resolve, wrong)).rejects.toThrow(/pin/);
  }
  const changed = { ...pin(brass[0]!) };
  const inFlight = processorSource('brass', resolve, changed);
  changed.hash = brass[1]!;
  await expect(inFlight).rejects.toThrow(/pin differs/);
  expect(resolve).not.toHaveBeenCalled();
});

it.each([
  { version: '7287ff31', torus, mediated: true },
  { version: '74a7b53c', torus: pin('c0815948c4baf228f17911187b69a9ee91ee53eff2d5b2372cb51450155b0974'), mediated: true },
  { version: '284ed64b', torus: pin('0f1868e12fa0e8798d10032a534bcc19d4b0ce794c6719771b61b2b9fa37a334'), mediated: false },
  { version: '5c79ae02', torus: pin('eeb0a111ae49f8f29b7a7d3f111d0abae00f91879540fe5b2362e234092f01a1'), mediated: true },
])('restores the original Torus presentation and control support for $version', async ({ torus, mediated }) => {
  const device = ref('torus', torus);
  const { studio } = rig(playable(device));
  const actual = channel(device.id, torus.hash);
  Object.assign(actual.handle, torus);
  const mounted = vi.spyOn(studio.host, 'mount').mockResolvedValue(actual.handle);
  const attach = vi.spyOn(studio['torus'].fullscreen, 'attach').mockImplementation(() => undefined);
  const source = await processorSource(device.kind, vi.fn(), torus);
  await mountProcessor(studio.host, 'trial', source, SAMPLE_RATE, { timeoutMs: 2000 });
  await studio['mountDevice'](device);
  actual.reply(instrument);
  actual.reply({ type: 'ready' });
  const session = studio.devices.get(device.id)!;
  expect(verifiedBuiltin(session)).toBe(true);
  expect(acceptsTorusControls(session)).toBe(mediated);
  const batch = studio.onParamBatch = vi.fn();
  const ordinary = studio.onSurfaceState = vi.fn();
  actual.reply({ type: 'state', id: 'surface', state: '{"recall":[],"setup":{"id":"custom-stage","probes":[{}]},"presets":[],"active":"test","slot":0}' });
  expect(batch).not.toHaveBeenCalled();
  expect(ordinary).not.toHaveBeenCalled();
  actual.reply({ type: 'state', id: 'surface', state: 'original' });
  expect(ordinary).toHaveBeenCalledExactlyOnceWith(device.id, 'original');
  if (mediated) expect(attach).toHaveBeenCalledExactlyOnceWith(actual.handle);
  else expect(attach).not.toHaveBeenCalled();
  expect(mounted).toHaveBeenCalledTimes(2);
  for (const [, bytes, options] of mounted.mock.calls) {
    expect(bytes).toBe(source.html);
    expect(options).toMatchObject({ applicationPin: torus.hash, interactive: mediated || !options.callerTimed, hash: torus.hash });
    expect(archivePermit(options.archiveSource!)).toMatchObject({ hash: torus.hash, interactive: true });
    expect(options.legacyInteractivePin).toBeUndefined();
  }
  expect(verifiedBuiltin({ ...session, handle: { ...actual.handle } })).toBe(false);
  for (const info of [
    { ...session.info, pin: { ...torus, eventId: 'f'.repeat(64) } }, { ...session.info, kind: 'acid' },
    { ...session.info, pin: pin(torus.hash, 'wasm') }, { ...session.info, pin: pin('0'.repeat(64)) },
  ]) expect(verifiedBuiltin({ ...session, info })).toBe(false);
});

it('denies a privileged remount of copied, edited, signed or local documents', async () => {
  const { studio } = rig();
  const source = await processorSource('torus', vi.fn(), torus);
  if (source.projection !== 'iframe') throw new Error('expected Torus HTML');
  const mounted = vi.spyOn(studio.host, 'mount').mockResolvedValue(channel('external').handle);
  const launch = (candidate: typeof source) => mountProcessor(studio.host, 'module', candidate, SAMPLE_RATE, {});
  await expect(launch({ ...source })).rejects.toThrow(/pin mismatch/);
  await expect(launch({ ...source, html: source.html + ' ' })).rejects.toThrow(/pin mismatch/);
  expect(mounted).not.toHaveBeenCalled();
  await launch({ ...source, address: 'nevent1signed', eventId: 'a'.repeat(64) });
  await launch({ ...source, address: 'flow:' + source.hash });
  for (const [, , options] of mounted.mock.calls) {
    expect(options.applicationPin).toBeUndefined();
    expect(options.interactive).not.toBe(true);
  }
});

it('reserves the worker only for the current independently approved frame build', async () => {
  const { studio } = rig();
  const current = builtinPin('fx-saturate')!;
  vi.spyOn(host, 'workerEligible').mockImplementation(hash => hash === current.hash);
  const allowed = ref('fx-saturate', current);
  expect(workerEligible(allowed)).toBe(true);
  expect(workerEligible(ref('nevent1signed', current))).toBe(false);
  for (const candidate of [undefined, saturate, oldEffect, { ...current, eventId: 'f'.repeat(64) }]) {
    expect(workerEligible(ref(allowed.kind, candidate))).toBe(false);
  }
  const mount = vi.spyOn(studio.host, 'mount').mockResolvedValue(channel('fx').handle);
  for (const saved of [oldEffect, saturate]) {
    const historical = await processorSource(allowed.kind, vi.fn(), saved);
    await expect(mountProcessor(studio.host, 'fx', historical, SAMPLE_RATE, { placement: 'worker' })).rejects.toThrow(/ineligible/);
  }
  expect(mount).not.toHaveBeenCalled();
  const source = await processorSource(allowed.kind, vi.fn(), current);
  await mountProcessor(studio.host, 'fx', source, SAMPLE_RATE, { placement: 'worker' });
  expect(mount.mock.calls[0]![2]).toMatchObject({ placement: 'worker', applicationPin: current.hash });
  const compiled = await processorSource(allowed.kind, vi.fn(), saturate);
  await mountProcessor(studio.host, 'fx', compiled, SAMPLE_RATE, { placement: 'frame' });
  expect(mount.mock.calls[1]![2]?.placement).toBeUndefined();
});
