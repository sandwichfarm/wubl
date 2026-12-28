import { expect, it, vi } from 'vitest';
import { builtinPin } from '../src/builtin-projection.ts';
import { channel, instrument, playable, rig } from './simulated-studio.ts';

async function mounted() {
  const ref = { id: 'guest', kind: 'torus', pin: builtinPin('torus', 'iframe'), params: {} };
  const { studio } = rig(playable(ref), true);
  const doc = new EventTarget();
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', {});
  const port = channel(ref.id, ref.pin!.hash);
  Object.assign(port.handle, ref.pin);
  vi.spyOn(studio.host, 'mount').mockResolvedValue(port.handle);
  await studio['mountDevice'](ref);
  port.reply(instrument);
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
