import { expect, it, vi } from 'vitest';
import { emptyArrangement, emptyClip, emptyProject, mixDevice, newRegion, projectGains } from '@wubl/engine';
import { XRUN_WINDOW_MS } from '../src/audio/health.ts';
import { rig, playable } from './simulated-studio.ts';

it('counts cumulative meter changes once and ages the affected track out of the underrun report', async () => {
  const { studio, event } = rig();
  await studio.start();
  studio.horizonLock = 80;
  const meters = (misses: number) => event({ t: 'meters', frame: 0, peaks: [0, 0], master: [0, 0], starved: [0, misses] });
  meters(2);
  meters(2);
  meters(5);
  expect(studio.xrunReport()).toMatchObject({
    total: 5, horizon_ms: 80, pattern: 'one chain', starving: [{ chain: 'track 2' }],
  });
  vi.advanceTimersByTime(XRUN_WINDOW_MS + 1);
  studio.horizonLock = null;
  expect(studio.xrunReport()).toMatchObject({
    total: 5, horizon_ms: studio.horizonMs, pattern: 'none', per_second: 0, starving: [],
  });
});

it('surfaces a rejected startup, clears it after an in-place restart and falls back to reload if unsupported', async () => {
  const { studio, bridge, reload } = rig();
  const changed = vi.fn();
  studio.subscribe(changed);
  bridge.start.mockRejectedValueOnce(new Error('device busy'));
  await studio.start();
  expect(studio.audioError).toContain('device busy');
  expect(changed).toHaveBeenCalledOnce();
  await studio.restartAudio();
  expect(studio.audioError).toBe('');
  expect(studio.audioRestarting).toContain('request');
  expect(reload).not.toHaveBeenCalled();
  bridge.restart.mockRejectedValueOnce(new Error('no helper'));
  await studio.restartAudio();
  expect(reload).toHaveBeenCalledOnce();
});

it('preserves the output selection and uses the ordinary mixer connection if worker handoff fails', async () => {
  const { studio, bridge, warn } = rig(emptyProject(), true);
  vi.spyOn(studio.audio, 'mixerPort').mockImplementation(() => { throw new Error('port unavailable'); });
  studio.outputDevice = 'headphones';
  await studio.start();
  expect(bridge.start.mock.calls[0]![1]).toBe('headphones');
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('standard mixer'), expect.any(Error));
  expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'gains' }));
  await studio.setOutputDevice('line');
  expect(studio.outputDevice).toBe('line');
  expect(bridge.output).toHaveBeenCalledWith('line');
  await studio.unmuteOutput();
  expect(bridge.unmute).toHaveBeenCalledOnce();
});

it('timestamps MIDI against output delay and never emits a negative frame', async () => {
  const { studio, event } = rig();
  const midi = vi.fn();
  studio.onMidi = midi;
  await studio.start();
  event({ t: 'clock', frame: 0, target: 0, delay: 192 });
  event({ t: 'midi', frame: 170, velocity: 0.6, note: 49 });
  event({ t: 'midi', frame: 920, velocity: 0, note: 49 });
  expect(midi.mock.calls).toEqual([[49, 0.6, 0], [49, 0, 728]]);
});

it('switches an armed input exactly once and ignores data after an input error', async () => {
  const { studio, bridge, event } = rig();
  await studio.start();
  expect(await studio.setInputDevice('one')).toBe(false);
  expect(bridge.input).not.toHaveBeenCalled();
  expect(await studio.enableLive()).toBe(true);
  expect(await studio.setInputDevice('one')).toBe(true);
  const data = Float32Array.of(0.25, 0.5);
  event({ t: 'live', data, peak: 0.5 });
  expect(studio.liveLevel).toBe(0.5);
  expect(await studio.setInputDevice('two')).toBe(true);
  expect(bridge.input.mock.calls).toEqual([[true, 'one'], [false], [true, 'two']]);
  expect(studio.liveLevel).toBe(0);
  event({ t: 'inputError', message: 'input unplugged' });
  event({ t: 'live', data, peak: 0.5 });
  expect(studio.live).toBe('denied');
  expect(studio.liveError).toBe('input unplugged');
  expect(studio.liveStats()).toBeNull();
  expect(studio.liveLevel).toBe(0);
});

it('separates a permission denial from a stale failure arriving after disarm', async () => {
  const { studio, bridge } = rig();
  bridge.input.mockRejectedValueOnce(new DOMException('blocked', 'NotAllowedError'));
  expect(await studio.enableLive()).toBe(false);
  expect(studio.liveErrorName).toBe('NotAllowedError');
  expect(studio.liveError).toBe('blocked');
  const stale = studio.enableLive();
  studio.disableLive();
  expect(await stale).toBe(false);
  bridge.input.mockRejectedValueOnce(new Error('abandoned request'));
  const pending = studio.enableLive();
  studio.disableLive();
  expect(await pending).toBe(false);
  expect(studio.live).toBe('off');
  expect(studio.liveError).toBe('');
});

it('cancels the listening window and releases live input when the native engine restarts', async () => {
  const { studio, bridge, event } = rig();
  await studio.start();
  await studio.enableLive();
  const heard = studio.listen(0.25, 0);
  const request = bridge.send.mock.calls.at(-1)![0];
  if (request.t !== 'listen') throw new Error('listen request not sent');
  expect(request.track).toBe(0);
  event({ t: 'restarting', message: 'driver exited' });
  await expect(heard).rejects.toThrow(/restarted/);
  expect(bridge.send).toHaveBeenCalledWith({ t: 'listen', id: request.id, frame: 0, track: null, blocks: 0 });
  expect(studio.audioRestarting).toBe('driver exited');
  expect(studio.live).toBe('off');
  event({ t: 'restarted', message: 'driver ready', driver: 'silent', frame: 48000 });
  expect(studio.audioRestarting).toBe('');
  expect(studio.audioRestarts).toBe(1);
});

it('stops capturing a removed track and lets a separate mixer listen time out independently', async () => {
  const { studio } = rig();
  await studio.start();
  const track = studio.listen(0.25, 0);
  studio.setProject(emptyProject('Another song'));
  await expect(track).rejects.toThrow(/routing changed/);
  const mix = expect(studio.listen(0.25, null)).rejects.toThrow(/complete listening window/);
  await Promise.all([mix, vi.advanceTimersToNextTimerAsync()]);
});

it('returns a removed automation lane to its fader while preserving the pan lane', () => {
  const project = playable({ id: 'voice', kind: 'poly', params: {} });
  const first = project.tracks[0]!;
  const track = { ...first, slots: first.slots.with(0, emptyClip()) };
  const device = mixDevice(track.id);
  const volume = { device, param: 'volume', points: [{ tick: 0, value: -24 }] };
  const pan = { device, param: 'pan', points: [{ tick: 0, value: 0.75 }] };
  const arrangement = emptyArrangement();
  const lanes = arrangement.lanes.with(0, [newRegion(0, 0, track.slots[0]!.lengthTicks)]);
  const song = { ...project, tracks: project.tracks.with(0, track), arrangement: { ...arrangement, lanes, automation: [volume, pan] } };
  const { studio } = rig(song);
  studio.scheduler.play(0);
  const automated = studio['blockGains'](studio.scheduler.next())[1];
  studio.setProject({ ...song, arrangement: { ...song.arrangement, automation: [pan] } });
  const next = studio['blockGains'](studio.scheduler.next())[0];
  const staticPan = projectGains({ ...song, tracks: song.tracks.with(0, { ...track, pan: 0.75 }) });
  expect(automated.rings[1]).toBeLessThan(next.rings[1]!);
  expect(next.rings.slice(0, 2)).toEqual(staticPan.rings.slice(0, 2));
});

it('keeps the active live reader when the superseded input finishes opening last', async () => {
  const { studio, bridge, event } = rig();
  await studio.start();
  const first = Promise.withResolvers<void>();
  bridge.input.mockReturnValueOnce(first.promise);
  const obsolete = studio.enableLive();
  studio.disableLive();
  expect(await studio.enableLive()).toBe(true);
  first.resolve();
  expect(await obsolete).toBe(false);
  expect(bridge.input.mock.calls).toEqual([[true, null], [false], [true, null]]);
  event({ t: 'live', data: Float32Array.of(0.25, 0.5), peak: 0.5 });
  expect(studio.liveLevel).toBe(0.5);
  expect(studio.liveStats()?.frames).toBe(1);
});

it('switches the selected device during a pending arm without opening the wrong input', async () => {
  const { studio, bridge } = rig();
  const first = Promise.withResolvers<void>();
  bridge.input.mockReturnValueOnce(first.promise);
  const pending = studio.enableLive();
  expect(await studio.setInputDevice('new')).toBe(true);
  first.resolve();
  expect(await pending).toBe(false);
  expect(bridge.input.mock.calls).toEqual([[true, null], [false], [true, 'new']]);
});

it('honours disarm from the pending notification before requesting microphone access', async () => {
  const { studio, bridge } = rig();
  studio.subscribe(() => { if (studio.live === 'pending') studio.disableLive(); });
  expect(await studio.enableLive()).toBe(false);
  expect(bridge.input.mock.calls).toEqual([[false]]);
  expect(studio.live).toBe('off');
});
