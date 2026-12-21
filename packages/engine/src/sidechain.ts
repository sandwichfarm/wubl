import type { Project } from './project.ts';

/**
 * Sidechains (protocol 0.3). A device that declares `hello.sidechain` can be
 * fed another track's chain output (pre-fader, so a muted voice track still
 * drives a vocoder) or the live input. The choice is stored on the device as
 * `DeviceRef.sidechain`: a track id, or `LIVE`. The shell delivers it to
 * instruments.
 */
export const LIVE = 'live';

export type SidechainSource = { readonly kind: 'track'; readonly track: number } | { readonly kind: 'live' };

/**
 * The sidechain each track's instrument actually gets, by track index. A
 * choice is dropped (null) when it names the instrument's own track, a track
 * id that is not in the project, or a track whose own sidechains already
 * lead back here (a cycle would deadlock both tracks). Tracks are resolved in
 * order, so with a cycle the lower-numbered track keeps its source. Every
 * reader (the renderer, the loader, the UI) uses this one function.
 */
export function resolveSidechains(project: Project): (SidechainSource | null)[] {
  const index = new Map(project.tracks.map((t, i) => [t.id, i]));
  const edges: (number | null)[] = project.tracks.map(() => null);
  return project.tracks.map((t, i) => {
    const from = t.instrument?.sidechain;
    if (from === undefined) return null;
    if (from === LIVE) return { kind: 'live' };
    const s = index.get(from);
    if (s === undefined || s === i || reaches(edges, s, i)) return null;
    edges[i] = s;
    return { kind: 'track', track: s };
  });
}

/** Whether following sidechain edges from `from` arrives at `to`. */
function reaches(edges: readonly (number | null)[], from: number, to: number): boolean {
  const seen = new Set<number>();
  for (let k: number | null = from; k !== null && !seen.has(k); k = edges[k] ?? null) {
    if (k === to) return true;
    seen.add(k);
  }
  return false;
}

/**
 * Which tracks the instrument on `track` may take its sidechain from: not
 * itself, and not a track that (through the other tracks' current choices)
 * already listens to `track`. Indexed by track; for the UI's picker.
 */
export function sidechainChoices(project: Project, track: number): boolean[] {
  const without: Project = {
    ...project,
    tracks: project.tracks.map((t, i) => (i === track && t.instrument ? { ...t, instrument: { ...t.instrument, sidechain: undefined } } : t)),
  };
  const edges = resolveSidechains(without).map((s) => (s?.kind === 'track' ? s.track : null));
  return project.tracks.map((_, s) => s !== track && !reaches(edges, s, track));
}

/**
 * Hands one track's finished block (its chain output, pre-fader) to the
 * renders waiting on it. Every waiter is called exactly once: with the
 * block, or with null (silence) when the block will never come.
 */
export class SidechainRouter {
  private readonly waiting = new Map<string, { t0: number; track: number; cbs: ((pcm: Float32Array | null) => void)[] }>();

  /** Call `cb` once the chain output of `track` for the block at `t0` is known. */
  wait(track: number, t0: number, cb: (pcm: Float32Array | null) => void): void {
    const k = `${track}:${t0}`;
    const w = this.waiting.get(k);
    if (w) w.cbs.push(cb);
    else this.waiting.set(k, { t0, track, cbs: [cb] });
  }

  /** Avoid building a key on the common path with no sidechain subscribers. */
  wants(track: number, t0: number): boolean { return this.waiting.size > 0 && this.waiting.has(`${track}:${t0}`); }

  /** Waiters share a read-only block. Null releases just one abandoned input with silence. */
  deliver(track: number, t0: number, pcm: Float32Array | null): void { this.settle(`${track}:${t0}`, pcm); }

  /** Every block of `track` that is waited on will never come (its device stopped). */
  failTrack(track: number): void {
    for (const [k, w] of [...this.waiting]) if (w.track === track) this.settle(k, null);
  }

  /** Blocks that start before `frame` are already late: stop waiting for them. */
  failBefore(frame: number): void {
    for (const [k, w] of [...this.waiting]) if (w.t0 < frame) this.settle(k, null);
  }

  failAll(): void { for (const k of [...this.waiting.keys()]) this.settle(k, null); }

  get pending(): number { let n = 0; for (const w of this.waiting.values()) n += w.cbs.length; return n; }

  private settle(k: string, pcm: Float32Array | null): void {
    const w = this.waiting.get(k);
    if (!w) return;
    this.waiting.delete(k);
    for (const cb of w.cbs) cb(pcm);
  }
}

/**
 * A jitter buffer for the live input. Capture arrives in small chunks on the
 * audio clock; blocks are taken in bursts, a lead ahead. It fills to `target`
 * frames before giving anything (silence until then), refills after an
 * underflow, and drops the oldest audio when it holds more than `max`, so the
 * delay stays near `target`. Interleaved stereo.
 */
export class LiveFifo {
  private buf: Float32Array;
  private start = 0;
  private len = 0; // frames
  private primed = false;
  private last: { t0: number; pcm: Float32Array | null } | null = null;
  underflows = 0;
  overflows = 0;

  constructor(readonly target: number, readonly max: number = target * 3) {
    this.buf = new Float32Array(Math.max(1, max, target) * 2);
  }

  get frames(): number { return this.len; }

  push(chunk: Float32Array): void {
    const cap = this.buf.length / 2;
    let n = chunk.length >> 1;
    let skip = 0;
    if (this.len + n > this.max) {
      this.overflows++;
      // Keep exactly the newest target frames, even if a single chunk spans the ring.
      const retain = Math.max(0, Math.min(this.len, this.target - n));
      this.start = (this.start + this.len - retain) % cap;
      this.len = retain;
      skip = Math.max(0, n - this.target);
      n -= skip;
    }
    const at = (this.start + this.len) % cap;
    const first = Math.min(cap - at, n);
    if (!skip && first * 2 === chunk.length) this.buf.set(chunk, at * 2);
    else {
      this.buf.set(chunk.subarray(skip * 2, (skip + first) * 2), at * 2);
      if (first < n) this.buf.set(chunk.subarray((skip + first) * 2, (skip + n) * 2));
    }
    this.len += n;
    if (!this.primed && this.len >= this.target) this.primed = true;
  }

  /**
   * The live block for `t0` (`frames` long), or null for silence while
   * filling. Asking again for the same `t0` returns the same block, so
   * several devices on one live input hear the same audio. Without a destination
   * the returned block stays valid across later reads and ring wraps. A synchronous
   * consumer can provide an exact-sized destination and reuse it at the next t0.
   */
  take(t0: number, frames: number, destination?: Float32Array): Float32Array | null {
    if (this.last?.t0 === t0) return this.last.pcm;
    let pcm: Float32Array | null = null;
    if (this.primed && this.len < frames) { this.primed = false; this.underflows++; }
    if (this.primed) {
      const cap = this.buf.length / 2;
      pcm = destination?.length === frames * 2 ? destination : new Float32Array(frames * 2);
      const first = Math.min(cap - this.start, frames);
      pcm.set(this.buf.subarray(this.start * 2, (this.start + first) * 2));
      if (first < frames) pcm.set(this.buf.subarray(0, (frames - first) * 2), first * 2);
      this.start = (this.start + frames) % cap; this.len -= frames;
    }
    this.last = { t0, pcm };
    return pcm;
  }

  clear(): void { this.start = 0; this.len = 0; this.primed = false; this.last = null; }
}
