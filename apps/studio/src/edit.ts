/**
 * Structural edits behind drag-and-drop and the context menus. They are pure: each takes a project and gives back
 * a new one, or a sentence saying why it can't (the studio flashes it). The grid is fixed (8 tracks × 8 scenes,
 * two effects per chain), so copying a track or a scene uses up an empty one; nothing is ever silently lost.
 */
import { chainEffects, chainName, emptyArrangement, newId, withChainEffects, type Arrangement, type Clip, type DeviceRef, type Project, type Region, type Track } from '@wubl/engine';

export const copyClip = (c: Clip): Clip => ({ ...c, id: newId('clip') });
export const copyDevice = (d: DeviceRef): DeviceRef => ({ ...d, id: newId(/^[a-z0-9-]{1,24}$/.test(d.kind) ? d.kind : 'mod'), params: { ...d.params } });
export const copyTrack = (t: Track): Track => ({
  ...t, id: newId('trk'), instrument: t.instrument && copyDevice(t.instrument), effects: t.effects.map(copyDevice), slots: t.slots.map((c) => c && copyClip(c)),
});
const copyRegion = (r: Region): Region => ({ ...r, id: newId('rgn') });

const arrOf = (p: Project): Arrangement => p.arrangement ?? emptyArrangement();

/** Nothing on it: no modules, no clips, no regions. */
export const trackIsEmpty = (p: Project, i: number): boolean => {
  const t = p.tracks[i];
  return !!t && !t.instrument && t.effects.length === 0 && t.slots.every((c) => !c) && !(p.arrangement?.lanes[i]?.length);
};
/** No clip in any track. */
export const rowIsEmpty = (p: Project, r: number): boolean => p.tracks.every((t) => !t.slots[r]);

type Src = number | { copy: number };

/** An empty position to use up for a copy that lands at `at`: the first at or after it, else the last before it. */
function spareFor(n: number, at: number, empty: (i: number) => boolean, not: number): number {
  for (let i = Math.min(at, n - 1); i < n; i++) if (i !== not && empty(i)) return i;
  for (let i = Math.min(at, n) - 1; i >= 0; i--) if (i !== not && empty(i)) return i;
  return -1;
}

/**
 * The new order of `n` positions after dropping `from` onto position `at` (`at === n`: past the end).
 * A move lands exactly at `at`. A copy takes `at`'s place, pushing it on, and uses up `spare`.
 */
export function dropOrder(n: number, from: number, at: number, copy: boolean, spare = -1): Src[] | null {
  const all = Array.from({ length: n }, (_, i) => i);
  if (!copy) {
    if (from === at || (at === n && from === n - 1)) return null;
    all.splice(from, 1);
    all.splice(Math.min(at, n - 1), 0, from);
    return all;
  }
  if (spare < 0) return null;
  const rest: Src[] = all.filter((i) => i !== spare);
  const pos = at >= n ? rest.length : at === spare ? all.filter((i) => i < at && i !== spare).length : rest.indexOf(at);
  rest.splice(pos, 0, { copy: from });
  return rest;
}

/** Where each old position went (-1: used up). */
const remap = (order: Src[], n: number): number[] => Array.from({ length: n }, (_, i) => order.indexOf(i));

// ------------------------------------------------------------------ scenes (rows)

function reorderRows(p: Project, order: Src[]): Project {
  const n = p.scenes.length;
  const to = remap(order, n);
  const tracks = p.tracks.map((t) => ({ ...t, slots: order.map((s) => (typeof s === 'number' ? t.slots[s] ?? null : t.slots[s.copy] ? copyClip(t.slots[s.copy]!) : null)) }));
  const scenes = order.map((s) => (typeof s === 'number' ? p.scenes[s]! : { name: `${p.scenes[s.copy]!.name} 2`.slice(0, 12) }));
  const a = p.arrangement;
  const arrangement = a && { ...a, lanes: a.lanes.map((l) => l.filter((r) => (to[r.slot] ?? -1) >= 0).map((r) => (to[r.slot] === r.slot ? r : { ...r, slot: to[r.slot]! }))) };
  return { ...p, tracks, scenes, ...(arrangement ? { arrangement } : {}) };
}

/** Drag a scene onto another row: move it there, or (copy) put a copy of its clips there. */
export function dropScene(p: Project, from: number, at: number, copy: boolean): Project | string {
  const n = p.scenes.length;
  if (rowIsEmpty(p, from) && copy) return 'that scene has no clips to copy';
  const spare = copy ? spareFor(n, at, (i) => rowIsEmpty(p, i), from) : -1;
  if (copy && spare < 0) return 'every scene row has clips: clear one first';
  const order = dropOrder(n, from, at, copy, spare);
  return order ? reorderRows(p, order) : p;
}

/** An empty scene at `at`, pushing the rows below down into an empty row. */
export function insertScene(p: Project, at: number): Project | string {
  const n = p.scenes.length;
  const spare = spareFor(n, at, (i) => rowIsEmpty(p, i), -1);
  if (spare < 0) return 'every scene row has clips: clear one first';
  if (spare === at) return p;
  const all = Array.from({ length: n }, (_, i) => i);
  const rest = all.filter((i) => i !== spare);
  rest.splice(spare < at ? at - 1 : at, 0, spare);
  return reorderRows(p, rest);
}

/** Remove a scene: its clips and their timeline regions go, the rows below move up, an empty row joins the end. */
export function deleteScene(p: Project, r: number): Project {
  const n = p.scenes.length;
  const order = [...Array.from({ length: n }, (_, i) => i).filter((i) => i !== r), r];
  const q = { ...p, arrangement: p.arrangement && { ...p.arrangement, lanes: p.arrangement.lanes.map((l) => l.filter((x) => x.slot !== r)) } };
  const out = reorderRows(q as Project, order);
  return { ...out, tracks: out.tracks.map((t) => ({ ...t, slots: t.slots.map((c, j) => (j === n - 1 ? null : c)) })), scenes: out.scenes.map((s, j) => (j === n - 1 ? { name: `${n}` } : s)) };
}

// ------------------------------------------------------------------ tracks

function reorderTracks(p: Project, order: Src[]): Project {
  const a = arrOf(p);
  const tracks = order.map((s) => (typeof s === 'number' ? p.tracks[s]! : copyTrack(p.tracks[s.copy]!)));
  const lanes = order.map((s) => (typeof s === 'number' ? a.lanes[s] ?? [] : (a.lanes[s.copy] ?? []).map(copyRegion)));
  return { ...p, tracks, arrangement: { ...a, lanes } };
}

/** Drag a track header onto another: move the track there, or (copy) put a copy there. */
export function dropTrack(p: Project, from: number, at: number, copy: boolean): Project | string {
  const n = p.tracks.length;
  const spare = copy ? spareFor(n, at, (i) => trackIsEmpty(p, i), from) : -1;
  if (copy && spare < 0) return 'all 8 tracks are in use: clear one first';
  const order = dropOrder(n, from, at, copy, spare);
  return order ? reorderTracks(p, order) : p;
}

/** Clear a track (the grid keeps 8): modules, clips and its timeline lane go; name, colour and mix stay. */
export function clearTrack(p: Project, i: number): Project {
  const a = arrOf(p);
  return {
    ...p,
    tracks: p.tracks.map((t, j) => (j === i ? { ...t, name: `${i + 1}`, instrument: null, effects: [], slots: t.slots.map(() => null) } : t)),
    arrangement: { ...a, lanes: a.lanes.map((l, j) => (j === i ? [] : l)) },
  };
}

// ------------------------------------------------------------------ clips

/** Drag a clip onto a cell: a move swaps with whatever is there, a copy replaces it. Same-track moves keep their regions. */
export function dropClip(p: Project, from: { track: number; slot: number }, to: { track: number; slot: number }, copy: boolean): Project | string {
  const c = p.tracks[from.track]?.slots[from.slot];
  if (!c) return 'nothing to move';
  if (from.track === to.track && from.slot === to.slot) return p;
  const there = p.tracks[to.track]?.slots[to.slot] ?? null;
  const tracks = p.tracks.map((t, i) => {
    if (i !== from.track && i !== to.track) return t;
    const slots = t.slots.map((x, j) => {
      if (i === to.track && j === to.slot) return copy ? copyClip(c) : c;
      if (!copy && i === from.track && j === from.slot) return there;
      return x;
    });
    return { ...t, slots };
  });
  let arrangement = p.arrangement;
  if (!copy && from.track === to.track && arrangement) {
    const swap = (s: number) => (s === from.slot ? to.slot : s === to.slot ? from.slot : s);
    arrangement = { ...arrangement, lanes: arrangement.lanes.map((l, i) => (i === from.track ? l.map((r) => (swap(r.slot) === r.slot ? r : { ...r, slot: swap(r.slot) })) : l)) };
  }
  return { ...p, tracks, ...(arrangement ? { arrangement } : {}) };
}

// ------------------------------------------------------------------ modules

export interface ChainPos {
  /** Chain index: a track (0..7), return A (8), return B (9) or the master chain (10). */
  readonly track: number;
  /** 0 = instrument; 1.. = before that effect (effects.length + 1 = the end). */
  readonly slot: number;
}

const MAX_FX = 2;

/**
 * Drag a module somewhere in a chain (its own, another track's, a return's or the master's). An instrument only
 * goes to a track's instrument place: a move swaps the two tracks' instruments, a copy replaces the one there.
 * An effect goes between effects, on any chain.
 */
export function dropModule(p: Project, from: ChainPos, to: ChainPos, copy: boolean): Project | string {
  const fromFx = chainEffects(p, from.track);
  const toFx = chainEffects(p, to.track);
  if (!fromFx || !toFx) return p;
  if (from.slot === 0) {
    const ft = p.tracks[from.track];
    const tt = p.tracks[to.track];
    const inst = ft?.instrument;
    if (!inst) return p;
    if (!tt) return `${chainName(p, to.track).toLowerCase()} takes effects only`;
    if (to.track === from.track) return copy ? 'a track has one instrument: copy it onto another track' : p;
    return {
      ...p,
      tracks: p.tracks.map((t, i) => {
        if (i === to.track) return { ...t, instrument: copy ? copyDevice(inst) : inst };
        if (i === from.track && !copy) return { ...t, instrument: tt.instrument };
        return t;
      }),
    };
  }
  const fx = fromFx[from.slot - 1];
  if (!fx) return p;
  const moved = copy ? copyDevice(fx) : fx;
  const same = to.track === from.track;
  const base = same && !copy ? toFx.filter((e) => e !== fx) : [...toFx];
  if (base.length >= MAX_FX) return `${chainName(p, to.track)} already has ${MAX_FX} effects`;
  let at = to.slot <= 0 ? base.length : to.slot - 1;
  if (same && !copy && to.slot - 1 > from.slot - 1) at -= 1;
  at = Math.max(0, Math.min(base.length, at));
  const next = [...base];
  next.splice(at, 0, moved);
  if (same && !copy && next.every((e, i) => e === toFx[i])) return p;
  const left = same || copy ? p : withChainEffects(p, from.track, fromFx.filter((e) => e !== fx));
  return withChainEffects(left, to.track, next);
}

/** Put a new module (from the browser) at a chain position. */
export function insertModule(p: Project, ref: DeviceRef, role: 'instrument' | 'effect', to: ChainPos): Project | string {
  const fx = chainEffects(p, to.track);
  if (!fx) return p;
  if (role === 'instrument') {
    if (!p.tracks[to.track]) return `${chainName(p, to.track).toLowerCase()} takes effects only`;
    return { ...p, tracks: p.tracks.map((x, i) => (i === to.track ? { ...x, instrument: ref } : x)) };
  }
  if (fx.length >= MAX_FX) return `${chainName(p, to.track)} already has ${MAX_FX} effects`;
  const at = to.slot <= 0 ? fx.length : Math.min(fx.length, to.slot - 1);
  const effects = [...fx];
  effects.splice(at, 0, ref);
  return withChainEffects(p, to.track, effects);
}

// ------------------------------------------------------------------ regions

/** Cut a region in two at song tick `at` (strictly inside it). */
export function splitRegion(lane: readonly Region[], id: string, at: number, clipTicks: number): Region[] | null {
  const r = lane.find((x) => x.id === id);
  if (!r || at <= r.startTick || at >= r.startTick + r.lengthTicks) return null;
  const left = { ...r, lengthTicks: at - r.startTick };
  const L = Math.max(1, clipTicks);
  const right = { ...r, id: newId('rgn'), startTick: at, lengthTicks: r.startTick + r.lengthTicks - at, offsetTicks: (r.offsetTicks + at - r.startTick) % L };
  return lane.flatMap((x) => (x.id === id ? [left, right] : [x]));
}
