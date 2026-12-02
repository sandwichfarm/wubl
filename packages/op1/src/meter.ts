/**
 * Output level shared between a module's processor and its surface. Both run in
 * the same napplet frame, so a plain object is enough: render writes, the
 * surface reads. Display-only; it never affects the audio.
 */
export const meter = { level: 0 };

/** Fold one rendered span into the meter: peak hold with a ~300 ms fall. */
export function meterSpan(out: Float32Array, offset: number, frames: number, sampleRate: number): void {
  let peak = 0;
  const end = (offset + frames) * 2;
  for (let i = offset * 2; i < end; i++) { const a = Math.abs(out[i]!); if (a > peak) peak = a; }
  const fall = Math.exp((-frames / sampleRate) / 0.3);
  meter.level = Math.min(1, Math.max(peak, meter.level * fall));
}
