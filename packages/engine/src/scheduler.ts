import { meterMap } from './meter.ts';
import type { DeviceEvent } from '@wubl/protocol';
import type { TorusCommand } from '@wubl/device-torus/performance';
import { mixStrip, regionEnd, type Region } from './arrangement.ts';
import { sceneBarTicks, type Clip, type FollowAction, type Note, type Project } from './project.ts';
import { zoneFor } from './audio.ts';
import { keymapZone, type RoundRobin } from './keymap.ts';
import { NotePreview } from './note-preview.ts';
import { PPQ, TICKS_PER_BAR, firstTickAtOrAfter, frameAt, quantizeUp, swingTick, tickAt, type TempoSegment } from './time.ts';
import type { AutoPoint } from './arrangement.ts';
import { MAX_BPM, MIN_BPM, compileTempo, nextTempoStep, tempoAt, type TempoPoint, type TempoStep } from './tempo.ts';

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

/**
 * A sounding clip note: its on frame, and the instrument param ids it locked
 * (p-locks). `region` is set for a note from a timeline region.
 */
interface Sounding { readonly pitch: number; readonly offTick: number; readonly on: number; readonly locks?: readonly string[]; readonly region?: string }
interface Released { readonly s: Sounding; readonly t: number }
interface Playing { readonly slot: number; readonly startTick: number }
/** A pending change: launch `slot` (null = stop), or with `timeline`, hand the track back to the timeline. */
interface Queued { readonly slot: number | null; readonly atTick: number; readonly timeline?: true }

/** Where a track's notes come from: its timeline lane, or GROOVE (a launched clip, or silence after a stop). */
export type Source = 'timeline' | 'session';

/** A clip state change as heard: from `frame` on, `slot` plays (null = stopped) from `source`. */
export interface Transition { readonly frame: number; readonly slot: number | null; readonly startTick: number; readonly source: Source }

/**
 * Song position. From transport tick `t` on, the song is at `pos`, advancing
 * one tick per tick; with a `loop`, a song position that reaches `loop.end`
 * (having started before it) wraps to `loop.start`.
 */
interface Anchor { readonly t: number; readonly pos: number; readonly loop: { readonly start: number; readonly end: number } | null }

/** A linear piece of the song map: transport [t0, t1) plays song from s0; `cap` is where the piece's song time ends (a wrap), else Infinity. */
interface Piece { readonly t0: number; readonly t1: number; readonly s0: number; readonly cap: number }

/** A GROOVE launch recorded while ● was armed: a region to write into the timeline. Song ticks. */
export interface Take { readonly track: number; readonly slot: number; readonly startTick: number; readonly lengthTicks: number; readonly offsetTicks: number }
/** A scene launched while recording: a marker to write. */
export interface SceneMark { readonly tick: number; readonly row: number }

interface OpenTake { readonly slot: number; readonly t: number; readonly song: number; readonly offset: number }

interface TrackState {
  torus?: { source: string; base: number };
  playing: Playing | null;
  queued: Queued | null;
  sounding: Sounding[];
  live: DeviceEvent[];
  pressed?: Set<number>;
  preview?: NotePreview;
  history: Transition[];
  source: Source;
  /** Transport tick from which the current source plays (no note before it is emitted from it). */
  since: number;
  take: OpenTake | null;
  /** Round-robin positions for the instrument's keymap; reset when the transport starts. */
  rr?: RoundRobin;
}

function newTrackState(): TrackState {
  return { playing: null, queued: null, sounding: [], live: [], history: [], source: 'timeline', since: 0, take: null };
}

/** Automation is sampled every 1/64 (and at every point). */
const AUTO_STEP = 60;
/** Previous tempo segments kept for UI queries by audible frame (ramps switch often). */
const PREV_SEGS = 64;
const autoKey = (device: string, param: string) => `${device}\u0000${param}`;

const SWING_MAX = 240; // ticks; ≥ the largest swing offset, so swung notes are never missed at window edges

/**
 * Turns the project and the transport into per-block device events.
 *
 * The scheduler is a pure state machine over a monotonically advancing
 * `frontier` (the first frame not yet requested from devices). Everything the
 * user does takes effect at the frontier or later, never in a block that has
 * already been sent, so devices always render from a consistent future.
 * Note-offs are state-driven (`sounding`), so editing or replacing a playing
 * clip can never leave a note hanging.
 *
 * Note FX and parameter locks: a clip note's `fx` entries are emitted at its
 * note-on frame, ordered param (locks) → fx → on. A lock (`p:<paramId>`) is a
 * plain `param` event to the track's instrument; when the note is released
 * (by any path: its off, a retrigger, a clip change, stop or panic) the base
 * value from `baseParam` is restored at the release frame, unless another
 * still-sounding note holds a lock on the same param. Overlapping locks on one
 * param are last-writer-wins, and the base comes back only when the last of
 * them ends. Locks never touch the project's params.
 *
 * Timeline: the transport tick only ever advances, so launches, beats and
 * session clips never see the loop. The song position is a separate map from
 * transport ticks (`Anchor`s), and the loop brace wraps it exactly at the
 * loop end tick: there is no block-sized gap or repeat at a wrap. Each track
 * plays from its timeline lane (`source: 'timeline'`) until a GROOVE launch
 * overrides it (`'session'`, as in Live); `backToTimeline` hands it back.
 * Timeline notes go through the same note-on, note-off and p-lock paths as
 * clip notes; they are cut at their region's end and at a loop wrap.
 */
export class Scheduler {
  readonly sampleRate: number;
  readonly blockFrames: number;
  project: Project;
  playing = false;
  frontier = 0;
  private seg: TempoSegment;
  private prevSegs: TempoSegment[] = [];
  private tracks: TrackState[];
  /** Song anchors gathered for the block being planned. */
  private songOut: SongAnchor[] = [];
  private readonly params = new Map<string, DeviceEvent[]>();
  private panicPending = false;
  private anchors: Anchor[] = [{ t: 0, pos: 0, loop: null }];
  /** Song tick the transport starts from when it is started without one (a launch, a scene, play). */
  cue = 0;
  /** When true, the loop brace is ignored (export renders the song start to end). */
  ignoreLoop = false;
  /** ● armed: GROOVE launches become takes (and scene launches marks) while playing. */
  recording = false;
  /**
   * Transport tick from which the timeline sounds (its lanes, automation, tempo map and song position).
   * Infinity: groove-only, a transport started by launching a clip while stopped, where only GROOVE plays.
   */
  private songFrom = 0;
  /** The transport has run at least once (positionAt answers from then on). */
  private ran = false;
  private takes: Take[] = [];
  private marks: SceneMark[] = [];
  private pendingScenes: { row: number; atTick: number }[] = [];
  /** Exact transport boundaries for an offline scene sequence, ordered by tick. */
  private exactScenes: { row: number | null; atTick: number }[] | null = null;
  private pendingSeek: { atTick: number; pos: number } | null = null;
  /** The transport tick at which a seek lands inside the window being planned, else null. */
  private seekAt: number | null = null;
  /** The scene that last landed and the transport tick it landed at (for follow actions). */
  private activeScene: { row: number; at: number } | null = null;
  /** Automation param events planned in this block, per device. */
  private autoOut = new Map<string, DeviceEvent[]>();
  /** The last automation value sent per (device, param), to send only changes and to restore after p-locks. */
  private autoLast = new Map<string, number>();
  private tempoCache: { tempo: readonly TempoPoint[]; bpm: number; steps: TempoStep[] } | null = null;
  /**
   * Base (unlocked) value of an instrument param, used to restore after a
   * p-lock. Return undefined for an unknown param: the lock is then skipped.
   */
  baseParam: (deviceId: string, paramId: string) => number | undefined = () => undefined;
  /** True while something outside the scheduler needs the transport (an audio take): a groove-only run then outlives its last clip. */
  hold: () => boolean = () => false;

  constructor(project: Project, sampleRate: number, blockFrames: number) {
    this.project = project;
    this.sampleRate = sampleRate;
    this.blockFrames = blockFrames;
    this.seg = { tick0: 0, frame0: 0, bpm: project.bpm };
    this.tracks = project.tracks.map(() => newTrackState());
  }

  private quantizeLaunch(tick: number): number {
    const quantum = this.project.launchQuantum;
    const points = this.project.arrangement?.meter;
    if (!points?.length || quantum < TICKS_PER_BAR || quantum % TICKS_PER_BAR !== 0) return quantizeUp(tick, quantum);
    const map = meterMap(points);
    const bars = quantum / TICKS_PER_BAR;
    const boundary = (song: number) => map.tick(1 + Math.ceil((map.bar(song) - 1) / bars) * bars);
    if (this.songFrom === Infinity) return boundary(tick);
    const song = this.songAt(tick);
    const next = boundary(song);
    const loop = this.loop();
    if (loop && song < loop.end && next >= loop.end) {
      const wrapped = boundary(loop.start);
      if (wrapped < loop.end) return tick + loop.end - song + wrapped - loop.start;
    }
    return tick + next - song;
  }

  private sceneBarTicks(row: number, at: number): number {
    return sceneBarTicks(this.project, row, this.songFrom === Infinity ? at : this.songAt(at));
  }

  get bpm(): number { return this.seg.bpm; }

  /**
   * Start the transport at the frontier (tick 0 sounds at the next block not
   * yet requested), with the song at `from` (song ticks).
   */
  play(from = this.cue): void {
    if (this.playing) return;
    this.playing = true;
    this.ran = true;
    this.prevSegs = [];
    this.seg = { tick0: 0, frame0: this.frontier, bpm: this.project.bpm };
    this.anchors = [{ t: 0, pos: Math.max(0, Math.round(from)), loop: this.loop() }];
    this.pendingSeek = null;
    this.activeScene = null;
    this.autoLast.clear();
    this.songFrom = 0;
    for (const ts of this.tracks) {
      ts.since = 0;
      ts.rr?.clear();
      ts.history.push({ frame: this.frontier, slot: null, startTick: 0, source: ts.source });
      if (ts.history.length > 16) ts.history.shift();
    }
  }

  /** Stop the transport: every clip stops and every sounding note is released at the frontier. */
  stop(): void {
    if (!this.playing) return;
    const X = firstTickAtOrAfter(this.seg, this.frontier, this.sampleRate);
    // A groove-only run never touched the song: every track plays its timeline again on the next play.
    const audition = this.songFrom === Infinity;
    this.tracks.forEach((ts, i) => {
      if (audition) ts.source = 'timeline';
      if (ts.torus) {
        ts.live.push({ t: this.frontier, kind: 'data', data: { action: 'stop' } satisfies TorusCommand });
        ts.torus = undefined;
      }
      const rel: Released[] = [];
      for (const s of ts.sounding) { ts.live.push({ t: this.frontier, kind: 'off', note: s.pitch }); rel.push({ s, t: this.frontier }); }
      ts.sounding = [];
      this.restore(i, ts, rel, ts.live);
      this.closeTake(i, ts, X);
      ts.history.push({ frame: this.frontier, slot: null, startTick: X, source: ts.source });
      if (ts.history.length > 16) ts.history.shift();
      ts.playing = null;
      ts.queued = null;
    });
    this.pendingScenes = [];
    this.exactScenes = null;
    this.pendingSeek = null;
    this.activeScene = null;
    // Automation leaves the modules where their knobs are.
    for (const [key, v] of this.autoLast) {
      const [device, param] = key.split('\u0000') as [string, string];
      const base = this.baseParam(device, param);
      if (base !== undefined && base !== v) this.param(device, param, base);
    }
    this.autoLast.clear();
    this.songFrom = 0;
    this.playing = false;
  }

  /** Groove-only: started by a clip launch, only GROOVE clips sound and the song stays parked at the cue. */
  get grooveOnly(): boolean { return this.playing && this.songFrom === Infinity; }

  /**
   * Bring the song in under a groove-only run: on the next launch quantum the
   * timeline sounds from the cue, and the clips playing keep playing.
   */
  joinSong(): void {
    if (!this.grooveOnly) return;
    const at = this.quantizeLaunch(firstTickAtOrAfter(this.seg, this.frontier, this.sampleRate));
    this.songFrom = at;
    this.pendingSeek = { atTick: at, pos: Math.max(0, Math.round(this.cue)) };
  }

  /** Silence everything at the frontier (all devices receive `panic`). */
  panic(): void {
    this.panicPending = true;
    for (const ts of this.tracks) {
      ts.pressed?.clear();
      if (ts.preview) { ts.preview.cancelled = true; ts.preview = undefined; }
    }
  }

  /**
   * The project's tracks were reordered: the track now at `i` was at `from[i]` (-1: a new one, silent).
   * Each track's play state (launched clip, sounding notes, take) moves with it, so nothing jumps tracks.
   * Call before `setProject` with the reordered project.
   */
  reorderTracks(from: readonly number[]): void {
    const old = [...this.tracks];
    // Tracks may come and go: the new list is as long as `from`. A removed track's sounding notes need no
    // release, since its module goes with it.
    this.tracks = from.map((j) => (j >= 0 && old[j] ? old[j]! : newTrackState()));
  }

  /**
   * Scene rows were rearranged: row `r` is now row `to[r]` (-1: gone). A launched or queued clip keeps playing
   * from its new row; one whose row went away stops at the next launch boundary as if stopped by hand.
   */
  remapRows(to: readonly number[]): void {
    const m = (slot: number) => to[slot] ?? slot;
    for (const ts of this.tracks) {
      if (ts.playing) ts.playing = m(ts.playing.slot) >= 0 ? { ...ts.playing, slot: m(ts.playing.slot) } : null;
      if (ts.queued && ts.queued.slot !== null) ts.queued = m(ts.queued.slot) >= 0 ? { ...ts.queued, slot: m(ts.queued.slot) } : null;
      if (ts.take) ts.take = m(ts.take.slot) >= 0 ? { ...ts.take, slot: m(ts.take.slot) } : null;
      ts.history = ts.history.map((h) => (h.slot === null || m(h.slot) < 0 ? h : { ...h, slot: m(h.slot) }));
    }
    if (this.activeScene) this.activeScene = m(this.activeScene.row) >= 0 ? { ...this.activeScene, row: m(this.activeScene.row) } : null;
  }

  setBpm(bpm: number): void {
    const b = Math.min(300, Math.max(20, bpm));
    if (!this.playing) { this.seg = { ...this.seg, bpm: b }; return; }
    const X = firstTickAtOrAfter(this.seg, this.frontier, this.sampleRate);
    const next = { tick0: X, frame0: frameAt(this.seg, X, this.sampleRate), bpm: b };
    this.prevSegs.push(this.seg);
    if (this.prevSegs.length > PREV_SEGS) this.prevSegs.shift();
    this.seg = next;
  }

  /** Switch tempo at transport tick `X` (the current segment's frame for it), keeping time continuous. */
  private switchSeg(X: number, bpm: number): void {
    this.prevSegs.push(this.seg);
    if (this.prevSegs.length > PREV_SEGS) this.prevSegs.shift();
    this.seg = { tick0: X, frame0: frameAt(this.seg, X, this.sampleRate), bpm };
  }

  /**
   * Launch a slot (null = stop the track). Quantised to the project's launch
   * quantum at or after the frontier. Launching while stopped starts the
   * transport with this clip at tick 0, groove-only (see `grooveOnly`): the
   * timeline stays silent and the transport stops once no clip plays. With ●
   * armed the song plays along instead, so the launch is recorded in place.
   */
  launch(track: number, slot: number | null): void {
    const ts = this.tracks[track];
    if (!ts) return;
    if (!this.playing) {
      if (slot === null) return;
      ts.queued = { slot, atTick: 0 };
      this.play();
      if (!this.recording) this.songFrom = Infinity;
      return;
    }
    const now = firstTickAtOrAfter(this.seg, this.frontier, this.sampleRate);
    ts.queued = { slot, atTick: this.quantizeLaunch(now) };
  }

  /** Launch a whole row; tracks with an empty slot stop. */
  launchScene(row: number): void {
    const wasPlaying = this.playing;
    this.pendingScenes.push({ row, atTick: wasPlaying ? this.quantizeLaunch(firstTickAtOrAfter(this.seg, this.frontier, this.sampleRate)) : 0 });
    this.project.tracks.forEach((t, i) => {
      const has = t.slots[row] != null;
      if (!wasPlaying) {
        // Every track follows the scene, an empty slot as a stop (it leaves the timeline too).
        this.tracks[i]!.queued = { slot: has ? row : null, atTick: 0 };
      } else {
        this.launch(i, has ? row : null);
      }
    });
    if (!wasPlaying) this.play();
  }

  /**
   * Schedule an offline scene at an exact transport tick. A null row releases
   * all tracks while the audio engine continues rendering the effects' tails.
   * Queue it before planning the block containing that tick.
   */
  queueSceneAt(row: number | null, atTick: number): void {
    if (!Number.isSafeInteger(atTick) || atTick < 0) throw new RangeError('Invalid scene tick');
    if (row !== null && (!Number.isInteger(row) || !this.project.scenes[row])) throw new RangeError('Invalid scene row');
    const exact = this.exactScenes ??= [];
    const change = { row, atTick };
    const i = exact.findIndex(q => q.atTick >= atTick);
    if (i < 0) exact.push(change);
    else exact.splice(i, Number(exact[i]!.atTick === atTick), change);
  }

  private applyExactScene(row: number | null, atTick: number): void {
    // An explicit scene owns every track at this boundary, including any
    // scene follow due at the same tick.
    this.pendingScenes = row === null ? [] : [{ row, atTick }];
    if (row === null) this.activeScene = null;
    this.tracks.forEach((ts, i) => {
      ts.queued = { slot: row !== null && this.clipAt(i, row) ? row : null, atTick };
    });
  }

  /**
   * Hand every track a GROOVE launch took over back to its timeline lane, on
   * the next launch quantum (at once when stopped). For every track during a
   * groove-only run, the song comes in from the cue there too.
   */
  backToTimeline(track?: number): void {
    const all = this.tracks.filter((_, i) => track === undefined || i === track);
    if (!this.playing) {
      for (const ts of all) { ts.source = 'timeline'; ts.queued = null; ts.playing = null; }
      return;
    }
    if (track === undefined) this.joinSong();
    if (track === undefined) this.activeScene = null;
    const at = this.quantizeLaunch(firstTickAtOrAfter(this.seg, this.frontier, this.sampleRate));
    for (const ts of all) {
      if (ts.source === 'session' || (ts.queued && !ts.queued.timeline)) ts.queued = { slot: null, atTick: at, timeline: true };
    }
  }

  /**
   * Move the song position to `song` (stopped or groove-only: set the cue). Playing, the jump
   * lands on the next launch quantum, as a launch does, so the song's bar grid
   * stays on the transport's; timeline notes sounding are released there and
   * GROOVE clips keep running.
   */
  seek(song: number): void {
    const pos = Math.max(0, Math.round(song));
    // Groove-only: the song is parked, so a seek only moves the cue it comes in from.
    if (!this.playing || this.grooveOnly) { this.cue = pos; return; }
    const now = firstTickAtOrAfter(this.seg, this.frontier, this.sampleRate);
    this.pendingSeek = { atTick: this.quantizeLaunch(now), pos };
  }

  /**
   * Arm or disarm recording the jam. Only launches made while armed are
   * recorded (a clip already playing when ● is pressed is not: ● alone is
   * also how notes are recorded into a looping clip). Disarming ends every
   * take at the frontier.
   */
  setRecording(on: boolean): void {
    if (on === this.recording) return;
    this.recording = on;
    // Takes need a song position: arming during a groove-only run brings the song in.
    if (on) { this.joinSong(); return; }
    if (!this.playing) return;
    const X = firstTickAtOrAfter(this.seg, this.frontier, this.sampleRate);
    this.tracks.forEach((ts, i) => this.closeTake(i, ts, X));
  }

  /** Takes and scene marks recorded so far (cleared). */
  drainTakes(): { takes: Take[]; marks: SceneMark[] } {
    const out = { takes: this.takes, marks: this.marks };
    this.takes = [];
    this.marks = [];
    return out;
  }

  /** Takes still open (for drawing a growing region), up to transport tick `now`. */
  openTakes(now: number): Take[] {
    const out: Take[] = [];
    this.tracks.forEach((ts, i) => {
      const k = ts.take;
      if (k && now > k.t) out.push({ track: i, slot: k.slot, startTick: k.song, lengthTicks: now - k.t, offsetTicks: k.offset });
    });
    return out;
  }

  private openTake(ts: TrackState, slot: number, t: number, offset: number): void {
    ts.take = { slot, t, song: this.songAt(t), offset };
  }

  private closeTake(i: number, ts: TrackState, t: number): void {
    const k = ts.take;
    if (!k) return;
    ts.take = null;
    if (t > k.t) this.takes.push({ track: i, slot: k.slot, startTick: k.song, lengthTicks: t - k.t, offsetTicks: k.offset });
  }

  /** A key accepted by the audio callback still takes priority over note previews. */
  liveKeyDelivered(track: number, event: { kind: 'on'; note: number; vel: number } | { kind: 'off'; note: number }): void {
    const ts = this.tracks[track];
    if (!ts || (event.kind === 'on' && !(event.vel > 0))) return;
    if (event.kind === 'on') (ts.pressed ??= new Set()).add(event.note);
    else ts.pressed?.delete(event.note);
    ts.preview?.relinquish(event.note);
  }

  /** A live note or module-specific message at the frontier. Send data only
   * to an instrument whose format the caller knows. Sampler pads can audition
   * a specific slot, including a slice the transport hasn't reached yet. */
  live(track: number, ev: { kind: 'on'; note: number; vel: number } | { kind: 'off'; note: number }
    | { kind: 'data'; data: unknown }, slot?: number): void {
    const ts = this.tracks[track];
    if (!ts) return;
    if (ev.kind === 'on') {
      const audio = slot === undefined ? undefined : this.project.tracks[track]?.slots[slot]?.audio;
      if (audio) {
        const zone = zoneFor(audio, ev.note, this.project.bpm, this.sampleRate);
        if (!zone) return;
        ts.live.push({ t: this.frontier, kind: 'zone', note: ev.note, ...zone });
      } else this.keymapZone(track, ts, ev.note, ev.vel, this.frontier, ts.live);
    }
    ts.live.push({ ...ev, t: this.frontier });
  }

  /** Play a clip once through the loaded instrument without launching a slot or moving the transport. */
  previewNotes(track: number, clip: Pick<Clip, 'notes' | 'lengthTicks'>, bpm = this.project.bpm) {
    const ts = this.tracks[track], ref = this.project.tracks[track]?.instrument;
    if (!ts || !ref) throw new Error('Choose a track with an instrument');
    const p = new NotePreview(ref.id, clip, bpm, this.sampleRate, this.blockFrames, ts.preview);
    ts.preview = p;
    return {
      get start() { return p.start; }, frames: p.frames, get cancelled() { return p.cancelled; },
      // Release at the next block only if it still goes to this instrument.
      stop: () => { p.cancelled = true; },
    };
  }

  /** Multisampling: the zone the track instrument's keymap gives a note, before its note-on. */
  private keymapZone(i: number, ts: TrackState, pitch: number, vel: number, t: number, out: DeviceEvent[]): void {
    const k = this.project.tracks[i]?.instrument?.keymap;
    if (!k || !k.zones.length) return;
    ts.rr ??= new Map();
    const z = keymapZone(k, pitch, vel, ts.rr, this.sampleRate);
    if (z) out.push({ t, kind: 'zone', note: pitch, ...z });
  }

  /** A parameter change for a device instance, at the frontier. */
  param(deviceId: string, id: string, value: number): void {
    let list = this.params.get(deviceId);
    if (!list) { list = []; this.params.set(deviceId, list); }
    list.push({ t: this.frontier, kind: 'param', id, value });
  }

  /** A restored device state supersedes its parameter changes still waiting to be dispatched. */
  discardParams(deviceId: string): void { this.params.delete(deviceId); }

  /** Plan the next block and advance the frontier. Skip pulse generation when the metronome is off. */
  next(includeBeats = true): BlockPlan {
    const fa = this.frontier;
    const fb = fa + this.blockFrames;
    // A project edit added or removed tracks without a reorder: keep one state per track.
    if (this.tracks.length !== this.project.tracks.length) this.reorderTracks(this.project.tracks.map((_, i) => (i < this.tracks.length ? i : -1)));
    const notes: DeviceEvent[][] = this.tracks.map(() => []);
    const beats: Beat[] | undefined = includeBeats ? [] : undefined;
    this.songOut = [];
    // A panic silences what sounded before this block, so it comes first: notes that start in this block are
    // planned after it, and keep their offs.
    if (this.panicPending) {
      this.panicPending = false;
      this.tracks.forEach((ts, i) => {
        notes[i]!.push({ t: fa, kind: 'panic' });
        const rel = ts.sounding.map((s) => ({ s, t: fa }));
        ts.sounding = [];
        this.restore(i, ts, rel, notes[i]!);
      });
    }
    if (this.playing) {
      // A block may hold tempo changes: plan it in sub-windows, each at one tempo.
      const steps = this.tempoSteps();
      let ta = firstTickAtOrAfter(this.seg, fa, this.sampleRate);
      const exact = this.exactScenes;
      for (;;) {
        while (exact?.length && exact[0]!.atTick <= ta) this.applyExactScene(exact.shift()!.row, ta);
        if (steps) {
          this.followLoop(ta);
          const desired = this.tempoFor(steps, ta);
          if (desired !== this.seg.bpm) this.switchSeg(ta, desired);
        }
        const tb = firstTickAtOrAfter(this.seg, fb, this.sampleRate);
        let X = steps ? this.splitAt(steps, ta, tb) : Infinity;
        if (exact?.length) X = Math.min(X, exact[0]!.atTick);
        if (X >= tb) { this.planWindow(ta, tb, notes, beats); break; }
        this.planWindow(ta, X, notes, beats);
        ta = X;
      }
      if (exact?.length === 0) this.exactScenes = null;
    }
    this.tracks.forEach((ts, i) => {
      const out = notes[i]!;
      if (ts.live.length) {
        // Sorting releases first is correct for a retrigger, but a whole tap can
        // arrive before one render. Give that attack one sample before its off.
        const attacks = new Set<number>();
        let t = fa, j = 0;
        for (const e of ts.live) {
          if (e.kind === 'off' && attacks.has(e.note)) {
            if (++t >= fb) break;
            attacks.clear();
          }
          if (e.kind === 'on') {
            attacks.add(e.note);
            (ts.pressed ??= new Set()).add(e.note);
          } else if (e.kind === 'off') ts.pressed?.delete(e.note);
          out.push({ ...e, t });
          j++;
        }
        ts.live = ts.live.slice(j);
      }
      if (ts.preview) {
        const ref = this.project.tracks[i]?.instrument;
        if (ref?.id !== ts.preview.instance) { ts.preview.cancelled = true; ts.preview = undefined; }
        else if (!ts.preview.render(fa, fb, ref, ts.sounding, ts.pressed, out)) ts.preview = undefined;
      }
      out.sort(byTime);
    });
    const params = new Map<string, DeviceEvent[]>();
    for (const [id, list] of this.params) params.set(id, list.map((e) => ({ ...e, t: fa })));
    this.params.clear();
    for (const [id, list] of this.autoOut) params.set(id, [...(params.get(id) ?? []), ...list].sort((a, b) => a.t - b.t));
    this.autoOut.clear();
    this.frontier = fb;
    const playing = this.playing;
    // Groove-only and the last clip has stopped: nothing is left to hear, so the transport stops.
    if (this.grooveOnly && !this.pendingScenes.length && !this.exactScenes?.length && !this.hold() && this.tracks.every((ts) => !ts.playing && !(ts.queued && ts.queued.slot !== null))) this.stop();
    const song = this.songOut;
    const sounding = playing && song.length > 0;
    const timeline = this.tracks.map((ts) => sounding && ts.source === 'timeline');
    return { t0: fa, frames: this.blockFrames, bpm: this.seg.bpm, playing, notes, params, beats: beats ?? [], song, timeline };
  }

  /** Plan transport ticks [ta, tb), all at the current tempo segment. */
  private planWindow(ta: number, tb: number, notes: DeviceEvent[][], beats?: Beat[]): void {
    this.followLoop(ta);
    this.seekAt = null;
    if (this.pendingSeek && this.pendingSeek.atTick < tb) {
      const X = Math.max(this.pendingSeek.atTick, ta);
      this.anchors.push({ t: X, pos: this.pendingSeek.pos, loop: this.loop() });
      if (this.anchors.length > 16) this.anchors.shift();
      this.pendingSeek = null;
      this.seekAt = X;
    }
    this.followAction(ta, tb);
    if (this.pendingScenes.length) {
      this.pendingScenes = this.pendingScenes.filter((q) => {
        if (q.atTick >= tb) return true;
        const X = Math.max(q.atTick, ta);
        if (this.recording && X >= this.songFrom) this.marks.push({ tick: this.songAt(X), row: q.row });
        this.activeScene = { row: q.row, at: X };
        return false;
      });
    }
    this.tracks.forEach((ts, i) => this.trackWindow(i, ts, ta, tb, notes[i]!));
    if (tb > this.songFrom) for (const pc of this.pieces(Math.max(ta, this.songFrom), tb)) this.songOut.push({ frame: frameAt(this.seg, pc.t0, this.sampleRate), tick: pc.s0 });
    this.automate(ta, tb);
    if (!beats) return;
    const map = meterMap(this.project.arrangement?.meter);
    const windows = this.songFrom === Infinity ? [{ t0: ta, t1: tb, s0: ta }] : this.pieces(ta, tb);
    for (const { t0, t1, s0 } of windows) {
      for (const b of map.pulses(s0, s0 + t1 - t0)) {
        beats.push({ frame: frameAt(this.seg, t0 + b.tick - s0, this.sampleRate), accent: b.accent });
      }
    }
  }

  // ---------------------------------------------------------------- tempo map

  /** The compiled tempo map, or null when the timeline has no tempo points (constant tempo, as before). */
  private tempoSteps(): TempoStep[] | null {
    const tempo = this.project.arrangement?.tempo;
    if (!tempo || tempo.length === 0) return null;
    const c = this.tempoCache;
    if (c && c.tempo === tempo && c.bpm === this.project.bpm) return c.steps;
    const steps = compileTempo(tempo, this.project.bpm);
    this.tempoCache = { tempo, bpm: this.project.bpm, steps };
    return steps;
  }

  /** Some track plays from the timeline at transport tick `t` (counting launches that land by then). */
  private timelineActive(t: number): boolean {
    if (t < this.songFrom) return false;
    return this.tracks.some((ts) => (ts.queued && ts.queued.atTick <= t ? !!ts.queued.timeline : ts.source === 'timeline'));
  }

  /** The tempo at transport tick `t`: the tempo map while the timeline plays, else the project bpm. */
  private tempoFor(steps: readonly TempoStep[], t: number): number {
    const bpm = this.project.bpm;
    if (!this.timelineActive(t)) return Math.min(MAX_BPM, Math.max(MIN_BPM, bpm));
    const song = this.pendingSeek && this.pendingSeek.atTick <= t ? this.pendingSeek.pos : this.songAt(t);
    return Math.min(MAX_BPM, Math.max(MIN_BPM, tempoAt(steps, bpm, song)));
  }

  /**
   * The first transport tick in (ta, tb) where the tempo may change: a tempo
   * step, a loop wrap or seek, a launch or a follow action. Else Infinity.
   */
  private splitAt(steps: readonly TempoStep[], ta: number, tb: number): number {
    let X = Infinity;
    const cand = (t: number) => { if (t > ta && t < tb && t < X) X = t; };
    for (const pc of this.pieces(ta, tb)) {
      cand(pc.t0);
      const s = nextTempoStep(steps, pc.s0);
      if (s < pc.s0 + (pc.t1 - pc.t0)) cand(pc.t0 + s - pc.s0);
    }
    if (this.pendingSeek) cand(this.pendingSeek.atTick);
    for (const ts of this.tracks) if (ts.queued) cand(ts.queued.atTick);
    const a = this.activeScene;
    const f = a ? this.project.scenes[a.row]?.follow : undefined;
    if (a && f) cand(a.at + f.bars * this.sceneBarTicks(a.row, a.at));
    return X;
  }

  // ---------------------------------------------------------------- follow actions

  /** Run the landed scene's follow action if it falls due in [ta, tb): its launches land exactly on the due tick. */
  private followAction(ta: number, tb: number): void {
    const a = this.activeScene;
    const f = a ? this.project.scenes[a.row]?.follow : undefined;
    if (!a || !f) return;
    const len = f.bars * this.sceneBarTicks(a.row, a.at);
    if (len <= 0) return;
    let due = a.at + len;
    while (due < ta) due += len; // the follow was edited to something shorter: the next due bar from here
    if (due >= tb) { a.at = due - len; return; }
    // A scene launched by hand that lands by then wins (it becomes the active scene).
    if (this.pendingScenes.some((q) => q.atTick <= due)) return;
    // A track with its own launch (or stop) landing by then keeps it.
    const free = (ts: TrackState | undefined) => !!ts && !(ts.queued && ts.queued.atTick <= due);
    const rnd = mulberry32(((a.row * 73856093) ^ due) >>> 0);
    if (rnd() >= (f.chance ?? 1)) { a.at = due; return; }
    if (f.action === 'stop') {
      for (const ts of this.tracks) if (free(ts)) ts.queued = { slot: null, atTick: due };
      this.activeScene = null;
      return;
    }
    const row = this.followTarget(a.row, f.action, rnd);
    if (row === null) { a.at = due; return; }
    this.pendingScenes.push({ row, atTick: due });
    this.project.tracks.forEach((t, i) => {
      const ts = this.tracks[i];
      if (free(ts)) ts!.queued = { slot: t.slots[row] != null ? row : null, atTick: due };
    });
  }

  private sceneHasClips(row: number): boolean {
    return this.project.tracks.some((t) => t.slots[row] != null);
  }

  /** The scene row a follow action launches (null: none to launch). Next/prev wrap and skip empty rows. */
  private followTarget(row: number, action: Exclude<FollowAction, 'stop'>, rnd: () => number): number | null {
    const n = this.project.scenes.length;
    if (action === 'again') return row;
    if (action === 'first') { for (let r = 0; r < n; r++) if (this.sceneHasClips(r)) return r; return null; }
    if (action === 'next' || action === 'prev') {
      for (let k = 1; k <= n; k++) {
        const r = action === 'next' ? (row + k) % n : (row - k + n * k) % n;
        if (this.sceneHasClips(r)) return r;
      }
      return null;
    }
    const others: number[] = [];
    for (let r = 0; r < n; r++) if (r !== row && this.sceneHasClips(r)) others.push(r);
    if (others.length) return others[Math.floor(rnd() * others.length)]!;
    return this.sceneHasClips(row) ? row : null;
  }

  // ---------------------------------------------------------------- automation

  /** Automation param events for transport [ta, tb), for lanes on tracks playing their timeline. */
  private automate(ta: number, tb: number): void {
    const lanes = this.project.arrangement?.automation;
    if (!lanes || lanes.length === 0 || tb <= this.songFrom) return;
    ta = Math.max(ta, this.songFrom);
    let pieces: Piece[] | undefined;
    for (const lane of lanes) {
      if (lane.points.length === 0) continue;
      const strip = mixStrip(lane.device);
      if (strip !== null) {
        // A strip lane: a track's (or group's) while it plays its timeline, a return's while the song sounds.
        const i = this.project.tracks.findIndex((t) => t.id === strip);
        if (i >= 0 ? this.tracks[i]?.source !== 'timeline' : !(this.project.returns ?? []).some((b) => b.id === strip)) continue;
      } else {
        const i = this.project.tracks.findIndex((t) => t.instrument?.id === lane.device || t.effects.some((fx) => fx.id === lane.device));
        if (i < 0 || this.tracks[i]?.source !== 'timeline') continue;
      }
      const key = autoKey(lane.device, lane.param);
      let out = this.autoOut.get(lane.device);
      pieces ??= this.pieces(ta, tb);
      for (const pc of pieces) {
        const sEnd = pc.s0 + (pc.t1 - pc.t0);
        const ticks = [pc.s0];
        for (const p of lane.points) if (p.tick > pc.s0 && p.tick < sEnd) ticks.push(p.tick);
        for (let s = (Math.floor(pc.s0 / AUTO_STEP) + 1) * AUTO_STEP; s < sEnd; s += AUTO_STEP) ticks.push(s);
        ticks.sort((x, y) => x - y);
        let prev = -1;
        for (const s of ticks) {
          if (s === prev) continue;
          prev = s;
          const v = autoValue(lane.points, s);
          if (this.autoLast.get(key) === v) continue;
          this.autoLast.set(key, v);
          if (!out) { out = []; this.autoOut.set(lane.device, out); }
          out.push({ t: frameAt(this.seg, pc.t0 + s - pc.s0, this.sampleRate), kind: 'param', id: lane.param, value: v });
        }
      }
    }
  }

  private clipAt(track: number, slot: number): Clip | null {
    return this.project.tracks[track]?.slots[slot] ?? null;
  }

  private trackWindow(i: number, ts: TrackState, ta: number, tb: number, out: DeviceEvent[]): void {
    let cursor = ta;
    const sk = this.seekAt;
    if (sk !== null && ts.source === 'timeline' && !(ts.queued && ts.queued.atTick <= sk)) {
      // A seek: the old song position up to it, its notes released there, the new one from it.
      this.sourceOns(i, ts, cursor, sk, out);
      this.emitOffs(i, ts, sk, out);
      this.emitOffsBefore(i, ts, sk, out);
      ts.since = sk;
      cursor = sk;
    }
    if (ts.queued && ts.queued.atTick < tb) {
      const X = Math.max(ts.queued.atTick, cursor);
      this.sourceOns(i, ts, cursor, X, out);
      this.emitOffs(i, ts, X, out);
      this.emitOffsBefore(i, ts, X, out);
      const q = ts.queued;
      if (q.timeline) {
        ts.source = 'timeline';
        ts.playing = null;
      } else {
        ts.source = 'session';
        ts.playing = q.slot !== null && this.clipAt(i, q.slot) ? { slot: q.slot, startTick: X } : null;
      }
      ts.since = X;
      ts.queued = null;
      ts.history.push({ frame: frameAt(this.seg, X, this.sampleRate), slot: ts.playing?.slot ?? null, startTick: X, source: ts.source });
      if (ts.history.length > 16) ts.history.shift();
      if (this.recording) {
        this.closeTake(i, ts, X);
        // No take before the song sounds: a groove-only run has no song position to put it at.
        if (ts.playing && X >= this.songFrom) this.openTake(ts, ts.playing.slot, X, 0);
      }
      cursor = X;
    }
    if (ts.source === 'session' && ts.playing && !this.clipAt(i, ts.playing.slot)) {
      // The playing clip was deleted: stop the track here.
      this.emitOffs(i, ts, cursor, out);
      ts.history.push({ frame: frameAt(this.seg, cursor, this.sampleRate), slot: null, startTick: cursor, source: 'session' });
      ts.playing = null;
      this.closeTake(i, ts, cursor);
    }
    if (ts.source === 'timeline') this.releaseOrphans(i, ts, cursor, out);
    this.sourceOns(i, ts, cursor, tb, out);
    this.emitOffsBefore(i, ts, tb, out);
  }

  /** Keep lifecycle boundaries on the same transport as notes, even for an
   * empty first bar, a queued stop, a region edge or a timeline wrap. */
  private torusWindow(i: number, ts: TrackState, from: number, to: number, out: DeviceEvent[]): void {
    if (to <= from || (!ts.torus && this.project.tracks[i]?.instrument?.kind !== 'torus')) return;
    let cursor = from;
    const send = (tick: number, command: TorusCommand) => {
      out.push({ kind: 'data', t: frameAt(this.seg, tick, this.sampleRate), data: command });
    };
    const stop = () => {
      if (ts.torus) send(cursor, { action: 'stop' });
      ts.torus = undefined;
    };
    const span = (clip: Clip | null, start: number, end: number, local: number, source: string) => {
      const pattern = clip?.torus;
      if (!clip || !pattern?.events.length || start >= end || this.project.tracks[i]?.instrument?.kind !== 'torus') return;
      if (cursor < start || ts.torus?.source !== source) stop();
      cursor = start;
      const length = clip.lengthTicks;
      while (cursor < end) {
        const base = cursor - local % length;
        // Once leaves the world running after the first pass. Keep ownership
        // until stop or a new source, including across timeline loop wraps.
        // A live first take can already be sounding before ts.torus exists.
        if (pattern.once && (ts.source === 'session' ? local >= length : ts.torus && ts.torus.base !== base)) {
          cursor = end;
          return;
        }
        const limit = Math.min(end, base + length);
        // The first overdub into an empty playing clip is already sounding
        // live. Take ownership at the next downbeat, never halfway through it.
        if (!ts.torus && cursor !== base && source.startsWith('session:')) {
          local += limit - cursor;
          cursor = limit;
          continue;
        }
        if (!ts.torus || ts.torus.base !== base) {
          // A live overdub must leave room for entries later in this loop.
          const reserved = new Set<number>();
          for (const e of pattern.events) {
            if (e.action === 'snapshot') for (const b of e.bodies) reserved.add(b.slot);
            else if ('body' in e) reserved.add(e.body.slot);
          }
          send(cursor, { action: 'begin', mode: pattern.mode, scene: pattern.initial, reserved: [...reserved] });
          ts.torus = { source, base };
        }
        for (const event of pattern.events) {
          const t = base + swingTick(event.tick, this.project.swing);
          if (t >= cursor && t < limit) send(t, event);
        }
        local += limit - cursor;
        cursor = limit;
      }
    };
    if (ts.source === 'session') {
      const p = ts.playing;
      if (p) span(this.clipAt(i, p.slot), from, to, from - p.startTick, 'session:' + p.startTick);
    } else {
      const lane = this.project.arrangement?.lanes[i] ?? [];
      for (const pc of this.pieces(from, to)) {
        for (const r of lane) {
          const start = Math.max(pc.s0, r.startTick);
          const end = Math.min(pc.s0 + pc.t1 - pc.t0, regionEnd(r));
          if (start < end) span(r.clip ?? this.clipAt(i, r.slot), pc.t0 + start - pc.s0, pc.t0 + end - pc.s0,
            start - r.startTick + r.offsetTicks, r.id);
        }
      }
    }
    if (cursor < to) stop();
  }

  /** Note-ons in [from, to) from whatever the track plays now. */
  private sourceOns(i: number, ts: TrackState, from: number, to: number, out: DeviceEvent[]): void {
    if (ts.source !== 'session') {
      // The timeline is silent until the song sounds (groove-only).
      from = Math.max(from, this.songFrom);
      if (from >= to) return;
    }
    this.torusWindow(i, ts, from, to, out);
    if (ts.source === 'session') { if (ts.playing) this.emitOns(i, ts, ts.playing, from, to, out); }
    else this.timelineOns(i, ts, from, to, out);
  }

  // ---------------------------------------------------------------- song position

  private loop(): Anchor['loop'] {
    const l = this.project.arrangement?.loop;
    return !this.ignoreLoop && l && l.on && l.endTick > l.startTick ? { start: l.startTick, end: l.endTick } : null;
  }

  /** The loop brace changed while playing: re-anchor at `X` so the song position never jumps backwards in time already decided. */
  private followLoop(X: number): void {
    const a = this.anchors[this.anchors.length - 1]!;
    const l = this.loop();
    if (l?.start === a.loop?.start && l?.end === a.loop?.end) return;
    this.anchors.push({ t: X, pos: this.songAt(X), loop: l });
    if (this.anchors.length > 16) this.anchors.shift();
  }

  private anchorAt(t: number): Anchor {
    for (let i = this.anchors.length - 1; i > 0; i--) if (this.anchors[i]!.t <= t) return this.anchors[i]!;
    return this.anchors[0]!;
  }

  /** The song tick at transport tick `t`. */
  songAt(t: number): number {
    const a = this.anchorAt(t);
    const p = a.pos + (t - a.t);
    const l = a.loop;
    if (!l || a.pos >= l.end || p < l.end) return p;
    return l.start + ((p - l.end) % (l.end - l.start));
  }

  /** Linear pieces of the song map over transport [A, B). */
  private pieces(A: number, B: number): Piece[] {
    const out: Piece[] = [];
    for (let j = 0; j < this.anchors.length; j++) {
      const a = this.anchors[j]!;
      const lo = j === 0 ? A : Math.max(A, a.t);
      const hi = j + 1 < this.anchors.length ? Math.min(B, this.anchors[j + 1]!.t) : B;
      if (lo >= hi) continue;
      const l = a.loop;
      if (!l || a.pos >= l.end) { out.push({ t0: lo, t1: hi, s0: a.pos + (lo - a.t), cap: Infinity }); continue; }
      let t = lo;
      while (t < hi) {
        const s = this.songAt(t);
        const t1 = Math.min(hi, t + (l.end - s));
        out.push({ t0: t, t1, s0: s, cap: l.end });
        t = t1;
      }
    }
    return out;
  }

  /** Release timeline notes whose region was deleted. */
  private releaseOrphans(i: number, ts: TrackState, X: number, out: DeviceEvent[]): void {
    if (!ts.sounding.some((s) => s.region)) return;
    const lane = this.project.arrangement?.lanes[i] ?? [];
    const t = frameAt(this.seg, X, this.sampleRate);
    const keep: Sounding[] = [];
    const rel: Released[] = [];
    for (const s of ts.sounding) {
      if (s.region && s.offTick > X && !lane.some((r) => r.id === s.region)) { out.push({ t, kind: 'off', note: s.pitch }); rel.push({ s, t }); }
      else keep.push(s);
    }
    ts.sounding = keep;
    this.restore(i, ts, rel, out);
  }

  /**
   * Note-ons from the track's timeline lane with (swung) transport tick in
   * [from, to). Swing is applied on the song grid; a note swung to or past the
   * end of its region or of the loop plays unswung. A note is cut at its
   * region's end and at a loop wrap.
   */
  private timelineOns(i: number, ts: TrackState, from: number, to: number, out: DeviceEvent[]): void {
    const lane = this.project.arrangement?.lanes[i];
    if (!lane || lane.length === 0 || to <= from) return;
    const swing = this.project.swing;
    const hits: { T: number; n: Note; off: number; r: Region; clip: Clip }[] = [];
    for (const pc of this.pieces(Math.max(ts.since, from - SWING_MAX), to)) {
      const sEnd = pc.s0 + (pc.t1 - pc.t0);
      for (const r of lane) {
        const clip = r.clip ?? this.clipAt(i, r.slot);
        if (!clip || clip.lengthTicks <= 0) continue;
        const R1 = regionEnd(r);
        const sa = Math.max(pc.s0, r.startTick);
        const sb = Math.min(sEnd, R1);
        if (sa >= sb) continue;
        const L = clip.lengthTicks;
        const base0 = r.startTick - r.offsetTicks;
        const cap = Math.min(R1, pc.cap);
        for (let k = Math.floor((sa - base0) / L) - 1, kMax = Math.floor((sb - 1 - base0) / L); k <= kMax; k++) {
          for (const n of clip.notes) {
            if (n.tick < 0 || n.tick >= L || n.dur <= 0) continue;
            const s = base0 + k * L + n.tick;
            if (s < sa || s >= sb) continue;
            let sw = swingTick(s, swing);
            if (sw >= cap) sw = s;
            const T = pc.t0 + (sw - pc.s0);
            if (T < from || T >= to) continue;
            hits.push({ T, n, off: T + Math.min(n.dur, cap - sw), r, clip });
          }
        }
      }
    }
    hits.sort((a, b) => a.T - b.T || a.n.pitch - b.n.pitch);
    for (const h of hits) this.noteOn(i, ts, h.n, h.T, h.off, out, h.r.id, h.clip);
  }

  /** Note-ons of a looping clip with start tick in [from, to). */
  private emitOns(i: number, ts: TrackState, p: Playing, from: number, to: number, out: DeviceEvent[]): void {
    const clip = this.clipAt(i, p.slot);
    if (!clip || clip.lengthTicks <= 0 || to <= from) return;
    const L = clip.lengthTicks;
    const kMin = Math.max(0, Math.floor((from - p.startTick - SWING_MAX) / L));
    const kMax = Math.floor((to - 1 - p.startTick) / L);
    const swing = this.project.swing;
    for (let k = kMin; k <= kMax; k++) {
      const base = p.startTick + k * L;
      for (const n of clip.notes) {
        if (n.tick < 0 || n.tick >= L || n.dur <= 0) continue;
        const s = swingTick(base + n.tick, swing);
        if (s < from || s >= to || s < p.startTick) continue;
        this.noteOn(i, ts, n, s, s + n.dur, out, undefined, clip);
      }
    }
  }

  /** Sound note `n` at tick `s` until `offTick`. */
  private noteOn(i: number, ts: TrackState, n: Note, s: number, offTick: number, out: DeviceEvent[], region?: string, clip?: Clip): void {
    const t = frameAt(this.seg, s, this.sampleRate);
    // Retriggering a sounding pitch releases it first, at the same frame.
    const idx = ts.sounding.findIndex((x) => x.pitch === n.pitch);
    let prev: Sounding | undefined;
    if (idx >= 0) { out.push({ t, kind: 'off', note: n.pitch }); prev = ts.sounding.splice(idx, 1)[0]; }
    const locks = this.emitNoteFx(i, n, t, out);
    if (clip?.audio) {
      const z = zoneFor(clip.audio, n.pitch, this.project.bpm, this.sampleRate);
      if (z) out.push({ t, kind: 'zone', note: n.pitch, ...z });
    } else this.keymapZone(i, ts, n.pitch, n.vel, t, out);
    out.push({ t, kind: 'on', note: n.pitch, vel: n.vel });
    ts.sounding.push({ pitch: n.pitch, offTick, on: t, ...(locks ? { locks } : {}), ...(region ? { region } : {}) });
    // After the new note is sounding, so a lock it re-takes is not restored.
    if (prev) this.restore(i, ts, [{ s: prev, t }], out);
  }

  /** Emit a note's p-locks (as param events) and note FX at its note-on frame. Returns the locked param ids. */
  private emitNoteFx(i: number, n: Note, t: number, out: DeviceEvent[]): string[] | undefined {
    if (!n.fx || n.fx.length === 0) return undefined;
    const dev = this.project.tracks[i]?.instrument?.id;
    let locks: string[] | undefined;
    for (const f of n.fx) {
      if (!f.id.startsWith('p:')) continue;
      const pid = f.id.slice(2);
      if (!dev || this.baseParam(dev, pid) === undefined) continue;
      out.push({ t, kind: 'param', id: pid, value: f.value });
      locks ??= [];
      if (!locks.includes(pid)) locks.push(pid);
    }
    for (const f of n.fx) if (!f.id.startsWith('p:')) out.push({ t, kind: 'fx', note: n.pitch, id: f.id, value: f.value });
    return locks;
  }

  /**
   * After `released` notes left `ts.sounding`: restore the base value of each
   * param they locked that no still-sounding note (one whose on frame is at or
   * before the release) locks, at the latest release frame among the notes that
   * locked it.
   */
  private restore(i: number, ts: TrackState, released: readonly Released[], out: DeviceEvent[]): void {
    let latest: Map<string, number> | undefined;
    for (const r of released) {
      for (const pid of r.s.locks ?? []) {
        latest ??= new Map();
        latest.set(pid, Math.max(latest.get(pid) ?? -Infinity, r.t));
      }
    }
    if (!latest) return;
    const dev = this.project.tracks[i]?.instrument?.id;
    if (!dev) return;
    for (const [pid, t] of latest) {
      if (ts.sounding.some((s) => s.on <= t && s.locks?.includes(pid))) continue;
      // Back to the automation's value where a lane drives the param, else to the knob.
      const v = this.autoLast.get(autoKey(dev, pid)) ?? this.baseParam(dev, pid);
      if (v !== undefined) out.push({ t, kind: 'param', id: pid, value: v });
    }
  }

  /** Release notes whose off tick falls before `tb`. */
  private emitOffsBefore(i: number, ts: TrackState, tb: number, out: DeviceEvent[]): void {
    const keep: Sounding[] = [];
    const rel: Released[] = [];
    for (const s of ts.sounding) {
      if (s.offTick < tb) {
        const t = frameAt(this.seg, s.offTick, this.sampleRate);
        out.push({ t, kind: 'off', note: s.pitch });
        rel.push({ s, t });
      } else keep.push(s);
    }
    ts.sounding = keep;
    this.restore(i, ts, rel, out);
  }

  /** Release every sounding note at tick X (clip change or stop). */
  private emitOffs(i: number, ts: TrackState, X: number, out: DeviceEvent[]): void {
    const t = frameAt(this.seg, X, this.sampleRate);
    const keep: Sounding[] = [];
    const rel: Released[] = [];
    for (const s of ts.sounding) {
      if (s.offTick <= X) keep.push(s); // ends on its own at or before X
      else { out.push({ t, kind: 'off', note: s.pitch }); rel.push({ s, t }); }
    }
    ts.sounding = keep;
    this.restore(i, ts, rel, out);
  }

  // ---------------------------------------------------------------- UI queries (by audible frame)

  /** Tick sounding at an audible frame, or null when stopped. */
  tickAtFrame(frame: number): number | null {
    if (!this.playing) return null;
    let seg = this.seg;
    for (let i = this.prevSegs.length - 1; i >= 0 && frame < seg.frame0; i--) seg = this.prevSegs[i]!;
    if (frame < seg.frame0) return null;
    return tickAt(seg, frame, this.sampleRate);
  }

  /** Song tick sounding at an audible frame, or null when stopped. */
  songTickAtFrame(frame: number): number | null {
    const t = this.tickAtFrame(frame);
    return t === null || t < this.songFrom ? null : this.songAt(t);
  }

  /**
   * Where a frame of the current run, or of the last one once stopped, falls: its transport tick and, when the
   * song sounded there, its song tick. Unlike `tickAtFrame` it still answers after a stop, so a device reply that
   * arrives late (a report for a block planned just before the stop) finds its place. Null before any run, or
   * for a frame before the run started.
   */
  positionAt(frame: number): { transport: number; song: number | null } | null {
    if (!this.ran) return null;
    let seg = this.seg;
    for (let i = this.prevSegs.length - 1; i >= 0 && frame < seg.frame0; i--) seg = this.prevSegs[i]!;
    if (frame < seg.frame0) return null;
    const t = tickAt(seg, frame, this.sampleRate);
    return { transport: t, song: t < this.songFrom ? null : this.songAt(t) };
  }

  /**
   * What a track sounds like at an audible frame: playing slot, its start tick,
   * the source it plays from, and any pending launch (`queued`; `back` when the
   * pending change hands it back to the timeline).
   */
  trackAt(track: number, frame: number): { slot: number | null; startTick: number; queued: number | null | undefined; source: Source; back: boolean } {
    const ts = this.tracks[track];
    if (!ts) return { slot: null, startTick: 0, queued: undefined, source: 'timeline', back: false };
    let slot: number | null = null;
    let startTick = 0;
    let source: Source | undefined;
    let pending: Transition | undefined;
    for (const h of ts.history) {
      if (h.frame <= frame) { slot = h.slot; startTick = h.startTick; source = h.source; } else { pending ??= h; }
    }
    // No change heard yet: every track starts on its timeline.
    source ??= pending ? 'timeline' : ts.source;
    const back = ts.queued ? !!ts.queued.timeline : !!pending && pending.source === 'timeline' && source === 'session';
    const queued = ts.queued ? (ts.queued.timeline ? undefined : ts.queued.slot) : pending && pending.source === 'session' ? pending.slot : undefined;
    return { slot, startTick, queued, source, back };
  }
}

/** An automation lane's value at song tick `s`: linear between points, held before the first and after the last. */
export function autoValue(points: readonly AutoPoint[], s: number): number {
  const first = points[0];
  if (!first) return 0;
  if (s <= first.tick) return first.value;
  for (let j = 1; j < points.length; j++) {
    const b = points[j]!;
    if (s < b.tick) {
      const a = points[j - 1]!;
      return a.value + ((b.value - a.value) * (s - a.tick)) / (b.tick - a.tick);
    }
  }
  return points[points.length - 1]!.value;
}

/** Deterministic PRNG (mulberry32) for follow-action chance and ANY. */
function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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
