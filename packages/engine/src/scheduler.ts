import type { DeviceEvent } from '@wubl/protocol';
import type { Clip, Note, Project } from './project.ts';
import { PPQ, TICKS_PER_BAR, firstTickAtOrAfter, frameAt, quantizeUp, swingTick, tickAt, type TempoSegment } from './time.ts';

/** A metronome beat inside a planned block (4/4; `accent` on the first beat of a bar). */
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
  /** Quarter-note beats whose frame lies in [t0, t0 + frames), while playing. */
  readonly beats: readonly Beat[];
}

/** A sounding clip note: its on frame, and the instrument param ids it locked (p-locks). */
interface Sounding { readonly pitch: number; readonly offTick: number; readonly on: number; readonly locks?: readonly string[] }
interface Released { readonly s: Sounding; readonly t: number }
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
 *
 * Note FX and parameter locks: a clip note's `fx` entries are emitted at its
 * note-on frame, ordered param (locks) → fx → on. A lock (`p:<paramId>`) is a
 * plain `param` event to the track's instrument; when the note is released
 * (by any path: its off, a retrigger, a clip change, stop or panic) the base
 * value from `baseParam` is restored at the release frame, unless another
 * still-sounding note holds a lock on the same param. Overlapping locks on one
 * param are last-writer-wins, and the base comes back only when the last of
 * them ends. Locks never touch the project's params.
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
  /**
   * Base (unlocked) value of an instrument param, used to restore after a
   * p-lock. Return undefined for an unknown param: the lock is then skipped.
   */
  baseParam: (deviceId: string, paramId: string) => number | undefined = () => undefined;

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
    this.tracks.forEach((ts, i) => {
      const rel: Released[] = [];
      for (const s of ts.sounding) { ts.live.push({ t: this.frontier, kind: 'off', note: s.pitch }); rel.push({ s, t: this.frontier }); }
      ts.sounding = [];
      this.restore(i, ts, rel, ts.live);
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
    const beats: Beat[] = [];
    if (this.playing) {
      const ta = firstTickAtOrAfter(this.seg, fa, this.sampleRate);
      const tb = firstTickAtOrAfter(this.seg, fb, this.sampleRate);
      this.tracks.forEach((ts, i) => this.trackWindow(i, ts, ta, tb, notes[i]!));
      for (let k = Math.max(0, Math.ceil(ta / PPQ)) * PPQ; k < tb; k += PPQ) {
        beats.push({ frame: frameAt(this.seg, k, this.sampleRate), accent: k % TICKS_PER_BAR === 0 });
      }
    }
    const panic = this.panicPending;
    this.panicPending = false;
    this.tracks.forEach((ts, i) => {
      const out = notes[i]!;
      for (const e of ts.live) out.push({ ...e, t: fa });
      ts.live = [];
      if (panic) {
        out.push({ t: fa, kind: 'panic' });
        const rel = ts.sounding.map((s) => ({ s, t: fa }));
        ts.sounding = [];
        this.restore(i, ts, rel, out);
      }
      out.sort(byTime);
    });
    const params = new Map<string, DeviceEvent[]>();
    for (const [id, list] of this.params) params.set(id, list.map((e) => ({ ...e, t: fa })));
    this.params.clear();
    this.frontier = fb;
    return { t0: fa, frames: this.blockFrames, bpm: this.seg.bpm, playing: this.playing, notes, params, beats };
  }

  private clipAt(track: number, slot: number): Clip | null {
    return this.project.tracks[track]?.slots[slot] ?? null;
  }

  private trackWindow(i: number, ts: TrackState, ta: number, tb: number, out: DeviceEvent[]): void {
    let cursor = ta;
    if (ts.queued && ts.queued.atTick < tb) {
      const X = Math.max(ts.queued.atTick, ta);
      if (ts.playing) this.emitOns(i, ts, ts.playing, ta, X, out);
      this.emitOffs(i, ts, X, out);
      this.emitOffsBefore(i, ts, X, out);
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
        this.emitOffs(i, ts, cursor, out);
        ts.history.push({ frame: frameAt(this.seg, cursor, this.sampleRate), slot: null, startTick: cursor });
        ts.playing = null;
      } else {
        this.emitOns(i, ts, ts.playing, cursor, tb, out);
      }
    }
    this.emitOffsBefore(i, ts, tb, out);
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
        let prev: Sounding | undefined;
        if (idx >= 0) { out.push({ t, kind: 'off', note: n.pitch }); prev = ts.sounding.splice(idx, 1)[0]; }
        const locks = this.emitNoteFx(i, n, t, out);
        out.push({ t, kind: 'on', note: n.pitch, vel: n.vel });
        ts.sounding.push(locks ? { pitch: n.pitch, offTick: s + n.dur, on: t, locks } : { pitch: n.pitch, offTick: s + n.dur, on: t });
        // After the new note is sounding, so a lock it re-takes is not restored.
        if (prev) this.restore(i, ts, [{ s: prev, t }], out);
      }
    }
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
      const v = this.baseParam(dev, pid);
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
  return eventRank(a) - eventRank(b);
}

/** Order of events sharing a frame: panic, off, param (incl. p-locks and restores), fx, on. */
export function eventRank(e: DeviceEvent): number {
  return e.kind === 'panic' ? 0 : e.kind === 'off' ? 1 : e.kind === 'param' ? 2 : e.kind === 'fx' ? 3 : 4;
}

/** Merge two event lists into one sorted by frame then `eventRank` (stable). */
export function mergeEvents(a: readonly DeviceEvent[], b: readonly DeviceEvent[] | undefined): DeviceEvent[] {
  if (!b || b.length === 0) return a as DeviceEvent[];
  return [...a, ...b].sort(byTime);
}
