/**
 * MIDI learn: a CC or note from a controller moves a param, a track's volume, launches a scene or
 * drives the transport. Mappings belong to the person (localStorage, like layouts), not the song.
 * No studio imports beyond types, so it tests without a build.
 */
import { paramFromUnit, type ParamSpec } from '@wubl/protocol';

/** chain: 0 instrument, 1–2 effects. track and chain are 0-based here; tools and UI show track from 1. */
export type MidiTarget =
  | { readonly kind: 'param'; readonly track: number; readonly chain: number; readonly param: string }
  | { readonly kind: 'volume'; readonly track: number }
  | { readonly kind: 'scene'; readonly row: number }
  | { readonly kind: 'transport'; readonly action: 'play' | 'stop' | 'record' };

/** channel: 1–16, or 0 for any channel. */
export interface MidiMapping { readonly type: 'cc' | 'note'; readonly number: number; readonly channel: number; readonly target: MidiTarget }

export type MidiMessage =
  | { readonly type: 'cc'; readonly channel: number; readonly number: number; readonly value: number }
  | { readonly type: 'noteon' | 'noteoff'; readonly channel: number; readonly number: number; readonly value: number };

/** What the map needs from the studio: the Store fits it. */
export interface MidiHost {
  readonly project: { readonly tracks: readonly { readonly name: string; readonly instrument: { readonly id: string; readonly kind: string } | null; readonly effects: readonly { readonly id: string; readonly kind: string }[] }[] };
  info(ref: { readonly id: string } | null): { readonly hello: { readonly name: string; readonly params: readonly ParamSpec[] } | null } | undefined;
  setParam(instanceId: string, id: string, value: number): void;
  setMix(i: number, m: { volume?: number }, coalesce?: string): void;
  launchScene(row: number): void;
  togglePlay(): void;
  readonly playing: boolean;
  readonly rec: boolean;
  setRecording(on: boolean): void;
  renderBlocks(): boolean;
}

export const VOLUME_MIN = -70;
export const VOLUME_MAX = 6;
export const MIDI_KEY = 'wubl.midi';

/** A raw MIDI message → what it is (channel 1–16), or null for anything but CC and notes. */
export function parseMidi(data: ArrayLike<number>): MidiMessage | null {
  if (!data || data.length < 3) return null;
  const status = data[0]! & 0xff; const cmd = status & 0xf0; const channel = (status & 0x0f) + 1;
  const number = data[1]! & 0x7f; const value = data[2]! & 0x7f;
  if (cmd === 0xb0) return { type: 'cc', channel, number, value };
  if (cmd === 0x90) return { type: value > 0 ? 'noteon' : 'noteoff', channel, number, value };
  if (cmd === 0x80) return { type: 'noteoff', channel, number, value };
  return null;
}

export const sameTarget = (a: MidiTarget, b: MidiTarget): boolean => JSON.stringify(a) === JSON.stringify(b);
const sourceOf = (m: MidiMessage): 'cc' | 'note' => (m.type === 'cc' ? 'cc' : 'note');
const matches = (map: MidiMapping, m: MidiMessage) => map.type === sourceOf(m) && map.number === m.number && (map.channel === 0 || map.channel === m.channel);

/** "data-midi-target" values on controls: param:T:C:id · volume:T · scene:R · transport:play|stop|record. */
export function parseTarget(s: string): MidiTarget | null {
  const [kind, a, b, ...rest] = s.split(':');
  const n = (x: string | undefined) => (x !== undefined && /^\d+$/.test(x) ? Number(x) : -1);
  if (kind === 'param' && n(a) >= 0 && n(b) >= 0 && rest.length) return { kind, track: n(a), chain: n(b), param: rest.join(':') };
  if (kind === 'volume' && n(a) >= 0) return { kind, track: n(a) };
  if (kind === 'scene' && n(a) >= 0) return { kind, row: n(a) };
  if (kind === 'transport' && (a === 'play' || a === 'stop' || a === 'record')) return { kind, action: a };
  return null;
}
export function targetAttr(t: MidiTarget): string {
  if (t.kind === 'param') return `param:${t.track}:${t.chain}:${t.param}`;
  if (t.kind === 'volume') return `volume:${t.track}`;
  if (t.kind === 'scene') return `scene:${t.row}`;
  return `transport:${t.action}`;
}

function refOf(host: MidiHost, track: number, chain: number) {
  const t = host.project.tracks[track];
  if (!t) return null;
  return chain === 0 ? t.instrument : t.effects[chain - 1] ?? null;
}
function specOf(host: MidiHost, t: Extract<MidiTarget, { kind: 'param' }>) {
  const ref = refOf(host, t.track, t.chain);
  const hello = ref ? host.info(ref)?.hello : null;
  return { ref, hello: hello ?? null, spec: hello?.params.find((p) => p.id === t.param) ?? null };
}

/** How a target reads in the list: "KIT › drums TONE", "SUB volume", "launch scene 1", "play / stop". */
export function targetLabel(host: MidiHost, t: MidiTarget): string {
  if (t.kind === 'param') {
    const { ref, hello, spec } = specOf(host, t);
    const track = host.project.tracks[t.track]?.name ?? `track ${t.track + 1}`;
    return `${track} › ${(hello?.name ?? ref?.kind ?? 'empty').toLowerCase()} ${(spec?.name ?? t.param).toUpperCase()}`;
  }
  if (t.kind === 'volume') return `${host.project.tracks[t.track]?.name ?? `track ${t.track + 1}`} volume`;
  if (t.kind === 'scene') return `launch scene ${t.row + 1}`;
  return t.action === 'play' ? 'play / stop' : t.action;
}
export const sourceLabel = (m: Pick<MidiMapping, 'type' | 'number' | 'channel'>): string => `${m.type.toUpperCase()} ${m.number} · ${m.channel ? `ch ${m.channel}` : 'any ch'}`;

/** A CC value 0–127 → the target's range (params by their own curve, volume in dB). */
export function scaleTo(host: MidiHost, t: MidiTarget, value: number): number | null {
  const u = Math.max(0, Math.min(127, value)) / 127;
  if (t.kind === 'volume') return Math.round((VOLUME_MIN + u * (VOLUME_MAX - VOLUME_MIN)) * 10) / 10;
  if (t.kind === 'param') { const { spec } = specOf(host, t); return spec ? paramFromUnit(spec, u) : null; }
  return null;
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const defaultStorage = (): Store | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };

export class MidiMap {
  mappings: MidiMapping[] = [];
  /** The panel is open: the next CC or note goes to `armed`, if there is one. */
  learning = false;
  armed: MidiTarget | null = null;
  /** The last message seen while learning (the panel shows it). */
  last: MidiMessage | null = null;
  private held = new Map<string, boolean>();
  private listeners = new Set<() => void>();

  constructor(private storage: Store | null = defaultStorage()) { this.load(); }

  subscribe(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private changed(save = false): void { if (save) this.save(); for (const f of this.listeners) f(); }

  load(): void {
    try {
      const raw = JSON.parse(this.storage?.getItem(MIDI_KEY) ?? '[]') as unknown;
      this.mappings = Array.isArray(raw) ? raw.filter(validMapping) : [];
    } catch { this.mappings = []; }
  }
  private save(): void { try { this.storage?.setItem(MIDI_KEY, JSON.stringify(this.mappings)); } catch { /* storage full or refused */ } }

  setLearning(on: boolean): void { this.learning = on; if (!on) this.armed = null; this.last = null; this.changed(); }
  arm(t: MidiTarget | null): void { this.armed = t; this.last = null; this.changed(); }

  /** Map a source to a target: a source drives one target, and a target answers one source. */
  map(m: MidiMapping): MidiMapping {
    this.mappings = [...this.mappings.filter((x) => !(x.type === m.type && x.number === m.number && (x.channel === m.channel || x.channel === 0 || m.channel === 0)) && !sameTarget(x.target, m.target)), m];
    this.changed(true);
    return m;
  }
  /** Clear one mapping (by index) or every one. Returns how many went. */
  clear(index?: number): number {
    const before = this.mappings.length;
    this.mappings = index === undefined ? [] : this.mappings.filter((_, i) => i !== index);
    this.changed(true);
    return before - this.mappings.length;
  }
  find(m: MidiMessage): MidiMapping | undefined { return this.mappings.find((x) => matches(x, m)); }

  /** A raw message from any input. True when learn or a mapping used it, so it isn't also played. */
  handle(host: MidiHost, data: ArrayLike<number>): boolean {
    const m = parseMidi(data);
    if (!m) return false;
    if (this.learning) {
      this.last = m;
      if (this.armed && m.type !== 'noteoff') {
        this.map({ type: sourceOf(m), number: m.number, channel: m.channel, target: this.armed });
        this.armed = null;
        this.changed();
        return true;
      }
      this.changed();
    }
    const map = this.find(m);
    if (!map) return false;
    this.apply(host, map, m);
    return true;
  }

  private apply(host: MidiHost, map: MidiMapping, m: MidiMessage): void {
    const t = map.target;
    if (t.kind === 'param' || t.kind === 'volume') {
      if (m.type === 'noteoff') return;
      const v = scaleTo(host, t, m.value);
      if (v === null) return;
      // Same key within a gesture: the store folds a burst of moves into one undo step.
      if (t.kind === 'volume') host.setMix(t.track, { volume: v }, `midi:vol:${t.track}`);
      else { const ref = refOf(host, t.track, t.chain); if (ref) host.setParam(ref.id, t.param, v); }
      return;
    }
    // Triggers fire on the press: a note on, or a CC crossing 64 upwards (buttons send 127 then 0).
    const key = `${map.type}:${map.number}:${m.channel}`;
    const down = m.type === 'noteon' || (m.type === 'cc' && m.value >= 64);
    const was = this.held.get(key) ?? false;
    this.held.set(key, down);
    if (!down || (m.type === 'cc' && was) || host.renderBlocks()) return;
    if (t.kind === 'scene') host.launchScene(t.row);
    else if (t.action === 'play') host.togglePlay();
    else if (t.action === 'stop') { if (host.playing) host.togglePlay(); }
    else host.setRecording(!host.rec);
  }
}

function validMapping(x: unknown): x is MidiMapping {
  if (!x || typeof x !== 'object') return false;
  const m = x as MidiMapping;
  const int = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
  return (m.type === 'cc' || m.type === 'note') && int(m.number, 0, 127) && int(m.channel, 0, 16) && !!m.target && typeof m.target === 'object' && parseTarget(targetAttr(m.target)) !== null;
}

/** The person's mappings, shared by the store's MIDI inputs, the MIDI LEARN panel and the agent. */
export const midiMap = new MidiMap();
