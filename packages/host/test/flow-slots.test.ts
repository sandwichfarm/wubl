import { configure, FlowPeer, hash, hello, render, until } from './flow-peer.ts';
import { start } from './sink-placement.ts';
import { expect, it, vi } from 'vitest';
import { Op, type Work } from '@sandwichfarm/flow/types';
import { encodeValue } from '@sandwichfarm/flow/cbor';
import { WUBL_FLOW } from '@wubl/protocol';
import { ProcessorQueue, RenderSlot } from '../src/flow-queue.ts';
import { FlowProcessor } from '../src/flow-processor.ts';

const effect = { ...hello, role: 'effect', sidechain: true };
const offline = { ...render, offline: true };
const chain = { track: 0, t0: 12, frames: 1, playing: true, bpm: 130, direct: false };

it('reuses one private reservation through repeated ordinary calls and back-to-back reentrant delivery', async () => {
  const host = start('main'), peer = new FlowPeer({ reviewed: true, ready: effect });
  const handle = await peer.mountReady(host);
  const channel = host['handles'].get(handle)!.channelId;
  const stream = host['local']['streams'].get(channel)!;
  const [slot] = stream.slots;
  expect(stream).not.toHaveProperty('legacy');
  const clock = vi.fn();
  const next = () => handle.send({ ...render, input: Float32Array.of(0, 0) }, true);
  handle.onMessage(value => {
    if ((value as { type: string }).type === 'block') {
      clock();
      if (clock.mock.calls.length < 4) next();
    }
  });
  next();
  for (let i = 0; i < 4; i++) {
    await peer.expectWork(i + 1);
    expect(stream.inUse).toBe(1);
    expect(stream.slots).toEqual([slot]);
    expect(stream.slots[0]).toBe(slot);
    expect(slot?.ordinal).toBe(peer.work[i]?.id);
    expect(slot?.bypass).toBeUndefined();
    peer.reply(i);
  }
  await until(() => expect(clock).toHaveBeenCalledTimes(4));
  expect(stream.free[0]).toBe(slot);
  expect(stream.inUse).toBe(0);
  expect(slot).toMatchObject({ ordinal: 0, pending: false, block: undefined, reports: undefined, bypass: undefined });
  host.dispose();
});

it('bounds all active and queued reservations before detaching, even with an outstanding cancellation', async () => {
  const host = start('main'), peer = new FlowPeer({ ready: effect, capacity: 1 });
  const handle = await peer.mountReady(host);
  const stream = host['local']['streams'].get(host['handles'].get(handle)!.channelId)!;
  const input = Float32Array.of(6, 6);
  handle.send({ ...offline, input }, true);
  expect(input.byteLength).toBe(0);
  const active = stream.slots[0]!;
  host.cancelOffline();
  expect(active.cancelled).toBe(true);
  expect(active.bypass?.getFloat32(0, true)).toBe(6);
  const request = { ...render, input: Float32Array.of(1, -1) };
  for (let n = 1; n < WUBL_FLOW.capacity; n++) handle.send(render);
  expect(() => handle.send(request, true)).toThrow('pull refused');
  expect(request.input.byteLength).toBe(8);
  expect(stream.inUse).toBe(256);
  expect(stream.slots).toHaveLength(256);
  await peer.expectWork(1);
  peer.reply(0, 6);
  await peer.expectWork(2);
  expect(active.bypass).toBeUndefined();
  expect(stream.inUse).toBe(255);
  handle.send(request, true);
  expect(request.input.byteLength).toBe(0);
  expect(stream.slots).toHaveLength(256);
  expect(stream.inUse).toBe(256);
  host.dispose();
});

it('takes a synchronous private snapshot for each queued span without moving a caller subrange', async () => {
  const host = start('main'), peer = new FlowPeer({ ready: effect, capacity: 1 });
  const handle = await peer.mountReady(host);
  handle.send(render);
  const source = Float32Array.of(6, 6);
  const neighbours = Float32Array.of(50, -0.5, 0.125, 100);
  const event = { kind: 'param', t: 12, id: 'volume', value: 0.375 };
  handle.send({ ...render, input: source, sidechain: neighbours.subarray(1, 3), events: [event] }, true);
  expect(source.byteLength).toBe(0);
  expect(neighbours.byteLength).toBe(16);
  neighbours.fill(0);
  event.value = 0;
  await peer.expectWork(1);
  peer.reply(0);
  await peer.expectWork(2);
  const work = peer.work[1]!;
  expect(work.meta).toMatchObject({ events: [{ value: 0.375 }] });
  expect(work.data).toEqual(new Uint8Array(Float32Array.of(6, 6).buffer));
  expect(work.auxiliary).toEqual(new Uint8Array(Float32Array.of(-0.5, 0.125).buffer));
  const delivered = vi.fn();
  handle.onMessage(delivered);
  peer.reply(1, 6);
  await until(() => expect(delivered).toHaveBeenCalledWith(expect.objectContaining({ pcm: Float32Array.of(6, 6) })));
  host.dispose();
});

it('releases unsent offline slots independently of active live credit', async () => {
  const host = start('main'), peer = new FlowPeer({ capacity: 1 });
  const handle = await peer.mountReady(host);
  const stream = host['local']['streams'].get(host['handles'].get(handle)!.channelId)!;
  handle.send(render);
  handle.send(offline);
  handle.send(offline);
  handle.send({ ...render, t0: 16 });
  host.cancelOffline();
  expect(stream.inUse).toBe(2);
  await peer.expectWork(1);
  peer.reply(0);
  await peer.expectWork(2);
  expect(peer.work[1]!.start).toBe(16);
  expect(peer.messages.some(row => row.op === Op.Cancel)).toBe(false);
  host.dispose();
});

it('retains the scalar live clock through pressure without a metadata codec round trip', async () => {
  const host = start('main'), peer = new FlowPeer({ capacity: 1, reviewed: true });
  const handle = await peer.mountReady(host);
  const processor = host['local']['streams'].get(host['handles'].get(handle)!.channelId)!.handle;
  if (!(processor instanceof FlowProcessor)) throw new Error('test requires a standalone processor');
  handle.send(render);
  const next = { ...render, frames: 512, bpm: 137.75 };
  handle.send(next);
  next.bpm = 90;
  expect(processor['queue'].first?.meta).toBe(137.75);
  await peer.expectWork(1);
  peer.reply(0);
  await peer.expectWork(2);
  expect(peer.work[1]?.meta).toBe(137.75);
  host.dispose();
});

it('drops queued snapshots, cancelled evidence and staged answers at terminal revocation', async () => {
  const host = start('main'), peer = new FlowPeer({ ready: effect, capacity: 2 });
  const handle = await peer.mountReady(host);
  const stream = host['local']['streams'].get(host['handles'].get(handle)!.channelId)!;
  handle.send({ ...offline, input: Float32Array.of(7, 7) }, true);
  handle.send({ ...render, input: Float32Array.of(8, 8) }, true);
  handle.send({ ...render, input: Float32Array.of(9, 9) }, true);
  await peer.expectWork(2);
  host.cancelOffline();
  const arrived = new Promise(resolve => peer.pair.port1.addEventListener('message', resolve, { once: true }));
  peer.reply(1, 8);
  await arrived;
  expect(stream.slots[1]!.block?.pcm).toEqual(Float32Array.of(8, 8));
  expect(stream.slots.every(row => row.bypass?.byteLength === 8)).toBe(true);
  handle.close();
  expect(stream.inUse).toBe(0);
  expect(stream.free).toHaveLength(3);
  for (const row of stream.slots) {
    expect(row).toMatchObject({ block: undefined, bypass: undefined, reports: undefined, ordinal: 0, pending: false });
  }
  host.dispose();
});

it('drops an already buffered packed answer after the older session can no longer cancel its ordinal', async () => {
  const host = start('main'), peer = new FlowPeer();
  const handle = await peer.mountReady(host, { applicationPin: hash }), received = vi.fn();
  handle.onMessage(received);
  handle.send({ ...render, t0: 11 });
  handle.send(offline);
  await peer.expectWork(2);
  peer.reply(1);
  peer.signal({ type: 'state', id: 'checked', state: 42 });
  await until(() => expect(received).toHaveBeenCalledExactlyOnceWith({ type: 'state', id: 'checked', state: 42 }));
  host.cancelOffline();
  peer.reply(0);
  const stream = host['local']['streams'].get(host['handles'].get(handle)!.channelId)!;
  await until(() => expect(stream.inUse).toBe(0));
  expect(received).toHaveBeenCalledTimes(2);
  expect(received).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'block', t0: 11 }));
  expect(stream.free).toHaveLength(2);
  host.dispose();
});

it.each(['ordinal', 'interval'] as const)('detects an internally mismatched %s in the shared reservation before any publication', async field => {
  const host = start('main'), peer = new FlowPeer();
  const handle = await peer.mountReady(host), stopped = vi.fn();
  handle.onClosed(stopped);
  handle.send(render);
  await peer.expectWork(1);
  const stream = host['local']['streams'].get(host['handles'].get(handle)!.channelId)!;
  const slot = stream.slots[0]!;
  if (field === 'ordinal') slot.ordinal++;
  else slot.t0++;
  peer.reply(0);
  await until(() => expect(stopped).toHaveBeenCalledExactlyOnceWith('invalid processor reservation'));
  host.dispose();
});

it('rejects a retired or sibling slot even when a scheduler asks to commit it again', async () => {
  const host = start('main'), one = await new FlowPeer().mount(host), two = await new FlowPeer().mount(host);
  const flows = host['local'];
  const first = flows['streams'].get(host['handles'].get(one)!.channelId)!;
  const second = flows['streams'].get(host['handles'].get(two)!.channelId)!;
  expect(() => flows['commit'](first, first.slots[0]!)).toThrow('invalid processor slot');
  expect(() => flows['commit'](first, second.slots[0]!)).toThrow('invalid processor slot');
  host.dispose();
});

it('respects a transport refusal with no accepted job and retains the caller grant', async () => {
  const host = start('main'), peer = new FlowPeer({ ready: effect });
  const handle = await peer.mountReady(host);
  const stream = host['local']['streams'].get(host['handles'].get(handle)!.channelId)!;
  const processor = stream.handle;
  expect(processor).toBeInstanceOf(FlowProcessor);
  if (!(processor instanceof FlowProcessor)) throw new Error('test requires a standalone processor');
  vi.spyOn(processor['session'], 'work').mockReturnValueOnce(undefined);
  const input = Float32Array.of(0, 1);
  expect(() => handle.send({ ...render, input }, true)).toThrow('device pull refused');
  expect(input.byteLength).toBe(8);
  expect(stream.inUse).toBe(0);
  expect(stream.free).toHaveLength(1);
  handle.send({ ...render, input }, true);
  expect(input.byteLength).toBe(0);
  await peer.expectWork(1);
  host.dispose();
});

it.each(['main', 'sink', 'combined'] as const)('stops only a route that requests unsolicited display credit on %s', async mode => {
  const host = start(mode), peer = new FlowPeer({ reviewed: true });
  const handle = await peer.mountReady(host), stopped = vi.fn();
  handle.onClosed(stopped);
  handle.send(render);
  await peer.expectWork(1);
  peer.reply(0, 0, { receipt: true });
  await until(() => expect(stopped).toHaveBeenCalledExactlyOnceWith('unexpected display request'));
  host.dispose();
});

it.each(['sink', 'combined'] as const)('keeps strict and reporting chains with their page owner under %s', async mode => {
  const host = start(mode);
  host.cancelOffline();
  const peer = new FlowPeer(), reports = new FlowPeer({ reviewed: true, ready: { ...hello, reports: true } });
  const direct = await peer.mountReady(host, { callerTimed: true });
  const reporting = await reports.mountReady(host);
  const route = host['handles'].get(direct)!;
  expect(route.presentation.page).toBe(host['page']);
  expect(host['page']!['streams'].get(route.channelId)?.callerTimed).toBe(true);
  for (const handle of [direct, reporting]) expect(host.sendChain([{ handle, events: [] }], chain, vi.fn())).toBe(false);
  const closed = vi.fn(), delivered = vi.fn();
  direct.onMessage(delivered);
  direct.onClosed(closed);
  direct.send(offline);
  await peer.expectWork(1);
  host['worker']!.dispatchEvent(new MessageEvent('messageerror'));
  peer.reply(0, 0.25, { receipt: true });
  await until(() => expect(peer.messages.at(-1)?.op).toBe(Op.Retired));
  expect(delivered).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'block', t0: offline.t0 }));
  expect(closed).not.toHaveBeenCalled();
  host.dispose();
});

it('denies a combined reviewed launch without a supervised forwarding endpoint', async () => {
  const host = start('combined'), peer = new FlowPeer({ reviewed: true });
  const binding = peer.iframe;
  vi.spyOn(peer, 'iframe', 'get').mockReturnValue({ ...binding, forward: undefined });
  await expect(peer.mount(host)).rejects.toThrow('missing supervised host endpoint');
  expect(peer.dispose).toHaveBeenCalledOnce();
  host.dispose();
});

it('ignores a stale independent control after binding a combined session', () => {
  const host = start('combined');
  const send = vi.spyOn(host['local'], 'control');
  host['onWorker']({ t: 'cancelOffline', epoch: 1 });
  expect(send).not.toHaveBeenCalled();
  host.dispose();
});

it('does not send a live request or donate input across the peer byte ceiling', async () => {
  const host = start('main'), peer = new FlowPeer({ maxBytes: 8, ready: effect });
  const handle = await peer.mountReady(host);
  const input = Float32Array.of(1, -1);
  expect(() => handle.send({ ...render, input, sidechain: input.slice() }, true)).toThrow('device pull refused');
  expect(() => handle.send({ ...render, frames: 2 })).toThrow('device pull refused');
  expect(input.byteLength).toBe(8);
  handle.send({ ...render, input }, true);
  expect(input.byteLength).toBe(0);
  await peer.expectWork(1);
  host.dispose();
});

class TestSlot extends RenderSlot {
  release = vi.fn();
}

function reservation(charge: number) {
  const meta = { bpm: 120 };
  const work: Work = {
    start: 0, count: 1, carrier: 'native', input: new Uint8Array(8), moveInput: true,
    auxiliary: new Uint8Array(8), moveAuxiliary: true, retainedBytes: 8,
    outputBytes: charge - 128 - encodeValue(meta).length - 24, meta,
  };
  return { slot: new TestSlot(), work };
}

it.each([-1, 0, 1])('charges main, auxiliary, output, evidence and metadata before the 16 MiB queue boundary %+i', delta => {
  const queue = new ProcessorQueue();
  const part = 4 * 1024 * 1024;
  for (let i = 0; i < 3; i++) {
    const row = reservation(part);
    queue.add(row.work.meta, row);
  }
  const last = reservation(part + delta);
  const main = last.work.input!, side = last.work.auxiliary!;
  if (delta > 0) {
    expect(() => queue.add(last.work.meta, last)).toThrow('device queue full');
    expect(main.byteLength).toBe(8);
    expect(side.byteLength).toBe(8);
  } else {
    queue.add(last.work.meta, last);
    expect(main.byteLength).toBe(0);
    expect(side.byteLength).toBe(0);
  }
  const submit = vi.fn(() => true);
  queue.flush(() => true, vi.fn(), submit);
  expect(submit).toHaveBeenCalledTimes(delta > 0 ? 3 : 4);
  expect(queue.first).toBeUndefined();
  expect(queue['used']).toBe(0);
});

it('does not spend a replacement command when a synchronous control replaces its own queue', () => {
  const queue = new ProcessorQueue();
  queue.add(configure);
  queue.remove(new TestSlot());
  queue.flush(() => true, () => {
    queue.clear();
    queue.add(render);
  }, vi.fn());
  const deliver = vi.fn();
  queue.flush(() => true, deliver, vi.fn());
  expect(deliver).toHaveBeenCalledExactlyOnceWith(render);
});
