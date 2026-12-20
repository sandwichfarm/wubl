import { emptyClip, PPQ, TICKS_PER_BAR, type Clip, type Note } from '@wubl/engine';
import { noteName, scaleDegree, SCALES } from '../music/theory.ts';
import type { Store } from '../state.svelte.ts';
import type { MidiCapture } from './capture.ts';
import { padNote, sceneCC, type PadExpression, type PushFrame } from './protocol.ts';

/** Scene/grid buttons, in *screen* order (fastest at the top). */
export const GRIDS = [
  ['1/32T', PPQ / 12], ['1/32', PPQ / 8], ['1/16T', PPQ / 6], ['1/16', PPQ / 4],
  ['1/8T', PPQ / 3], ['1/8', PPQ / 2], ['1/4T', PPQ * 2 / 3], ['1/4', PPQ],
] as const;
export const SCALES_LIST = Object.keys(SCALES);
export const LENGTHS = [1, 2, 4, 8, 16, 32, 64];

type Cell = { type: 'key'; pitch: number; velocity?: number } | { type: 'step'; tick: number; pitch: number } | { type: 'page'; page: number };
type Held = { pitch: number; velocity: number; expression?: PadExpression };
const drumNames = ['Kick', 'Snare', 'CH', 'OH', 'Clap', 'Rim', 'Tom', 'Perc'];

/** The playing grid and step editor share one coordinate map for input and LEDs. */
export class NoteGrid {
  root = 0;
  scale = 0;
  accent = false;
  bars = 1;
  private grid = 3;
  private drum = 0;
  private drumStart = 0;
  private voices: readonly string[] = [];
  private sliceNames: string[] = [];
  private drumSplit = true;
  private velocities = false;
  private stepVelocity?: number;
  private melodicSteps = false;
  private page = 0;
  private held = new Map<number, Held>();
  private lastPad = -1;
  /** Sounding pitches, including sustained voices, remember the grid on attack. */
  private sounding = new Map<number, number>();
  private pageNotes?: { clip: Clip; start: number; span: number; notes: Map<number, Note> };
  private pedal = false;
  private repeat = false;
  private timer?: ReturnType<typeof setTimeout>;
  private epoch: number;
  private trackId: string;
  private instrumentId?: string;
  private clipId?: string;

  constructor(private store: Store, readonly capture?: MidiCapture) {
    this.epoch = store.projectEpoch;
    this.trackId = store.selectedTrack.id;
    this.clipId = store.selectedClip?.id;
    this.sync();
  }

  get drums(): boolean { return this.voices.length > 0; }
  get steps(): boolean { return this.drums ? this.drumSplit : this.melodicSteps; }
  get resolution(): number { return this.grid; }
  get ticks(): number { return GRIDS[this.grid]![1]; }
  get gridName(): string { return GRIDS[this.grid]![0]; }
  get scaleName(): string { return SCALES_LIST[this.scale]!.replaceAll('_', ' '); }
  get rootName(): string { return noteName((this.store.octave + 1) * 12 + this.root); }
  get label(): string {
    const name = this.sliceNames.length ? this.sliceNames[this.drum] : this.drums ? `DRUM ${this.voices[this.drum] ?? ''}` : `${this.rootName} ${this.scaleName}`;
    const layout = this.drums && this.velocities ? '16 VEL' : 'STEPS';
    return this.steps ? `${layout} ${name} ${this.gridName} p${this.page + 1}` : `NOTE ${name}`;
  }
  private get length(): number { return this.store.selectedClip?.lengthTicks ?? this.bars * TICKS_PER_BAR; }
  private get pageTicks(): number { return (this.drums ? 32 : 8) * this.ticks; }
  private get lastPage(): number { return Math.ceil(this.length / this.pageTicks) - 1; }

  sync(): void {
    // A render interrupts held voices. A timer or a late MPE packet must not bring one back.
    if (this.store.liveRender && this.sounding.size) this.silence();
    const track = this.store.selectedTrack;
    const instrumentId = track.frozen ? undefined : track.instrument?.id;
    const clip = this.store.selectedClip, clipId = clip?.id;
    if (track.id !== this.trackId || instrumentId !== this.instrumentId || this.store.projectEpoch !== this.epoch) {
      this.silence();
      this.capture?.clear();
      this.epoch = this.store.projectEpoch;
      this.trackId = track.id;
      this.instrumentId = instrumentId;
      this.drum = this.drumStart = 0;
      this.stepVelocity = undefined;
    }
    if (clipId !== this.clipId) {
      if (clip?.audio || this.sliceNames.length) this.silence();
      this.page = 0;
      this.clipId = clipId;
      this.pageNotes = undefined;
    }
    // Resolve the track's device once per refresh, not for each of the 64 pads.
    const slices = clip?.audio?.slices?.length ?? 0;
    if (this.sliceNames.length !== slices) {
      this.silence();
      this.drum = this.drumStart = this.page = 0;
      this.drumSplit = true;
      this.velocities = false;
      this.sliceNames = Array.from({ length: slices }, (_, i) => 'Slice ' + (i + 1));
    }
    this.voices = slices ? this.sliceNames : this.store.isDrumTrack() ? this.store.hello(track.instrument)?.voices ?? drumNames : [];
    this.page = Math.min(this.page, this.lastPage);
    if (this.drum >= this.voices.length) this.drum = this.drumStart = 0;
  }

  toggleLayout(): void {
    this.silence();
    this.page = 0;
    if (this.drums) {
      this.velocities = false;
      this.drumSplit = !this.drumSplit;
      if (this.drumSplit) this.drumStart = Math.floor(this.drum / 16) * 16;
    }
    else this.melodicSteps = !this.melodicSteps;
  }

  toggleVelocities(): void {
    this.silence();
    this.drumSplit = true;
    this.drumStart = Math.floor(this.drum / 16) * 16;
    this.velocities = !this.velocities;
    this.stepVelocity = undefined;
  }

  octave(dir: number): void {
    if (this.drums) {
      const start = this.drumStart + dir * 16;
      if (start >= 0 && start < this.voices.length && start <= 91) this.drum = this.drumStart = start;
    } else this.store.setOctave(this.store.octave + dir);
  }

  setGrid(index: number): void {
    const start = this.page * this.pageTicks;
    this.grid = index;
    this.page = Math.floor(start / this.pageTicks);
    this.cancelRepeat();
    this.scheduleRepeat();
  }
  turnPage(dir: number): void { this.page = Math.max(0, Math.min(this.lastPage, this.page + dir)); }

  private cell(x: number, y: number): Cell | null {
    if (this.drums) {
      if (this.drumSplit && y < 4) {
        const tick = this.page * this.pageTicks + (y * 8 + x) * this.ticks;
        return tick < this.length ? { type: 'step', tick, pitch: 36 + this.drum } : null;
      }
      if (this.drumSplit && x >= 4) {
        const index = (7 - y) * 4 + x - 4;
        if (this.velocities) return { type: 'key', pitch: 36 + this.drum, velocity: Math.round((index + 1) * 127 / 16) };
        const page = Math.floor(this.page / 16) * 16 + index;
        return page <= this.lastPage ? { type: 'page', page } : null;
      }
      const width = this.drumSplit ? 4 : 8;
      const i = this.drumStart + (7 - y) * width + x;
      return i < this.voices.length && i <= 91 ? { type: 'key', pitch: 36 + i } : null;
    }
    const mode = SCALES_LIST[this.scale]!;
    const row = mode === 'chromatic' ? 5 : 3;
    const degree = this.melodicSteps ? 7 - y : (7 - y) * row + x;
    const pitch = scaleDegree({ root: this.root, mode, intervals: SCALES[mode]! }, degree + 1, this.store.octave);
    if (pitch > 127) return null;
    if (!this.melodicSteps) return { type: 'key', pitch };
    const tick = this.page * this.pageTicks + x * this.ticks;
    return tick < this.length ? { type: 'step', tick, pitch } : null;
  }

  press(x: number, y: number, velocity: number, keys: { select: boolean; shift: boolean; remove: boolean }, mpe = false): void {
    const cell = this.cell(x, y);
    if (!cell) return;
    const s = this.store;
    if (cell.type === 'page') { this.page = cell.page; return; }
    if (cell.type === 'step') {
      const level = this.drums && this.velocities ? this.stepVelocity ?? velocity : velocity;
      if (!keys.select) this.toggleStep(cell, level, keys.shift, keys.remove);
      return;
    }
    const { pitch } = cell;
    if (this.drums) this.drum = pitch - 36;
    if (cell.velocity) this.stepVelocity = cell.velocity;
    if (keys.select || keys.remove || !s.selectedTrack.instrument || s.selectedTrack.frozen) return;
    if (s.renderBlocks()) return;
    // Isomorphic layouts can map multiple pads to one voice. Ref-count by pitch.
    const held = this.isHeld(pitch);
    const vel = this.accent ? 1 : (cell.velocity ?? velocity) / 127;
    const expression = mpe ? { bend: 0, pressure: 0, slide: 0 } : undefined;
    this.lastPad = padNote(x, y);
    this.held.set(this.lastPad, { pitch, velocity: vel, expression });
    if (!held || cell.velocity) this.play(pitch, vel);
    this.scheduleRepeat();
  }

  private toggleStep(cell: Extract<Cell, { type: 'step' }>, velocity: number, cycle: boolean, remove: boolean): void {
    const s = this.store, clip = s.selectedClip;
    const { pitch, tick } = cell;
    const old = clip?.notes.find(n => n.pitch === pitch && this.stepTick(n) === tick);
    if (old) {
      if (cycle && !remove) {
        const vel = old.vel > 0.9 ? 0.75 : old.vel > 0.6 ? 0.45 : 1;
        s.setNotes(ns => ns.map(n => n === old ? { ...old, vel } : n));
      } else s.setNotes(ns => ns.filter(n => n !== old));
    } else if (!remove) {
      const note: Note = { pitch, tick, dur: Math.min(this.ticks, this.length - tick), vel: this.accent ? 1 : velocity / 127 };
      if (clip) s.setNotes(ns => [...ns, note]);
      else {
        // A first note and its new clip are a single undo step.
        const c = emptyClip(`${String.fromCharCode(65 + s.scene)}${s.track + 1}`, this.bars);
        s.setClip(s.track, s.scene, { ...c, notes: [note] });
        this.clipId = c.id;
      }
    }
  }

  private isHeld(pitch: number): boolean {
    for (const h of this.held.values()) if (h.pitch === pitch) return true;
    return false;
  }
  private play(pitch: number, velocity: number): void {
    this.off(pitch); // a retrigger ends any note still held by the sustain pedal
    this.sounding.set(pitch, this.ticks);
    if (this.store.selectedClip?.audio) this.store.noteOn(pitch, velocity, undefined, this.store.scene);
    else {
      if (this.capture && !this.store.rec && !this.store.take) this.capture.on(pitch, velocity);
      this.store.noteOn(pitch, velocity);
    }
  }
  private off(pitch: number): void {
    const grid = this.sounding.get(pitch);
    this.sounding.delete(pitch);
    this.capture?.off(pitch);
    if (grid === undefined || this.epoch !== this.store.projectEpoch) return;
    const track = this.store.project.tracks.findIndex(t => t.id === this.trackId);
    if (track >= 0) this.store.noteOff(pitch, undefined, track, grid);
  }
  lift(note: number): void {
    const h = this.held.get(note);
    if (!h) return;
    this.held.delete(note);
    const other = [...this.held.values()].find(v => v.pitch === h.pitch);
    if (other) this.sendExpression(other);
    else if (!this.pedal) this.off(h.pitch);
    if (!this.held.size) this.cancelRepeat();
  }
  sustain(down: boolean): void {
    this.pedal = down;
    if (!down) for (const pitch of this.sounding.keys()) if (!this.isHeld(pitch)) this.off(pitch);
  }
  setRepeat(down: boolean): void {
    this.repeat = down;
    if (down) this.scheduleRepeat();
    else this.cancelRepeat();
  }
  pressure(note: number | null, value: number): void {
    if (this.accent || !value) return;
    for (const [key, h] of this.held) if (note === null || note === key) h.velocity = value / 127;
  }

  /** MPE lower zone, ±48 semitones. A member's pitch/slide must never
   * change a mixer parameter or retrigger a note on a different pad. */
  expression(note: number, axis: keyof PadExpression, value: number): void {
    const h = this.held.get(note);
    if (!h?.expression) return;
    if (axis === 'pressure') this.pressure(note, value);
    const next = axis === 'pressure' ? value / 127 : axis === 'bend' ? value * 48 / 8192 : (value - 64) / (value > 64 ? 63 : 64);
    if (h.expression[axis] === next) return;
    this.lastPad = note;
    h.expression[axis] = next;
    this.sendExpression(h);
  }

  private sendExpression(h: Held): void {
    const s = this.store;
    if (!h.expression || s.selectedTrack.instrument?.kind !== 'poly' || s.liveRender) return;
    s.studio.scheduler.live(s.track, { kind: 'data', data: { action: 'expression', note: h.pitch, ...h.expression } });
  }

  private scheduleRepeat(anchor = performance.now()): void {
    if (!this.repeat || !this.held.size || this.timer !== undefined) return;
    const interval = 60000 / this.store.project.bpm * this.ticks / PPQ;
    // Keep the cadence after timer jitter, skip missed beats after suspension.
    const now = performance.now();
    const due = anchor + interval > now ? anchor + interval : now + interval;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.sync();
      const pitches = new Set<number>();
      for (const h of this.held.values()) {
        const { pitch, velocity } = h;
        if (pitches.has(pitch)) continue;
        pitches.add(pitch);
        this.play(pitch, velocity);
        this.sendExpression(h);
      }
      this.scheduleRepeat(due);
    }, Math.round(due - now));
  }
  private cancelRepeat(): void { clearTimeout(this.timer); this.timer = undefined; }

  silence(): void {
    this.cancelRepeat();
    for (const pitch of this.sounding.keys()) this.off(pitch);
    this.held.clear();
  }

  /** Transient slices can start between steps. Match the studio's STEPS editor. */
  private stepTick(note: Note): number {
    return this.sliceNames.length ? Math.floor(note.tick / this.ticks) * this.ticks : note.tick;
  }

  /** Clip snapshots are immutable. Don't rescan a long loop on each LED refresh. */
  private visibleNotes(): Map<number, Note> | undefined {
    const clip = this.store.selectedClip;
    if (!this.steps || !clip) return;
    const span = this.pageTicks, start = this.page * span;
    const last = this.pageNotes;
    if (last?.clip === clip && last.start === start && last.span === span) return last.notes;
    const notes = new Map<number, Note>();
    for (const n of clip.notes) if (n.tick >= start && n.tick < start + span) notes.set(this.stepTick(n) * 128 + n.pitch, n);
    this.pageNotes = { clip, start, span, notes };
    return notes;
  }

  draw(frame: PushFrame): void {
    const s = this.store;
    const view = s.tracks[s.track];
    const playTick = s.playing && view?.slot === s.scene ? view.progress * this.length : -1;
    const notes = this.visibleNotes();
    const name = (pitch: number) => this.drums ? this.voices[pitch - 36] : noteName(pitch);
    for (const [note, h] of this.held) if (h.expression) {
      (frame.fingers ??= {})[note] = { ...h.expression };
      if (note === this.lastPad || !frame.gesture) {
        const { bend, slide, pressure } = h.expression;
        frame.gesture = `${name(h.pitch)}  ${bend > 0 ? '+' : ''}${bend.toFixed(2)} st  Y ${Math.round(slide * 100)}%  Z ${Math.round(pressure * 100)}%`;
      }
    }
    for (let y = 0; y < 8; y++) {
      frame.buttons[sceneCC(y)] = this.grid === y ? 'green' : 'dim';
      frame.sceneText[y] = GRIDS[y]![0];
      frame.buttonLabels[sceneCC(y)] = `Grid ${GRIDS[y]![0]}`;
      for (let x = 0; x < 8; x++) {
        const i = y * 8 + x, cell = this.cell(x, y);
        if (!cell) { frame.padLabels[i] = 'Unused'; continue; }
        if (cell.type === 'key') {
          frame.livePads.push(i);
          const { pitch } = cell;
          if (cell.velocity) {
            const v = cell.velocity;
            frame.padText[i] = String(v);
            frame.padLabels[i] = `Play ${name(pitch)} at velocity ${v}`;
            frame.pads[i] = this.held.has(padNote(x, y)) ? 'green' : v === this.stepVelocity ? 'white'
              : v <= 32 ? 'blue' : v <= 64 ? 'cyan' : v <= 96 ? 'yellow' : 'orange';
            continue;
          }
          const highlight = this.drums ? pitch === 36 + this.drum : pitch % 12 === this.root;
          frame.padText[i] = this.sliceNames.length ? 'SL ' + (pitch - 35) : name(pitch)?.slice(0, 7) ?? '';
          frame.padLabels[i] = `Play ${name(pitch)} (MIDI ${pitch})`;
          const accidental = SCALES_LIST[this.scale] === 'chromatic' && !SCALES.major!.includes((pitch - this.root) % 12);
          frame.pads[i] = this.sounding.has(pitch) ? s.rec ? 'red' : 'green'
            : highlight ? 'blue' : this.drums ? 'cyan' : accidental ? 'dim' : 'white';
        } else if (cell.type === 'step') {
          const n = notes?.get(cell.tick * 128 + cell.pitch);
          const here = playTick >= cell.tick && playTick < cell.tick + this.ticks;
          frame.padText[i] = String(cell.tick / this.ticks + 1).padStart(2, '0');
          frame.padLabels[i] = `${name(cell.pitch)} step ${cell.tick / this.ticks + 1}${n ? ' on' : ' off'}`;
          frame.pads[i] = here ? n ? 'green' : 'white' : n ? n.vel > 0.9 ? 'yellow' : 'orange' : cell.tick % PPQ === 0 ? 'blue' : 'dim';
        } else {
          frame.padText[i] = `P${cell.page + 1}`;
          frame.padLabels[i] = `Step page ${cell.page + 1}`;
          frame.pads[i] = this.page === cell.page ? 'white' : Math.floor(playTick / this.pageTicks) === cell.page ? 'green' : 'purple';
        }
      }
    }
  }
}
