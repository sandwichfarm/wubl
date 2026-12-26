import { Capture, Subscriptions, sidechain_choices, sidechain_sources } from './generated/engine.js';
import type { Project } from './project.ts';

/**
 * Sidechains (protocol 0.3). An instrument hears another track's chain output
 * pre-fader (including muted tracks), or the live input.
 */
export const LIVE = 'live';
const INPUT = -2;
const NONE = -1;

export type SidechainSource = { readonly kind: 'track'; readonly track: number } | { readonly kind: 'live' };

/** Translate project IDs at the boundary. An effect has no sidechain in 0.3. */
function sources(project: Project): Int16Array {
  const index = new Map(project.tracks.map((t, i) => [t.id, i]));
  return Int16Array.from(project.tracks, (t) => {
    const from = t.instrument?.sidechain;
    if (from === LIVE) return INPUT;
    return from === undefined ? NONE : index.get(from) ?? NONE;
  });
}

/** Resolve in track order, dropping self, missing and cyclic references. */
export function resolveSidechains(project: Project): (SidechainSource | null)[] {
  return Array.from(sidechain_sources(sources(project)), (track): SidechainSource | null => {
    if (track === NONE) return null;
    return track === INPUT ? { kind: 'live' } : { kind: 'track', track };
  });
}

/** Sources offered to the picker after removing the track's current choice. */
export function sidechainChoices(project: Project, track: number): boolean[] {
  return Array.from(sidechain_choices(sources(project), track), Boolean);
}

type Receive = (pcm: Float32Array | null) => void;

/** The host keeps callback identity and shares one read-only block per group. */
export class SidechainRouter {
  private readonly subscriptions = new Subscriptions();
  private readonly waiting = new Map<number, Receive[]>();
  private borrowed?: Float32Array;
  private retained?: Float32Array;

  wait(track: number, t0: number, cb: Receive): void {
    const token = this.subscriptions.wait(track, t0);
    const group = this.waiting.get(token);
    if (group) group.push(cb);
    else this.waiting.set(token, [cb]);
  }

  wants(track: number, t0: number): boolean {
    return this.waiting.size > 0 && this.subscriptions.wants(track, t0);
  }

  deliver(track: number, t0: number, pcm: Float32Array | null): void {
    const token = this.subscriptions.settle(track, t0);
    const callbacks = this.waiting.get(token);
    if (!callbacks) return;
    this.waiting.delete(token);
    if (callbacks.length === 1) return callbacks[0]!(pcm);
    // A listener can synchronously complete a downstream source. Restore
    // the outer delivery before invoking its next listener.
    const borrowed = this.borrowed;
    const retained = this.retained;
    this.borrowed = pcm ?? undefined;
    this.retained = undefined;
    try { for (const cb of callbacks) cb(pcm); }
    finally { this.borrowed = borrowed; this.retained = retained; }
  }

  /** Only deferred readers need a copy. During fan-out they share one
   * immutable snapshot, borrowed only within this synchronous delivery. */
  retain(pcm: Float32Array): Float32Array {
    if (this.borrowed !== pcm) return pcm.slice();
    return this.retained ??= pcm.slice();
  }

  failTrack(track: number): void { this.fail(track); }
  failBefore(frame: number): void { this.fail(undefined, frame); }
  failAll(): void { this.fail(); }
  get pending(): number { return this.subscriptions.pending(); }

  private fail(track?: number, before?: number): void {
    if (!this.waiting.size) return;
    const keys = this.subscriptions.matching(track, before);
    for (let i = 0; i < keys.length; i += 2) this.deliver(keys[i]!, keys[i + 1]!, null);
  }
}

/**
 * Capture arrives on the audio clock and is read in bursts a lead ahead.
 * The resident stereo ring primes to target frames and trims bursts at max.
 */
export class LiveFifo {
  private readonly capture: Capture;
  private lastTime = NaN;
  private nextTime = NaN;
  private resumeFrom?: number;
  private jumps = 0;
  private last: Float32Array | null = null;

  constructor(readonly target: number, readonly max: number = target * 3) {
    this.capture = new Capture(target, max);
  }

  get frames(): number { return this.capture.frames(); }
  get resyncs(): number { return this.jumps; }
  get discardedFrames(): number { return this.capture.discarded_frames; }

  /** Report capture loss since arming, including a cut that completed after a late burst. */
  health() {
    const { frames, underflows, overflows, resyncs } = this;
    return { frames, underflows, overflows, ...(resyncs > 0 && { resyncs, discardedFrames: this.discardedFrames }) };
  }

  /** Only a scheduler restart of the current live reader advances input.
   * Lead changes, first use and an idle or disconnected reader do not. */
  resume(from: number, to: number): void {
    if (from !== this.nextTime || to <= from) return;
    // Clock jumps can coalesce before any live reader asks for input.
    this.resumeFrom ??= from;
    this.nextTime = to;
  }
  get underflows(): number { return this.capture.underflows; }
  set underflows(n: number) { this.capture.underflows = n; }
  get overflows(): number { return this.capture.overflows; }
  set overflows(n: number) { this.capture.overflows = n; }

  push(chunk: Float32Array): void { this.capture.push(chunk); }

  /** All subscribers for t0 hear the same block, including a cached silence. */
  take(t0: number, frames: number, destination?: Float32Array): Float32Array | null {
    if (this.lastTime === t0) return this.last;
    if (this.nextTime !== t0 && Number.isFinite(this.nextTime)) this.capture.rebase();
    else if (this.resumeFrom !== undefined && this.capture.resume(t0 - this.resumeFrom)) this.jumps++;
    this.resumeFrom = undefined;
    if (destination?.length === frames * 2) this.last = this.capture.read(destination) ? destination : null;
    else this.last = this.capture.take(frames) ?? null;
    this.lastTime = t0;
    this.nextTime = t0 + frames;
    return this.last;
  }

  clear(): void {
    this.capture.clear();
    this.last = null;
    this.lastTime = NaN;
    this.nextTime = NaN;
    this.resumeFrom = undefined;
  }
}
