import { describe, expect, it } from 'vitest';
import { DelayLine, clamp } from '../src/dsp.ts';

// The original remainder-based implementation is the bitwise oracle.
class ReferenceDelay {
  private readonly buf: Float32Array;
  private w = 0;
  constructor(size: number) { this.buf = new Float32Array(Math.max(2, size)); }
  write(x: number) { this.buf[this.w] = x; this.w = (this.w + 1) % this.buf.length; }
  read(d: number) {
    const n = this.buf.length;
    const pos = this.w - clamp(d, 1, n - 2);
    const i = Math.floor(pos);
    const f = pos - i;
    const a = this.buf[((i % n) + n) % n]!;
    const b = this.buf[(((i + 1) % n) + n) % n]!;
    return a + (b - a) * f;
  }
  clear() { this.buf.fill(0); }
}

describe('delay ring wrapping', () => {
  it('matches every ring position and fractional/clamped tap exactly', () => {
    for (const n of [2, 3, 7, 17, 256]) {
      const actual = new DelayLine(n), reference = new ReferenceDelay(n);
      for (let frame = 0; frame < n * 3; frame++) {
        const x = Math.sin(frame * 0.41) * (frame % 2 ? -3 : 2);
        actual.write(x); reference.write(x);
        const taps = [NaN, Infinity, -Infinity, -1, 0, 0.25, 1, 1.25, n - 2.5, n - 2, n - 1, n, 2 * n];
        for (const tap of taps) expect(actual.read(tap)).toBe(reference.read(tap));
        if (frame === n + 1) { actual.clear(); reference.clear(); }
      }
    }
  });
});
