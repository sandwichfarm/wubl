import type { DeviceEvent } from './index.ts';
import { checkEvents } from './audio-flow.ts';
import { finite, identifier, integer, record, requireAudio } from './audio-flow-fields.ts';
import { backing, fixed, kind, length, offset } from './audio-flow-spans.ts';

const MAX_DEPTH = 24;
const MAX_VALUES = 16_384;

function ownField(source: object, key: PropertyKey): unknown {
  const field = Object.getOwnPropertyDescriptor(source, key);
  requireAudio(field?.enumerable && Object.hasOwn(field, 'value'), 'recovery field');
  return field.value;
}

/** Method names are data fields. Recovery never runs a caller's accessor. */
export function recoveryCommand(message: unknown): string | undefined {
  if (!record(message)) return;
  const type = ownField(message, 'type');
  if (identifier(type) && type !== 'configure' && type !== 'sample.load') return type;
}

/** All supersession and replacement decisions use this one private copy. */
export function recoveryParameters(params: unknown, limit: number): ReadonlyMap<string, number> {
  requireAudio(record(params), 'recovery params');
  const keys = Reflect.ownKeys(params);
  requireAudio(integer(limit, 0, MAX_VALUES) && keys.length <= limit, 'recovery params');
  const values = new Map<string, number>();
  for (const id of keys) {
    requireAudio(identifier(id), 'recovery param id');
    const value = ownField(params, id);
    requireAudio(finite(value), 'recovery param value');
    values.set(id, value);
  }
  return values;
}

// A data command is never replayed after uncertain delivery. Reconstruct only
// the documented scalar transition fields, independent of caller extensions.
// These are Studio's own planner records. Read each scalar once and validate
// the private projection before retaining it. No event payload is traversed.
function transition(e: Record<string, unknown>): unknown {
  const { kind, t } = e;
  switch (kind) {
    case 'data': return;
    case 'panic': return { kind, t };
    case 'on': return { kind, t, note: e.note, vel: e.vel };
    case 'off': return { kind, t, note: e.note };
    case 'param': return { kind, t, id: e.id, value: e.value };
    case 'fx': return { kind, t, note: e.note, id: e.id, value: e.value };
    case 'zone': {
      const { note, sample, start, frames, semis, gain, reverse } = e;
      return { kind, t, note, sample, start, frames, semis, gain, ...(reverse !== undefined && { reverse }) };
    }
    default: throw new TypeError('Unknown recovery event');
  }
}

export function recoveryTransitions(events: readonly DeviceEvent[], count = events.length): readonly DeviceEvent[] {
  requireAudio(Array.isArray(events) && integer(count, 0, MAX_VALUES), 'recovery event count');
  const edits: unknown[] = [];
  for (let i = 0; i < count; i++) {
    // Use the charged count and own dense slots, independent of custom iterators.
    const event = ownField(events, i);
    requireAudio(record(event), 'recovery event');
    const saved = transition(event);
    if (saved) edits.push(saved);
  }
  requireAudio(Object.getOwnPropertyDescriptor(events, 'length')?.value === count, 'recovery event count');
  // Restrict strings to protocol identifiers and numbers to finite scalars.
  checkEvents(edits, 0, Number.MAX_SAFE_INTEGER);
  return edits;
}

// Rebuild supported typed arrays from the exact bytes. Never invoke a
// caller-supplied constructor, species hook, iterator or shadowed accessor.
type View = new (buffer: ArrayBuffer) => ArrayBufferView;
const views: Readonly<Record<string, View>> = {
  Uint8Array, Int8Array, Uint8ClampedArray, Uint16Array, Int16Array, Uint32Array, Int32Array,
  Float32Array, Float64Array, BigInt64Array, BigUint64Array,
};

/** Intrinsic geometry only. The caller budgets the disclosed bytes before copying them. */
function recoverySpan(value: ArrayBuffer | ArrayBufferView) {
  if (!ArrayBuffer.isView(value)) {
    requireAudio(fixed(value), 'recovery backing');
    return { type: 'ArrayBuffer', data: new Uint8Array(value) };
  }
  const buffer = backing.call(value);
  requireAudio(fixed(buffer), 'recovery storage');
  return { type: kind.call(value), data: new Uint8Array(buffer, offset.call(value), length.call(value)) };
}

class Snapshot {
  private readonly copies = new Map<object, object | null>();
  private readonly heights = new Map<object, number>();
  private readonly spans = new Map<object, ReturnType<typeof recoverySpan>>();
  private items = 0;
  bytes = 0;
  constructor(private readonly limit: number) {}

  private reserve(bytes: number) {
    requireAudio(bytes <= this.limit - this.bytes, 'recovery byte budget');
    this.bytes += bytes;
  }

  private visit(value: unknown, depth: number): unknown {
    requireAudio(++this.items <= MAX_VALUES && depth <= MAX_DEPTH, 'recovery shape');
    this.reserve(16);
    if (typeof value === 'string') this.reserve(2 * value.length);
    if (!value || typeof value !== 'object') {
      requireAudio(value === null || value === undefined || typeof value === 'string' ||
        typeof value === 'boolean' || finite(value), 'recovery scalar');
      return value;
    }
    const seen = this.copies.get(value);
    requireAudio(seen !== null, 'cyclic recovery message');
    if (seen !== undefined) {
      // A shared subtree can be reached later through a longer path.
      requireAudio(depth + (this.heights.get(seen) ?? 0) <= MAX_DEPTH, 'recovery shape');
      return seen;
    }
    this.copies.set(value, null);
    const copy = this.container(value, depth);
    this.copies.set(value, copy);
    return copy;
  }

  private container(value: object, depth: number): object {
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
      const { type, data } = recoverySpan(value);
      requireAudio(type === 'ArrayBuffer' || Object.hasOwn(views, type), 'recovery view');
      this.reserve(data.byteLength);
      const token = {};
      this.spans.set(token, { type, data });
      return token;
    }
    const list = Array.isArray(value);
    const size = list ? value.length : undefined;
    requireAudio(list ? integer(size, 0, MAX_VALUES) : record(value), 'recovery object');
    const copy = list ? [] : {};
    let count = 0;
    let height = 0;
    for (const key in value) {
      if (list) requireAudio(key === String(count++), 'recovery index');
      this.reserve(16 + 2 * key.length);
      const entry = this.visit(ownField(value, key), depth + 1);
      const child = entry && typeof entry === 'object' ? this.heights.get(entry) : undefined;
      height = Math.max(height, 1 + (child ?? 0));
      Object.defineProperty(copy, key, { value: entry, enumerable: true, writable: true, configurable: true });
    }
    requireAudio(!list || (count === size && count === value.length), 'recovery array');
    this.heights.set(copy, height);
    return copy;
  }

  // Admission built a private acyclic skeleton. Resolve its tokens only
  // after the entire message fits. Memoize repeated references by identity.
  private materialize(value: unknown): unknown {
    if (!value || typeof value !== 'object') return value;
    const prior = this.copies.get(value);
    if (prior !== undefined) return prior;
    const span = this.spans.get(value);
    if (span) {
      const buffer = new Uint8Array(span.data).buffer;
      const result = span.type === 'ArrayBuffer' ? buffer : new views[span.type]!(buffer);
      this.copies.set(value, result);
      return result;
    }
    const fields = value as Record<string, unknown>;
    for (const key of Object.keys(fields)) fields[key] = this.materialize(fields[key]);
    this.copies.set(value, fields);
    return fields;
  }

  run(message: unknown) {
    const plan = this.visit(message, 0);
    this.copies.clear();
    this.heights.clear();
    const payload = this.materialize(plan);
    return { payload, bytes: this.bytes };
  }
}

/** Only for the exceptional, page-local channel replacement queue. Every
 * allocation is charged before its copy. A refusal aborts the whole queue. */
export function recoverySnapshot(
  message: unknown,
  remaining: number,
): { payload: unknown; bytes: number } {
  return new Snapshot(remaining).run(message);
}
