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
import { busInput } from './bus-input.ts';
import { dbToGain, MASTER_RING, mixInto, RING_RETURNS, RING_TRACKS, RINGS, routingGains, type RoutingGains } from './mix.ts';
import { BusGraph, GroupTree, Layout } from './generated/engine.js';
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

interface ModulePosition { readonly chain: number; readonly slot: number; readonly ref: DeviceRef }

function findEffect(effects: readonly DeviceRef[], chain: number, id: string): ModulePosition | null {
  for (let i = 0; i < effects.length; i++) {
    const ref = effects[i]!;
    if (ref.id === id) return { chain, slot: i + 1, ref };
  }
  return null;
}

/**
 * Locate a module for edits or a parameter-lock read. Scan the live references
 * directly in chain order so a mutable import's first matching ID still wins.
 */
export function findModule(p: Project, id: string): ModulePosition | null {
  for (let chain = 0; chain < p.tracks.length; chain++) {
    const { instrument, effects } = p.tracks[chain]!;
    if (instrument?.id === id) return { chain, slot: 0, ref: instrument };
    const effect = findEffect(effects, chain, id);
    if (effect) return effect;
  }
  // Missing legacy returns have no effects. Avoid constructing empty buses.
  const buses = p.returns;
  if (buses) {
    for (let r = 0; r < buses.length && r < MAX_RETURNS; r++) {
      const effect = findEffect(buses[r]!.effects, RETURN_A + r, id);
      if (effect) return effect;
    }
  }
  return p.masterEffects ? findEffect(p.masterEffects, MASTER_CHAIN, id) : null;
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

// Project tracks and plans are immutable snapshots. Keep their native topology
// local to this realm, so the public plan remains structured-cloneable.
const trees = new WeakMap<readonly Track[], GroupTree>();
const layouts = new WeakMap<MixPlan, Layout>();

function tree({ tracks }: Project): GroupTree {
  const cached = trees.get(tracks);
  if (cached) return cached;
  const ids = new Map<string, number>();
  tracks.forEach(({ id }, i) => { if (!ids.has(id)) ids.set(id, i); });
  const raw = Int16Array.from(tracks, (t) => t.output ? ids.get(t.output) ?? -1 : -1);
  const groups = Uint8Array.from(tracks, (t) => Number(!!t.group));
  const result = new GroupTree(raw, groups);
  trees.set(tracks, result);
  return result;
}

function layout(plan: MixPlan): Layout {
  const cached = layouts.get(plan);
  if (cached) return cached;
  const result = new Layout(plan.out, plan.direct, Uint8Array.from(plan.groups), Uint8Array.from(plan.returns, Number), plan.masterRing);
  layouts.set(plan, result);
  return result;
}

/** Invalid outputs, including cycles, go to the master. */
export function outputOf(p: Project, i: number): number { return tree(p).output(i); }

/** The groups track `i` could go to, in project order. */
export function outputChoices(p: Project, i: number): { readonly id: string; readonly index: number; readonly name: string }[] {
  return Array.from(tree(p).choices(i), (index) => {
    const { id, name } = p.tracks[index]!;
    return { id, index, name };
  });
}

/** How deep track `i` sits: 0 goes to the master, 1 is in a group, 2 in a group inside a group… */
export function depthOf(p: Project, i: number): number { return tree(p).depth(i); }

/** The tracks (and groups) whose strips go straight into group `g`. */
export function childrenOf(p: Project, g: number): number[] { return Array.from(tree(p).children(g)); }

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
  const v = (id: string, param: string, base: number) => auto?.get(mixAutoKey(id, param)) ?? base;
  const outputs = tree(p).outputs();
  const tracks = p.tracks.map((t, i) => {
    const out = outputs[i]!;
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

/** Compact return mask per strip. An automated edge participates in delay
 * compensation even at a point in the song where its gain is zero. */
function sendMasks(p: Project, buses: readonly Bus[], automation?: ReadonlySet<string>): Uint8Array {
  return Uint8Array.from(p.tracks, (track) => {
    let mask = 0;
    for (let r = 0; r < buses.length; r++) {
      if (sendOf(track, r) || automation?.has(mixAutoKey(track.id, sendParam(buses[r]!.id)))) mask |= 1 << r;
    }
    return mask;
  });
}

function sendLanes(p: Project) {
  return p.arrangement?.automation?.filter((l) => l.device.startsWith('mix:') && l.param.startsWith('send:') && l.points.length) ?? [];
}

export function mixPlan(p: Project): MixPlan {
  const buses = returnsOf(p);
  const auto = automatedStrips(p.arrangement);
  const automated = new Uint8Array(RINGS);
  p.tracks.forEach((t, i) => { automated[i] = Number(auto.has(t.id)); });
  buses.forEach((b, r) => { automated[RETURN_A + r] = Number(auto.has(b.id)); });
  const sendAuto = new Set(sendLanes(p).map((l) => l.param.slice(5)));
  const tails = Uint8Array.from(buses, (b) => Number(sendAuto.has(b.id) || b.effects.some((e) => !e.bypass)));
  const masterFx = (p.masterEffects ?? []).some((e) => !e.bypass);
  const groups = tree(p);
  const native = groups.plan(automated, sendMasks(p, buses), tails, masterFx);
  const plan = {
    out: groups.outputs(), direct: native.direct(), groups: Array.from(native.groups()),
    returns: Array.from(native.returns(), Boolean), masterFx, masterRing: native.master_ring(), busy: native.busy(),
  };
  layouts.set(plan, native);
  return plan;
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
  const buses = returnsOf(p);
  const auto = new Set(sendLanes(p).map((l) => mixAutoKey(l.device.slice(4), l.param)));
  const latency = tree(p).latency(C, sendMasks(p, buses, auto), buses.length);
  try {
    return { chain: C, arrival: latency.arrival(), out: latency.out(), sends: latency.sends(), total: latency.total(), any: latency.any() };
  } finally { latency.free(); }
}

// ---------------------------------------------------------------- the graph

const NO_RAMP = new Float32Array();
const NO_DELAYS = new Int32Array();

/**
 * Bus scheduling, snapshots and delay lines stay in the graph. The host
 * dispatches one bus at a time so synchronous replies may re-enter `done`.
 */
export class MixGraph {
  private readonly graph = new BusGraph(busInput);
  private readonly delayed = new Set<number>();
  private latest = -Infinity;

  constructor(private readonly out: {
    readonly start: (chain: number, t0: number, pcm: Float32Array) => void;
  }) {}

  open(t0: number, frames: number, sources: readonly number[], plan: MixPlan, g0: RoutingGains, g1: RoutingGains = g0, lat: MixLatency = NO_LATENCY): void {
    if (!plan.busy) return;
    this.latest = Math.max(this.latest, t0);
    const id = this.graph.begin(t0, frames, sources.slice(), layout(plan));
    if (lat.any || lat.delayKeys) {
      this.graph.align(id, lat.delayKeys?.slice() ?? [], lat.any ? lat.out : NO_DELAYS, lat.any ? lat.sends : NO_DELAYS);
    }
    this.start(t0, RINGS, this.graph.schedule(id, g0.rings, g0.sends, g0 === g1 ? NO_RAMP : g1.rings, g0 === g1 ? NO_RAMP : g1.sends));
  }

  // Direct graphs usually never open a block. Earlier replies can still
  // belong to an old plan, including after a reorder or a seek.
  wants(i: number, t0: number): boolean { return t0 <= this.latest && this.graph.wants(i, t0); }

  /** A non-moving span must stay immutable through the final asynchronous
   * reader. A moving one can detach as soon as synchronous starts drain. */
  done(i: number, t0: number, pcm: Float32Array | null, transferAfter = false): void {
    this.start(t0, i, this.graph.done(i, t0, pcm, transferAfter));
  }

  /** A stopped source contributes silence to each affected block. */
  failTrack(i: number, keys?: readonly number[]): void {
    const failures = this.graph.failures(i, keys ? keys[i] ?? i : undefined);
    for (let k = 0; k < failures.length; k += 3) {
      const source = failures[k + 2]!;
      this.start(failures[k]!, source, this.graph.fail(failures[k + 1]!, source));
    }
  }

  dropBefore(frame: number): void { this.graph.drop_before(frame); }
  clear(): void {
    this.latest = -Infinity;
    this.delayed.clear();
    this.graph.clear();
  }
  get size(): number { return this.graph.size(); }

  /** Direct strips keep their source identity when no delay applies. */
  delayDirect(ring: number, t0: number, pcm: Float32Array, frames: number, lat: MixLatency): Float32Array {
    const delay = lat.any ? lat.out[ring]! : 0;
    if (!delay && !this.delayed.size) return pcm;
    const key = lat.delayKeys?.[ring] ?? ring;
    if (delay > 0) {
      this.delayed.add(key);
      return this.graph.delay_direct(key, t0, pcm, frames, delay);
    }
    if (this.delayed.delete(key)) this.graph.forget_direct(key);
    return pcm;
  }

  private start(t0: number, source: number, pcm: Float32Array | undefined): void {
    while (pcm) {
      const id = this.graph.generation();
      this.out.start(this.graph.bus(), t0, pcm);
      pcm = this.graph.next(id, source);
    }
  }
}

/**
 * The full mix of one block the way the mixer plays it: the direct rings
 * through their faders, then the master ring at unity, in ring order. The
 * exporter invokes the same mixer math on its resident Rust buffers.
 */
export function mixDirect(dst: Float32Array, dstOff: number, rings: readonly (Float32Array | undefined)[], frames: number, direct: Uint8Array, gains: Float32Array): void {
  // Views can overlap dst. The signal kernel must see each preceding write.
  for (let r = 0; r < RINGS; r++) {
    const pcm = rings[r];
    if (!pcm || !direct[r]) continue;
    mixInto(dst, dstOff, pcm, 0, frames, gains[r * 2]!, gains[r * 2 + 1]!);
  }
}

/** Master fader gain. */
export function masterGain(p: Project): number { return dbToGain(p.masterVolume ?? 0); }
