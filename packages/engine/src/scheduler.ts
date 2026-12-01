import type { DeviceEvent } from '@wubl/protocol';
import type { Clip, Project } from './project.ts';
import { firstTickAtOrAfter, frameAt, quantizeUp, swingTick, tickAt, type TempoSegment } from './time.ts';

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
}

interface Sounding { readonly pitch: number; readonly offTick: number }
interface Playing { readonly slot: number; readonly startTick: number }
interface Queued { readonly slot: number | null; readonly atTick: number }
/** A clip state change as heard: from `frame` on, `slot` plays (null = stopped). */
export interface Transition { readonly frame: number; readonly slot: number | null; readonly startTick: number }

interface TrackState {
  playing: Playing | null;
  queued: Queued | null;
  sounding: Sounding[];
  live: DeviceEvent[];
  history: Transition[];
}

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
 */
export class Scheduler {
  readonly sampleRate: number;
  readonly blockFrames: number;
  project: Project;
  playing = false;
  frontier = 0;
  private seg: TempoSegment;
  private prevSegs: TempoSegment[] = [];
  private readonly tracks: TrackState[];
  private readonly params = new Map<string, DeviceEvent[]>();
  private panicPending = false;

  constructor(project: Project, sampleRate: number, blockFrames: number) {
    this.project = project;
    this.sampleRate = sampleRate;
    this.blockFrames = blockFrames;
    this.seg = { tick0: 0, frame0: 0, bpm: project.bpm };
    this.tracks = project.tracks.map(() => ({ playing: null, queued: null, sounding: [], live: [], history: [] }));
  }

  get bpm(): number { return this.seg.bpm; }

  /** Start the transport at the frontier (tick 0 sounds at the next block not yet requested). */
  play(): void {
    if (this.playing) return;
    this.playing = true;
    this.prevSegs = [];
    this.seg = { tick0: 0, frame0: this.frontier, bpm: this.project.bpm };
  }

  /** Stop the transport: every clip stops and every sounding note is released at the frontier. */
  stop(): void {
    if (!this.playing) return;
    const X = firstTickAtOrAfter(this.seg, this.frontier, this.sampleRate);
    this.tracks.forEach((ts) => {
      for (const s of ts.sounding) ts.live.push({ t: this.frontier, kind: 'off', note: s.pitch });
      ts.sounding = [];
      if (ts.playing) ts.history.push({ frame: this.frontier, slot: null, startTick: X });
      ts.playing = null;
      ts.queued = null;
    });
    this.playing = false;
  }

  /** Silence everything at the frontier (all devices receive `panic`). */
  panic(): void { this.panicPending = true; }

  setBpm(bpm: number): void {
    const b = Math.min(300, Math.max(20, bpm));
    if (!this.playing) { this.seg = { ...this.seg, bpm: b }; return; }
    const X = firstTickAtOrAfter(this.seg, this.frontier, this.sampleRate);
    const next = { tick0: X, frame0: frameAt(this.seg, X, this.sampleRate), bpm: b };
    this.prevSegs.push(this.seg);
    if (this.prevSegs.length > 8) this.prevSegs.shift();
    this.seg = next;
  }

  /**
   * Launch a slot (null = stop the track). Quantised to the project's launch
   * quantum at or after the frontier. Launching while stopped starts the
   * transport with this clip at tick 0.
   */
  launch(track: number, slot: number | null): void {
    const ts = this.tracks[track];
    if (!ts) return;
    if (!this.playing) {
      if (slot === null) return;
      ts.queued = { slot, atTick: 0 };
      this.play();
      return;
    }
    const now = firstTickAtOrAfter(this.seg, this.frontier, this.sampleRate);
    ts.queued = { slot, atTick: quantizeUp(now, this.project.launchQuantum) };
  }

  /** Launch a whole row; tracks with an empty slot stop. */
  launchScene(row: number): void {
    const wasPlaying = this.playing;
    this.project.tracks.forEach((t, i) => {
      const has = t.slots[row] != null;
      if (!wasPlaying) {
        if (has) this.tracks[i]!.queued = { slot: row, atTick: 0 };
      } else {
        this.launch(i, has ? row : null);
      }
    });
    if (!wasPlaying) this.play();
  }

  /** A live note (keyboard, MIDI) for a track's instrument, at the frontier. */
  live(track: number, ev: { kind: 'on'; note: number; vel: number } | { kind: 'off'; note: number }): void {
    this.tracks[track]?.live.push({ ...ev, t: this.frontier });
  }

  /** A parameter change for a device instance, at the frontier. */
  param(deviceId: string, id: string, value: number): void {
    let list = this.params.get(deviceId);
    if (!list) { list = []; this.params.set(deviceId, list); }
    list.push({ t: this.frontier, kind: 'param', id, value });
  }

  /** Plan the next block and advance the frontier. */
  next(): BlockPlan {
    const fa = this.frontier;
    const fb = fa + this.blockFrames;
    const notes: DeviceEvent[][] = this.tracks.map(() => []);
    if (this.playing) {
      const ta = firstTickAtOrAfter(this.seg, fa, this.sampleRate);
      const tb = firstTickAtOrAfter(this.seg, fb, this.sampleRate);
      this.tracks.forEach((ts, i) => this.trackWindow(i, ts, ta, tb, notes[i]!));
    }
    const panic = this.panicPending;
    this.panicPending = false;
    this.tracks.forEach((ts, i) => {
      const out = notes[i]!;
      for (const e of ts.live) out.push({ ...e, t: fa });
      ts.live = [];
      if (panic) { out.push({ t: fa, kind: 'panic' }); ts.sounding = []; }
      out.sort(byTime);
    });
    const params = new Map<string, DeviceEvent[]>();
    for (const [id, list] of this.params) params.set(id, list.map((e) => ({ ...e, t: fa })));
    this.params.clear();
    this.frontier = fb;
    return { t0: fa, frames: this.blockFrames, bpm: this.seg.bpm, playing: this.playing, notes, params };
  }

  private clipAt(track: number, slot: number): Clip | null {
    return this.project.tracks[track]?.slots[slot] ?? null;
  }

  private trackWindow(i: number, ts: TrackState, ta: number, tb: number, out: DeviceEvent[]): void {
    let cursor = ta;
    if (ts.queued && ts.queued.atTick < tb) {
      const X = Math.max(ts.queued.atTick, ta);
      if (ts.playing) this.emitOns(i, ts, ts.playing, ta, X, out);
      this.emitOffs(ts, X, out, true);
      this.emitOffsBefore(ts, X, out);
      const slot = ts.queued.slot;
      ts.playing = slot !== null && this.clipAt(i, slot) ? { slot, startTick: X } : null;
      ts.queued = null;
      ts.history.push({ frame: frameAt(this.seg, X, this.sampleRate), slot: ts.playing?.slot ?? null, startTick: X });
      if (ts.history.length > 16) ts.history.shift();
      cursor = X;
    }
    if (ts.playing) {
      if (!this.clipAt(i, ts.playing.slot)) {
        // The playing clip was deleted: stop the track here.
        this.emitOffs(ts, cursor, out, true);
        ts.history.push({ frame: frameAt(this.seg, cursor, this.sampleRate), slot: null, startTick: cursor });
        ts.playing = null;
      } else {
        this.emitOns(i, ts, ts.playing, cursor, tb, out);
      }
    }
    this.emitOffsBefore(ts, tb, out);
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
        const t = frameAt(this.seg, s, this.sampleRate);
        // Retriggering a sounding pitch releases it first, at the same frame.
        const idx = ts.sounding.findIndex((x) => x.pitch === n.pitch);
        if (idx >= 0) { out.push({ t, kind: 'off', note: n.pitch }); ts.sounding.splice(idx, 1); }
        out.push({ t, kind: 'on', note: n.pitch, vel: n.vel });
        ts.sounding.push({ pitch: n.pitch, offTick: s + n.dur });
      }
    }
  }

  /** Release notes whose off tick falls before `tb`. */
  private emitOffsBefore(ts: TrackState, tb: number, out: DeviceEvent[]): void {
    const keep: Sounding[] = [];
    for (const s of ts.sounding) {
      if (s.offTick < tb) out.push({ t: frameAt(this.seg, s.offTick, this.sampleRate), kind: 'off', note: s.pitch });
      else keep.push(s);
    }
    ts.sounding = keep;
  }

  /** Release every sounding note at tick X (clip change or stop). */
  private emitOffs(ts: TrackState, X: number, out: DeviceEvent[], all: boolean): void {
    if (!all) return;
    const t = frameAt(this.seg, X, this.sampleRate);
    const keep: Sounding[] = [];
    for (const s of ts.sounding) {
      if (s.offTick <= X) keep.push(s); // ends on its own at or before X
      else out.push({ t, kind: 'off', note: s.pitch });
    }
    ts.sounding = keep;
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

  /** What a track sounds like at an audible frame: playing slot, its start tick, and any pending launch. */
  trackAt(track: number, frame: number): { slot: number | null; startTick: number; queued: number | null | undefined } {
    const ts = this.tracks[track];
    if (!ts) return { slot: null, startTick: 0, queued: undefined };
    let slot: number | null = null;
    let startTick = 0;
    let pending: Transition | undefined;
    for (const h of ts.history) {
      if (h.frame <= frame) { slot = h.slot; startTick = h.startTick; } else { pending ??= h; }
    }
    const queued = ts.queued ? ts.queued.slot : pending ? pending.slot : undefined;
    return { slot, startTick, queued };
  }
}

function byTime(a: DeviceEvent, b: DeviceEvent): number {
  if (a.t !== b.t) return a.t - b.t;
  const rank = (e: DeviceEvent) => (e.kind === 'panic' ? 0 : e.kind === 'off' ? 1 : e.kind === 'param' ? 2 : 3);
  return rank(a) - rank(b);
}
