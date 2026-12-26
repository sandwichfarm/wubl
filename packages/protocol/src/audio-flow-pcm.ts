import { integer, requireAudio } from './audio-flow-fields.ts';

export const STEREO_BYTES = 8;
export const MAX_RENDER_FRAMES = 8192;

export function interval(start: number, count: number): void {
  requireAudio(integer(start, 0) && integer(count, 1, MAX_RENDER_FRAMES) && Number.isSafeInteger(start + count), 'interval');
}

function fixed(buffer: ArrayBufferLike): boolean {
  return buffer instanceof ArrayBuffer && !('resizable' in buffer && buffer.resizable);
}

export function bytes(value: Uint8Array, size: number): DataView {
  requireAudio(value instanceof Uint8Array && fixed(value.buffer) && value.byteLength === size, 'byte span');
  return new DataView(value.buffer, value.byteOffset, size);
}

export function stereo(value: unknown, frames: number): value is Float32Array {
  return value instanceof Float32Array && fixed(value.buffer) && value.length === frames * 2;
}

// Newly generated audio is bounded. An unchanged sample may carry the host's
// own summed signal through an effect, including a partial-block bypass.
function allowed(sample: number, index: number, source?: DataView | 'bus'): boolean {
  if (Math.abs(sample) <= 4) return true;
  return Number.isFinite(sample) && (source === 'bus' || source?.getFloat32(index * 4, true) === sample);
}

export function validPcm(pcm: Float32Array, source?: DataView): boolean {
  for (let i = 0; i < pcm.length; i++) {
    if (!allowed(pcm[i]!, i, source)) return false;
  }
  return true;
}

/** Only a bus exceeding the generated-audio limit needs its snapshot until Result. */
export function writeBus(view: DataView, pcm: Float32Array): DataView | undefined {
  let hot = false;
  for (let i = 0; i < pcm.length; i++) {
    const sample = pcm[i]!;
    if (Math.abs(sample) > 4) hot = true;
    requireAudio(Number.isFinite(sample), 'sample value');
    view.setFloat32(i * 4, sample, true);
  }
  return hot ? view : undefined;
}

/** DataView handles byte offsets that are not aligned to a Float32 boundary. */
export function writePcm(view: DataView, offset: number, pcm: Float32Array, source?: DataView): void {
  requireAudio(validPcm(pcm, source), 'sample value');
  for (let i = 0; i < pcm.length; i++) view.setFloat32(offset + i * 4, pcm[i]!, true);
}

export function readPcm(view: DataView, offset: number, target: Float32Array, source?: DataView | 'bus'): boolean {
  for (let i = 0; i < target.length; i++) {
    const value = view.getFloat32(offset + i * 4, true);
    if (!allowed(value, i, source)) return false;
    target[i] = value;
  }
  return true;
}

export function plane(view: DataView, count: number, source?: DataView | 'bus'): Float32Array {
  const pcm = new Float32Array(count * 2);
  requireAudio(readPcm(view, 0, pcm, source), 'sample value');
  return pcm;
}
