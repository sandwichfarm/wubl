import { integer, record, requireAudio } from './audio-flow-fields.ts';
import { MAX_RENDER_FRAMES, STEREO_BYTES } from './audio-flow-pcm.ts';

// A view can shadow its own buffer, byteOffset and byteLength properties. Only
// intrinsic accessors describe the bytes a native post will expose or detach.
const typed: object = Object.getPrototypeOf(Uint8Array.prototype);
const backing: (this: ArrayBufferView) => ArrayBufferLike = Object.getOwnPropertyDescriptor(typed, 'buffer')!.get!;
const offset: (this: ArrayBufferView) => number = Object.getOwnPropertyDescriptor(typed, 'byteOffset')!.get!;
const length: (this: ArrayBufferView) => number = Object.getOwnPropertyDescriptor(typed, 'byteLength')!.get!;
const kind: (this: ArrayBufferView) => string = Object.getOwnPropertyDescriptor(typed, Symbol.toStringTag)!.get!;
const size: (this: ArrayBuffer) => number = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength')!.get!;
const resizable: ((this: ArrayBuffer) => boolean) | undefined = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'resizable')?.get;
const byteAt = Uint8Array.prototype.at;
const keys = Reflect.ownKeys;
const descriptor = Object.getOwnPropertyDescriptor;
const littleEndian = new Uint8Array(Uint16Array.of(1).buffer)[0] === 1;

type Span = Uint8Array<ArrayBuffer>;

function fixed(buffer: ArrayBufferLike, exact?: number): buffer is ArrayBuffer {
  if (!littleEndian || !(buffer instanceof ArrayBuffer)) return false;
  try {
    const length = size.call(buffer);
    return !resizable?.call(buffer) && (exact === undefined || length === exact);
  } catch {
    // Shared storage can masquerade as an ArrayBuffer with a replaced prototype.
    return false;
  }
}

// Zero length alone cannot distinguish an attached empty view from a detached
// one. The intrinsic also works on hosts without ArrayBuffer.prototype.detached.
function attachedEmpty(value: Uint8Array): boolean {
  try {
    byteAt.call(value, 0);
    return true;
  } catch {
    return false;
  }
}

function samples(value: unknown): value is Float32Array {
  return ArrayBuffer.isView(value) && kind.call(value) === 'Float32Array';
}

/** Return the actual complete allocation. The graph still decides ownership. */
export function ownedPcm(value: unknown): ArrayBuffer | undefined {
  if (!samples(value) || !length.call(value)) return;
  const buffer = backing.call(value);
  if (fixed(buffer, length.call(value))) return buffer;
}

/** A producer may lend a slice. Expose a plain view of only its actual bytes. */
function stereoSpan(value: Float32Array, bytes: number): Span | undefined {
  if (length.call(value) !== bytes) return;
  const buffer = backing.call(value);
  if (fixed(buffer)) return new Uint8Array(buffer, offset.call(value), bytes);
}

/** First worker hop checks geometry only. The session owner scans the samples. */
export function hostSpan(value: unknown, bytes: number): Span | undefined {
  if (samples(value)) return stereoSpan(value, bytes);
}

export function hasBytes(value: Uint8Array): boolean {
  return length.call(value) > 0;
}

/** Every incoming span must own the complete authorized allocation. */
export function exactBacking(value: Uint8Array, bytes: number): ArrayBuffer {
  requireAudio(ArrayBuffer.isView(value) && kind.call(value) === 'Uint8Array' && length.call(value) === bytes, 'byte span');
  const buffer = backing.call(value);
  requireAudio(fixed(buffer, bytes) && (bytes > 0 || attachedEmpty(value)), 'backing extent');
  return buffer;
}

// Finite binary32 values widen exactly to Number. Above the limit each
// value has a unique bit pattern. Never rewrite a sample, including ±0.
export function classify(pcm: Float32Array, source?: DataView | 'main'): 'cold' | 'hot' | 'invalid' {
  let hot = false;
  const samples = length.call(pcm) / 4;
  for (let i = 0; i < samples; i++) {
    const value = pcm[i]!;
    if (Math.abs(value) <= 4) continue;
    if (!Number.isFinite(value) || (source !== 'main' && source?.getFloat32(i * 4, true) !== value)) return 'invalid';
    hot = true;
  }
  return hot ? 'hot' : 'cold';
}

export function sideSpan(value: unknown, bytes: number): Span | undefined {
  if (!samples(value)) return;
  const data = stereoSpan(value, bytes);
  if (data && classify(value) === 'cold') return data;
}

type Reservation = { outputBytes: number; bypass?: DataView; retainedBytes?: number };

export function mainSpan(value: unknown, work: Reservation): Span | undefined {
  if (value === undefined) return;
  requireAudio(samples(value), 'effect input');
  const data = stereoSpan(value, work.outputBytes);
  requireAudio(data, 'effect input');
  const peak = classify(value, 'main');
  requireAudio(peak !== 'invalid', 'sample value');
  // Keep the main plane only. Its exact sample positions remain private even
  // if the transfer detaches the input or the caller mutates a borrowed view.
  if (peak === 'hot') {
    work.bypass = new DataView(new Uint8Array(data).buffer);
    work.retainedBytes = data.byteLength;
  }
  return data;
}

/** Snapshot just the disclosed part of a larger slab, never its neighbours. */
export function whole(data: Span): Span {
  return data.byteLength === size.call(data.buffer) ? data : new Uint8Array(data);
}

// Decline the move when another view, an opaque value or an unsupported
// descriptor prevents proving that the rest of the payload is independent.
// A depth/item bound also covers cycles and repeated references in extensions.
function separate(value: unknown, buffer: ArrayBuffer, depth: number, budget: { fields: number }): boolean {
  if (typeof value !== 'object' || value === null) return typeof value !== 'function';
  if (value === buffer || depth > 24) return false;
  if (ArrayBuffer.isView(value)) return !!kind.call(value) && backing.call(value) !== buffer;
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype || value.length >= budget.fields) return false;
  } else if (!record(value)) return false;
  const names = keys(value);
  if (names.length > budget.fields) return false;
  budget.fields -= names.length;
  for (const key of names) {
    const field = descriptor(value, key);
    if (!field || !Object.hasOwn(field, 'value')) return false;
    if (depth === 0 && key === 'input') continue;
    if (!separate(field.value, buffer, depth + 1, budget)) return false;
  }
  return true;
}

function field(render: object, key: string): unknown {
  const data = descriptor(render, key);
  return data?.enumerable && Object.hasOwn(data, 'value') ? data.value : undefined;
}

/** Validate a final-reader grant before reading a possibly accessor-backed
 * payload. A sidechain, event, extension or opaque object can veto the move. */
export function exclusiveRenderInput(render: unknown): ArrayBuffer | undefined {
  if (!record(render) || field(render, 'type') !== 'render') return;
  const frames = field(render, 'frames');
  if (!integer(frames, 1, MAX_RENDER_FRAMES) || !integer(field(render, 't0'), 0, Number.MAX_SAFE_INTEGER - frames)) return;
  const buffer = ownedPcm(field(render, 'input'));
  if (!buffer || size.call(buffer) !== frames * STEREO_BYTES) return;
  if (separate(render, buffer, 0, { fields: 16_384 })) return buffer;
}

/** Intrinsic geometry only. The caller budgets the disclosed bytes before copying them. */
export function recoverySpan(value: ArrayBuffer | ArrayBufferView) {
  if (!ArrayBuffer.isView(value)) {
    requireAudio(fixed(value), 'recovery backing');
    return { type: 'ArrayBuffer', data: new Uint8Array(value) };
  }
  const buffer = backing.call(value);
  requireAudio(fixed(buffer), 'recovery storage');
  return { type: kind.call(value), data: new Uint8Array(buffer, offset.call(value), length.call(value)) };
}
