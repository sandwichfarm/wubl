import { expect, it, vi } from 'vitest';
import { editModule, MASTER_CHAIN, type DevicePin, type DeviceRef } from '@wubl/engine';
import { torusScene } from '@wubl/device-torus/performance';
import type { DeviceHandle } from '@wubl/host';
import type { Hello } from '@wubl/protocol';
import { BLOCK, SAMPLE_RATE } from '../src/audio/backend.ts';
import { builtinPin } from '../src/builtin-projection.ts';
import { attach, channel, instrument, playable, rig } from './simulated-studio.ts';

const effect: Hello = { ...instrument, role: 'effect', name: 'Saturate' };
const pcm = (n: number) => new Float32Array(BLOCK * 2).fill(n);
const block = (t0: number, value: number) => ({ type: 'block', t0, frames: BLOCK, pcm: pcm(value) });
const device = (kind: string, projection: DevicePin['projection'], id = kind): DeviceRef =>
  ({ id, kind, pin: builtinPin(kind, projection), params: { volume: 0.5 }, state: 'saved' });
const acid = device('acid', 'iframe');
const saturate = device('fx-saturate', 'wasm');
const compiled = device('acid', 'wasm');

it('contains a refused master pull at the destination when the last contributor replies', async () => {
  const song = playable(acid);
  const other = { ...compiled, id: 'other' };
  const tracks = song.tracks.with(1, { ...song.tracks[1]!, instrument: other });
  const master = device('fx-squash', 'iframe');
  const { studio } = rig({ ...song, tracks, masterEffects: [master] });
  const output = vi.spyOn(studio.audio, 'send');
  const a = await attach(studio, acid);
  const b = await attach(studio, other);
  const fx = await attach(studio, master, { ...effect, name: 'Squash' });
  fx.send.mockImplementationOnce(() => { throw Error('master rejected work'); });
  const plan = studio.scheduler.next(false);
  studio['dispatch'](plan, performance.now());
  a.reply(block(plan.t0, 0.25));
  expect(() => b.reply(block(plan.t0, 0.5))).not.toThrow();
  expect(fx.session.info).toMatchObject({ status: 'stopped', error: expect.stringContaining('master rejected work') });
  expect([a.session.info.status, b.session.info.status]).toEqual(['streaming', 'streaming']);
  expect(output.mock.calls.flatMap(([m]) => m.t === 'blk' ? [m.track] : [])).toEqual([0, 1]);
  expect([a.session.outstanding, b.session.outstanding, fx.session.outstanding]).toEqual([0, 0, 0]);
  expect(studio['jobs'].size).toBe(0);
  expect(studio['buses'].size).toBe(0);
  expect(studio['governor'].inFlightSince(0)).toBe(0);
  expect(studio.routingDiagnostics.lostBlocks).toBe(1);
});

it('delivers the same source block to the other sidechain receiver after a refusal', async () => {
  const song = playable(acid);
  const receivers = ['broken', 'healthy'].map(id =>
    ({ ...device('op1-vocoder', 'iframe', id), sidechain: song.tracks[0]!.id }));
  const tracks = song.tracks.map((t, i) => receivers[i - 1] ? { ...t, instrument: receivers[i - 1]! } : t);
  const { studio } = rig({ ...song, tracks });
  const source = await attach(studio, acid);
  const broken = await attach(studio, receivers[0]!, { ...instrument, sidechain: true });
  const healthy = await attach(studio, receivers[1]!, { ...instrument, sidechain: true });
  broken.send.mockImplementationOnce(() => { throw Error('sidechain rejected work'); });
  const plan = studio.scheduler.next(false);
  studio['dispatch'](plan, performance.now());
  source.reply(block(plan.t0, 0.25));
  expect(broken.session.info).toMatchObject({ status: 'stopped', error: expect.stringContaining('sidechain rejected work') });
  expect(broken.session.outstanding).toBe(0);
  expect(healthy.send.mock.lastCall![0]).toMatchObject({ type: 'render', t0: plan.t0, sidechain: pcm(0.25) });
  healthy.reply(block(plan.t0, 0.125));
  expect(studio['sidechains'].pending).toBe(0);
  expect(studio['jobs'].size).toBe(0);
  expect(studio['governor'].inFlightSince(0)).toBe(0);
});

it('releases pending insert requests without replaying refused events or accepting late replies', async () => {
  const { studio } = rig(playable(acid, [saturate]), true);
  vi.spyOn(studio.host, 'sendChain').mockReturnValue(false);
  const source = await attach(studio, acid);
  const fx = await attach(studio, saturate, effect);
  const discarded = vi.spyOn(fx.session.recovery!.events, 'discarded');
  const first = studio.scheduler.next(false);
  const second = studio.scheduler.next(false);
  for (const plan of [first, second]) studio['dispatch'](plan, performance.now());
  source.reply(block(first.t0, 0.25));
  expect(fx.session.outstanding).toBe(1);
  fx.send.mockImplementationOnce(() => { throw 'insert rejected work'; });
  source.reply(block(second.t0, 0.5));
  expect(fx.session.info).toMatchObject({ status: 'stopped', error: expect.stringContaining('insert rejected work') });
  expect(discarded).toHaveBeenCalledWith(first.t0);
  expect(discarded).toHaveBeenCalledWith(second.t0);
  expect(studio.routingDiagnostics).toMatchObject({ lostBlocks: 2, cancelledChains: 0 });
  expect(studio['jobs'].size).toBe(0);
  expect(studio['governor'].inFlightSince(0)).toBe(0);
  fx.reply(block(first.t0, 0.125));
  expect(fx.session.outstanding).toBe(0);
  expect(fx.session.blocks).toBe(0);
  expect(source.session.blocks).toBe(2);
});

it('delivers one preset only from an active FLOW session and rejects stale or malformed edits', async () => {
  const { studio } = rig(playable(acid));
  const port = await attach(studio, acid);
  const preset = vi.fn();
  const scalar = vi.fn();
  studio.onParamBatch = preset;
  studio.onSurfaceParam = scalar;
  const changes = [{ id: 'volume', value: 0.3 }, { id: 'tone', value: 0.2 }];
  const batch = { type: 'param.batch', changes };
  port.reply(batch);
  Object.assign(port.handle, { protocol: 'flow' });
  port.session.ready = false;
  port.reply(batch);
  port.session.ready = true;
  port.reply({ ...batch, changes: [...changes, changes[0]] });
  expect(preset).not.toHaveBeenCalled();
  port.reply(batch);
  expect(preset).toHaveBeenCalledExactlyOnceWith(acid.id, changes);
  expect(scalar).not.toHaveBeenCalled();
  port.reply({ type: 'param', id: 'tone', value: 0.1 });
  expect(scalar).toHaveBeenCalledExactlyOnceWith(acid.id, 'tone', 0.1);
  studio.devices.delete(acid.id);
  port.reply(batch);
  expect(preset).toHaveBeenCalledOnce();
});

it.each([0, 1])('delivers the exact pre-fader block from frozen track %i to every receiver at the same frame', async source => {
  const song = playable(compiled, [saturate]);
  const sample = 'sha256:' + '8'.repeat(64);
  const track = { ...song.tracks[0]!, id: 'sender', mute: true, frozen: { sample, frames: BLOCK, at: 1 } };
  const receivers = [device('op1-vocoder', 'iframe'), { ...acid, id: 'legacy', pin: undefined }].map(ref => ({ ...ref, sidechain: track.id }));
  const tracks = receivers.map((instrument, index) => ({ ...song.tracks[index + 1]!, instrument }));
  const { studio } = rig({ ...song, tracks: tracks.toSpliced(source, 0, track) });
  const saved = pcm(0.375);
  studio.holdFrozen(sample, saved);
  for (const ref of receivers) {
    const port = await attach(studio, ref, { ...instrument, sidechain: true });
    port.respond(({ sidechain }) => sidechain instanceof Float32Array ? sidechain.slice() : pcm(0));
  }
  const outs = [0, 1, 2].map(index => ({ only: new Set([index]), tap: 'post-fx' as const }));
  const bounce = await studio.renderBuffers({ endTick: 12 }, 0, outs);
  expect(bounce.pcm[source]![0]).toBe(0.375);
  for (const signal of bounce.pcm) expect(signal).toEqual(bounce.pcm[source]);
  expect(studio['sidechains'].pending).toBe(0);
});

it.each([
  ['iframe', 'iframe'], ['wasm', 'iframe'], ['iframe', 'wasm'], ['wasm', 'wasm'],
] as const)('mounts and routes approved %s to %s in the same live and offline graph', async (first, second) => {
  const voice = device('acid', first);
  const drive = device('fx-saturate', second);
  const { studio } = rig(playable(voice, [drive]));
  const sent = vi.spyOn(studio.audio, 'send');
  const a = await attach(studio, voice);
  const b = await attach(studio, drive, effect);
  for (const [i, ref] of [voice, drive].entries()) {
    const [id, bytes, opts] = vi.mocked(studio.host.mount).mock.calls[i]!;
    expect(id).toBe(ref.id);
    expect(opts).toMatchObject({ protocol: 'flow', rate: SAMPLE_RATE, hash: ref.pin!.hash, applicationPin: ref.pin!.hash });
    expect(bytes instanceof Uint8Array).toBe(ref.pin!.projection === 'wasm');
    expect(studio.deviceInfo(id)?.pin).toEqual(ref.pin);
  }
  const plan = studio.scheduler.next(false);
  studio['dispatch'](plan, performance.now());
  a.reply(block(plan.t0, 0.375));
  expect(b.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'render', t0: plan.t0, input: pcm(0.375) }), true);
  b.reply(block(plan.t0, 0.125));
  const mixed = sent.mock.calls.flatMap(([m]) => m.t === 'blk' ? [m.data[0]] : []);
  expect(mixed).toEqual([0.125]);
  a.respond(() => pcm(0.375));
  b.respond(() => pcm(0.125));
  const only = new Set([0]);
  const out = await studio.renderBuffers({ endTick: 12 }, 0, [{ only, tap: 'post-fx' }], undefined, { isolate: only });
  expect(out.skipped).toEqual([]);
  expect(out.pcm[0]![0]).toBe(0.125);
});

it('drops an interrupted effect chain without leaking its dry signal to a sidechain or the master', async () => {
  const other = { ...device('acid', 'wasm', 'second'), sidechain: 'source' };
  const song = playable(acid, [saturate]);
  const tracks = [
    { ...song.tracks[0]!, id: 'source' },
    { ...song.tracks[1]!, instrument: other },
  ];
  const { studio } = rig({ ...song, tracks });
  const sent = vi.spyOn(studio.audio, 'send');
  const a = await attach(studio, acid);
  const b = await attach(studio, other, { ...instrument, sidechain: true });
  const plan = studio.scheduler.next(false);
  studio['dispatch'](plan, performance.now());
  a.reply(block(plan.t0, 0.75));
  expect(studio['sidechains'].pending).toBe(0);
  b.reply(block(plan.t0, 0.25));
  expect(studio['jobs'].size).toBe(0);
  expect(sent.mock.calls.flatMap(([m]) => m.t === 'blk' ? [[m.track, m.data[0]]] : [])).toEqual([[1, 0.25]]);
  expect(studio.routingDiagnostics.cancelledChains).toBe(1);
});

it('stops a master bus with an unavailable pin and renders through explicit bypass only', () => {
  const song = playable(acid);
  const { studio } = rig({ ...song, masterEffects: [saturate] });
  const sent = vi.spyOn(studio.audio, 'send');
  studio['startBus'](MASTER_CHAIN, 0, pcm(0.25));
  expect(studio.routingDiagnostics.cancelledChains).toBe(1);
  expect(sent.mock.calls.some(([m]) => m.t === 'blk')).toBe(false);
  studio.setProject({ ...song, masterEffects: [{ ...saturate, bypass: true }] });
  studio['startBus'](MASTER_CHAIN, BLOCK, pcm(0.5));
  expect(sent.mock.calls.flatMap(([m]) => m.t === 'blk' ? [m.data[0]] : [])).toEqual([0.5]);
});

it('retires old replies for a reused slot and never feeds the new effect an old block', async () => {
  const song = playable(acid, [saturate]);
  const { studio } = rig(song);
  const a = await attach(studio, acid);
  const old = await attach(studio, saturate, effect);
  const plan = studio.scheduler.next(false);
  studio['dispatch'](plan, performance.now());
  const replacement = channel(saturate.id);
  vi.mocked(studio.host.mount).mockResolvedValueOnce(replacement.handle);
  studio.setProject(editModule(song, saturate.id, ref => ({ ...ref, pin: builtinPin(ref.kind) })));
  const sync = studio.syncDevices();
  await vi.advanceTimersByTimeAsync(610);
  await sync;
  expect(old.close).toHaveBeenCalledOnce();
  replacement.reply(effect);
  replacement.reply({ type: 'ready' });
  studio['keepUnsentEdits']({
    effects: [saturate], fxEvents: [[{ kind: 'param', id: 'volume', value: 0.5, t: 0 }]],
  }, 0);
  expect(studio.devices.get(saturate.id)?.missedParams).toBeUndefined();
  studio.onSurfaceParam = vi.fn();
  old.reply({ type: 'param', id: 'volume', value: 1 });
  old.reply({ type: 'fault', message: 'late' });
  a.reply(block(plan.t0, 0.2));
  expect(studio.onSurfaceParam).not.toHaveBeenCalled();
  expect(studio.deviceInfo(saturate.id)?.status).toBe('streaming');
  expect(replacement.send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'render' }), expect.anything());
  expect(studio['jobs'].size).toBe(0);
});

it.each(['abort', 'resolve'])('supersedes a pending admission on a projection change even on late %s', async mode => {
  const { studio } = rig(playable(acid));
  const first = channel(acid.id);
  const second = channel(acid.id);
  const launch = Promise.withResolvers<DeviceHandle>();
  const mount = vi.spyOn(studio.host, 'mount').mockImplementationOnce(() => launch.promise).mockResolvedValueOnce(second.handle);
  const original = studio.syncDevices();
  await vi.advanceTimersByTimeAsync(0);
  const { signal } = mount.mock.calls[0]![2]!;
  expect(signal?.aborted).toBe(false);
  studio.setProject(playable(compiled));
  const swap = studio.syncDevices();
  expect(signal?.aborted).toBe(true);
  if (mode === 'abort') launch.reject(new DOMException('launch aborted', 'AbortError'));
  else launch.resolve(first.handle);
  await vi.advanceTimersByTimeAsync(610);
  await Promise.all([original, swap]);
  expect(first.close).toHaveBeenCalledTimes(mode === 'abort' ? 0 : 1);
  expect(studio.deviceInfo(acid.id)?.pin).toEqual(compiled.pin);
  second.reply(instrument);
  second.reply({ type: 'ready' });
  expect(second.send).toHaveBeenCalledWith({ type: 'state.set', state: { params: compiled.params, device: compiled.state } });
  expect(studio['mounting'].size).toBe(0);
});

it('keeps a hash mismatch stopped through reload and allows only an explicit repaired pin', async () => {
  const broken = { ...compiled, pin: { ...compiled.pin!, hash: '0'.repeat(64) } };
  const { studio } = rig(playable(broken));
  const mount = vi.spyOn(studio.host, 'mount');
  for (const operation of [() => studio.syncDevices(), () => studio.reload(compiled.id)]) {
    const done = operation();
    // A pin missing from the current set is checked against the lazy archive.
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(610);
    await done;
    expect(studio.deviceInfo(compiled.id)).toMatchObject({ pin: broken.pin, status: 'stopped', error: expect.stringMatching(/pin/) });
  }
  expect(mount).not.toHaveBeenCalled();
  studio.setProject(playable(compiled));
  const port = await attach(studio, compiled);
  const surface = {} as HTMLElement;
  Object.assign(port.handle, { surface });
  expect(studio.frameOf(compiled.id)).toBe(surface);
  expect(studio.deviceInfo(compiled.id)).toMatchObject({ pin: compiled.pin, status: 'streaming' });
});

it('mediates Torus fullscreen and tilt only while the bundled FLOW instrument is active', async () => {
  const ref = device('torus', 'iframe');
  const { studio } = rig(playable(ref));
  const fullscreen = studio['torus'].fullscreen;
  const motion = studio['torus'].motion;
  const attached = vi.spyOn(fullscreen, 'attach');
  const toggle = vi.spyOn(fullscreen, 'request').mockImplementation(() => undefined);
  const tilt = vi.spyOn(motion, 'request').mockImplementation(() => undefined);
  const stop = vi.spyOn(motion, 'close');
  const port = await attach(studio, ref);
  expect(attached).toHaveBeenCalledExactlyOnceWith(port.handle);
  port.reply({ type: 'motion', enabled: 1 });
  port.reply({ type: 'fullscreen', enabled: true });
  port.reply({ type: 'motion', enabled: false });
  expect(toggle).toHaveBeenCalledExactlyOnceWith(port.handle, true);
  expect(tilt).toHaveBeenCalledExactlyOnceWith(port.handle, false);
  const before = { action: 'snapshot', bodies: [], scene: torusScene() };
  const snapshot = studio.captureTorus(ref.id);
  const request = port.send.mock.lastCall![0] as { type: 'capture'; id: string };
  port.reply({ type: 'state', id: request.id, state: before });
  expect(await snapshot).toEqual(before);
  const gesture = { type: 'state', id: 'gesture', state: { before, changes: [], frame: 512 } };
  studio.onTorusGesture = vi.fn();
  vi.spyOn(motion, 'recordedFrame').mockReturnValueOnce(512);
  port.reply(gesture);
  port.reply(gesture);
  expect(studio.onTorusGesture).toHaveBeenCalledExactlyOnceWith(ref.id, before, [], 512);
  port.reply({ type: 'fault', message: 'closed' });
  port.reply({ type: 'fullscreen', enabled: true });
  expect(stop).toHaveBeenCalledWith(port.handle);
  expect(toggle).toHaveBeenCalledOnce();
});
