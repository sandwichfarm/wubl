import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyClip, MASTER_CHAIN, meterMap, newRegion } from '@wubl/engine';
import { newAudioClip, withSampler } from '../src/audio-clips.ts';
import { PushConnection, idlePush } from '../src/push/connection.ts';
import { CC, P3, padNote, push3PadMode, pushBrightness, pushMode, sceneCC } from '../src/push/protocol.ts';
import { starterProject } from '../src/starter.ts';
import type { Store } from '../src/state.svelte.ts';

/** Use real clips and layout transitions. No audio engine or browser permission prompts. */
function host(native: boolean): Store {
  const audio: Partial<Store['studio']['audio']> = { native };
  const studio: Partial<Store['studio']> = { audio: audio as Store['studio']['audio'] };
  const s: Partial<Store> = {
    studio: studio as Store['studio'], project: starterProject(), projectEpoch: 0,
    track: 0, scene: 0, tracks: [], bus: null, velocity: 0.8, octave: 4, cue: 0, meter: meterMap(),
    layout: {
      left: { open: false }, centre: { view: 'groove' },
      right: { open: false, view: null }, bottom: { open: true, view: null, max: false },
    },
    get selectedTrack() { return s.project!.tracks[s.track!]!; },
    get selectedDevice() { return s.selectedTrack!.instrument; },
    get selectedClip() { return s.selectedTrack!.slots[s.scene!] ?? null; },
    get chain() { return s.bus ?? s.track!; },
    chainView: () => ({ ...s.selectedTrack!, index: s.track!, bus: false }),
    select(selection) { Object.assign(s, selection); },
    selectBus(bus) { s.bus = bus; },
    setLayout(update) { s.layout = update(s.layout!); },
    isDrumTrack: () => s.selectedDevice?.kind === 'drums',
    hello: () => null, renderBlocks: () => false,
    setMetronome: vi.fn(), setRecording: vi.fn(), tap: vi.fn(), addTrack: vi.fn(),
    setOctave: vi.fn(), addModuleAt: vi.fn(), setAudio: vi.fn(),
    openEditor: vi.fn(), transpose: vi.fn(), setVelocity: vi.fn(), setSwing: vi.fn(),
    setSend: vi.fn(), setMix: vi.fn(), backToTimeline: vi.fn(), joinSong: vi.fn(),
    setNotes: vi.fn(), setClip: vi.fn(), sliceClip: vi.fn(), flash: vi.fn(),
    duplicateScene: vi.fn(), duplicateClip: vi.fn(), launchScene: vi.fn(),
    noteOn: vi.fn(), noteOff: vi.fn(), midiIn: vi.fn(), refreshTransport: vi.fn(),
  };
  return s as Store;
}

const connections = new Set<PushConnection>();
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('document', { hidden: false });
});
afterEach(() => {
  for (const link of connections) link.disconnect();
  connections.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function controller(native = false) {
  const store = host(native);
  let view = idlePush();
  const link = new PushConnection(store, [], update => { view = update; });
  connections.add(link);
  const cc = (key: number, value: number) => link.handle([0xb0, key, value]);
  const tap = (key: number) => { cc(key, 127); cc(key, 0); };
  const frame = () => {
    vi.advanceTimersByTime(34);
    expect(view.phase, view.message).toBe('active');
    return view.frame!;
  };
  return { link, store, cc, tap, frame, get view() { return view; } };
}

/** A single synthetic User endpoint. The replies go through the public Web MIDI event path. */
function ports(native = false) {
  const panel = controller(native);
  const name = 'Ableton Push 3 User Port';
  const input = {
    id: 'in', name, state: 'connected', open: vi.fn(async () => true), close: vi.fn(async () => true),
    onmidimessage: null as ((event: { data: Uint8Array }) => void) | null,
  };
  const receive = (bytes: number[]) => input.onmidimessage?.({ data: Uint8Array.from(bytes) });
  const reply = { mode: pushMode('push3', 'user'), pad: 1 };
  const send = vi.fn((bytes: number[]) => {
    if (bytes[0] !== 0xf0) return;
    if (bytes[1] === 0x7e) receive([240, 126, 1, 6, 2, 0, 33, 29, 105, 50, 3, 0, 1, 0, 91, 0, 0, 0, 0, 0, 0, 3, 1, 20, 4, 247]);
    else if (bytes[6] === 0x09) receive([240, 0, 33, 29, 1, 1, 9, 0, 0, 247]);
    else if (bytes[6] === 0x0a) receive(reply.mode);
    else if (bytes[6] === 0x1f) receive([240, 0, 33, 29, 1, 1, 31, reply.pad, 247]);
  });
  const output = {
    id: 'out', name, state: 'connected', send, open: vi.fn(async () => true), close: vi.fn(async () => true),
  };
  const access = {
    inputs: new Map([[input.id, input]]), outputs: new Map([[output.id, output]]),
    sysexEnabled: true, onstatechange: null as (() => void) | null,
  };
  const request = vi.fn(async () => access);
  const reserve = vi.fn(async (_enabled: boolean) => undefined);
  vi.stubGlobal('navigator', { requestMIDIAccess: request });
  vi.stubGlobal('window', { wublAudio: { reservePush: reserve } });
  const connect = async () => {
    await panel.link.scan();
    expect(send).not.toHaveBeenCalled();
    panel.link.connect(input.id, output.id);
    await vi.advanceTimersByTimeAsync(0);
  };
  return { panel, input, output, access, connect, send, receive, reply, reserve, request };
}

describe('Push MIDI ownership and permissions', () => {
  it('reserves the companion input when upgrading a Push 1 keyboard and yields to another host', async () => {
    const { panel, input, output, access, connect, request, send, receive } = ports();
    input.name = output.name = 'Ableton Push User Port';
    const companion = { ...input, id: 'live', name: 'Ableton Push Live Port' };
    access.inputs.set(companion.id, companion);
    request.mockResolvedValueOnce({ ...access, sysexEnabled: false });
    await panel.link.start();
    expect(panel.store.webMidiInputs).toBe(2);
    await connect();
    expect(request.mock.calls).toEqual([[], [{ sysex: true }]]);
    expect(send).toHaveBeenNthCalledWith(1, pushMode('push1', 'user'));
    companion.onmidimessage?.({ data: Uint8Array.of(0x90, 60, 99) });
    expect(panel.store.midiIn).not.toHaveBeenCalled();
    send.mockClear();
    receive(pushMode('push1', 'live'));
    expect(panel.view).toMatchObject({ phase: 'failed', message: expect.stringContaining('changed ports') });
    panel.link.disconnect();
    expect(send).not.toHaveBeenCalled();
  });

  it('reserves the desktop endpoints once and relinquishes them even if the native handoff fails', async () => {
    const { panel, reserve, input, output, access, connect, request } = ports(true);
    await panel.link.start();
    expect(request).not.toHaveBeenCalled();
    await connect();
    expect(reserve.mock.calls).toEqual([[true]]);
    expect(panel.view.phase).toBe('active');
    expect(panel.store.webMidiInputs).toBe(1);
    panel.link.hide();
    expect(output.close).not.toHaveBeenCalled();
    reserve.mockRejectedValueOnce(new Error('driver busy'));
    input.close.mockRejectedValueOnce(new Error('input gone'));
    output.close.mockRejectedValueOnce(new Error('output gone'));
    panel.link.disconnect();
    panel.link.disconnect();
    await Promise.resolve();
    expect(panel.view).toEqual(idlePush());
    expect(reserve.mock.calls).toEqual([[true], [false]]);
    expect(input.onmidimessage).toBeNull();
    expect(access.onstatechange).toBeNull();
    expect(panel.store.webMidiInputs).toBe(0);
    expect(input.close).toHaveBeenCalledOnce();
    expect(output.close).toHaveBeenCalledOnce();
    expect(panel.store.flash).toHaveBeenCalledWith('MIDI handoff failed. driver busy');
  });

  it('cancels a scan during the desktop handoff without asking for MIDI permission', async () => {
    const { panel, reserve, request } = ports(true);
    const scanning = panel.link.scan();
    panel.link.hide();
    await scanning;
    expect(reserve.mock.calls).toEqual([[true], [false]]);
    expect(request).not.toHaveBeenCalled();
    expect(panel.view).toEqual(idlePush());
  });

  it('leaves MIDI ownership with an older desktop host when the bridge is missing', async () => {
    const { panel, request } = ports(true);
    vi.stubGlobal('window', {});
    await panel.link.scan();
    expect(panel.view).toMatchObject({ phase: 'idle', message: expect.stringContaining('Update the desktop app') });
    expect(request).not.toHaveBeenCalled();
  });

  it('ignores a delayed permission denial after switching to the virtual panel', async () => {
    const { panel, request } = ports();
    request.mockRejectedValueOnce(new Error('permission denied'));
    const pending = panel.link.scan();
    panel.link.virtual('push1');
    await pending;
    expect(request).toHaveBeenCalledOnce();
    expect(panel.view).toMatchObject({ phase: 'active', model: 'push1', message: '', pair: null });
  });

  it('falls back to User MIDI and keeps controls working after both permission and display failures', async () => {
    const { panel, request, receive, access, connect, send } = ports();
    access.sysexEnabled = false;
    request.mockRejectedValueOnce(new Error('SysEx denied'));
    await connect();
    expect(request.mock.calls).toEqual([[{ sysex: true }], []]);
    expect(panel.view).toMatchObject({ phase: 'active', sysex: false, message: expect.stringContaining('Live port') });
    await panel.link.enableMpe();
    await panel.link.enableDisplay();
    expect(panel.view).toMatchObject({ phase: 'active', display: 'off', message: expect.stringContaining('MIDI stays connected') });
    receive([0xb0, CC.tapTempo, 127]);
    expect(panel.store.tap).toHaveBeenCalledOnce();
    panel.link.disconnect();
    expect(send.mock.calls.some(([bytes]) => bytes[0] === 0xf0)).toBe(false);
  });
});

describe('Push pairing and feedback failures', () => {
  it('stops without clearing LEDs or changing modes if another port answers', async () => {
    const { panel, reply, connect, output, send } = ports();
    reply.mode = pushMode('push3', 'live');
    await connect();
    expect(panel.view).toMatchObject({ phase: 'failed', message: expect.stringContaining('different port'), frame: null });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith(pushMode('push3', 'user'));
    expect(output.close).toHaveBeenCalledOnce();
  });

  it('retires the failed endpoint when an inquiry write throws and ignores a late reply', async () => {
    const { panel, send, connect, receive, output } = ports();
    send.mockImplementationOnce(() => { throw new Error('inquiry failed'); });
    await connect();
    receive(pushMode('push3', 'user'));
    vi.advanceTimersByTime(350);
    expect(panel.view).toMatchObject({ phase: 'failed', message: 'Push stopped. inquiry failed' });
    expect(output.close).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
    expect(panel.store.midiIn).not.toHaveBeenCalled();
  });

  it('stops the refresh timer on a feedback error and releases notes held by the panel', async () => {
    const { panel, send, connect, output } = ports();
    await connect();
    panel.tap(CC.note);
    panel.link.handle([0x90, padNote(0, 7), 100]);
    expect(panel.store.noteOn).toHaveBeenCalledOnce();
    send.mockImplementationOnce(() => { throw new Error('LED unavailable'); });
    vi.advanceTimersByTime(34);
    expect(panel.view).toMatchObject({ phase: 'failed', frame: null, message: 'Push stopped. LED unavailable' });
    expect(panel.store.noteOff).toHaveBeenCalledOnce();
    expect(output.close).toHaveBeenCalledOnce();
    send.mockClear();
    vi.advanceTimersByTime(1000);
    expect(send).not.toHaveBeenCalled();
  });
});

describe('Push 3 pad mode and backlight restoration', () => {
  it('retains the original pad mode when the MPE write itself fails', async () => {
    const { panel, send, connect } = ports();
    await connect();
    expect(panel.view.padMode).toBe('poly');
    send.mockImplementationOnce(() => { throw new Error('locked'); });
    await panel.link.enableMpe();
    expect(panel.view).toMatchObject({ phase: 'active', padMode: 'poly', message: 'Could not enable MPE. locked' });
    panel.link.disconnect();
    expect(send).not.toHaveBeenCalledWith(push3PadMode('poly'));
  });

  it('cancels MPE readback on cable loss and reads the actual mode on reconnect', async () => {
    const { panel, connect, send, output, access, receive, reply } = ports();
    await connect();
    const pending = panel.link.enableMpe();
    output.state = 'disconnected';
    access.onstatechange?.();
    send.mockClear();
    receive([0x90, padNote(0, 7), 120]);
    await vi.advanceTimersByTimeAsync(100);
    await pending;
    expect(panel.view).toMatchObject({ phase: 'waiting', padMode: null, frame: null });
    expect(send).not.toHaveBeenCalled();
    expect(panel.store.midiIn).not.toHaveBeenCalled();
    reply.pad = 2;
    output.state = 'connected';
    access.onstatechange?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(panel.view).toMatchObject({ phase: 'active', padMode: 'mpe' });
    panel.link.disconnect();
    expect(send).not.toHaveBeenCalledWith(push3PadMode('poly'));
  });

  it('restores the original mode when the MPE write succeeds but verification fails', async () => {
    const { panel, connect, send } = ports();
    await connect();
    const checking = panel.link.enableMpe();
    expect(panel.view.padMode).toBe('checking');
    await panel.link.enableMpe();
    expect(send).toHaveBeenLastCalledWith(push3PadMode('mpe'));
    send.mockImplementationOnce(() => { throw new Error('readback failed'); });
    await vi.advanceTimersByTimeAsync(100);
    await checking;
    expect(panel.view).toMatchObject({ phase: 'active', padMode: null, message: 'Could not enable MPE. readback failed' });
    panel.link.disconnect();
    expect(send.mock.calls.slice(-2)).toEqual([[push3PadMode('poly')], [pushMode('push3', 'live')]]);
  });

  it('keeps an unconfirmed pad mode retryable and restores a dark display before releasing the port', async () => {
    const { panel, connect, send, reply } = ports();
    await connect();
    const change = async () => {
      const request = panel.link.enableMpe();
      await vi.advanceTimersByTimeAsync(100);
      await request;
    };
    await change();
    expect(panel.view).toMatchObject({ padMode: 'poly', message: expect.stringContaining('Could not confirm MPE') });
    reply.pad = 2;
    await change();
    expect(panel.view).toMatchObject({ padMode: 'mpe', message: '' });
    const display = {
      vendorId: 0x2982, productId: 0x1969, opened: false, configuration: { configurationValue: 1 },
      open: vi.fn(async () => true), claimInterface: vi.fn(async () => true),
      releaseInterface: vi.fn(async () => true), close: vi.fn(async () => true),
    };
    vi.stubGlobal('navigator', { usb: { requestDevice: async () => display } });
    await panel.link.enableDisplay();
    expect(panel.view.display).toBe('on');
    expect(send).toHaveBeenLastCalledWith(pushBrightness(100));
    panel.link.disconnect();
    expect(send).toHaveBeenCalledWith(pushBrightness(0));
    expect(send).toHaveBeenLastCalledWith(pushMode('push3', 'live'));
    await vi.advanceTimersByTimeAsync(0);
    expect(display.releaseInterface).toHaveBeenCalledWith(0);
    expect(display.close).toHaveBeenCalledOnce();
  });
});

describe('virtual controller gestures', () => {
  it('routes Push 3 setup to the panel host and adds a local effect to the current chain', () => {
    const { link, store, tap, frame } = controller();
    const address = 'sha256:' + 'c'.repeat(64);
    store.loaded = [{ address, title: 'Echo', role: 'effect', local: true }];
    link.onCommand = vi.fn();
    link.virtual('push3');
    tap(CC.setup);
    expect(link.onCommand).toHaveBeenCalledWith('settings');
    tap(CC.device);
    expect(store.layout.right).toEqual({ open: true, view: 'params' });
    tap(P3.add);
    expect(frame().encoderValues[0]).toBe('Echo');
    tap(CC.upper);
    expect(store.addModuleAt).toHaveBeenCalledWith(address, { track: 0, slot: 0 });
  });

  it('consumes Duplicate after a scene chord and preserves a separate bare duplicate press', () => {
    const { link, store, cc, tap } = controller();
    link.virtual('push2');
    cc(CC.duplicate, 127);
    tap(sceneCC(2));
    cc(CC.duplicate, 0);
    expect(store.duplicateScene).toHaveBeenCalledWith(2);
    expect(store.launchScene).not.toHaveBeenCalled();
    expect(store.duplicateClip).not.toHaveBeenCalled();
    tap(CC.duplicate);
    expect(store.duplicateClip).toHaveBeenCalledExactlyOnceWith();
    cc(CC.duplicate, 127);
    link.cancelButton(CC.duplicate);
    cc(CC.duplicate, 0);
    cc(CC.duplicate, 127);
    link.release();
    cc(CC.duplicate, 0);
    expect(store.duplicateClip).toHaveBeenCalledOnce();
  });

  it('toggles the master bus and sends each transport and add-track press once', () => {
    const { link, store, tap } = controller();
    link.virtual('push2');
    tap(CC.master);
    expect(store.bus).toBe(MASTER_CHAIN);
    tap(CC.master);
    expect(store.bus).toBeNull();
    tap(CC.addTrack);
    tap(CC.tapTempo);
    tap(CC.metronome);
    tap(CC.foot);
    expect(store.addTrack).toHaveBeenCalledOnce();
    expect(store.tap).toHaveBeenCalledOnce();
    expect(store.setMetronome).toHaveBeenCalledExactlyOnceWith(true);
    expect(store.setRecording).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('moves note selection with arrows and commits an empty slot and its first step in one edit', () => {
    const { link, store, tap, frame } = controller();
    link.virtual('push2');
    tap(CC.note);
    tap(CC.right);
    tap(CC.down);
    expect([store.track, store.scene]).toEqual([1, 1]);
    tap(CC.up);
    tap(CC.note);
    expect(frame().lines[0]).toContain('STEPS');
    link.handle([0x90, padNote(0, 7), 100]);
    link.handle([0x80, padNote(0, 7), 0]);
    expect(store.setClip).toHaveBeenCalledExactlyOnceWith(1, 0, expect.objectContaining({
      name: 'A2', notes: [expect.objectContaining({ pitch: 60, tick: 0, vel: 100 / 127 })],
    }));
    expect(store.setNotes).not.toHaveBeenCalled();
    expect(store.noteOn).not.toHaveBeenCalled();
  });

  it('resets a touched channel strip to unity or its send to silence while Delete is held', () => {
    const { link, store, cc, tap } = controller();
    link.virtual('push2');
    const reset = () => {
      cc(CC.delete, 127);
      link.handle([0x90, 2, 127]);
      link.handle([0x80, 2, 0]);
      cc(CC.delete, 0);
    };
    reset();
    expect(store.setMix).toHaveBeenCalledWith(2, { volume: 0 }, expect.any(String));
    tap(CC.upper + 2);
    reset();
    expect(store.setSend).toHaveBeenCalledWith(2, 0, { db: -70 }, expect.any(String));
  });

  it('edits velocity, swing and pitch from Clip and joins the song only during Groove playback', () => {
    const { link, store, tap, cc, frame } = controller();
    link.virtual('push2');
    tap(CC.clip);
    cc(CC.encoder + 2, 1);
    cc(CC.encoder + 3, 126);
    cc(CC.encoder + 4, 1);
    cc(CC.encoder + 6, 3);
    tap(CC.upper + 2);
    expect(store.setOctave).toHaveBeenCalledWith(5);
    expect(frame().encoderValues[4]).toBe('1/8T');
    expect(store.setVelocity).toHaveBeenCalledWith(0.78);
    expect(store.setSwing).toHaveBeenCalledWith(0.03);
    expect(store.transpose).toHaveBeenCalledWith(12);
    tap(CC.upper + 5);
    expect(store.joinSong).not.toHaveBeenCalled();
    store.grooveOnly = true;
    tap(CC.upper + 5);
    tap(CC.upper + 4);
    expect(store.joinSong).toHaveBeenCalledOnce();
    expect(store.backToTimeline).toHaveBeenCalledOnce();
    expect(store.layout.centre.view).toBe('timeline');
    const clip = store.selectedClip!;
    Object.assign(store, { selectedRegion: { ...newRegion(0, 0, clip.lengthTicks), clip } });
    cc(CC.shift, 127);
    tap(CC.upper + 6);
    expect(store.flash).toHaveBeenCalledWith('Select a Groove pad before placing a clip or scene');
  });

  it('reports a rejected slice, allows retry, then drops a stale error after selection moves', async () => {
    const { link, store, tap, cc } = controller();
    const clip = newAudioClip('CUT', { sample: 'sha256:' + 'b'.repeat(64), frames: 48000, start: 0, gain: -3, bpm: 120 }, 120);
    const [track, ...rest] = withSampler(store.project, 0).tracks;
    store.project = { ...store.project, tracks: [{ ...track!, slots: [clip, ...track!.slots.slice(1)] }, ...rest] };
    vi.mocked(store.sliceClip).mockRejectedValueOnce(new Error('missing sample')).mockRejectedValueOnce('late failure');
    link.virtual('push2');
    tap(CC.convert);
    cc(CC.delete, 127);
    link.handle([0x90, 0, 127]);
    link.handle([0x80, 0, 0]);
    cc(CC.delete, 0);
    expect(store.setAudio).toHaveBeenCalledWith(0, 0, { gain: 0 }, 'push:gain:' + clip.id);
    cc(CC.shift, 127);
    tap(CC.upper + 1);
    await Promise.resolve();
    expect(store.flash).toHaveBeenCalledWith('missing sample');
    tap(CC.upper + 1);
    store.select({ scene: 1 });
    await Promise.resolve();
    expect(store.sliceClip).toHaveBeenCalledTimes(2);
    expect(store.flash).toHaveBeenCalledOnce();
  });
});

describe('virtual controller LCD and pad feedback', () => {
  it('shows the upper-row actions on the Push 1 LCD only while Select is held', () => {
    const { link, cc, frame } = controller();
    link.virtual('push1');
    const ordinary = frame().lines[1];
    expect(ordinary).toContain('Volume');
    cc(CC.select, 127);
    const held = frame();
    expect(held.buttonLabels[CC.upper]).toBe('Stop KIT');
    expect(held.lines[1]?.slice(0, 7)).toBe('Stop KI');
    cc(CC.select, 0);
    expect(frame().lines[1]).toBe(ordinary);
  });

  it('preserves active-bank feedback and separates custom clip colours from recording and playback', () => {
    const { link, store, cc, frame } = controller();
    const colors = ['#ff0000', '#00ff00', '#aaaaaa', '#0000ff', '#ff00ff', '#ff8000', '#ffff00', '#aa00ff'];
    const tracks = store.project.tracks.map((t, i) => {
      const slots = [...t.slots];
      slots[0] ??= emptyClip(t.name);
      if (i === 0) slots[9] = emptyClip('OUTRO');
      return { ...t, slots, color: colors[i]! };
    });
    store.project = { ...store.project, tracks };
    store.tracks = [{ slot: 9, startTick: 0, queued: undefined, progress: 0, source: 'session', back: false }];
    store.playing = true;
    link.virtual('push2');
    expect(frame().pads.slice(0, 8)).toEqual(['pink', 'cyan', 'white', 'blue', 'pink', 'orange', 'yellow', 'purple']);
    cc(CC.layout, 127);
    const overview = frame();
    expect(overview.pads[0]).toBe('white');
    expect(overview.pads[8]).toBe('green');
    expect(overview.padLabels[8]).toBe('Jump to track 1, scene 9');
    expect(overview.padLabels[1]).toBe('Unused');
    link.handle([0x90, padNote(0, 1), 100]);
    cc(CC.layout, 0);
    expect(frame().lines[0]).toContain('S9-16');
  });
});
