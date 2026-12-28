import { configure, FlowPeer, hello, render, until } from './flow-peer.ts';
import { start } from './sink-placement.ts';
import { expect, it, vi } from 'vitest';
import { Op } from '@sandwichfarm/flow/types';
import { WUBL_FLOW } from '@wubl/protocol';
import { DeviceSamples } from '../src/device-samples.ts';

const audio = { type: 'sample.load', id: 'hit', frames: 2, pcm: Float32Array.of(0.25, 0, 0.125, -0.5) };
const offline = { ...render, offline: true };
const effect = { ...hello, role: 'effect', sidechain: true };
const configureSample = () => new FlowPeer({ ready: { ...hello, samples: true }, maxBytes: 8, reviewed: true });
const chain = { track: 0, t0: 12, frames: 1, playing: true, bpm: 130, direct: false };

function ack(peer: FlowPeer, offset: number, id = 'hit', serial = 1) {
  peer.signal({ type: 'sample.ack', id, offset, serial });
}

it.each(['main', 'sink', 'combined'] as const)('holds cancelled work until retirement and snapshots borrowed audio on %s', async mode => {
  const host = start(mode);
  const peer = new FlowPeer({ ready: effect, capacity: 1, reviewed: true });
  const handle = await peer.mountReady(host);
  const inbox = vi.fn();
  handle.onMessage(inbox);
  handle.send(offline);
  await peer.expectWork(1);
  host.cancelOffline();
  const input = Float32Array.of(0.25, -0.5);
  const event = { kind: 'param', t: 12, id: 'volume', value: 0.6 };
  handle.send({ ...render, input, sidechain: input, events: [event] }, true);
  expect(input.byteLength).toBe(8);
  input.fill(0);
  event.value = 0;
  await until(() => expect(peer.messages.at(-1)).toMatchObject({ op: Op.Cancel, id: peer.work[0]?.id }));
  expect(peer.work).toHaveLength(1);
  peer.reply(0, 0.75);
  await peer.expectWork(2);
  const work = peer.work[1]!;
  expect(work.meta).toMatchObject({
    hasInput: true, hasSidechain: true, events: [{ kind: 'param', t: 12, id: 'volume', value: 0.6 }],
  });
  expect(work.data).toEqual(new Uint8Array(Float32Array.of(0.25, -0.5).buffer));
  expect(work.auxiliary).toEqual(work.data);
  expect(work.auxiliary?.buffer).not.toBe(work.data?.buffer);
  peer.reply(1, -0.25);
  await until(() => expect(inbox).toHaveBeenCalledOnce());
  expect(inbox).toHaveBeenLastCalledWith({
    type: 'block', t0: 12, frames: 1, ms: 0.1, pcm: Float32Array.of(-0.25, -0.25),
  });
  expect(host['normal'].size).toBe(0);
  host.dispose();
});

it.each(['main', 'sink', 'combined'] as const)('checks a hot bypass against the matching host snapshot on %s', async mode => {
  const host = start(mode), peer = new FlowPeer({ ready: effect, capacity: 1, reviewed: true });
  const handle = await peer.mountReady(host);
  const inbox = vi.fn(), stopped = vi.fn();
  handle.onMessage(inbox);
  handle.onClosed(stopped);
  handle.send({ ...offline, input: Float32Array.of(6, 6) });
  await peer.expectWork(1);
  host.cancelOffline();
  const input = Float32Array.of(5, 5);
  handle.send({ ...render, input });
  input.fill(0);
  peer.reply(0, 6);
  await peer.expectWork(2);
  peer.reply(1, 5);
  await until(() => expect(inbox).toHaveBeenLastCalledWith(expect.objectContaining({ pcm: Float32Array.of(5, 5) })));
  expect(stopped).not.toHaveBeenCalled();
  handle.send({ ...render, t0: 13, input: Float32Array.of(5, 6) });
  await peer.expectWork(3);
  peer.reply(2, 5);
  await until(() => expect(stopped).toHaveBeenCalledWith(expect.stringContaining('sample value')));
  expect(host['normal'].size).toBe(0);
  host.dispose();
});

it('cancels a reordered answer that reached FLOW before its predecessor', async () => {
  const host = start('main'), peer = new FlowPeer();
  const handle = await peer.mountReady(host);
  const inbox = vi.fn();
  handle.onMessage(inbox);
  handle.send(render);
  handle.send(offline);
  peer.signal({ type: 'param', id: 'volume', value: 0.9 });
  await peer.expectWork(2);
  peer.reply(1, 0.7);
  const barrier = { type: 'state', id: 'barrier', state: 42 };
  peer.signal(barrier);
  await until(() => expect(inbox).toHaveBeenCalledWith(barrier));
  host.cancelOffline();
  peer.reply(0, 0.1);
  handle.send(render);
  await peer.expectWork(3);
  peer.reply(2, 0.5);
  await until(() => expect(inbox).toHaveBeenCalledTimes(4));
  expect(inbox.mock.calls.slice(-2).map(([row]) => row.pcm)).toEqual([
    Float32Array.of(0.1, 0.1), Float32Array.of(0.5, 0.5),
  ]);
  host.dispose();
});

it.each(['main', 'sink', 'combined'] as const)('drains one acknowledged chunk at a time before controls and work on %s', async mode => {
  const host = start(mode), peer = configureSample();
  const handle = await peer.mountReady(host);
  const worker = host['worker'];
  const post = worker instanceof MessagePort ? vi.spyOn(worker, 'postMessage') : undefined;
  handle.send(audio);
  handle.send({ ...audio, id: 'snare' });
  if (mode !== 'main') {
    const channel = host['handles'].get(handle)!.channelId;
    expect(post).toHaveBeenNthCalledWith(1, { t: 'device', channel, payload: { type: 'sample.load', ticket: 1 } }, []);
    expect(post).toHaveBeenNthCalledWith(2, { t: 'device', channel, payload: { type: 'sample.load', ticket: 2 } }, []);
  }
  const state = { version: 1, gain: 0.25 };
  handle.send({ type: 'state.set', state });
  handle.send(offline);
  handle.send(render);
  host.cancelOffline();
  state.gain = 1;
  await until(() => expect(peer.controls).toHaveLength(2));
  expect(peer.controls[1]).toMatchObject({ meta: { type: 'sample.chunk', id: 'hit', serial: 1, offset: 0, frames: 2 } });
  expect(peer.controls[1]?.data).toEqual(new Uint8Array(audio.pcm.buffer, 0, 8));
  ack(peer, 1);
  await until(() => expect(peer.controls[2]?.data).toEqual(new Uint8Array(audio.pcm.buffer, 8, 8)));
  ack(peer, 2);
  await until(() => expect(peer.controls[3]?.meta).toMatchObject({ id: 'snare', serial: 2, offset: 0 }));
  ack(peer, 1, 'snare', 2);
  await until(() => expect(peer.controls).toHaveLength(5));
  expect(peer.work).toHaveLength(0);
  ack(peer, 2, 'snare', 2);
  await peer.expectWork(1);
  expect(peer.messages.at(-2)?.meta).toEqual({ type: 'state.set', state: { version: 1, gain: 0.25 } });
  expect(peer.work[0]?.meta).toMatchObject({ playing: true, events: [] });
  expect(peer.messages.some(row => row.op === Op.Cancel)).toBe(false);
  host.dispose();
});

it('charges entire retained samples and rejects out-of-order credit', () => {
  const loans = new DeviceSamples(vi.fn(), vi.fn());
  expect(() => loans.stage({ ...audio, id: 'a'.repeat(257) })).toThrow('sample load');
  expect(() => loans.stage({ ...audio, frames: 3 })).toThrow('sample load');
  const pcm = new Float32Array(new ArrayBuffer(2 * 1024 * 1024), 16, 4);
  for (let i = 0; i < 128; i++) loans.stage({ ...audio, pcm });
  expect(() => loans.stage({ ...audio, pcm })).toThrow('sample transfer refused');
  expect(() => loans.respond({ ticket: 2, maxBytes: 8 })).toThrow('unexpected sample request');
  expect(() => loans.respond({ ticket: 1, ack: {} })).toThrow('invalid sample acknowledgement');
  loans.dispose();
});

it('expires before an unresponsive worker ever requests the first sample chunk', async () => {
  const host = start('combined'), peer = configureSample();
  const handle = await peer.mount(host), closed = vi.fn();
  handle.onClosed(closed);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  handle.send(audio);
  vi.advanceTimersByTime(1499);
  handle.send({ ...audio, id: 'later' });
  vi.advanceTimersByTime(1);
  expect(closed).toHaveBeenCalledExactlyOnceWith('sample transfer timed out');
  expect(peer.controls).toHaveLength(0);
  host.dispose();
});

it('closes a combined worker upload on an ACK for the wrong offset and releases its reservation', async () => {
  const host = start('combined'), peer = configureSample();
  const handle = await peer.mountReady(host), closed = vi.fn();
  handle.onClosed(closed);
  handle.send(audio);
  handle.send(render);
  await until(() => expect(peer.controls).toHaveLength(2));
  ack(peer, 2);
  await until(() => expect(closed).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('sample acknowledgement')));
  expect(host['handles'].get(handle)?.uploads).toBeUndefined();
  expect(host['normal'].size).toBe(0);
  expect(peer.work).toHaveLength(0);
  host.dispose();
});

it('rejects duplicate delivery or a raw sample on the private command link', async () => {
  const host = start('main'), first = configureSample(), second = configureSample();
  const handle = await first.mount(host), next = await second.mount(host);
  const stopped = vi.fn();
  handle.onClosed(stopped);
  handle.send(audio);
  await until(() => expect(first.controls).toHaveLength(1));
  host['local'].upload(host['handles'].get(handle)!.channelId);
  expect(stopped).toHaveBeenCalledExactlyOnceWith('unexpected sample delivery');
  expect(() => host['local'].send(host['handles'].get(next)!.channelId, audio)).toThrow('invalid sample ticket');
  expect(second.controls).toHaveLength(0);
  host.dispose();
});

it('terminates a sample transfer when no signal credit is left', async () => {
  vi.spyOn(performance, 'now').mockReturnValue(performance.now());
  const host = start('main'), peer = configureSample();
  const handle = await peer.mount(host), closed = vi.fn();
  handle.onClosed(closed);
  for (let i = 0; i < 256; i++) handle.send({ type: 'state.get', id: 'value' });
  handle.send(audio);
  expect(closed).toHaveBeenCalledExactlyOnceWith('sample transmission refused');
  host.dispose();
});

it('bounds the upload queue and terminates on a missing acknowledgement', async () => {
  const host = start('main'), peer = configureSample();
  const handle = await peer.mount(host);
  const closed = vi.fn();
  handle.onClosed(closed);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  handle.send(audio);
  const signal = { type: 'state.get', id: 'later' };
  for (let i = 0; i < WUBL_FLOW.capacity; i++) handle.send(signal);
  expect(() => handle.send(signal)).toThrow('queue full');
  vi.advanceTimersByTime(1499);
  expect(closed).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(closed).toHaveBeenCalledExactlyOnceWith('sample transfer timed out');
  host.dispose();
});

it.each([
  [{ type: 'sample.ack', id: 'missing', offset: 1, serial: 1 }, 'sample acknowledgement'],
  [{ type: 'param', id: 'other', value: 0 }, 'processor parameter'],
  [{ type: 'param', id: 'volume', value: 2 }, 'processor parameter'],
  [{ type: 'ready' }, 'unexpected processor ready'],
  [hello, 'inconsistent'],
] as const)('rejects unsolicited or inconsistent signals %o', async (value, reason) => {
  const host = start('main'), peer = new FlowPeer();
  const handle = await peer.mount(host);
  const closed = vi.fn();
  handle.onClosed(closed);
  peer.signal(value);
  await until(() => expect(closed).toHaveBeenCalledWith(expect.stringContaining(reason)));
  expect(peer.dispose).toHaveBeenCalledOnce();
  host.dispose();
});

it('enforces declared input and sample capabilities before transmission', async () => {
  const host = start('main'), peer = new FlowPeer();
  const handle = await peer.mountReady(host);
  const pcm = audio.pcm.subarray(0, 2);
  expect(() => handle.send({ ...render, input: pcm })).toThrow('instrument input');
  expect(() => handle.send({ ...render, sidechain: pcm })).toThrow('undeclared sidechain');
  expect(() => handle.send({ ...configure, encoding: 'i16b64' })).toThrow('stereo configuration');
  expect(() => handle.send(audio)).toThrow('sample transfer refused');
  expect(peer.dispose).toHaveBeenCalledOnce();
  const load = await configureSample().mount(host);
  expect(() => load.send({ ...audio, pcm: null })).toThrow('sample load');
  expect(host['routes'].size).toBe(0);
  host.dispose();
});

const patchParams = Array.from({ length: 256 }, (_, i) => ({
  id: 'p' + i, name: 'Parameter ' + i, min: i - 0.5, max: i + 0.5, default: i,
}));

it.each(['main', 'sink', 'combined'] as const)('delivers all 256 declared parameters once in authored order on %s', async mode => {
  const host = start(mode), peer = new FlowPeer({ ready: { ...hello, params: patchParams } });
  const handle = await peer.mount(host), inbox = vi.fn();
  handle.onMessage(inbox);
  const changes = patchParams.map(({ id, min, max }, i) => ({ id, value: i % 2 ? min : max })).reverse();
  const batch = { type: 'param.batch', changes };
  const next = { type: 'param', id: 'p0', value: 0.25 };
  peer.signal(batch);
  peer.signal(next);
  await until(() => expect(inbox).toHaveBeenLastCalledWith(next));
  expect(inbox.mock.calls).toEqual([[expect.objectContaining({ type: 'hello' })], [batch], [next]]);
  host.dispose();
});

const invalidBatch = 'Invalid wubl audio parameter batch';
const invalidValue = 'invalid processor parameter';
const valid = { id: 'p0', value: 0.1 };

it('closes on an otherwise valid preset carrying extra bytes on the private port', async () => {
  const host = start('main'), peer = new FlowPeer();
  const handle = await peer.mount(host), inbox = vi.fn(), closed = vi.fn();
  handle.onMessage(inbox);
  handle.onClosed(closed);
  peer.signal({ type: 'param.batch', changes: [{ id: 'volume', value: 1 }] }, Uint8Array.of(1));
  await until(() => expect(closed).toHaveBeenCalledExactlyOnceWith('Invalid wubl audio device signal'));
  expect(inbox).toHaveBeenCalledExactlyOnceWith(hello);
  host.dispose();
});

it.each([
  ['empty', [], invalidBatch],
  ['duplicate', [valid, { ...valid, value: 0.3 }], invalidBatch],
  ['malformed', [valid, { id: 'p1', value: null }], invalidBatch],
  ['oversized', Array.from({ length: 257 }, (_, i) => ({ id: 'p' + i, value: i })), invalidBatch],
  ['undeclared', [valid, { id: 'p256', value: 256 }], invalidValue],
  ['below minimum', [valid, { id: 'p1', value: 0.49 }], invalidValue],
  ['above maximum', [valid, { id: 'p1', value: 1.51 }], invalidValue],
] as const)('refuses a %s batch before delivering any valid prefix', async (_, changes, reason) => {
  const host = start('combined'), peer = new FlowPeer({ ready: { ...hello, params: patchParams } });
  const handle = await peer.mount(host), inbox = vi.fn(), closed = vi.fn();
  handle.onMessage(inbox);
  handle.onClosed(closed);
  peer.signal({ type: 'param.batch', changes });
  await until(() => expect(closed).toHaveBeenCalledExactlyOnceWith(reason));
  expect(inbox).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'hello' }));
  expect(peer.dispose).toHaveBeenCalledOnce();
  host.dispose();
});

it('rejects malformed PCM exactly once without interrupting an unrelated instance', async () => {
  const host = start('combined'), bad = new FlowPeer(), good = new FlowPeer();
  const first = await bad.mountReady(host), second = await good.mountReady(host);
  const closed = vi.fn(), delivered = vi.fn();
  first.onClosed(closed);
  second.onMessage(delivered);
  first.send(render);
  second.send(render);
  await Promise.all([bad.expectWork(1), good.expectWork(1)]);
  bad.reply(0, 4.01);
  good.reply(0, 0.4);
  await until(() => expect(closed).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('sample value')));
  await until(() => expect(delivered).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'block' })));
  expect(host['routes'].size).toBe(1);
  expect(host['normal'].size).toBe(0);
  host.dispose();
});

it.each(['sink', 'combined'] as const)('never turns a failed compiled insert into a dry success on %s', async mode => {
  const host = start(mode), source = new FlowPeer({ reviewed: true });
  const insert = new FlowPeer({ wasm: true, descriptor: effect, ready: effect });
  const instrument = await source.mountReady(host), processor = await insert.mountReady(host);
  const stages = [instrument, processor].map(handle => ({ handle, events: [] }));
  const closed = vi.fn(), done = vi.fn();
  processor.onClosed(closed);
  expect(host.sendChain(stages, chain, done)).toBe(true);
  await source.expectWork(1);
  source.reply(0);
  await insert.expectWork(1);
  expect(insert.work[0]?.data).toEqual(new Uint8Array(Float32Array.of(0.25, 0.25).buffer));
  insert.reply(0, 4.01);
  await until(() => expect(closed).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('sample value')));
  expect(done).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ error: 'channel closed' }));
  expect(done.mock.calls[0]![0]).not.toHaveProperty('pcm');
  const next = vi.fn();
  expect(host.sendChain(stages.slice(0, 1), { ...chain, t0: 13 }, next)).toBe(true);
  await source.expectWork(2);
  source.reply(1, 0.5);
  await until(() => expect(next).toHaveBeenCalledExactlyOnceWith({ ms: [0.1], pcm: Float32Array.of(0.5, 0.5) }));
  expect(done).toHaveBeenCalledOnce();
  host.dispose();
});

it.each(['sink', 'combined'] as const)('retires a queued stage before an already posted %s completion', async mode => {
  const host = start(mode), first = new FlowPeer({ reviewed: true }), second = new FlowPeer({ ready: effect, reviewed: true });
  const source = await first.mountReady(host), insert = await second.mountReady(host);
  const done = vi.fn();
  expect(host.sendChain([source, insert].map(handle => ({ handle, events: [] })), chain, done)).toBe(true);
  await first.expectWork(1);
  insert.close();
  expect(done).toHaveBeenCalledExactlyOnceWith({ ms: [], error: 'channel closed' });
  expect(host['chains'].size).toBe(0);
  host['onWorker']({ t: 'done', id: 1, ms: [1, 1], pcm: Float32Array.of(0.5, 0.5) });
  await until(() => expect(first.messages.at(-1)?.op).toBe(Op.Cancel));
  first.reply(0);
  expect(done).toHaveBeenCalledOnce();
  expect(second.work).toHaveLength(0);
  host.dispose();
});

it.each(['sink', 'combined'] as const)('recovers the same processor on %s and rejects old replies', async place => {
  const host = start(place), peer = new FlowPeer({ reviewed: true });
  const handle = await peer.mountReady(host, {}, hello);
  const before = host['handles'].get(handle)!.channelId;
  const starting = vi.fn(), restored = vi.fn(), inbox = vi.fn();
  handle.onReconnecting?.(starting);
  handle.onReconnected?.(restored);
  handle.onMessage(inbox);
  handle.send(render);
  await peer.expectWork(1);
  host['worker']!.dispatchEvent(new MessageEvent('messageerror'));
  await until(() => expect(inbox).toHaveBeenCalledExactlyOnceWith(hello));
  expect(starting).toHaveBeenCalledWith(expect.any(String), [12]);
  expect(restored).toHaveBeenCalledOnce();
  expect(host['handles'].get(handle)?.channelId).not.toBe(before);
  handle.send(render);
  await peer.expectWork(2);
  peer.reply(0, 0.75);
  peer.reply(1, -0.2);
  await until(() => expect(inbox).toHaveBeenCalledTimes(2));
  expect(inbox).toHaveBeenLastCalledWith(expect.objectContaining({ pcm: Float32Array.of(-0.2, -0.2) }));
  host.dispose();
});

it('fails closed if a pending upload makes recovery ambiguous', async () => {
  const host = start('sink'), peer = configureSample();
  const handle = await peer.mount(host);
  const closed = vi.fn();
  handle.onReconnecting?.(vi.fn());
  handle.onReconnected?.(vi.fn());
  handle.onClosed(closed);
  handle.send(audio);
  await until(() => expect(peer.controls).toHaveLength(1));
  host['worker']!.dispatchEvent(new MessageEvent('messageerror'));
  expect(closed).toHaveBeenCalledWith(expect.stringContaining('cannot resume'));
  host.dispose();
});

it('rejects recovery between a configuration and its confirmation', async () => {
  const host = start('sink'), peer = new FlowPeer({ reviewed: true });
  const handle = await peer.mount(host), closed = vi.fn();
  handle.onReconnecting?.(vi.fn());
  handle.onReconnected?.(vi.fn());
  handle.onClosed(closed);
  handle.send(configure);
  await until(() => expect(peer.controls).toHaveLength(1));
  host['worker']!.dispatchEvent(new MessageEvent('messageerror'));
  expect(closed).toHaveBeenCalledWith(expect.stringContaining('cannot resume'));
  host.dispose();
});

it('respects peer capacity across consecutive drain attempts without changing authored order', async () => {
  const host = start('main'), peer = new FlowPeer({ capacity: 1 });
  const handle = await peer.mountReady(host);
  for (const t0 of [0, 1, 2]) handle.send({ ...render, t0 });
  for (let i = 0; i < 3; i++) {
    await peer.expectWork(i + 1);
    expect(peer.work[i]?.start).toBe(i);
    peer.reply(i);
  }
  host.dispose();
});

it('does not silently drop a control which exceeds the negotiated send budget', async () => {
  vi.spyOn(performance, 'now').mockReturnValue(performance.now());
  const host = start('main'), peer = new FlowPeer();
  const handle = await peer.mount(host);
  const message = { type: 'state.get', id: 'value' };
  for (let i = 0; i < 256; i++) handle.send(message);
  expect(() => handle.send(message)).toThrow('signal refused');
  host.dispose();
});

it('fails the pending request if the real port becomes unusable during send', async () => {
  const host = start('main'), peer = new FlowPeer();
  const post = vi.spyOn(peer.pair.port1, 'postMessage');
  const handle = await peer.mountReady(host);
  const closed = vi.fn();
  handle.onClosed(closed);
  post.mockImplementationOnce(() => { throw new Error('transfer failed'); });
  expect(() => handle.send(render)).toThrow('device pull refused');
  expect(closed).toHaveBeenCalledExactlyOnceWith('port-error');
  expect(peer.dispose).toHaveBeenCalledOnce();
  host.dispose();
});
