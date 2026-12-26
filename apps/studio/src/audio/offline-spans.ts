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
  inputs?: Float32Array[];
  blocks: number;
}

type Queue = Map<Session, Pending>;

interface Upstream {
  readonly source: Session;
  readonly effects: Queue;
  readonly start: number;
  readonly owned?: Float32Array;
}

const SAMPLES = BLOCK * 2;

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

/** Only a complete contiguous sequence of final-reader grants can donate its
 * shared backing. Tempo, event, bypass or ownership splits get a private span. */
function collectInputs(inputs: readonly Float32Array[], first: Render, upstream?: Upstream) {
  const owned = upstream?.owned;
  if (owned && first.t0 === upstream?.start && inputs.length * SAMPLES === owned.length
      && inputs.every((x, i) => x.buffer === owned.buffer && x.byteOffset === i * SAMPLES * x.BYTES_PER_ELEMENT)) return owned;
  const input = new Float32Array(inputs.length * SAMPLES);
  for (let i = 0; i < inputs.length; i++) input.set(inputs[i]!, i * SAMPLES);
  return input;
}

function grouped({ first, inputs, blocks }: Pending, upstream?: Upstream): Render {
  if (blocks === 1) return first;
  const span = { ...first, frames: blocks * BLOCK, offlineBlockFrames: OFFLINE_BLOCK_FRAMES } satisfies Render;
  if (inputs) span.input = collectInputs(inputs, first, upstream);
  return span;
}

function fragment(input: Render['input'], owned: Float32Array): input is Float32Array {
  return input instanceof Float32Array && input.buffer === owned.buffer && input.length !== owned.length;
}

function groupInput(input: Render['input'], owned?: Float32Array) {
  return input instanceof Float32Array && input.length === SAMPLES && input.buffer instanceof ArrayBuffer
    && (input.byteLength === input.buffer.byteLength || input.buffer === owned?.buffer);
}

/** Only combine already planned work. The queue lives for one synchronous dispatch
 * or one upstream result, never across a yield, a user callback or an event. */
export class OfflineSpans {
  private readonly intervals = new Map<Session, Map<number, number>>();
  private readonly instruments: Queue = new Map();
  private readonly effects: Queue = new Map();
  private upstream?: Upstream;

  constructor(sessions: ReadonlySet<Session>, private readonly hooks: Hooks) {
    for (const session of sessions) if (eligible(session)) this.intervals.set(session, new Map());
  }

  private canGroup(s: Session, m: Render, handOff?: boolean): boolean {
    if (!this.intervals.has(s) || !m.offline || m.recording || m.frames !== BLOCK || m.events.length || m.sidechain) return false;
    const input = m.input;
    if (s.info.hello?.role === 'instrument') return !this.upstream && input === undefined;
    const source = this.upstream?.source;
    return !!source && source.info.track === s.info.track && source.info.slot < s.info.slot && !!handOff
      && groupInput(input, this.upstream?.owned);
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
      pending = { first: m, blocks: 0 };
      queue.set(s, pending);
    }
    if (m.input instanceof Float32Array) (pending.inputs ??= []).push(m.input);
    if (++pending.blocks === MAX_OFFLINE_BLOCKS) this.drain(queue, s, pending);
  }

  private post(s: Session, m: Render, handOff?: boolean) {
    if (this.hooks.aborted()) return;
    // An eventful block, a dry tap or a sidechain may leave the group early.
    // Keep sibling samples private even on legacy bindings which clone a view.
    const owned = this.upstream?.owned;
    if (owned && fragment(m.input, owned)) {
      m = { ...m, input: m.input.slice() };
      handOff = true;
    }
    if (owned && fragment(m.sidechain, owned)) m = { ...m, sidechain: m.sidechain.slice() };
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
    this.post(s, grouped(pending, this.upstream), pending.inputs !== undefined);
  }

  flush() {
    for (const [s, pending] of this.instruments) this.drain(this.instruments, s, pending);
  }

  /** The host may lend a freshly validated, complete result to this synchronous
   * delivery. Unknown or legacy callbacks still need independent block stores. */
  accept(s: Session, message: Record<string, unknown>, checked?: Float32Array): boolean {
    if (this.hooks.aborted()) return true;
    const intervals = this.intervals.get(s);
    const t0 = message.t0;
    if (!intervals || typeof t0 !== 'number') return false;
    const frames = intervals.get(t0);
    if (!frames) return false;
    intervals.delete(t0);
    const owned = checked && checked === message.pcm && checked.length === frames * 2
      && checked.byteLength === checked.buffer.byteLength ? checked : undefined;
    const pcm = message.frames === frames && (owned ?? checkedBlock(message.pcm, frames));
    if (!pcm) {
      this.hooks.stop(s, 'malformed offline block');
      return true;
    }
    const previous = this.upstream;
    // A reentrant synchronous processor gets its own queue. Ordinary port
    // completions cannot overlap and reuse the per-render map.
    const effects: Queue = previous ? new Map() : this.effects;
    this.upstream = { source: s, effects, start: t0, owned };
    try {
      for (let at = 0; at < frames && !this.hooks.aborted(); at += BLOCK) {
        const offset = at * 2;
        const view = owned ? owned.subarray(offset, offset + SAMPLES) : pcm.slice(offset, offset + SAMPLES);
        this.hooks.deliver(s, t0 + at, view);
      }
      for (const [next, pending] of effects) this.drain(effects, next, pending);
    } finally {
      effects.clear();
      this.upstream = previous;
    }
    return true;
  }
}
