import { expect, it, vi } from 'vitest';
import { Op } from '@sandwichfarm/flow/types';
import { decodeRecord, encodeRecord } from '@sandwichfarm/flow/wire';
import {
  decodeDeviceSignal, encodeDeviceSignal, encodeShellControl, encodeShellSignal,
  ShellSignalReceiver, SurfaceStateReceiver, SurfaceStateSender,
} from '../src/index.ts';

const surface = (state: string) => ({ type: 'state', id: 'surface', state }) as const;
const restore = (device: string) => ({ type: 'state.set', state: { params: { gain: 0.125 }, device } }) as const;
const begin = { type: 'state.begin', units: 131_072, serial: 1 };
const receipt = { type: 'state.ack', serial: 1 };
const end = { type: 'state.end', serial: 1 };
const prefix = new Uint8Array(256);
const tail = new Uint8Array(131_072 * 2 - prefix.length);

function wire(signal: { meta: unknown; data?: Uint8Array }) {
  const buffer = encodeRecord({ op: Op.Signal, generation: 1, id: 1, ...signal });
  return { ...decodeRecord(buffer), bytes: buffer.byteLength };
}

it('keeps already supported restores inline, including multibyte patches and old metadata-only documents', () => {
  for (const patch of [
    restore(''), restore('音'.repeat(16_384)), restore('x'.repeat(65_000)),
    { type: 'state.get', id: 'snap' }, { type: 'state.set', state: null },
  ]) {
    expect(encodeShellControl(patch)).toStrictEqual({ meta: encodeShellSignal(patch) });
  }
  for (const reply of [surface('small'), { ...surface('x'.repeat(35_000)), id: 'gesture' }]) {
    expect(encodeDeviceSignal(reply)).toStrictEqual({ meta: reply });
  }
});

it('round trips the candidate single-record saves and complete restore controls with exact code units', () => {
  const receiver = new ShellSignalReceiver(() => false);
  for (const [text, width] of [
    ['ÿ'.repeat(131_072), 1], ['x'.repeat(131_071), 1], ['音'.repeat(131_028), 2],
    ['a\udfff\u0000😀'.repeat(10_000), 2], ['\ud800', 2], ['\ufeff東'.repeat(11_000), 2],
  ] as const) {
    const save = wire(encodeDeviceSignal(surface(text)));
    expect(save.bytes).toBeLessThanOrEqual(256 * 1024);
    expect(save.data!.byteLength).toBe(text.length * width);
    expect(decodeDeviceSignal(save.meta, save.data)).toEqual(surface(text));
    const load = wire(encodeShellControl(restore(text)));
    expect(receiver.receive(load.meta, load.data)).toEqual(restore(text));
  }
  expect(wire(encodeDeviceSignal(surface('音'.repeat(131_028)))).bytes).toBe(256 * 1024);
  const large = restore('音'.repeat(131_072));
  const packet = wire(encodeShellControl(large));
  expect(packet.data!.length).toBe(262_144);
  expect(receiver.receive(packet.meta, packet.data)).toEqual(large);
});

it('sends every formerly rejected wide size in two bounded callbacks, preserving split surrogate pairs', () => {
  const receiver = new SurfaceStateReceiver();
  const records: ReturnType<typeof wire>[] = [];
  const sender = new SurfaceStateSender((meta, data) => {
    const packet = wire({ meta, data });
    expect(packet.bytes).toBeLessThanOrEqual(256 * 1024);
    records.push(packet);
    return true;
  });
  for (let units = 131_029; units <= 131_072; units++) {
    const text = 'a'.repeat(127) + '😀' + '音'.repeat(units - 129);
    sender.save(text);
    expect(records).toHaveLength(1);
    const first = records.shift()!;
    const ack = receiver.begin(first.meta as Record<string, unknown>, first.data);
    first.data!.fill(0);
    expect(ack.serial).toBe(units - 131_028);
    expect(sender.accept(wire({ meta: ack }).meta)).toBe(true);
    const last = records.shift()!;
    expect(receiver.finish(last.meta as Record<string, unknown>, last.data)).toEqual(surface(text));
    expect(receiver.pending).toBe(false);
  }
});

it('rejects oversize state before allocating, posting, or attempting a partial edit', () => {
  const send = vi.fn(() => true);
  const sender = new SurfaceStateSender(send);
  const receiver = new ShellSignalReceiver(() => false);
  const huge = '音'.repeat(131_073);
  expect(() => sender.save(huge)).toThrow('state length');
  expect(send).not.toHaveBeenCalled();
  expect(() => encodeDeviceSignal(surface(huge))).toThrow('state length');
  expect(() => encodeShellControl(restore(huge))).toThrow('state length');
  expect(() => decodeDeviceSignal(surface(huge))).toThrow('state length');
  expect(() => receiver.receive(restore(huge))).toThrow('state length');
  expect(() => encodeDeviceSignal(surface(huge.slice(1)))).toThrow('continuation');
  expect(() => decodeDeviceSignal({
    type: 'state', id: 'surface', units: 131_072, format: 'utf16le/1',
  }, new Uint8Array(262_144))).toThrow('surface size');
});

it('rejects malformed length, storage, fields, direction and interleaving with an upload', () => {
  const receiver = new ShellSignalReceiver(() => true);
  const text = 'x'.repeat(131_072);
  const save = encodeDeviceSignal(surface(text));
  const load = encodeShellControl(restore(text));
  const saveMeta = save.meta as object;
  const loadMeta = load.meta as object;
  for (const patch of [
    { units: 131_073 }, { units: -1 }, { units: 1.5 }, { units: 42 }, { units: undefined }, { extra: 'unexpected' },
    { format: 'text' }, { format: 'utf16le/1' }, { format: undefined },
  ]) {
    expect(() => decodeDeviceSignal({ ...saveMeta, ...patch }, save.data)).toThrow();
    expect(() => receiver.receive({ ...loadMeta, ...patch }, load.data)).toThrow();
  }
  const detached = new Uint8Array(text.length);
  structuredClone(detached, { transfer: [detached.buffer] });
  for (const data of [
    undefined, detached, save.data!.subarray(1), new Uint8Array(new SharedArrayBuffer(text.length)),
    new Uint8Array(new ArrayBuffer(text.length, { maxByteLength: text.length })),
  ]) {
    expect(() => decodeDeviceSignal(saveMeta, data)).toThrow();
    expect(() => receiver.receive(loadMeta, data)).toThrow();
  }
  const masked = new Uint8Array(1);
  Object.defineProperty(masked, 'byteLength', { value: text.length });
  expect(() => decodeDeviceSignal(saveMeta, masked)).toThrow('state bytes');
  expect(() => decodeDeviceSignal({ ...saveMeta, id: 'gesture' }, save.data)).toThrow();
  expect(() => decodeDeviceSignal({ ...saveMeta, state: 'inline' }, save.data)).toThrow();
  expect(() => receiver.receive({ ...loadMeta, state: restore('inline').state }, load.data)).toThrow();
  expect(() => receiver.receive(saveMeta, save.data)).toThrow();
  expect(() => decodeDeviceSignal(loadMeta, load.data)).toThrow();
  receiver.receive({ type: 'sample.chunk', serial: 1, id: 'hit', frames: 2, offset: 0 }, new Uint8Array(8));
  expect(() => receiver.receive(loadMeta, load.data)).toThrow('interleaved');
});

it('refuses duplicate or corrupt fragments without exposing a prefix', () => {
  const receiver = new SurfaceStateReceiver();
  expect(() => receiver.finish(end, tail)).toThrow('sequence');
  for (const patch of [
    { type: 'state' }, { type: 'state.end' }, { units: 131_028 }, { units: 131_073 },
    { units: 131_029.5 }, { serial: 0 }, { serial: 2 }, { state: 'inline' },
  ]) expect(() => receiver.begin({ ...begin, ...patch }, prefix)).toThrow();
  for (const bytes of [undefined, prefix.subarray(1), new Uint8Array(257)]) {
    expect(() => receiver.begin(begin, bytes)).toThrow('state bytes');
    expect(receiver.pending).toBe(false);
  }
  expect(receiver.begin(begin, prefix)).toEqual(receipt);
  expect(() => receiver.begin({ ...begin, serial: 2 }, prefix)).toThrow('sequence');
  expect(() => receiver.finish(end, tail.subarray(1))).toThrow('state bytes');
  expect(receiver.pending).toBe(false);
  expect(() => receiver.begin(begin, prefix)).toThrow('sequence');
  for (const patch of [{ type: 'state' }, { serial: 2 }, { extra: 1 }]) {
    const fresh = new SurfaceStateReceiver();
    fresh.begin(begin, prefix);
    expect(() => fresh.finish({ ...end, ...patch }, tail)).toThrow('sequence');
    expect(() => fresh.finish(end, tail)).toThrow('sequence');
  }
});

it('requires exactly one matching receipt and faults on refused sends, overlap or cancellation', () => {
  const text = '😀'.repeat(65_536);
  for (const change of [{ serial: 2 }, { serial: '1' }, { extra: 1 }, {}]) {
    const sender = new SurfaceStateSender(() => true);
    expect(sender.accept({ type: 'sample.ack' })).toBe(false);
    expect(() => sender.accept(receipt)).toThrow('receipt');
    sender.save(text);
    expect(() => sender.save('new')).toThrow('pending');
    expect(() => sender.accept({ ...receipt, ...change }, Object.keys(change).length ? undefined : prefix)).toThrow('receipt');
    expect(() => sender.accept(receipt)).toThrow('receipt');
  }
  const send = vi.fn(() => false);
  const sender = new SurfaceStateSender(send);
  expect(() => sender.save(text)).toThrow('refused');
  expect(() => sender.save('small')).toThrow('refused');
  send.mockReturnValueOnce(true);
  sender.save(text);
  expect(() => sender.accept(receipt)).toThrow('continuation refused');
  send.mockReturnValueOnce(true);
  sender.save(text);
  sender.clear();
  expect(() => sender.accept({ ...receipt, serial: 2 })).toThrow('receipt');
});
