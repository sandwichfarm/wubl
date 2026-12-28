import { configure, FlowPeer, hello, render, until } from './flow-peer.ts';
import { start } from './sink-placement.ts';
import { expect, it } from 'vitest';
import { Op } from '@sandwichfarm/flow/types';
import { WUBL_FLOW, type Block } from '@wubl/protocol';
import { FlowProcessor } from '../src/flow-processor.ts';

const capacity = 51;
const limit = 256;
const frames = 512;
const samples = 2 * frames;
const bytes = samples * Float32Array.BYTES_PER_ELEMENT;
const effect = { ...hello, role: 'effect', sidechain: true };
// Every block has a distinct, exactly representable mixer peak above four.
const peak = (index: number) => 5 + index / limit;
const input = (index: number) => new Float32Array(samples).fill(peak(index));

async function openEffect() {
  const host = start('main'), peer = new FlowPeer({ reviewed: true, ready: effect, capacity });
  const delivered: number[] = [], closed: string[] = [];
  const results = new WeakSet<ArrayBufferLike>();
  const wire = { requests: 0, privateFields: 0 };
  peer.pair.port2.addEventListener('message', ({ data }) => {
    if (data.op !== Op.Work) return;
    wire.requests++;
    if (data.meta !== render.bpm || data.data?.byteLength !== bytes || data.auxiliary !== undefined
      || 'context' in data || 'bypass' in data || 'retainedBytes' in data) wire.privateFields++;
  });
  // Observe the transferred allocation before synchronous host publication.
  peer.pair.port1.addEventListener('message', ({ data }) => {
    if (data.op === Op.Result) results.add(data.data);
  });
  const handle = await peer.mountReady(host);
  const stream = host['local']['streams'].get(host['handles'].get(handle)!.channelId)!;
  const processor = stream.handle;
  if (!(processor instanceof FlowProcessor)) throw new Error('test requires a standalone processor');
  handle.onClosed(reason => closed.push(reason));
  handle.onMessage(value => {
    const block = value as Block;
    if (block.type !== 'block') return;
    const exact = block.frames === frames && block.pcm instanceof Float32Array && block.pcm.length === samples
      && results.has(block.pcm.buffer) && block.pcm.every(sample => sample === peak(block.t0 / frames));
    delivered.push(exact ? block.t0 : -1);
  });
  return { host, peer, handle, stream, processor, queue: processor['queue'], results, wire, delivered, closed };
}

type Effect = Awaited<ReturnType<typeof openEffect>>;

async function saturate({ handle, peer, stream }: Effect) {
  expect(WUBL_FLOW.capacity).toBe(limit);
  for (let i = 0; i < limit; i++) {
    const donor = input(i);
    handle.send({ ...render, frames, t0: i * frames, input: donor }, true);
    expect(donor.byteLength).toBe(0);
  }
  const extra = input(limit);
  expect(() => handle.send({ ...render, frames, t0: limit * frames, input: extra }, true)).toThrow('device pull refused');
  expect(extra.byteLength).toBe(bytes);
  await peer.expectWork(capacity);
  for (let i = capacity - 1; i > 0; i--) peer.reply(i, peak(i));
  await until(() => expect(stream.slots.filter(slot => slot.block).length).toBe(capacity - 1));
}

/** Count distinct backings reachable from host reservations at the barrier.
 * The peer owns its Work history. Neither that history nor a future output
 * allowance is a retained host plane. Weak references above only check identity. */
function retained({ stream, queue, results }: Effect) {
  const seen = new Set<ArrayBufferLike>();
  function count(plane: ArrayBufferView) {
    expect(plane.byteLength).toBe(bytes);
    expect(plane.buffer.byteLength).toBe(bytes);
    expect(seen.has(plane.buffer)).toBe(false);
    seen.add(plane.buffer);
    return plane.buffer.byteLength;
  }
  let witnesses = 0, queued = 0, staged = 0;
  for (const slot of stream.slots) {
    if (slot.bypass) {
      expect(slot.bypass.getFloat32(0, true)).toBe(peak(slot.t0 / frames));
      witnesses += count(slot.bypass);
    }
    if (slot.block) {
      expect(results.has(slot.block.pcm.buffer)).toBe(true);
      staged += count(slot.block.pcm);
    }
  }
  for (const command of queue['commands']) {
    const { slot, work } = command.request!;
    expect(command.meta).toBe(render.bpm);
    expect(command.charge).toBe(12_425);
    expect(work.context === slot && 'bypass' in work && work.bypass === slot.bypass).toBe(true);
    expect(work.retainedBytes).toBe(bytes);
    expect(work.auxiliary).toBeUndefined();
    queued += count(work.input!);
  }
  return { witnesses, queued, staged, total: witnesses + queued + staged, backings: seen.size };
}

function checkBarrier(effect: Effect) {
  const { stream, processor, queue, wire, delivered } = effect;
  expect(stream.inUse).toBe(limit);
  expect(stream.free).toHaveLength(0);
  expect(stream.slots.filter(slot => slot.ordinal).length).toBe(capacity);
  expect(processor['session'].available).toBe(0);
  expect(queue['commands'].length).toBe(205);
  expect(queue['used']).toBe(2_547_125);
  expect(wire).toEqual({ requests: capacity, privateFields: 0 });
  expect(delivered).toEqual([]);
  expect(retained(effect)).toEqual({
    witnesses: 1_048_576, queued: 839_680, staged: 204_800, total: 2_093_056, backings: 511,
  });
}

async function drain({ peer, delivered }: Effect) {
  peer.reply(0, peak(0));
  peer.reply(0, peak(0)); // A duplicate must never release a second credit or block.
  for (let first = capacity; first < limit; first += capacity) {
    const end = Math.min(first + capacity, limit);
    await peer.expectWork(end);
    for (let i = end - 1; i >= first; i--) peer.reply(i, peak(i));
  }
  await until(() => expect(delivered.length).toBe(limit));
  expect(delivered).toEqual(Array.from({ length: limit }, (_, i) => i * frames));
}

async function reset(effect: Effect) {
  const { handle, peer, stream, queue } = effect;
  handle.send(configure);
  expect(queue['used']).toBe(0);
  expect(stream.inUse).toBe(capacity);
  expect(stream.free).toHaveLength(205);
  expect(retained(effect)).toEqual({
    witnesses: 208_896, queued: 0, staged: 204_800, total: 413_696, backings: 101,
  });
  await until(() => expect(peer.controls.length).toBe(2));
  expect(peer.messages.filter(row => row.op === Op.Cancel).map(row => row.id)).toEqual([peer.work[0]!.id]);
  peer.reply(0, peak(0));
  await until(() => expect(stream.inUse).toBe(0));
}

async function changeLastSample({ peer, closed }: Effect) {
  // Return the actual guest input after changing just the final sample to
  // another valid bus peak. Only the matching private witness can authorize it.
  const data = peer.work[0]!.data!;
  new Float32Array(data.buffer)[samples - 1] = peak(1);
  peer.reply(0, peak(0), { data });
  await until(() => expect(closed).toEqual([expect.stringContaining('sample value')]));
}

it.each(['drain', 'configure', 'close', 'changed'] as const)('releases saturated hot stereo reservations on %s', async mode => {
  const effect = await openEffect();
  const { host, handle, stream, processor, queue, delivered, closed, wire } = effect;
  try {
    await saturate(effect);
    checkBarrier(effect);
    if (mode === 'drain') await drain(effect);
    else if (mode === 'configure') await reset(effect);
    else if (mode === 'changed') await changeLastSample(effect);
    else handle.close();
    if (mode !== 'drain') expect(delivered).toEqual([]);
    if (mode !== 'changed') expect(closed).toEqual([]);
    expect(wire).toEqual({ requests: mode === 'drain' ? limit : capacity, privateFields: 0 });
    expect(processor['session'].available).toBe(mode === 'close' || mode === 'changed' ? 0 : capacity);
    expect(queue['used']).toBe(0);
    expect(queue['commands'].length).toBe(0);
    expect(stream.inUse).toBe(0);
    expect(stream.slots).toHaveLength(limit);
    expect(stream.free).toHaveLength(limit);
    const returned = new Set(stream.free);
    expect(returned.size).toBe(limit);
    expect(stream.slots.every(slot => returned.has(slot) && !slot.ordinal && !slot.pending && !slot.cancelled && !slot.reports)).toBe(true);
    expect(retained(effect)).toEqual({ witnesses: 0, queued: 0, staged: 0, total: 0, backings: 0 });
  } finally {
    host.dispose();
  }
});
