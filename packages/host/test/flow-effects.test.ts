import { configure, FlowPeer, hello, render, until } from './flow-peer.ts';
import { start } from './sink-placement.ts';
import { expect, it, vi } from 'vitest';
import { Op } from '@sandwichfarm/flow/types';
import { encodeDeviceSignal, MAX_REPORT_ENTRIES, MAX_REPORT_TEXT, type ReportMessage } from '@wubl/protocol';
import { listenDevice } from '../src/index.ts';

const reporting = { ...hello, reports: true };
const offline = { ...render, offline: true };
const report: ReportMessage = {
  type: 'report', t0: render.t0, frames: render.frames,
  summary: { inferred: 0, adjusted: 1, infeasible: 0, limited: 0 },
  dropped: 0, entries: [{ kind: 'adjusted', detail: 'attack' }],
};
const modes = ['main', 'sink', 'combined'] as const;

async function verdict(peer: FlowPeer, op: typeof Op.Cancel | typeof Op.Retired, index = 0) {
  const id = peer.work[index]!.id;
  await until(() => expect(peer.messages).toContainEqual(expect.objectContaining({ op, id })));
}

it.each(modes)('commits validated reports, exact PCM and presentation on the accepting page for %s', async mode => {
  const host = start(mode), peer = new FlowPeer({ ready: reporting });
  const handle = await peer.mountReady(host, {}, reporting);
  const check = vi.fn(() => true), receive = vi.fn();
  listenDevice(handle, receive, check);
  handle.send(render);
  await peer.expectWork(1);
  peer.reply(0, 0.125, { signals: [peer.stage(report), peer.stage(report)], receipt: true });
  await verdict(peer, Op.Retired);
  expect(check.mock.calls).toEqual(Array(3).fill([render.t0, render.frames]));
  expect(receive.mock.calls.slice(0, 2)).toEqual([[report], [report]]);
  const [block, samples] = receive.mock.calls[2]!;
  expect(block).toEqual({ type: 'block', pcm: Float32Array.of(0.125, 0.125), ms: 0.1, t0: 12, frames: 1 });
  expect(samples).toBe(block.pcm);
  expect(host['normal'].size).toBe(0);
  host.dispose();
});

it('carries a maximum report only with its validated audio and negotiated payload budget', async () => {
  const host = start('combined'), peer = new FlowPeer({ ready: reporting, maxBytes: 245760 });
  const handle = await peer.mountReady(host, {}, reporting), receive = vi.fn();
  handle.onMessage(receive);
  const rows: ReportMessage = { ...report, summary: { ...report.summary, adjusted: MAX_REPORT_ENTRIES },
    entries: Array.from({ length: MAX_REPORT_ENTRIES }, () => ({
    kind: 'adjusted', detail: 'x'.repeat(MAX_REPORT_TEXT), suggestion: 'y'.repeat(MAX_REPORT_TEXT),
  })) };
  const { meta, data } = encodeDeviceSignal(rows);
  expect(data?.byteLength).toBe(245760);
  handle.send(render);
  await peer.expectWork(1);
  peer.reply(0, 0, { signals: [peer.stage(meta, data)], receipt: true });
  await verdict(peer, Op.Retired);
  expect(receive.mock.calls[0]).toEqual([rows]);
  expect(receive.mock.calls[1]![0]).toMatchObject({ type: 'block', pcm: Float32Array.of(0, 0) });
  host.dispose();
});

it.each(modes)('drops both delivery and display upon an absent or stale job on %s', async mode => {
  const host = start(mode), peer = new FlowPeer({ ready: reporting });
  const handle = await peer.mount(host);
  const route = host['handles'].get(handle)!;
  await peer.configure(handle);
  const ready = { type: 'ready' };
  await until(() => expect(route.buffer).toEqual([reporting, ready]));
  handle.send(render);
  await peer.expectWork(1);
  peer.reply(0, 0.5, { signals: [peer.stage(report)], receipt: true });
  await verdict(peer, Op.Cancel);
  await peer.configure(handle);
  const check = vi.fn(() => false), receive = vi.fn();
  // The earlier ready was for the superseded configuration.
  listenDevice(handle, receive, check);
  await until(() => expect(receive.mock.calls).toEqual([[reporting], [ready]]));
  handle.send(render);
  await peer.expectWork(2);
  peer.reply(1, 0.5, { receipt: true });
  await verdict(peer, Op.Cancel, 1);
  expect(check).toHaveBeenCalledExactlyOnceWith(render.t0, render.frames);
  expect(receive.mock.calls).toEqual([[reporting], [ready]]);
  host.dispose();
});

it.each(modes)('vetoes strict display after callback-triggered cancellation or configuration on %s', async mode => {
  const host = start(mode), peer = new FlowPeer({ ready: reporting });
  const handle = await peer.mountReady(host, {}, reporting);
  const receive = vi.fn((value: unknown) => {
    const row = value as { type: string };
    if (row.type === 'report') host.cancelOffline();
    if (row.type === 'block') handle.send(configure);
  });
  listenDevice(handle, receive, () => true);
  handle.send(offline);
  await peer.expectWork(1);
  peer.reply(0, 0, { signals: [peer.stage(report), peer.stage(report)], receipt: true });
  await verdict(peer, Op.Cancel);
  expect(receive.mock.calls).toEqual([[report]]);
  handle.send(render);
  await peer.expectWork(2);
  peer.reply(1, 0.25, { receipt: true });
  await verdict(peer, Op.Cancel, 1);
  expect(receive).toHaveBeenCalledTimes(2);
  expect(peer.messages.some(row => row.op === Op.Retired)).toBe(false);
  host.dispose();
});

it.each(['report', 'block', 'replace', 'withdraw'] as const)('checks the %s observer disposition before releasing display credit', async cause => {
  const host = start('combined'), peer = new FlowPeer({ ready: reporting });
  const handle = await peer.mountReady(host, {}, reporting);
  const replacement = vi.fn(), check = vi.fn(() => true);
  const receive = vi.fn((value: unknown) => {
    const row = value as { type: string };
    if (row.type === 'report' && cause === 'replace') handle.onMessage(replacement);
    if (row.type === 'report' && cause === 'withdraw') check.mockReturnValue(false);
    return row.type !== cause;
  });
  listenDevice(handle, receive, check);
  handle.send(render);
  await peer.expectWork(1);
  peer.reply(0, 0.25, { signals: [peer.stage(report), peer.stage(report)], receipt: true });
  await verdict(peer, Op.Cancel);
  expect(receive).toHaveBeenCalledTimes(cause === 'block' ? 3 : 1);
  expect(replacement).not.toHaveBeenCalled();
  host.dispose();
});

it('disposes the route inside the first report without a later callback', async () => {
  const host = start('combined'), peer = new FlowPeer({ ready: reporting });
  const handle = await peer.mountReady(host, {}, reporting);
  const receive = vi.fn((payload: unknown) => {
    if ((payload as { type: string }).type === 'report') handle.close();
  });
  handle.onMessage(receive);
  handle.send(render);
  await peer.expectWork(1);
  peer.reply(0, 0.1, { signals: [peer.stage(report), peer.stage(report)], receipt: true });
  await until(() => expect(peer.dispose).toHaveBeenCalledOnce());
  expect(receive.mock.calls).toEqual([[report]]);
  expect(peer.messages.some(row => row.op === Op.Retired)).toBe(false);
  host.dispose();
});

it.each(['preflight', 'report', 'block'] as const)('rejects a delayed %s decision without a display acknowledgment', async phase => {
  const host = start('combined'), peer = new FlowPeer({ ready: reporting });
  const handle = await peer.mountReady(host, {}, reporting), stopped = vi.fn();
  handle.onClosed(stopped);
  const late = () => phase === 'block' ? Promise.resolve(false) : {
    then(_ok: () => void, reject: (error: Error) => void) { reject(new Error('late decision')); },
  };
  const receive = vi.fn((value: unknown) => (value as { type: string }).type === phase ? late() : true);
  listenDevice(handle, receive, () => true);
  if (phase === 'preflight') {
    const observer = host['handles'].get(handle)!.checked!;
    Object.defineProperty(observer, 'preflight', { value: late });
  }
  handle.send(render);
  await peer.expectWork(1);
  peer.reply(0, 0.1, { signals: [peer.stage(report)], receipt: true });
  await until(() => expect(stopped).toHaveBeenCalledExactlyOnceWith('callback-error'));
  expect(receive).toHaveBeenCalledTimes(phase === 'preflight' ? 0 : phase === 'report' ? 1 : 2);
  expect(peer.messages.some(row => row.op === Op.Retired)).toBe(false);
  host.dispose();
});

it.each([
  ['wrong start', { ...report, t0: 13 }],
  ['wrong interval', { ...report, frames: 2 }],
  ['parameter', { type: 'param', id: 'volume', value: 0.4 }],
  ['sample', { type: 'sample.ack' }],
  ['display', { type: 'surface', draw: [] }],
  ['state', { type: 'state', id: 's', state: 42 }],
] as const)('rejects a staged %s before the first valid effect or block', async (_, forbidden) => {
  const host = start('main'), peer = new FlowPeer({ ready: reporting });
  const handle = await peer.mountReady(host, {}, reporting), receive = vi.fn(), stopped = vi.fn();
  handle.onMessage(receive);
  handle.onClosed(stopped);
  handle.send(render);
  await peer.expectWork(1);
  peer.reply(0, 0.2, { signals: [peer.stage(report), peer.stage(forbidden)] });
  await until(() => expect(stopped).toHaveBeenCalledExactlyOnceWith('invalid processor effect'));
  expect(receive).not.toHaveBeenCalled();
  host.dispose();
});

it.each(['cancelled', 'live'] as const)('checks %s PCM before any report', async status => {
  const host = start('main'), peer = new FlowPeer({ ready: reporting });
  const handle = await peer.mountReady(host, {}, reporting), receive = vi.fn(), stopped = vi.fn();
  handle.onMessage(receive);
  handle.onClosed(stopped);
  handle.send(offline);
  await peer.expectWork(1);
  if (status === 'cancelled') host.cancelOffline();
  peer.reply(0, NaN, { signals: [peer.stage(report)], receipt: true });
  await until(() => expect(stopped).toHaveBeenCalledWith(expect.stringContaining('sample value')));
  expect(receive).not.toHaveBeenCalled();
  host.dispose();
});

it.each(['unpaired', 'undeclared'] as const)('rejects an %s report', async mode => {
  const host = start('main'), ready = mode === 'unpaired' ? reporting : hello;
  const peer = new FlowPeer({ ready });
  const handle = await peer.mountReady(host, {}, ready), receive = vi.fn(), stopped = vi.fn();
  handle.onMessage(receive);
  handle.onClosed(stopped);
  if (mode === 'unpaired') peer.signal(report);
  else {
    handle.send(render);
    await peer.expectWork(1);
    peer.reply(0, 0.1, { signals: [peer.stage(report)] });
  }
  await until(() => expect(stopped).toHaveBeenCalledOnce());
  expect(receive).not.toHaveBeenCalled();
  host.dispose();
});

it('withdraws an out-of-order report and display before the stateful predecessor completes', async () => {
  const host = start('sink'), peer = new FlowPeer({ ready: reporting });
  const handle = await peer.mountReady(host, {}, reporting), receive = vi.fn();
  handle.onMessage(receive);
  handle.send({ ...render, t0: 11 });
  handle.send(offline);
  await peer.expectWork(2);
  const arrived = new Promise(resolve => peer.pair.port1.addEventListener('message', resolve, { once: true }));
  peer.reply(1, 0.5, { signals: [peer.stage(report)], receipt: true });
  await arrived;
  host.cancelOffline();
  await verdict(peer, Op.Cancel, 1);
  peer.reply(0, 0.25, { receipt: true });
  await verdict(peer, Op.Retired);
  expect(receive).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'block', t0: 11 }));
  host.dispose();
});

it('discards stale generations without spending the live receipt', async () => {
  const host = start('main'), peer = new FlowPeer();
  const handle = await peer.mountReady(host, {}, hello), receive = vi.fn();
  handle.onMessage(receive);
  handle.send(render);
  await peer.expectWork(1);
  peer.reply(0, 0.75, { generation: peer.work[0]!.generation + 1, receipt: true });
  peer.reply(0, 0.25, { receipt: true });
  await verdict(peer, Op.Retired);
  expect(receive).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ pcm: Float32Array.of(0.25, 0.25) }));
  host.dispose();
});

it.each(['wall', 'monotonic'] as const)('rejects an expired result before the %s watchdog task runs', async clock => {
  const host = start('main'), peer = new FlowPeer({ ready: reporting });
  const handle = await peer.mountReady(host, {}, reporting), receive = vi.fn();
  handle.onMessage(receive);
  handle.send(render);
  await peer.expectWork(1);
  if (clock === 'wall') {
    const now = Date.now;
    vi.spyOn(Date, 'now').mockImplementation(() => now() + 5000);
  } else vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 5000);
  peer.reply(0, 0.25, { signals: [peer.stage(report)], receipt: true });
  await verdict(peer, Op.Cancel);
  expect(receive).not.toHaveBeenCalled();
  host.dispose();
});
