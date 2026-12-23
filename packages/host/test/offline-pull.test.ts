import { fixture, peers } from './device-binding.ts';
import { afterEach, expect, it, vi } from 'vitest';
import { WUBL_FLOW } from '@wubl/protocol';
import { DeviceHost } from '../src/index.ts';
import { createRuntimeDeviceFlows } from '../src/runtime-device-flows.ts';
import { bindSinkControl, SinkWorkerCore } from '../src/sink-worker-core.ts';

const render = { type: 'render', t0: 24, frames: 1, events: [], bpm: 105, playing: true };
const offline = { ...render, offline: true };
const options = { title: 'organ', hash: '8'.repeat(64) };
const samples = Float32Array.of(0.5, -0.5);
const ports: MessagePort[] = [];

afterEach(() => {
  for (const port of ports.splice(0)) port.close();
});

function attach(port: MessagePort, flows?: ReturnType<typeof createRuntimeDeviceFlows>) {
  ports.push(port);
  const core = new SinkWorkerCore((data, transfer = []) => port.postMessage(data, transfer), flows);
  bindSinkControl(port, core);
}

function start(place: 'main' | 'sink' | 'combined') {
  fixture.worker = place === 'combined';
  const flows = fixture.native = createRuntimeDeviceFlows();
  fixture.attach.mockImplementation((_, name, port) => {
    if (name === 'wubl-sink-control') return attach(port, flows);
    ports.push(port);
    flows.attach(port);
  });
  vi.stubGlobal('Worker', class {
    constructor() {
      const pair = new MessageChannel();
      attach(pair.port2);
      ports.push(pair.port1);
      return pair.port1;
    }
  });
  return new DeviceHost(document.createElement('main'), { sinkWorker: place !== 'main', runtimeWorker: fixture.worker });
}

const placements = ['main', 'sink', 'combined'] as const;

it.each(['sink', 'combined'] as const)('settles queued offline audio and faults without delivering them after cancellation on %s', async place => {
  const host = start(place);
  const song = await host.mount('song', '', options);
  const probe = await host.mount('bench', '', { ...options, callerTimed: true });
  const [peer, tested] = [peers[0]!, peers[1]!];
  const played = vi.fn(), measured = vi.fn();
  song.onMessage(played);
  probe.onMessage(measured);
  const group = { ...offline, frames: 2048 };
  song.send(group);
  song.send(group);
  song.send(render);
  probe.send(render);
  await vi.waitFor(() => {
    expect(peer.pulls).toHaveLength(3);
    expect(tested.pulls).toHaveLength(1);
  });
  // The standalone sink still has to echo cancellation to the local service.
  // The combined worker already posted the results, but the page hasn't run yet.
  if (place === 'sink') host.cancelOffline();
  const result = { type: 'flow.pull.result', flowId: peer.flowId };
  const block = { type: 'block', t0: group.t0, frames: group.frames, pcm: new Float32Array(4096) };
  peer.service.handleMessage(peer.windowId, { ...result, id: peer.pulls[0]!.id, payload: block }, vi.fn());
  peer.service.handleMessage(peer.windowId, { ...result, id: peer.pulls[1]!.id, error: 'old fault' }, vi.fn());
  if (place === 'combined') host.cancelOffline();
  song.send(group);
  await vi.waitFor(() => expect(peer.pulls).toHaveLength(4));
  expect(peer.messages.some(m => m.type === 'flow.cancel')).toBe(false);
  expect(peer.pulls[3]!.payload).toStrictEqual(group);
  const current = new Float32Array(4096).fill(0.25);
  peer.reply(peer.pulls[2]!, samples);
  peer.reply(peer.pulls[3]!, current);
  tested.reply(tested.pulls[0]!, samples);
  await vi.waitFor(() => expect(host['normal'].size).toBe(0));
  const live = { type: 'block', t0: render.t0, frames: render.frames, pcm: samples };
  expect(played.mock.calls).toStrictEqual([[live], [{ ...block, pcm: current }]]);
  expect(measured).toHaveBeenCalledExactlyOnceWith(live);
  expect(host['handles'].get(song)?.queuedRenders).toBe(0);
  song.close();
  probe.close();
});

it.each(['sink', 'combined'] as const)('resumes offline rendering when cancellation is lost on %s failure', async place => {
  const host = start(place);
  const song = await host.mount('song', '', options);
  const peer = peers[0]!;
  const played = vi.fn();
  song.onMessage(played);
  song.onReconnecting?.(vi.fn());
  song.onReconnected?.(() => song.send(offline));
  const sink = host['worker'];
  if (!(sink instanceof MessagePort)) throw Error('sink unavailable');
  vi.spyOn(sink, 'postMessage').mockImplementationOnce(() => { throw Error('unavailable'); });
  host.cancelOffline();
  await vi.waitFor(() => expect(peer.pulls).toHaveLength(1));
  expect(host.sinkWorkerFailures).toBe(1);
  // A control queued on the old port may still arrive after the fallback.
  const service = place === 'sink' ? host['local'] : fixture.native!;
  service.control({ t: 'cancelOffline', epoch: 1 });
  peer.reply(peer.pulls[0]!, samples);
  await vi.waitFor(() => expect(played).toHaveBeenCalledExactlyOnceWith({
    type: 'block', t0: render.t0, frames: render.frames, pcm: samples,
  }));
  expect(host['normal'].size).toBe(0);
  song.close();
});

it('retires the runtime if neither private control can deliver cancellation', async () => {
  const host = start('combined');
  const song = await host.mount('song', '', options);
  const closed = vi.fn();
  song.onClosed(closed);
  const sink = host['worker'];
  if (!(sink instanceof MessagePort)) throw Error('sink unavailable');
  vi.spyOn(sink, 'postMessage').mockImplementationOnce(() => { throw Error('unavailable'); });
  vi.spyOn(host['flows'], 'control').mockImplementationOnce(() => { throw Error('disconnected'); });
  host.cancelOffline();
  expect(closed).toHaveBeenCalledExactlyOnceWith('device render control unavailable');
  expect(host['routes'].size).toBe(0);
  await expect(host.mount('next', '', options)).rejects.toThrow('device render control unavailable');
});

it('drops a probe mount when its deadline control cannot be sent', async () => {
  const host = start('combined');
  const sink = host['worker'];
  if (!(sink instanceof MessagePort)) throw Error('combined sink unavailable');
  vi.spyOn(sink, 'postMessage').mockImplementationOnce(() => { throw Error('unavailable'); });
  await expect(host.mount('bench', '', { ...options, callerTimed: true })).rejects.toThrow('render control unavailable');
  expect(host.sinkWorkerFailures).toBe(1);
  expect(host['routes'].size).toBe(0);
});

it('releases work through the remaining private runtime control after sink loss', async () => {
  const host = start('combined');
  host['worker']!.dispatchEvent(new MessageEvent('messageerror'));
  expect(host.sinkWorkerFailures).toBe(1);
  const handle = await host.mount('bench', '', { ...options, callerTimed: true });
  const peer = peers[0]!;
  handle.send(offline);
  host.cancelOffline();
  await vi.waitFor(() => {
    expect(peer.messages.at(-1)).toMatchObject({ type: 'flow.cancel', reason: 'cancelled' });
    expect(host['normal'].size).toBe(0);
  });
  handle.close();
});

it.each(placements)('keeps a held export and a Workbench reply outstanding while live work expires on %s', async place => {
  const host = start(place);
  const song = await host.mount('song', '', options);
  const probe = await host.mount('bench', '', { ...options, callerTimed: true });
  const [instrument, tested] = [peers[0]!, peers[1]!];
  const played = vi.fn(), measured = vi.fn();
  song.onMessage(played);
  probe.onMessage(measured);
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  song.send(offline);
  probe.send(render);
  song.send({ ...render, t0: 48 });
  await vi.waitFor(() => {
    expect(instrument.pulls).toHaveLength(2);
    expect(tested.pulls).toHaveLength(1);
  });
  expect(tested.pulls[0]!.payload).toStrictEqual(render);
  vi.advanceTimersByTime(6000);
  await vi.waitFor(() => expect(instrument.messages.at(-1)).toMatchObject({
    type: 'flow.cancel', pullId: instrument.pulls[1]!.id, reason: 'expired',
  }));
  expect(instrument.messages.filter(m => m.type === 'flow.cancel')).toHaveLength(1);
  expect(tested.messages.at(-1)?.type).toBe('flow.pull');
  instrument.reply(instrument.pulls[0]!, samples);
  vi.advanceTimersByTime(3000);
  tested.reply(tested.pulls[0]!, samples);
  const block = { type: 'block', t0: 24, frames: 1, pcm: samples };
  await vi.waitFor(() => {
    expect(played).toHaveBeenCalledExactlyOnceWith(block);
    expect(measured).toHaveBeenCalledExactlyOnceWith(block);
  });
  expect(host['normal'].size).toBe(0);
  expect(host.sinkWorkerFailures).toBe(0);
  song.close();
  probe.close();
});

it.each(placements)('refunds cancelled exports without consuming a live or Workbench reply on %s', async place => {
  const host = start(place);
  const handle = await host.mount('song', '', options);
  const probe = await host.mount('bench', '', { ...options, callerTimed: true });
  const [peer, tested] = [peers[0]!, peers[1]!];
  const blocks = vi.fn(), measurements = vi.fn();
  handle.onMessage(blocks);
  probe.onMessage(measurements);
  probe.send(render);
  for (let i = 0; i < WUBL_FLOW.capacity; i++) handle.send({ ...offline, t0: i });
  host.cancelOffline();
  await vi.waitFor(() => {
    expect(peer.messages.filter(m => m.type === 'flow.cancel')).toHaveLength(WUBL_FLOW.capacity);
    expect(tested.pulls).toHaveLength(1);
    expect(host['normal'].size).toBe(place === 'main' ? 0 : 1);
  });
  expect(tested.messages.at(-1)?.type).toBe('flow.pull');
  const current = WUBL_FLOW.capacity;
  handle.send(render);
  host.cancelOffline();
  await vi.waitFor(() => expect(peer.pulls).toHaveLength(current + 1));
  peer.reply(peer.pulls[render.t0]!, Float32Array.of(0, 0));
  peer.reply(peer.pulls[current]!, samples);
  tested.reply(tested.pulls[0]!, samples);
  await vi.waitFor(() => {
    expect(blocks).toHaveBeenCalledExactlyOnceWith({ type: 'block', t0: 24, frames: 1, pcm: samples });
    expect(measurements).toHaveBeenCalledOnce();
  });
  expect(host['normal'].size).toBe(0);
  handle.close();
  probe.close();
});

it.each(placements)('cancels the previous render before reconfiguring a Workbench device on %s', async place => {
  const host = start(place);
  const probe = await host.mount('bench', '', { ...options, callerTimed: true });
  const peer = peers[0]!;
  probe.send(render);
  probe.send({ type: 'configure' });
  await vi.waitFor(() => expect(peer.messages.at(-1)?.type).toBe('flow.signal'));
  expect(peer.messages.at(-2)).toEqual({ type: 'flow.cancel', flowId: peer.flowId, pullId: peer.pulls[0]!.id, reason: 'cancelled' });
  await vi.waitFor(() => expect(host['normal'].size).toBe(0));
  probe.close();
});
