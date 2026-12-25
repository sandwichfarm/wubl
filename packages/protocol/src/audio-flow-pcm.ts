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

export function validPcm(pcm: Float32Array): boolean {
  for (let i = 0; i < pcm.length; i++) {
    if (!(Math.abs(pcm[i]!) <= 4)) return false;
  }
  return true;
}

/** DataView handles byte offsets that are not aligned to a Float32 boundary. */
export function writePcm(view: DataView, offset: number, pcm: Float32Array): void {
  requireAudio(validPcm(pcm), 'sample value');
  for (let i = 0; i < pcm.length; i++) view.setFloat32(offset + i * 4, pcm[i]!, true);
}

export function readPcm(view: DataView, offset: number, target: Float32Array): boolean {
  for (let i = 0; i < target.length; i++) {
    const value = view.getFloat32(offset + i * 4, true);
    if (!(Math.abs(value) <= 4)) return false;
    target[i] = value;
  }
  return true;
}

export function plane(view: DataView, count: number, offset = 0): Float32Array {
  const pcm = new Float32Array(count * 2);
  requireAudio(readPcm(view, offset, pcm), 'sample value');
  return pcm;
}
