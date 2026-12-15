/**
 * Return buses, sends and the master chain (issue #26).
 *
 * Every chain in a project has an index: tracks 0..TRACKS-1, then return A,
 * return B and the master chain. The same index names the chain's mixer ring,
 * so the shell, the worklet and the native mixer agree on one numbering.
 *
 * Effects render ahead of playback in the shell, so the bus sums do too: the
 * `BusRouter` collects each block's track chain outputs, sums the sends into
 * the returns, and (when the master chain has an effect) sums the whole mix
 * for the master chain. Every sum uses `mixInto` in ring order, so an export
 * makes the same bytes as playback.
 */
import { mixInto, RETURNS, routingGains, type RoutingGains } from './mix.ts';
import { BUS_FX, emptyReturns, RETURN_NAMES, TRACKS, type Bus, type DeviceRef, type Project, type Send, type Track } from './project.ts';

export const RETURN_A = TRACKS;
export const RETURN_B = TRACKS + 1;
export const MASTER_CHAIN = TRACKS + RETURNS;
/** Mixer rings: one per track, one per return, one for the master chain's output. */
export const RINGS = MASTER_CHAIN + 1;

export function isReturn(chain: number): boolean { return chain === RETURN_A || chain === RETURN_B; }
export function isBus(chain: number): boolean { return chain >= RETURN_A && chain <= MASTER_CHAIN; }

/** The project's returns, filled in for files from before returns existed. */
export function returnsOf(p: Project): readonly Bus[] {
  return p.returns && p.returns.length === RETURNS ? p.returns : emptyReturns().map((d, i) => p.returns?.[i] ?? d);
}

/** The instrument of chain `i` (buses have none). */
export function chainInstrument(p: Project, i: number): DeviceRef | null {
  return i < TRACKS ? p.tracks[i]?.instrument ?? null : null;
}

/** The effects of chain `i`, or undefined when there is no such chain. */
export function chainEffects(p: Project, i: number): readonly DeviceRef[] | undefined {
  if (i >= 0 && i < TRACKS) return p.tracks[i]?.effects;
  if (isReturn(i)) return returnsOf(p)[i - RETURN_A]!.effects;
  if (i === MASTER_CHAIN) return p.masterEffects ?? [];
  return undefined;
}

/** A project with chain `i`'s effects replaced. */
export function withChainEffects(p: Project, i: number, effects: readonly DeviceRef[]): Project {
  if (i >= 0 && i < TRACKS) return { ...p, tracks: p.tracks.map((t, j) => (j === i ? { ...t, effects } : t)) };
  if (isReturn(i)) return { ...p, returns: returnsOf(p).map((b, r) => (r === i - RETURN_A ? { ...b, effects } : b)) };
  if (i === MASTER_CHAIN) return { ...p, masterEffects: effects };
  return p;
}

/** The most effects chain `i` takes. */
export function chainCapacity(i: number): number { return isBus(i) ? BUS_FX : 2; }

/** A chain's name for people: the track's name, `RETURN A`, `RETURN B` or `MASTER`. */
export function chainName(p: Project, i: number): string {
  if (i < TRACKS) return p.tracks[i]?.name ?? `${i + 1}`;
  if (isReturn(i)) return `RETURN ${returnsOf(p)[i - RETURN_A]!.name}`;
  return 'MASTER';
}

/** Every chain: its index, instrument and effects. */
export function allChains(p: Project): { readonly chain: number; readonly instrument: DeviceRef | null; readonly effects: readonly DeviceRef[] }[] {
  const out = p.tracks.map((t, chain) => ({ chain, instrument: t.instrument, effects: t.effects }));
  returnsOf(p).forEach((b, r) => out.push({ chain: RETURN_A + r, instrument: null, effects: b.effects }));
  out.push({ chain: MASTER_CHAIN, instrument: null, effects: p.masterEffects ?? [] });
  return out;
}

/** Where a module is: its chain and slot (0 = instrument, 1.. = effects). */
export function findModule(p: Project, id: string): { readonly chain: number; readonly slot: number; readonly ref: DeviceRef } | null {
  for (const c of allChains(p)) {
    if (c.instrument?.id === id) return { chain: c.chain, slot: 0, ref: c.instrument };
    const k = c.effects.findIndex((e) => e.id === id);
    if (k >= 0) return { chain: c.chain, slot: k + 1, ref: c.effects[k]! };
  }
  return null;
}

/** A project with module `id` (wherever it is) changed by `fn`. */
export function editModule(p: Project, id: string, fn: (d: DeviceRef) => DeviceRef): Project {
  const upd = (d: DeviceRef) => (d.id === id ? fn(d) : d);
  return {
    ...p,
    tracks: p.tracks.map((t) => (t.instrument?.id === id || t.effects.some((e) => e.id === id) ? { ...t, instrument: t.instrument && upd(t.instrument), effects: t.effects.map(upd) } : t)),
    ...(p.returns ? { returns: p.returns.map((b) => (b.effects.some((e) => e.id === id) ? { ...b, effects: b.effects.map(upd) } : b)) } : {}),
    ...(p.masterEffects?.some((e) => e.id === id) ? { masterEffects: p.masterEffects.map(upd) } : {}),
  };
}

/** A track's send to return `r` (0 = A), or null when off. */
export function sendOf(t: Track, r: number): Send | null {
  const s = t.sends?.[r];
  return s && s.db > -70 ? s : null;
}

/** A track with its send to return `r` set (null or ≤ -70 dB turns it off). */
export function withSend(t: Track, r: number, send: Send | null): Track {
  const list = RETURN_NAMES.map((_, k) => (k === r ? (send && send.db > -70 ? { db: Math.min(6, send.db), ...(send.pre ? { pre: true } : {}) } : null) : sendOf(t, k)));
  const { sends: _old, ...rest } = t;
  return list.some((x) => x) ? { ...rest, sends: list } : rest;
}

/** Gains for the mixer and the bus sums. A bypassed instrument silences its track (and its sends) like mute. */
export function projectGains(p: Project): RoutingGains {
  return routingGains(p.tracks.map((t) => (t.instrument?.bypass ? { ...t, mute: true } : t)), returnsOf(p));
}

/**
 * Which buses process this block. A return runs while any track sends to it
 * or it has an effect (so a reverb's tail rings out after the sends stop). The
 * master chain runs while it has an effect that is not bypassed; then the
 * shell sums the whole mix and the mixer plays the master chain's ring.
 */
export function busesLive(p: Project): { readonly returns: readonly boolean[]; readonly master: boolean } {
  const rets = returnsOf(p);
  const returns = rets.map((b, r) => b.effects.some((e) => !e.bypass) || p.tracks.some((t) => sendOf(t, r) !== null));
  return { returns, master: (p.masterEffects ?? []).some((e) => !e.bypass) };
}

interface BusEntry {
  readonly frames: number;
  readonly gains: RoutingGains;
  readonly live: { readonly returns: readonly boolean[]; readonly master: boolean };
  readonly waitTracks: Set<number>;
  readonly pcm: (Float32Array | undefined)[];
  /** Returns still processing for the master sum; null before the returns started. */
  waitReturns: Set<number> | null;
  readonly rets: (Float32Array | undefined)[];
}

/**
 * Collects each block's track chain outputs and makes the bus inputs: one
 * per live return (the sends' sum) and, when the master chain is live, the
 * whole mix (tracks and returns through their strips). A track that fails
 * counts as silence. Pure: the shell runs the returned buffers through the
 * bus chains and hands their outputs back with `ret`.
 */
export class BusRouter {
  private readonly entries = new Map<number, BusEntry>();

  constructor(private readonly out: {
    /** Return `r`'s input for block `t0`, to run through its chain. */
    readonly ret: (r: number, t0: number, pcm: Float32Array) => void;
    /** The master chain's input for block `t0`. */
    readonly master: (t0: number, pcm: Float32Array) => void;
  }) {}

  /** Start block `t0`: the tracks that will deliver, and the routing it uses. Nothing is opened when no bus is live. */
  open(t0: number, frames: number, tracks: readonly number[], gains: RoutingGains, live: { readonly returns: readonly boolean[]; readonly master: boolean }): void {
    if (!live.returns.some(Boolean) && !live.master) return;
    const e: BusEntry = { frames, gains, live, waitTracks: new Set(tracks), pcm: [], waitReturns: null, rets: [] };
    this.entries.set(t0, e);
    if (e.waitTracks.size === 0) this.tracksDone(t0, e);
  }

  /** Whether block `t0` wants track `i`'s chain output. */
  wants(i: number, t0: number): boolean { return this.entries.get(t0)?.waitTracks.has(i) ?? false; }

  /** Track `i`'s chain output for `t0` (null: it failed, use silence). */
  track(i: number, t0: number, pcm: Float32Array | null): void {
    const e = this.entries.get(t0);
    if (!e || !e.waitTracks.delete(i)) return;
    if (pcm) e.pcm[i] = pcm;
    if (e.waitTracks.size === 0) this.tracksDone(t0, e);
  }

  /** Return `r`'s chain output for `t0` (null: it failed). */
  ret(r: number, t0: number, pcm: Float32Array | null): void {
    const e = this.entries.get(t0);
    if (!e?.waitReturns || !e.waitReturns.delete(r)) return;
    if (pcm) e.rets[r] = pcm;
    if (e.waitReturns.size === 0) this.masterDone(t0, e);
  }

  /** A track whose device stopped: blocks waiting for it go on with silence. */
  failTrack(i: number): void {
    for (const t0 of [...this.entries.keys()]) this.track(i, t0, null);
  }

  /** Forget blocks that start before `frame` (too late to be heard). */
  dropBefore(frame: number): void {
    for (const t0 of this.entries.keys()) if (t0 < frame) this.entries.delete(t0);
  }

  clear(): void { this.entries.clear(); }

  get size(): number { return this.entries.size; }

  private tracksDone(t0: number, e: BusEntry): void {
    const n = e.gains.sends.length / RETURNS;
    const inputs: [number, Float32Array][] = [];
    for (let r = 0; r < RETURNS; r++) {
      if (!e.live.returns[r]) continue;
      const input = new Float32Array(e.frames * 2);
      for (let i = 0; i < n; i++) {
        const g = e.gains.sends[i * RETURNS + r]!;
        const pcm = e.pcm[i];
        if (pcm && g > 0) mixInto(input, 0, pcm, 0, e.frames, g, g);
      }
      inputs.push([r, input]);
    }
    // Every return is awaited before any starts: a chain with no effects answers at once.
    if (e.live.master) e.waitReturns = new Set(inputs.map(([r]) => r));
    else this.entries.delete(t0);
    for (const [r, input] of inputs) this.out.ret(r, t0, input);
    if (e.live.master && inputs.length === 0) this.masterDone(t0, e);
  }

  private masterDone(t0: number, e: BusEntry): void {
    this.entries.delete(t0);
    const n = e.gains.sends.length / RETURNS;
    const g = e.gains.rings;
    const sum = new Float32Array(e.frames * 2);
    for (let i = 0; i < n; i++) { const pcm = e.pcm[i]; if (pcm) mixInto(sum, 0, pcm, 0, e.frames, g[i * 2]!, g[i * 2 + 1]!); }
    for (let r = 0; r < RETURNS; r++) { const pcm = e.rets[r]; if (pcm) mixInto(sum, 0, pcm, 0, e.frames, g[(n + r) * 2]!, g[(n + r) * 2 + 1]!); }
    this.out.master(t0, sum);
  }
}
