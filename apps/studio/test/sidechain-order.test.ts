import { expect, it, vi } from 'vitest';
import { LiveFifo, type DeviceRef } from '@wubl/engine';
import type { Render } from '@wubl/protocol';
import { BLOCK, SAMPLE_RATE } from '../src/audio/backend.ts';
import { builtinPin } from '../src/builtin-projection.ts';
import { attach, instrument, playable, rig } from './simulated-studio.ts';

const samples = (value: number) => new Float32Array(BLOCK * 2).fill(value);
const device = (kind: string): DeviceRef => ({ id: kind, kind, pin: builtinPin(kind, 'iframe'), params: {} });

async function graph(receiverFirst = false, sink = false) {
  const drums = device('drums');
  const song = playable(drums);
  const voice = { ...device('op1-vocoder'), sidechain: song.tracks[0]!.id };
  const tracks = [song.tracks[0]!, { ...song.tracks[1]!, instrument: voice }];
  const { studio } = rig({ ...song, tracks: receiverFirst ? tracks.reverse() : tracks }, sink);
  if (sink) vi.spyOn(studio.host, 'sendChain').mockReturnValue(false);
  const source = await attach(studio, drums);
  const receiver = await attach(studio, voice, { ...instrument, sidechain: true });
  const received: [number, number | null][] = [];
  receiver.respond(({ t0, sidechain }) => {
    received.push([t0, sidechain instanceof Float32Array ? sidechain[0]! : null]);
    return samples(0.125);
  });
  function dispatch() {
    const plan = studio.scheduler.next(false);
    studio['dispatch'](plan, performance.now());
    return plan.t0;
  }
  function deliver(t0: number, pcm = samples(0.25)) {
    source.reply({ type: 'block', t0, frames: BLOCK, pcm });
  }
  function refuse() {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    source.send.mockImplementationOnce(() => { throw Error('source refused'); });
  }
  function switchInput(sidechain?: string) {
    const song = studio.project;
    const position = receiver.session.info.track;
    const instrument = { ...device(voice.kind), ...(sidechain && { sidechain }) };
    const tracks = song.tracks.with(position, { ...song.tracks[position]!, instrument });
    studio.setProject({ ...song, tracks });
  }
  function released() {
    expect(studio['sidechains'].pending).toBe(0);
    expect(studio['jobs'].size).toBe(0);
    expect(source.session.outstanding).toBe(0);
    expect(receiver.session.outstanding).toBe(0);
  }
  return { studio, source, receiver, received, dispatch, deliver, refuse, switchInput, released };
}

it.each([false, true])('holds a newer silent substitution behind viable input (receiver first %s)', async first => {
  const { studio, receiver, received, dispatch, deliver, refuse, released } = await graph(first);
  const older = dispatch();
  refuse();
  const newer = dispatch();
  expect(received).toEqual([]);
  expect(receiver.session.outstanding).toBe(0);
  deliver(older);
  expect(received).toEqual([[older, 0.25], [newer, null]]);
  expect(studio.routingDiagnostics.lostBlocks).toBe(1);
  expect(studio['governor'].inFlightSince(0)).toBe(0);
  released();
});

async function heldInstrument(sink = false) {
  const setup = await graph(false, sink);
  const { receiver, studio, deliver, dispatch } = setup;
  const scheduler = studio.scheduler;
  const note = 60;
  const attack = { kind: 'on', note, vel: 0.6 } as const;
  const release = { kind: 'off', note } as const;
  const requests: Render[] = [];
  receiver.respond(request => { requests.push(request); return samples(0); });
  scheduler.live(1, attack);
  deliver(dispatch());
  expect(requests[0]!.events).toContainEqual({ ...attack, t: 0 });
  dispatch();
  function expire() {
    const held = dispatch();
    deliver(held);
    expect(requests).toHaveLength(1);
    const frame = held + BLOCK + SAMPLE_RATE + 1;
    const restart = Math.ceil(frame / BLOCK) * BLOCK + 3 * BLOCK;
    studio['onAudio']({ t: 'clock', frame, restart, target: restart });
    expect(requests).toHaveLength(1);
    setup.released();
  }
  return { ...setup, scheduler, requests, attack, release, expire };
}

it.each(['off', 'panic'])('restores only the expired receiver %s before a same-frame retrigger', async mode => {
  const { scheduler, requests, attack, release, expire, deliver, dispatch, released } = await heldInstrument();
  if (mode === 'panic') scheduler.panic();
  else scheduler.live(1, release);
  scheduler.live(1, { ...attack, note: 50 });
  scheduler.live(1, { kind: 'data', data: { oneShot: true } });
  expire();
  scheduler.live(1, attack);
  const t = dispatch();
  deliver(t);
  expect(requests[1]!.events).toEqual([mode === 'panic' ? { kind: 'panic', t } : { ...release, t }, { ...attack, t }]);
  deliver(dispatch());
  expect(requests[2]!.events).toEqual([]);
  released();
});

it('keeps unsent current base parameters only, even when the next input is disconnected', async () => {
  const { scheduler, requests, expire, switchInput, deliver, dispatch, released } = await heldInstrument();
  const base = new Map([['wave', 32], ['bands', 10], ['mix', 50]]);
  scheduler.baseParam = (_device, id) => base.get(id);
  for (const [id, value] of base) scheduler.param('op1-vocoder', id, value);
  scheduler.param('op1-vocoder', 'other', 0);
  expire();
  switchInput();
  base.set('mix', 75);
  scheduler.param('op1-vocoder', 'bands', 20);
  scheduler.live(1, { kind: 'off', note: 60 });
  const t = dispatch();
  deliver(t);
  expect(requests[1]!.events).toEqual([
    { kind: 'off', note: 60, t },
    { kind: 'param', id: 'wave', value: 32, t }, { kind: 'param', id: 'bands', value: 20, t },
  ]);
  deliver(dispatch());
  expect(requests[2]!.events).toEqual([]);
  released();
});

it.each(['panic', 'off'])('coalesces expired releases with a fresh %s after seek and stop', async mode => {
  const { scheduler, requests, release, expire, deliver, dispatch, released } = await heldInstrument();
  scheduler.live(1, release);
  scheduler.live(1, release);
  expire();
  scheduler.play();
  scheduler.seek(128);
  scheduler.stop();
  if (mode === 'panic') scheduler.panic();
  else scheduler.live(1, release);
  const t = dispatch();
  deliver(t);
  expect(requests[1]!.events).toEqual([mode === 'panic' ? { kind: 'panic', t } : { ...release, t }]);
  released();
});

it('keeps missed controls out of offline renders and delivers them once after a sink disconnect', async () => {
  const { studio, source, receiver, scheduler, requests, release, expire, dispatch, deliver, released } = await heldInstrument(true);
  scheduler.live(1, release);
  expire();
  studio.exporting = true;
  deliver(dispatch());
  expect(requests[1]!.events).toEqual([]);
  studio.exporting = false;
  beginRecovery([source, receiver], source, []);
  source.connected.mock.calls[0]![0]();
  source.reply(instrument);
  const t = dispatch();
  deliver(t);
  expect(requests).toHaveLength(2);
  receiver.connected.mock.calls[0]![0]();
  receiver.reply({ ...instrument, sidechain: true });
  expect(requests[2]!.events).toEqual([{ ...release, t }]);
  released();
});

it('retries a refused release without duplicating it during a nested dispatch', async () => {
  const { receiver, scheduler, requests, release, expire, switchInput, deliver, dispatch, released } = await heldInstrument();
  scheduler.live(1, release);
  expire();
  switchInput();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  receiver.send.mockImplementationOnce(() => { throw Error('rejected'); });
  deliver(dispatch());
  receiver.respond(request => {
    requests.push(request);
    if (requests.length === 2) deliver(dispatch());
    return samples(0);
  });
  const t = dispatch();
  deliver(t);
  expect(requests.slice(1).map(r => r.events)).toEqual([[{ ...release, t }], []]);
  released();
});

it('bounds recovery by distinct MIDI keys and the maximum parameter count', async () => {
  const { receiver, scheduler, requests, expire, deliver, dispatch, released } = await heldInstrument();
  scheduler.baseParam = () => 1;
  for (let i = 0; i < 257; i++) {
    scheduler.live(1, { kind: 'off', note: i % 128 });
    scheduler.param('op1-vocoder', 'key' + i, 1);
  }
  expire();
  expect(receiver.session.missedParams?.size).toBe(256);
  deliver(dispatch());
  const events = requests[1]!.events;
  expect(events.filter(e => e.kind === 'off')).toHaveLength(128);
  expect(events.filter(e => e.kind === 'param')).toHaveLength(256);
  released();
});

it('resolves overdue waits before a restart and ignores a late source reply for that receiver', async () => {
  const { studio, received, dispatch, deliver, refuse, released } = await graph();
  studio.scheduler.play();
  const older = dispatch();
  const frame = older + 3 * BLOCK;
  const restart = frame + 3 * BLOCK;
  refuse();
  studio['onAudio']({ t: 'clock', frame, restart, target: restart + BLOCK });
  expect(received).toEqual([[older, null], [restart, null]]);
  deliver(older);
  expect(received).toHaveLength(2);
  expect(studio.routingDiagnostics).toMatchObject({ skippedBlocks: 5, lostBlocks: 1 });
  released();
});

it.each([0, 1])('preserves the live one-second retirement boundary at restart, plus %i frame', async extra => {
  const { studio, received, dispatch, deliver, released } = await graph();
  const older = dispatch();
  const frame = older + BLOCK + SAMPLE_RATE + extra;
  const restart = Math.ceil(frame / BLOCK) * BLOCK + 3 * BLOCK;
  studio['onAudio']({ t: 'clock', frame, restart, target: restart });
  expect(received).toEqual(extra ? [] : [[older, null]]);
  expect(studio['sidechains'].pending).toBe(0);
  deliver(older);
  expect(received).toHaveLength(extra ? 0 : 1);
  released();
});

it('borrows ordered input and protects only a reordered block from Web mixer detachment', async () => {
  const { studio, received, dispatch, deliver, released } = await graph();
  Object.assign(studio.audio, { native: false });
  vi.spyOn(studio.audio, 'send').mockImplementation(m => {
    if (m.t === 'blk') structuredClone(m.data, { transfer: [m.data.buffer] });
  });
  const older = dispatch();
  const newer = dispatch();
  const early = samples(0.25);
  const late = samples(0.5);
  const direct = vi.spyOn(early, 'slice');
  const held = vi.spyOn(late, 'slice');
  deliver(newer, late);
  expect(late.byteLength).toBe(0);
  expect(received).toEqual([]);
  deliver(older, early);
  expect(received).toEqual([[older, 0.25], [newer, 0.5]]);
  expect(direct).not.toHaveBeenCalled();
  expect(held).toHaveBeenCalledOnce();
  released();
});

it('drops both a waiting and a ready request when their receiver is removed', async () => {
  const { studio, received, dispatch, deliver, released } = await graph();
  const older = dispatch();
  const newer = dispatch();
  deliver(newer);
  const song = studio.project;
  studio.setProject({ ...song, tracks: song.tracks.with(1, { ...song.tracks[1]!, instrument: null }) });
  await studio.syncDevices();
  deliver(older);
  expect(received).toEqual([]);
  expect(studio.routingDiagnostics.cancelledChains).toBe(2);
  released();
});

it.each([false, true])('expires older input only on the live clock (offline %s)', async offline => {
  const { studio, received, dispatch, deliver, released } = await graph();
  studio.exporting = offline;
  const older = dispatch();
  const newer = dispatch();
  studio.audibleFrame = offline ? 10 * SAMPLE_RATE : older + 1;
  deliver(newer, samples(0.5));
  expect(received).toEqual(offline ? [] : [[older, null], [newer, 0.5]]);
  deliver(older);
  expect(received).toEqual([[older, offline ? 0.25 : null], [newer, 0.5]]);
  released();
});

it('holds a new disconnected input in order through a seek, then returns to immediate dispatch', async () => {
  const { studio, received, dispatch, deliver, switchInput, released } = await graph();
  const older = dispatch();
  studio.scheduler.seek(128);
  switchInput();
  const newer = dispatch();
  expect(received).toEqual([]);
  deliver(older);
  deliver(newer);
  const last = dispatch();
  expect(received).toEqual([[older, 0.25], [newer, null], [last, null]]);
  deliver(last);
  released();
});

it('cancels a held sibling when an earlier request is refused, counting both pending jobs once', async () => {
  const { studio, receiver, received, dispatch, deliver, released } = await graph();
  const older = dispatch();
  const newer = dispatch();
  deliver(newer);
  receiver.send.mockImplementationOnce(() => { throw Error('refused'); });
  deliver(older);
  expect(received).toEqual([]);
  expect(receiver.session.info).toMatchObject({ status: 'stopped', error: 'render refused: refused' });
  expect(studio.routingDiagnostics).toMatchObject({ lostBlocks: 2, cancelledChains: 0 });
  expect(studio['governor'].inFlightSince(0)).toBe(0);
  released();
});

type RecoveryPort = Awaited<ReturnType<typeof attach>>;
function beginRecovery(ports: RecoveryPort[], source: RecoveryPort, times: number[]) {
  for (const port of ports) port.reconnect.mock.calls[0]![1]!();
  for (const port of ports) port.reconnect.mock.calls[0]![0]('disconnect', port === source ? times : []);
}

it.each([false, true])('waits for both recovery queues before releasing an abandoned source (receiver first %s)', async first => {
  const { studio, source, receiver, received, dispatch, deliver, released } = await graph(false, true);
  const older = dispatch();
  const newer = dispatch();
  deliver(newer, samples(0.5));
  beginRecovery(first ? [receiver, source] : [source, receiver], source, [older, older]);
  expect(source.session.outstanding).toBe(0);
  expect(studio.routingDiagnostics.lostBlocks).toBe(1);
  expect(received).toEqual([]);
  expect(receiver.session.outstanding).toBe(2);
  source.connected.mock.calls[0]![0]();
  source.reply(instrument);
  receiver.connected.mock.calls[0]![0]();
  receiver.reply({ ...instrument, sidechain: true });
  expect(received).toEqual([[older, null], [newer, 0.5]]);
  deliver(older);
  const last = dispatch();
  deliver(last);
  expect(received).toEqual([[older, null], [newer, 0.5], [last, 0.25]]);
  expect(source.session.recovery?.resumed).toBe(1);
  expect(studio.routingDiagnostics).toMatchObject({ lostBlocks: 1, cancelledChains: 0 });
  expect(studio['governor'].inFlightSince(0)).toBe(0);
  released();
});

it('waits for a replacement receiver before closing a source with unconfirmed state', async () => {
  const { source, receiver, received, dispatch, released } = await graph(false, true);
  const t0 = dispatch();
  source.session.recovery!.events.changedState();
  const [disconnected, prepare] = source.reconnect.mock.calls[0]!;
  prepare!();
  expect(source.close).not.toHaveBeenCalled();
  receiver.reconnect.mock.calls[0]![1]!();
  disconnected('disconnect', [t0]);
  receiver.reconnect.mock.calls[0]![0]('disconnect', []);
  expect(source.close).toHaveBeenCalledOnce();
  expect(source.session.info.status).toBe('stopped');
  expect(received).toEqual([]);
  receiver.connected.mock.calls[0]![0]();
  receiver.reply({ ...instrument, sidechain: true });
  expect(received).toEqual([[t0, null]]);
  released();
});

it('waits for master recovery before a lost source releases the last bus input', async () => {
  const { studio, source, dispatch, switchInput, released } = await graph(false, true);
  switchInput();
  const master = device('fx-squash');
  studio.setProject({ ...studio.project, masterEffects: [master] });
  const hello = { ...instrument, role: 'effect' } as const;
  const bus = await attach(studio, master, hello);
  bus.respond(() => samples(0.5));
  const t0 = dispatch();
  beginRecovery([source, bus], source, [t0]);
  expect(bus.session.blocks).toBe(0);
  expect(bus.session.outstanding).toBe(1);
  bus.connected.mock.calls[0]![0]();
  bus.reply(hello);
  expect(bus.session.blocks).toBe(1);
  expect(studio['buses'].size).toBe(0);
  expect(studio['governor'].inFlightSince(0)).toBe(0);
  released();
});

it('preserves both live captures when a switch reuses the scratch block behind a pending source', async () => {
  const { studio, received, dispatch, deliver, switchInput, released } = await graph();
  const older = dispatch();
  switchInput('live');
  const fifo = new LiveFifo(BLOCK);
  studio['liveFifo'] = fifo;
  let captures = 0;
  const read = vi.spyOn(fifo, 'take').mockImplementation((_at, _frames, scratch) =>
    scratch!.fill(captures++ ? 0.625 : 0.375));
  const a = dispatch();
  const b = dispatch();
  expect(read.mock.calls[0]![2]).toBe(read.mock.calls[1]![2]);
  expect(received).toEqual([]);
  deliver(older);
  deliver(a);
  deliver(b);
  expect(received).toEqual([[older, 0.25], [a, 0.375], [b, 0.625]]);
  released();
});

it('shares a single snapshot between delayed fan-out listeners', async () => {
  const { studio, received, dispatch, deliver, released } = await graph();
  const song = studio.project;
  const track = song.tracks[1]!;
  const other = { ...track.instrument!, id: 'other' };
  studio.setProject({ ...song, tracks: [...song.tracks, { ...track, id: 'extra', instrument: other }] });
  const sibling = await attach(studio, other, { ...instrument, sidechain: true });
  const inputs: [number, number | null][] = [];
  sibling.respond(({ t0, sidechain }) => {
    inputs.push([t0, sidechain instanceof Float32Array ? sidechain[0]! : null]);
    return samples(0.125);
  });
  const older = dispatch();
  const newer = dispatch();
  const held = samples(0.5);
  const snapshot = vi.spyOn(held, 'slice');
  deliver(newer, held);
  expect(snapshot).toHaveBeenCalledOnce();
  held.fill(0);
  deliver(older);
  expect(received).toEqual([[older, 0.25], [newer, 0.5]]);
  expect(inputs).toEqual(received);
  released();
});

it('settles the original sidechain after a disconnection without a bus', async () => {
  const { studio, received, dispatch, switchInput, released } = await graph(false, true);
  const sink = vi.mocked(studio.host.sendChain).mockReturnValueOnce(true);
  const t0 = dispatch();
  switchInput();
  sink.mock.calls[0]![2]({ error: 'channel unavailable', ms: [], deliveryFailed: true });
  expect(received).toEqual([[t0, null]]);
  released();
});

it.each(['connected', 'edited', 'bus only'])('settles a dropped worker source and its bus (%s)', async mode => {
  const { studio, received, dispatch, switchInput, released } = await graph(false, true);
  if (mode === 'bus only') switchInput();
  const master = device('fx-squash');
  studio.setProject({ ...studio.project, masterEffects: [master] });
  const bus = await attach(studio, master, { ...instrument, role: 'effect' });
  bus.respond(() => samples(0.5));
  const sink = vi.mocked(studio.host.sendChain).mockReturnValueOnce(true);
  const t0 = dispatch();
  const finish = sink.mock.calls[0]![2];
  if (mode === 'edited') switchInput();
  expect(studio['inputTracks'].has(0)).toBe(mode === 'connected');
  finish({ error: 'channel unavailable', ms: [], deliveryFailed: true });
  expect(received).toEqual([[t0, null]]);
  expect(bus.session.blocks).toBe(1);
  expect(studio['buses'].size).toBe(0);
  expect(studio.routingDiagnostics).toMatchObject({ lostBlocks: 1, sinkErrors: 1, cancelledChains: 0 });
  expect(studio['governor'].inFlightSince(0)).toBe(0);
  released();
});

it('retains only active reservations and releases surviving input after the cancellation batch', async () => {
  const { studio, receiver, received, dispatch, deliver, released } = await graph();
  const first = dispatch();
  const middle = dispatch();
  const third = dispatch();
  const last = dispatch();
  deliver(last, samples(0.625));
  const order = receiver.session.sidechainOrder!;
  studio['retireRequests']((owner, job) => owner === receiver.session && job.t0 === middle);
  expect(order['queue'].map(job => job.t0)).toEqual([first, third, last]);
  deliver(middle);
  expect(received).toEqual([]);
  studio['retireRequests']((owner, job) => owner === receiver.session && job.t0 !== last);
  expect(received).toEqual([[last, 0.625]]);
  expect(order.pending).toBe(false);
  deliver(first);
  deliver(third);
  expect(received).toHaveLength(1);
  expect(studio.routingDiagnostics).toMatchObject({ lostBlocks: 0, cancelledChains: 3 });
  released();
});

it.each([0, 1])('checks held input against the same retirement cutoff as its missing predecessor, plus %i frame', async extra => {
  const { studio, receiver, received, dispatch, deliver, released } = await graph();
  const first = dispatch();
  const next = dispatch();
  deliver(next, samples(0.625));
  const frame = next + BLOCK + SAMPLE_RATE + extra;
  const restart = Math.ceil(frame / BLOCK) * BLOCK + 3 * BLOCK;
  studio['onAudio']({ t: 'clock', frame, restart, target: restart });
  expect(receiver.session.sidechainOrder!.pending).toBe(false);
  expect(received).toEqual(extra ? [] : [[next, 0.625]]);
  deliver(first);
  expect(received).toHaveLength(extra ? 0 : 1);
  released();
});
