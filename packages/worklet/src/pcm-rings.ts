/** Ordinary and worker buffers arrive ahead of playback. A synchronous
 * processor only hands off the current block, which lasts four quanta. */
declare const currentFrame: number;

export const BLOCK = 512;
export const RING = 1 << 16;
export const RING_BLOCKS = RING / BLOCK;
export const PCM = { ordinary: 0, worker: 1, sync: 2, missing: 3 } as const;
type PcmSource = typeof PCM.ordinary | typeof PCM.worker | typeof PCM.sync;
interface PcmTags {
  readonly frames: Float64Array;
  readonly sources: Uint8Array;
  readonly tokens: Float64Array;
}

const slotFor = (at: number) => (at % RING) / BLOCK;

export class PcmRings {
  readonly front: Float64Array;
  readonly tags: (PcmTags | undefined)[];
  private readonly rings: (Float32Array | undefined)[];
  private readonly current: (Float32Array | undefined)[];

  constructor(private n: number) {
    this.front = new Float64Array(n).fill(-1);
    this.tags = Array.from({ length:n });
    this.rings = Array.from({ length:n });
    this.current = Array.from({ length:n });
  }

  flush() {
    this.front.fill(-1);
    for (let i = 0; i < this.n; i++) {
      this.rings[i]?.fill(0);
      this.tags[i]?.frames.fill(-1);
    }
  }

  private prepareTags(track: number) {
    return this.tags[track] ??= {
      frames: new Float64Array(RING_BLOCKS).fill(-1),
      sources: new Uint8Array(RING_BLOCKS),
      tokens: new Float64Array(RING_BLOCKS),
    };
  }

  prepareSync(track: number) {
    this.prepareTags(track);
    this.current[track] ??= new Float32Array(BLOCK * 2);
  }

  /** A queued plan promises sound even if its first render traps. A real write
   * replaces this gap. An idle open processor promises nothing. */
  expectSync(track: number, t0: number) {
    if (t0 + BLOCK <= currentFrame || t0 >= currentFrame - currentFrame % BLOCK + RING) return;
    const tags = this.tags[track], slot = slotFor(t0);
    if (!tags || tags.frames[slot] === t0) return;
    tags.frames[slot] = t0;
    tags.sources[slot] = PCM.missing;
  }

  read(track: number, start: number, slot: number) {
    const tags = this.tags[track];
    if (tags?.frames[slot] === start) {
      if (tags.sources[slot] === PCM.sync) return this.current[track];
      if (tags.sources[slot] === PCM.missing) return;
    }
    return this.rings[track];
  }

  retire(track: number, source: PcmSource, token: number, cut: number) {
    const ring = this.rings[track], tags = this.tags[track];
    if (!tags) return;
    for (let slot = 0; slot < RING_BLOCKS; slot++) {
      if (tags.sources[slot] !== source || tags.tokens[slot] !== token) continue;
      const t0 = tags.frames[slot]!;
      if (t0 < 0 || t0 + BLOCK <= cut) continue;
      const offset = slot * BLOCK;
      ring?.fill(0, (offset + Math.max(0, cut - t0)) * 2, (offset + BLOCK) * 2);
      tags.sources[slot] = PCM.missing;
    }
  }

  private tag(track: number, t0: number, source: PcmSource, token: number) {
    const tags = this.prepareTags(track), slot = slotFor(t0);
    if (source !== PCM.ordinary && tags.frames[slot] === t0 && tags.sources[slot] === PCM.ordinary) return false;
    tags.frames[slot] = t0;
    tags.sources[slot] = source;
    tags.tokens[slot] = token;
    return true;
  }

  write(track: number, t0: number, data: Float32Array, source: PcmSource = PCM.ordinary, token = 0): void {
    if (track < 0 || track >= this.n) return;
    const frames = data.length >> 1;
    const now = currentFrame;
    if (t0 + frames <= now) return;
    if (source !== PCM.ordinary && t0 >= now - now % BLOCK + RING) return;
    if (frames === BLOCK && t0 % BLOCK === 0 && !this.tag(track, t0, source, token)) return;
    const front = this.front[track]!;
    if (front >= 0 && t0 > front) this.clearGap(track, front, t0);
    if (source === PCM.sync) {
      // The kernel may reuse its view to forecast the next block before this
      // block finishes. The mixer alone owns this small committed snapshot.
      this.current[track]!.set(data);
    } else {
      this.writeAhead(track, t0, data);
    }
    if (t0 + frames > front) this.front[track] = t0 + frames;
  }

  private writeAhead(track: number, t0: number, data: Float32Array) {
    const ring = this.rings[track] ??= new Float32Array(RING * 2);
    const offset = (t0 % RING) * 2;
    if (offset + data.length <= ring.length) ring.set(data, offset);
    else {
      const first = ring.length - offset;
      ring.set(data.subarray(0, first), offset);
      ring.set(data.subarray(first));
    }
  }

  private clearGap(track: number, from: number, until: number) {
    const gap = Math.min(RING, until - from);
    // A later reply can arrive before an earlier one on independent ports. Its high-water
    // mark must not turn a missing block into apparently on-time silence.
    const tags = this.tags[track];
    if (tags && from % BLOCK === 0 && until % BLOCK === 0) {
      for (let at = until - Math.min(gap, RING - BLOCK); at < until; at += BLOCK) {
        const index = slotFor(at);
        tags.frames[index] = at;
        tags.sources[index] = PCM.missing;
      }
    }
    const ring = this.rings[track];
    if (!ring) return;
    const start = (from % RING) * 2, end = start + gap * 2;
    ring.fill(0, start, end);
    if (end > ring.length) ring.fill(0, 0, end - ring.length);
  }
}
