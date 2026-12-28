import { fixture } from './device-binding.ts';
import { configure, FlowPeer, hello, render, until } from './flow-peer.ts';
import { expect, it, vi } from 'vitest';
import { Op } from '@sandwichfarm/flow/types';
import { encodeRecord } from '@sandwichfarm/flow/wire';
import { WUBL_FLOW } from '@wubl/protocol';
import { RuntimeDeviceClient } from '../src/runtime-device-flows.ts';
import { start } from './sink-placement.ts';

const offline = { ...render, offline: true };
const group = { ...offline, frames: 2048, offlineBlockFrames: 512 };
const placements = ['main', 'sink', 'combined'] as const;

async function processor(host: ReturnType<typeof start>, callerTimed = false) {
  const peer = new FlowPeer({ reviewed: true, ready: { ...hello, offlineSpans: true }, maxBytes: 16_384 });
  const handle = await peer.mountReady(host, { callerTimed });
  const received = vi.fn();
  handle.onMessage(received);
  return { peer, handle, received };
}

function block(peak: number, frames = 1) {
  return { type: 'block', t0: render.t0, frames, ms: 0.1, pcm: new Float32Array(frames * 2).fill(peak) };
}

function cancelled(peer: FlowPeer) {
  return peer.messages.filter(row => row.op === Op.Cancel).map(row => row.id);
}

/** Pause at the page boundary after the remote sink has committed a block.
 * Cancel the export while its first result is still in the page's inbox. */
function cancelOnDelivery(host: ReturnType<typeof start>) {
  const runtime = host['flows'];
  if (!(runtime instanceof RuntimeDeviceClient)) throw Error('combined runtime unavailable');
  const port = runtime['port'];
  const receive = port.onmessage;
  if (!receive) throw Error('missing runtime listener');
  const cancel = vi.fn(() => host.cancelOffline());
  port.onmessage = event => {
    if (event.data.t === 'block' && event.data.offlineEpoch !== undefined) {
      port.onmessage = receive;
      cancel();
    }
    receive.call(port, event);
  };
  return cancel;
}

it.each(['sink', 'combined'] as const)('settles queued offline audio without publishing it after cancellation on %s', async place => {
  const host = start(place);
  const song = await processor(host), probe = await processor(host, true);
  const { peer, handle } = song;
  handle.send(group);
  handle.send(group);
  handle.send(render);
  probe.handle.send(render);
  await Promise.all([peer.expectWork(3), probe.peer.expectWork(1)]);
  const cancel = place === 'combined' ? cancelOnDelivery(host) : vi.fn(() => host.cancelOffline());
  if (place === 'sink') {
    cancel();
    await until(() => expect(cancelled(peer)).toEqual(peer.work.slice(0, 2).map(row => row.id)));
  }
  peer.reply(0, 0.125);
  peer.reply(1, -0.75);
  await until(() => expect(cancel).toHaveBeenCalledOnce());
  handle.send(group);
  await peer.expectWork(4);
  expect(peer.work[3]).toMatchObject({
    start: group.t0, count: group.frames, outputBytes: 16_384, meta: { offline: true, offlineBlockFrames: 512 },
  });
  peer.reply(2, 0.5);
  peer.reply(3, 0.25);
  probe.peer.reply(0, -0.5);
  await until(() => expect(host['normal'].size).toBe(0));
  expect(song.received.mock.calls).toStrictEqual([[block(0.5)], [block(0.25, 2048)]]);
  expect(probe.received).toHaveBeenCalledExactlyOnceWith(block(-0.5));
  expect(host['handles'].get(handle)?.queuedRenders).toBe(0);
  host.dispose();
});

it.each(placements)('keeps stateful processor faults terminal even for a cancelled export on %s', async place => {
  const host = start(place);
  const { peer, handle, received } = await processor(host);
  const closed = vi.fn();
  handle.onClosed(closed);
  handle.send(offline);
  await peer.expectWork(1);
  host.cancelOffline();
  const { generation, id } = peer.work[0]!;
  await until(() => expect(cancelled(peer)).toEqual([id]));
  const fault = encodeRecord({ op: Op.Fault, generation, id, meta: 'offline-failed' });
  peer.pair.port2.postMessage(fault, [fault]);
  await until(() => expect(closed).toHaveBeenCalledExactlyOnceWith('fault-offline-failed'));
  expect(received).not.toHaveBeenCalled();
  expect(host['normal'].size).toBe(0);
  expect(peer.dispose).toHaveBeenCalledOnce();
  host.dispose();
});

it.each(['sink', 'combined'] as const)('resumes offline rendering when cancellation is lost on %s failure', async place => {
  const host = start(place);
  const { handle, peer, received } = await processor(host);
  const resumed = vi.fn();
  handle.onReconnecting?.(vi.fn());
  handle.onReconnected?.(resumed);
  const sink = host['worker'];
  if (!(sink instanceof MessagePort)) throw Error('sink unavailable');
  vi.spyOn(sink, 'postMessage').mockImplementationOnce(() => { throw Error('unavailable'); });
  host.cancelOffline();
  await until(() => expect(resumed).toHaveBeenCalledOnce());
  await until(() => expect(received).toHaveBeenCalledWith(expect.objectContaining({ type: 'hello' })));
  await peer.configure(handle);
  await until(() => expect(received).toHaveBeenLastCalledWith({ type: 'ready' }));
  received.mockClear();
  handle.send(offline);
  await peer.expectWork(1);
  expect(host.sinkWorkerFailures).toBe(1);
  // A control queued on the old port may still arrive after the fallback.
  const service = place === 'sink' ? host['local'] : fixture.native!;
  service.control({ t: 'cancelOffline', epoch: 1 });
  peer.reply(0, 0.5);
  await until(() => expect(received).toHaveBeenCalledExactlyOnceWith(block(0.5)));
  expect(host['normal'].size).toBe(0);
  host.dispose();
});

it('retires the runtime if neither private control can deliver cancellation', async () => {
  const host = start('combined');
  const { handle } = await processor(host);
  const closed = vi.fn();
  handle.onClosed(closed);
  const sink = host['worker'];
  if (!(sink instanceof MessagePort)) throw Error('sink unavailable');
  vi.spyOn(sink, 'postMessage').mockImplementationOnce(() => { throw Error('unavailable'); });
  vi.spyOn(host['flows'], 'control').mockImplementationOnce(() => { throw Error('disconnected'); });
  host.cancelOffline();
  expect(closed).toHaveBeenCalledExactlyOnceWith('device render control unavailable');
  expect(host['routes'].size).toBe(0);
  await expect(new FlowPeer().mount(host)).rejects.toThrow('device render control unavailable');
  host.dispose();
});

it('drops a probe mount when its deadline control cannot be sent', async () => {
  const host = start('combined');
  const sink = host['worker'];
  if (!(sink instanceof MessagePort)) throw Error('combined sink unavailable');
  vi.spyOn(sink, 'postMessage').mockImplementationOnce(() => { throw Error('unavailable'); });
  const peer = new FlowPeer({ reviewed: true });
  await expect(peer.mount(host, { callerTimed: true })).rejects.toThrow('render control unavailable');
  expect(host.sinkWorkerFailures).toBe(1);
  expect(host['routes'].size).toBe(0);
  expect(peer.dispose).toHaveBeenCalledOnce();
  host.dispose();
});

it('releases work through the remaining private runtime control after sink loss', async () => {
  const host = start('combined');
  host['worker']!.dispatchEvent(new MessageEvent('messageerror'));
  expect(host.sinkWorkerFailures).toBe(1);
  const { handle, peer, received } = await processor(host, true);
  handle.send(offline);
  host.cancelOffline();
  await until(() => {
    expect(cancelled(peer)).toEqual([peer.work[0]!.id]);
    expect(host['normal'].size).toBe(0);
  });
  peer.reply(0);
  const request = { type: 'state', id: 'check', state: 42 };
  peer.signal(request);
  await until(() => expect(received).toHaveBeenCalledExactlyOnceWith(request));
  host.dispose();
});

it.each(placements)('keeps a held export and a Workbench reply outstanding while live work expires on %s', async place => {
  const host = start(place);
  const song = await processor(host), probe = await processor(host, true);
  const { peer, handle } = song;
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  handle.send(offline);
  probe.handle.send(render);
  handle.send({ ...render, t0: 48 });
  await Promise.all([peer.expectWork(2), probe.peer.expectWork(1)]);
  expect(probe.peer.work[0]).toMatchObject({
    start: render.t0, count: 1, meta: { events: [], playing: true, bpm: render.bpm },
  });
  vi.advanceTimersByTime(6000);
  await until(() => expect(cancelled(peer)).toEqual([peer.work[1]!.id]));
  expect(cancelled(probe.peer)).toEqual([]);
  peer.reply(0, 0.5);
  peer.reply(1, 0.125);
  vi.advanceTimersByTime(3000);
  probe.peer.reply(0, -0.25);
  await until(() => {
    expect(song.received).toHaveBeenCalledExactlyOnceWith(block(0.5));
    expect(probe.received).toHaveBeenCalledExactlyOnceWith(block(-0.25));
  });
  expect(host['normal'].size).toBe(0);
  expect(host.sinkWorkerFailures).toBe(0);
  host.dispose();
});

it.each(placements)('refunds cancelled exports without consuming a live or Workbench reply on %s', async place => {
  const host = start(place);
  const song = await processor(host), probe = await processor(host, true);
  const { peer, handle } = song;
  const owner = place === 'combined' ? fixture.native! : host['local'];
  const stream = owner['streams'].get(host['handles'].get(handle)!.channelId)!;
  probe.handle.send(render);
  const replay = 17;
  for (let i = 0; i < WUBL_FLOW.capacity; i++) handle.send({ ...offline, t0: i === replay ? render.t0 : 1000 + i });
  await until(() => expect(stream.inUse).toBe(WUBL_FLOW.capacity));
  // 51 requests are on the wire. The other 205 must disappear without a guest post.
  await peer.expectWork(51);
  host.cancelOffline();
  await until(() => {
    expect(cancelled(peer)).toEqual(peer.work.map(row => row.id));
    expect(stream.inUse).toBe(51);
    expect(probe.peer.work).toHaveLength(1);
    expect(host['normal'].size).toBe(place === 'main' ? 0 : 1);
  });
  expect(cancelled(probe.peer)).toEqual([]);
  handle.send(render);
  host.cancelOffline();
  await until(() => expect(stream.inUse).toBe(52));
  expect(peer.work).toHaveLength(51);
  // Replay the old interval before dispatching its live replacement.
  expect(peer.work[replay]!.start).toBe(render.t0);
  peer.reply(replay, 0);
  peer.reply(0, 0);
  await peer.expectWork(52);
  expect(peer.work[51]!.start).toBe(render.t0);
  peer.reply(51, 0.5);
  for (let i = 1; i < 51; i++) if (i !== replay) peer.reply(i, 0);
  probe.peer.reply(0, -0.125);
  await until(() => {
    expect(stream.inUse).toBe(0);
    expect(song.received).toHaveBeenCalledExactlyOnceWith(block(0.5));
    expect(probe.received).toHaveBeenCalledExactlyOnceWith(block(-0.125));
  });
  expect(host['normal'].size).toBe(0);
  host.dispose();
});

it.each(placements)('cancels the previous render before reconfiguring a Workbench device on %s', async place => {
  const host = start(place);
  const { peer, handle, received } = await processor(host, true);
  handle.send(render);
  await peer.configure(handle);
  expect(peer.messages.at(-1)?.meta).toEqual(configure);
  expect(peer.messages.at(-2)).toMatchObject({ op: Op.Cancel, id: peer.work[0]!.id });
  peer.reply(0);
  const request = { type: 'state', id: 'check', state: 42 };
  peer.signal(request);
  await until(() => expect(received.mock.calls).toEqual([[{ type: 'ready' }], [request]]));
  expect(host['normal'].size).toBe(0);
  host.dispose();
});
