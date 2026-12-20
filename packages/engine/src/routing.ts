/**
 * Groups, returns, sends, output routing and the master chain (issues #26, #45).
 *
 * Every chain in a project has an index in the mixer's ring layout: tracks
 * (groups are tracks) at 0..MAX_TRACKS-1, returns at RETURN_A.., then the
 * master chain. The layout is by capacity, so a project with fewer tracks or
 * returns leaves rings unused and no index moves when a track is added.
 *
 * A strip goes to the master unless its track's `output` names a group. The
 * mixer sums a strip with its fader ("direct") when it goes to the master,
 * its volume and pan are not automated and the master chain is idle, so those
 * faders act at once. Everything else is summed in the shell, render-ahead
 * like the effects: the `MixGraph` collects each block's chain outputs, sums
 * children into their groups, sends into the returns and the rest into the
 * master ring, always in ring order, so an export makes the same bytes as
 * playback.
 */
import { mixDevice, sendParam, type Arrangement } from './arrangement.ts';
import { dbToGain, MASTER_RING, mixInto, mixRamp, RING_RETURNS, RING_TRACKS, RINGS, routingGains, type RoutingGains } from './mix.ts';
import { DelayBank } from './strip.ts';
import { BUS_FX, emptyReturns, MAX_RETURNS, RETURN_NAMES, stripFields, TRACK_FX, type Bus, type DeviceRef, type Project, type Send, type Track } from './project.ts';

export const RETURN_A = RING_TRACKS;
export const RETURN_B = RING_TRACKS + 1;
export const MASTER_CHAIN = MASTER_RING;

export function isTrackChain(chain: number): boolean { return chain >= 0 && chain < RING_TRACKS; }
export function isReturn(chain: number): boolean { return chain >= RETURN_A && chain < RETURN_A + RING_RETURNS; }
export function isBus(chain: number): boolean { return chain >= RETURN_A && chain <= MASTER_CHAIN; }

/** The project's returns, filled in for files from before returns existed. */
export function returnsOf(p: Project): readonly Bus[] {
  const buses = p.returns;
  if (!buses?.length) return emptyReturns();
  // Chain dispatch and every return-stage reply read the same immutable list.
  return buses.length <= MAX_RETURNS ? buses : buses.slice(0, MAX_RETURNS);
}

/** Whether chain `i` exists in this project. */
export function chainExists(p: Project, i: number): boolean {
  if (isTrackChain(i)) return i < p.tracks.length;
  if (isReturn(i)) return i - RETURN_A < returnsOf(p).length;
  return i === MASTER_CHAIN;
}

/** The instrument of chain `i` (buses and groups have none). */
export function chainInstrument(p: Project, i: number): DeviceRef | null {
  return isTrackChain(i) ? p.tracks[i]?.instrument ?? null : null;
}

/** The effects of chain `i`, or undefined when there is no such chain. */
export function chainEffects(p: Project, i: number): readonly DeviceRef[] | undefined {
  if (isTrackChain(i)) return p.tracks[i]?.effects;
  if (isReturn(i)) return returnsOf(p)[i - RETURN_A]?.effects;
  if (i === MASTER_CHAIN) return p.masterEffects ?? [];
  return undefined;
}

/** A project with chain `i`'s effects replaced. */
export function withChainEffects(p: Project, i: number, effects: readonly DeviceRef[]): Project {
  if (isTrackChain(i)) return { ...p, tracks: p.tracks.map((t, j) => (j === i ? { ...t, effects } : t)) };
  if (isReturn(i)) return { ...p, returns: returnsOf(p).map((b, r) => (r === i - RETURN_A ? { ...b, effects } : b)) };
  if (i === MASTER_CHAIN) return { ...p, masterEffects: effects };
  return p;
}

/** The most effects chain `i` takes. */
export function chainCapacity(i: number): number { return isBus(i) ? BUS_FX : TRACK_FX; }

/** A chain's name for people: the track's name, `RETURN A`.. or `MASTER`. */
export function chainName(p: Project, i: number): string {
  if (isTrackChain(i)) return p.tracks[i]?.name ?? `${i + 1}`;
  if (isReturn(i)) return `RETURN ${returnsOf(p)[i - RETURN_A]?.name ?? RETURN_NAMES[i - RETURN_A]}`;
  return 'MASTER';
}

/** Every chain: its index, instrument and effects. Frozen tracks are left out unless `frozen`. */
export function allChains(p: Project, opts: { frozen?: boolean } = {}): { readonly chain: number; readonly instrument: DeviceRef | null; readonly effects: readonly DeviceRef[] }[] {
  const out = p.tracks.flatMap((t, chain) => (t.frozen && !opts.frozen ? [] : [{ chain, instrument: t.instrument, effects: t.effects }]));
  returnsOf(p).forEach((b, r) => out.push({ chain: RETURN_A + r, instrument: null, effects: b.effects }));
  out.push({ chain: MASTER_CHAIN, instrument: null, effects: p.masterEffects ?? [] });
  return out;
}

/** Where a module is: its chain and slot (0 = instrument, 1.. = effects). */
export function findModule(p: Project, id: string): { readonly chain: number; readonly slot: number; readonly ref: DeviceRef } | null {
  for (const c of allChains(p, { frozen: true })) {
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
  const n = Math.max(r + 1, t.sends?.length ?? 0);
  const list = Array.from({ length: n }, (_, k) => (k === r ? (send && send.db > -70 ? { db: Math.min(6, send.db), ...(send.pre ? { pre: true } : {}) } : null) : sendOf(t, k)));
  while (list.length && !list[list.length - 1]) list.pop();
  const { sends: _old, ...rest } = t;
  return list.some((x) => x) ? { ...rest, sends: list } : rest;
}

// ---------------------------------------------------------------- strip tone and slot shape

/** What `withStrip` changes: a cutoff (null or 0 turns the filter off) or the width (1 is unchanged). */
export interface StripPatch { readonly hpf?: number | null; readonly lpf?: number | null; readonly width?: number | null }

/**
 * A project with strip `chain`'s (a track, a group or a return) high-pass, low-pass or width changed, clamped
 * (cutoffs 20 Hz..20 kHz, a low-pass at 20 kHz is off; width 0..2). The master has no strip: `p` unchanged.
 */
export function withStrip(p: Project, chain: number, patch: StripPatch): Project {
  const apply = <T extends Track | Bus>(x: T): T => {
    const { hpf, lpf, width, ...rest } = x;
    const merged = {
      hpf: patch.hpf === undefined ? hpf : patch.hpf ?? undefined,
      lpf: patch.lpf === undefined ? lpf : patch.lpf ?? undefined,
      width: patch.width === undefined ? width : patch.width ?? undefined,
    };
    const next = { ...rest, ...stripFields(merged) } as T;
    return next.hpf === hpf && next.lpf === lpf && next.width === width ? x : next;
  };
  if (isTrackChain(chain)) {
    const t = p.tracks[chain];
    if (!t) return p;
    const n = apply(t);
    return n === t ? p : { ...p, tracks: p.tracks.map((x, j) => (j === chain ? n : x)) };
  }
  if (isReturn(chain)) {
    const rets = returnsOf(p);
    const b = rets[chain - RETURN_A];
    if (!b) return p;
    const n = apply(b);
    return n === b ? p : { ...p, returns: rets.map((x, r) => (r === chain - RETURN_A ? n : x)) };
  }
  return p;
}

/** What `withSlotShape` changes: the dry/wet blend (1 = wet only, the default) and the mid/side mode (null = stereo). */
export interface SlotPatch { readonly mix?: number; readonly ms?: 'mid' | 'side' | null }

/**
 * A project with effect `id`'s slot blend or mid/side mode changed (an instrument has no input: unchanged).
 * `mix` is clamped to 0..1; 1 and stereo are left out of the file.
 */
export function withSlotShape(p: Project, id: string, patch: SlotPatch): Project {
  const at = findModule(p, id);
  if (!at || at.slot === 0) return p;
  const d = at.ref;
  const m = patch.mix === undefined ? d.mix : Number.isFinite(patch.mix) ? Math.min(1, Math.max(0, patch.mix)) : d.mix;
  const mix = m !== undefined && m < 1 ? m : undefined;
  const ms = patch.ms === undefined ? d.ms : patch.ms === 'mid' || patch.ms === 'side' ? patch.ms : undefined;
  if (mix === d.mix && ms === d.ms) return p;
  return editModule(p, id, (r) => {
    const { mix: _m, ms: _s, ...rest } = r;
    return { ...rest, ...(mix !== undefined ? { mix } : {}), ...(ms ? { ms } : {}) };
  });
}

// ---------------------------------------------------------------- output routing

/** The ring a track's strip goes to: its group's track index, or the master. Invalid outputs go to the master. */
export function outputOf(p: Project, i: number): number {
  const t = p.tracks[i];
  if (!t?.output) return MASTER_CHAIN;
  const j = p.tracks.findIndex((g) => g.id === t.output);
  if (j < 0 || j === i || !p.tracks[j]!.group) return MASTER_CHAIN;
  // A loop (only possible in a hand-edited file before normalising) goes to the master.
  for (let k = j, guard = 0; guard <= p.tracks.length; guard++) {
    const o = p.tracks[k]!.output;
    if (!o) return j;
    k = p.tracks.findIndex((g) => g.id === o);
    if (k < 0) return j;
    if (k === i) return MASTER_CHAIN;
  }
  return MASTER_CHAIN;
}

/** The groups track `i` could go to: every group except itself and the groups inside it. */
export function outputChoices(p: Project, i: number): { readonly id: string; readonly index: number; readonly name: string }[] {
  const t = p.tracks[i];
  if (!t) return [];
  const inside = (g: number) => {
    for (let k = g, guard = 0; guard <= p.tracks.length; guard++) {
      if (k === i) return true;
      const o = outputOf(p, k);
      if (o === MASTER_CHAIN) return false;
      k = o;
    }
    return true;
  };
  return p.tracks.flatMap((g, index) => (g.group && index !== i && !inside(index) ? [{ id: g.id, index, name: g.name }] : []));
}

/** How deep track `i` sits: 0 goes to the master, 1 is in a group, 2 in a group inside a group… */
export function depthOf(p: Project, i: number): number {
  let d = 0;
  for (let k = outputOf(p, i); k !== MASTER_CHAIN && d <= p.tracks.length; k = outputOf(p, k)) d++;
  return d;
}

/** The tracks (and groups) whose strips go straight into group `g`. */
export function childrenOf(p: Project, g: number): number[] {
  return p.tracks.flatMap((_, i) => (i !== g && outputOf(p, i) === g ? [i] : []));
}

// ---------------------------------------------------------------- gains and the plan

/** Current values of automated strip params, by `mix:<strip id>` then param. */
export type MixAuto = ReadonlyMap<string, number>;
export function mixAutoKey(stripId: string, param: string): string { return `${mixDevice(stripId)}\u0000${param}`; }

/** Strip ids with an automated volume or pan (their gains move inside a block, so the shell applies them). */
export function automatedStrips(arr: Arrangement | undefined): Set<string> {
  const out = new Set<string>();
  for (const l of arr?.automation ?? []) {
    if (!l.device.startsWith('mix:') || l.points.length === 0) continue;
    if (l.param === 'volume' || l.param === 'pan') out.add(l.device.slice(4));
  }
  return out;
}

/**
 * Gains for the mixer and the bus sums, with automated strip values where
 * `auto` has them. A bypassed instrument silences its track (and its sends)
 * like mute.
 */
export function projectGains(p: Project, auto?: MixAuto): RoutingGains {
  const rets = returnsOf(p);
  const v = (id: string, param: string, base: number) => (auto?.size ? auto.get(mixAutoKey(id, param)) ?? base : base);
  const tracks = p.tracks.map((t, i) => {
    const out = outputOf(p, i);
    const parent = out === MASTER_CHAIN ? -1 : out;
    const muted = t.mute || !!t.instrument?.bypass;
    if (!auto?.size) return { ...t, mute: muted, parent };
    const sends = rets.map((b, r) => {
      const s = sendOf(t, r);
      const a = auto.get(mixAutoKey(t.id, sendParam(b.id)));
      if (a === undefined) return s;
      return { db: a, ...(s?.pre ? { pre: true } : {}) };
    });
    return { ...t, mute: muted, parent, volume: v(t.id, 'volume', t.volume), pan: v(t.id, 'pan', t.pan), sends };
  });
  const strips = rets.map((b) => (auto?.size ? { ...b, volume: v(b.id, 'volume', b.volume), pan: v(b.id, 'pan', b.pan) } : b));
  return routingGains(tracks, strips);
}

/**
 * The routing of one project state: where each strip goes, which rings the
 * mixer sums itself, and which buses process. Recomputed on every edit.
 */
export interface MixPlan {
  /** Per track ring: the ring its strip goes to (a group's track index or MASTER_CHAIN). */
  readonly out: Int16Array;
  /** Per ring: 1 when the mixer sums it with its fader, 0 when it is only metered (summed in the shell). */
  readonly direct: Uint8Array;
  /** Group track indices, deepest first (children before parents). */
  readonly groups: readonly number[];
  /** Per return position: whether it processes (an effect, or a strip sending to it). */
  readonly returns: readonly boolean[];
  /** The master chain has an effect that is not bypassed: the whole mix goes through it. */
  readonly masterFx: boolean;
  /** The shell delivers the master ring (the master chain is live, or some strip to the master is summed in the shell). */
  readonly masterRing: boolean;
  /** Whether any strip is summed in the shell (some bus work per block). */
  readonly busy: boolean;
}

export function mixPlan(p: Project): MixPlan {
  const n = p.tracks.length;
  const out = new Int16Array(RING_TRACKS).fill(MASTER_CHAIN);
  for (let i = 0; i < n; i++) out[i] = outputOf(p, i);
  const rets = returnsOf(p);
  const masterFx = (p.masterEffects ?? []).some((e) => !e.bypass);
  const auto = automatedStrips(p.arrangement);
  const sendAuto = new Set<string>();
  for (const l of p.arrangement?.automation ?? []) if (l.device.startsWith('mix:') && l.param.startsWith('send:') && l.points.length) sendAuto.add(l.param.slice(5));
  const direct = new Uint8Array(RINGS);
  let masterRing = masterFx;
  for (let i = 0; i < n; i++) {
    const d = !masterFx && out[i] === MASTER_CHAIN && !auto.has(p.tracks[i]!.id);
    direct[i] = d ? 1 : 0;
    if (!d && out[i] === MASTER_CHAIN) masterRing = true;
  }
  const returns = rets.map((b, r) => b.effects.some((e) => !e.bypass) || sendAuto.has(b.id) || p.tracks.some((t) => sendOf(t, r) !== null));
  rets.forEach((b, r) => {
    const d = !masterFx && !auto.has(b.id);
    direct[RETURN_A + r] = d ? 1 : 0;
    if (!d && returns[r]) masterRing = true;
  });
  direct[MASTER_CHAIN] = 1;
  const groups = p.tracks.flatMap((t, i) => (t.group ? [i] : [])).sort((a, b) => depthOf(p, b) - depthOf(p, a) || a - b);
  const busy = masterRing || groups.length > 0 || returns.some(Boolean);
  return { out, direct, groups, returns, masterFx, masterRing, busy };
}

/**
 * Which buses process this block. A return runs while any track sends to it
 * or it has an effect (so a reverb's tail rings out after the sends stop). The
 * master chain runs while it has an effect that is not bypassed; then the
 * shell sums the whole mix and the mixer plays the master chain's ring.
 */
export function busesLive(p: Project): { readonly returns: readonly boolean[]; readonly master: boolean } {
  const plan = mixPlan(p);
  return { returns: plan.returns, master: plan.masterFx };
}

// ---------------------------------------------------------------- latency compensation

/**
 * Where latency is compensated (frames). A chain's output comes `C(chain)` frames late (the sum of the latencies
 * its live devices declare). A strip's output time is `A + C`, where `A` (arrival) is 0 for a track and, for a
 * sum (a group, a return, the master), the latest of its inputs' output times. Each edge into a sum is delayed by
 * the sum's arrival minus its input's output time, so everything meets in time at every sum.
 */
export interface MixLatency {
  /** Stable delay-line key for each ring, retained across track reorders. */
  readonly delayKeys?: readonly number[];
  /** Per ring: its chain's own latency (`C`). */
  readonly chain: Int32Array;
  /** Per ring: when its input arrives (`A`): 0 for a track, the latest input for a group, a return or the master. */
  readonly arrival: Int32Array;
  /** Per ring (tracks, groups, returns): the delay on its strip's edge to where it goes (its group, or the master). */
  readonly out: Int32Array;
  /** Per track ring × return (`i * RING_RETURNS + r`): the delay on its send. */
  readonly sends: Int32Array;
  /** The whole mix's latency at the master's input (`A(master)`). */
  readonly total: number;
  /** Whether any edge is delayed (false: the mix runs exactly as without compensation). */
  readonly any: boolean;
}

/** No latency anywhere. */
export const NO_LATENCY: MixLatency = {
  chain: new Int32Array(RINGS), arrival: new Int32Array(RINGS), out: new Int32Array(RINGS), sends: new Int32Array(RING_TRACKS * RING_RETURNS), total: 0, any: false,
};

/**
 * The delays that line up every sum, for chain latencies `chainLatency(chain)` (frames, ≥ 0; a frozen track's is
 * 0). Pure: the shell calls it with its devices' declared latencies.
 */
export function mixLatency(p: Project, chainLatency: (chain: number) => number): MixLatency {
  const C = new Int32Array(RINGS);
  let some = false;
  for (const c of allChains(p, { frozen: true })) {
    const v = Math.max(0, Math.round(chainLatency(c.chain) || 0));
    C[c.chain] = v;
    if (v > 0) some = true;
  }
  if (!some) return NO_LATENCY;
  const n = p.tracks.length;
  const A = new Int32Array(RINGS);
  const out = new Int32Array(RINGS);
  const sends = new Int32Array(RING_TRACKS * RING_RETURNS);
  const done = (x: number) => A[x]! + C[x]!;
  // Groups, deepest first: a group's children (tracks or deeper groups) are known before it.
  const groups = p.tracks.flatMap((t, i) => (t.group ? [i] : [])).sort((a, b) => depthOf(p, b) - depthOf(p, a) || a - b);
  for (const g of groups) {
    const kids = childrenOf(p, g);
    A[g] = kids.reduce((m, k) => Math.max(m, done(k)), 0);
    for (const k of kids) out[k] = A[g]! - done(k);
  }
  // Returns: their senders (a send that is on, or automated).
  const rets = returnsOf(p);
  const sendAuto = new Set<string>();
  for (const l of p.arrangement?.automation ?? []) if (l.device.startsWith('mix:') && l.param.startsWith('send:') && l.points.length) sendAuto.add(`${l.device.slice(4)}\u0000${l.param.slice(5)}`);
  rets.forEach((b, r) => {
    const senders = p.tracks.flatMap((t, i) => (sendOf(t, r) !== null || sendAuto.has(`${t.id}\u0000${b.id}`) ? [i] : []));
    const ring = RETURN_A + r;
    A[ring] = senders.reduce((m, k) => Math.max(m, done(k)), 0);
    for (const k of senders) sends[k * RING_RETURNS + r] = A[ring]! - done(k);
  });
  // The master: every strip that goes to it, and the returns.
  const toMaster = [...Array.from({ length: n }, (_, i) => i).filter((i) => outputOf(p, i) === MASTER_CHAIN), ...rets.map((_, r) => RETURN_A + r)];
  const total = toMaster.reduce((m, k) => Math.max(m, done(k)), 0);
  A[MASTER_CHAIN] = total;
  for (const k of toMaster) out[k] = total - done(k);
  const any = out.some((v) => v > 0) || sends.some((v) => v > 0);
  return { chain: C, arrival: A, out, sends, total, any };
}

// ---------------------------------------------------------------- the graph

interface Entry {
  readonly frames: number;
  readonly g0: RoutingGains;
  readonly g1: RoutingGains;
  readonly plan: MixPlan;
  /** Chain outputs in (null: failed), by ring. */
  readonly pcm: (Float32Array | null | undefined)[];
  /** Per consumer ring: the producer rings still awaited. */
  readonly waits: Map<number, Set<number>>;
  /** Per consumer ring: its producers, in ring order. */
  readonly feeds: Map<number, number[]>;
  /** Rings that will deliver a chain output this block and have not yet. */
  readonly pending: Set<number>;
  /** Track rings that render from devices (or a freeze) this block. */
  readonly sources: Set<number>;
  /** Latency compensation for this block. */
  readonly lat: MixLatency;
}

/**
 * Collects each block's chain outputs and makes the bus inputs: a group's is
 * its children through their faders, a return's the sends' sum, and the
 * master ring's whatever goes to the master but is not summed by the mixer.
 * A source that fails counts as silence. Pure: the shell runs each input
 * through that bus's chain and hands its output back with `done`.
 */
export class MixGraph {
  private readonly entries = new Map<number, Entry>();
  /** Latency compensation: one delay line per delayed edge. */
  private readonly delays = new DelayBank();

  constructor(private readonly out: {
    /** Bus `chain` (a group, a return or the master chain)'s input for block `t0`, to run through its chain. */
    readonly start: (chain: number, t0: number, pcm: Float32Array) => void;
  }) {}

  /**
   * Start block `t0`. `sources`: the track rings that will deliver. `g0`/`g1`:
   * the gains at the start and the end of the block (equal unless a strip is
   * automated). Nothing is opened when no strip is summed in the shell.
   */
  open(t0: number, frames: number, sources: readonly number[], plan: MixPlan, g0: RoutingGains, g1: RoutingGains = g0, lat: MixLatency = NO_LATENCY): void {
    if (!plan.busy) return;
    const consumers: number[] = [...plan.groups];
    plan.returns.forEach((live, r) => { if (live) consumers.push(RETURN_A + r); });
    if (plan.masterRing) consumers.push(MASTER_CHAIN);
    const feeds = new Map<number, number[]>(consumers.map((c) => [c, []]));
    const producers = [...sources, ...consumers.filter((c) => c !== MASTER_CHAIN)].sort((a, b) => a - b);
    for (const p of producers) {
      if (isTrackChain(p)) {
        const to = plan.out[p]!;
        if (to !== MASTER_CHAIN) feeds.get(to)?.push(p);
        else if (!plan.direct[p] && plan.masterRing) feeds.get(MASTER_CHAIN)!.push(p);
        plan.returns.forEach((live, r) => {
          if (live && (g0.sends[p * RING_RETURNS + r]! > 0 || g1.sends[p * RING_RETURNS + r]! > 0)) feeds.get(RETURN_A + r)!.push(p);
        });
      } else if (isReturn(p) && !plan.direct[p] && plan.masterRing) {
        feeds.get(MASTER_CHAIN)!.push(p);
      }
    }
    for (const list of feeds.values()) list.sort((a, b) => a - b);
    const e: Entry = { frames, g0, g1, plan, pcm: [], waits: new Map([...feeds].map(([c, list]) => [c, new Set(list)])), feeds, pending: new Set([...sources, ...consumers]), sources: new Set(sources), lat };
    this.entries.set(t0, e);
    // Buses with nothing to wait for start now (a group of empty tracks, a return with only a tail). `start` may
    // answer at once (a bus with no running stage), which can fire a later consumer before this loop gets to it:
    // a consumer with no entry left has fired already.
    for (const c of consumers) if (e.waits.get(c)?.size === 0) this.fire(t0, e, c);
  }

  /** Whether block `t0` wants ring `i`'s chain output. */
  wants(i: number, t0: number): boolean { return this.entries.get(t0)?.pending.has(i) ?? false; }

  /** Ring `i`'s chain output for `t0` (null: it failed, use silence). */
  done(i: number, t0: number, pcm: Float32Array | null, transferAfter = false): void {
    const e = this.entries.get(t0);
    if (!e || !e.pending.delete(i)) return;
    e.pcm[i] = pcm;
    for (const [c, w] of e.waits) {
      if (!w.delete(i)) continue;
      if (w.size === 0) this.fire(t0, e, c);
    }
    // A caller handing the buffer to the mixer may detach it on return. A sum that fired synchronously
    // has finished reading. Only copy if a later consumer is still waiting for a different source.
    if (transferAfter && pcm) {
      for (const c of e.waits.keys()) {
        if (e.feeds.get(c)!.includes(i)) { e.pcm[i] = pcm.slice(); break; }
      }
    }
    if (e.pending.size === 0) this.entries.delete(t0);
  }

  /** A track whose device stopped: blocks waiting for it go on with silence. */
  failTrack(i: number, keys?: readonly number[]): void {
    const key = keys?.[i] ?? i;
    for (const [t0, e] of [...this.entries]) {
      if (this.entries.get(t0) !== e) continue;
      const source = keys ? [...e.sources].find((ring) => (e.lat.delayKeys?.[ring] ?? ring) === key) : i;
      if (source !== undefined && e.sources.has(source)) this.done(source, t0, null);
    }
  }

  /** Forget blocks that start before `frame` (too late to be heard). */
  dropBefore(frame: number): void {
    for (const t0 of this.entries.keys()) if (t0 < frame) this.entries.delete(t0);
  }

  clear(): void { this.entries.clear(); this.delays.clear(); }

  /**
   * A strip the mixer sums itself (a direct ring): its block delayed by its edge to the master (`lat.out`), so it
   * lines up with the rest of the mix. `pcm` itself when there is no delay. The exporter goes through here too.
   */
  delayDirect(ring: number, t0: number, pcm: Float32Array, frames: number, lat: MixLatency): Float32Array {
    if (!lat.any) return pcm;
    return this.delays.process(`${lat.delayKeys?.[ring] ?? ring}>out`, t0, pcm, frames, lat.out[ring]!) ?? pcm;
  }

  get size(): number { return this.entries.size; }

  /** Sum consumer `c`'s producers (in ring order) and start its chain. */
  private fire(t0: number, e: Entry, c: number): void {
    e.waits.delete(c);
    const input = new Float32Array(e.frames * 2);
    const { g0, g1, lat } = e;
    for (const p of e.feeds.get(c)!) {
      let pcm = e.pcm[p] ?? null;
      // Latency compensation: this edge's delay (the line keeps time through a failed block, as silence).
      if (lat.any) pcm = this.delays.process(`${lat.delayKeys?.[p] ?? p}>${lat.delayKeys?.[c] ?? c}`, t0, pcm, e.frames, isReturn(c) ? lat.sends[p * RING_RETURNS + (c - RETURN_A)]! : lat.out[p]!);
      if (!pcm) continue;
      if (isReturn(c)) {
        const k = p * RING_RETURNS + (c - RETURN_A);
        mixRamp(input, 0, pcm, 0, e.frames, g0.sends[k]!, g0.sends[k]!, g1.sends[k]!, g1.sends[k]!);
      } else {
        mixRamp(input, 0, pcm, 0, e.frames, g0.rings[p * 2]!, g0.rings[p * 2 + 1]!, g1.rings[p * 2]!, g1.rings[p * 2 + 1]!);
      }
    }
    this.out.start(c, t0, input);
  }
}

/**
 * The full mix of one block the way the mixer plays it: the direct rings
 * through their faders, then the master ring at unity, in ring order. Used by
 * the exporter, so a render matches playback.
 */
export function mixDirect(dst: Float32Array, dstOff: number, rings: readonly (Float32Array | undefined)[], frames: number, direct: Uint8Array, gains: Float32Array): void {
  for (let r = 0; r < RINGS; r++) {
    const pcm = rings[r];
    if (!pcm || !direct[r]) continue;
    mixInto(dst, dstOff, pcm, 0, frames, gains[r * 2]!, gains[r * 2 + 1]!);
  }
}

/** Master fader gain. */
export function masterGain(p: Project): number { return dbToGain(p.masterVolume ?? 0); }
