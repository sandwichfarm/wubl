import { afterEach, expect, it, vi } from 'vitest';
import { installGuest } from '@sandwichfarm/flow/guest';
import { AUDIO_PROFILE, PROTOCOL_VERSION, ShellSignalReceiver, SurfaceStateSender } from '@wubl/protocol';
import { DeviceSamples } from '../src/device-samples.ts';
import { FlowProcessor } from '../src/flow-processor.ts';

const description = {
  profile: AUDIO_PROFILE, type: 'hello', protocol: PROTOCOL_VERSION, transport: 'flow',
  name: 'Stateful', role: 'instrument', params: [], pages: [], encodings: ['f32'], samples: true,
};
const configure = { type: 'configure', protocol: PROTOCOL_VERSION, sampleRate: 48000, channels: 2, encoding: 'f32', blockFrames: 512 };
const text = '😀'.repeat(65_536);
const surface = { type: 'state', id: 'surface', state: text };
const patch = { type: 'state.set', state: { params: { gain: 0.125 }, device: text } };
const sample = { type: 'sample.load', id: 'hit', frames: 1, pcm: Float32Array.of(0.25, 0) };
const close = new Set<() => void>();

afterEach(() => {
  for (const dispose of close) dispose();
  close.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function session({ native = true, hold = false } = {}) {
  const { port1, port2 } = new MessageChannel();
  const api = installGuest(port1);
  const saves = new SurfaceStateSender(api.signal);
  const controls = new ShellSignalReceiver(api.signal);
  const ack = vi.fn<(meta: unknown) => void>();
  const received = vi.fn<(meta: unknown) => void>();
  const delivered = vi.fn<(meta: unknown) => void>();
  const closed = vi.fn<(reason: string) => void>();
  api.define(description, {
    process() { throw new Error('Unrequested render'); },
    signal(meta, data) {
      if (hold && (meta as { type: string }).type === 'state.ack') return ack(meta);
      if (saves.accept(meta, data)) return;
      const value = controls.receive(meta, data);
      if (value) received(value);
      if (value?.type === 'configure') api.signal({ type: 'ready' });
    },
  });
  const samples = new DeviceSamples(chunk => processor.upload(chunk), () => processor.close());
  const processor = new FlowProcessor({
    port: port2, channel: 'private', windowId: 'owner', generation: 1, rate: 48000, native,
  }, {
    open: () => { processor.signal(configure); },
    signal: delivered,
    result: () => false,
    upload: request => samples.respond(request),
    closed,
  });
  close.add(() => {
    samples.dispose();
    processor.close();
    port1.close();
    port2.close();
  });
  await vi.waitFor(() => expect(delivered).toHaveBeenCalledExactlyOnceWith({ type: 'ready' }), { interval: 3 });
  delivered.mockClear();
  received.mockClear();
  return { api, processor, samples, saves, ack, received, delivered, closed };
}

it.each([true, false])('commits a complete surface save and ordered restore after a sample ACK, native=%s', async native => {
  const { processor, samples, saves, received, delivered, closed } = await session({ native });
  saves.save(text);
  await vi.waitFor(() => expect(delivered).toHaveBeenCalledExactlyOnceWith(surface));
  processor.signal(samples.stage(sample));
  const pending = structuredClone(patch);
  processor.signal(pending);
  pending.state.params.gain = 1;
  pending.state.device = 'replaced';
  processor.signal({ type: 'capture', id: 'after' });
  expect(received).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(received).toHaveBeenCalledTimes(3));
  expect(received.mock.calls.flat()).toEqual([sample, patch, { type: 'capture', id: 'after' }]);
  expect(samples.pending).toBe(false);
  expect(closed).not.toHaveBeenCalled();
});

it('charges pending restore bytes against the original 16 MiB queue', async () => {
  const { processor, samples } = await session();
  processor.signal(samples.stage(sample));
  for (let i = 0; i < 63; i++) processor.signal(patch);
  expect(() => processor.signal(patch)).toThrow('queue full');
});

it('prevents a late save from overwriting a newer restore or following a reconnect', async () => {
  const { processor, saves, ack, received, delivered, api } = await session({ hold: true });
  saves.save(text);
  await vi.waitFor(() => expect(ack).toHaveBeenCalledOnce());
  expect(delivered).not.toHaveBeenCalled();
  expect(() => processor.resume()).toThrow('cannot resume');
  processor.signal(patch);
  saves.accept(ack.mock.calls[0]![0]);
  const next = { type: 'state', id: 'surface', state: 'current' };
  expect(api.signal(next)).toBe(true);
  await vi.waitFor(() => expect(delivered).toHaveBeenCalledExactlyOnceWith(next));
  expect(received).toHaveBeenCalledExactlyOnceWith(patch);
  expect(processor.resume()).toMatchObject({ name: 'Stateful' });
});

it('refuses another surface edit before a pending save finishes', async () => {
  const { saves, ack, api, closed, delivered } = await session({ hold: true });
  saves.save(text);
  await vi.waitFor(() => expect(ack).toHaveBeenCalledOnce());
  expect(api.signal({ type: 'state', id: 'surface', state: 'conflict' })).toBe(true);
  await vi.waitFor(() => expect(closed).toHaveBeenCalledExactlyOnceWith('overlapping surface save'));
  expect(delivered).not.toHaveBeenCalled();
});

it('revokes an unanswered surface save after 1500 ms without delivering any part', async () => {
  const { saves, ack, closed, delivered } = await session({ hold: true });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  saves.save(text);
  await new Promise<void>(resolve => ack.mockImplementationOnce(() => resolve()));
  vi.advanceTimersByTime(1499);
  expect(closed).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(closed).toHaveBeenCalledExactlyOnceWith('surface save timed out');
  expect(delivered).not.toHaveBeenCalled();
});

it('rejects a completion at the deadline even when its timer task is delayed', async () => {
  const { saves, ack, closed, delivered } = await session({ hold: true });
  const start = performance.now();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(start);
  saves.save(text);
  await vi.waitFor(() => expect(ack).toHaveBeenCalledOnce());
  clock.mockReturnValue(start + 1500);
  saves.accept(ack.mock.calls[0]![0]);
  await vi.waitFor(() => expect(closed).toHaveBeenCalledExactlyOnceWith('surface save timed out'));
  expect(delivered).not.toHaveBeenCalled();
});

it('does not release a save after a refused state receipt', async () => {
  const { saves, processor, closed, delivered } = await session();
  vi.spyOn(processor['session'], 'signal').mockReturnValueOnce(false);
  saves.save(text);
  await vi.waitFor(() => expect(closed).toHaveBeenCalledExactlyOnceWith('surface receipt refused'));
  expect(delivered).not.toHaveBeenCalled();
});
