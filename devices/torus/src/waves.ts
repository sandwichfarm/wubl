import { VOICE_PROFILES } from './instrument/audio.ts';
import { INSTRUMENTS } from './instrument/types.ts';

export const TABLE = 2048;
// A keyboard/clip note has no moving body. Use the same normalized sine
// partials, double oscillators, register and attack as the stage's voices.
export const waves = INSTRUMENTS.map((id) => {
  const data = new Float32Array(TABLE + 1);
  const { partials } = VOICE_PROFILES[id];
  let peak = 0;
  for (let i = 0; i < TABLE; i++) {
    let v = 0;
    for (let h = 1; h < partials.length; h++) v += partials[h]! * Math.sin(2 * Math.PI * h * i / TABLE);
    data[i] = v;
    peak = Math.max(peak, Math.abs(v));
  }
  for (let i = 0; i < TABLE; i++) data[i] = data[i]! / peak;
  return data;
});

export function sample(table: Float32Array, phase: number): number {
  const i = phase | 0;
  return table[i]! + (table[i + 1]! - table[i]!) * (phase - i);
}
