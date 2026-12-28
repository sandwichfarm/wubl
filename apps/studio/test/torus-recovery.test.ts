import { expect, it, vi } from 'vitest';
import { builtinPin } from '../src/builtin-projection.ts';
import { channel, instrument, playable, rig } from './simulated-studio.ts';

async function mounted(hello = instrument) {
  const ref = { id: 'guest', kind: 'torus', pin: builtinPin('torus', 'iframe'), params: {} };
  const { studio } = rig(playable(ref), true);
  const doc = new EventTarget();
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', {});
  const port = channel(ref.id, ref.pin!.hash);
  Object.assign(port.handle, ref.pin);
  vi.spyOn(studio.host, 'mount').mockResolvedValue(port.handle);
  await studio['mountDevice'](ref);
  port.reply(hello);
  port.reply({ type: 'ready' });
  const session = studio.devices.get(ref.id)!;
  const [disconnected, prepare] = port.reconnect.mock.calls[0]!;
  const [connected] = port.connected.mock.calls[0]!;
  function change() { doc.dispatchEvent(new Event('fullscreenchange')); }
  change();
  expect(port.send).toHaveBeenLastCalledWith({ type: 'fullscreen', active: false, available: false });
  port.send.mockClear();
  function disconnect() {
    prepare!();
    expect(session.handle).not.toBe(port.handle);
    disconnected('restart', []);
  }
  return { studio, ref, port, session, change, disconnect, connected };
}

const scene = { setup: { id: 'custom-stage', probes: [{}] }, presets: [], active: 'aurora-vortex', slot: 0 };
const saved = (recall: unknown) => JSON.stringify({ recall, ...scene });

it('allows recalls during starvation but never through the temporary recovery queue', async () => {
  const { studio, port, session, ref, disconnect, connected } = await mounted();
  const batch = studio.onParamBatch = vi.fn();
  const ordinary = studio.onSurfaceState = vi.fn();
  const recall = () => port.reply({ type: 'state', id: 'surface', state: saved([]) });
  session.info.status = 'starved';
  recall();
  expect(batch).toHaveBeenCalledExactlyOnceWith(ref.id, [], JSON.stringify(scene));
  batch.mockClear();
  disconnect();
  connected();
  recall();
  expect(batch).not.toHaveBeenCalled();
  expect(ordinary).not.toHaveBeenCalled();
  port.reply(instrument);
  recall();
  expect(batch).toHaveBeenCalledOnce();
});

it('admits a complete recall only from the current verified Torus and only for declared controls', async () => {
  const voice = { id: 'voice', name: 'Voice', min: 0, max: 14, default: 0 };
  const { studio, port, session, ref } = await mounted({ ...instrument, params: [voice] });
  const batch = studio.onParamBatch = vi.fn();
  const ordinary = studio.onSurfaceState = vi.fn();
  const changes = [{ id: 'voice', value: 13 }];
  const save = (state: string) => port.reply({ type: 'state', id: 'surface', state });
  const state = JSON.stringify(scene);
  save(saved(changes));
  save(saved([]));
  expect(batch.mock.calls).toEqual([[ref.id, changes, state], [ref.id, [], state]]);
  batch.mockClear();
  save('{"recall":');
  save(saved(null));
  save(JSON.stringify({ recall: changes }));
  save(saved(changes.concat(changes)));
  save(saved([{ id: 'voice', value: 15 }]));
  save(saved([...changes, { id: 'unknown', value: 0 }]));
  save(saved(changes) + ' '.repeat(131072));
  session.ready = false;
  save(saved(changes));
  session.ready = true;
  const original = session.info;
  session.info = { ...original, pin: { ...original.pin!, eventId: '4'.repeat(64) } };
  save(saved(changes));
  session.info = original;
  save(state);
  expect(ordinary).toHaveBeenCalledExactlyOnceWith(ref.id, state);
  Object.assign(ref, { state, params: { voice: 13 } });
  save(saved(changes));
  save(saved([]));
  save(state);
  expect(batch).not.toHaveBeenCalled();
  Object.assign(ref, { params: { voice: 3 } });
  ref.pin = builtinPin('acid');
  save(saved(changes));
  expect(batch).not.toHaveBeenCalled();
  expect(ordinary).toHaveBeenCalledOnce();
});

it('revokes access on the verified handle before a recovering Torus is removed', async () => {
  const { studio, ref, port, session, change, disconnect } = await mounted();
  const revoke = vi.spyOn(studio['torus'].motion, 'close');
  disconnect();
  expect(revoke).toHaveBeenCalledWith(port.handle);
  change();
  studio['closeDevice'](ref.id, session);
  change();
  await vi.advanceTimersByTimeAsync(510);
  expect(port.send).not.toHaveBeenCalled();
  expect(port.close).toHaveBeenCalledOnce();
  expect(studio.devices.has(ref.id)).toBe(false);
});

it('blocks prompts on the temporary queue and restores fullscreen only after matching hello', async () => {
  const { studio, port, change, disconnect, connected } = await mounted();
  const prompt = vi.spyOn(studio['torus'].motion, 'request').mockImplementation(() => undefined);
  disconnect();
  connected();
  port.reply({ type: 'motion', enabled: true });
  change();
  expect(port.send).not.toHaveBeenCalled();
  expect(prompt).not.toHaveBeenCalled();
  port.reply(instrument);
  change();
  expect(port.send).toHaveBeenCalledTimes(2);
  expect(prompt).not.toHaveBeenCalled();
  port.reply({ type: 'motion', enabled: true });
  expect(prompt).toHaveBeenCalledExactlyOnceWith(port.handle, true);
});

it('closes a faulting guest and prevents capture, sample drops and late messages', async () => {
  const { studio, ref, port, session, change } = await mounted();
  session.sent.add('sample');
  port.reply({ type: 'fault', message: 'guest rejected setup' });
  expect(session.info.status).toBe('stopped');
  expect(session.ready).toBe(false);
  expect(port.close).toHaveBeenCalledOnce();
  port.reply({ type: 'ready' });
  change();
  studio.dropSample('sample');
  expect(await studio.captureTorus(ref.id)).toBeNull();
  expect(port.send).not.toHaveBeenCalled();
});

it('does not reattach after a failed replacement handshake', async () => {
  const { port, session, change, disconnect, connected } = await mounted();
  disconnect();
  connected();
  port.reply({ ...instrument, name: 'changed identity' });
  expect(session.info.status).toBe('stopped');
  expect(port.close).toHaveBeenCalledOnce();
  change();
  expect(port.send).not.toHaveBeenCalled();
});
