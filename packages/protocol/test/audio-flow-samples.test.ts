import { expect, it } from 'vitest';
import { Op, type FlowRecord } from '@sandwichfarm/flow/types';
import { decodeRecord, encodeRecord } from '@sandwichfarm/flow/wire';
import { SampleSender, ShellSignalReceiver } from '../src/index.ts';

const chunk = { type: 'sample.chunk', serial: 1, id: 'hit', frames: 2, offset: 0 };
const ack = { type: 'sample.ack', serial: 1, id: 'hit', offset: 1 };
const load = { type: 'sample.load', id: 'hit', frames: 2, pcm: Float32Array.of(1, -0.5, 0.125, -0) };
const data = Uint8Array.of(0, 0, 128, 63, 0, 0, 0, 191);

function mailbox() {
  const queue: FlowRecord[] = [];
  let id = 0;
  function send(meta: unknown, data?: Uint8Array): boolean {
    const raw = encodeRecord({ op: Op.Signal, generation: 1, id: ++id, meta, data });
    queue.push(decodeRecord(raw));
    return true;
  }
  return { send, queue };
}

it('sends one chunk per credit and delivers one complete sample after the last stereo frame', () => {
  const commands = mailbox();
  const receipts = mailbox();
  const host = new SampleSender(commands.send, 13);
  const guest = new ShellSignalReceiver(receipts.send);
  const storage = Float32Array.of(100, ...load.pcm, -100);
  host.begin({ ...load, pcm: storage.subarray(1, 5) });
  expect(host.pending).toBe(true);
  expect(host.accept({ type: 'param', id: 'level', value: 1 })).toBe(false);
  expect(() => host.begin(load)).toThrow('sample transfer');
  expect(commands.queue.length).toBe(1);
  const first = commands.queue[0]!;
  expect(first.meta).toEqual(chunk);
  expect(first.data).toEqual(data);
  expect(guest.receive(first.meta, first.data)).toBeUndefined();
  first.data!.fill(0);
  expect(receipts.queue[0]!.meta).toEqual(ack);
  expect(host.accept(receipts.queue[0]!.meta)).toBe(true);
  expect(host.pending).toBe(true);
  const last = commands.queue[1]!;
  expect(last.meta).toEqual({ ...chunk, offset: 1 });
  const result = guest.receive(last.meta, last.data);
  expect(result).toStrictEqual(load);
  expect(host.accept(receipts.queue[1]!.meta)).toBe(true);
  expect(host.pending).toBe(false);
  expect(storage).toEqual(Float32Array.of(100, ...load.pcm, -100));
  expect(guest.receive({ type: 'sample.drop', id: 'hit' })).toStrictEqual({ type: 'sample.drop', id: 'hit' });
  host.begin(load);
  expect(commands.queue[2]!.meta).toEqual({ ...chunk, serial: 2 });
  expect(() => host.accept(receipts.queue[0]!.meta)).toThrow('acknowledgement');
});

it('limits a full-size sample transfer to 4 MiB per record and preserves a final partial chunk', () => {
  const maxBytes = 4 * 1024 * 1024;
  const frames = maxBytes / 8 + 1;
  const pcm = new Float32Array(frames * 2);
  pcm.set([-1, 0.75], pcm.length - 2);
  const command = mailbox();
  const receipt = mailbox();
  const host = new SampleSender(command.send, maxBytes);
  const guest = new ShellSignalReceiver(receipt.send);
  host.begin({ ...load, frames, pcm });
  const large = command.queue[0]!;
  expect(large.data!.byteLength).toBe(maxBytes);
  expect(guest.receive(large.meta, large.data)).toBeUndefined();
  host.accept(receipt.queue[0]!.meta);
  const tail = command.queue[1]!;
  expect(tail.data!.byteLength).toBe(8);
  const assembled = guest.receive(tail.meta, tail.data);
  if (assembled?.type !== 'sample.load') throw new Error('Sample was not committed');
  expect(assembled.pcm.slice(-2)).toEqual(Float32Array.of(-1, 0.75));
  expect(assembled.pcm).not.toBe(pcm);
  expect(assembled.frames).toBe(frames);
  expect(host.accept(receipt.queue[1]!.meta)).toBe(true);
  expect(host.pending).toBe(false);
});

it('rejects short, overrun and non-finite bytes before granting a credit', () => {
  const { queue, send } = mailbox();
  const guest = new ShellSignalReceiver(send);
  const invalid = Uint8Array.of(0, 0, 128, 127, 0, 0, 0, 0);
  for (const bad of [undefined, data.subarray(1), new Uint8Array(9), new Uint8Array(24), invalid]) {
    expect(() => guest.receive(chunk, bad)).toThrow(TypeError);
  }
  for (const patch of [{ offset: -1 }, { id: '' }, { offset: 1 }, { serial: 2 }, { frames: 0 }, { frames: 2 ** 32 }]) {
    expect(() => guest.receive({ ...chunk, ...patch }, data)).toThrow(TypeError);
  }
  expect(queue).toHaveLength(0);
});

it('refuses duplicate, cross-sample or out-of-order chunks and interleaved controls', () => {
  const { queue, send } = mailbox();
  const guest = new ShellSignalReceiver(send);
  guest.receive(chunk, data);
  expect(() => guest.receive({ type: 'sample.drop', id: 'hit' })).toThrow('interleaved');
  for (const patch of [{ offset: 0 }, { serial: 2 }, { id: 'other' }, { frames: 3 }]) {
    expect(() => guest.receive({ ...chunk, offset: 1, ...patch }, data)).toThrow(TypeError);
  }
  expect(queue).toHaveLength(1);
  expect(guest.receive({ ...chunk, offset: 1 }, data)).toHaveProperty('type', 'sample.load');
  expect(() => guest.receive({ ...chunk, serial: 2 }, data)).toThrow('identity');
  expect(() => guest.receive({ ...chunk, id: 'new', serial: 2, frames: 32 * 1024 * 1024 }, data)).toThrow('capacity');
  expect(guest.receive({ type: 'sample.drop', id: 'absent' })).toHaveProperty('id', 'absent');
  guest.receive({ type: 'sample.drop', id: 'hit' });
  expect(guest.receive({ ...chunk, serial: 2, frames: 1 }, data)).toHaveProperty('id', 'hit');
});

it('reclaims the pending slot and faults on a wrong, early, duplicate or data-bearing ACK', () => {
  const host = new SampleSender(() => true, 8);
  expect(() => host.accept(ack)).toThrow('acknowledgement');
  for (const patch of [{ serial: 2 }, { id: 'other' }, { offset: 2 }, { offset: 0 }]) {
    const sender = new SampleSender(() => true, 8);
    sender.begin(load);
    expect(() => sender.accept({ ...ack, ...patch })).toThrow('acknowledgement');
    expect(sender.pending).toBe(false);
  }
  host.begin(load);
  expect(() => host.accept(ack, data)).toThrow('acknowledgement');
  const complete = new SampleSender(() => true, 16);
  complete.begin(load);
  const done = { ...ack, offset: 2 };
  complete.accept(done);
  expect(() => complete.accept(done)).toThrow('acknowledgement');
});

it('propagates failed sends and rejects invalid offers or sample views at the source', () => {
  for (const size of [0, 7, Infinity, 4 * 1024 * 1024 + 1]) {
    expect(() => new SampleSender(() => true, size)).toThrow('budget');
  }
  const host = new SampleSender(() => false, 8);
  for (const patch of [{ type: 'sample.chunk' }, { frames: 3 }, { pcm: 'bad' }, { id: '' }, { pcm: Float32Array.of(0, NaN, 0, 0) }]) {
    expect(() => host.begin({ ...load, ...patch })).toThrow(TypeError);
  }
  expect(() => host.begin(load)).toThrow('transmission');
  expect(host.pending).toBe(false);
  const guest = new ShellSignalReceiver(() => false);
  expect(() => guest.receive(chunk, data)).toThrow('receipt');
});
