import { configure, FlowPeer, hello, identity, render, until } from './flow-peer.ts';
import { start } from './sink-placement.ts';
import { mountLegacyFrame } from '../src/legacy-supervision.ts';
import { expect, it, vi } from 'vitest';
import { installGuest } from '@sandwichfarm/flow/guest';
import { Op } from '@sandwichfarm/flow/types';
import * as codec from '@sandwichfarm/flow/cbor';
import { isolateStageEvents } from '@wubl/protocol/host';
import { decodeNativeAudioWork, type Block } from '@wubl/protocol';
import { SinkWorkerCore } from '../src/sink-worker-core.ts';
import type { WorkerHostMessage } from '../src/worker-protocol.ts';

vi.mock('../src/legacy-supervision.ts', () => ({ mountLegacyFrame: vi.fn() }));

const block = { track: 0, t0: 1234, frames: 512, bpm: 130, playing: true, direct: false };
const parentBytes = 4 << 20;
const values = [11, 22, 33];
const markers = [201, 202, 203, 204];

function event(t: number, bytes: Uint8Array) {
  return { kind: 'data', t, data: { fields: [bytes] } };
}

function fixture(t: number) {
  const parent = new Uint8Array(parentBytes).fill(55);
  [0, 455, 459, parent.length - 1].forEach((index, i) => { parent[index] = markers[i]!; });
  parent.set(values, 456);
  return { parent, events: [event(t, parent.subarray(456, 459))] };
}

function field(value: unknown): Uint8Array {
  const { events } = value as { events: readonly ReturnType<typeof event>[] };
  const bytes = events[0]?.data.fields[0];
  if (!(bytes instanceof Uint8Array)) throw new Error('expected nested event bytes');
  return bytes;
}

function checkSpan(bytes: Uint8Array) {
  expect([...bytes]).toEqual(values);
  expect(bytes.byteLength).toBe(3);
  expect(bytes.byteOffset).toBe(0);
  expect(bytes.buffer.byteLength).toBe(3);
}

// Both frame selectors exercise the guest endpoint and decode inside the process callback.
async function instrument(host: ReturnType<typeof start>, source: 'instrument' | 'effect' | 'legacy' = 'instrument') {
  const role = source === 'legacy' ? 'instrument' : source;
  const introduction = { ...hello, role, ...(source === 'legacy' && { legacy: true }) };
  const peer = new FlowPeer({ reviewed: true, silent: true });
  const port = peer.pair.port2;
  port.onmessage = null;
  const packets: ArrayBuffer[] = [], fields: Uint8Array[] = [], destinations: Float32Array[] = [];
  port.addEventListener('message', ({ data }) => {
    if (data.op === Op.Work && data.data === undefined && data.auxiliary === undefined) packets.push(data.meta);
  });
  const guest = installGuest(port, undefined, 'guarded');
  guest.define({ ...identity, role }, {
    open() { if (!guest.signal(introduction)) throw new Error('introduction refused'); },
    signal(meta) {
      if (!meta || typeof meta !== 'object' || !('type' in meta) || meta.type !== 'configure'
        || !guest.signal({ type: 'ready' })) throw new Error('configuration refused');
    },
    process(work) {
      const job = decodeNativeAudioWork(work);
      if (job.events.length) fields.push(field(job));
      destinations.push(job.destination);
      job.destination.fill(0.25);
    },
  });
  if (source === 'legacy') vi.mocked(mountLegacyFrame).mockResolvedValueOnce(peer.iframe);
  const handle = source === 'legacy'
    ? await host.mount('old', '<title>Legacy</title>', { title: 'Legacy', protocol: 'napplet' })
    : await peer.mount(host);
  const messages = vi.fn();
  handle.onMessage(messages);
  handle.send(configure);
  const announced = source === 'legacy' ? { ...introduction, transport: 'legacy' } : introduction;
  await until(() => expect(messages.mock.calls).toEqual([[announced], [{ type: 'ready' }]]));
  const control = host['worker'];
  if (!(control instanceof MessagePort)) throw new Error('test requires the real private sink channel');
  return { handle, control, packets, fields, destinations };
}

it.each(['sink', 'combined'] as const)('compares chain and single-device event backing at each %s boundary', async mode => {
  const host = start(mode);
  try {
    const { handle, control, packets, fields } = await instrument(host);
    const incomingChain = vi.spyOn(SinkWorkerCore.prototype, 'start');
    const incomingDevice = vi.spyOn(SinkWorkerCore.prototype, 'device');
    const returned: Uint8Array[] = [];
    control.addEventListener('message', ({ data }: MessageEvent<WorkerHostMessage>) => {
      if (data.t === 'pull' || data.t === 'device') returned.push(field(data.payload));
    });
    const first = fixture(block.t0), second = fixture(block.t0 + block.frames);
    const done = vi.fn(), normal: Float32Array[] = [];
    handle.onMessage(value => {
      const row = value as Block;
      if (row.type === 'block' && row.pcm instanceof Float32Array) normal.push(row.pcm);
    });
    expect(host.sendChain([{ handle, events: first.events }], block, done)).toBe(true);
    first.parent.fill(0);
    await until(() => expect(done).toHaveBeenCalledOnce());
    expect(done.mock.calls[0]![0].pcm.byteLength).toBe(4096);
    handle.send({ ...render, t0: block.t0 + block.frames, frames: block.frames, events: second.events });
    second.parent.fill(0);
    await until(() => expect(normal.length).toBe(1));
    expect(normal[0]!.byteLength).toBe(4096);

    expect(incomingChain).toHaveBeenCalledOnce();
    expect(incomingDevice).toHaveBeenCalledOnce();
    const chain = field(incomingChain.mock.calls[0]![1][0]);
    const individual = field(incomingDevice.mock.calls[0]![1]);
    checkSpan(chain);
    checkSpan(individual);
    expect(chain.buffer).not.toBe(first.parent.buffer);
    expect(individual.buffer).not.toBe(second.parent.buffer);
    expect(returned).toHaveLength(mode === 'sink' ? 2 : 0);
    if (mode === 'sink') {
      checkSpan(returned[0]!);
      checkSpan(returned[1]!);
      expect(returned[0]!.buffer).not.toBe(chain.buffer);
      expect(returned[1]!.buffer).not.toBe(individual.buffer);
    }
    expect(packets).toHaveLength(2);
    expect(fields).toHaveLength(2);
    for (const [i, packet] of packets.entries()) {
      const t = block.t0 + i * block.frames;
      const expected = codec.encodeValue({ bpm: 130, playing: true, events: [event(t, Uint8Array.from(values))] });
      expect(packet).toBeInstanceOf(ArrayBuffer);
      expect(packet.byteLength).toBe(58);
      expect(new Uint8Array(packet)).toEqual(expected);
      checkSpan(fields[i]!);
    }
  } finally { host.dispose(); }
});

it('borrows scalar controls and prepares a stage containing several byte strings only once', () => {
  const encode = vi.spyOn(codec, 'encodeValue');
  const t = block.t0;
  const flat = Object.assign(Object.create(null), { value: 1 });
  const commands = [
    { kind: 'on', t, note: 60, vel: 1 }, { kind: 'param', t, id: 'volume', value: 0.1 },
    { kind: 'data', t, data: 17 }, { kind: 'data', t, data: [1, 2, 3] },
    { kind: 'data', t, data: flat }, { kind: 'data', t, data: { action: 'stop', other: null } },
  ];
  const bytes = Uint8Array.of(99, ...values, 88).subarray(1, 4);
  expect(isolateStageEvents(Object.assign([], { scratch: bytes }), block)).toStrictEqual([]);
  expect(isolateStageEvents(commands, block)).toBe(commands);
  expect(encode).not.toHaveBeenCalled();
  const events = isolateStageEvents([{ t, kind: 'data', data: bytes }, event(t, bytes)], block);
  expect(encode).toHaveBeenCalledOnce();
  expect(bytes.buffer.byteLength).toBe(5);
  bytes.fill(0);
  checkSpan((events[0] as { data: Uint8Array }).data);
  checkSpan(field({ events: events.slice(1) }));
});

it('falls back to exact encoding for large but valid text or numeric commands', () => {
  const encode = vi.spyOn(codec, 'encodeValue');
  for (const data of ['a'.repeat(24_000), Array.from({ length: 4096 }, (_, index) => index % 16)]) {
    const events = [{ t: block.t0, kind: 'data', data }];
    const snapshot = isolateStageEvents(events, block);
    expect(snapshot).not.toBe(events);
    expect(snapshot).toEqual(events);
  }
  expect(encode).toHaveBeenCalledTimes(2);
});

it('inspects note extensions after stage resolution and snapshots only their authorized span', async () => {
  const host = start('combined');
  try {
    const peer = new FlowPeer({ reviewed: true });
    const handle = await peer.mountReady(host);
    const sink = vi.spyOn(SinkWorkerCore.prototype, 'start');
    const { parent } = fixture(block.t0), done = vi.fn();
    const note = { kind: 'on', t: block.t0, note: 60, vel: 1 };
    const source = vi.fn(() => [note]);
    const request = {
      handle, get events() { return source(); },
      get slot() {
        Object.assign(note, { extra: parent.subarray(456, 459) });
        return undefined;
      },
    };
    expect(host.sendChain([request], block, done)).toBe(true);
    expect(source).toHaveBeenCalledOnce();
    parent.fill(0);
    await peer.expectWork(1);
    const events = sink.mock.calls[0]![1][0]!.events;
    checkSpan((events[0] as { extra: Uint8Array }).extra);
    const wire = peer.work[0]!.meta as { events: { extra: Uint8Array }[] };
    checkSpan(wire.events[0]!.extra);
    peer.reply(0);
    await until(() => expect(done).toHaveBeenCalledOnce());
  } finally { host.dispose(); }
});

it('refuses changing, oversized, unsupported or withdrawn events before a mixer lease or transfer', async () => {
  const host = start('combined');
  try {
    const { handle, control } = await instrument(host);
    const post = vi.spyOn(control, 'postMessage'), open = vi.fn(() => 7), done = vi.fn();
    const bytes = new Uint8Array(65_537).fill(10), samples = Float32Array.of(1, 2);
    const getter = vi.fn().mockReturnValueOnce(1).mockReturnValue(bytes);
    const change = { kind: 'panic', t: block.t0, get extra() { return getter(); } };
    const item = Object.defineProperty([], 0, { enumerable: true, get: getter });
    const sparse = [1, 2];
    sparse.length = 5;
    const malformed = [
      bytes, samples, new Map(), 1n, sparse, new Array(65_537), 'a'.repeat(65_537), '漢'.repeat(22_000),
      { ['x'.repeat(65_537)]: true },
    ].map(data => [{ kind: 'data', t: block.t0, data }]);
    const direct = { ...block, direct: true };
    for (const events of [...malformed, [change], item]) {
      expect(host.sendChain([{ handle, events }], direct, done, open)).toBe(false);
    }
    const malformedRequest = { handle, events: [] };
    Reflect.set(malformedRequest, 'events', null);
    expect(host.sendChain([malformedRequest], direct, done, open)).toBe(false);
    expect(getter).not.toHaveBeenCalled();
    expect(bytes.byteLength).toBe(65_537);
    expect(samples.byteLength).toBe(8);
    expect(post).not.toHaveBeenCalled();
    const stale = { handle, get events() { handle.close(); return []; } };
    expect(host.sendChain([stale], direct, done, open)).toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect(done).not.toHaveBeenCalled();
    expect(host['chains'].size).toBe(0);
  } finally { host.dispose(); }
});

it.each(['sink', 'combined'] as const)('applies the same FLOW event limits to a historical source and current insert on %s', async mode => {
  const host = start(mode);
  try {
    const source = await instrument(host, 'legacy');
    const insert = await instrument(host, 'effect');
    expect(source.handle.protocol).toBe('napplet');
    expect(insert.handle.protocol).toBe('flow');
    const sink = vi.spyOn(SinkWorkerCore.prototype, 'start');
    const historical = Float32Array.of(0.125, -0.5), bytes = fixture(block.t0), done = vi.fn();
    const unsupported = [{ t: block.t0, kind: 'data', data: historical }];
    const effect = { handle: insert.handle, events: bytes.events };
    const open = vi.fn(() => 7);
    expect(host.sendChain([{ handle: source.handle, events: unsupported }, effect], { ...block, direct: true }, done, open))
      .toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect(historical.byteLength).toBe(8);
    const events = [event(block.t0, new Uint8Array(historical.buffer))];
    expect(host.sendChain([{ handle: source.handle, events }, effect], block, done)).toBe(true);
    historical.fill(0);
    bytes.parent.fill(0);
    await until(() => expect(done).toHaveBeenCalledOnce());
    expect(done.mock.calls[0]![0].pcm.byteLength).toBe(4096);
    expect(sink).toHaveBeenCalledOnce();
    const stages = sink.mock.calls[0]![1];
    const expected = new Uint8Array(Float32Array.of(0.125, -0.5).buffer);
    expect(field(stages[0])).toEqual(expected);
    expect(source.fields).toEqual([expected]);
    checkSpan(field(stages[1]));
    expect(insert.fields).toHaveLength(1);
    checkSpan(insert.fields[0]!);
    expect(source.destinations[0]!.byteLength).toBe(0);
    expect(insert.destinations[0]!.byteLength).toBe(0);
  } finally { host.dispose(); }
});

it.each([true, false])('tracks exact PCM through direct mixer transfer=%s and callback delivery', async transfer => {
  const host = start('combined'), mixer = new MessageChannel();
  try {
    const { handle, control, destinations } = await instrument(host);
    const attached = vi.spyOn(SinkWorkerCore.prototype, 'attachMixer');
    const results = vi.spyOn(SinkWorkerCore.prototype, 'result');
    const mixed: Float32Array[] = [], received: Float32Array[] = [];
    mixer.port2.onmessage = ({ data }) => mixed.push(data.data);
    control.addEventListener('message', ({ data }: MessageEvent<WorkerHostMessage>) => {
      if (data.t === 'done' && data.pcm) received.push(data.pcm);
    });
    host.attachMixer(mixer.port1, transfer);
    await until(() => expect(attached).toHaveBeenCalledOnce());
    const post = vi.spyOn(attached.mock.calls[0]![0], 'postMessage');
    const stages = [{ handle, events: [] }], direct = vi.fn(), callback = vi.fn();
    expect(host.sendChain(stages, { ...block, direct: true, token: 7 }, direct)).toBe(true);
    await until(() => expect(direct).toHaveBeenCalledOnce());
    await until(() => expect(mixed.length).toBe(1));
    expect(direct.mock.calls[0]![0]).not.toHaveProperty('pcm');
    expect(post).toHaveBeenCalledOnce();
    const [body, list] = post.mock.calls[0]!;
    if (!Array.isArray(list)) throw new Error('expected a transfer list');
    const sent = (results.mock.calls[0]![2] as Block).pcm;
    if (!(sent instanceof Float32Array)) throw new Error('missing validated direct block');
    expect(body.data).toBe(sent);
    expect(list.length).toBe(transfer ? 1 : 0);
    if (transfer) expect(list[0]).toBe(sent.buffer);
    expect(sent.buffer.byteLength).toBe(transfer ? 0 : 4096);
    if (!transfer) sent.fill(-1);
    expect(mixed[0]!.buffer.byteLength).toBe(4096);
    expect(mixed[0]!.every(value => value === 0.25)).toBe(true);

    expect(host.sendChain(stages, { ...block, t0: block.t0 + block.frames }, callback)).toBe(true);
    await until(() => expect(callback).toHaveBeenCalledOnce());
    expect(results.mock.calls.map(row => row[3])).toEqual([true, true]);
    expect((results.mock.calls[1]![2] as { pcm: Float32Array }).pcm.buffer.byteLength).toBe(0);
    expect(received).toHaveLength(1);
    expect(callback.mock.calls[0]![0].pcm).toBe(received[0]);
    expect(received[0]!.buffer.byteLength).toBe(4096);
    expect(received[0]!.every(value => value === 0.25)).toBe(true);
    expect(destinations.map(view => view.byteLength)).toEqual([0, 0]);
    expect(post).toHaveBeenCalledOnce();
  } finally {
    host.dispose();
    mixer.port1.close();
    mixer.port2.close();
  }
});
