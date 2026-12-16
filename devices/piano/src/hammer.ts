/**
 * The hammer: a felt mass thrown at the string. Felt stiffens as it compresses (force = K·cᵖ, p ≈ 2–3.5),
 * and the string gives way under it (it carries the force off as waves, an impedance). Simulated once
 * per blow, this yields the force pulse that excites the strings. A hard blow compresses the felt into
 * its stiff range, so its pulse is shorter and more peaked and the tone opens up; a soft blow stays on
 * the soft part of the curve: long, round, dark. Not a filter on a fixed click, but what the felt does.
 */

export interface Pulse { readonly f: Float64Array; readonly n: number; readonly t: number }

const DT = 0.002;
const scratch = new Float64Array(20000);

/** Force against time for impact speed `v`, felt exponent `p`, string admittance `z` (dimensionless units). The pulse lives in a shared buffer until the next call. */
export function hammerPulse(v: number, p: number, z: number): Pulse {
  let yh = 0; let vh = v; let ys = 0; let n = 0; let started = false;
  for (let i = 0; i < scratch.length; i++) {
    const c = yh - ys;
    const F = c > 0 ? Math.pow(c, p) : 0;
    if (F > 0) started = true;
    else if (started) break;
    scratch[n++] = F;
    vh -= F * DT;
    yh += vh * DT;
    ys += F * z * DT;
  }
  return { f: scratch.subarray(0, n), n, t: n * DT };
}

const refCache = new Map<string, number>();
/**
 * Contact duration of a reference blow (v = 0.5) for this felt, to scale the table's mf contact time.
 * Computed from the rounded felt it is cached under, so the answer never depends on which blow asked
 * first. It overwrites the pulse `hammerPulse` returned last (they share a buffer): call it first.
 */
export function refDuration(p: number, z: number): number {
  const pq = Math.round(p * 1000) / 1000; const zq = Math.round(z * 1000) / 1000;
  const k = `${pq}:${zq}`;
  let d = refCache.get(k);
  if (d === undefined) { d = hammerPulse(0.5, pq, zq).t; if (refCache.size > 512) refCache.clear(); refCache.set(k, d); }
  return d;
}

/** Resample a pulse to `len` samples (linear), normalised to unit area. */
export function resample(pl: Pulse, len: number, into: Float64Array): void {
  let area = 0;
  for (let i = 0; i < len; i++) {
    const x = ((i + 0.5) / len) * pl.n - 0.5;
    const i0 = Math.max(0, Math.floor(x)); const fr = Math.max(0, x - i0);
    const a = pl.f[Math.min(pl.n - 1, i0)]!; const b = pl.f[Math.min(pl.n - 1, i0 + 1)]!;
    const y = a + (b - a) * fr;
    into[i] = y; area += y;
  }
  if (area > 0) for (let i = 0; i < len; i++) into[i] = into[i]! / area;
}
