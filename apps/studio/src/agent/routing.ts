/**
 * Return buses, sends and the master chain for the agent tools (issue #26). Tracks count from 1; the returns are
 * "A".."H" (as many as exist) and the master chain is "master", as the MIX view labels them. Only types come from the store, so the
 * tests run these against a stand-in.
 */
import { chainCapacity, chainEffects, chainInstrument, FILTER_MAX, FILTER_MIN, isBus, isReturn, isTrackChain, MASTER_CHAIN, MAX_RETURNS, RETURN_A, RETURN_NAMES, returnsOf, sendOf, MAX_TRACKS, WIDTH_MAX, type DeviceRef, type Project, type StripPatch, type StripSettings, type Track } from '@wubl/engine';
import type { Store } from '../state.svelte.ts';
import { bool, intIn, numIn, opt, str, ToolError, trackCount } from './args.ts';

type RoutingStore = Pick<Store, 'project' | 'setSend' | 'setReturn' | 'renameTrack' | 'setMix' | 'setStrip' | 'chainLatency'>;

/** A track (from 1), a return ("A".."H") or the master chain ("master") in a tool's schema. */
export const CHAIN_ARG = { type: ['integer', 'string'], description: `a track from 1 (up to ${MAX_TRACKS}), a return "A".."${RETURN_NAMES[MAX_RETURNS - 1]}", or "master"` } as const;
/** A track (from 1) or a return ("A".."H"). */
export const STRIP_ARG = { type: ['integer', 'string'], description: `a track from 1 (up to ${MAX_TRACKS}), or a return "A".."${RETURN_NAMES[MAX_RETURNS - 1]}"` } as const;

/** The return a letter names, if the project has it. */
function returnIndex(letter: string): number {
  const r = RETURN_NAMES.findIndex((n) => n === letter.trim().toUpperCase());
  return r;
}

/** A tool's track argument → chain index: tracks from 0, returns from RETURN_A, then the master. */
export function chain0(v: unknown, what = 'track', master = true): number {
  const n = trackCount();
  if (typeof v === 'string') {
    const s = v.trim();
    if (/^[a-h]$/i.test(s)) {
      const r = returnIndex(s);
      if (r >= returnCount()) throw new ToolError(`there is no return ${s.toUpperCase()}: the returns are ${returnLetters()} (returns add makes another)`);
      return RETURN_A + r;
    }
    if (master && /^master$/i.test(s)) return MASTER_CHAIN;
    if (/^\d+$/.test(s)) return intIn(Number(s), 1, n, what) - 1;
  }
  if (typeof v === 'number') return intIn(v, 1, n, what) - 1;
  throw new ToolError(`${what} must be a track 1–${n}, a return ${returnLetters()}${master ? ' or "master"' : ''}`);
}

let returns: () => number = () => 2;
/** Returns in the project the tool works on (bound by runTool with the project). */
export function bindReturns(fn: () => number): void { returns = fn; }
const returnCount = () => returns();
const returnLetters = () => RETURN_NAMES.slice(0, returnCount()).map((x) => `"${x}"`).join(', ');

/** A chain index as the tools name it: 1.., "A".. or "master". */
export function chainLabel(i: number): number | string {
  if (isTrackChain(i)) return i + 1;
  if (isReturn(i)) return RETURN_NAMES[i - RETURN_A]!;
  return 'master';
}

/** How the tools' messages name a chain. */
export function chainWords(i: number): string {
  return isTrackChain(i) ? `track ${i + 1}` : i === MASTER_CHAIN ? 'the master chain' : `return ${RETURN_NAMES[i - RETURN_A]}`;
}

/** The module at chain `i`, slot `slot` (0 = instrument, 1.. = effects), or a ToolError saying what is there. */
export function moduleIn(p: Project, i: number, slot: number): DeviceRef {
  if (isBus(i) && slot === 0) throw new ToolError(`${chainWords(i)} takes effects only: its chain slots are 1–${chainCapacity(i)}`);
  const ref = slot === 0 ? chainInstrument(p, i) : chainEffects(p, i)?.[slot - 1];
  if (!ref) throw new ToolError(`${chainWords(i)} has no module in chain slot ${slot}${slot === 0 ? ' (no instrument)' : ''}`);
  return ref;
}

/** A track's sends: `{ A, B, … }` (one per return), each `{ db, pre }` or null when off. */
export function sendsOut(t: Track, p?: Project): Record<string, { db: number; pre: boolean } | null> {
  const n = p ? returnsOf(p).length : Math.max(2, t.sends?.length ?? 0);
  return Object.fromEntries(RETURN_NAMES.slice(0, n).map((name, r) => { const s = sendOf(t, r); return [name, s ? { db: s.db, pre: !!s.pre } : null]; }));
}

/** The returns' and master's strips and chains, with each effect described by `fx` (chain slot from 1). */
export function busesOut<M>(p: Project, fx: (ref: DeviceRef, chain: number) => M, latency: (chain: number) => number = () => 0) {
  const ml = latency(MASTER_CHAIN);
  return {
    returns: returnsOf(p).map((b, r) => ({
      track: b.name, name: `RETURN ${b.name}`, volume_db: b.volume, pan: b.pan, mute: b.mute, solo: b.solo, ...stripOut(b, latency(RETURN_A + r)),
      effects: b.effects.map((e, j) => fx(e, j + 1)),
      fed_by: p.tracks.flatMap((t, i) => { const s = sendOf(t, r); return s ? [{ track: i + 1, db: s.db, pre: !!s.pre }] : []; }),
    })),
    master: { track: 'master', volume_db: p.masterVolume ?? 0, ...(ml > 0 ? { latency_frames: ml, latency_ms: latencyMs(ml) } : {}), effects: (p.masterEffects ?? []).map((e, j) => fx(e, j + 1)) },
  };
}

/** Parse `sends: { A?: {db?, pre?} | null, B?: … }` → per-return changes (db -70 = off). */
export function parseSends(v: unknown): { r: number; db?: number; pre?: boolean }[] {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new ToolError('sends must be an object like { "A": { "db": -12 }, "B": null }');
  const out: { r: number; db?: number; pre?: boolean }[] = [];
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    const r = returnIndex(k);
    if (r < 0 || r >= returnCount()) throw new ToolError(`sends has no return "${k}": the returns are ${returnLetters()}`);
    if (x === null || x === false) { out.push({ r, db: -70 }); continue; }
    if (typeof x !== 'object' || Array.isArray(x)) throw new ToolError(`sends.${RETURN_NAMES[r]} must be { db?, pre? } or null (off)`);
    const s = x as Record<string, unknown>;
    for (const key of Object.keys(s)) if (key !== 'db' && key !== 'pre') throw new ToolError(`sends.${RETURN_NAMES[r]} takes db and pre, not ${key}`);
    const db = 'db' in s ? (s.db === null ? -70 : numIn(s.db, -200, 6, `sends.${RETURN_NAMES[r]}.db`)) : undefined;
    const pre = opt(s.pre, (p) => bool(p, `sends.${RETURN_NAMES[r]}.pre`));
    out.push({ r, ...(db !== undefined ? { db: Math.max(-70, db) } : {}), ...(pre !== undefined ? { pre } : {}) });
  }
  return out;
}

/** Frames → milliseconds at 48 kHz, to 0.1 ms. */
export const latencyMs = (frames: number) => Math.round(frames / 4.8) / 10;

/** A strip's tone, width and latency as the tools show them; only what is set (and latency when there is some). */
export function stripOut(s: StripSettings, latency = 0) {
  return {
    ...(s.hpf !== undefined ? { hpf_hz: s.hpf } : {}),
    ...(s.lpf !== undefined ? { lpf_hz: s.lpf } : {}),
    ...(s.width !== undefined ? { width: s.width } : {}),
    ...(latency > 0 ? { latency_frames: latency, latency_ms: latencyMs(latency) } : {}),
  };
}

/** set_track's hpf_hz / lpf_hz / width → a strip patch (null or 0 turns a filter off; null width is 1). */
export function parseStripTone(a: Record<string, unknown>): StripPatch {
  const cut = (k: string): number | null | undefined => {
    if (!(k in a) || a[k] === undefined) return undefined;
    if (a[k] === null || a[k] === 0) return null;
    return numIn(a[k], FILTER_MIN, FILTER_MAX, k);
  };
  const hpf = cut('hpf_hz');
  const lpf = cut('lpf_hz');
  const width = !('width' in a) || a.width === undefined ? undefined : a.width === null ? null : numIn(a.width, 0, WIDTH_MAX, 'width');
  return { ...(hpf !== undefined ? { hpf } : {}), ...(lpf !== undefined ? { lpf } : {}), ...(width !== undefined ? { width } : {}) };
}

/** set_track: a track's (or group's) name, strip, tone and sends, or a return's strip and tone. */
export function setStrip(store: RoutingStore, a: Record<string, unknown>) {
  const i = chain0(a.track, 'track', false);
  const volume = opt(a.volume_db, (v) => numIn(v, -70, 6, 'volume_db'));
  const pan = opt(a.pan, (v) => numIn(v, -1, 1, 'pan'));
  const mute = opt(a.mute, (v) => bool(v, 'mute'));
  const solo = opt(a.solo, (v) => bool(v, 'solo'));
  const tone = parseStripTone(a);
  const toned = Object.keys(tone).length > 0;
  if (isReturn(i)) {
    const r = i - RETURN_A;
    const not = ['name', 'sends'].filter((k) => a[k] !== undefined && a[k] !== null);
    if (not.length) throw new ToolError(`return ${RETURN_NAMES[r]} takes volume_db, pan, mute, solo, hpf_hz, lpf_hz and width only (not ${not.join(', ')}); its effects are add_module / module with track "${RETURN_NAMES[r]}"`);
    store.setReturn(r, { volume, pan, mute, solo });
    if (toned) store.setStrip(i, tone);
    const b = returnsOf(store.project)[r]!;
    return { ok: true, track: b.name, name: `RETURN ${b.name}`, volume_db: b.volume, pan: b.pan, mute: b.mute, solo: b.solo, ...stripOut(b, store.chainLatency(i)) };
  }
  const name = opt(a.name, (v) => str(v, 'name', 12));
  const sends = opt(a.sends, parseSends) ?? [];
  if (name) store.renameTrack(i, name);
  store.setMix(i, { volume, pan, mute, solo });
  if (toned) store.setStrip(i, tone);
  for (const s of sends) store.setSend(i, s.r, { ...(s.db !== undefined ? { db: s.db } : {}), ...(s.pre !== undefined ? { pre: s.pre } : {}) });
  const t = store.project.tracks[i]!;
  return { ok: true, track: i + 1, name: t.name, volume_db: t.volume, pan: t.pan, mute: t.mute, solo: t.solo, ...stripOut(t, store.chainLatency(i)), sends: sendsOut(t, store.project) };
}
