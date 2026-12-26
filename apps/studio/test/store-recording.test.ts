import { afterEach, expect, it, vi } from 'vitest';
import { nip19 } from 'nostr-tools';
import { emptyClip, sampleId, Scheduler, TICKS_PER_BAR as BAR } from '@wubl/engine';
import { sha256Hex } from '@wubl/host';
import { song } from './agent-session.ts';
import { dispatch } from './agent-dispatch.ts';
import { newAudioClip } from '../src/audio-clips.ts';
import { BLOCK, SAMPLE_RATE } from '../src/audio/studio.ts';
import { midiMap } from '../src/midi-map.ts';
import * as modules from '../src/modules.ts';
import { listSamples, resetSampleMemory } from '../src/samples.ts';

afterEach(() => resetSampleMemory());

function session() {
  const s = song();
  const clock = new Scheduler(s.project, SAMPLE_RATE, BLOCK);
  s.studio.scheduler = clock;
  vi.mocked(s.studio.setProject).mockImplementation(p => { clock.project = p; });
  Object.assign(s.studio.audio, { position: () => clock.frontier });
  s.studio.resume = vi.fn();
  return s;
}

it('refreshes only changed clip readouts when the hardware timer samples the playhead', () => {
  const s = session(), clock = s.studio.scheduler;
  const clip = emptyClip('INTRO');
  s.setClip(0, 0, clip);
  s.refreshTransport();
  const stopped = s.tracks;
  s.refreshTransport();
  expect(s.tracks).toBe(stopped);
  clock.launch(0, 0);
  clock.next();
  s.refreshTransport();
  const first = s.tracks;
  expect(first).not.toBe(stopped);
  expect(first[0]).toMatchObject({ slot: 0, source: 'session' });
  expect(first[0]!.progress).toBeCloseTo(clock.tickAtFrame(clock.frontier)! / clip.lengthTicks);
  s.refreshTransport();
  expect(s.tracks).toBe(first);
  clock.next();
  s.refreshTransport();
  expect(s.tracks[0]!.progress).toBeGreaterThan(first[0]!.progress);
  expect(s.tracks[1]).toBe(first[1]);
});

it('records a scene launch over an existing marker, keeping later markers and the take together', () => {
  const s = session();
  s.setClip(0, 0, emptyClip('INTRO'));
  s.renameScene(0, 'Intro');
  s.addMarker(0, 'OLD');
  s.addMarker(BAR, 'DROP');
  const before = s.project;
  s.setRecording(true);
  s.launchScene(0);
  s.studio.scheduler.next();
  s.togglePlay();
  s.refreshTransport();
  expect(s.arrangement.markers).toEqual([{ tick: 0, name: 'INTRO' }, { tick: BAR, name: 'DROP' }]);
  expect(s.arrangement.lanes[0]).toMatchObject([{ slot: 0, startTick: 0 }]);
  s.undo();
  expect(s.project).toBe(before);
});

it('launches the requested one-based scene and queues stops on both playing tracks', async () => {
  const s = session(), clock = s.studio.scheduler;
  s.setClip(0, 1, emptyClip('HOOK'));
  s.setClip(1, 1, emptyClip('BASS'));
  await dispatch(s, 'transport', { action: 'launch_scene', scene: 2 });
  clock.next();
  for (const track of [0, 1]) expect(clock.trackAt(track, clock.frontier).slot).toBe(1);
  const stopped = await dispatch(s, 'transport', { action: 'stop_clips' });
  expect(stopped.result).toMatchObject({ playing: true });
  for (const track of [0, 1]) expect(clock.trackAt(track, clock.frontier).queued).toBeNull();
});

it('joins the song from a clip and honours repeated play commands before the next screen refresh', async () => {
  const s = session(), clock = s.studio.scheduler;
  const transport = async (action: string) => (await dispatch(s, 'transport', { action })).result;
  s.setClip(0, 0, emptyClip('INTRO'));
  await dispatch(s, 'transport', { action: 'launch_clip', track: 1, slot: 1 });
  clock.next();
  expect(clock.grooveOnly).toBe(true);
  await transport('play_song');
  expect(clock.grooveOnly).toBe(false);
  expect(await transport('stop')).toMatchObject({ playing: false });
  expect(await transport('play')).toMatchObject({ playing: true });
  expect(s.playing).toBe(false);
  expect(await transport('play')).toMatchObject({ playing: true });
  expect(await transport('stop')).toMatchObject({ playing: false });
});

it('routes desktop key releases to the original track and consumes mapped notes', () => {
  const s = session();
  const live = vi.spyOn(s.studio.scheduler, 'live');
  s.studio.onMidi!(60, 127, 100);
  s.track = 1;
  s.studio.onMidi!(60, 0, 120);
  midiMap.map({ type: 'note', number: 62, channel: 1, target: { kind: 'volume', track: 1 } });
  try {
    s.studio.onMidi!(62, 127, 140);
    s.studio.onMidi!(62, 0, 160);
    expect(s.selectedTrack.volume).toBe(6);
    expect(live.mock.calls).toEqual([[0, { kind: 'on', note: 60, vel: 1 }, undefined], [0, { kind: 'off', note: 60 }]]);
  } finally { midiMap.clear(); }
});

it('uses the same whole-tick launch grid for a take and a fractional imported quantum', async () => {
  const s = session(), clock = s.studio.scheduler;
  s.live = 'on';
  s.setBpm(120);
  s.setLaunchQuantum(40.55);
  clock.play();
  clock.next();
  Object.assign(s.studio.audio, { position: () => 500 });
  expect(clock.tickAtFrame(500)).toBe(20);
  expect(await s.recordTake(2, 1, { start: 'song' })).toMatchObject({ ok: true });
  expect(s.take?.startFrame).toBe(1025);
  expect(s.project.launchQuantum).toBe(40.55);
  expect(s.cancelTake()).toBe(true);
});

it('cancels a waiting RECORD take without saving a clip or leaving the microphone tap attached', async () => {
  const s = session();
  s.live = 'on';
  s.recordSetup = { track: 2, slot: 1, start: 'now', countIn: 4, bars: 2 };
  const pending = s.recordFromView();
  await Promise.resolve();
  expect(s.take).toMatchObject({ phase: 'waiting', track: 2, slot: 1, bars: 2, mode: 'now', startFrame: 0 });
  expect(s.studio.liveTap).toBeTypeOf('function');
  await s.recordFromView();
  await pending;
  expect(s.studio.liveTap).toBeNull();
  expect(s.take).toBeNull();
  expect(s.undoCount).toBe(0);
  expect(s.project.tracks[2]!.slots[1]).toBeNull();
});

it('keeps imported sample metadata, reports refused audio and normalises only the unique region', async () => {
  const s = song(), bpm = s.project.bpm;
  const pcm = Float32Array.of(0.25, -0.125, -0.125, 0.25);
  const sample = await sampleId(pcm);
  const parts = new Map([
    [sample, { pcm, name: 'HIT', about: { license: 'cc0' } }],
    ['empty', { pcm: new Float32Array(), name: 'EMPTY' }],
  ]);
  expect(await s.keepSongParts(s.project, { samples: parts })).toEqual({ refused: ['empty sample'] });
  expect(await listSamples()).toContainEqual(expect.objectContaining({ id: sample, about: { license: 'cc0' } }));
  s.addDevice('sampler');
  const clip = newAudioClip('HIT', { sample, start: 0, frames: 2, gain: 0, bpm }, bpm);
  s.setClip(0, 0, emptyClip('HIT'));
  s.setClip(0, 0, clip);
  expect(s.history.at(-1)?.label).toBe('audio · HIT');
  s.placeClip(0, 0, 0);
  const id = s.selectedRegion!.id;
  s.makeRegionUnique(0, id);
  expect(s.selectedRegion).toMatchObject({ id, slot: 1 });
  expect(s.selectedClip?.id).not.toBe(clip.id);
  expect(await s.normaliseClip(0, 1)).toEqual({ ok: true, gain: 12 });
  expect(s.selectedClip?.audio).toMatchObject({ sample, gain: 12 });
  expect(s.selectedTrack.slots[0]).toBe(clip);
});

it('remembers local roles on import and protects an existing copy when the next manifest is invalid', async () => {
  const s = song();
  vi.stubGlobal('localStorage', { setItem: vi.fn() });
  const save = vi.spyOn(modules, 'saveLocalModule').mockResolvedValue();
  const address = nip19.naddrEncode({ kind: 35129, pubkey: 'b'.repeat(64), identifier: 'echo' });
  const retained = { title: 'Echo', event: {}, blobs: new Map() };
  const lookup = vi.spyOn(modules, 'loadAddressCopy').mockResolvedValue(retained);
  const overwrite = vi.spyOn(modules, 'saveAddressCopy').mockResolvedValue();
  const synth = { html: '<title>Keys</title>', title: 'Keys' };
  const kind = 'sha256:' + await sha256Hex(synth.html);
  s.editTrack(0, t => ({ ...t, instrument: { id: 'local', kind, params: {} } }));
  await s.keepSongParts(s.project, {
    modules: new Map([[kind, synth]]),
    addresses: new Map([[address, { ...retained, title: 'Bad copy' }]]),
  });
  expect(save).toHaveBeenCalledWith(kind, synth);
  expect(lookup).toHaveBeenCalledWith(address);
  expect(overwrite).not.toHaveBeenCalled();
  expect(s.loaded).toEqual([{ address: kind, title: 'Keys', role: 'instrument', local: true }]);
  s.track = 1;
  s.addLoaded(s.loaded[0]!);
  expect(s.selectedTrack.instrument?.kind).toBe(kind);
});

it('rejects a failed module probe without altering the project', async () => {
  const s = song();
  expect(s.loadHint()).toMatch(/start audio/i);
  s.studio.probe = vi.fn().mockResolvedValue({ ok: false, reason: 'invalid napplet manifest' });
  await s.addAddress(' nostr:invalid ', 'instrument');
  expect(s.studio.probe).toHaveBeenCalledWith('invalid');
  expect(s.load).toMatchObject({ phase: 'fail', sub: 'invalid module manifest' });
  expect(s.undoCount).toBe(0);
});

it('targets a bounce from the selection and keeps that target during an active render', () => {
  const s = song();
  s.openBounce();
  expect(s.bounceDialog?.what).toBe('scene');
  s.setClip(0, 0, emptyClip());
  s.openBounce();
  expect(s.bounceDialog).toEqual({ what: 'clip', track: 0, slot: 0 });
  s.liveRender = true;
  s.openBounce(1, 2, 'loop');
  expect(s.bounceDialog?.what).toBe('clip');
});
