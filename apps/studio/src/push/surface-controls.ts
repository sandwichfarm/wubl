import { MASTER_CHAIN, meterBeat, mixDevice, PPQ, returnsOf, sendParam, TICKS_PER_BAR, TICKS_PER_STEP } from '@wubl/engine';
import { formatParam, paramFromUnit, unitFromParam, type Hello, type ParamSpec } from '@wubl/protocol';
import type { SliceMode } from '../audio-clips.ts';
import { applyPreset, currentPreset, listPresets } from '../presets.ts';
import type { Store } from '../state.svelte.ts';
import { CC, P3, type PushFrame, type PushModel } from './protocol.ts';
import { GRIDS, LENGTHS, NoteGrid, SCALES_LIST } from './surface-notes.ts';

export interface ModuleChoice { id: string; title: string; role: 'instrument' | 'effect' }
type Mode = 'mix' | 'device' | 'scale' | 'clip' | 'slice' | 'browse' | 'add' | 'scene';
interface Knob {
  name: string;
  value: string;
  position: number | null;
  turn?(delta: number, fine: boolean): void;
  reset?(): void;
  lane?: { track: number; device: string; param: string; value: number };
}
type Action = { label: string; live?: boolean; selected?: boolean; press(mute: boolean): void };
type Panel = { title: string; knobs: (Knob | undefined)[]; buttons: (Action | undefined)[] };
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const db = (v: number) => v <= -70 ? '-inf' : v.toFixed(1) + 'dB';
const launch = [TICKS_PER_STEP, PPQ, TICKS_PER_BAR, TICKS_PER_BAR * 2, TICKS_PER_BAR * 4];
const cuts: SliceMode[] = ['transients', 4, 8, 16, '1/4', '1/8', '1/16', 'off'];
const filled = <T>(f: (i: number) => T): T[] => Array.from({ length: 8 }, (_, i) => f(i));

/** Keep a complete device bank in the same order as PARAMS, including unpaged controls. */
function ordered(hello: Hello | null): ParamSpec[] {
  if (!hello) return [];
  const remaining = new Map(hello.params.map(p => [p.id, p]));
  const specs: ParamSpec[] = [];
  for (const page of hello.pages) for (const id of page.params) {
    const spec = remaining.get(id);
    if (spec) { specs.push(spec); remaining.delete(id); }
  }
  return [...specs, ...remaining.values()];
}

function choice(name: string, labels: readonly string[], index: number, set: (i: number) => void): Knob {
  return {
    name, value: labels[index] ?? '-', position: index / Math.max(1, labels.length - 1),
    turn: delta => set(clamp(index + delta, 0, labels.length - 1)),
  };
}

/** Every displayed name/value and every encoder turn comes from the same binding. */
export class PushControls {
  mode: Mode = 'mix';
  private mix = 0;
  private deviceId?: string;
  private bank = 0;
  private browser: Action[] = [];
  private target = '';
  private cursor = 0;
  private get browserPage(): number { return Math.floor(this.cursor / 8); }
  private swing = false;
  private trackVolume = false;
  private touched: number | null = null;
  private sample?: { key: string; snap: boolean };
  private slicing = false;

  constructor(private store: Store, private notes: NoteGrid, private catalog: readonly ModuleChoice[], private model: PushModel) {}

  showCentre(view: 'groove' | 'timeline' | 'mix'): void {
    const s = this.store;
    if (s.layout.centre.view !== view || s.layout.bottom.max) {
      s.setLayout(l => ({ ...l, centre: { view }, bottom: { ...l.bottom, max: false } }));
    }
    s.focus = 'centre';
  }

  private get mixes(): string[] { return ['Volume', 'Pan', ...returnsOf(this.store.project).map(b => `Send ${b.name}`)]; }
  private get browsing(): boolean { return this.mode === 'add' || this.mode === 'browse'; }
  private get browserTarget(): string {
    const s = this.store;
    return JSON.stringify([s.projectEpoch, s.bus ?? s.selectedTrack.id, s.selectedDevice?.id, s.selectedDevice?.kind,
      s.chainView().instrument?.id, !!s.selectedTrack.frozen]);
  }

  sync(): void {
    if (this.browsing && this.target !== this.browserTarget) this.closeBrowser();
    if (this.sample && (this.mode !== 'slice' || this.sample.key !== this.sampleKey)) this.sample = undefined;
    if (this.mix >= this.mixes.length) this.mix = 0;
    const id = this.store.selectedDevice?.id;
    if (id !== this.deviceId) { this.deviceId = id; this.bank = 0; }
  }

  private mixPanel(start: number, shift: boolean): Panel {
    const s = this.store, mixes = this.mixes, mode = this.mix, name = mixes[mode]!;
    const param = mode === 0 ? 'volume' : mode === 1 ? 'pan' : sendParam(returnsOf(s.project)[mode - 2]!.id);
    const knobs = filled(i => {
      const track = start + i;
      const t = s.project.tracks[track];
      if (!t) return;
      const pan = mode === 1;
      const v = pan ? t.pan : mode === 0 ? Math.max(-70, t.volume) : t.sends?.[mode - 2]?.db ?? -70;
      const value = pan ? v === 0 ? 'C' : `${v < 0 ? 'L' : 'R'}${Math.round(Math.abs(v) * 50)}` : db(v);
      const set = (x: number) => {
        const key = `push:${t.id}:${mode}`;
        if (mode < 2) s.setMix(track, pan ? { pan: x } : { volume: x }, key);
        else s.setSend(track, mode - 2, { db: x }, key);
      };
      return {
        name, value, position: pan ? (v + 1) / 2 : (v + 70) / 76,
        lane: { track, device: mixDevice(t.id), param, value: v },
        turn: (d: number, fine: boolean) => set(v + d * (pan ? fine ? 0.01 : 0.02 : fine ? 0.1 : 0.5)),
        reset: () => set(mode < 2 ? 0 : -70),
      };
    });
    const buttons = mixes.map((label, i) => ({ label, selected: mode === i, press: () => { this.mix = i; } }));
    // As in Device, Shift exposes the full row when all eight slots are occupied.
    return { title: name.toUpperCase(), knobs, buttons: shift && buttons.length > 8 ? buttons.slice(2) : buttons };
  }

  private devicePanel(shift: boolean): Panel {
    const s = this.store, ref = s.selectedDevice, hello = s.hello(ref);
    const specs = ordered(hello);
    const count = Math.max(1, Math.ceil(specs.length / 8));
    this.bank = Math.min(this.bank, count - 1);
    const knobs = specs.slice(this.bank * 8, this.bank * 8 + 8).map(spec => {
      if (!ref) return;
      const v = s.paramValue(ref, spec), position = unitFromParam(spec, v);
      return {
        name: spec.name, value: formatParam(spec, v), position, reset: () => s.resetParam(ref, spec),
        lane: s.bus === null && !s.selectedTrack.frozen ? { track: s.track, device: ref.id, param: spec.id, value: v } : undefined,
        turn: (delta: number, fine: boolean) => {
          const u = position + delta / (fine ? 1280 : 128);
          let next = spec.options ? clamp(v + delta, 0, spec.options.length - 1) : paramFromUnit(spec, u);
          // Discrete parameters with a coarse step must move even on a single detent.
          if (next === v && spec.step) next = clamp(v + delta * spec.step, spec.min, spec.max);
          if (next !== v) s.setParam(ref.id, spec.id, next);
        },
      };
    });
    const chain = s.chainView();
    const slots = [chain.instrument, ...chain.effects];
    const buttons = filled(i => {
      // A full track has an instrument and eight effects. Shift exposes all eight effects.
      const slot = i + (chain.bus || !chain.instrument || (shift && slots.length > 8) ? 1 : 0);
      const d = slots[slot];
      if (!d) return;
      return {
        label: `${s.hello(d)?.name ?? d.kind}${d.bypass ? ' (off)' : ''}`, selected: slot === s.deviceSlot,
        press: (mute: boolean) => mute ? s.toggleBypass(d.id) : s.selectModule(slot),
      };
    });
    const title = `DEVICE ${hello?.name ?? ref?.kind ?? '-'} ${this.bank + 1}/${count}${ref?.bypass ? ' BYP' : ''}`;
    return { title, knobs, buttons };
  }

  private playPanel(shift: boolean): Panel {
    const s = this.store, n = this.notes;
    const scale = this.mode === 'scale';
    const index = launch.indexOf(s.project.launchQuantum);
    const knobs: (Knob | undefined)[] = [
      scale ? choice('Root', 'C C# D D# E F F# G G# A A# B'.split(' '), n.root, i => { n.root = i; })
        : choice('New bars', LENGTHS.map(String), LENGTHS.indexOf(n.bars), i => { n.bars = LENGTHS[i]!; }),
      scale ? choice('Scale', SCALES_LIST.map(x => x.replaceAll('_', ' ')), n.scale, i => { n.scale = i; })
        : s.selectedClip && !s.selectedClip.audio ? { name: 'Pitch', value: '+/- st', position: null, turn: d => s.transpose(d) } : undefined,
      choice('Octave', Array.from({ length: 9 }, (_, i) => String(i)), s.octave, i => s.setOctave(i)),
      { name: 'Velocity', value: `${Math.round(s.velocity * 127)}`, position: s.velocity, turn: d => s.setVelocity(s.velocity + d / 100) },
      choice('Grid', GRIDS.map(g => g[0]), n.resolution, i => n.setGrid(i)),
      choice('Launch', ['1/16', '1/4', '1 bar', '2 bars', '4 bars'], index, i => s.setLaunchQuantum(launch[i]!)),
      { name: 'Swing', value: `${Math.round(s.project.swing * 100)}%`, position: s.project.swing, turn: d => s.setSwing(s.project.swing + d / 100) },
      { name: 'Cue', value: s.meter.position(s.cue), position: null, turn: (d, fine) =>
        s.setCue(fine ? s.cue + d * meterBeat(s.meter.meter(s.cue)) : s.meter.tick(s.meter.bar(s.cue) + d)) },
    ];
    if (this.mode === 'slice') return this.slicePanel(knobs, shift);
    const shortcuts = ['major', 'minor', 'dorian', 'phrygian', 'mixolydian', 'minor_pentatonic', 'blues', 'chromatic'];
    const buttons = scale ? shortcuts.map(key => ({
      label: key.replaceAll('_', ' '), selected: SCALES_LIST[n.scale] === key, press: () => { n.scale = SCALES_LIST.indexOf(key); },
    })) : this.clipActions(shift);
    return { title: scale ? 'SCALE' : 'CLIP', knobs, buttons };
  }

  /** A slice command replaces notes. A selection change must never retarget it,
   * even if the new slot also contains a sample. */
  private get sampleKey(): string | undefined {
    const s = this.store, t = s.selectedTrack, c = s.selectedClip;
    if (s.bus !== null || t.frozen || t.group || s.selectedRegion?.clip || !c?.audio || t.slots[s.scene] !== c) return;
    return JSON.stringify([s.projectEpoch, s.track, t.id, s.scene, c.id, c.audio.sample]);
  }

  private showSample(view: 'steps' | 'wave'): void {
    this.store.setLayout(l => ({ ...l, bottom: { ...l.bottom, view, open: true } }));
    this.store.focus = 'bottom';
  }

  openSlice(): boolean {
    const key = this.sampleKey;
    if (this.slicing) { this.store.flash('Slicing in progress'); return false; }
    if (!key) { this.store.flash('Select an unfrozen audio clip in Groove to slice'); return false; }
    this.closeBrowser();
    this.sample = { key, snap: false };
    this.mode = 'slice';
    this.showSample('wave');
    return true;
  }

  closeSlice(): void {
    this.sample = undefined;
    if (this.mode === 'slice') this.mode = 'mix';
  }

  private slicePanel(knobs: Panel['knobs'], shift: boolean): Panel {
    const s = this.store, clip = s.selectedClip, a = clip?.audio, sample = this.sample;
    // Keep a stale page inert. Falling through to Clip could place a region.
    if (!sample || !a) return { title: 'SLICE RESELECT', knobs: [], buttons: [] };
    if (this.slicing) return { title: 'SLICE WAIT', knobs: [], buttons: [] };
    const gain = (v: number) => {
      const value = Math.round(clamp(v, -70, 24) * 10) / 10;
      if (value !== a.gain) s.setAudio(s.track, s.scene, { gain: value }, `push:gain:${clip.id}`);
    };
    knobs[0] = {
      name: 'Gain', value: db(a.gain), position: (a.gain + 70) / 94,
      turn: (d, fine) => gain(a.gain + d * (fine ? 0.1 : 0.5)), reset: () => gain(0),
    };
    knobs[1] = choice('Reverse', ['Off', 'On'], Number(!!a.reverse), i => {
      if (!!a.reverse !== !!i) s.setAudio(s.track, s.scene, { reverse: !!i });
    });
    knobs[2] = choice('Snap', ['Off', 'Zero'], Number(sample.snap), i => { sample.snap = !!i; });
    const count = a.slices?.length ?? 0;
    const buttons = cuts.map(mode => ({
      label: typeof mode === 'number' ? `${mode} cuts` : mode === 'transients' ? 'Transients' : mode === 'off' ? 'Off' : mode,
      selected: mode === 'off' ? !count : mode === count,
      press: () => {
        if (!shift) { s.flash('Hold Shift to slice and replace the clip notes'); return; }
        if (mode !== 'off' || count) void this.slice(mode);
      },
    }));
    return { title: `SLICE ${count || 'OFF'}${shift ? '' : ' +Shift'}`, knobs, buttons };
  }

  private async slice(mode: SliceMode): Promise<void> {
    const s = this.store, target = this.sample;
    if (this.slicing || !target || target.key !== this.sampleKey) return;
    const current = () => this.mode === 'slice' && target === this.sample && target.key === this.sampleKey;
    this.slicing = true;
    try {
      this.notes.silence();
      const result = await s.sliceClip(s.track, s.scene, mode, target.snap && mode !== 'off');
      if (!current()) return;
      if (!result.ok) { s.flash(result.reason); return; }
      this.showSample(result.slices > 1 ? 'steps' : 'wave');
      s.flash(result.slices > 1 ? `${result.slices} slices` : 'Slices off');
    } catch (error) {
      if (current()) s.flash(error instanceof Error ? error.message : 'Could not slice the sample');
    } finally {
      this.slicing = false;
    }
  }

  private clipActions(shift: boolean): (Action | undefined)[] {
    const s = this.store;
    const midi = !!s.selectedClip && !s.selectedClip.audio;
    const timeline = () => this.showCentre('timeline');
    // Placing regions can replace existing material. Require an explicit chord.
    const place = (scene: boolean): Action => s.selectedRegion?.clip ? {
      label: 'Pick slot', press: () => s.flash('Select a Groove pad before placing a clip or scene'),
    } : ({
      label: (shift ? '' : 'Shift ') + (scene ? 'Place row' : 'Place clip'),
      press: () => {
        if (!shift) { s.flash('Hold Shift to place at the cue'); return; }
        const placed = scene ? s.placeScene(s.scene, s.cue) : s.placeClip(s.track, s.scene, s.cue);
        if (placed) timeline();
      },
    });
    return [
      midi ? { label: 'Legato', press: () => s.legato() } : undefined,
      midi ? { label: 'Octave -', press: () => s.transpose(-12) } : undefined,
      midi ? { label: 'Octave +', press: () => s.transpose(12) } : undefined,
      { label: 'Loop', selected: s.project.arrangement?.loop.on, press: () => { s.toggleLoop(); timeline(); } },
      { label: 'Back', live: true, press: () => { s.backToTimeline(); timeline(); } },
      s.grooveOnly ? { label: '+ Song', live: true, press: () => s.joinSong() } : undefined,
      s.selectedTrack.slots[s.scene] ? place(false) : undefined, place(true),
    ];
  }

  private openBrowser(add: boolean): void {
    const s = this.store, ref = s.selectedDevice;
    this.closeBrowser();
    if (add) {
      const chain = s.chainView();
      const role = chain.bus || chain.instrument || s.selectedTrack.group ? 'effect' : 'instrument';
      const loaded = s.loaded.map(m => ({ id: m.address, role: m.role, title: m.title }));
      this.browser = [...this.catalog, ...loaded].filter(d => d.role === role).map(d => ({
        label: d.title,
        press: () => s.addModuleAt(d.id, { track: s.chain, slot: 0 }),
      }));
    } else if (ref && s.bus === null && !s.selectedTrack.frozen) {
      const h = s.hello(ref);
      if (h) {
        const current = currentPreset(ref, h.params, h.presets);
        this.browser = listPresets(ref.kind, h.params, h.presets).map(p => ({
          label: p.name, selected: current === p.name, press: () => applyPreset(s, ref, h.params, p),
        }));
      }
    }
    if (!this.browser.length) { s.flash(add ? 'No modules available' : 'Select a track module to browse presets'); return; }
    this.target = this.browserTarget;
    this.cursor = 0;
    this.mode = add ? 'add' : 'browse';
  }

  closeBrowser(): void {
    if (this.browsing) this.mode = 'device';
    this.browser = [];
  }

  private panel(start: number, shift: boolean): Panel {
    if (this.mode === 'mix') return this.mixPanel(start, shift);
    if (this.mode === 'scene') {
      const s = this.store;
      const buttons = filled(i => {
        const t = s.project.tracks[start + i], clip = t?.slots[s.scene];
        if (!clip || t?.group) return;
        return { label: clip.name, live: true, selected: s.playing && s.tracks[start + i]?.slot === s.scene,
          press: () => s.launch(start + i, s.scene) };
      });
      const title = 'SCENE ' + (s.scene + 1) + ' ' + (s.project.scenes[s.scene]?.name ?? '');
      return { title, knobs: this.mixPanel(start, shift).knobs, buttons };
    }
    if (this.mode === 'device') return this.devicePanel(shift);
    if (!this.browsing) return this.playPanel(shift);
    const buttons = this.browser.slice(this.browserPage * 8, this.browserPage * 8 + 8);
    const label = this.mode === 'add' ? 'ADD DEVICE' : 'PRESETS';
    const title = `${label} ${this.browserPage + 1}/${Math.ceil(this.browser.length / 8)}`;
    const knobs = buttons.map((b, i) => ({ name: this.model === 'push3' && i === this.cursor % 8 ? '▶ LOAD' : `Load ${i + 1}`, value: b.label, position: null }));
    return { title, knobs, buttons };
  }

  choose(cc: number, shift: boolean): void {
    const s = this.store, dir = shift ? -1 : 1;
    if (cc === CC.browse || cc === CC.addDevice) {
      if (this.mode === (cc === CC.browse ? 'browse' : 'add')) this.closeBrowser();
      else this.openBrowser(cc === CC.addDevice);
      return;
    }
    this.closeBrowser();
    if (cc === P3.sessionScreen) {
      this.mode = 'scene';
      this.mix = 0;
      this.showCentre('groove');
    } else if (cc === CC.device) {
      if (this.mode === 'device') this.changeBank(dir);
      this.mode = 'device';
      if (!s.selectedDevice && s.chainView().effects.length) s.selectModule(1);
      s.setLayout(l => ({ ...l, right: { open: true, view: 'params' } }));
    } else if (cc === CC.clip) {
      this.mode = 'clip';
      s.openEditor();
    } else if (cc === CC.scale) {
      this.mode = this.mode === 'scale' ? 'mix' : 'scale';
    } else {
      const count = this.mixes.length;
      if (cc === CC.volume) this.mix = 0;
      else if (cc === CC.panSend) this.mix = this.mode !== 'mix' || !this.mix ? 1 : 1 + (this.mix - 1 + dir + count - 1) % (count - 1);
      else this.mix = this.mode === 'mix' ? (this.mix + dir + count) % count : 0;
      this.mode = 'mix';
      this.showCentre('mix');
    }
  }

  private changeBank(dir: number): void {
    const count = Math.max(1, Math.ceil(ordered(this.store.hello(this.store.selectedDevice)).length / 8));
    this.bank = (this.bank + dir + count) % count;
  }

  page(dir: number, shift: boolean): boolean {
    if (this.browsing) {
      const page = clamp(this.browserPage + dir, 0, Math.ceil(this.browser.length / 8) - 1);
      this.cursor = Math.min(page * 8 + this.cursor % 8, this.browser.length - 1);
    } else if (this.mode === 'device' && shift) this.changeBank(dir);
    else return false;
    return true;
  }

  upper(slot: number, shift: boolean, mute: boolean, start: number): void {
    if (this.mode === 'slice' && (!this.sample || this.slicing)) {
      this.store.flash(this.slicing ? 'Slicing in progress' : 'Reopen Slice on the selected audio clip');
      return;
    }
    const action = this.panel(start, shift).buttons[slot];
    if (!action || (action.live && this.store.renderBlocks())) return;
    action.press(mute);
    this.closeBrowser();
  }

  /** The jog wheel previews a choice without applying it. A press commits. */
  jog(delta: number, sideways = false): void {
    const s = this.store;
    if (this.browsing && sideways) this.page(delta, false);
    else if (this.browsing) this.cursor = clamp(this.cursor + delta, 0, this.browser.length - 1);
    else if (sideways) s.select({ track: s.track + delta });
    else s.select({ scene: s.scene + delta });
  }

  confirm(): boolean {
    if (!this.browsing) return false;
    this.browser[this.cursor]?.press(false);
    this.closeBrowser();
    return true;
  }

  toggleEncoder(cc: number): void {
    if (cc === P3.tempoPress) this.swing = !this.swing;
    else this.trackVolume = !this.trackVolume;
  }

  turn(cc: number, delta: number, shift: boolean, start: number): void {
    const s = this.store;
    if (cc === P3.jog) this.jog(delta, shift);
    else if (cc === CC.tempo && this.swing) s.setSwing(s.project.swing + delta * 0.01);
    else if (cc === CC.tempo) s.setBpm(s.project.bpm + delta * (shift ? 0.1 : 1));
    else if (cc === CC.swing) s.setSwing(s.project.swing + delta * 0.01);
    else if (cc === CC.masterEncoder && this.trackVolume) s.setMix(s.track,
      { volume: Math.max(-70, s.selectedTrack.volume) + delta * (shift ? 0.1 : 0.5) }, 'push:' + s.selectedTrack.id + ':0');
    else if (cc === CC.masterEncoder) s.setMaster((s.project.masterVolume ?? 0) + delta * (shift ? 0.1 : 0.5));
    else this.panel(start, shift).knobs[cc - CC.encoder]?.turn?.(delta, shift);
  }

  touch(note: number, down: boolean, reset: boolean, start: number): void {
    if (note > 10 && !(this.model === 'push3' && note === 11)) return;
    this.touched = down ? note : this.touched === note ? null : this.touched;
    if (down && reset) this.panel(start, false).knobs[note]?.reset?.();
  }

  /** A touch alone reveals a lane. Only Shift + Automate + touch creates a
   * point, at the cue and in the same native units as the TIMELINE editor. */
  automate(index: number, start: number, write: boolean): void {
    const lane = this.panel(start, false).knobs[index]?.lane;
    const s = this.store;
    if (!lane) { s.flash('Choose a track parameter or mixer encoder'); return; }
    const { track, device, param, value } = lane;
    this.showCentre('timeline');
    s.showAutomation(track, true, { device, param });
    if (write) s.addAutoPoint(device, param, { tick: s.cue, value });
  }

  release(): void { this.touched = null; this.closeBrowser(); this.closeSlice(); }

  private drawBank(frame: PushFrame, panel: Panel, stateButtons: boolean): void {
    for (let i = 0; i < 8; i++) {
      const k = panel.knobs[i], action = panel.buttons[i];
      if (k) {
        frame.encoderLabels[i] = k.name;
        frame.encoderValues[i] = k.value;
        frame.encoderPositions[i] = k.position === null ? null : clamp(k.position, 0, 1);
      }
      if (!stateButtons && action) {
        if (action.live) frame.liveButtons.push(CC.upper + i);
        frame.buttonLabels[CC.upper + i] = action.label;
        frame.buttons[CC.upper + i] = action.selected ? 'white' : 'cyan';
      }
    }
  }

  draw(frame: PushFrame, start: number, shift: boolean, stateButtons: boolean): string {
    const panel = this.panel(start, shift);
    this.drawBank(frame, panel, stateButtons);
    const b = frame.buttons;
    b[CC.mix] = this.mode === 'mix' ? 'white' : 'dim';
    b[CC.volume] = this.mode === 'mix' && this.mix === 0 ? 'white' : 'dim';
    b[CC.panSend] = this.mode === 'mix' && this.mix > 0 ? 'white' : 'dim';
    b[CC.device] = this.mode === 'device' ? 'white' : 'dim';
    b[CC.scale] = this.mode === 'scale' ? 'white' : 'dim';
    b[CC.clip] = this.mode === 'clip' || this.mode === 'slice' ? 'white' : 'dim';
    b[CC.convert] = this.mode === 'slice' && this.sample ? 'white' : 'dim';
    b[CC.browse] = this.mode === 'browse' ? 'white' : 'dim';
    b[CC.addDevice] = this.mode === 'add' ? 'white' : 'dim';
    b[CC.master] = this.store.bus === MASTER_CHAIN ? 'white' : 'dim';
    if (this.model === 'push3') {
      const s = this.store;
      const index = this.browsing ? this.cursor : s.scene;
      const count = this.browsing ? this.browser.length : s.project.scenes.length;
      frame.jog = {
        label: this.browsing ? this.browser[index]!.label : 'Scene ' + (index + 1),
        position: index / Math.max(1, count - 1), browsing: this.browsing,
      };
      b[P3.add] = b[CC.addDevice]!;
      b[P3.swap] = b[CC.browse]!;
      b[P3.sessionScreen] = this.mode === 'scene' ? 'white' : 'dim';
      b[P3.tempoPress] = this.swing ? 'white' : 'dim';
      b[P3.volumePress] = this.trackVolume ? 'white' : 'dim';
      if (this.browsing) b[CC.upper + this.cursor % 8] = 'amber';
      if (this.touched === 11) return (this.browsing ? 'LOAD ' : 'LAUNCH ') + frame.jog.label;
      if (this.touched === 10 && this.swing) return 'SWING ' + Math.round(s.project.swing * 100) + '%';
      if (this.touched === 8 && this.trackVolume) return s.selectedTrack.name + ' ' + db(s.selectedTrack.volume);
    }
    if (this.touched === 8) return `MASTER ${db(this.store.project.masterVolume ?? 0)}`;
    if (this.touched === 9) return `SWING ${Math.round(this.store.project.swing * 100)}%`;
    if (this.touched === 10) return `TEMPO ${this.store.project.bpm}`;
    const touched = this.touched !== null && panel.knobs[this.touched];
    return touched ? `${touched.name} ${touched.value}` : panel.title;
  }
}
