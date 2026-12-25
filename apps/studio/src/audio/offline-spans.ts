import { checkedBlock } from '@wubl/host';
import { MAX_OFFLINE_BLOCKS, OFFLINE_BLOCK_FRAMES, type Render } from '@wubl/protocol';
import { BUNDLED_DEVICES } from '../generated/devices.ts';
import { BLOCK } from './backend.ts';
import { verifiedBuiltin, type Session } from './sessions.ts';

interface Hooks {
  aborted(): boolean;
  sent(): void;
  stop(session: Session, reason: string): void;
  deliver(session: Session, t0: number, pcm: Float32Array): void;
}

interface Pending {
  readonly first: Render;
  readonly inputs: Float32Array[];
  blocks: number;
}

type Queue = Map<Session, Pending>;

function eligible(session: Session): boolean {
  const { hello, kind } = session.info;
  if (hello?.transport !== 'flow' || hello.offlineSpans !== true || session.encoding !== 'f32') return false;
  if (hello.sidechain || hello.samples || hello.reports) return false;
  return verifiedBuiltin(session) && BUNDLED_DEVICES.some(d => d.id === kind && d.role === hello.role);
}

function contiguous(pending: Pending, request: Render): boolean {
  const { first, blocks } = pending;
  return first.t0 + blocks * BLOCK === request.t0 && first.bpm === request.bpm && first.playing === request.playing;
}

function grouped({ first, inputs, blocks }: Pending): Render {
  if (blocks === 1) return first;
  const span = { ...first, frames: blocks * BLOCK, offlineBlockFrames: OFFLINE_BLOCK_FRAMES } satisfies Render;
  if (inputs.length) {
    const input = new Float32Array(span.frames * 2);
    for (let i = 0; i < inputs.length; i++) input.set(inputs[i]!, i * BLOCK * 2);
    span.input = input;
  }
  return span;
}

/** Only combine already planned work. The queue lives for one synchronous dispatch
 * or one upstream result, never across a yield, a user callback or an event. */
export class OfflineSpans {
  private readonly intervals = new Map<Session, Map<number, number>>();
  private readonly instruments: Queue = new Map();
  private upstream?: { source: Session; effects: Queue };

  constructor(sessions: ReadonlySet<Session>, private readonly hooks: Hooks) {
    for (const session of sessions) if (eligible(session)) this.intervals.set(session, new Map());
  }

  private canGroup(s: Session, m: Render, handOff?: boolean): boolean {
    if (!this.intervals.has(s) || !m.offline || m.recording || m.frames !== BLOCK || m.events.length || m.sidechain) return false;
    const input = m.input;
    if (s.info.hello?.role === 'instrument') return !this.upstream && input === undefined;
    const source = this.upstream?.source;
    return !!source && source.info.track === s.info.track && source.info.slot < s.info.slot && !!handOff
      && input instanceof Float32Array && input.length === BLOCK * 2
      && input.buffer instanceof ArrayBuffer && input.byteLength === input.buffer.byteLength;
  }

  send(s: Session, m: Render, handOff?: boolean): void {
    if (this.hooks.aborted()) return;
    const queue = this.upstream?.effects ?? this.instruments;
    const canJoin = this.canGroup(s, m, handOff);
    let pending = queue.get(s);
    if (pending && (!canJoin || !contiguous(pending, m))) {
      this.drain(queue, s, pending);
      pending = undefined;
    }
    if (!canJoin) return this.post(s, m, handOff);
    if (!pending) {
      pending = { first: m, blocks: 0, inputs: [] };
      queue.set(s, pending);
    }
    if (m.input instanceof Float32Array) pending.inputs.push(m.input);
    if (++pending.blocks === MAX_OFFLINE_BLOCKS) this.drain(queue, s, pending);
  }

  private post(s: Session, m: Render, handOff?: boolean) {
    if (this.hooks.aborted()) return;
    const intervals = this.intervals.get(s);
    if (m.offlineBlockFrames) intervals!.set(m.t0, m.frames);
    try {
      s.handle.send(m, handOff);
    } catch (error) {
      intervals?.delete(m.t0);
      this.hooks.stop(s, error instanceof Error ? error.message : 'offline pull refused');
      return;
    }
    this.hooks.sent();
  }

  private drain(queue: Queue, s: Session, pending: Pending) {
    queue.delete(s);
    this.post(s, grouped(pending), pending.inputs.length > 0);
  }

  flush() {
    for (const [s, pending] of this.instruments) this.drain(this.instruments, s, pending);
  }

  /** FLOW already matches the pull ID. Check the expected interval and all samples
   * before releasing the first block. Each slice can independently change owners. */
  accept(s: Session, message: Record<string, unknown>): boolean {
    if (this.hooks.aborted()) return true;
    const intervals = this.intervals.get(s);
    const t0 = message.t0;
    if (!intervals || typeof t0 !== 'number') return false;
    const frames = intervals.get(t0);
    if (!frames) return false;
    intervals.delete(t0);
    const pcm = message.frames === frames && checkedBlock(message.pcm, frames);
    if (!pcm) {
      this.hooks.stop(s, 'malformed offline block');
      return true;
    }
    const previous = this.upstream;
    const effects: Queue = new Map();
    this.upstream = { source: s, effects };
    try {
      for (let at = 0; at < frames && !this.hooks.aborted(); at += BLOCK) {
        this.hooks.deliver(s, t0 + at, pcm.slice(at * 2, (at + BLOCK) * 2));
      }
      for (const [next, pending] of effects) this.drain(effects, next, pending);
    } finally { this.upstream = previous; }
    return true;
  }
}
