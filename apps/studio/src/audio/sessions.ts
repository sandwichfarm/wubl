import type { DeviceRef, MixLatency, SlotMs } from '@wubl/engine';
import type { DeviceHandle } from '@wubl/host';
import type { ChannelResume } from '@wubl/host/recovery';
import { archivePermit } from '@wubl/host/archive';
import type { DeviceEvent, Encoding, Hello } from '@wubl/protocol';
import type { LiveQuality, ModuleCost } from './load.ts';
import type { SidechainOrder, SidechainRender } from './sidechain-order.ts';
import { refusedCopy, samePin } from '../module-kind.ts';
import { builtinPin } from '../builtin-projection.ts';

export type DeviceStatus = 'loading' | 'streaming' | 'starved' | 'stopped';

/**
 * A module's health. running: blocks are coming back; not answering: ready, asked for blocks, none in the last
 * second; idle: ready, but nothing asks it for blocks (audio off, or an effect behind a stopped instrument); stopped: with the
 * error; loading; missing: not in the project.
 */
export interface ModuleHealth {
  readonly id: string;
  readonly kind: string;
  readonly track: number;
  readonly slot: number;
  readonly title: string;
  readonly state: 'running' | 'not answering' | 'idle' | 'stopped' | 'loading' | 'missing';
  readonly error?: string;
  readonly blocks: number;
  readonly last_block_ms: number | null;
  readonly answering: boolean | null;
  readonly restarts: number;
  /** Live render time per block (ms), averaged, and its recent peak; null before any live block. */
  readonly ms_per_block: number | null;
  readonly ms_peak: number | null;
}

/** Live XRUNs read for a person or the agent: how many, where, and what the pattern says about the cause. */
export interface XrunReport {
  readonly total: number;
  readonly per_second: number;
  readonly pattern: 'none' | 'one chain' | 'some chains' | 'buses' | 'everything';
  readonly starving: readonly { readonly chain: string; readonly per_second: number }[];
  readonly reading: string;
  readonly budget_ms: number;
  readonly horizon_ms: number;
  readonly modules_ms: number;
  readonly slowest: readonly { readonly module: string; readonly where: string; readonly ms_per_block: number; readonly share: number }[];
}

export interface DeviceInfo {
  readonly instanceId: string;
  readonly kind: string;
  /** Verified binding and digest of this instance, independent of its greeting. */
  readonly pin?: DeviceRef['pin'];
  /** Chain index for a track, a return or the master. */
  readonly track: number;
  readonly slot: number; // 0 = instrument, 1.. = effects
  status: DeviceStatus;
  hello: Hello | null;
  error?: string;
  /** Something to know about a running module: it plays the copy saved with the song (its address was unreachable). */
  note?: string;
}


export interface Session {
  info: DeviceInfo;
  /** The project may predate pins even though the running source has a verified digest. */
  readonly requestedPin?: DeviceRef['pin'];
  readonly timingKey?: string;
  handle: DeviceHandle;
  encoding: Encoding;
  ready: boolean;
  outstanding: number;
  /** Whole-chain sink requests include stages not yet dispatched; the worker watches their active stage. */
  sinkOutstanding?: number;
  lastReply: number;
  /** Blocks this instance has returned, and when the last came (health checks). */
  blocks: number;
  lastBlockAt: number;
  /** Samples sent to this instance (`sample.load`), kept across configure, gone with the session on reload. */
  sent: Set<string>;
  /** The track's slots last checked for samples. */
  seenSlots?: unknown;
  /** Live render time per block. NaN until a finite nonnegative sample, including measured zero. */
  msAvg: number;
  msPeak: number;
  /** Since when its average has been over its share of the real-time budget (null: within it). */
  slowSince: number | null;
  quality?: LiveQuality;
  sidechainOrder?: SidechainOrder;
  /** Events that expired before a dependent processor was asked to render. */
  missedParams?: Map<string, number>;
  missedReleases?: Set<number> | 'panic';
  recovery?: Pick<ChannelResume, 'events' | 'resumed' | 'consume' | 'cancel'>;
}

/** New modules use the current iframe. A null pin identifies an unpinned legacy project. */
export function timingKey(kind = 'poly', pin: DeviceRef['pin'] | null = builtinPin(kind), workerHash?: string) {
  return JSON.stringify([kind, pin?.protocol, pin?.projection, pin?.hash, workerHash]);
}

export function sessionCost({ info, timingKey, msAvg, quality }: Session): ModuleCost {
  return {
    track: info.track, kind: timingKey ?? info.kind, ms: msAvg, reduced: quality?.reduced ?? false,
    defaultTier: !quality || quality.atDefaultTier && quality.defaultMs !== undefined,
    defaultMs: quality?.defaultMs,
  };
}

export function matchesSession(s: Session, ref?: DeviceRef): boolean {
  return s.info.kind === ref?.kind && samePin(s.requestedPin, ref.pin) && refusedCopy(ref) === undefined;
}

/** Recheck the admitted bytes against the independent application pin before allowing built-in capabilities. */
export function verifiedBuiltin(s: Session): boolean {
  const { kind, pin } = s.info;
  if (pin?.protocol !== 'flow' || pin.eventId !== undefined || s.handle.hash !== pin.hash) return false;
  if (samePin(pin, builtinPin(kind, pin.projection))) return true;
  const permit = archivePermit(s.handle);
  return !!permit && permit.address === kind && permit.hash === pin.hash && permit.projection === pin.projection
    && (kind !== 'torus' || permit.interactive);
}

// Interactive presentation predates Studio-mediated motion and fullscreen.
// Earlier documents cannot receive those controls, even after a valid mount.
export function acceptsTorusControls(s: Session): boolean {
  return s.info.kind === 'torus' && verifiedBuiltin(s) && archivePermit(s.handle)?.mediatedControls !== false;
}

/** Per (track, t0) chain progress: which stage the block is at, and the events reserved for each effect. */
export interface ChainJob {
  /** Mixer ring and graph coordinates at dispatch. */
  readonly track: number;
  /** Current project slot after moving this whole track, if different. */
  position?: number;
  readonly t0: number;
  readonly frames: number;
  readonly bpm: number;
  readonly playing: boolean;
  readonly fxEvents: readonly (readonly DeviceEvent[])[];
  readonly effects: readonly DeviceRef[];
  stage: number;
  /** An active insert was removed, stopped or replaced while this interval was in flight. */
  interrupted?: boolean;
  /** A track number can be reassigned before this particular processor replies. */
  owner?: Session;
  waitingForSource?: boolean;
  sourceRender?: SidechainRender;
  /** Routing and delay on dispatch, even if a different plan owns the following block. */
  readonly direct: boolean;
  readonly lat: MixLatency;
  /** The current stage's slot is shaped by the shell (mid/side, blend): its dry input and settings. */
  slot?: { readonly dry: Float32Array; readonly ms?: SlotMs; readonly mix?: number } | null;
}

export interface Meters {
  peaks: number[];
  master: [number, number];
  starved: number[];
}
