import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyArrangement, emptyClip, emptyProject, type DeviceRef, type Project, type Track } from '@wubl/engine';
import { devicesChanged, sameMix, sceneRemap, trackRemap } from '../src/project-change.ts';
import { Studio } from '../src/audio/studio.ts';
import type { Session } from '../src/audio/sessions.ts';
import * as samples from '../src/samples.ts';

function song(): Project {
  const p = emptyProject();
  const instrument = { id: 'a', kind: 'poly', params: {} };
  const tracks = [{ ...p.tracks[0]!, instrument }, p.tracks[1]!];
  return { ...p, tracks, arrangement: emptyArrangement(tracks.length) };
}

function first(p: Project, patch: Partial<Track>): Project {
  return { ...p, tracks: [{ ...p.tracks[0]!, ...patch }, p.tracks[1]!] };
}

const insert: DeviceRef = { id: 'fx', kind: 'fx-delay', params: {} };
const frozen = { sample: 'sample-1', frames: 48000 };

describe('immutable project edits', () => {
  it('distinguishes changing a clip, changing strip settings and moving a track', () => {
    const p = song(), edited = first(p, { slots: [emptyClip()] });
    expect(sameMix(p, edited)).toBe(true);
    expect(devicesChanged(p, edited)).toBe(false);
    expect(trackRemap(p.tracks, edited.tracks)).toBeNull();
    const moved = [...edited.tracks].reverse();
    expect(trackRemap(p.tracks, moved)).toEqual([1, 0]);
    expect(trackRemap(p.tracks, [{ ...moved[0]!, id:'new' }])).toEqual([-1]);
    expect(devicesChanged(p, { ...p, tracks:moved })).toBe(true);
    for (const patch of [{ pan:0.25 }, { width:0.5 }, { mute:true }, { sends:[{ db:-6 }] }, { output:'group' }]) {
      const strip = first(p, patch);
      expect(sameMix(p, strip)).toBe(false);
      expect(sameMix(strip, p)).toBe(false);
      expect(devicesChanged(p, strip)).toBe(false);
    }
  });

  it('carries the first launch through edits to imported tracks with duplicate IDs', () => {
    const [a, b] = song().tracks;
    const dup = { ...a!, name: 'Second' };
    const before = [a!, dup, b!];
    expect(trackRemap(before, [b!, a!, dup])).toEqual([2, 0, 0]);
    expect(trackRemap(before, [...before])).toEqual([0, 0, 2]);
  });

  it('retains the playing row through a rename and remaps moved or deleted scenes', () => {
    const scenes = song().scenes.slice(0, 3);
    const [a, b, c] = scenes;
    expect(sceneRemap(scenes, scenes)).toBeNull();
    expect(sceneRemap(scenes, [a!, { ...b!, name:'Renamed' }, c!])).toBeNull();
    expect(sceneRemap(scenes, [c!, a!])).toEqual([1, -1, 0]);
  });

  it('keeps ordinary parameter changes mounted, and detects replacements at every stage', () => {
    const p = song(), ref = p.tracks[0]!.instrument!;
    const changed = first(p, { instrument: { ...ref, params:{ cut:0.1 } } });
    expect(devicesChanged(p, changed)).toBe(false);
    expect(sameMix(p, changed)).toBe(false);
    const returns = p.returns!.map(b => ({ ...b, effects:[insert] }));
    for (const next of [first(p, { instrument:{ ...ref, kind:'keys' } }), first(p, { effects:[insert] }),
      first(p, { frozen }), { ...p, returns }, { ...p, masterEffects:[insert] }]) {
      expect(devicesChanged(p, next)).toBe(true);
      expect(sameMix(p, next)).toBe(false);
    }
    const a = first(p, { frozen });
    expect(devicesChanged(a, { ...a, tracks:[...a.tracks].reverse() })).toBe(true);
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function studioFor(p: Project) {
  vi.useFakeTimers();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('AudioContext', class {});
  const studio = new Studio(p, {} as HTMLElement);
  const gains = vi.spyOn(studio, 'pushGains').mockImplementation(() => {});
  return { studio, gains };
}

it('publishes the new schedule immediately and sends fresh mixer state when automation or gain changes', () => {
  const p = song(), { studio, gains } = studioFor(p);
  const moved = { ...p, arrangement:{ ...p.arrangement!, markers:[{ tick:3840, name:'Scene' }] } };
  studio.setProject(moved);
  expect(studio.scheduler.project).toBe(moved);
  expect(gains).not.toHaveBeenCalled();
  const automation = [{ device:'mix:a', param:'volume', points:[{ tick:0, value:-12 }] }];
  studio.setProject({ ...p, arrangement:{ ...p.arrangement!, automation } });
  studio.setProject(moved);
  studio.setProject({ ...moved, masterVolume:-3 });
  expect(gains).toHaveBeenCalledTimes(3);
});

it('still retries missing frozen audio and checks sampler delivery on a slot edit', async () => {
  const p = first(song(), { frozen }), { studio, gains } = studioFor(p);
  const read = vi.spyOn(samples, 'getSample').mockResolvedValueOnce(null).mockResolvedValue(new Float32Array(2));
  const syncSamples = vi.fn();
  Object.assign(studio, { syncSamples });
  studio.setProject({ ...p, name:'first attempt' });
  await vi.advanceTimersByTimeAsync(0);
  expect(studio.frozenReady(frozen.sample)).toBe(false);
  studio.setProject({ ...p, tracks:[p.tracks[0]!, { ...p.tracks[1]!, slots:[emptyClip()] }] });
  await vi.advanceTimersByTimeAsync(0);
  expect(read).toHaveBeenCalledTimes(2);
  expect(studio.frozenReady(frozen.sample)).toBe(true);
  expect(syncSamples).toHaveBeenCalledOnce();
  expect(gains).not.toHaveBeenCalled();
});

it.each([
  { playing:false, surviving:false, retired:1 },
  { playing:false, surviving:true, retired:0 },
  { playing:true, surviving:false, retired:0 },
])('retires timings only after removing the entire idle graph ($playing, $surviving)', async ({ playing, surviving, retired }) => {
  const { studio } = studioFor(surviving ? song() : first(song(), { instrument:null }));
  const close = vi.fn();
  const instance = (id: string) => ({
    info:{ instanceId:id, kind:'poly', track:0, slot:0 }, handle:{ close },
  } as unknown as Session);
  if (surviving) studio.devices.set('a', instance('a'));
  studio.devices.set('old', instance('old'));
  studio.scheduler.playing = playing;
  const governor = studio['governor'];
  governor.begin(512, performance.now(), 1);
  await studio.syncDevices();
  expect(close).toHaveBeenCalledOnce();
  expect(governor.inFlightSince(0)).toBe(1-retired);
  expect(studio.routingDiagnostics.retiredMeasurements).toBe(retired);
});

it('cancels the outstanding measurement when the only idle processor reloads', async () => {
  const { studio } = studioFor(song());
  const close = vi.fn();
  studio.devices.set('a', { info:{ track:0 }, handle:{ close } } as unknown as Session);
  const mount = vi.spyOn(studio, 'syncDevices').mockResolvedValue();
  studio['governor'].begin(512, performance.now(), 1);
  await studio.reload('a');
  expect(close).toHaveBeenCalledOnce();
  expect(mount).toHaveBeenCalledOnce();
  expect(studio.routingDiagnostics.retiredMeasurements).toBe(1);
});

it.each(['ready', 'failed', 'frozen'])('resolves a pending mount against the latest edit (%s)', async status => {
  const p = song(), { studio } = studioFor(p);
  const close = vi.fn();
  const handle = { close, onClosed:vi.fn(), onMessage:vi.fn() } as unknown as Session['handle'];
  let starting!: () => void;
  const started = new Promise<void>(resolve => { starting = resolve; });
  if (status === 'failed') vi.spyOn(console,'warn').mockImplementation(() => {});
  const mount = vi.spyOn(studio.host, 'mount').mockImplementation(async () => {
    starting();
    if (status === 'failed') throw new Error('device missing');
    return handle;
  });
  vi.spyOn(samples, 'getSample').mockResolvedValue(null);
  const pending = studio.syncDevices();
  // The historical registry may be loaded lazily. Move the track during the actual mount.
  await started;
  const now = status === 'frozen' ? first(p, { frozen }) : { ...p, tracks:[...p.tracks].reverse() };
  studio.setProject(now);
  const moved = studio.syncDevices();
  await vi.advanceTimersByTimeAsync(610);
  await Promise.all([pending,moved]);
  expect(mount).toHaveBeenCalledOnce();
  if (status === 'frozen') {
    expect(close).toHaveBeenCalledOnce();
    expect(studio.deviceInfo('a')).toBeUndefined();
  } else {
    expect(studio.deviceInfo('a')).toMatchObject({track:1,slot:0,status:status==='failed'?'stopped':'loading'});
    if (status === 'ready') expect(studio['sessionAt'](1,0)?.handle).toBe(handle);
    expect(close).not.toHaveBeenCalled();
  }
});
