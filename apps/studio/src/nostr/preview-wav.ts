import { SAMPLE_RATE } from '@wubl/engine';

/**
 * decodeAudioData decodes the whole input before we can inspect its length or cancel it.
 * For background reads accept ordinary, uncompressed WAV only. Require a single fmt/data pair
 * so a second format, a fact chunk or a truncated body cannot change the decoder's frame count.
 * Other containers and more elaborate WAVs can still be opened explicitly with Play.
 */
export function boundedWav(bytes: Uint8Array, budget: number): boolean {
  if (bytes.length < 44 || bytes.length > budget) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (i: number) => String.fromCharCode(bytes[i]!, bytes[i + 1]!, bytes[i + 2]!, bytes[i + 3]!);
  const u32 = (i: number) => view.getUint32(i, true), u16 = (i: number) => view.getUint16(i, true);
  if (tag(0) !== 'RIFF' || u32(4) !== bytes.length - 8 || tag(8) !== 'WAVE' || tag(12) !== 'fmt ') return false;
  const fmt = u32(16);
  if (fmt !== 16 && !(fmt === 18 && u16(36) === 0)) return false;
  const encoding = u16(20), channels = u16(22), rate = u32(24), stride = u16(32), bits = u16(34);
  if (channels < 1 || channels > 2 || rate < 8000 || rate > 192000) return false;
  if (!(encoding === 1 && [8, 16, 24, 32].includes(bits)) && !(encoding === 3 && bits === 32)) return false;
  if (stride !== channels * bits / 8 || u32(28) !== stride * rate) return false;
  const data = 20 + fmt;
  if (data + 8 > bytes.length || tag(data) !== 'data') return false;
  const size = u32(data + 4);
  if (!size || size % stride || data + 8 + size + (size & 1) !== bytes.length) return false;
  const frames = size / stride;
  // Bound both the original float channels and the 48 kHz stereo result after resampling.
  return frames * channels * 4 <= budget && Math.ceil(frames * SAMPLE_RATE / rate) * 8 <= budget;
}
