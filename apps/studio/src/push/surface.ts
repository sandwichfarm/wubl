import { clipBars, MASTER_CHAIN, MAX_CLIP_BARS } from '@wubl/engine';
import type { Store } from '../state.svelte.ts';
import { blankFrame, CC, decodePush, P3, sceneCC, type PushEvent, type PushFrame, type PushModel } from './protocol.ts';
import { PushControls, type ModuleChoice } from './surface-controls.ts';
import { LENGTHS, NoteGrid } from './surface-notes.ts';
import { SessionGrid } from './surface-session.ts';
import { MidiCapture } from './capture.ts';

const stateKeys: number[] = [CC.mute, CC.solo, CC.stop];
const pages: number[] = [CC.volume, CC.panSend, CC.mix, CC.device, CC.clip, CC.browse, CC.addDevice, CC.scale];
export type PushCommand = 'projects' | 'save' | 'settings' | 'learn' | 'panel';

/** Two eight-character fields per physical 17-character block on Push 1. */
function lcdRow(values: string[]): string {
  return values.map((v, i) => v.slice(0, 7).padEnd(i % 2 ? 9 : 8)).join('');
}

/** One surface per connection, including the virtual controller. All edits pass
 * through Store so audio, history, persistence and the on-screen controls agree. */
export class PushSurface {
  private keys = new Set<number>();
  // Physical members 1–15, on-screen members 17–31 and ordinary pad notes
  // 36–99 occupy disjoint keys. Two players can use the same MIDI channel.
  private pads = new Map<number, number>();
  private initialSlide = new Map<number, number>();
  private touches = new Set<number>();
  /** Don't also perform the tap action when a modifier is released after a chord. */
  private used = new Set<number>();
  /** Keyboard Shift on a virtual press can be released before the pointer. */
  private shifted = new Set<number>();
  private session = true;
  private state: number = CC.stop;
  private locked = false;
  private epoch: number;
  private grid: SessionGrid;
  private notes: NoteGrid;
  private controls: PushControls;

  constructor(private store: Store, private model: PushModel, catalog: readonly ModuleChoice[] = [],
    private command?: (action: PushCommand) => void) {
    this.epoch = store.projectEpoch;
    this.grid = new SessionGrid(store);
    this.notes = new NoteGrid(store, model === 'push3' ? new MidiCapture() : undefined);
    this.controls = new PushControls(store, this.notes, catalog, model);
  }

  private get shift(): boolean { return this.keys.has(CC.shift); }
  private get newClip(): number { return this.model === 'push3' ? P3.new : CC.new; }
  private get overview(): boolean { return this.session && this.keys.has(this.model === 'push1' ? CC.shift : CC.layout); }
  private get stateButtons(): boolean { return this.model === 'push1' && this.controls.mode === 'mix'; }

  private sync(): void {
    if (this.store.projectEpoch !== this.epoch) {
      this.release();
      this.epoch = this.store.projectEpoch;
      this.grid = new SessionGrid(this.store);
    }
    this.grid.sync();
    this.notes.sync();
    this.controls.sync();
  }

  /** A lost connection, mode switch or window blur must never leave a note, pedal
   * or pending tap behind. This is safe to call again after the real releases. */
  release(): void {
    this.keys.clear();
    this.pads.clear();
    this.initialSlide.clear();
    this.touches.clear();
    this.used.clear();
    this.shifted.clear();
    this.locked = false;
    this.notes.setRepeat(false);
    this.notes.silence();
    this.notes.sustain(false);
    this.controls.release();
  }

  /** Cancel a virtual modifier without committing its pending tap action. */
  cancelButton(cc: number): void {
    this.used.delete(cc);
    this.shifted.delete(cc);
    if (!this.keys.delete(cc)) return;
    if (cc === CC.sustain || cc === CC.repeat) this.lift(cc);
  }

  handle(data: ArrayLike<number>, source: 'midi' | 'panel' = 'midi'): boolean {
    const e = decodePush(data, this.model);
    if (!e) return false;
    this.sync();
    const offset = source === 'panel' ? 16 : 0;
    switch (e.type) {
      case 'pad': this.pad(e, e.channel ? offset + e.channel : e.note); break;
      case 'expression': {
        const key = offset + e.channel;
        const note = this.pads.get(key);
        if (note !== undefined) this.notes.expression(note, e.axis, e.value);
        // Push 3 can send channel pressure zero and initial Y before Note On.
        else if (e.axis === 'slide') this.initialSlide.set(key, e.value);
        else if (e.axis === 'pressure' && !e.value) this.initialSlide.delete(key);
        break;
      }
      case 'button': this.button(e.cc, e.down); break;
      case 'encoder': this.controls.turn(e.cc, e.delta, this.shift, this.grid.left); break;
      case 'touch': {
        if (e.down && this.touches.has(e.note)) break;
        if (e.down) this.touches.add(e.note);
        else this.touches.delete(e.note);
        const automate = this.keys.has(CC.automate);
        if (e.down && e.note < 8 && automate) {
          this.used.add(CC.automate);
          this.controls.automate(e.note, this.grid.left, this.shift);
        }
        this.controls.touch(e.note, e.down, !automate && this.keys.has(CC.delete), this.grid.left);
        break;
      }
      case 'pressure': this.notes.pressure(e.note, e.value); break;
      case 'strip':
        // Push sends a return-to-centre message when the finger leaves the strip.
        if (this.shift && e.value !== 8192) this.store.setVelocity(e.value / 16320);
        break;
    }
    return true;
  }

  private button(cc: number, down: boolean): void {
    if (!down) {
      if (this.keys.delete(cc)) this.lift(cc);
      return;
    }
    if (this.keys.has(cc)) return;
    if (this.shift) this.shifted.add(cc);
    this.keys.add(cc);
    // These act on release. Consume a blocked press even if the render finishes before key-up.
    if ((cc === CC.record || cc === CC.stop) && this.store.renderBlocks()) this.used.add(cc);
    else this.press(cc);
  }

  private pad(e: Extract<PushEvent, { type: 'pad' }>, key: number): void {
    const held = this.pads.get(key);
    if (!e.velocity && held !== e.note) return; // late release on a reassigned member
    if (e.velocity && held === e.note) return;
    if (held !== undefined) {
      this.pads.delete(key);
      if (![...this.pads.values()].includes(held)) this.notes.lift(held);
    }
    if (!e.velocity) return;
    const alreadyDown = [...this.pads.values()].includes(e.note);
    this.pads.set(key, e.note);
    const slide = this.initialSlide.get(key);
    this.initialSlide.delete(key);
    if (alreadyDown || this.ignoreClipChord()) return;
    if (this.overview) this.grid.jump(e.x, e.y);
    else if (this.session) this.sessionPad(this.grid.left + e.x, this.grid.top + e.y);
    else {
      this.notes.press(e.x, e.y, e.velocity, { select: this.keys.has(CC.select), shift: this.shift, remove: this.keys.has(CC.delete) }, !!e.channel);
      if (slide !== undefined) this.notes.expression(e.note, 'slide', slide);
    }
  }

  /** New and Duplicate target Session slots. A Note-mode chord must neither
   * edit the step/grid on press nor fire a clip operation on release. */
  private ignoreClipChord(): boolean {
    if (this.session || !(this.keys.has(this.newClip) || this.keys.has(CC.duplicate))) return false;
    for (const key of [this.newClip, CC.duplicate]) if (this.keys.has(key)) this.used.add(key);
    this.store.flash('Use Session to create or duplicate clips with pads');
    return true;
  }

  private sessionPad(track: number, scene: number): void {
    const s = this.store, t = s.project.tracks[track];
    // Invalid targets must still consume a pending tap.
    for (const key of [CC.duplicate, this.newClip, CC.stop]) if (this.keys.has(key)) this.used.add(key);
    if (!t || t.group) return;
    s.select({ track, scene });
    if (this.keys.has(CC.select)) return;
    if (this.keys.has(CC.delete)) s.deleteClip(track, scene);
    else if (this.keys.has(CC.duplicate)) s.duplicateClip(track, scene);
    else if (this.keys.has(this.newClip)) {
      if (!t.slots[scene]) s.createClip(track, scene, this.notes.bars);
    } else if (this.keys.has(CC.stop)) s.stopTrack(track);
    else s.launch(track, scene);
  }

  private scene(row: number): void {
    if (!this.session) { this.notes.setGrid(row); return; }
    const s = this.store, scene = this.grid.top + row;
    s.select({ scene });
    if (this.keys.has(CC.select)) return;
    if (this.keys.has(CC.duplicate)) {
      this.used.add(CC.duplicate);
      s.duplicateScene(scene);
    } else if (this.keys.has(CC.delete)) s.deleteScene(scene);
    else if (s.project.tracks.some(t => t.slots[scene])) s.launchScene(scene);
  }

  private trackAction(track: number, action: number): void {
    const s = this.store, t = s.project.tracks[track];
    if (!t) return;
    if (action === CC.mute) s.setMix(track, { mute: !t.mute });
    else if (action === CC.solo) s.setMix(track, { solo: !t.solo });
    else if (action === CC.stop) s.stopTrack(track);
    else if (action === CC.record) { if (s.armed === track || (!t.group && !t.frozen)) s.toggleArm(track); }
    else s.select({ track });
  }

  private enter(session: boolean): void {
    this.controls.closeBrowser();
    this.notes.silence();
    if (session) {
      this.controls.closeSlice();
      this.controls.showCentre('groove');
    }
    this.session = session;
  }

  private pressThird(cc: number): boolean {
    const s = this.store;
    switch (cc) {
      case P3.tempoPress: case P3.volumePress: this.controls.toggleEncoder(cc); break;
      case P3.jogLeft: case P3.jogRight: this.controls.jog(cc === P3.jogLeft ? -1 : 1, true); break;
      case P3.jogPress:
        if (!this.controls.confirm() && s.project.tracks.some(t => t.slots[s.scene])) s.launchScene(s.scene);
        break;
      case P3.center:
        if (!this.controls.confirm() && s.selectedTrack.slots[s.scene] && !s.selectedTrack.group) s.launch(s.track, s.scene);
        break;
      case P3.add:
        if (this.shift) s.addTrack();
        else this.controls.choose(CC.addDevice, false);
        break;
      case P3.swap: this.controls.choose(CC.browse, false); break;
      case P3.sessionScreen: this.controls.choose(cc, this.shift); break;
      case P3.capture: this.createClip(true); break;
      case P3.sets: this.command?.('projects'); break;
      case P3.save: this.command?.('save'); break;
      case P3.learn: this.command?.('learn'); break;
      case CC.setup: this.command?.('settings'); break;
      case CC.user: this.command?.('panel'); break;
      case P3.lock:
        this.locked = !this.locked;
        break;
      default:
        if (!this.locked || !stateKeys.includes(cc)) return false;
        this.state = cc;
        this.used.add(cc);
    }
    return true;
  }

  private press(cc: number): void {
    const s = this.store, shift = this.shift;
    if (this.model === 'push3' && this.pressThird(cc)) return;
    if (cc >= CC.track && cc < CC.track + 8) {
      const action = [CC.record, ...stateKeys].find(key => this.keys.has(key));
      if (action !== undefined) this.used.add(action);
      this.trackAction(this.grid.left + cc - CC.track, action ?? (this.locked ? this.state : CC.track));
    } else if (cc >= CC.upper && cc < CC.upper + 8) {
      if (this.ignoreClipChord()) return;
      const slot = cc - CC.upper;
      const held = stateKeys.find(key => this.keys.has(key));
      if (held !== undefined) this.used.add(held);
      if (this.stateButtons) this.trackAction(this.grid.left + slot, held ?? this.state);
      else if (held === undefined || (held === CC.mute && this.controls.mode === 'device'))
        this.controls.upper(slot, shift, held === CC.mute, this.grid.left);
    } else if (cc >= sceneCC(7) && cc <= sceneCC(0)) {
      if (!this.ignoreClipChord()) this.scene(sceneCC(0) - cc);
    } else if ((cc === CC.convert && this.model !== 'push1') || (cc === CC.clip && shift && s.selectedClip?.audio)) {
      if (this.controls.openSlice()) this.enter(false);
    } else if (pages.includes(cc)) {
      if (cc === CC.scale) this.enter(false);
      this.controls.choose(cc, shift);
    } else switch (cc) {
      case CC.session: this.enter(true); break;
      case CC.note:
        if (shift && this.notes.drums) { this.enter(false); this.notes.toggleVelocities(); }
        else if (this.session) this.enter(false);
        else this.notes.toggleLayout();
        break;
      case CC.layout:
        if (this.session) this.used.add(cc); // overview is momentary
        break;
      case CC.play:
        if (shift && s.grooveOnly) s.joinSong();
        else s.togglePlay();
        break;
      case CC.tapTempo: s.tap(); break;
      case CC.metronome: s.setMetronome(!s.metronome); break;
      case CC.foot: s.setRecording(!s.rec); break;
      case CC.sustain: this.notes.sustain(true); break;
      case CC.repeat: this.notes.setRepeat(true); break;
      case CC.accent: this.notes.accent = !this.notes.accent; break;
      case CC.undo: if (shift) s.redo(); else s.undo(); break;
      case CC.addTrack: s.addTrack(); break;
      case CC.master: s.selectBus(s.bus === MASTER_CHAIN ? null : MASTER_CHAIN); break;
      case CC.quantize: if (s.selectedClip && !s.selectedClip.audio) s.quantise(this.notes.ticks); break;
      case CC.double: this.doubleLoop(); break;
      case CC.fixedLength: {
        const next = LENGTHS.indexOf(this.notes.bars) + (shift ? -1 : 1);
        this.notes.bars = LENGTHS[(next + LENGTHS.length) % LENGTHS.length]!;
        s.flash(`New MIDI clips use ${this.notes.bars} ${this.notes.bars === 1 ? 'bar' : 'bars'}`);
        break;
      }
      case CC.left: case CC.right: case CC.up: case CC.down: {
        const dx = Number(cc === CC.right) - Number(cc === CC.left);
        const dy = Number(cc === CC.down) - Number(cc === CC.up);
        if (this.session) this.grid.pan(dx * (shift ? 8 : 1), dy * (shift ? 8 : 1));
        else if (dx) s.select({ track: s.track + dx });
        else s.select({ scene: s.scene + dy });
        break;
      }
      case CC.pageLeft: case CC.pageRight: {
        const dir = cc === CC.pageLeft ? -1 : 1;
        if (this.controls.page(dir, shift)) break;
        if (!this.session && this.notes.steps) this.notes.turnPage(dir);
        else this.grid.pan(8 * dir, 0);
        break;
      }
      case CC.octaveUp: case CC.octaveDown: {
        const dir = cc === CC.octaveUp ? 1 : -1;
        if (this.session) this.grid.pan(0, -8 * dir);
        else this.notes.octave(dir);
        break;
      }
    }
  }

  private lift(cc: number): void {
    const shift = this.shifted.delete(cc);
    if (this.used.delete(cc)) return;
    const s = this.store;
    if (cc === CC.stop && shift) s.stopAll();
    else if (cc === CC.record && shift) this.trackAction(s.track, cc);
    else if (cc === CC.record) s.setRecording(!s.rec);
    else if (cc === CC.layout && !this.session) {
      if (shift && this.notes.drums) this.notes.toggleVelocities();
      else this.notes.toggleLayout();
    } else if (cc === CC.automate) {
      this.controls.showCentre('timeline');
      if (shift) s.showAllAutomation();
      else s.showAutomation(s.track);
    } else if (cc === CC.duplicate) {
      if (s.selectedRegion?.clip) s.flash('Select a Groove pad before duplicating a clip');
      else s.duplicateClip();
    }
    else if (cc === this.newClip) this.createClip(false);
    else if (cc === CC.repeat) this.notes.setRepeat(false);
    else if (cc === CC.sustain) this.notes.sustain(false);
    else if (stateKeys.includes(cc)) {
      if (this.model !== 'push1') this.trackAction(s.track, cc);
      else { this.state = cc; this.controls.closeBrowser(); this.controls.mode = 'mix'; }
    }
  }

  private createClip(capture: boolean): void {
    const s = this.store, slots = s.selectedTrack.slots;
    let scene = slots.findIndex((c, i) => !c && i >= s.scene);
    if (scene < 0) scene = slots.findIndex(c => !c);
    if (scene < 0) { s.flash('No empty clip slots'); return; }
    if (!capture) {
      s.select({ scene });
      s.createClip(s.track, scene, this.notes.bars);
      return;
    }
    if (s.take || s.rec || s.bus !== null || !s.selectedTrack.instrument || s.selectedTrack.group || s.selectedTrack.frozen || s.selectedClip?.audio) {
      s.flash('Capture needs a MIDI track with recording off');
      return;
    }
    const clip = this.notes.capture?.clip(s.project.bpm, this.notes.bars, this.notes.ticks);
    if (!clip) { s.flash('Play a phrase in Note mode first'); return; }
    s.select({ scene });
    s.setClip(s.track, scene, clip);
    this.notes.capture?.clear();
    s.flash('Captured ' + clip.notes.length + (clip.notes.length === 1 ? ' note' : ' notes') + ' in scene ' + (scene + 1));
  }

  private doubleLoop(): void {
    const s = this.store, c = s.selectedClip;
    if (!c || c.audio || c.torus) { s.flash('Select a MIDI clip to double'); return; }
    if (clipBars(c) * 2 > MAX_CLIP_BARS) { s.flash('Maximum clip length reached'); return; }
    const notes = [...c.notes, ...c.notes.map(n => ({ ...n, tick: c.lengthTicks + n.tick }))];
    s.setSelectedClip({ ...c, lengthTicks: c.lengthTicks * 2, notes });
  }

  /** A pad can launch a clip, edit it with a modifier, or write a step in Note mode. */
  private liveControls(frame: PushFrame): void {
    frame.liveButtons.push(CC.play, CC.record, CC.stop);
    if (this.model === 'push3' && !frame.jog?.browsing) frame.liveButtons.push(P3.center, P3.jogPress);
    const editing = [CC.select, CC.delete, CC.duplicate].some(key => this.keys.has(key));
    if (this.session && !editing) {
      for (let row = 0; row < 8; row++) frame.liveButtons.push(sceneCC(row));
      if (!this.overview && !this.keys.has(this.newClip)) {
        frame.pads.forEach((color, i) => { if (color !== 'off') frame.livePads.push(i); });
      }
    }
    if (!this.store.liveRender) return;
    for (const cc of frame.liveButtons) frame.buttons[cc] = 'dim';
    for (const i of frame.livePads) frame.pads[i] = 'dim';
  }

  frame(now = performance.now()): PushFrame {
    this.sync();
    const s = this.store, frame = blankFrame(), b = frame.buttons;
    // Clock-free LED pulses also work on the User port. One phase for all pads.
    if (this.session) this.grid.draw(frame, this.overview, now % 500 < 250);
    else this.notes.draw(frame);
    const state = this.stateButtons ? stateKeys.find(cc => this.keys.has(cc)) ?? this.state : null;
    this.grid.drawTracks(frame, state);
    const panel = this.controls.draw(frame, this.grid.left, this.shift, this.stateButtons);
    b[CC.play] = s.playing ? 'green' : 'dim';
    b[CC.record] = s.rec || s.take ? 'red' : 'dim';
    b[CC.metronome] = s.metronome ? 'white' : 'dim';
    b[CC.automate] = s.anyAutoShown ? 'amber' : 'dim';
    b[CC.note] = this.session ? 'dim' : 'white';
    b[CC.session] = this.session ? 'white' : 'dim';
    b[CC.accent] = this.notes.accent ? 'white' : 'dim';
    b[CC.fixedLength] = this.notes.bars > 1 ? 'white' : 'dim';
    b[CC.undo] = (this.shift ? s.redoCount : s.undoCount) ? 'white' : 'dim';
    b[CC.stop] = state === CC.stop ? 'white' : 'dim';
    b[CC.mute] = (this.stateButtons ? state === CC.mute : s.selectedTrack.mute) ? 'amber' : 'dim';
    b[CC.solo] = (this.stateButtons ? state === CC.solo : s.selectedTrack.solo) ? 'blue' : 'dim';
    for (const cc of this.keys) {
      if (this.model === 'push3' && (cc === P3.tempoPress || cc === P3.volumePress)) continue;
      if (cc < CC.track || cc >= CC.stop) b[cc] = 'white';
    }
    if (this.model === 'push3') {
      b[P3.lock] = this.locked ? 'amber' : 'dim';
      b[P3.capture] = this.notes.capture?.available ? 'green' : 'dim';
      if (this.locked) b[this.state] = 'white';
      b[P3.center] = frame.jog?.browsing ? 'amber' : s.selectedTrack.slots[s.scene] ? 'green' : 'dim';
      frame.buttonLabels[P3.center] = frame.jog?.browsing ? 'Load selection' : 'Launch selected clip';
      frame.buttonLabels[P3.jogPress] = frame.jog?.browsing ? 'Load ' + frame.jog.label : 'Launch scene ' + (s.scene + 1);
      frame.buttonLabels[P3.jogLeft] = frame.jog?.browsing ? 'Previous page' : 'Previous track';
      frame.buttonLabels[P3.jogRight] = frame.jog?.browsing ? 'Next page' : 'Next track';
      frame.buttonLabels[P3.add] = 'Add device · Shift to add track';
      frame.buttonLabels[P3.swap] = 'Browse presets';
      frame.buttonLabels[P3.sessionScreen] = 'Session screen · launch clips from the upper row';
      frame.buttonLabels[P3.lock] = 'Lock track buttons to Stop, Mute or Solo';
      frame.buttonLabels[P3.capture] = 'Capture recent notes in an empty clip slot';
      frame.buttonLabels[P3.sets] = 'Open projects';
      frame.buttonLabels[P3.save] = 'Save version';
      frame.buttonLabels[CC.setup] = 'Open MIDI settings';
      frame.buttonLabels[CC.user] = 'Hide Push · reopen from MIDI';
    }

    const mode = this.keys.has(CC.automate) ? this.shift ? 'AUTO WRITE' : 'AUTO TOUCH'
      : this.overview ? 'OVERVIEW' : this.session ? this.grid.label : this.notes.label;
    const arm = s.armed === s.track ? 'ARM ' : '';
    const transport = `${s.project.bpm} BPM ${arm}${s.rec ? 'REC' : s.playing ? 'PLAY' : 'STOP'}`;
    const target = this.controls.mode === 'scene' ? s.selectedTrack.name : s.selectedClip?.name ?? s.selectedTrack.name;
    const lock = this.locked ? (this.state === CC.stop ? 'STOP' : this.state === CC.mute ? 'MUTE' : 'SOLO') + ' LOCK  ' : '';
    const scene = this.model === 'push3' && this.controls.mode !== 'scene' ? 'S' + (s.scene + 1) + ' ' : '';
    const status = frame.gesture ? `${mode}  MPE ${frame.gesture}` : `${lock}${mode}  ${panel}  ${scene}${target}`;
    const tracks = frame.trackNames.map((name, i) => b[CC.track + i] === 'white' ? '>' + name : name);
    // Push 1 has no dedicated display row for the second bank of buttons.
    const labels = this.model === 'push1' && (this.keys.has(CC.select) || (this.shift && this.controls.mode === 'slice'))
      ? frame.encoderLabels.map((_, i) => frame.buttonLabels[CC.upper + i] ?? '') : frame.encoderLabels;
    frame.lines = [
      `${status.slice(0, 66 - transport.length)}  ${transport}`,
      lcdRow(labels), lcdRow(frame.encoderValues), lcdRow(tracks),
    ];
    this.liveControls(frame);
    return frame;
  }
}
