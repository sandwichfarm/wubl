import { audible_frames, OfflineTap, RenderCursor, StemMixer } from './generated/export.js';
import type { RoutingGains } from './mix.ts';

export {
  freeze_chain as freezeChain, incomplete_render as incompleteRender,
  render_base as renderBase, timeline_start as renderStart,
} from './generated/export.js';

const taps = { master: OfflineTap.Master, 'post-fader': OfflineTap.PostFader, 'post-fx': OfflineTap.PostFx };

interface OfflinePlan {
  base: number;
  bodyFrames: number;
  tailSeconds: number;
  expected: ReadonlySet<number>;
  outs: readonly { readonly only: ReadonlySet<number> | null; readonly tap?: keyof typeof taps }[];
  direct: Uint8Array;
  gains: Float32Array;
  master: number;
}

interface ReplyRow {
  strip: Float32Array[];
  raw: Float32Array[];
  count: number;
}

/**
 * Bind live module responses to one offline render. Keep out-of-order replies
 * as references until every ring arrives, then mix the complete row in Rust.
 */
export class OfflineRender {
  readonly started: number;
  readonly stallMs: number;
  readonly gains = new Map<number, readonly [RoutingGains, RoutingGains]>();
  private readonly cursor: RenderCursor;
  private readonly block: number;
  private readonly pending = new Map<number, ReplyRow>();
  private readonly gainPair: Float32Array[] = [];
  private expected: ReadonlySet<number> = new Set();
  private mixer?: StemMixer;
  private outputs: Float32Array[] = [];
  private base = 0;
  private received = 0;

  constructor(now: number, stallMs: number, pageDelay: number) {
    this.started = now;
    this.stallMs = stallMs;
    this.cursor = new RenderCursor(now, stallMs, pageDelay);
    this.block = this.cursor.block_frames();
  }

  get blocks(): number { return this.cursor.replies(); }
  get rendered(): number { return this.cursor.rendered(); }
  get lastBlock(): number { return this.cursor.last_block(); }
  get total(): number { return this.cursor.frames(); }
  progress(now: number): void { this.cursor.progress(now); }
  stalled(now: number): boolean { return this.cursor.stalled(now); }
  sinceProgress(now: number): number | null { return this.cursor.since_progress(now) ?? null; }

  /** Reserve all outputs before dispatch. The final block is trimmed at handoff. */
  prepare(plan: OfflinePlan): number {
    this.base = plan.base;
    this.expected = plan.expected;
    this.cursor.schedule(plan.bodyFrames, plan.tailSeconds, plan.expected.size);
    const blocks = this.cursor.blocks();
    this.outputs = plan.outs.map(() => new Float32Array(blocks * this.block * 2));
    const rings = [...plan.expected];
    this.mixer = new StemMixer(rings, plan.direct, plan.gains, plan.master);
    for (const { only, tap } of plan.outs) {
      this.mixer.add_output(only ? rings.filter(ring => only.has(ring)) : null, taps[tap ?? 'master']);
    }
    return blocks;
  }

  /** The gains entry exists from dispatch until the first complete reply. */
  readonly accept = (ring: number, frame: number, strip: Float32Array, raw?: Float32Array): void => {
    const gains = this.gains.get(frame);
    if (!gains || !this.expected.has(ring)) return;
    let row = this.pending.get(frame);
    if (!row) {
      row = { strip: [], raw: [], count: 0 };
      this.pending.set(frame, row);
    }
    if (row.strip[ring]) return;
    row.strip[ring] = strip;
    row.raw[ring] = raw ?? strip;
    this.received++;
    if (++row.count !== this.expected.size) return;
    this.pending.delete(frame);
    this.gains.delete(frame);
    const offset = frame - this.base;
    // mix_block consumes both references synchronously, so one pair serves every row.
    this.gainPair[0] = gains[0].rings;
    this.gainPair[1] = gains[1].rings;
    this.mixer!.mix_block(row.strip, row.raw, this.gainPair, this.outputs, offset * 2);
    this.cursor.flush(offset / this.block);
  };

  /** Include requests where no ring ever replied, so no row was allocated. */
  partialBlocks(): number[] {
    const first = this.expected.size ? this.gains.keys().next().value : undefined;
    return first === undefined ? [] : [(first - this.base) / this.block];
  }

  backpressure(sent: number): boolean { return this.cursor.backpressure(sent, this.received); }
  draining(): boolean { return this.cursor.draining(this.received); }

  finish(): Float32Array[] {
    const length = this.total * 2;
    return this.outputs.map(out => out.subarray(0, length));
  }

  dispose(): void {
    this.gains.clear();
    this.pending.clear();
    this.gainPair.length = 0;
    this.outputs = [];
    this.mixer?.free();
    this.cursor.free();
  }
}

/** Read the silence tail backwards in bounded chunks, retaining the stereo fade margin. */
export function trimSilence(pcm: Float32Array, keepFrames: number, floor = 1e-6, marginFrames = 256): Float32Array {
  const frames = pcm.length >> 1;
  // Anything earlier than this point already lies inside the retained body.
  const earliest = Math.max(0, Math.floor(keepFrames - marginFrames));
  let edge = frames;
  while (edge > earliest) {
    const start = Math.max(earliest, edge - 32768);
    const audible = audible_frames(pcm.subarray(start * 2, edge * 2), floor);
    edge = start + audible;
    if (audible) break;
  }
  const end = Math.min(frames, Math.max(keepFrames, edge + marginFrames));
  return end >= frames ? pcm : pcm.slice(0, end * 2);
}
