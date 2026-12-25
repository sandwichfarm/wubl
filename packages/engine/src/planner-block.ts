import type { DeviceEvent } from '@wubl/protocol';
import type { TorusCommand } from '@wubl/device-torus/performance';
import { plannerMemory } from './generated/engine.js';
import type { Project } from './project.ts';
import type { Beat, BlockPlan, SongAnchor } from './scheduler.ts';

const memory = plannerMemory();

/** Snapshot a complete Rust plan synchronously. A later plan (or another
 * scheduler growing Wasm memory) must never mutate objects in dispatch. */
export class PlanReader {
  private view = new Float64Array(memory.buffer);
  private at = 0;
  checkHold = false;
  private readonly names: readonly string[];
  private readonly pending = new Map<number, { owner: symbol; data: unknown }>();
  private owners: symbol[];
  private token = 0;

  constructor(names: readonly string[], count = 0) {
    this.names = names;
    this.owners = Array.from({ length: count }, () => Symbol());
  }

  /** Guest data may be opaque, cyclic, or shared by identity. */
  keep(track: number, data: unknown): number {
    this.token = (this.token + 1) >>> 0;
    this.pending.set(this.token, { owner: this.owners[track]!, data });
    return this.token;
  }

  // Duplicate imported IDs can name a single live queue. A payload survives
  // so long as any of those logical tracks still owns that queue.
  reorder(from: readonly number[]): void {
    this.owners = from.map(i => this.owners[i] ?? Symbol());
    this.releaseRemoved();
  }

  hasTrack(track: number): boolean { return this.owners[track] !== undefined; }

  private resize(count: number): void {
    if (count < this.owners.length) {
      this.owners.length = count;
      this.releaseRemoved();
    }
    while (this.owners.length < count) this.owners.push(Symbol());
  }

  private releaseRemoved(): void {
    for (const [id, entry] of this.pending) {
      if (!this.owners.includes(entry.owner)) this.pending.delete(id);
    }
  }

  private data(): Float64Array {
    if (this.view.length === 0) this.view = new Float64Array(memory.buffer);
    return this.view;
  }

  transport(at: number): number { return this.data()[at]!; }

  heard(at: number) {
    const data = this.data();
    const slot = data[at]!, queued = data[at + 2]!;
    return {
      slot: slot < 0 ? null : slot, startTick: data[at + 1]!,
      queued: queued === -2 ? undefined : queued === -1 ? null : queued,
      source: data[at + 3] ? 'timeline' as const : 'session' as const, back: !!data[at + 4],
    };
  }

  read(start: number, p: Project): BlockPlan {
    const view = this.data();
    const t0 = view[start]!, frames = view[start + 1]!, bpm = view[start + 2]!, playing = !!view[start + 3];
    this.checkHold = view[start + 3] === 2;
    const tracks = view[start + 4]!, channels = view[start + 5]!, pulses = view[start + 6]!, anchors = view[start + 7]!;
    this.at = start + 8;
    this.resize(tracks);
    const notes = new Array<DeviceEvent[]>(tracks);
    const timeline = new Array<boolean>(tracks);
    for (let i = 0; i < tracks; i++) {
      timeline[i] = !!view[this.at++];
      const n = view[this.at++]!;
      const list = notes[i] = new Array<DeviceEvent>(n);
      for (let j = 0; j < n; j++) list[j] = this.event(p, i);
    }
    const params = this.params(channels);
    const beats = new Array<Beat>(pulses);
    for (let i = 0; i < pulses; i++) beats[i] = { frame: view[this.at++]!, accent: !!view[this.at++] };
    const song = new Array<SongAnchor>(anchors);
    for (let i = 0; i < anchors; i++) song[i] = { frame: view[this.at++]!, tick: view[this.at++]! };
    return { t0, frames, bpm, playing, notes, params, beats, song, timeline };
  }

  private params(channels: number): Map<string, DeviceEvent[]> {
    const params = new Map<string, DeviceEvent[]>();
    const view = this.view;
    for (let i = 0; i < channels; i++) {
      const device = this.names[view[this.at++]!]!;
      const n = view[this.at++]!;
      const list = new Array<DeviceEvent>(n);
      for (let j = 0; j < n; j++) {
        list[j] = { t: view[this.at++]!, kind: 'param', id: this.names[view[this.at++]!]!, value: view[this.at++]! };
      }
      params.set(device, list);
    }
    return params;
  }

  // Variable-width records, in the order written by event.rs. Preserve the
  // public key order too, including the host's live messages and Torus data.
  private event(p: Project, track: number): DeviceEvent {
    const v = this.view;
    const kind = v[this.at++]!, t = v[this.at++]!;
    switch (kind) {
      case 0: return { t, kind: 'panic' };
      case 1: return { t, kind: 'off', note: v[this.at++]! };
      case 2: return { t, kind: 'param', id: this.names[v[this.at++]!]!, value: v[this.at++]! };
      case 3: return { t, kind: 'fx', note: v[this.at++]!, id: this.names[v[this.at++]!]!, value: v[this.at++]! };
      case 4: return this.zone(t);
      case 5: return { t, kind: 'on', note: v[this.at++]!, vel: v[this.at++]! };
      case 6: {
        const token = v[this.at++]!;
        const data = this.pending.get(token)!.data;
        this.pending.delete(token);
        return { kind: 'data', data, t };
      }
      case 7: return { kind: 'data', t, data: pattern(p, track, v[this.at++]!, v[this.at++]!) };
      case 8: return { kind: 'data', t, data: { action: 'stop' } };
      case 9: return { kind: 'on', note: v[this.at++]!, vel: v[this.at++]!, t };
      case 10: return { kind: 'off', note: v[this.at++]!, t };
      case 11: return { t, kind: 'data', data: { action: 'stop' } };
      default: throw new Error('Unrecognized planner event ' + kind);
    }
  }

  private zone(t: number): DeviceEvent {
    const v = this.view;
    const note = v[this.at++]!, sample = this.names[v[this.at++]!]!;
    const start = v[this.at++]!, frames = v[this.at++]!, semis = v[this.at++]!, gain = v[this.at++]!;
    return v[this.at++]
      ? { t, kind: 'zone', note, sample, start, frames, semis, gain, reverse: true }
      : { t, kind: 'zone', note, sample, start, frames, semis, gain };
  }
}

/** Resolve by score address, so the module gets its exact original objects. */
function pattern(p: Project, track: number, address: number, index: number): TorusCommand {
  const region = address < 0 ? p.arrangement!.lanes[track]![~address] : undefined;
  const clip = region?.clip ?? p.tracks[track]!.slots[region?.slot ?? address]!;
  const torus = clip.torus!;
  if (index >= 0) return torus.events[index]!;
  const reserved = new Set<number>();
  for (const e of torus.events) {
    if (e.action === 'snapshot') for (const b of e.bodies) reserved.add(b.slot);
    else if ('body' in e) reserved.add(e.body.slot);
  }
  return { action: 'begin', mode: torus.mode, scene: torus.initial, reserved: [...reserved] };
}
