import { expect, it, vi } from 'vitest';
import { NO_LATENCY, type DeviceRef } from '@wubl/engine';
import * as host from '@wubl/host';
import { BLOCK } from '../src/audio/backend.ts';
import { builtinPin } from '../src/builtin-projection.ts';
import { attach, channel, instrument, playable, rig } from './simulated-studio.ts';

const voice = { id: 'voice', kind: 'poly', pin: builtinPin('poly', 'iframe'), params: {} };
const insert = { id: 'effect', kind: 'fx-saturate', pin: builtinPin('fx-saturate', 'iframe'), params: {} };
const pcm = () => new Float32Array(BLOCK * 2).fill(0.75);
const block = (samples: Float32Array, t0 = 0) => ({ type: 'block', frames: BLOCK, t0, pcm: samples });

async function chain(shape: Pick<DeviceRef, 'ms' | 'mix'> = {}) {
  const ref = { ...insert, ...shape };
  const { studio } = rig(playable(voice, [ref]));
  const source = await attach(studio, voice);
  const effect = await attach(studio, ref, { ...instrument, role: 'effect' });
  const plan = studio.scheduler.next();
  studio['dispatch'](plan, performance.now());
  return { studio, source, effect, t0: plan.t0 };
}

it('checks report and display ownership without consuming work and vetoes stale terminal callbacks', async () => {
  const listener = vi.spyOn(host, 'listenDevice');
  const { studio, effect, t0 } = await chain();
  const [, receive, preflight] = listener.mock.calls[0]!;
  const [, receiveEffect, canApply] = listener.mock.calls[1]!;
  const job = studio['jobs'].values().next().value!;
  expect(preflight!(t0, BLOCK)).toBe(true);
  expect(preflight!(t0 + 1, BLOCK)).toBe(false);
  expect(preflight!(t0, BLOCK * 2)).toBe(false);
  expect(canApply!(t0, BLOCK)).toBe(false);
  job.waitingForSource = true;
  expect(preflight!(t0, BLOCK)).toBe(false);
  job.waitingForSource = false;
  expect(receive(null)).toBe(false);
  expect(receive({ type: 'report', t0, entries: [] })).toBeUndefined();
  expect(preflight!(t0, BLOCK)).toBe(true);
  expect(receive(block(pcm(), t0))).toBe(true);
  expect(preflight!(t0, BLOCK)).toBe(false);
  expect(receive(block(pcm(), t0))).toBe(false);
  expect(canApply!(t0, BLOCK)).toBe(true);
  studio.devices.delete(effect.handle.instanceId);
  expect(canApply!(t0, BLOCK)).toBe(false);
  expect(receiveEffect(block(pcm(), t0))).toBe(false);
});

it.each([true, false])('reconciles an edited reporting insert only if unanswered (stale completion %s)', async completed => {
  const other = { ...insert, id: 'bypassed', bypass: true };
  const song = playable(voice, [insert, other]);
  const { studio } = rig(song, true);
  vi.spyOn(studio.host, 'sendChain').mockReturnValue(false);
  const listener = vi.spyOn(host, 'listenDevice');
  const source = await attach(studio, voice);
  const effect = await attach(studio, insert, { ...instrument, role: 'effect', reports: true });
  await attach(studio, other, { ...instrument, role: 'effect' });
  const preflight = listener.mock.calls[1]![2]!;
  const plan = studio.scheduler.next();
  const change = { kind: 'param', id: 'drive', value: 0.8, t: plan.t0 } as const;
  studio['dispatch']({ ...plan, params: new Map([[insert.id, [change]]]) }, performance.now());
  source.reply(block(pcm(), plan.t0));
  const ledger = effect.session.recovery!.events;
  expect(preflight(plan.t0, BLOCK)).toBe(true);
  const tracks = song.tracks.with(0, { ...song.tracks[0]!, effects: [other, insert] });
  studio.setProject({ ...song, tracks });
  await studio.syncDevices();
  expect(effect.session.info.slot).toBe(2);
  expect(effect.session.outstanding).toBe(0);
  if (completed) expect(preflight(plan.t0, BLOCK)).toBe(false);
  effect.reconnect.mock.calls[0]![0]('disconnect', []);
  const next = plan.t0 + BLOCK;
  expect(ledger.next(next, [])).toEqual(completed ? [] : [{ ...change, t: next }]);
});

it('moves the freshly checked exact store through a final insert and into the Web mixer without a second scan or copy', async () => {
  const { studio, source, effect, t0 } = await chain();
  Object.assign(studio.audio, { native: false });
  const check = vi.spyOn(host, 'checkedBlock');
  const original = pcm();
  const copy = vi.spyOn(original, 'slice');
  const moved: Float32Array[] = [];
  effect.send.mockImplementationOnce((message, grant) => {
    expect(grant).toBe(true);
    expect(message).toHaveProperty('input', original);
    moved.push(structuredClone(original, { transfer: [original.buffer] }));
  });
  const output: Float32Array[] = [];
  vi.spyOn(studio.audio, 'send').mockImplementation(message => {
    if (message.t !== 'blk') return;
    expect(message.data).toBe(moved[0]);
    output.push(structuredClone(message.data, { transfer: [message.data.buffer] }));
  });
  studio['onDeviceMessage'](source.session, voice, block(original, t0), original);
  expect(original.byteLength).toBe(0);
  expect(copy).not.toHaveBeenCalled();
  const wet = moved[0]!;
  studio['onDeviceMessage'](effect.session, insert, block(wet, t0), wet);
  expect(check).not.toHaveBeenCalled();
  expect(wet.byteLength).toBe(0);
  expect(output[0]).toEqual(pcm());
  expect(studio['jobs'].size).toBe(0);
});

it.each([
  { reason: 'a nonfinite timestamp', invalid: { t0: NaN } },
  { reason: 'an unsafe timestamp', invalid: { t0: Number.MAX_SAFE_INTEGER + 1 } },
  { reason: 'a short frame count', invalid: { frames: BLOCK - 1 } },
])('stops the source and rejects a block with $reason before the insert', async ({ invalid }) => {
  const { studio, source, effect, t0 } = await chain();
  effect.send.mockClear();
  expect(source.reply({ ...block(pcm(), t0), ...invalid })).toBe(false);
  expect(studio.healthOf(voice.id)).toMatchObject({
    state: 'stopped', answering: false, blocks: 0, error: 'invalid block size or time',
  });
  expect(source.reply(block(pcm(), t0))).toBe(false);
  expect(effect.send).not.toHaveBeenCalled();
});

it.each(['edited', 'removed'])('restores the right patch when the voice is %s between hello and ready', async edit => {
  const initial = { ...voice, params: { gain: 0.25 }, state: 'original' };
  const song = playable(initial);
  const { studio } = rig(song);
  const source = channel(voice.id, initial.pin?.hash);
  vi.spyOn(studio.host, 'mount').mockResolvedValueOnce(source.handle);
  const mounting = studio.syncDevices();
  await vi.advanceTimersByTimeAsync(610);
  await mounting;
  source.reply({ ...instrument, params: [{ id: 'gain', name: 'GAIN', min: 0, max: 1, default: 0.5 }] });
  expect(source.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'configure' }));
  const current = edit === 'removed' ? null : { ...initial, params: { gain: 0.75 }, state: 'edited' };
  studio.setProject({ ...song, tracks: song.tracks.with(0, { ...song.tracks[0]!, instrument: current }) });
  source.send.mockClear();
  source.reply({ type: 'ready' });
  const expected = current ?? initial;
  expect(source.send).toHaveBeenCalledWith({ type: 'state.set', state: { params: expected.params, device: expected.state } });
  expect(studio.deviceInfo(voice.id)?.status).toBe('streaming');
  await studio.syncDevices();
  expect(source.close).toHaveBeenCalledTimes(current ? 0 : 1);
});

it.each(['unknown', 'wrong view', 'wrong size'])('checks an untrusted reply with %s validation metadata', async kind => {
  const { studio, source, effect, t0 } = await chain();
  const samples = kind === 'wrong size' ? new Float32Array(2) : pcm();
  samples[samples.length - 1] = NaN;
  const payload = { ...block(samples, t0), checked: samples };
  if (kind === 'unknown') source.reply(payload);
  else studio['onDeviceMessage'](source.session, voice, payload, kind === 'wrong view' ? pcm() : samples);
  expect(source.session.info).toMatchObject({ status: 'stopped', error: 'malformed block' });
  expect(effect.send.mock.calls.some(([m]) => (m as { type: string }).type === 'render')).toBe(false);
});

it.each([undefined, 'mid', 'side'] as const)('protects the retained dry path during %s processing', async ms => {
  const { studio, source, effect, t0 } = await chain({ mix: 0.5, ms });
  const samples = pcm();
  const sent = vi.spyOn(studio.audio, 'send');
  source.reply(block(samples, t0));
  const [message, grant] = effect.send.mock.lastCall!;
  const { input } = message as { input: Float32Array };
  expect(input === samples).toBe(!ms);
  expect(grant).toBe(!!ms);
  if (grant) structuredClone(input, { transfer: [input.buffer] });
  expect(samples).toEqual(pcm());
  effect.reply(block(new Float32Array(BLOCK * 2), t0));
  expect(sent.mock.calls.at(-1)![0]).toMatchObject({ t: 'blk', t0 });
  expect(samples).toEqual(pcm());
});

it.each(['exact', 'subarray', 'native', 'export'])('tells the bus to snapshot only a detaching mixer store (%s)', mode => {
  const { studio } = rig(playable(voice));
  Object.assign(studio.audio, { native: mode === 'native' });
  const slab = new Float32Array(BLOCK * 4).fill(0.25);
  const samples = mode === 'subarray' ? slab.subarray(BLOCK * 2) : pcm();
  const sink = vi.fn();
  if (mode === 'export') studio['exportSink'] = sink;
  vi.spyOn(studio['buses'], 'wants').mockReturnValue(true);
  const complete = vi.spyOn(studio['buses'], 'done').mockImplementation(() => undefined);
  vi.spyOn(studio.audio, 'send').mockImplementation(message => {
    if (message.t !== 'blk' || mode === 'native') return;
    expect(message.data.length).toBe(BLOCK * 2);
    const moved = structuredClone(message.data, { transfer: [message.data.buffer] });
    expect(moved.byteLength).toBe(BLOCK * 8);
  });
  studio['chainDone']({
    track: 0, t0: 0, frames: BLOCK, playing: true, stage: 0, effects: [], fxEvents: [],
    bpm: 120, lat: NO_LATENCY, direct: false,
  }, samples);
  expect(complete).toHaveBeenCalledWith(0, 0, samples, mode === 'exact');
  expect(samples.byteLength).toBe(mode === 'exact' ? 0 : BLOCK * 8);
  expect(slab[0]).toBe(0.25);
  expect(sink).toHaveBeenCalledTimes(mode === 'export' ? 1 : 0);
});
