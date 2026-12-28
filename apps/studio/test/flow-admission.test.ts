import { expect, it, vi } from 'vitest';
import { type DeviceHandle } from '@wubl/host';
import { type Render } from '@wubl/protocol';
import { BLOCK, SAMPLE_RATE } from '../src/audio/backend.ts';
import { mountProcessor, processorSource } from '../src/audio/module-source.ts';
import { builtinPin } from '../src/builtin-projection.ts';
import { channel, instrument, rig } from './simulated-studio.ts';

const acid = { kind: 'acid', id: 'one', params: { volume: 0.125 }, state: 'saved', pin: builtinPin('acid', 'wasm') };
const probeBytes = () => processorSource(acid.kind, vi.fn(), acid.pin);

function fixture(first: unknown = instrument) {
  const { studio } = rig();
  const port = channel('probe');
  const surface = { hidden: false };
  Object.assign(port.handle, { surface });
  const mount = vi.spyOn(studio.host, 'mount').mockResolvedValue(port.handle);
  const listen = port.handle.onMessage;
  port.handle.onMessage = cb => { listen(cb); port.reply(first); };
  return { studio, port, mount, surface };
}

it('restores a patch before quarantined audio and exercises four blocks with the same trusted mount options', async () => {
  const { studio, port, mount, surface } = fixture();
  const source = await probeBytes();
  port.respond(({ frames, t0 }) => new Float32Array(frames * 2).fill(t0 ? 0.5 : 0));
  const check = studio.probeSource(source, { restore: acid, exercise: true });
  await vi.advanceTimersByTimeAsync(60);
  expect(await check).toMatchObject({ ok: true, peak: 0.5, pin: acid.pin });
  expect(mount.mock.calls[0]![2]).toMatchObject({ rate: SAMPLE_RATE, applicationPin: source.hash, callerTimed: true });
  const messages = port.send.mock.calls.map(([m]) => m);
  expect(messages[1]).toEqual({ type: 'state.set', state: { device: 'saved', params: acid.params } });
  expect(messages.slice(2).map(m => (m as Render).t0)).toEqual([0, BLOCK, 2 * BLOCK, 3 * BLOCK, 4 * BLOCK]);
  expect(surface.hidden).toBe(true);
  expect(port.close).toHaveBeenCalledOnce();
});

it('reports a pre-hello rejection verbatim and never configures the rejected source', async () => {
  const { studio, port } = fixture({ type: 'fault', message: 'profile rejected' });
  expect(await studio.probeSource(await probeBytes())).toMatchObject({ ok: false, reason: 'fault: profile rejected' });
  expect(port.send).not.toHaveBeenCalled();
  expect(port.close).toHaveBeenCalledOnce();
});

it('keeps strict activation and trial faults distinct from handshake timeouts', async () => {
  const { studio, port, mount } = fixture();
  const src = await probeBytes();
  mount.mockRejectedValueOnce(new Error('unsupported transfer'));
  expect(await studio.probeSource(src)).toMatchObject({ ok: false, reason: expect.stringMatching(/unsupported transfer/) });
  port.send.mockImplementationOnce(() => { throw new Error('device channel closed'); });
  expect(await studio.probeSource(src)).toMatchObject({ ok: false, reason: 'device channel closed' });
  port.send.mockImplementationOnce(() => port.reply({ type: 'fault', message: 'configure failed' }));
  expect(await studio.probeSource(src)).toMatchObject({ ok: false, reason: 'fault: configure failed' });
});

it('aborts a timed-out launch and disposes any handle racing with cancellation', async () => {
  const { studio, port, mount } = fixture();
  const admission = Promise.withResolvers<DeviceHandle>();
  mount.mockReturnValueOnce(admission.promise);
  const checked = studio.probeSource(await probeBytes());
  await vi.advanceTimersByTimeAsync(8001);
  expect(await checked).toMatchObject({ ok: false, reason: 'no handshake in 8 s' });
  expect(mount.mock.calls[0]![2]?.signal?.aborted).toBe(true);
  admission.resolve(port.handle);
  await vi.advanceTimersByTimeAsync(1);
  expect(port.close).toHaveBeenCalledOnce();
});

it('limits historical interaction to exact bundled Torus bytes on a live track', async () => {
  const { studio, mount } = fixture();
  const old = await processorSource('torus', vi.fn(), null);
  if (old.projection !== 'iframe') throw new Error('expected historical HTML');
  const candidates = [
    old, { ...old, html: old.html + ' ' }, { ...old, hash: '0'.repeat(64) },
    { ...old, address: 'sha256:' + old.hash }, { ...old, protocol: undefined },
  ];
  for (const candidate of candidates) await mountProcessor(studio.host, 'one', candidate, SAMPLE_RATE, {});
  await mountProcessor(studio.host, 'probe', old, SAMPLE_RATE, { timeoutMs: 8000 });
  const options = mount.mock.calls.map(([, , opts]) => opts!);
  expect(options[0]).toMatchObject({ protocol: 'napplet', interactive: true, legacyInteractivePin: old.hash });
  for (const opt of options.slice(1)) {
    expect(opt.legacyInteractivePin).toBeUndefined();
    expect(opt.interactive).toBe(false);
  }
});
