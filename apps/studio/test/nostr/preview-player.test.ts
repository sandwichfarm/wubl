import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyProject, newTrack, Scheduler, type DeviceRef, type Project } from '@wubl/engine';
import { PreviewPlayer, previewInstruments } from '../../src/nostr/preview-player.ts';
import type { Store } from '../../src/state.svelte.ts';

const clip = { notes: [{ tick: 0, dur: 480, pitch: 60, vel: 0.8 }], lengthTicks: 960 };
const track = (i: number, kind = 'poly') => ({ ...newTrack(i), instrument: { id: 'm' + i, kind, params: {} } });

class Context {
  currentTime = 0;
  destination = {};
  resume = vi.fn(async () => {});
  close = vi.fn(async () => {});
  channels: Float32Array[] = [];
  afterCopy?: () => void;
  source = { start: vi.fn(), stop: vi.fn(() => this.source.onended?.()), connect: vi.fn(), disconnect: vi.fn(), onended: null as null | (() => void) };
  level = {
    connect: vi.fn(), disconnect: vi.fn(),
    gain: { value: 1, setValueAtTime: vi.fn().mockReturnThis(), linearRampToValueAtTime: vi.fn().mockReturnThis(), cancelScheduledValues: vi.fn().mockReturnThis() },
  };
  createGain() { return this.level; }
  createBuffer(count: number, frames: number, rate: number) {
    this.channels = Array.from({ length: count }, () => new Float32Array(frames));
    return { length: frames, duration: frames / rate, copyToChannel: (a: Float32Array, i: number, start: number) => {
      this.channels[i]!.set(a, start);
      this.afterCopy?.();
    } };
  }
  createBufferSource() { return this.source; }
}

function setup(project: Project = { ...emptyProject(), bpm: 120, tracks: [track(0), track(1)] }, desktop = false) {
  const ctx = new Context(), scheduler = new Scheduler(project, 48000, 512);
  const audio = { position: () => scheduler.frontier, running: true };
  const deviceInfo = (id: string) => {
    const ref = project.tracks.find(t => t.instrument?.id === id)?.instrument;
    return ref && { instanceId: id, status: 'streaming', hello: { name: ref.kind, voices: ref.kind === 'drums' ? ['kick'] : undefined } };
  };
  const studio = { audio, scheduler, ctx: desktop ? null : ctx, resume: ctx.resume, deviceInfo, exporting: false };
  const store = { project, track: 1, info: (ref: DeviceRef) => deviceInfo(ref.id), studio } as unknown as Store;
  return { ctx, studio, store, scheduler, player: new PreviewPlayer(store) };
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Discover preview player', () => {
  it('lists distinct local instruments with the selected track first, respecting the mix', () => {
    const project = { ...emptyProject(), tracks: [track(0), track(1), { ...track(2, 'drums'), mute: true },
      { ...track(3), output: 'g' }, { ...newTrack(4, { group: true }), id: 'g', mute: true }, newTrack(5)] };
    const { store } = setup(project);
    const options = previewInstruments(store);
    expect(options.map(o => o.id)).toEqual(['m1', 'm0', 'm2', 'm3']);
    expect(options[0]!.label).not.toBe(options[1]!.label);
    expect(options[0]!.disabled).toBeUndefined();
    expect(options[2]!.drums).toBe(true);
    expect(options[2]!.disabled).toMatch(/inaudible/i);
    expect(options[3]!.disabled).toMatch(/inaudible/i);
  });

  it('plays on the chosen instance without changing the selection, releases it on stop and resolves at the audible end', async () => {
    vi.useFakeTimers();
    const { player, scheduler, store } = setup();
    const first = player.playNotes('m0', clip);
    await vi.advanceTimersByTimeAsync(0);
    expect(player.playing).toBe(true);
    expect(scheduler.next().notes[0]).toEqual([{ t: 0, kind: 'on', note: 60, vel: 0.8 }]);
    expect(player.progress).toBeCloseTo(512 / 24000);
    expect(store.track).toBe(1);
    const next = player.playNotes('m1', clip);
    await first;
    expect(scheduler.next().notes).toEqual([
      [{ t: 512, kind: 'off', note: 60 }], [{ t: 512, kind: 'on', note: 60, vel: 0.8 }],
    ]);
    for (let i = 0; i < 50; i++) scheduler.next();
    await vi.advanceTimersByTimeAsync(30);
    await next;
    expect(player.playing).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reports absent, silent or unavailable instruments without scheduling a note', async () => {
    const { player, studio, scheduler } = setup({ ...emptyProject(), tracks: [track(0), { ...track(1), solo: true }] });
    await expect(player.playNotes('lost', clip)).rejects.toThrow('Choose a loaded instrument');
    await expect(player.playNotes('m0', clip)).rejects.toThrow('inaudible');
    studio.exporting = true;
    await expect(player.playNotes('m1', clip)).rejects.toThrow('render');
    expect(scheduler.next().notes).toEqual([[], []]);
  });

  it('copies worker channels as planar stereo, seeks by fraction, tracks the audio clock and disconnects at the end', async () => {
    vi.useFakeTimers();
    const { player, ctx } = setup();
    const pcm = new Float32Array(96000);
    pcm[0] = 0.5; pcm[48000] = -0.5;
    const play = player.playAudio(pcm, 0.25);
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.source.connect).toHaveBeenCalledWith(ctx.level);
    expect(ctx.level.connect).toHaveBeenCalledWith(ctx.destination);
    expect(ctx.source.start).toHaveBeenCalledWith(0, 0.25);
    expect(ctx.level.gain.linearRampToValueAtTime).toHaveBeenCalledWith(1, 0.003);
    expect(ctx.level.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, 0.75);
    expect(ctx.channels.map(c => c[0])).toEqual([0.5, -0.5]);
    ctx.currentTime = 0.5;
    expect(player.progress).toBe(0.75);
    ctx.source.onended!();
    await play;
    expect(ctx.source.disconnect).toHaveBeenCalledOnce();
    expect(player.playing).toBe(false);
    player.dispose();
    expect(ctx.close).not.toHaveBeenCalled();
  });

  it('copies a long recording in slices, including the final partial slice and a nonzero view offset', async () => {
    vi.useFakeTimers();
    const { ctx, player } = setup();
    const frames = 262149;
    const pcm = new Float32Array(2 * frames + 10).subarray(5, 5 + 2 * frames);
    pcm[frames - 1] = -1; pcm[frames] = 0.5; pcm[frames * 2 - 1] = 1;
    const play = player.playAudio(pcm);
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.channels[0]!.at(-1)).toBe(-1);
    expect(ctx.channels[1]![0]).toBe(0.5);
    expect(ctx.channels[1]!.at(-1)).toBe(1);
    player.stop();
    await play;
  });

  it('seeks without another buffer or settling the original promise, even as the old node fades out', async () => {
    vi.useFakeTimers();
    const { ctx, player } = setup();
    const copy = vi.spyOn(ctx, 'createBuffer'), done = vi.fn();
    expect(player.seekAudio(0.1)).toBe(false);
    const play = player.playAudio(new Float32Array(96000)).then(done);
    await vi.advanceTimersByTimeAsync(0);
    const old = ctx.source;
    old.stop.mockImplementation(() => {});
    ctx.source = new Context().source;
    expect(player.seekAudio(0.75)).toBe(true);
    expect(copy).toHaveBeenCalledOnce();
    expect(old.stop).toHaveBeenCalledOnce();
    expect(ctx.source.start).toHaveBeenCalledWith(0, 0.75);
    old.onended!();
    await vi.advanceTimersByTimeAsync(0);
    expect(done).not.toHaveBeenCalled();
    expect(player.playing).toBe(true);
    expect(player.progress).toBe(0.75);
    ctx.source.onended!();
    await play;
    expect(done).toHaveBeenCalledOnce();
    expect(player.playing).toBe(false);
  });

  it('invalidates pending starts on stop or close, including while resuming a suspended context', async () => {
    const { player, ctx, scheduler } = setup();
    let ready!: () => void;
    const pending = new Promise<void>(resolve => { ready = resolve; });
    ctx.resume.mockReturnValue(pending);
    const notes = player.playNotes('m0', clip);
    const audio = player.playAudio(new Float32Array(10));
    player.dispose();
    ready();
    await Promise.all([notes, audio]);
    expect(ctx.source.start).not.toHaveBeenCalled();
    expect(scheduler.next().notes).toEqual([[], []]);
  });

  it('stops and closes only a window-owned sample context on desktop', async () => {
    vi.useFakeTimers();
    const { player, ctx } = setup(undefined, true);
    vi.stubGlobal('AudioContext', class { constructor() { return ctx; } });
    await player.prepareAudio();
    const audio = player.playAudio(new Float32Array(10));
    await vi.advanceTimersByTimeAsync(0);
    player.dispose();
    await audio;
    expect(ctx.source.stop).toHaveBeenCalledOnce();
    expect(ctx.source.disconnect).toHaveBeenCalledOnce();
    expect(ctx.close).toHaveBeenCalledOnce();
  });
});

describe('pausing a sample preview', () => {
  it('pauses and resumes a sample from the same place on the same buffer, and stop still settles a paused pass', async () => {
    vi.useFakeTimers();
    const { ctx, player } = setup();
    const copy = vi.spyOn(ctx, 'createBuffer'), done = vi.fn();
    expect(player.pause()).toBe(false);
    const play = player.playAudio(new Float32Array(96000)).then(done);
    await vi.advanceTimersByTimeAsync(0);
    ctx.currentTime = 0.4;
    const first = ctx.source;
    first.stop.mockImplementation(() => {});
    expect(player.pause()).toBe(true);
    expect(first.stop).toHaveBeenCalledOnce();
    expect([player.playing, player.paused]).toEqual([false, true]);
    ctx.currentTime = 3;
    expect(player.progress).toBeCloseTo(0.4);
    // A seek while paused moves the place it resumes from, without starting a node.
    ctx.source = new Context().source;
    expect(player.seekAudio(0.6)).toBe(true);
    expect(ctx.source.start).not.toHaveBeenCalled();
    expect(player.resume()).toBe(true);
    expect(ctx.source.start).toHaveBeenCalledWith(3, 0.6);
    expect([player.playing, player.paused]).toEqual([true, false]);
    expect(copy).toHaveBeenCalledOnce();
    expect(done).not.toHaveBeenCalled();
    player.pause();
    player.stop();
    await play;
    expect(done).toHaveBeenCalledOnce();
    expect([player.playing, player.paused]).toEqual([false, false]);
  });
});

describe('failed and cancelled sample playback', () => {
  it('rejects invalid PCM before waking audio and disconnects a failed replacement node', async () => {
    vi.useFakeTimers();
    const { ctx, player } = setup();
    await expect(player.playAudio(new Float32Array(3))).rejects.toThrow(/invalid sample/i);
    await expect(player.playAudio(new Float32Array(2), NaN)).rejects.toThrow(/invalid sample/i);
    expect(ctx.resume).not.toHaveBeenCalled();
    const playing = player.playAudio(new Float32Array(96000));
    await vi.advanceTimersByTimeAsync(0);
    ctx.source = new Context().source;
    ctx.source.start.mockImplementationOnce(() => { throw new Error('device lost'); });
    expect(player.seekAudio(0.5)).toBe(true);
    await expect(playing).rejects.toThrow('device lost');
    expect(ctx.source.disconnect).toHaveBeenCalledOnce();
    expect(player.playing).toBe(false);
  });

  it.each(['stop', 'continue'])('yields between slow channel copies and honours %s', async action => {
    vi.useFakeTimers();
    const { ctx, player } = setup();
    ctx.afterCopy = () => {
      vi.advanceTimersByTime(4);
      if (action === 'stop') void Promise.resolve().then(() => player.stop());
    };
    const pass = player.playAudio(Float32Array.of(1, -1, 0.5, 0.25));
    await vi.runAllTimersAsync();
    expect(ctx.source.start).toHaveBeenCalledTimes(action === 'stop' ? 0 : 1);
    player.stop();
    await pass;
    expect(ctx.channels[0]).toEqual(Float32Array.of(1, -1));
    expect(ctx.channels[1]).toEqual(action === 'stop' ? new Float32Array(2) : Float32Array.of(0.5, 0.25));
  });
});
