const SR = 48000;

/** RT60 from Schroeder backward integration: T20 (−5 to −25 dB) and T30 (−5 to −35 dB), each extrapolated to 60 dB. */
export function rt60(y: Float64Array): { t20: number; t30: number } {
  const edc = new Float64Array(y.length); let acc = 0;
  for (let i = y.length - 1; i >= 0; i--) { acc += y[i]! * y[i]!; edc[i] = acc; }
  const db = (i: number) => 10 * Math.log10(edc[i]! / edc[0]!);
  const fit = (lo: number, hi: number) => {
    // Least-squares slope (dB/s) over the samples between lo and hi dB.
    let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let i = 0; i < y.length; i++) { const d = db(i); if (d <= lo && d >= hi) { const t = i / SR; n++; sx += t; sy += d; sxx += t * t; sxy += t * d; } }
    const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    return -60 / slope;
  };
  return { t20: fit(-5, -25), t30: fit(-5, -35) };
}
