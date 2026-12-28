import { ownedPcm as ownedBuffer } from '@wubl/protocol';
export { ownedBuffer };

/** Validate the exact samples we will forward. Shared buffers need a private snapshot first. */
export function checkedBlock(value: unknown, frames: number): Float32Array | null {
  if (!(value instanceof Float32Array) || !ArrayBuffer.isView(value) || Object.getPrototypeOf(value) !== Float32Array.prototype
    || Object.hasOwn(value, 'length') || Object.hasOwn(value, 'buffer') || Object.hasOwn(value, 'byteOffset')
    || Object.hasOwn(value, 'byteLength') || value.length !== 2 * frames || !value.length) return null;
  const pcm = ownedBuffer(value) ? value : new Float32Array(value);
  // Binary32 infinities and all NaNs have an all-ones exponent. Inspecting the integers avoids
  // creating a JS number for every float in renderers where V8 boxes typed array reads.
  const bits = new Int32Array(pcm.buffer, pcm.byteOffset, pcm.length);
  for (let i = 0; i < bits.length; i++) if ((bits[i]! & 0x7f800000) === 0x7f800000) return null;
  return pcm;
}
