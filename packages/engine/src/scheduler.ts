import type { DeviceEvent } from '@wubl/protocol';
import type { TorusCommand } from '@wubl/device-torus/performance';
import type { AutoPoint } from './arrangement.ts';
import { Curve, Planner } from './generated/engine.js';
import { PlanReader } from './planner-block.ts';
import { PlaybackScore } from './planner-score.ts';
import type { Clip, Project } from './project.ts';

const noHold = () => false;

/** A metronome pulse inside a planned block, accented at the start of the bar. */
export interface Beat { readonly frame: number; readonly accent: boolean }

/** What one block asks of the devices. */
export interface BlockPlan {
  readonly t0: number;
  readonly frames: number;
  readonly bpm: number;
  readonly playing: boolean;
  /** Note events per track, for that track's instrument. Sorted. */
  readonly notes: readonly DeviceEvent[][];
  /** Parameter events per device instance id. Sorted. */
  readonly params: ReadonlyMap<string, DeviceEvent[]>;
  /** Requested metronome pulses whose frame lies in [t0, t0 + frames), while playing. */
  readonly beats: readonly Beat[];
  /**
   * Where the song is in this block, while it sounds: from `frame` on, the
   * song is at `tick` and moves on with time (a frozen track plays its audio
   * from there). One per tempo piece, loop wrap or seek; empty while the song
   * is silent. Before the first, the previous block's last one still holds.
   */
  readonly song: readonly SongAnchor[];
  /** Per track: it plays its timeline (not a GROOVE clip) in this block, while the song sounds. */
  readonly timeline: readonly boolean[];
}

/** See `BlockPlan.song`. */
export interface SongAnchor { readonly frame: number; readonly tick: number }

/** Where a track's notes come from: its timeline lane, or GROOVE (a launched clip, or silence after a stop). */
export type Source = 'timeline' | 'session';

/** A clip state change as heard: from `frame` on, `slot` plays (null = stopped) from `source`. */
export interface Transition { readonly frame: number; readonly slot: number | null; readonly startTick: number; readonly source: Source }

/** A GROOVE launch recorded while ● was armed: a region to write into the timeline. Song ticks. */
export interface Take { readonly track: number; readonly slot: number; readonly startTick: number; readonly lengthTicks: number; readonly offsetTicks: number }
/** A scene launched while recording: a marker to write. */
export interface SceneMark { readonly tick: number; readonly row: number }

/**
 * The Rust transport owns the advancing frontier, all note and launch
 * state, the tempo and song maps, automation, recording and preview clocks.
 * This boundary retains the immutable project and opaque guest objects.
 */
export class Scheduler {
  readonly sampleRate: number;
  readonly blockFrames: number;
  private readonly planner: Planner;
  private readonly score: PlaybackScore;
  private readonly reader: PlanReader;
  private current: Project;
  private resolving = 0;

  /** Unlocked value of a parameter, or undefined if the device has no such parameter. */
  baseParam: (deviceId: string, paramId: string) => number | undefined = () => undefined;
  /** A recording outside the scheduler can outlive the last launched clip. */
  hold: () => boolean = noHold;
  /** Fires once per stopped-to-playing transition, including clip and scene launches. */
  onPlay?: () => void;

  constructor(project: Project, sampleRate: number, blockFrames: number) {
    this.sampleRate = sampleRate;
    this.blockFrames = blockFrames;
    this.planner = new Planner(sampleRate, blockFrames);
    this.score = new PlaybackScore(this.planner);
    this.reader = new PlanReader(this.score.names, project.tracks.length);
    this.score.update(project);
    this.current = project;
  }

  get project(): Project { return this.current; }
  set project(p: Project) {
    this.score.update(p, this.current);
    this.current = p;
  }

  get bpm(): number { return this.resolving ? this.reader.transport(this.resolving) : this.planner.bpm(); }
  get frontier(): number { return this.resolving ? this.reader.transport(this.resolving + 1) : this.planner.frontier(); }
  set frontier(frame: number) { this.planner.set_frontier(frame); }
  get playing(): boolean { return this.resolving ? this.flag(1) : this.planner.playing(); }
  set playing(on: boolean) { this.planner.set_playing(on); }
  get recording(): boolean { return this.resolving ? this.flag(2) : this.planner.recording(); }
  set recording(on: boolean) { this.planner.arm(on); }
  get cue(): number { return this.resolving ? this.reader.transport(this.resolving + 2) : this.planner.cue(); }
  set cue(tick: number) { this.planner.set_cue(tick); }
  get ignoreLoop(): boolean { return this.resolving ? this.flag(4) : this.planner.ignore_loop(); }
  set ignoreLoop(ignore: boolean) { this.planner.set_ignore_loop(ignore); }
  get grooveOnly(): boolean { return this.resolving ? this.flag(8) : this.planner.groove_only(); }
  get hasRecordedEvents(): boolean { return this.resolving ? this.flag(16) : this.planner.has_recorded_events(); }

  private flag(bit: number): boolean { return !!(this.reader.transport(this.resolving + 3) & bit); }

  // Rust's mutable planner borrow spans this callback. Its transport snapshot
  // is valid only for this invocation, even if a nested scheduler grows Wasm.
  private readonly value = (device: number, param: number, at: number) => {
    this.resolving = at;
    try { return this.baseParam(this.score.names[device]!, this.score.names[param]!); }
    finally { this.resolving = 0; }
  };

  play(from?: number): void { if (this.planner.play(from)) this.onPlay?.(); }
  stop(): void { this.planner.halt(this.value); }
  panic(): void { this.planner.panic(); }
  setBpm(bpm: number): void { this.planner.set_bpm(bpm); }
  seek(song: number): void { this.planner.seek(song); }
  joinSong(): void { this.planner.join_song(); }
  setRecording(on: boolean): void { this.planner.set_recording(on); }
  backToTimeline(track?: number): void { this.planner.back_to_timeline(track); }

  /** Move playback state before assigning the corresponding new project. */
  reorderTracks(from: readonly number[]): void {
    this.reader.reorder(from);
    this.planner.reorder_tracks(Int32Array.from(from));
  }

  remapRows(to: readonly number[]): void { this.planner.remap_rows(Int32Array.from(to)); }

  launch(track: number, slot: number | null): void {
    if (!this.onPlay) {
      this.planner.launch(track, slot);
    } else if (this.planner.begin_launch(track, slot)) {
      this.onPlay();
      this.planner.complete_launch();
    }
  }

  launchScene(row: number): void {
    if (this.planner.launch_scene(row)) this.onPlay?.();
  }

  /** Queue an exact offline boundary. A null row releases all tracks to render tails. */
  queueSceneAt(row: number | null, atTick: number): void {
    if (!Number.isSafeInteger(atTick) || atTick < 0) throw new RangeError('Invalid scene tick');
    if (row !== null && (!Number.isInteger(row) || !this.project.scenes[row])) throw new RangeError('Invalid scene row');
    this.planner.queue_scene_at(row, atTick);
  }

  openTakes(now: number): Take[] {
    const data = this.planner.open(now);
    return takesFrom(data, 0, data.length);
  }

  drainTakes(): { takes: Take[]; marks: SceneMark[] } {
    const data = this.planner.drain();
    const end = 1 + data[0]! * 5;
    const marks: SceneMark[] = [];
    for (let i = end; i < data.length; i += 2) marks.push({ tick: data[i]!, row: data[i + 1]! });
    return { takes: takesFrom(data, 1, end), marks };
  }

  /** A live note or module-specific message at the frontier. */
  live(track: number, ev: { kind: 'on'; note: number; vel: number } | { kind: 'off'; note: number }
    | { kind: 'data'; data: unknown }, slot?: number): void {
    if (!this.reader.hasTrack(track)) return;
    if (ev.kind === 'on') this.planner.press(track, ev.note, ev.vel, slot);
    else if (ev.kind === 'off') this.planner.release(track, ev.note);
    else {
      const stop = (ev.data as TorusCommand | undefined)?.action === 'stop';
      this.planner.data(track, this.reader.keep(track, ev.data), stop);
    }
  }

  /** One-shot audition on the live clock, independent of the transport. */
  previewNotes(track: number, clip: Pick<Clip, 'notes' | 'lengthTicks'>, bpm = this.project.bpm) {
    // Bound the allocation before copying data from an untrusted clip.
    if (clip.notes.length > 4096) {
      throw new Error(this.project.tracks[track]?.instrument ? 'Clip is out of range' : 'Choose a track with an instrument');
    }
    const notes = new Float64Array(4 * clip.notes.length);
    let at = 0;
    for (const n of clip.notes) {
      notes[at++] = number(n.tick);
      notes[at++] = number(n.dur);
      notes[at++] = number(n.pitch);
      notes[at++] = number(n.vel);
    }
    const p = this.planner.preview(track, number(clip.lengthTicks), number(bpm), notes);
    return {
      get start() { return p.start; }, frames: p.frames, get cancelled() { return p.cancelled; },
      stop: () => p.stop(),
    };
  }

  param(deviceId: string, id: string, value: number): void {
    this.planner.param(this.score.key(deviceId), this.score.key(id), value);
  }

  discardParams(deviceId: string): void { this.planner.discard_params(this.score.key(deviceId)); }

  /** Pull one immutable dispatch block. Skip pulse generation when the metronome is off. */
  next(includeBeats = true): BlockPlan {
    const start = this.planner.next(includeBeats, this.hold !== noHold, this.value);
    const plan = this.reader.read(start, this.current);
    // Consult the recorder only on a Groove boundary. The mutable Wasm
    // borrow has ended, so the callback can query the new frontier.
    if (this.reader.checkHold && !this.hold()) this.planner.release_hold(this.value);
    return plan;
  }

  songAt(t: number): number { return this.planner.song_at(t); }
  tickAtFrame(frame: number): number | null { return this.planner.tick_at_frame(frame) ?? null; }
  songTickAtFrame(frame: number): number | null { return this.planner.song_tick_at_frame(frame) ?? null; }

  /** Usable after stop for a late reply to an already dispatched block. */
  positionAt(frame: number): { transport: number; song: number | null } | null {
    const p = this.planner.position(frame);
    return p.length ? { transport: p[0]!, song: p[1] ?? null } : null;
  }

  trackAt(track: number, frame: number): { slot: number | null; startTick: number; queued: number | null | undefined; source: Source; back: boolean } {
    return this.reader.heard(this.planner.heard(track, frame));
  }
}

// Keep nonnumeric input invalid across the JS typed-array coercion boundary.
function number(v: unknown): number { return typeof v === 'number' ? v : NaN; }

function takesFrom(data: Float64Array, start: number, end: number): Take[] {
  const takes: Take[] = [];
  for (let i = start; i < end; i += 5) {
    takes.push({ track: data[i]!, slot: data[i + 1]!, startTick: data[i + 2]!, lengthTicks: data[i + 3]!, offsetTicks: data[i + 4]! });
  }
  return takes;
}

const curves = new WeakMap<readonly AutoPoint[], Curve>();

/** Sample an immutable automation curve at a song tick. */
export function autoValue(points: readonly AutoPoint[], s: number): number {
  let curve = curves.get(points);
  if (!curve) {
    const data = new Float64Array(points.length * 2);
    let at = 0;
    for (const p of points) {
      data[at++] = p.tick;
      data[at++] = p.value;
    }
    curve = new Curve(data);
    curves.set(points, curve);
  }
  return curve.at(s);
}

function byTime(a: DeviceEvent, b: DeviceEvent): number {
  if (a.t !== b.t) return a.t - b.t;
  return eventRank(a) - eventRank(b);
}

/** Release the old world before a same-frame relaunch, even if stop came from the live queue. */
export function eventRank(e: DeviceEvent): number {
  if (e.kind === 'data' && (e.data as TorusCommand | undefined)?.action === 'stop') return 1;
  return e.kind === 'panic' ? 0 : e.kind === 'off' ? 1 : e.kind === 'param' ? 2 : e.kind === 'fx' || e.kind === 'zone' ? 3 : 4;
}

/** Merge two event lists into one sorted by frame then `eventRank` (stable). */
export function mergeEvents(a: readonly DeviceEvent[], b: readonly DeviceEvent[] | undefined): DeviceEvent[] {
  if (!b || b.length === 0) return a as DeviceEvent[];
  return [...a, ...b].sort(byTime);
}
