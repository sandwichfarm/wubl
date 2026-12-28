import { assert, expect, it, vi } from 'vitest';
import { ShellSignalReceiver } from '@wubl/protocol';
import { workerEnvelope } from '../src/device-payload.ts';
import { FlowPeer, until } from './flow-peer.ts';
import { start } from './sink-placement.ts';

const text = '😀'.repeat(65_536);
const patch = (state: unknown) => ({ type: 'state.set', state });

it('borrows admitted patch fields through the first private post and omits unrelated envelope fields', () => {
  const unrelated = vi.fn(() => text + '!');
  for (const state of [
    null, '', false, 0, { params: { volume: 0.25 }, device: null }, { version: 1, gain: 0.125 },
    { device: { version: 1, seed: 181, data: Uint8Array.of(1, 2) } }, { params: {}, device: text },
  ]) {
    const value = Object.defineProperty(patch(state), 'unrelated', { get: unrelated, enumerable: true });
    const envelope = workerEnvelope(value, true);
    expect(envelope).toEqual({ payload: patch(state), transfer: [] });
    assert('state' in envelope.payload);
    expect(envelope.payload.state).toBe(state);
  }
  expect(unrelated).not.toHaveBeenCalled();
});

it('refuses ambiguous patch descriptors and oversize text without invoking accessors', () => {
  const read = vi.fn(() => text + '!');
  for (const value of [
    { type: 'state.set' }, patch(undefined), { ...patch({}), units: 1 }, { ...patch({}), format: 'latin1/1' },
    Object.defineProperty(patch(null), 'state', { get: read }),
    patch(Object.defineProperty({}, 'device', { get: read, enumerable: true })),
    patch(Object.defineProperty({}, 'device', { value: text + '!' })),
    patch({ extra: 1, device: text + '!', params: {} }),
  ]) expect(() => workerEnvelope(value, false)).toThrow('state');
  expect(read).not.toHaveBeenCalled();
});

it('rejects a sibling accessor before it can replace the admitted text during structured clone', () => {
  const state = { params: {}, device: 'small' };
  const replace = vi.fn(() => { state.device = text + '!'; return 1; });
  Object.defineProperty(state.params, 'gain', { get: replace, enumerable: true });
  for (const value of [
    state, { other: [text], device: '' }, { device: { text } }, text + '!', new Array(200_000),
    new Uint8Array(100_000), Object.assign([0], { extra: 'key' }), new Array(1),
  ]) expect(() => workerEnvelope(patch(value), false)).toThrow('state');
  expect(replace).not.toHaveBeenCalled();
  expect(state.device).toBe('small');
});

it('refuses non-byte and unstable storage in a metadata patch', () => {
  const detached = new Uint8Array(1);
  structuredClone(detached, { transfer: [detached.buffer] });
  const admit = (data: ArrayBufferView) => workerEnvelope(patch({ data }), false);
  expect(() => admit(detached)).toThrow(TypeError);
  expect(() => admit(new Float32Array(2))).toThrow('signal bytes');
  expect(() => admit(new Uint8Array(new SharedArrayBuffer(2)))).toThrow('signal storage');
  expect(() => admit(new Uint8Array(new ArrayBuffer(2, { maxByteLength: 4 })))).toThrow('signal storage');
});

it('isolates a byte subrange in restored metadata without touching adjacent or caller-owned bytes', () => {
  const slab = new Uint8Array(1_000_000);
  slab.set([9, 1, 2, 8], 12);
  const state = { sequence: [1, null], data: slab.subarray(13, 15), device: text };
  const command = workerEnvelope(patch(state), false);
  assert('state' in command.payload);
  const copy = command.payload.state;
  expect(copy).toEqual({ sequence: [1, null], data: Uint8Array.of(1, 2), device: text });
  expect(copy).toHaveProperty('data.buffer.byteLength', 2);
  expect(slab.slice(12, 16)).toEqual(Uint8Array.of(9, 1, 2, 8));
  expect(command.transfer).toEqual([]);
});

it.each(['main', 'sink', 'combined'] as const)('rejects oversize patches before posting and admits the exact limit on %s', async mode => {
  const host = start(mode);
  try {
    const peer = new FlowPeer({ reviewed: true, maxBytes: 262_144 });
    const handle = await peer.mountReady(host);
    const worker = host['worker'];
    const post = worker instanceof MessagePort ? vi.spyOn(worker, 'postMessage') : undefined;
    const pending = { version: 2, params: { volume: 0.25 }, device: text + '!' };
    expect(() => handle.send(patch(pending))).toThrow('state length');
    if (mode !== 'main') expect(post).not.toHaveBeenCalled();
    pending.device = text;
    handle.send(patch(pending));
    pending.params.volume = 1;
    pending.device = 'replaced';
    await until(() => expect(peer.controls).toHaveLength(2));
    const { meta, data } = peer.controls[1]!;
    const restored = new ShellSignalReceiver(() => false).receive(meta, data);
    expect(restored).toEqual(patch({ version: 2, params: { volume: 0.25 }, device: text }));
  } finally { host.dispose(); }
});
