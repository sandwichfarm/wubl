/**
 * Song-wide timeline surgery and named sections: insert or remove bars across every track (regions, automation,
 * tempo points, markers, the loop and the sections all move together), copy a stretch of the song elsewhere, and
 * compile automation curves (exponential, S-curves, steps, synced LFOs…) to the lane points the engine plays.
 * Pure: each function takes a project and returns a new one.
 */
import { commonMeter, contextOf, emptyArrangement, newId, newRegion, placeRegion, regionEnd, TICKS_PER_BAR, withContext, type Arrangement, type AutoPoint, type Project, type Region, type Section } from '@wubl/engine';

const arrangementOf = (p: Project): Arrangement => p.arrangement ?? emptyArrangement();

/** Shift every song position at or after `at` by `by` ticks (by < 0 only after removing what was in the gap). */
const moveTick = (t: number, at: number, by: number) => (t >= at ? t + by : t);

/** Insert `ticks` of silence at song tick `at`: everything from there on moves later. A region across `at` is split. */
export function insertTime(p: Project, at: number, ticks: number): Project {
  if (ticks <= 0) return p;
  const a = arrangementOf(p);
  const lanes = a.lanes.map((lane) => lane.flatMap((r): Region[] => {
    if (regionEnd(r) <= at) return [r];
    if (r.startTick >= at) return [{ ...r, startTick: r.startTick + ticks }];
    const head = at - r.startTick;
    return [{ ...r, lengthTicks: head }, { ...r, id: newId('rgn'), startTick: at + ticks, lengthTicks: r.lengthTicks - head, offsetTicks: r.offsetTicks + head }];
  }));
  const next: Arrangement = {
    ...a,
    lanes,
    markers: a.markers.map((m) => ({ ...m, tick: moveTick(m.tick, at, ticks) })),
    loop: { ...a.loop, startTick: moveTick(a.loop.startTick, at, ticks), endTick: a.loop.endTick > at ? a.loop.endTick + ticks : a.loop.endTick },
    ...(a.tempo ? { tempo: a.tempo.map((t) => ({ ...t, tick: moveTick(t.tick, at, ticks) })) } : {}),
    ...(a.automation ? { automation: a.automation.map((l) => ({ ...l, points: l.points.map((pt) => ({ ...pt, tick: moveTick(pt.tick, at, ticks) })) })) } : {}),
  };
  const sections = contextOf(p).sections?.map((s): Section => {
    if (s.startTick >= at) return { ...s, startTick: s.startTick + ticks };
    if (s.startTick + s.lengthTicks > at) return { ...s, lengthTicks: s.lengthTicks + ticks };
    return s;
  });
  return withContext({ ...p, arrangement: next }, (c) => (sections ? { ...c, sections } : c));
}

/** Remove `ticks` of song from `at`: what was there goes, everything after moves earlier. */
export function removeTime(p: Project, at: number, ticks: number): Project {
  if (ticks <= 0) return p;
  const end = at + ticks;
  const a = arrangementOf(p);
  const cut = (t: number) => (t >= end ? t - ticks : t);
  const lanes = a.lanes.map((lane) => lane.flatMap((r): Region[] => {
    const ra = r.startTick, rb = regionEnd(r);
    if (rb <= at) return [r];
    if (ra >= end) return [{ ...r, startTick: ra - ticks }];
    const out: Region[] = [];
    if (ra < at) out.push({ ...r, lengthTicks: at - ra });
    if (rb > end) out.push({ ...r, id: ra < at ? newId('rgn') : r.id, startTick: at, lengthTicks: rb - end, offsetTicks: r.offsetTicks + (end - ra) });
    return out;
  }));
  const inGap = (t: number) => t >= at && t < end;
  const next: Arrangement = {
    ...a,
    lanes,
    markers: a.markers.filter((m) => !inGap(m.tick)).map((m) => ({ ...m, tick: cut(m.tick) })),
    loop: { ...a.loop, startTick: inGap(a.loop.startTick) ? at : cut(a.loop.startTick), endTick: Math.max(inGap(a.loop.endTick) ? at : cut(a.loop.endTick), (inGap(a.loop.startTick) ? at : cut(a.loop.startTick)) + TICKS_PER_BAR) },
    ...(a.tempo ? { tempo: a.tempo.filter((t) => !inGap(t.tick)).map((t) => ({ ...t, tick: cut(t.tick) })) } : {}),
    ...(a.automation ? { automation: a.automation.map((l) => ({ ...l, points: l.points.filter((pt) => !inGap(pt.tick)).map((pt) => ({ ...pt, tick: cut(pt.tick) })) })) } : {}),
  };
  const sections = contextOf(p).sections?.flatMap((s): Section[] => {
    const sa = s.startTick, sb = s.startTick + s.lengthTicks;
    if (sb <= at) return [s];
    if (sa >= end) return [{ ...s, startTick: sa - ticks }];
    const kept = Math.max(0, at - sa) + Math.max(0, sb - end);
    return kept > 0 ? [{ ...s, startTick: Math.min(sa, at), lengthTicks: kept }] : [];
  });
  return withContext({ ...p, arrangement: next }, (c) => (sections ? { ...c, sections } : c));
}

/**
 * Copy the song from `from` for `ticks` to `to` (regions and automation points), over whatever is there. With
 * `insert`, room is made first so nothing is overwritten (the copy lands at `to`, later material moves on).
 */
export function copyTime(p: Project, from: number, ticks: number, to: number, insert = true): Project {
  let q = insert ? insertTime(p, to, ticks) : p;
  // After inserting, a source that was at or after `to` has moved.
  const src = insert && from >= to ? from + ticks : from;
  const a = arrangementOf(q);
  const end = src + ticks;
  const lanes = a.lanes.map((lane) => {
    let out = [...lane];
    for (const r of lane) {
      const ra = Math.max(r.startTick, src), rb = Math.min(regionEnd(r), end);
      if (rb <= ra) continue;
      out = placeRegion(out, { ...newRegion(r.slot, to + (ra - src), rb - ra, r.offsetTicks + (ra - r.startTick)), ...(r.clip ? { clip: { ...r.clip, id: newId('clip') } } : {}) });
    }
    return out;
  });
  const automation = a.automation?.map((l) => {
    const copied = l.points.filter((pt) => pt.tick >= src && pt.tick < end).map((pt) => ({ tick: to + (pt.tick - src), value: pt.value }));
    if (!copied.length) return l;
    const kept = l.points.filter((pt) => pt.tick < to || pt.tick >= to + ticks);
    return { ...l, points: [...kept, ...copied].sort((x, y) => x.tick - y.tick) };
  });
  q = { ...q, arrangement: { ...a, lanes, ...(automation ? { automation } : {}) } };
  return q;
}

/** Lay sections end to end from `start`; returns them with ids (an existing section's id is kept by name). */
export function layoutSections(prev: readonly Section[] | undefined, list: readonly { name: string; bars: number; energy?: number; description?: string }[], start: number, grid = commonMeter): Section[] {
  let t = start;
  return list.map((s) => {
    const old = prev?.find((x) => x.name.toLowerCase() === s.name.toLowerCase());
    const out: Section = {
      id: old?.id ?? newId('sec'), name: s.name, startTick: t, lengthTicks: grid.tick(grid.bar(t) + s.bars) - t,
      ...(s.energy !== undefined ? { energy: s.energy } : {}), ...(s.description ? { description: s.description } : {}),
    };
    t += out.lengthTicks;
    return out;
  });
}

export type CurveShape = 'linear' | 'exponential' | 'logarithmic' | 's_curve' | 'step' | 'hold' | 'lfo';
export const CURVE_SHAPES: readonly CurveShape[] = ['linear', 'exponential', 'logarithmic', 's_curve', 'step', 'hold', 'lfo'];
export type LfoWave = 'sine' | 'triangle' | 'square' | 'saw' | 'ramp_down';

export interface Curve {
  readonly from: number;
  readonly to: number;
  readonly startTick: number;
  readonly endTick: number;
  readonly shape: CurveShape;
  /** Points per bar for smooth shapes (default 8), or the number of steps for `step`. */
  readonly resolution?: number;
  /** exponential / logarithmic steepness (default 3). */
  readonly power?: number;
  /** lfo: period in ticks, wave, and `from`..`to` as its range. */
  readonly periodTicks?: number;
  readonly wave?: LfoWave;
}

function lfo(wave: LfoWave, phase: number): number {
  const x = phase - Math.floor(phase);
  switch (wave) {
    case 'sine': return 0.5 - 0.5 * Math.cos(2 * Math.PI * x);
    case 'triangle': return x < 0.5 ? x * 2 : 2 - x * 2;
    case 'square': return x < 0.5 ? 1 : 0;
    case 'saw': return x;
    case 'ramp_down': return 1 - x;
  }
}

/**
 * The lane points for a curve. Between points the engine moves in straight lines, so smooth shapes are sampled
 * densely; `step` and `square` use pairs of points one tick apart to jump.
 */
export function curvePoints(c: Curve, max = 512): AutoPoint[] {
  const span = c.endTick - c.startTick;
  if (span <= 0) return [{ tick: c.startTick, value: c.to }];
  const at = (u: number) => c.from + (c.to - c.from) * u;
  const k = c.power ?? 3;
  const pts: AutoPoint[] = [];
  const push = (tick: number, value: number) => { const t = Math.round(tick); if (pts.length && pts.at(-1)!.tick >= t) pts.pop(); pts.push({ tick: t, value }); };
  if (c.shape === 'hold') return [{ tick: c.startTick, value: c.from }, { tick: c.endTick, value: c.from }];
  if (c.shape === 'linear') return [{ tick: c.startTick, value: c.from }, { tick: c.endTick, value: c.to }];
  if (c.shape === 'step') {
    const n = Math.max(1, Math.min(Math.floor(max / 2), Math.round(c.resolution ?? 4)));
    for (let i = 0; i < n; i++) {
      const t = c.startTick + (span * i) / n;
      const v = at(n === 1 ? 1 : i / (n - 1));
      if (i > 0) push(t - 1, pts.at(-1)!.value);
      push(t, v);
    }
    push(c.endTick, pts.at(-1)!.value);
    return pts;
  }
  const perBar = c.resolution ?? 8;
  if (c.shape === 'lfo') {
    const period = Math.max(1, c.periodTicks ?? TICKS_PER_BAR);
    const wave = c.wave ?? 'sine';
    const sharp = wave === 'square' || wave === 'saw' || wave === 'ramp_down';
    const perCycle = sharp ? 2 : Math.max(4, Math.round((perBar * period) / TICKS_PER_BAR) || 8);
    const n = Math.min(max - 2, Math.ceil((span / period) * perCycle));
    if (sharp) {
      for (let cyc = 0; c.startTick + cyc * period < c.endTick && pts.length < max - 4; cyc++) {
        const t0 = c.startTick + cyc * period;
        if (wave === 'square') { push(t0, at(1)); push(t0 + period / 2 - 1, at(1)); push(t0 + period / 2, at(0)); push(Math.min(c.endTick, t0 + period - 1), at(0)); }
        else { push(t0, at(wave === 'saw' ? 0 : 1)); push(Math.min(c.endTick, t0 + period - 1), at(wave === 'saw' ? 1 : 0)); }
      }
      return pts;
    }
    for (let i = 0; i <= n; i++) { const t = c.startTick + (span * i) / n; push(t, at(lfo(wave, (t - c.startTick) / period))); }
    return pts;
  }
  const n = Math.max(2, Math.min(max - 1, Math.ceil((span / TICKS_PER_BAR) * perBar)));
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const e = c.shape === 'exponential' ? (Math.exp(k * u) - 1) / (Math.exp(k) - 1)
      : c.shape === 'logarithmic' ? Math.log1p((Math.exp(k) - 1) * u) / k
        : 0.5 - 0.5 * Math.cos(Math.PI * u);
    push(c.startTick + span * u, at(e));
  }
  return pts;
}

/** Put curve points into a lane's points, replacing what was inside [start, end]. */
export function mergeCurve(points: readonly AutoPoint[], curve: readonly AutoPoint[]): AutoPoint[] {
  if (!curve.length) return [...points];
  const a = curve[0]!.tick, b = curve.at(-1)!.tick;
  return [...points.filter((p) => p.tick < a || p.tick > b), ...curve].sort((x, y) => x.tick - y.tick);
}
