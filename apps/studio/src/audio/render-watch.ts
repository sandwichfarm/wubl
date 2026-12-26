/**
 * Offline render bookkeeping that needs no devices: how a render tells a slow but progressing module from one that
 * stopped answering, the structured failure it reports, and what a freeze has to render (issue #94).
 */
import { childrenOf, freezeChain, incompleteRender, OfflineRender, regionEnd, renderStart, resolveSidechains, type Arrangement, type Project } from '@wubl/engine';
export { trimSilence } from '@wubl/engine';

export type RenderScene = { row: number; lengthTicks: number } | { row: number; bars: number };
export type RenderWhat = readonly RenderScene[] | { readonly startTick?: number; readonly endTick: number };

/** Validate a request before reserving the live modules or interrupting playback. */
export function renderBounds(what: RenderWhat) {
  if ('endTick' in what) {
    const startTick = renderStart(what.startTick ?? 0, what.endTick);
    if (startTick !== undefined) return { sequence: [], startTick, endTick: what.endTick };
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
  return incompleteRender(r.stoppedAt, r.songFrames, [...r.partialBlocks], r.blockFrames, r.sampleRate) ?? null;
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
export class RenderWatch extends OfflineRender {
  private nextTurn?: number;
  private resume?: () => void;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(now: number, stallMs = STALL_MS) {
    super(now, stallMs, OWN_STALL_MS);
  }

  /** Fast replies may run entirely in microtasks. Leave a task boundary for
   * interaction and cancellation at the next progress checkpoint. */
  turnDue(now: number) {
    this.nextTurn ??= now + 16;
    if (now < this.nextTurn) return false;
    this.nextTurn = now + 16;
    return true;
  }

  /** A complete mixed position releases one window slot. The promise resumes
   * after the entire synchronous batch and all of its readers have returned. */
  readonly collect = (ring: number, frame: number, strip: Float32Array, raw: Float32Array) => {
    this.accept(ring, frame, strip, raw);
    if (this.resume && !this.gains.has(frame)) this.wake();
  };

  readonly wake = () => {
    const resolve = this.resume;
    if (!resolve) return;
    this.resume = undefined;
    clearTimeout(this.timer);
    resolve();
  };

  /** Only the sequential planner waits. A synchronous flush can already
   * have made room. Keep the 5 ms drain watchdog for a missing answer. */
  waitForRow(sent?: number) {
    if (sent !== undefined && !this.backpressure(sent)) return;
    return new Promise<void>(resolve => {
      this.resume = resolve;
      this.timer = setTimeout(this.wake, 5);
    });
  }
}

/** Freeze the track and its transitive instrument sidechains. */
export function freezeTracks(project: Project, track: number): Set<number> {
  const edges = resolveSidechains(project).map(s => s?.kind === 'track' ? s.track : -1);
  return new Set(freezeChain(edges, track));
}

/** A selected bounce also needs the source of each sidechain and every child feeding a selected group. */
export function bounceTracks(project: Project, only: ReadonlySet<number>): Set<number> {
  const tracks = new Set(only);
  const inputs = resolveSidechains(project);
  for (const track of tracks) {
    const t = project.tracks[track]!;
    if (t.frozen) continue;
    if (t.group) for (const child of childrenOf(project, track)) tracks.add(child);
    const source = inputs[track];
    if (source?.kind === 'track') tracks.add(source.track);
  }
  return tracks;
}

/** Where a track's last region on the timeline ends (ticks), 0 when it has none. */
export function laneEnd(arrangement: Arrangement | undefined, track: number): number {
  let end = 0;
  for (const r of arrangement?.lanes[track] ?? []) end = Math.max(end, regionEnd(r));
  return end;
}
