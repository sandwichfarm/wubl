const SR = 48000;

/** Independent true-peak measure: 8× upsampling with a long Kaiser-windowed sinc (not the device's kernel). */
export function truePeak(x: Float64Array | Float32Array): number {
  const U = 8, HALF = 96; // ±96 base samples
  const beta = 9, i0 = (v: number) => { let s = 1, t = 1; for (let k = 1; k < 30; k++) { t *= (v / (2 * k)) ** 2; s += t; } return s; };
  const w: Float64Array[] = [];
  for (let p = 1; p < U; p++) {
    const f = p / U; const row = new Float64Array(2 * HALF);
    for (let k = -HALF + 1; k <= HALF; k++) {
      const d = k - f; // distance from the point (n + f) to sample n + k
      row[k + HALF - 1] = (Math.sin(Math.PI * d) / (Math.PI * d)) * (i0(beta * Math.sqrt(Math.max(0, 1 - (d / HALF) ** 2))) / i0(beta));
    }
    w.push(row);
  }
  let peak = 0;
  for (let n = HALF; n < x.length - HALF; n++) {
    peak = Math.max(peak, Math.abs(x[n]!));
    for (const row of w) { let s = 0; for (let k = 0; k < 2 * HALF; k++) s += x[n - HALF + 1 + k]! * row[k]!; peak = Math.max(peak, Math.abs(s)); }
  }
  return peak;
}

/** A hot test signal: sines at fs/4 phased for inter-sample overs, near Nyquist, mid, and noise bursts. */
export function hot(frames: number): Float32Array {
  const x = new Float32Array(frames * 2); let s = 12345;
  const rnd = () => { s = (s * 1103515245 + 12345) >>> 0; return s / 2 ** 31 - 1; };
  const g = 4; // +12 dB
  let pl = 0, pr = 0; // noise is two-tap averaged (a null at Nyquist, like real audio): full-band white noise has no well-defined true peak
  for (let i = 0; i < frames; i++) {
    const seg = Math.floor(i / 12000) % 4;
    let l = 0, r = 0;
    if (seg === 0) { l = Math.sin((2 * Math.PI * i) / 4 + Math.PI / 4) * g; r = l; } // fs/4, 45°: samples at 0.707, peak 1
    if (seg === 1) { l = Math.sin((2 * Math.PI * 21000 * i) / SR + 0.3) * g * 0.8 + Math.sin((2 * Math.PI * 997 * i) / SR) * g * 0.5; r = -l; }
    if (seg === 2) { const burst = (i % 2400) < 600 ? 1 : 0.1; const a = rnd(), b = rnd(); l = (a + pl) * g * burst; r = (b + pr) * g * burst; pl = a; pr = b; }
    if (seg === 3) { l = Math.sin((2 * Math.PI * 11025 * i) / SR + 1) * g + Math.sin((2 * Math.PI * 60 * i) / SR) * g; r = Math.sin((2 * Math.PI * 15000 * i) / SR) * g; }
    x[i * 2] = l; x[i * 2 + 1] = r;
  }
  return x;
}
