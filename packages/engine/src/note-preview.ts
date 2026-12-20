import type { DeviceEvent } from '@wubl/protocol';
import { keymapZone, type RoundRobin } from './keymap.ts';
import { MAX_CLIP_BARS, type Clip, type DeviceRef, type Note } from './project.ts';
import { MAX_BPM, MIN_BPM } from './tempo.ts';
import { frameAt, TICKS_PER_BAR } from './time.ts';

type Edge = { frame: number; on: boolean; n: Note };

/**
 * One pass through a note clip on the live audio clock. Independent of the transport, recording,
 * parameter automation and the song's round-robin positions. Only pitch, velocity and timing
 * come from the preview. The instrument, its patch and any sample zones belong to this track.
 */
export class NotePreview {
  start?: number;
  readonly frames: number;
  cancelled = false;
  private readonly edges: Edge[] = [];
  private next = 0;
  private readonly held: Map<number, Note>;
  private readonly rr: RoundRobin = new Map();

  constructor(readonly instance: string, clip: Pick<Clip, 'notes' | 'lengthTicks'>, bpm: number, private readonly rate: number, block: number, previous?: NotePreview) {
    const { notes, lengthTicks } = clip;
    if (!Number.isSafeInteger(lengthTicks) || lengthTicks <= 0 || lengthTicks > MAX_CLIP_BARS * TICKS_PER_BAR ||
        !Number.isFinite(bpm) || bpm < MIN_BPM || bpm > MAX_BPM || notes.length > 4096) throw new Error('Clip is out of range');
    const seg = { frame0: 0, tick0: 0, bpm };
    this.frames = frameAt(seg, lengthTicks, rate);
    for (const n of notes) {
      if (!Number.isSafeInteger(n.tick) || n.tick < 0 || n.tick >= lengthTicks || !Number.isSafeInteger(n.dur) || n.dur <= 0 ||
          !Number.isInteger(n.pitch) || n.pitch < 0 || n.pitch > 127 || !Number.isFinite(n.vel) || n.vel <= 0 || n.vel > 1) continue;
      this.edges.push({ frame: frameAt(seg, n.tick, rate), n, on: true },
        { frame: frameAt(seg, Math.min(n.tick + n.dur, lengthTicks), rate), n, on: false });
    }
    if (!this.edges.length) throw new Error('This clip has no playable notes');
    this.edges.sort((a, b) => a.frame - b.frame || Number(a.on) - Number(b.on));
    // Bound the work and event count even for a clip made of thousands of simultaneous notes.
    for (let i = 256; i < this.edges.length; i++) {
      if (this.edges[i]!.frame - this.edges[i - 256]!.frame < block) throw new Error('Too many notes at once to preview');
    }
    // The new preview owes the old one's releases. Putting them in the live keyboard queue
    // would turn a pad press waiting there into a tap and cut it off a sample later.
    if (previous) previous.cancelled = true;
    this.held = previous?.instance === instance ? previous.held : new Map();
  }

  /** The callback already delivered the live key. It now owns the pitch. */
  relinquish(note: number): void { this.held.delete(note); }

  /** Append only this block's preview events. Return true while more remain. */
  render(from: number, to: number, ref: DeviceRef, sounding: readonly { pitch: number }[], pressed: Set<number> | undefined, out: DeviceEvent[]): boolean {
    if (this.cancelled || this.start === undefined) {
      for (const note of this.held.keys()) out.push({ t: from, kind: 'off', note });
      this.held.clear();
      if (this.cancelled) return false;
      this.start = from;
    }
    if (!this.held.size && this.start + this.edges[this.next]!.frame >= to) return true;
    const busy = new Set(sounding.map(s => s.pitch));
    // The device addresses notes by pitch. A song note or live key takes priority over a
    // preview, and its release must never come from the preview's later stop or note-off.
    const count = out.length;
    for (let i = 0; i < count; i++) {
      const e = out[i]!;
      if (e.kind !== 'on' && e.kind !== 'off') continue;
      if (e.kind === 'on' || e.t > from) busy.add(e.note);
      if (this.held.delete(e.note) && e.kind === 'on') out.push({ t: e.t, kind: 'off', note: e.note });
    }
    while (this.next < this.edges.length) {
      const { frame, on, n } = this.edges[this.next]!;
      const t = this.start + frame, note = n.pitch;
      if (t >= to) break;
      this.next++;
      const prior = this.held.get(note);
      if (!on) {
        if (prior === n) { out.push({ t: Math.max(t, from), kind: 'off', note }); this.held.delete(note); }
        continue;
      }
      if (t < from || pressed?.has(note) || busy.has(note) || prior?.tick === n.tick) continue;
      if (prior) out.push({ t, kind: 'off', note });
      this.held.set(note, n);
      const zone = ref.keymap && keymapZone(ref.keymap, note, n.vel, this.rr, this.rate);
      if (zone) out.push({ t, kind: 'zone', note, ...zone });
      out.push({ t, kind: 'on', note, vel: n.vel });
    }
    return this.next < this.edges.length;
  }
}
