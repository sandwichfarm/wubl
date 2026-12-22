import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { WavEncoder } from '../src/generated/export.js';
import { encodeWav, wavParts } from '../src/wav.ts';

// Complete byte digests from the original encoder at 7023da4, including RIFF,
// field ordering, UTF-8 padding, the last partial chunk and dither history.
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const info = { ICOP: 'café £\u0000', abc: 'none', IENC: '☃', INAM: '天地', I00Z: '', isub: 'zzz', '2888': '12345' };
const edge = Float32Array.of(0, -0, 1, -1, 2, -2, 0.1, -0.1, 0.5, -0.5, NaN, Infinity, -Infinity);

function longView() {
  const backing = new Uint32Array(400_007);
  let seed = 16807;
  for (let i = 0; i < backing.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    backing[i] = (seed & 0x807fffff) | ((121 + i % 8) << 23);
  }
  return new Float32Array(backing.buffer).subarray(2, backing.length - 2);
}

describe('Rust WAV byte parity', () => {
  it.each([
    ['s16', '4584c45703e1a967be96ca077b816edd84bf84a34cbd369a98eb5ff6718ff38f', 'a7ef4990cb7481453727e73b08b5628724b83ec6fe1b7a36ce228a4d24100b87'],
    ['f32', '11852bfbdca5835a4950225d92383c79f9ce42253de0015435d0f2dd5c17e0c5', '1118226c3a5053f1e477a963c75ab7d1c59cc26242ef8fcb2ae6a0f249b012e4'],
  ] as const)('matches a complete %s file for clipping, metadata and multi-chunk subarrays', (format, special, long) => {
    expect(sha(encodeWav(edge, 48000, format, info))).toBe(special);
    expect(sha(encodeWav(longView(), 44100.75, format, info))).toBe(long);
  });

  it('omits empty INFO fields added through the streaming encoder before and after a valid field', () => {
    const encoder = new WavEncoder(false);
    try {
      encoder.add_info('ICOP', '');
      expect(encoder.trailer()).toHaveLength(0);
      encoder.add_info('ISFT', 'studio');
      encoder.add_info('INAM', '');
      const hdr = encoder.header(0, 48000);
      const list = encoder.trailer();
      expect(new Uint8Array([...hdr, ...list])).toEqual(encodeWav(new Float32Array(), 48000, 's16', { ISFT: 'studio' }));
    } finally {
      encoder.free();
    }
  });

  it('quiets signalling NaNs while preserving their sign and payload', () => {
    const bits = Uint32Array.of(0x7f810123, 0xff810123, 0x7faa5000, 0x7fc00123, 0xffc00123);
    expect(sha(encodeWav(new Float32Array(bits.buffer), 48000, 'f32'))).toBe('59e318aec9bb6136ec530ec8e871ccff9ecc832c9afa0c41f0ae347e2cf99874');
  });

  it('streams independently seeded, byte-identical worker output even after cancellation', async () => {
    const pcm = longView();
    const first = wavParts(pcm, 48000);
    first.next();
    first.next();
    first.return(undefined);
    const blob = new Blob([...wavParts(pcm, 48000)]);
    expect(sha(new Uint8Array(await blob.arrayBuffer()))).toBe(sha(encodeWav(pcm, 48000)));
    expect(sha(encodeWav(new Float32Array(), 48000))).toBe('4872b61c768dff943f9e021453d816f06e35adc8edd88ef183301f03e31b94a5');
  });
});
