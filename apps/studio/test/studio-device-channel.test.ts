import { expect, it, vi } from 'vitest';
import { RETURN_A, returnsOf } from '@wubl/engine';
import { BLOCK } from '../src/audio/backend.ts';
import * as samples from '../src/samples.ts';
import { attach, instrument, playable, rig } from './simulated-studio.ts';

const voice = { id: 'voice', kind: 'poly', params: { gain: 0.25 } };

function block(t0: number, level: number) {
  return { type: 'block', t0, frames: BLOCK, pcm: new Float32Array(BLOCK * 2).fill(level), ms: 0.5 };
}

it('restores lock values from the project or the declared default and sends only supported note effects', async () => {
  const { studio } = rig(playable(voice));
  const spec = { id: 'gain', name: 'GAIN', min: 0, max: 1, default: 0.75 };
  const pad = await attach(studio, voice, {
    ...instrument, params: [spec, { ...spec, id: 'env', name: 'ENV' }],
    noteFx: [{ ...spec, id: 'slide', name: 'SLD', default: 0 }],
  });
  const scheduler = studio.scheduler;
  expect(scheduler.baseParam(voice.id, 'gain')).toBe(0.25);
  expect(scheduler.baseParam(voice.id, 'env')).toBe(0.75);
  expect(scheduler.baseParam(voice.id, 'missing')).toBeUndefined();
  const slide = { kind: 'fx', note: 60, id: 'slide', t: 0, value: 0.8 } as const;
  const on = { kind: 'on', note: 60, t: 0, vel: 0.5 } as const;
  const plan = scheduler.next();
  studio['dispatch']({ ...plan, notes: plan.notes.with(0, [slide, { ...slide, id: 'roll' }, on]) });
  expect(pad.send.mock.calls.at(-1)![0]).toMatchObject({ type: 'render', events: [slide, on] });
});

it('discards failed requests but still emits the next block and throttles a burst of dispatch errors', async () => {
  const { studio, bridge } = rig(playable(voice));
  await studio.start();
  const pad = await attach(studio, voice);
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const unavailable = () => { throw new Error('device port full'); };
  pad.send.mockImplementationOnce(unavailable).mockImplementationOnce(unavailable);
  vi.advanceTimersByTime(1100);
  const first = studio.scheduler.frontier;
  studio['pump'](first, first + 3 * BLOCK);
  expect(studio.routingDiagnostics.lostBlocks).toBe(2);
  expect(error).toHaveBeenCalledOnce();
  expect(pad.session.outstanding).toBe(1);
  pad.reply(block(first, 0.8));
  pad.reply(block(first + BLOCK, 0.7));
  pad.reply(block(first + 2 * BLOCK, 0.2));
  expect(pad.session.outstanding).toBe(0);
  expect(bridge.send.mock.calls.filter(([m]) => m.t === 'blk')).toMatchObject([
    [{ track: 0, t0: first + 2 * BLOCK }],
  ]);
});

it('keeps earlier requests in a plan when a different instrument refuses its block', async () => {
  const song = playable(voice);
  const other = { ...voice, id: 'other' };
  const tracks = song.tracks.with(1, { ...song.tracks[1]!, instrument: other });
  const { studio, bridge } = rig({ ...song, tracks });
  await studio.start();
  const a = await attach(studio, voice), b = await attach(studio, other);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  b.send.mockImplementationOnce(() => { throw new Error('device pull refused'); });
  const first = studio.scheduler.frontier;
  studio['pump'](first, first + 2 * BLOCK);
  expect(studio.routingDiagnostics.lostBlocks).toBe(1);
  a.reply(block(first, 0.25));
  expect(bridge.send.mock.calls.flatMap(([m]) => m.t === 'blk' ? [m.t0] : [])).toEqual([first]);
  expect([a.session.outstanding, b.session.outstanding]).toEqual([1, 1]);
  for (const pad of [a, b]) pad.reply(block(first + BLOCK, 0.25));
  expect([a.session.outstanding, b.session.outstanding]).toEqual([0, 0]);
  expect(studio['governor'].inFlightSince(0)).toBe(0);
});

it('gives a later receiver silence immediately when its source refuses the current request', async () => {
  const song = playable(voice);
  const other = { ...voice, id: 'receiver', sidechain: song.tracks[0]!.id };
  const tracks = song.tracks.with(1, { ...song.tracks[1]!, instrument: other });
  const { studio } = rig({ ...song, tracks });
  const source = await attach(studio, voice);
  const receiver = await attach(studio, other, { ...instrument, sidechain: true });
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const refusal = new Error('device port full');
  source.send.mockImplementationOnce(() => { throw refusal; });
  const plan = studio.scheduler.next();
  studio['dispatch'](plan, performance.now());
  expect(error).toHaveBeenCalledWith(expect.stringContaining('poly on track 1'), refusal);
  expect(receiver.send.mock.lastCall![0]).toMatchObject({ type: 'render', t0: plan.t0 });
  expect(receiver.send.mock.lastCall![0]).not.toHaveProperty('sidechain');
  receiver.reply(block(plan.t0, 0.125));
  expect(studio['sidechains'].pending).toBe(0);
  expect(studio['governor'].inFlightSince(0)).toBe(0);
});

it('reports a mixer exception after a synchronous reply without blaming the instrument', async () => {
  const { studio, bridge } = rig(playable(voice));
  await studio.start();
  const pad = await attach(studio, voice);
  pad.respond(() => new Float32Array(BLOCK * 2));
  const failure = new Error('mixer output unavailable');
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  bridge.send.mockImplementation(m => { if (m.t === 'blk') throw failure; });
  const first = studio.scheduler.frontier;
  studio['pump'](first, first + BLOCK);
  expect(error).toHaveBeenCalledWith(expect.stringContaining('a block could not be dispatched'), failure);
  expect(pad.session.info.status).toBe('streaming');
  expect(pad.session.outstanding).toBe(0);
  expect(studio.routingDiagnostics.lostBlocks).toBe(1);
});

it('verifies a late mount only after a fresh reply from the module', async () => {
  const { studio } = rig(playable(voice));
  const pending = studio.verify(voice.id);
  const pad = await attach(studio, voice);
  await vi.advanceTimersByTimeAsync(40);
  const plan = studio.scheduler.next();
  studio['dispatch'](plan);
  pad.reply(block(plan.t0, 0.2));
  await vi.advanceTimersByTimeAsync(40);
  await expect(pending).resolves.toMatchObject({ state: 'running', answering: true, blocks: 1 });
});

it('surfaces a missing bundled device as stopped instead of waiting for a handshake', async () => {
  const removed = { ...voice, kind: 'retired-pad' };
  const { studio } = rig(playable(removed));
  const sync = studio.syncDevices();
  await vi.advanceTimersToNextTimerAsync();
  await sync;
  await expect(studio.verify(voice.id)).resolves.toMatchObject({
    state: 'stopped', answering: false, error: 'unknown device retired-pad',
  });
});

it('does not send an in-flight bus mix to a replacement return occupying the same ring', async () => {
  const song = playable(voice);
  const tracks = song.tracks.with(0, { ...song.tracks[0]!, sends: [{ db: -6 }] });
  const { studio, bridge } = rig({ ...song, tracks });
  await studio.start();
  const pad = await attach(studio, voice);
  const old = studio.scheduler.next();
  studio['dispatch'](old);
  const buses = returnsOf(song);
  studio.setProject({ ...song, tracks, returns: buses.with(0, { ...buses[0]!, id: 'replacement' }) });
  pad.reply(block(old.t0, 0.5));
  expect(studio.routingDiagnostics.cancelledChains).toBe(1);
  const next = studio.scheduler.next();
  studio['dispatch'](next);
  pad.reply(block(next.t0, 0.5));
  expect(bridge.send.mock.calls.flatMap(([m]) => m.t === 'blk' && m.track === RETURN_A ? [m.t0] : [])).toEqual([next.t0]);
});

it('delays the dry leg of a partial effect blend by the reported latency', async () => {
  const delay = { id: 'delay', kind: 'fx-delay', params: {}, mix: 0.5 };
  const { studio, bridge } = rig(playable(voice, [delay]));
  await studio.start();
  const pad = await attach(studio, voice);
  const effect = await attach(studio, delay, { ...instrument, role: 'effect', latency: 16 });
  const plan = studio.scheduler.next();
  studio['dispatch'](plan);
  pad.reply(block(plan.t0, 0.75));
  effect.reply(block(plan.t0, 0.25));
  const [mix] = bridge.send.mock.calls.at(-1)!;
  if (mix.t !== 'blk') throw new Error('no audio after the effect');
  expect(mix.data[31]).toBe(0.125);
  expect(mix.data[32]).toBe(0.5);
  expect(mix.data.at(-1)).toBe(0.5);
});

it('accounts for an abandoned block only once and stops a replacement sink missing its hello', async () => {
  const { studio } = rig(playable(voice), true);
  const pad = await attach(studio, voice);
  const plan = studio.scheduler.next();
  studio['dispatch'](plan);
  expect(pad.session.outstanding).toBe(1);
  const [disconnect] = pad.reconnect.mock.calls[0]!;
  disconnect('restarting', [plan.t0, plan.t0, plan.t0 + BLOCK]);
  expect(studio.routingDiagnostics.lostBlocks).toBe(1);
  expect(pad.session.outstanding).toBe(0);
  pad.connected.mock.calls[0]![0]();
  await vi.advanceTimersByTimeAsync(500);
  expect(pad.session.info).toMatchObject({ status: 'stopped', error: 'replacement sink did not receive a hello' });
});

it('allows a sampler to retry after an interrupted sample read', async () => {
  const sample = 'sha256:' + 'b'.repeat(64);
  const keymap = { zones: [{ sample, root: 60, lo: 0, hi: 127, frames: 4800 }] };
  const ref = { ...voice, kind: 'sampler', keymap };
  const { studio, warn } = rig(playable(ref));
  const pcm = new Float32Array(9600).fill(0.25);
  const read = vi.spyOn(samples, 'getSample').mockRejectedValueOnce(new Error('interrupted')).mockResolvedValue(pcm);
  const pad = await attach(studio, ref, { ...instrument, samples: true });
  await Promise.all(studio['deliveries']);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('sample delivery failed'), expect.any(Error));
  await studio['deliverSamples'](pad.session);
  await studio['deliverSamples'](pad.session);
  expect(read.mock.calls).toEqual([[sample], [sample]]);
  expect(pad.send.mock.calls.at(-1)![0]).toMatchObject({ type: 'sample.load', id: sample, frames: 4800 });
});
