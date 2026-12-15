/**
 * Tempo points, automation lanes and scene follow actions: pure edits behind the TEMPO row, the automation lanes,
 * the scene FOLLOW menu and the agent's arrange tools. Each takes an arrangement (or a project) and gives back a new
 * one, or the same object when nothing changes (so no undo step is made). Empty lists are left out, so a project
 * that never used them round-trips byte-identical.
 */
import { compileTempo, mixDevice, MAX_BPM, MIN_BPM, tempoAt, validFollow, type Arrangement, type AutoLane, type AutoPoint, type DeviceRef, type Project, type SceneFollow, type TempoPoint } from '@wubl/engine';

const clampBpm = (b: number) => Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(b * 100) / 100));
const sortByTick = <T extends { tick: number }>(xs: T[]): T[] => xs.sort((a, b) => a.tick - b.tick);

/** The arrangement with `tempo` set, or left out when there are no points. */
function withTempo(a: Arrangement, pts: TempoPoint[]): Arrangement {
  const { tempo: _, ...rest } = a;
  return pts.length ? { ...rest, tempo: sortByTick(pts) } : rest;
}

/** The arrangement with `automation` set, or left out when there are no lanes. */
function withAutomation(a: Arrangement, lanes: AutoLane[]): Arrangement {
  const { automation: _, ...rest } = a;
  return lanes.length ? { ...rest, automation: lanes } : rest;
}

// ---------------------------------------------------------------- tempo

/** The tempo the song plays at song tick `tick` (ramps included). */
export function tempoAtTick(a: Arrangement | undefined, base: number, tick: number): number {
  const pts = a?.tempo ?? [];
  return pts.length ? tempoAt(compileTempo(pts, base), base, tick) : base;
}

export const tempoPoint = (a: Arrangement, tick: number): TempoPoint | undefined => a.tempo?.find((p) => p.tick === tick);

/** Add (or replace) a jump point. */
export function addTempo(a: Arrangement, tick: number, bpm: number): Arrangement {
  const t = Math.max(0, Math.round(tick));
  const b = clampBpm(bpm);
  const old = tempoPoint(a, t);
  if (old && old.bpm === b && !old.ramp) return a;
  return withTempo(a, [...(a.tempo ?? []).filter((p) => p.tick !== t), { tick: t, bpm: b }]);
}

/** Move a point to another tick; it replaces a point already there. */
export function moveTempo(a: Arrangement, from: number, to: number): Arrangement {
  const p = tempoPoint(a, from);
  const t = Math.max(0, Math.round(to));
  if (!p || t === from) return a;
  return withTempo(a, [...(a.tempo ?? []).filter((x) => x.tick !== from && x.tick !== t), { ...p, tick: t }]);
}

/** Change a point's bpm (its ramp stays). */
export function setTempo(a: Arrangement, tick: number, bpm: number): Arrangement {
  const p = tempoPoint(a, tick);
  const b = clampBpm(bpm);
  if (!p || p.bpm === b) return a;
  return withTempo(a, (a.tempo ?? []).map((x) => (x === p ? { ...p, bpm: b } : x)));
}

/** Make a point a ramp over `ramp` ticks, or a jump (0). */
export function setTempoRamp(a: Arrangement, tick: number, ramp: number): Arrangement {
  const p = tempoPoint(a, tick);
  const r = Math.max(0, Math.round(ramp));
  if (!p || (p.ramp ?? 0) === r) return a;
  const { ramp: _, ...jump } = p;
  return withTempo(a, (a.tempo ?? []).map((x) => (x === p ? (r > 0 ? { ...jump, ramp: r } : jump) : x)));
}

export function removeTempo(a: Arrangement, tick: number): Arrangement {
  if (!tempoPoint(a, tick)) return a;
  return withTempo(a, (a.tempo ?? []).filter((p) => p.tick !== tick));
}

// ---------------------------------------------------------------- automation

export const autoLane = (a: Arrangement, device: string, param: string): AutoLane | undefined =>
  a.automation?.find((l) => l.device === device && l.param === param);

/** Sorted, whole non-negative ticks, finite values, last wins on a tick. */
export function cleanPoints(points: readonly AutoPoint[]): AutoPoint[] {
  const m = new Map<number, AutoPoint>();
  for (const p of points) {
    if (!Number.isFinite(p.tick) || !Number.isFinite(p.value)) continue;
    const tick = Math.max(0, Math.round(p.tick));
    m.set(tick, { tick, value: p.value });
  }
  return sortByTick([...m.values()]);
}

const samePoints = (x: readonly AutoPoint[], y: readonly AutoPoint[]) => x.length === y.length && x.every((p, i) => p.tick === y[i]!.tick && p.value === y[i]!.value);

/** Replace a lane's points (none: the lane goes). */
export function setAutomation(a: Arrangement, device: string, param: string, points: readonly AutoPoint[]): Arrangement {
  const pts = cleanPoints(points);
  const old = autoLane(a, device, param);
  if (old ? samePoints(old.points, pts) : !pts.length) return a;
  const others = (a.automation ?? []).filter((l) => l !== old);
  if (!pts.length) return withAutomation(a, others);
  const lane: AutoLane = { device, param, points: pts };
  return withAutomation(a, old ? (a.automation ?? []).map((l) => (l === old ? lane : l)) : [...others, lane]);
}

export function addAutoPoint(a: Arrangement, device: string, param: string, p: AutoPoint): Arrangement {
  const pts = autoLane(a, device, param)?.points ?? [];
  return setAutomation(a, device, param, [...pts.filter((x) => x.tick !== Math.round(p.tick)), p]);
}

/** Move the point at `from` to a new tick and value (it replaces a point already there). */
export function moveAutoPoint(a: Arrangement, device: string, param: string, from: number, to: AutoPoint): Arrangement {
  const pts = autoLane(a, device, param)?.points ?? [];
  if (!pts.some((x) => x.tick === from)) return a;
  const t = Math.max(0, Math.round(to.tick));
  return setAutomation(a, device, param, [...pts.filter((x) => x.tick !== from && x.tick !== t), { tick: t, value: to.value }]);
}

export function removeAutoPoint(a: Arrangement, device: string, param: string, tick: number): Arrangement {
  const pts = autoLane(a, device, param)?.points ?? [];
  return setAutomation(a, device, param, pts.filter((x) => x.tick !== tick));
}

export const clearAutomation = (a: Arrangement, device: string, param: string): Arrangement => setAutomation(a, device, param, []);

/** The lanes whose device is on track `i` (instrument or effects), or is its mixer strip (`mix:<track id>`). */
export function trackLanes(p: Project, i: number): AutoLane[] {
  const t = p.tracks[i];
  if (!t) return [];
  const ids = new Set([...[t.instrument, ...t.effects].filter((d): d is DeviceRef => !!d).map((d) => d.id), mixDevice(t.id)]);
  return (p.arrangement?.automation ?? []).filter((l) => ids.has(l.device));
}

// ---------------------------------------------------------------- follow

const sameFollow = (x: SceneFollow | undefined, y: SceneFollow | null) =>
  (!x && !y) || (!!x && !!y && x.bars === y.bars && x.action === y.action && x.chance === y.chance);

/** Set (or clear, null) a scene's follow action. A chance of 1 is left out. Invalid follows change nothing. */
export function setSceneFollow(p: Project, row: number, follow: SceneFollow | null): Project {
  const s = p.scenes[row];
  if (!s) return p;
  const f = follow && (follow.chance === undefined || follow.chance >= 1 ? { bars: follow.bars, action: follow.action } : { bars: follow.bars, action: follow.action, chance: follow.chance });
  if (f && !validFollow(f)) return p;
  if (sameFollow(s.follow, f)) return p;
  const { follow: _, ...rest } = s;
  return { ...p, scenes: p.scenes.map((x, j) => (j === row ? (f ? { ...rest, follow: f } : rest) : x)) };
}

/** The badge a scene button shows: →4 next, ←4 prev, ⇤4 first, ⤨4 any, ↻4 again, ■4 stop. */
export const FOLLOW_GLYPH = { next: '→', prev: '←', first: '⇤', any: '⤨', again: '↻', stop: '■' } as const;
export const followBadge = (f: SceneFollow | undefined): string => (f ? `${FOLLOW_GLYPH[f.action]}${f.bars}` : '');
