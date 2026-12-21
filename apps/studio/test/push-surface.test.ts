import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyClip, emptyReturns, meterMap, newTrack, PPQ, TICKS_PER_BAR, type Clip, type DeviceRef, type Note, type Project } from '@wubl/engine';
import type { ParamSpec } from '@wubl/protocol';
import { CC, padNote, sceneCC, type PushModel } from '../src/push/protocol.ts';
import { PushSurface } from '../src/push/surface.ts';
import { starterProject } from '../src/starter.ts';
import type { Store } from '../src/state.svelte.ts';

const params: ParamSpec[] = [
  { name: 'Wave', id: 'wave', min: 0, max: 2, default: 1, options: ['sine', 'saw', 'pulse'] },
  { name: 'Cutoff', id: 'hz', min: 10, max: 10000, default: 100, curve: 'exp', unit: 'Hz' },
  ...Array.from({ length: 9 }, (_, i) => ({ name: 'Param ' + i, id: 'p' + i, min: 0, max: 8, step: 1, default: 2 })),
];
const hello = {
  name: 'Poly', params, pages: [{ name: 'Sound', params: ['hz', 'wave', 'p0', 'p1'] }],
  presets: [{ name: 'WIDE', values: { wave: 2, hz: 440 } }],
};

/** A real starter song, a call log instead of audio and Web MIDI.
 * MIDI fixtures below include literal wire bytes, independent of the virtual UI. */
function rig(model: PushModel = 'push2') {
  const project = starterProject();
  const s = {
    liveRender: false,
    renderBlocks() { return this.liveRender; },
    project, projectEpoch: 0, track: 0, scene: 0, deviceSlot: 0, octave: 4, velocity: 0.8,
    bus: null as number | null, armed: null as number | null, playing: false, rec: false, metronome: false,
    cue: 0, meter: meterMap(), take: null as { track: number; slot: number } | null, loaded: [],
    layout: { centre: { view: 'groove' }, bottom: { max: false } }, focus: 'bottom',
    tracks: project.tracks.map(() => ({ slot: null as number | null, queued: undefined as number | null | undefined, progress: 0 })),
    get chain() { return this.bus ?? this.track; },
    get selectedTrack() { return this.project.tracks[this.track]!; },
    get selectedClip() { return this.selectedTrack.slots[this.scene] ?? null; },
    get selectedDevice() { return this.deviceSlot === 0 ? this.selectedTrack.instrument : this.selectedTrack.effects[this.deviceSlot - 1]; },
    select({ track, scene }: { track?: number; scene?: number }) {
      if (track !== undefined) {
        this.track = Math.max(0, Math.min(this.project.tracks.length - 1, track));
        this.bus = null;
        this.deviceSlot = 0;
      }
      if (scene !== undefined) this.scene = Math.max(0, Math.min(15, scene));
    },
    selectModule(slot: number) { this.deviceSlot = slot; },
    selectBus(bus: number | null) { this.bus = bus; },
    chainView() { return this.selectedTrack; },
    isDrumTrack() { return this.selectedTrack.instrument?.kind === 'drums'; },
    hello: (ref: DeviceRef | null) => ref ? hello : null,
    paramValue: (ref: DeviceRef, p: ParamSpec) => ref.params[p.id] ?? p.default,
    setParam: vi.fn(), resetParam: vi.fn(), toggleBypass: vi.fn(),
    launch: vi.fn(), launchScene: vi.fn(), stopTrack: vi.fn(), stopAll: vi.fn(),
    setMix: vi.fn(), setSend: vi.fn(), setMaster: vi.fn(), setSwing: vi.fn(), setBpm: vi.fn(),
    togglePlay: vi.fn(), toggleArm: vi.fn(), setMetronome: vi.fn(), tap: vi.fn(),
    undo: vi.fn(), redo: vi.fn(), openEditor: vi.fn(), setLayout: vi.fn(), flash: vi.fn(),
    showAutomation: vi.fn(), showAllAutomation: vi.fn(), addAutoPoint: vi.fn(),
    toggleLoop: vi.fn(), backToTimeline: vi.fn(), placeClip: vi.fn(), placeScene: vi.fn(), legato: vi.fn(),
    noteOn: vi.fn(), noteOff: vi.fn(), addTrack: vi.fn(), addModuleAt: vi.fn(),
    duplicateClip: vi.fn(), deleteClip: vi.fn(), duplicateScene: vi.fn(), deleteScene: vi.fn(),
    quantise: vi.fn(), setCue: vi.fn(), setLaunchQuantum: vi.fn(), transpose: vi.fn(),
    setOctave(o: number) { this.octave = o; },
    setRecording(on: boolean) { this.rec = on; },
    setVelocity(v: number) { this.velocity = v; },
    setClip(track: number, scene: number, c: Clip) {
      this.project = { ...this.project, tracks: this.project.tracks.map((t, i) =>
        i === track ? { ...t, slots: t.slots.map((old, j) => j === scene ? c : old) } : t) };
    },
    createClip(track: number, scene: number, bars: number) { this.setClip(track, scene, emptyClip('NEW', bars)); },
    setSelectedClip(clip: Clip) { this.setClip(this.track, this.scene, clip); },
    setNotes(fn: (old: readonly Note[]) => Note[]) {
      const clip = this.selectedClip!;
      this.setSelectedClip({ ...clip, notes: fn(clip.notes) });
    },
    edit(f: (p: Project) => Project) { this.project = f(this.project); },
    studio: { scheduler: { param: vi.fn(), live: vi.fn() } },
  };
  const command = vi.fn();
  const surface = new PushSurface(s as unknown as Store, model, [
    { id: 'poly', title: 'Poly', role: 'instrument' }, { id: 'delay', title: 'Delay', role: 'effect' },
  ], command);
  const send = (...bytes: number[]) => surface.handle(Uint8Array.from(bytes));
  const down = (cc: number) => send(0xb0, cc, 127);
  const up = (cc: number) => send(0xb0, cc, 0);
  const tap = (cc: number) => { down(cc); up(cc); };
  const chord = (cc: number, f: () => void) => { down(cc); f(); up(cc); };
  const hit = (x: number, y: number, velocity = 100) => {
    send(0x90, padNote(x, y), velocity);
    send(0x80, padNote(x, y), 0);
  };
  return { s, surface, send, down, up, tap, chord, hit, command, frame: (time = 0) => surface.frame(time) };
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it.each(['push1', 'push2', 'push3'] as const)('%s dims scene launches and refuses live notes during a render', model => {
  const { s, frame, tap, hit } = rig(model);
  s.liveRender = true;
  expect(frame().buttons[sceneCC(0)]).toBe('dim');
  tap(CC.note);
  hit(0, 7);
  expect(s.noteOn).not.toHaveBeenCalled();
});

describe.each(['push1', 'push2', 'push3'] as const)('%s session', model => {
  it('reads the 8×8 matrix top down and handles both release encodings and duplicate ons', () => {
    const { s, send, frame } = rig(model);
    expect(frame().padText[0]).toBe('INTRO');
    expect(send(0x90, 92, 90)).toBe(true);
    send(0x90, 92, 50);
    send(0x90, 92, 0);
    send(0x90, 36, 127);
    send(0x80, 36, 63);
    expect(s.launch.mock.calls).toEqual([[0, 0], [0, 7]]);
    expect(s.noteOn).not.toHaveBeenCalled();
    expect(send(0xf8)).toBe(false);
    expect(send(0x91, 92, 1)).toBe(model === 'push3');
    expect(send(0xb0, CC.play)).toBe(false);
  });

  it('selects without launching and applies clip edits once even after modifier release', () => {
    const { s, hit, chord, tap } = rig(model);
    chord(CC.select, () => hit(2, 2));
    expect([s.track, s.scene]).toEqual([2, 2]);
    chord(CC.duplicate, () => hit(0, 3));
    chord(CC.delete, () => hit(1, 1));
    expect(s.duplicateClip.mock.calls).toEqual([[0, 3]]);
    expect(s.deleteClip.mock.calls).toEqual([[1, 1]]);
    expect(s.launch).not.toHaveBeenCalled();
    chord(CC.select, () => tap(43));
    expect(s.scene).toBe(0);
    expect(s.launchScene).not.toHaveBeenCalled();
    tap(42);
    expect(s.launchScene.mock.calls).toEqual([[1]]);
  });

  it('pans by cell or bank and handles partial banks, overview and external selection', () => {
    const { s, tap, frame, chord, hit } = rig(model);
    s.project = { ...s.project, tracks: [...s.project.tracks, newTrack(8), newTrack(9)] };
    tap(CC.right);
    hit(7, 1);
    expect(s.launch).toHaveBeenCalledWith(8, 1);
    tap(CC.pageRight);
    tap(CC.octaveDown);
    expect(frame().lines[0]).toContain('T9-10 S9-16');
    hit(1, 7);
    hit(2, 7);
    expect(s.launch.mock.calls).toEqual([[8, 1], [9, 15]]);
    chord(model === 'push1' ? CC.shift : CC.layout, () => hit(0, 0));
    expect(frame().lines[0]).toContain('T1-8 S1-8');
    expect(s.launch).toHaveBeenCalledTimes(2);
    s.select({ track: 0, scene: 0 });
    frame();
    s.select({ track: 9, scene: 14 });
    expect(frame().sceneText[0]).toBe('09');
  });

  it('updates colors from Wubl queue, playback and recording state, without editing', () => {
    const { s, frame } = rig(model);
    const initial = frame();
    expect(initial.pads[0]).toBe('orange');
    expect(initial.pads[2]).toBe('cyan'); // a green track doesn't look like a playing clip
    expect(initial.lines[3]).toMatch(/^>KIT/);
    expect(initial.encoderValues[0]).toBe('-4.0dB');
    expect(initial.lines.slice(1).map(x => x.length)).toEqual([68, 68, 68]);
    s.tracks[0]!.queued = 0;
    expect(frame().pads[0]).toBe('amber');
    expect(frame(250).pads[0]).toBe('dim');
    expect(frame(250).padStates[0]).toBe('queued');
    s.tracks[0] = { slot: 0, queued: undefined, progress: 0.1 };
    s.playing = true;
    expect(frame().pads[0]).toBe('green');
    expect(frame(250).padStates[0]).toBe('playing');
    expect(frame().buttons[43]).toBe('green');
    s.take = { track: 0, slot: 0 };
    expect(frame().pads[0]).toBe('red');
    expect(frame(250).padStates[0]).toBe('recording');
    s.armed = 0;
    expect(frame().lines[0]).toContain('ARM');
    expect(frame().buttonLabels[CC.track]).toContain('armed');
    expect(initial.pads[0]).toBe('orange');
    expect(s.setLayout).not.toHaveBeenCalled();
    expect(s.launch).not.toHaveBeenCalled();
  });

  it('reaches track 64, scene 16 and never wraps back or launches outside the project', () => {
    const { s, tap, hit, frame, chord } = rig(model);
    s.project = { ...s.project, tracks: Array.from({ length: 64 }, (_, i) => newTrack(i)) };
    for (let i = 0; i < 10; i++) tap(CC.pageRight);
    chord(CC.shift, () => tap(CC.down));
    expect(frame().trackNames[7]).toBe('64');
    expect(frame().sceneText[7]).toBe('16');
    hit(7, 7);
    expect(s.launch.mock.calls).toEqual([[63, 15]]);
    s.project = { ...s.project, tracks: s.project.tracks.slice(0, 2) };
    s.track = 0;
    chord(CC.duplicate, () => hit(7, 7));
    expect(s.duplicateClip).not.toHaveBeenCalled();
    expect(frame().padText[63]).toBe('');
  });

  it('distinguishes transport taps, held chords and interrupted presses', () => {
    const { s, tap, chord, down, up, surface } = rig(model);
    down(85); down(85); up(85);
    expect(s.togglePlay).toHaveBeenCalledTimes(1);
    chord(CC.stop, () => tap(CC.track + 2));
    chord(CC.shift, () => tap(CC.stop));
    expect(s.stopTrack.mock.calls).toEqual([[2]]);
    expect(s.stopAll).toHaveBeenCalledOnce();
    chord(CC.record, () => tap(CC.track + 1));
    expect(s.toggleArm.mock.calls).toEqual([[1]]);
    expect(s.rec).toBe(false);
    tap(CC.record);
    expect(s.rec).toBe(true);
    down(CC.record);
    surface.release();
    up(CC.record);
    expect(s.rec).toBe(true);
    tap(CC.undo);
    chord(CC.shift, () => tap(CC.undo));
    expect(s.undo).toHaveBeenCalledOnce();
    expect(s.redo).toHaveBeenCalledOnce();
  });

  it('cancels a right-click latch without a stray tap and still releases repeat and sustain', () => {
    vi.useFakeTimers();
    const { s, tap, down, up, surface, hit, send, frame } = rig(model);
    for (const cc of [CC.record, CC.stop, model === 'push3' ? 92 : CC.new, CC.duplicate, CC.solo, CC.mute, CC.automate]) {
      down(cc);
      surface.cancelButton(cc);
      up(cc);
    }
    for (const cc of [CC.record, CC.stop, CC.automate]) {
      down(CC.shift); down(cc); up(CC.shift);
      surface.cancelButton(cc);
      up(cc);
    }
    expect(s.rec).toBe(false);
    expect(s.toggleArm).not.toHaveBeenCalled();
    expect(s.stopAll).not.toHaveBeenCalled();
    expect(s.stopTrack).not.toHaveBeenCalled();
    expect(s.setMix).not.toHaveBeenCalled();
    expect(s.duplicateClip).not.toHaveBeenCalled();
    expect(s.showAutomation).not.toHaveBeenCalled();
    expect(s.showAllAutomation).not.toHaveBeenCalled();
    expect(s.scene).toBe(0);
    if (model === 'push1') expect(frame().buttonLabels[CC.upper]).toBe('Stop KIT');
    tap(CC.note);
    if (model !== 'push1') {
      down(CC.layout); surface.cancelButton(CC.layout);
      expect(frame().lines[0]).toContain('STEPS');
    }
    down(CC.sustain);
    hit(0, 7);
    surface.cancelButton(CC.sustain);
    expect(s.noteOff).toHaveBeenCalledOnce();
    down(CC.repeat);
    send(0x90, 36, 50);
    expect(vi.getTimerCount()).toBe(1);
    surface.cancelButton(CC.repeat);
    expect(vi.getTimerCount()).toBe(0);
    send(0x80, 36, 0);
    expect(s.noteOff).toHaveBeenCalledTimes(2);
  });

  it('remembers Shift at pointer-down and consumes it exactly once on release', () => {
    const { s, tap, down, up } = rig(model);
    for (const cc of [CC.record, CC.stop, CC.automate]) {
      down(CC.shift); down(cc); up(CC.shift); up(cc); up(cc);
    }
    expect(s.toggleArm.mock.calls).toEqual([[0]]);
    expect(s.stopAll).toHaveBeenCalledOnce();
    expect(s.showAllAutomation).toHaveBeenCalledOnce();
    expect(s.rec).toBe(false);
    tap(CC.record);
    expect(s.rec).toBe(true);
  });

  it('plays the selected voice at 16 fixed velocities and reuses its level for steps', () => {
    const { s, tap, chord, hit, frame } = rig(model);
    tap(CC.note);
    chord(CC.shift, () => tap(model === 'push1' ? CC.note : CC.layout));
    expect(frame().lines[0]).toContain('16 VEL');
    const levels = [7, 6, 5, 4].flatMap(y => frame().padText.slice(8 * y + 4, 8 * y + 8).map(Number));
    expect(new Set(levels).size).toBe(16);
    expect([levels[0], levels[15]]).toEqual([8, 127]);
    chord(CC.select, () => hit(1, 7));
    hit(4, 7, 80);
    expect(s.noteOn.mock.calls).toEqual([[37, 8 / 127]]);
    chord(CC.select, () => hit(7, 6, 40));
    hit(3, 0, 100);
    expect(s.noteOn).toHaveBeenCalledTimes(1);
    expect(s.selectedClip!.notes.at(-1)).toMatchObject({ pitch: 37, vel: 64 / 127 });
    tap(CC.accent); hit(4, 7);
    expect(s.noteOn).toHaveBeenLastCalledWith(37, 1);
    chord(CC.shift, () => tap(CC.note));
    expect(frame().padText[60]).toBe('P1');
  });
});

it('honors Push 1 state buttons and Push 2 tap or hold track actions', () => {
  const one = rig('push1');
  one.tap(CC.mute);
  one.tap(CC.upper + 2);
  one.tap(CC.solo);
  one.tap(CC.upper + 3);
  expect(one.s.setMix.mock.calls).toEqual([[2, { mute: true }], [3, { solo: true }]]);
  const two = rig();
  two.tap(CC.mute);
  two.chord(CC.solo, () => two.tap(CC.track + 2));
  expect(two.s.setMix.mock.calls).toEqual([[0, { mute: true }], [2, { solo: true }]]);
});

describe('playing and editing notes', () => {
  it('holds shared scale pitches once and targets the right track after selection and reorder', () => {
    const { s, send, tap, frame } = rig();
    tap(CC.track + 1);
    tap(CC.note);
    expect(frame().padText[56]).toBe('C4');
    send(0x90, 39, 80); // F4 appears at two coordinates
    send(0x90, 44, 70);
    expect(s.noteOn.mock.calls).toEqual([[65, 80 / 127]]);
    send(0x80, 39, 0);
    expect(s.noteOff).not.toHaveBeenCalled();
    tap(CC.octaveUp);
    s.project = { ...s.project, tracks: [newTrack(0), ...s.project.tracks] };
    s.select({ track: 0 });
    frame();
    send(0x90, 44, 0);
    expect(s.noteOff.mock.calls).toEqual([[65, undefined, 2, PPQ / 4]]);
  });

  it('changes key and scale, releases on mode changes and never sends a stale off to a new project', () => {
    const { s, tap, send, frame, hit } = rig();
    tap(CC.track + 1);
    tap(CC.scale);
    send(0xb0, 71, 2); // D
    send(0xb0, 72, 1); // minor
    expect(frame().padText.slice(56, 60)).toEqual(['D4', 'E4', 'F4', 'G4']);
    send(0x90, 36, 100);
    tap(CC.session);
    expect(s.noteOff).toHaveBeenCalledWith(62, undefined, 1, PPQ / 4);
    tap(CC.note);
    send(0x90, 37, 100);
    s.projectEpoch++;
    frame();
    expect(s.noteOff).toHaveBeenCalledTimes(1);
    s.octave = 8;
    hit(7, 0);
    expect(s.noteOn).toHaveBeenCalledTimes(2);
  });

  it('keeps the live recording grid from each attack and drops repeats after project replacement', () => {
    vi.useFakeTimers();
    const { s, tap, send, down } = rig();
    tap(CC.note);
    tap(sceneCC(0));
    send(0x90, 36, 100);
    tap(sceneCC(1));
    send(0x90, 37, 100);
    send(0x80, 36, 0);
    send(0x80, 37, 0);
    expect(s.noteOff.mock.calls).toEqual([[36, undefined, 0, PPQ / 12], [37, undefined, 0, PPQ / 8]]);
    down(CC.repeat);
    send(0x90, 36, 100);
    s.projectEpoch++;
    vi.advanceTimersByTime(250);
    expect(s.noteOn).toHaveBeenCalledTimes(3);
    expect(s.noteOff).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps the visible drum bank stable while selecting a voice in 64-pad mode', () => {
    const { s, tap, hit, frame } = rig();
    const voices = Array.from({ length: 80 }, (_, i) => 'DR' + i);
    s.hello = () => ({ ...hello, voices });
    tap(CC.note); tap(CC.layout);
    tap(CC.octaveUp);
    expect(frame().padText[56]).toBe('DR16');
    hit(7, 0);
    expect(s.noteOn).toHaveBeenCalledWith(36 + 79, 100 / 127);
    expect(frame().padText[56]).toBe('DR16');
    tap(CC.layout);
    expect(frame().padText[56]).toBe('DR64');
  });

  it('never continues repeating into a replacement instrument or frozen track', () => {
    vi.useFakeTimers();
    const { s, tap, down, send } = rig();
    tap(CC.note);
    down(CC.repeat);
    for (const change of [
      { instrument: { ...s.selectedTrack.instrument!, id: 'other' } },
      { frozen: { sample: 'render', frames: 100 } },
    ]) {
      send(0x90, 36, 100);
      s.project = { ...s.project, tracks: [{ ...s.selectedTrack, ...change }, ...s.project.tracks.slice(1)] };
      vi.advanceTimersByTime(250);
      send(0x80, 36, 0);
      expect(vi.getTimerCount()).toBe(0);
    }
    expect(s.noteOn).toHaveBeenCalledTimes(2);
    expect(s.noteOff).toHaveBeenCalledTimes(2);
  });

  it('sustains, retriggers and cleans timers and voices on disconnect', () => {
    vi.useFakeTimers();
    const { s, tap, send, down, up, hit, surface } = rig();
    tap(CC.note);
    down(CC.sustain);
    hit(0, 7);
    expect(s.noteOff).not.toHaveBeenCalled();
    hit(0, 7);
    expect(s.noteOn).toHaveBeenCalledTimes(2);
    expect(s.noteOff).toHaveBeenCalledOnce();
    up(CC.sustain);
    expect(s.noteOff).toHaveBeenCalledTimes(2);
    down(CC.repeat);
    send(0x90, 37, 96);
    send(0xa0, 37, 52);
    vi.advanceTimersByTime(125);
    expect(s.noteOn).toHaveBeenLastCalledWith(37, 52 / 127);
    surface.release();
    surface.release();
    expect(vi.getTimerCount()).toBe(0);
    expect(s.noteOff).toHaveBeenCalledTimes(4);
  });

  it('writes drum steps by voice, cycles velocity and navigates the triplet step grid', () => {
    const { s, tap, chord, hit, frame } = rig();
    tap(CC.note);
    chord(CC.select, () => hit(1, 7));
    expect(s.noteOn).not.toHaveBeenCalled();
    hit(1, 0, 127);
    expect(s.selectedClip!.notes.at(-1)).toMatchObject({ tick: PPQ / 4, pitch: 37, vel: 1 });
    chord(CC.shift, () => hit(1, 0));
    expect(s.selectedClip!.notes.at(-1)!.vel).toBe(0.75);
    hit(1, 0);
    expect(frame().padLabels[1]).toMatch(/step 2 off/);
    tap(sceneCC(0)); // 1/32 triplets, 48 steps per bar
    expect(frame().sceneText[0]).toBe('1/32T');
    tap(CC.pageRight);
    hit(0, 0);
    expect(s.selectedClip!.notes.at(-1)).toMatchObject({ tick: 32 * PPQ / 12, pitch: 37 });
    tap(CC.quantize);
    expect(s.quantise).toHaveBeenCalledWith(PPQ / 12);
  });

  it('creates and doubles a MIDI loop, then adds a melodic step without sounding it', () => {
    const { s, tap, hit } = rig();
    tap(CC.track + 1);
    tap(CC.fixedLength); tap(CC.new);
    expect(s.selectedClip?.lengthTicks).toBe(2 * TICKS_PER_BAR);
    tap(CC.note); tap(CC.layout); tap(CC.accent);
    hit(0, 7, 10);
    expect(s.selectedClip?.notes).toEqual([{ tick: 0, pitch: 60, vel: 1, dur: PPQ / 4 }]);
    tap(CC.double);
    expect(s.selectedClip?.lengthTicks).toBe(4 * TICKS_PER_BAR);
    expect(s.selectedClip?.notes[1]!.tick).toBe(2 * TICKS_PER_BAR);
    expect(s.noteOn).not.toHaveBeenCalled();
  });

  it('limits duration on the final partial step and ignores every pad beyond it', () => {
    const { s, tap, hit, frame } = rig();
    s.setSelectedClip({ ...emptyClip('odd'), lengthTicks: 2 * TICKS_PER_BAR + 42 });
    tap(CC.note);
    tap(CC.pageRight);
    hit(0, 0);
    hit(1, 0);
    expect(s.selectedClip?.notes).toEqual([{ tick: 2 * TICKS_PER_BAR, pitch: 36, vel: 100 / 127, dur: 42 }]);
    expect(frame().padText[0]).toBe('33');
    expect(frame().padText[1]).toBe('');
    tap(CC.pageRight);
    expect(frame().padText[0]).toBe('33');
  });

  it('maps slices to sampler zones, displays off-grid transients and edits only their trigger notes', () => {
    const { s, tap, hit, frame } = rig();
    s.select({ track: 2, scene: 3 });
    const audio = { sample: 'sha256:' + 'a'.repeat(64), start: 0, frames: 48000, gain: 0, bpm: 120, slices: [0, 1400, 22050] };
    s.setSelectedClip({ ...emptyClip('CUTS'), audio, notes: [{ pitch: 37, vel: 0.8, tick: 301, dur: 120 }] });
    tap(CC.note);
    expect(frame().padText.slice(56, 60)).toEqual(['SL 1', 'SL 2', 'SL 3', '']);
    hit(1, 7);
    expect(s.noteOn).toHaveBeenCalledWith(37, 100 / 127, undefined, 3);
    expect(frame().padLabels[1]).toContain('step 2 on');
    hit(1, 0);
    expect(s.selectedClip?.notes).toEqual([]);
    hit(1, 0);
    expect(s.selectedClip?.notes[0]).toMatchObject({ pitch: 37, tick: 240 });
    expect(s.selectedClip?.audio).toBe(audio);
  });

  it('plays the strip only with Shift, ignoring its return to center', () => {
    const { s, send, chord } = rig();
    send(0xe0, 64, 127);
    expect(s.velocity).toBe(0.8);
    chord(CC.shift, () => {
      send(0xe0, 64, 127);
      send(0xe0, 0, 64);
    });
    expect(s.velocity).toBe(1);
  });
});

describe('encoders and modules', () => {
  it('brings back the requested centre pane, even over a maximized editor', () => {
    for (const [cc, view] of [[CC.session, 'groove'], [CC.mix, 'mix'], [CC.automate, 'timeline']] as const) {
      const { s, tap } = rig();
      s.layout.bottom.max = true;
      tap(cc);
      expect(s.setLayout.mock.calls[0]![0](s.layout)).toMatchObject({ centre: { view }, bottom: { max: false } });
      expect(s.focus).toBe('centre');
    }
  });

  it('never edits a step and a clip together when holding a clip modifier', () => {
    const { s, tap, chord, hit } = rig();
    const before = s.project;
    tap(CC.note);
    for (const key of [CC.new, CC.duplicate]) chord(key, () => hit(1, 0));
    expect(s.project).toBe(before);
    expect(s.duplicateClip).not.toHaveBeenCalled();
  });

  it('uses scale shortcuts and guards clip placement at the cue with Shift', () => {
    const { s, tap, chord, frame } = rig();
    tap(CC.track + 2);
    tap(CC.scale);
    tap(CC.upper + 7);
    expect(frame().padText.slice(56, 60)).toEqual(['C4', 'C#4', 'D4', 'D#4']);
    tap(CC.clip);
    tap(CC.upper);
    expect(s.legato).toHaveBeenCalledOnce();
    tap(CC.upper + 1);
    expect(s.transpose).toHaveBeenCalledWith(-12);
    tap(CC.upper + 3);
    expect(s.toggleLoop).toHaveBeenCalledOnce();
    tap(CC.upper + 6);
    expect(s.placeClip).not.toHaveBeenCalled();
    s.cue = PPQ;
    chord(CC.shift, () => tap(CC.upper + 6));
    chord(CC.shift, () => tap(CC.upper + 7));
    expect(s.placeClip).toHaveBeenCalledWith(2, 0, PPQ);
    expect(s.placeScene).toHaveBeenCalledWith(0, PPQ);
  });

  it('only Shift + Automate + touch writes a point, with the track, param and cue shown', () => {
    const { s, tap, chord, send, frame } = rig();
    const touch = (n: number) => { send(0x90, n, 127); send(0x80, n, 0); };
    s.cue = 3 * PPQ;
    tap(CC.automate);
    chord(CC.shift, () => tap(CC.automate));
    expect(s.showAutomation.mock.calls).toEqual([[0]]);
    expect(s.showAllAutomation).toHaveBeenCalledOnce();
    const mix = 'mix:' + s.project.tracks[2]!.id;
    chord(CC.automate, () => {
      expect(frame().lines[0]).toContain('AUTO TOUCH');
      touch(2);
    });
    expect(s.showAutomation.mock.calls[1]).toEqual([2, true, { device: mix, param: 'volume' }]);
    chord(CC.shift, () => touch(2));
    expect(s.addAutoPoint).not.toHaveBeenCalled();
    const write = (n: number) => chord(CC.automate, () => chord(CC.shift, () => {
      expect(frame().lines[0]).toContain('AUTO WRITE');
      send(0x90, n, 127); touch(n); // a repeated touch-on is a single gesture
    }));
    write(2);
    tap(CC.upper + 1); write(2);
    tap(CC.upper + 2); write(2);
    tap(CC.device); write(0); write(7);
    const inst = s.selectedDevice!.id;
    expect(s.addAutoPoint.mock.calls).toEqual([
      [mix, 'volume', { tick: s.cue, value: -12 }],
      [mix, 'pan', { tick: s.cue, value: -0.15 }],
      [mix, 'send:' + s.project.returns![0]!.id, { tick: s.cue, value: -70 }],
      [inst, 'hz', { tick: s.cue, value: 100 }],
      [inst, 'p5', { tick: s.cue, value: 2 }],
    ]);
    tap(CC.clip); write(0);
    expect(s.addAutoPoint).toHaveBeenCalledTimes(5);
    expect(s.showAllAutomation).toHaveBeenCalledOnce();
  });

  it('exposes Clip encoder controls and advances cue in the project meter', () => {
    const { s, send, tap, frame } = rig();
    s.select({ track: 1, scene: 1 });
    s.meter = meterMap([{ bar: 1, beats: 3, unit: 4 }]);
    tap(CC.clip);
    expect(s.openEditor).toHaveBeenCalledOnce();
    expect(frame().encoderLabels).toEqual(['New bars', 'Pitch', 'Octave', 'Velocity', 'Grid', 'Launch', 'Swing', 'Cue']);
    send(0xb0, 71, 2); send(0xb0, 72, 127); send(0xb0, 76, 1); send(0xb0, 78, 1);
    expect(frame().encoderValues[0]).toBe('4');
    expect(s.transpose).toHaveBeenCalledWith(-1);
    expect(s.setLaunchQuantum).toHaveBeenCalledWith(2 * TICKS_PER_BAR);
    expect(s.setCue).toHaveBeenCalledWith(3 * PPQ);
  });
  it('maps transport encoders, pan, volume and send deltas to undoable controls', () => {
    const { s, send, chord, tap, frame } = rig();
    send(0xb0, 71, 127);
    expect(s.setMix).toHaveBeenCalledWith(0, { volume: -4.5 }, expect.any(String));
    tap(CC.upper + 1);
    chord(CC.shift, () => send(0xb0, 72, 3));
    expect(s.setMix).toHaveBeenLastCalledWith(1, { pan: 0.03 }, expect.any(String));
    tap(CC.upper + 2);
    send(0xb0, 73, 4);
    expect(s.setSend).toHaveBeenCalledWith(2, 0, { db: -68 }, expect.any(String));
    send(0xb0, 14, 1); send(0xb0, 15, 3); send(0xb0, 79, 126);
    expect(s.setBpm).toHaveBeenCalledWith(125);
    expect(s.setSwing).toHaveBeenCalledWith(0.03);
    expect(s.setMaster).toHaveBeenCalledWith(-1);
    send(0x90, 8, 127);
    expect(frame().lines[0]).toContain('MASTER');
  });

  it('reaches the eighth return and eighth effect with the Shift row', () => {
    const { s, tap, chord, frame, send } = rig();
    const effects = Array.from({ length: 8 }, (_, i) => ({ id: 'fx' + i, kind: 'delay', params: {} }));
    s.project = {
      ...s.project, returns: emptyReturns(8),
      tracks: [{ ...s.selectedTrack, effects }, ...s.project.tracks.slice(1)],
    };
    chord(CC.shift, () => {
      expect(frame().buttonLabels[CC.upper + 7]).toBe('Send H');
      tap(CC.upper + 7);
    });
    send(0xb0, 72, 1);
    expect(s.setSend).toHaveBeenCalledWith(1, 7, { db: -69.5 }, expect.any(String));
    tap(CC.device);
    chord(CC.shift, () => tap(CC.upper + 7));
    expect(s.deviceSlot).toBe(8);
  });

  it('uses PARAMS order, exponential curves, options, discrete increments, banking, bypass and reset', () => {
    const { s, send, tap, chord, frame } = rig();
    tap(CC.track + 1); tap(CC.device);
    const id = s.selectedDevice!.id;
    expect(frame().encoderLabels.slice(0, 3)).toEqual(['Cutoff', 'Wave', 'Param 0']);
    send(0xb0, 71, 1);
    expect(s.setParam).toHaveBeenLastCalledWith(id, 'hz', expect.closeTo(100 * 1000 ** (1 / 128)));
    send(0xb0, 72, 127);
    expect(s.setParam).toHaveBeenLastCalledWith(id, 'wave', 0);
    send(0xb0, 73, 1);
    expect(s.setParam).toHaveBeenLastCalledWith(id, 'p0', 3);
    chord(CC.delete, () => send(0x90, 0, 127));
    expect(s.resetParam).toHaveBeenCalledWith(s.selectedDevice, params[1]);
    chord(CC.shift, () => tap(CC.pageRight));
    expect(frame().encoderLabels[0]).toBe('Param 6');
    chord(CC.mute, () => tap(CC.upper + 1));
    expect(s.toggleBypass).toHaveBeenCalledWith(s.selectedTrack.effects[0]!.id);
    expect(s.setMix).not.toHaveBeenCalled();
    tap(CC.upper + 1);
    expect(s.deviceSlot).toBe(1);
    expect(frame().encoderLabels[0]).toBe('Cutoff');
  });

  it('lists presets, protects existing instruments and dismisses a stale module browser', () => {
    const mine = Object.fromEntries(Array.from({ length: 7 }, (_, i) => ['MINE ' + i, { hz: 440 + i }]));
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(mine) });
    const { s, tap, frame } = rig();
    tap(CC.track + 1); tap(CC.browse);
    expect(frame().encoderValues.slice(0, 2)).toEqual(['INIT', 'WIDE']);
    tap(CC.pageRight);
    expect(frame().encoderValues[0]).toBe('MINE 6');
    tap(CC.upper);
    expect(s.selectedDevice?.params).toMatchObject({ wave: 1, hz: 446 });
    tap(CC.browse);
    tap(CC.upper + 1);
    expect(s.selectedDevice?.params).toMatchObject({ wave: 2, hz: 440 });
    tap(CC.addDevice);
    expect(frame().encoderValues[0]).toBe('Delay');
    tap(CC.upper);
    expect(s.addModuleAt.mock.calls).toEqual([['delay', { track: 1, slot: 0 }]]);
    tap(CC.track + 4); tap(CC.addDevice);
    expect(frame().encoderValues[0]).toBe('Poly');
    s.select({ track: 2 });
    tap(CC.upper);
    expect(s.addModuleAt).toHaveBeenCalledTimes(1);
  });
});

describe('Push 3', () => {
  it('keeps each MPE member on the right voice, including pressure and slide before note-on', () => {
    const { s, send, tap, frame } = rig('push3');
    tap(22); tap(50);
    send(0xd1, 0); send(0xb1, 74, 32);
    send(0x91, 36, 95);
    send(0x9f, 38, 110);
    send(0xdf, 64);
    send(0xe1, 0, 80);
    send(0xbf, 74, 127);
    expect(s.noteOn.mock.calls).toEqual([[60, 95 / 127], [64, 110 / 127]]);
    expect(s.studio.scheduler.live.mock.calls).toEqual([
      [2, { kind: 'data', data: { action: 'expression', note: 60, slide: -0.5, pressure: 0, bend: 0 } }],
      [2, { kind: 'data', data: { action: 'expression', note: 64, slide: 0, pressure: 64 / 127, bend: 0 } }],
      [2, { kind: 'data', data: { action: 'expression', note: 60, slide: -0.5, pressure: 0, bend: 12 } }],
      [2, { kind: 'data', data: { action: 'expression', note: 64, slide: 1, pressure: 64 / 127, bend: 0 } }],
    ]);
    expect(frame().fingers).toEqual({
      36: { bend: 12, slide: -0.5, pressure: 0 }, 38: { bend: 0, slide: 1, pressure: 64 / 127 },
    });
    send(0x81, 38, 64); // wrong channel
    expect(s.noteOff).not.toHaveBeenCalled();
    send(0x8f, 38, 64); send(0xef, 0, 0);
    send(0x91, 36, 0); send(0xd1, 127);
    expect(s.noteOff.mock.calls.map(c => c[0])).toEqual([64, 60]);
    expect(s.studio.scheduler.live).toHaveBeenCalledTimes(4);
    expect(frame().fingers).toBeUndefined();
    expect(s.setMix).not.toHaveBeenCalled();
    expect(s.velocity).toBe(0.8);
  });

  it('releases stolen members, ignores stale offs and cleans up on track changes and disconnect', () => {
    const { s, send, tap, surface, frame } = rig('push3');
    tap(22); tap(50);
    send(0x91, 36, 99);
    send(0x91, 36, 99);
    send(0x91, 37, 99);
    send(0x81, 36, 64);
    expect(s.noteOn).toHaveBeenCalledTimes(2);
    expect(s.noteOff.mock.calls.map(c => c[0])).toEqual([60]);
    send(0x92, 37, 85);
    send(0x81, 37, 64);
    expect(s.noteOff).toHaveBeenCalledOnce();
    tap(23);
    send(0xd2, 126);
    expect(s.studio.scheduler.live).not.toHaveBeenCalled();
    expect(s.noteOff).toHaveBeenLastCalledWith(62, undefined, 2, PPQ / 4);
    expect(frame().fingers).toBeUndefined();
    send(0x92, 38, 85);
    surface.release(); surface.release();
    expect(s.noteOff).toHaveBeenCalledTimes(3);
    expect(s.noteOff).toHaveBeenLastCalledWith(64, undefined, 3, PPQ / 4);
  });

  it('returns a shared pitch to the remaining pad when the bent finger lifts', () => {
    const { s, send, tap } = rig('push3');
    tap(22); tap(50);
    send(0x91, 39, 95); send(0x92, 44, 85); // F4 occurs on both rows
    send(0xe1, 0, 80); send(0xe2, 0, 48);
    expect(s.noteOn).toHaveBeenCalledOnce();
    send(0x82, 44, 64);
    expect(s.studio.scheduler.live).toHaveBeenLastCalledWith(2, {
      kind: 'data', data: { action: 'expression', note: 65, slide: 0, pressure: 0, bend: 12 },
    });
    expect(s.noteOff).not.toHaveBeenCalled();
    send(0x81, 39, 64);
    expect(s.noteOff).toHaveBeenCalledOnce();
  });

  it('plays MPE Session pads once, and varies drum repeats independently without sending Poly data', () => {
    vi.useFakeTimers();
    const { s, send, tap, down, surface } = rig('push3');
    send(0x91, 92, 96); send(0xd1, 110); send(0xb1, 74, 100); send(0x81, 92, 64);
    expect(s.launch.mock.calls).toEqual([[0, 0]]);
    tap(50); down(56);
    send(0x92, 36, 96); send(0x94, 37, 96);
    send(0xd2, 24); send(0xd4, 116);
    vi.advanceTimersByTime(125);
    expect(s.noteOn.mock.calls.slice(-2)).toEqual([[36, 24 / 127], [37, 116 / 127]]);
    expect(s.studio.scheduler.live).not.toHaveBeenCalled();
    surface.release();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('navigates by wheel and tilt, launches on press and keeps the Session screen independent of the pads', () => {
    const { s, send, tap, chord, frame } = rig('push3');
    send(0xb0, 70, 2); send(0xb0, 70, 127);
    tap(95); tap(95); tap(93);
    expect([s.scene, s.track]).toEqual([1, 1]);
    expect(frame().jog).toMatchObject({ label: 'Scene 2', browsing: false });
    expect(s.launchScene).not.toHaveBeenCalled();
    tap(94);
    expect(s.launchScene.mock.calls).toEqual([[1]]);
    chord(49, () => send(176, 70, 1));
    tap(91);
    expect(s.launch.mock.calls).toEqual([[2, 1]]);
    tap(50); tap(34);
    expect(frame().lines[0]).toContain('NOTE C4 major  SCENE 2');
    expect(frame().buttonLabels[102]).toBe('GROOVE');
    tap(102);
    expect(s.launch).toHaveBeenLastCalledWith(0, 1);
    expect(frame().buttons[50]).toBe('white');
  });

  it('previews a preset, commits on press, and uses Add for effects or Shift + Add for a track', () => {
    const { s, send, tap, chord, frame } = rig('push3');
    tap(22); tap(33);
    expect(frame().jog).toMatchObject({ label: 'INIT', browsing: true });
    send(176, 70, 1);
    expect(frame().jog?.label).toBe('WIDE');
    tap(93); // already on the first page, keep the highlighted choice
    expect(frame().jog?.label).toBe('WIDE');
    expect(s.selectedDevice?.params.hz).toBeUndefined();
    tap(94);
    expect(s.selectedDevice?.params.hz).toBe(440);
    expect(s.launchScene).not.toHaveBeenCalled();
    tap(32);
    expect(frame().jog?.label).toBe('Delay');
    tap(91);
    expect(s.addModuleAt.mock.calls).toEqual([['delay', { track: 2, slot: 0 }]]);
    expect(s.launch).not.toHaveBeenCalled();
    chord(49, () => tap(32));
    expect(s.addTrack).toHaveBeenCalledOnce();
  });

  it('toggles the two clickable encoders without changing values on press', () => {
    const { s, send, tap, frame } = rig('push3');
    tap(15); tap(111);
    expect(s.setSwing).not.toHaveBeenCalled();
    expect(frame().jog?.browsing).toBe(false);
    send(176, 14, 2); send(176, 79, 127);
    expect(s.setSwing).toHaveBeenCalledWith(s.project.swing + 0.02);
    expect(s.setMix).toHaveBeenCalledWith(0, { volume: -4.5 }, expect.any(String));
    tap(15); tap(111);
    send(176, 14, 2); send(176, 79, 1);
    expect(s.setBpm).toHaveBeenCalledWith(s.project.bpm + 2);
    expect(s.setMaster).toHaveBeenCalledWith(0.5);
  });

  it('locks track actions, consumes New chords once and dispatches host commands', () => {
    const { s, tap, hit, chord, command, frame } = rig('push3');
    tap(83); tap(21); tap(60); tap(22); tap(61); tap(23);
    expect(s.stopTrack.mock.calls).toEqual([[1]]);
    expect(s.setMix.mock.calls).toEqual([[2, { mute: true }], [3, { solo: true }]]);
    expect(frame().lines[0]).toContain('SOLO LOCK');
    tap(83); tap(22);
    expect(s.track).toBe(2);
    chord(92, () => hit(2, 6));
    expect(s.selectedClip?.name).toBe('NEW');
    expect(s.selectedTrack.slots[7]).toBeNull();
    tap(92);
    expect(s.scene).toBe(7);
    for (const cc of [80, 81, 82, 30, 59]) tap(cc);
    expect(command.mock.calls.flat()).toEqual(['projects', 'learn', 'save', 'settings', 'panel']);
  });

  it('captures recent notes onto the selected grid in an empty slot without replacing the original', () => {
    vi.useFakeTimers();
    const { s, send, tap, frame } = rig('push3');
    tap(22); tap(50); tap(90);
    const original = s.selectedClip;
    send(0x91, 36, 96);
    vi.advanceTimersByTime(120);
    send(0x81, 36, 64);
    vi.advanceTimersByTime(120);
    send(0x92, 38, 80);
    vi.advanceTimersByTime(120);
    send(0x82, 38, 64);
    vi.advanceTimersByTime(6000);
    expect(frame().buttons[65]).toBe('green');
    tap(65);
    expect(s.scene).toBe(5);
    expect(s.selectedTrack.slots[0]).toBe(original);
    expect(s.selectedClip).toMatchObject({ name: 'CAPTURE', lengthTicks: 2 * TICKS_PER_BAR, notes: [
      { pitch: 60, vel: 96 / 127, tick: 0 }, { pitch: 64, vel: 80 / 127, tick: PPQ / 2 },
    ] });
    expect(frame().buttons[65]).toBe('dim');
    tap(65);
    expect(s.scene).toBe(5);
  });

  it('does not capture across tracks, projects or active recording', () => {
    const { s, tap, hit, frame } = rig('push3');
    tap(22); tap(50); hit(0, 7);
    tap(23); tap(65);
    expect(s.scene).toBe(0);
    hit(0, 7);
    s.projectEpoch++;
    expect(frame().buttons[65]).toBe('dim');
    hit(0, 7); tap(86); tap(65);
    expect(s.scene).toBe(0);
    expect(s.flash).toHaveBeenLastCalledWith(expect.stringContaining('recording off'));
  });

  it('limits Capture to Fixed Length and never replaces a clip on a full track', () => {
    vi.useFakeTimers();
    const { s, tap, hit, frame } = rig('push3');
    tap(22); tap(50);
    hit(0, 7);
    vi.advanceTimersByTime(4000);
    hit(2, 7);
    tap(65);
    expect(s.selectedClip?.notes.map(n => n.pitch)).toEqual([64]);
    s.selectedTrack.slots.forEach((slot, i) => { if (!slot) s.createClip(2, i, 1); });
    const full = s.project;
    hit(4, 7);
    tap(65);
    expect(s.flash).toHaveBeenLastCalledWith('No empty clip slots');
    expect(s.project).toBe(full);
    expect(frame().buttons[65]).toBe('green');
  });
});
