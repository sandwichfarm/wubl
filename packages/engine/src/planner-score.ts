import type { AutoLane, Region } from './arrangement.ts';
import { mixStrip } from './arrangement.ts';
import type { Planner } from './generated/engine.js';
import type { Project, Track, Clip, Note } from './project.ts';

/**
 * Project objects stay immutable and keep their identities in the editor.
 * The resident score receives just the fields playback can observe. PCM,
 * device state and arbitrary guest payloads never cross this boundary.
 */
export class PlaybackScore {
  private readonly ids = new Map<string, number>();
  // Region IDs only participate in ownership checks. Keep them out of the
  // dense device table used by the automation channels.
  private readonly regions = new Map<string, number>();
  readonly names = [''];
  private limit = 512;
  private readonly planner: Planner;

  constructor(planner: Planner) { this.planner = planner; }

  key(name: string): number {
    let n = this.ids.get(name);
    if (n === undefined) {
      n = this.names.push(name) - 1;
      this.ids.set(name, n);
    }
    return n;
  }

  update(p: Project, prev?: Project): void {
    if (p === prev) return;
    let before = this.ids.size + this.regions.size;
    if (before >= this.limit && this.planner.recycle_score()) {
      // PlanReader retains this array. Reuse it only after Rust has drained
      // any releases and restores still referencing a previous project.
      this.ids.clear();
      this.regions.clear();
      this.names.length = 1;
      before = 0;
      prev = undefined;
    }
    const a = p.arrangement, b = prev?.arrangement;
    this.transport(p, prev);
    if (a?.automation !== b?.automation) this.automation(a?.automation ?? [], b?.automation);
    if (p.tracks !== prev?.tracks || a?.lanes !== b?.lanes) this.rows(p, prev);
    // Allow a freshly loaded, large song to keep its incremental edit path.
    const added = this.ids.size + this.regions.size - before;
    this.limit = Math.max(before ? this.limit : 512, added * 2);
  }

  private rows(p: Project, prev?: Project): void {
    const a = p.arrangement, b = prev?.arrangement;
    for (let i = 0; i < p.tracks.length; i++) {
      const t = p.tracks[i]!;
      const prior = prev?.tracks[i];
      if (t.slots !== prior?.slots) this.slots(i, t.slots, prior?.slots);
      const lane = a?.lanes[i];
      const previous = prior && b?.lanes[i];
      if (lane !== previous) this.lane(i, lane ?? [], previous);
    }
  }

  private transport(p: Project, prev?: Project): void {
    const a = p.arrangement, b = prev?.arrangement;
    const tracks = [];
    if (p.tracks !== prev?.tracks) {
      for (let i = 0; i < p.tracks.length; i++) {
        const t = p.tracks[i]!;
        if (changed(t, prev?.tracks[i])) tracks.push(this.track(t, i));
      }
    }
    if (!tracks.length && prev && sameTransport(p, prev)) return;
    const l = a?.loop;
    this.planner.project({
      count: p.tracks.length, tracks, bpm: p.bpm, swing: p.swing, quantum: p.launchQuantum,
      looping: l?.on ? { start: l.startTick, end: l.endTick } : undefined,
      meters: a?.meter !== b?.meter ? a?.meter ?? [] : undefined,
      tempo: a?.tempo !== b?.tempo ? a?.tempo ?? [] : undefined,
      follows: p.scenes !== prev?.scenes ? p.scenes.map(s => s.follow) : undefined,
      returns: p.returns !== prev?.returns ? (p.returns ?? []).map(bus => this.key(bus.id)) : undefined,
    });
  }

  private track(t: Track, index: number) {
    const inst = t.instrument, map = inst?.keymap;
    return {
      index, id: this.key(t.id), instrument: inst ? this.key(inst.id) : undefined,
      unnamed: inst?.id === '', effects: t.effects.map(f => this.key(f.id)),
      slots: t.slots.length, torus: inst?.kind === 'torus',
      keymap: map && {
        random: map.rr === 'random',
        zones: map.zones.map(z => ({
          ...z, sample: this.key(z.sample), gain: linear(z.gain), start: z.start ?? 0,
          tune: z.tune ?? 0, vlo: z.vlo ?? 0, vhi: z.vhi ?? 1, reverse: !!z.reverse,
        })),
      },
    };
  }

  private automation(lanes: readonly AutoLane[], prior?: readonly AutoLane[]): void {
    let count = lanes.length * 4;
    for (let i = 0; i < lanes.length; i++) {
      const points = lanes[i]!.points;
      if (points !== prior?.[i]?.points) count += points.length * 2;
    }
    const out = new Float64Array(count);
    let at = 0;
    for (let i = 0; i < lanes.length; i++) {
      const { device, param, points } = lanes[i]!;
      const strip = mixStrip(device);
      out[at++] = this.key(device);
      out[at++] = this.key(param);
      out[at++] = strip === null ? 0 : this.key(strip);
      if (points === prior?.[i]?.points) {
        out[at++] = -1; // keep the resident points, even when retargeted
        continue;
      }
      out[at++] = points.length;
      for (const p of points) {
        out[at++] = p.tick;
        out[at++] = p.value;
      }
    }
    this.planner.automation(out);
  }

  private region(id: string): number {
    let key = this.regions.get(id);
    if (key === undefined) {
      key = this.regions.size + 1;
      this.regions.set(id, key);
    }
    return key;
  }

  private lane(track: number, lane: readonly Region[], prior?: readonly Region[]): void {
    const rows = new Float64Array(lane.length * 5);
    const changed: number[] = [];
    let at = 0;
    for (let i = 0; i < lane.length; i++) {
      const r = lane[i]!;
      rows[at++] = this.region(r.id);
      rows[at++] = r.slot;
      rows[at++] = r.startTick;
      rows[at++] = r.lengthTicks;
      rows[at++] = r.offsetTicks;
      const before = prior?.[i];
      if (r.clip !== (before?.id === r.id ? before.clip : undefined)) changed.push(i);
    }
    this.planner.lane(track, rows);
    for (const i of changed) {
      const clip = lane[i]!.clip;
      if (clip) this.clip(track, ~i, clip);
      else this.planner.clip(track, ~i, undefined, []);
    }
  }

  private slots(track: number, slots: Track['slots'], previous?: Track['slots']): void {
    for (let i = 0; i < slots.length; i++) {
      const clip = slots[i] ?? null;
      if (clip === (previous?.[i] ?? null)) continue;
      if (clip) this.clip(track, i, clip);
      else this.planner.clip(track, i, undefined, []);
    }
  }

  private clip(track: number, address: number, clip: Clip): void {
    const a = clip.audio, t = clip.torus;
    this.planner.clip(track, address, {
      length: clip.lengthTicks,
      meter: clip.meter && { ...clip.meter, bar: 1 },
      pattern: t && { ticks: t.events.map(e => e.tick), once: Boolean(t.once) },
      audio: a && {
        ...a, sample: this.key(a.sample), gain: linear(a.gain),
        reverse: !!a.reverse, warp: !!a.warp, slices: a.slices ?? [],
        stretched: a.stretched && { ...a.stretched, sample: this.key(a.stretched.sample) },
      },
    }, this.notes(clip.notes));
  }

  private notes(notes: readonly Note[]): Float64Array {
    let size = notes.length * 5;
    for (const n of notes) size += 2 * (n.fx?.length ?? 0);
    const out = new Float64Array(size);
    let at = 0;
    for (const n of notes) {
      out[at++] = n.tick;
      out[at++] = n.dur;
      out[at++] = n.pitch;
      out[at++] = n.vel;
      out[at++] = n.fx?.length ?? 0;
      if (!n.fx) continue;
      for (const f of n.fx) {
        out[at++] = f.id.startsWith('p:') ? -this.key(f.id.slice(2)) : this.key(f.id);
        out[at++] = f.value;
      }
    }
    return out;
  }
}

function sameTransport(p: Project, prev: Project): boolean {
  const a = p.arrangement, b = prev.arrangement;
  return p.tracks.length === prev.tracks.length && p.bpm === prev.bpm && p.swing === prev.swing &&
    p.launchQuantum === prev.launchQuantum && a?.loop === b?.loop && a?.meter === b?.meter &&
    a?.tempo === b?.tempo && p.scenes === prev.scenes && p.returns === prev.returns;
}

function changed(track: Track, prev?: Track) {
  if (track === prev) return false;
  return !prev || track.id !== prev.id || track.slots.length !== prev.slots.length ||
    track.instrument?.id !== prev.instrument?.id || track.instrument?.kind !== prev.instrument?.kind ||
    track.instrument?.keymap !== prev.instrument?.keymap || !sameEffects(track.effects, prev.effects);
}

function sameEffects(a: Track['effects'], b: Track['effects']): boolean {
  return a === b || (a.length === b.length && a.every((f, i) => f.id === b[i]!.id));
}

// Match the audio and keymap paths exactly, including V8's final rounding.
function linear(gain = 0) { return Math.pow(10, gain / 20); }
