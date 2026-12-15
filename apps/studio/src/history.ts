/**
 * Undo history. Every project change is a step with a label (what changed, in the musician's words), who made it
 * (you or the agent) and when. The label is worked out from the two projects, so no call site has to remember to
 * write one; a caller that knows better (an agent tool, a drag) can pass its own.
 */
import { describeAudio } from './audio-clips.ts';
import { mixStrip, returnsOf, TICKS_PER_BAR, type AutoLane, type Clip, type DeviceRef, type Project, type SceneFollow, type TempoPoint, type Track } from '@wubl/engine';

export type Actor = 'you' | 'agent';

export interface Step {
  /** The project before this step (undo goes back to it). */
  readonly before: Project;
  /** The project after it (redo goes forward to it). */
  after: Project;
  label: string;
  readonly actor: Actor;
  readonly at: number;
}

/** What the history browser shows: oldest first, then the current point, then what redo would bring back. */
export interface HistoryRow { readonly index: number; readonly label: string; readonly actor: Actor; readonly at: number; readonly state: 'past' | 'current' | 'future' }

const bar = (t: number) => `bar ${Math.floor(t / TICKS_PER_BAR) + 1}`;
const devs = (t: Track) => [t.instrument, ...t.effects].filter((d): d is DeviceRef => !!d);
const kindName = (kind: string) => (kind.startsWith('sha256:') ? 'module' : kind.length > 20 ? 'module' : kind);

function clipChange(tn: string, a: Clip | null, b: Clip | null, slot: number): string {
  if (!a && b) return `new ${b.audio ? 'audio ' : ''}clip ${b.name} on ${tn}`;
  if (a && !b) return `remove clip ${a.name} from ${tn}`;
  if (!a || !b) return `clip on ${tn}`;
  if (a.name !== b.name) return `rename clip ${a.name} → ${b.name}`;
  if (a.audio !== b.audio) {
    if (a.audio && b.audio) { const s = describeAudio(a.audio, b.audio, b.name); if (s) return s; }
    else return `${b.audio ? 'audio' : 'notes'} · ${b.name}`;
  }
  if (a.lengthTicks !== b.lengthTicks) return `${b.name} length ${b.lengthTicks / TICKS_PER_BAR} bar${b.lengthTicks === TICKS_PER_BAR ? '' : 's'}`;
  if (a.notes !== b.notes) {
    const d = b.notes.length - a.notes.length;
    if (d > 0) return `add ${d} note${d === 1 ? '' : 's'} · ${b.name}`;
    if (d < 0) return `delete ${-d} note${d === -1 ? '' : 's'} · ${b.name}`;
    const vel = a.notes.every((n, i) => { const m = b.notes[i]; return m && m.tick === n.tick && m.pitch === n.pitch && m.dur === n.dur; });
    return `${vel ? 'velocity' : 'edit notes'} · ${b.name}`;
  }
  if (a.torus !== b.torus) return `torus pattern · ${b.name}`;
  return `clip ${b.name} slot ${slot + 1}`;
}

function deviceChange(tn: string, a: DeviceRef, b: DeviceRef, name: (d: DeviceRef) => string): string | null {
  if (a === b) return null;
  if (!!a.bypass !== !!b.bypass) return `${b.bypass ? 'bypass' : 'enable'} ${name(b)} · ${tn}`;
  if (a.sidechain !== b.sidechain) return `sidechain · ${name(b)} · ${tn}`;
  const changed = Object.keys({ ...a.params, ...b.params }).filter((k) => a.params[k] !== b.params[k]);
  if (changed.length === 1) return `${name(b)} ${changed[0]} · ${tn}`;
  if (changed.length > 1) return `${name(b)} ${changed.length} params · ${tn}`;
  if (a.state !== b.state) return `${name(b)} settings · ${tn}`;
  return null;
}

function trackChange(a: Track, b: Track, name: (d: DeviceRef) => string): string | null {
  const tn = b.name;
  if (a.name !== b.name) return `rename track ${a.name} → ${b.name}`;
  if (a.volume !== b.volume) return `volume ${tn} ${b.volume <= -70 ? '-∞' : b.volume.toFixed(1)} dB`;
  if (a.pan !== b.pan) return `pan ${tn}`;
  if (a.mute !== b.mute) return `${b.mute ? 'mute' : 'unmute'} ${tn}`;
  if (a.solo !== b.solo) return `${b.solo ? 'solo' : 'unsolo'} ${tn}`;
  if (a.color !== b.color) return `colour ${tn}`;
  if (a.editor !== b.editor || a.editorLocked !== b.editorLocked) return `editor ${tn}`;
  const da = devs(a), db = devs(b);
  const added = db.filter((d) => !da.some((x) => x.id === d.id));
  const gone = da.filter((d) => !db.some((x) => x.id === d.id));
  if (added.length && !gone.length) return `add ${name(added[0]!)} · ${tn}`;
  if (gone.length && !added.length) return `remove ${name(gone[0]!)} · ${tn}`;
  if (added.length && gone.length) return `swap ${name(gone[0]!)} → ${name(added[0]!)} · ${tn}`;
  if (da.map((d) => d.id).join() !== db.map((d) => d.id).join()) return `reorder chain · ${tn}`;
  for (const d of db) { const s = deviceChange(tn, da.find((x) => x.id === d.id)!, d, name); if (s) return s; }
  for (let i = 0; i < b.slots.length; i++) if (a.slots[i] !== b.slots[i]) return clipChange(tn, a.slots[i] ?? null, b.slots[i] ?? null, i);
  return null;
}

const bars = (t: number) => { const n = Math.round((t / TICKS_PER_BAR) * 100) / 100; return `${n} bar${n === 1 ? '' : 's'}`; };

function tempoChange(x: readonly TempoPoint[], y: readonly TempoPoint[]): string {
  const added = y.filter((p) => !x.some((q) => q.tick === p.tick));
  const gone = x.filter((p) => !y.some((q) => q.tick === p.tick));
  if (added.length === 1 && gone.length === 1) return `move tempo point ${bar(gone[0]!.tick)} → ${bar(added[0]!.tick).slice(4)}`;
  if (added.length && !gone.length) return `tempo point ${bar(added[0]!.tick)} · ${added[0]!.bpm} BPM`;
  if (gone.length && !added.length) return `remove tempo point ${bar(gone[0]!.tick)}`;
  const p = y.find((q) => !x.includes(q));
  const o = p && x.find((q) => q.tick === p.tick);
  if (p && o && (p.ramp ?? 0) !== (o.ramp ?? 0)) return p.ramp ? `tempo ramp ${bars(p.ramp)} · ${bar(p.tick)}` : `tempo jump · ${bar(p.tick)}`;
  if (p) return `tempo point ${bar(p.tick)} · ${p.bpm} BPM`;
  return 'tempo points';
}

/** A lane as history names it: `<module> · PARAM`, or `<strip> mix · VOLUME` / `· SEND A` for a strip lane. */
function autoWhat(l: AutoLane, p: Project, name: (d: DeviceRef) => string): string {
  const strip = mixStrip(l.device);
  if (strip !== null) {
    const rets = returnsOf(p);
    const owner = p.tracks.find((t) => t.id === strip)?.name ?? rets.find((b) => b.id === strip)?.name ?? 'strip';
    const k = l.param.startsWith('send:') ? rets.findIndex((b) => b.id === l.param.slice(5)) : -1;
    return `${owner} mix · ${k >= 0 ? `SEND ${String.fromCharCode(65 + k)}` : l.param.toUpperCase()}`;
  }
  const ref = p.tracks.flatMap(devs).find((d) => d.id === l.device);
  return `${ref ? name(ref) : 'module'} · ${l.param.toUpperCase()}`;
}

function autoChange(x: readonly AutoLane[], y: readonly AutoLane[], p: Project, name: (d: DeviceRef) => string): string {
  const l = y.find((k) => !x.includes(k)) ?? x.find((k) => !y.includes(k));
  if (!l) return 'automation';
  const what = autoWhat(l, p, name);
  const before = x.find((k) => k.device === l.device && k.param === l.param);
  const after = y.find((k) => k.device === l.device && k.param === l.param);
  if (!after) return `clear automation ${what}`;
  const d = after.points.length - (before?.points.length ?? 0);
  if (d > 0) return `automation ${what} · add point`;
  if (d < 0) return `automation ${what} · remove point`;
  return `automation ${what}`;
}

const FOLLOW_WORD = { next: 'next', prev: 'previous', first: 'first', any: 'any', again: 'again', stop: 'stop' } as const;
function followChange(f: SceneFollow | undefined, scene: string): string {
  if (!f) return `follow off · scene ${scene}`;
  return `follow scene ${scene} · ${bars(f.bars * TICKS_PER_BAR)} → ${FOLLOW_WORD[f.action]}${f.chance !== undefined ? ` ${Math.round(f.chance * 100)}%` : ''}`;
}

/** A short label for the change from `a` to `b`. `name` gives a module its display name. */
export function describeChange(a: Project, b: Project, name: (d: DeviceRef) => string = (d) => kindName(d.kind)): string {
  if (a.name !== b.name) return `rename project ${b.name}`;
  if (a.tracks.length === b.tracks.length && a.tracks.every((t, i) => t.id === b.tracks[i]!.id) === false) {
    const sameSet = a.tracks.every((t) => b.tracks.some((x) => x.id === t.id));
    if (sameSet) return 'move track';
  }
  if (b.tracks.length > a.tracks.length) {
    const added = b.tracks.filter((t) => !a.tracks.some((x) => x.id === t.id));
    if (added.length === 1) return added[0]!.group ? `add group ${added[0]!.name}` : `add track ${added[0]!.name}`;
    return 'add tracks';
  }
  if (b.tracks.length < a.tracks.length) {
    const gone = a.tracks.find((t) => !b.tracks.some((x) => x.id === t.id));
    return gone ? `delete ${gone.group ? 'group' : 'track'} ${gone.name}` : 'delete track';
  }
  if (a.bpm !== b.bpm) return `tempo ${b.bpm} BPM`;
  if (a.swing !== b.swing) return `swing ${Math.round(b.swing * 100)}%`;
  if (a.launchQuantum !== b.launchQuantum) return 'launch quantise';
  if (a.masterVolume !== b.masterVolume) return `master ${(b.masterVolume ?? 0).toFixed(1)} dB`;
  const changedTracks = b.tracks.filter((t, i) => a.tracks[i] !== t);
  if (changedTracks.length > 1) {
    const ids = new Set(a.tracks.map((t) => t.id));
    const fresh = b.tracks.filter((t) => !ids.has(t.id));
    if (fresh.length === 1) return `duplicate track ${fresh[0]!.name}`;
    const rows = new Set<number>();
    b.tracks.forEach((t, i) => t.slots.forEach((c, r) => { if (c !== a.tracks[i]?.slots[r]) rows.add(r); }));
    if (rows.size) return `scene ${[...rows].map((r) => (b.scenes[r]?.name ?? r + 1)).join(', ').toString().slice(0, 24)}`;
    return `${changedTracks.length} tracks`;
  }
  if (changedTracks.length === 1) {
    const t = changedTracks[0]!;
    const i = b.tracks.indexOf(t);
    const old = a.tracks.find((x) => x.id === t.id) ?? a.tracks[i]!;
    if (old.id !== t.id) return `clear track ${i + 1}`;
    const s = trackChange(old, t, name);
    if (s) return s;
  }
  if (a.scenes !== b.scenes) {
    const f = b.scenes.findIndex((s, i) => a.scenes[i] && a.scenes[i]!.name === s.name && a.scenes[i]!.follow !== s.follow);
    if (f >= 0) return followChange(b.scenes[f]!.follow, b.scenes[f]!.name);
    const r = b.scenes.findIndex((s, i) => a.scenes[i]?.name !== s.name);
    return r >= 0 ? `rename scene ${b.scenes[r]!.name}` : 'scenes';
  }
  if (a.arrangement !== b.arrangement) {
    const x = a.arrangement, y = b.arrangement;
    if (x?.tempo !== y?.tempo) return tempoChange(x?.tempo ?? [], y?.tempo ?? []);
    if (x?.automation !== y?.automation) return autoChange(x?.automation ?? [], y?.automation ?? [], b, name);
    if (x?.loop !== y?.loop && y) return y.loop.on !== x?.loop.on ? `loop ${y.loop.on ? 'on' : 'off'}` : `loop ${bar(y.loop.startTick)}–${bar(y.loop.endTick).slice(4)}`;
    if (x?.markers !== y?.markers && y) return (y.markers.length > (x?.markers.length ?? 0)) ? `add marker` : y.markers.length < (x?.markers.length ?? 0) ? 'remove marker' : 'markers';
    const ra = x?.lanes.reduce((n, l) => n + l.length, 0) ?? 0, rb = y?.lanes.reduce((n, l) => n + l.length, 0) ?? 0;
    const lane = y?.lanes.findIndex((l, i) => l !== x?.lanes[i]) ?? -1;
    const tn = lane >= 0 ? b.tracks[lane]?.name ?? `${lane + 1}` : '';
    if (rb > ra) return `place region · ${tn}`;
    if (rb < ra) return `delete region · ${tn}`;
    return `edit region · ${tn}`;
  }
  return 'edit';
}

/** The rows for a history browser. `past` is oldest first; `future` is next-redo last (a stack). */
export function historyRows(past: readonly Step[], future: readonly Step[]): HistoryRow[] {
  const rows: HistoryRow[] = past.map((s, i) => ({ index: i, label: s.label, actor: s.actor, at: s.at, state: 'past' }));
  if (rows.length) rows[rows.length - 1] = { ...rows[rows.length - 1]!, state: 'current' };
  const f = [...future].reverse();
  f.forEach((s, j) => rows.push({ index: past.length + j, label: s.label, actor: s.actor, at: s.at, state: 'future' }));
  return rows;
}
