/**
 * Offline render bookkeeping that needs no devices: how a render tells a slow but progressing module from one that
 * stopped answering, the structured failure it reports, and what a freeze has to render (issue #94).
 */
import { regionEnd, resolveSidechains, type Arrangement, type Project, type SidechainSource } from '@wubl/engine';

export type RenderScene = { row: number; lengthTicks: number } | { row: number; bars: number };
export type RenderWhat = readonly RenderScene[] | { readonly startTick?: number; readonly endTick: number };

/** Validate a request before reserving the live modules or interrupting playback. */
export function renderBounds(what: RenderWhat) {
  if ('endTick' in what) {
    const startTick = Math.max(0, what.startTick ?? 0);
    if (what.endTick > startTick) return { sequence: [], startTick, endTick: what.endTick };
  } else if (what.length) {
    return { sequence: what, startTick: 0, endTick: 0 };
  }
  throw new Error('nothing to export');
}

/** Where a render was when it failed. */
export type RenderStage = 'initialising' | 'rendering' | 'draining';

/** Why a render failed, as a code an agent can branch on. */
export type RenderFailure = 'render_timeout' | 'render_incomplete' | 'module_stopped' | 'module_not_ready' | 'cancelled';

/** A module a render failure points at. The render uses the live instances: there is no separate offline copy. */
export interface RenderModule {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  /** "track 3", "return A", "the master chain". */
  readonly where: string;
  /** 0 the instrument, 1.. the effects. */
  readonly chain: number;
  readonly instance: 'live';
}

/** How far a render got. */
export interface RenderProgress {
  readonly rendered_frames: number;
  readonly total_frames: number;
  readonly last_completed_block: number;
  readonly outstanding_blocks: number;
  readonly last_response_ms_ago: number | null;
  readonly elapsed_ms: number;
}

export interface RenderDiagnostic {
  readonly ok: false;
  readonly error: RenderFailure;
  readonly render_id: string;
  readonly stage: RenderStage;
  readonly module?: RenderModule;
  readonly progress: RenderProgress;
  /** The deadline that ran out: with no block back from any module for this long, the render gives up. */
  readonly timeout_ms: number;
  /** Trying again can work (a stall, a module that was still starting); a module that stopped needs a recover first. */
  readonly retryable: boolean;
}

/** A render held on a module that has gone quiet: it loses nothing and goes on by itself once the module answers. */
export interface RenderWait {
  readonly module?: RenderModule;
  readonly at_seconds: number;
  readonly of_seconds: number;
}

/**
 * isolate: render only these tracks (a freeze: the track and its sidechain sources). Their chains alone play and
 * configure; no group, return or master chain runs, and the other tracks are neither asked nor reported skipped.
 * Only post-fx outputs of those tracks are meaningful then.
 * onWait: hold the render, instead of failing it, when a module goes quiet. Every module keeps its state and every
 * block already asked for is still owed, so a render that goes on is the same, bit for bit. Called with what it waits
 * on, and with null once it goes on. Without it a quiet module fails the render (a freeze, an agent's bounce).
 */
export interface RenderOpts {
  /** Cancels this request, including any jobs waiting for a worker after the mix. */
  readonly signal?: AbortSignal;
  /** A saved variant or candidate mix. Only the renderer may see it. */
  readonly project?: Project;
  readonly isolate?: ReadonlySet<number>;
  readonly onWait?: (w: RenderWait | null) => void;
  /** Exports pass the approved module IDs. Raw previews omit this and inspect skipped modules themselves. */
  readonly allowMissing?: readonly string[];
}

/** A position in a render, as people read it: 236.2 → "3:56". */
export const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/**
 * Whether a finished render has everything it planned; what is wrong with it, or null when it is whole. A render whose
 * transport stopped before the song did, or that lacks a chain's blocks, is full length but silent from there: it
 * must fail, never be handed back as if it were the song.
 */
export function incomplete(r: { readonly stoppedAt: number | null; readonly songFrames: number; readonly partialBlocks: readonly number[]; readonly blockFrames: number; readonly sampleRate: number }): string | null {
  const at = (frames: number) => clock(frames / r.sampleRate);
  if (r.stoppedAt !== null && r.stoppedAt < r.songFrames) return `the song stopped at ${at(r.stoppedAt)} of ${at(r.songFrames)} while rendering; nothing was saved`;
  if (r.partialBlocks.length) return `audio is missing from ${at(Math.min(...r.partialBlocks) * r.blockFrames)} on; nothing was saved`;
  return null;
}

/** A render that failed, with what it knew when it did. */
export class RenderError extends Error {
  constructor(message: string, readonly diagnostic: RenderDiagnostic) {
    super(message);
    this.name = 'RenderError';
  }
}

/** No block back from any module for this long while some are owed: the render has stalled. */
export const STALL_MS = 5000;
/** A module asked to start (configure) must answer within this. */
export const INIT_MS = 4000;
/** A gap this long between our own checks is the page stalling (a long task, a throttled tab), not the modules. */
export const OWN_STALL_MS = 1000;

/**
 * The progress clock of one render. A render fails on a stall (no block back from any module for `stallMs` while
 * blocks are owed), never on how long it takes in total: a slow render that keeps answering runs to the end. Time
 * the page itself was stalled (our checks ran late: a long task, a throttled background tab) is not held against
 * the modules, since their answers could not be handled meanwhile either.
 */
export class RenderWatch {
  private lastProgress: number;
  private lastCheck: number;
  readonly started: number;
  /** Blocks back so far. */
  blocks = 0;

  constructor(now: number, readonly stallMs = STALL_MS) {
    this.started = now;
    this.lastProgress = now;
    this.lastCheck = now;
  }

  /** A block came back from a module. */
  progress(now: number): void {
    this.blocks++;
    this.lastProgress = now;
  }

  /** Whether the render has stalled at `now`. Call it on every wait; a late call counts as the page stalling. */
  stalled(now: number): boolean {
    const gap = now - this.lastCheck;
    this.lastCheck = now;
    if (gap > OWN_STALL_MS) this.lastProgress += gap;
    return now - this.lastProgress > this.stallMs;
  }

  /** Milliseconds since the last block came back (null before the first). */
  sinceProgress(now: number): number | null {
    return this.blocks ? Math.round(now - this.lastProgress) : null;
  }
}

/**
 * The tracks a freeze of `track` renders: the track itself and, followed transitively, the tracks its instrument
 * hears as a sidechain. Nothing else feeds a chain's output before the fader (returns, groups and the master come
 * after it), so the rest of the song does not need to play.
 */
export function freezeTracks(project: Project, track: number): Set<number> {
  const sources = resolveSidechains(project);
  const out = new Set<number>();
  for (let k: number | null = track; k !== null && !out.has(k); ) {
    out.add(k);
    const s: SidechainSource | null | undefined = sources[k];
    k = s && s.kind === 'track' ? s.track : null;
  }
  return out;
}

/** Where a track's last region on the timeline ends (ticks), 0 when it has none. */
export function laneEnd(arrangement: Arrangement | undefined, track: number): number {
  let end = 0;
  for (const r of arrangement?.lanes[track] ?? []) end = Math.max(end, regionEnd(r));
  return end;
}

/**
 * Trim trailing silence off interleaved stereo audio (never before `keepFrames`), leaving a short fade-safe margin:
 * a frozen track past its last sound plays silence anyway.
 */
export function trimSilence(pcm: Float32Array, keepFrames: number, floor = 1e-6, marginFrames = 256): Float32Array {
  const frames = pcm.length >> 1;
  let last = -1;
  for (let f = frames - 1; f >= 0; f--) if (Math.abs(pcm[f * 2]!) > floor || Math.abs(pcm[f * 2 + 1]!) > floor) { last = f; break; }
  const end = Math.min(frames, Math.max(keepFrames, last + 1 + marginFrames));
  return end >= frames ? pcm : pcm.slice(0, end * 2);
}
