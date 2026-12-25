import type { Zone } from '@wubl/protocol';

/** Non-numeric input must fail validation even if a typed array would coerce it. */
export function sampleNumber(value: unknown, fallback = NaN): number {
  if (value === undefined) return fallback;
  return typeof value === 'number' ? value : NaN;
}

/** Resolve the original content address and the browser's exact dB conversion. */
export function sampleZone(fields: Float64Array, sample: string, db: number, reverse?: boolean): Zone {
  return {
    sample, start: fields[1]!, frames: fields[2]!, semis: fields[3]!,
    gain: Math.pow(10, db / 20), ...(reverse ? { reverse: true } : {}),
  };
}
