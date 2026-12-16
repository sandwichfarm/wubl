// Regression between module revisions: did a change keep what should not change? compare_modules gives the matched
// A/B (loudness offset, tone by band, crest, width, null test); this adds the envelope (attack and release of one
// note) and the CPU cost, and checks each aspect against a tolerance. Defaults are deliberately tight-but-audible:
// 1 dB of perceived loudness, 1.5 dB in any band, 1 dB of crest, 0.05 width, 20 % on attack and release, 25 % CPU.

import type { Comparison } from './compare.ts';

export interface Tolerances {
  /** Perceived loudness (LUFS) difference before matching, dB. */
  readonly loudness_db: number;
  /** Largest band difference after matching, dB. */
  readonly tone_db: number;
  readonly crest_db: number;
  readonly width: number;
  /** Attack / release change, % of A's. */
  readonly envelope_pct: number;
  /** CPU change, % of A's (only when both are measurable beyond noise). */
  readonly cpu_pct: number;
}
export const DEFAULT_TOLERANCES: Tolerances = { loudness_db: 1, tone_db: 1.5, crest_db: 1, width: 0.05, envelope_pct: 20, cpu_pct: 25 };

export interface RegressionCheck { readonly aspect: string; readonly a: string; readonly b: string; readonly change: string; readonly tolerance: string; readonly kept: boolean | null }
export interface Regression { readonly checks: readonly RegressionCheck[]; readonly kept: boolean; readonly summary: string }

export interface Envelope { readonly attack_ms: number | null; readonly release_ms: number | null }
export interface Cpu { readonly ms: number; readonly ci95: readonly [number, number] }

const r1 = (x: number) => Math.round(x * 10) / 10;
const pct = (a: number, b: number) => (a === 0 ? (b === 0 ? 0 : Infinity) : ((b - a) / Math.abs(a)) * 100);

export function regression(c: Pick<Comparison, 'matched_gain_db' | 'tone_db' | 'crest_change_db' | 'width_change' | 'null_db'>, env: { a: Envelope; b: Envelope } | null, cpu: { a: Cpu; b: Cpu } | null, tol: Partial<Tolerances> = {}): Regression {
  const t = { ...DEFAULT_TOLERANCES, ...tol };
  const checks: RegressionCheck[] = [];
  // matched_gain_db is the gain put on B to match A: B was that much quieter (positive) or louder (negative).
  const loud = -c.matched_gain_db;
  checks.push({ aspect: 'perceived loudness', a: 'A', b: `${loud > 0 ? '+' : ''}${r1(loud)} dB`, change: `${loud > 0 ? '+' : ''}${r1(loud)} dB`, tolerance: `±${t.loudness_db} dB`, kept: Math.abs(loud) <= t.loudness_db });
  const worst = [...c.tone_db].sort((x, y) => Math.abs(y.db) - Math.abs(x.db))[0];
  checks.push({ aspect: 'timbre (tone by band, matched)', a: 'A', b: worst ? `${worst.band} ${worst.db > 0 ? '+' : ''}${worst.db} dB` : 'n/a', change: worst ? `${Math.abs(worst.db)} dB at most` : 'n/a', tolerance: `±${t.tone_db} dB per band`, kept: c.null_db < -40 ? true : worst ? Math.abs(worst.db) <= t.tone_db : null });
  checks.push({ aspect: 'dynamics (crest)', a: 'A', b: `${c.crest_change_db > 0 ? '+' : ''}${c.crest_change_db} dB`, change: `${c.crest_change_db} dB`, tolerance: `±${t.crest_db} dB`, kept: Math.abs(c.crest_change_db) <= t.crest_db });
  checks.push({ aspect: 'stereo width', a: 'A', b: `${c.width_change > 0 ? '+' : ''}${c.width_change}`, change: `${c.width_change}`, tolerance: `±${t.width}`, kept: Math.abs(c.width_change) <= t.width });
  if (env) for (const k of ['attack_ms', 'release_ms'] as const) {
    const a = env.a[k], b = env.b[k];
    const p = a !== null && b !== null ? pct(a, b) : null;
    // Below 2 ms an attack is "instant" either way: compare in ms there, not percent.
    const kept = a === null || b === null ? (a === b ? true : null) : Math.max(a, b) < 2 ? Math.abs(b - a) < 1 : Math.abs(p!) <= t.envelope_pct;
    checks.push({ aspect: k === 'attack_ms' ? 'envelope attack' : 'envelope release', a: a === null ? 'n/a' : `${a} ms`, b: b === null ? 'n/a' : `${b} ms`, change: p === null ? 'n/a' : `${p > 0 ? '+' : ''}${r1(p)} %`, tolerance: `±${t.envelope_pct} %`, kept });
  }
  if (cpu) {
    const p = pct(cpu.a.ms, cpu.b.ms);
    const overlap = cpu.a.ci95[0] <= cpu.b.ci95[1] && cpu.b.ci95[0] <= cpu.a.ci95[1];
    checks.push({ aspect: 'CPU (ms per block)', a: `${cpu.a.ms}`, b: `${cpu.b.ms}`, change: overlap ? 'within noise' : `${p > 0 ? '+' : ''}${r1(p)} %`, tolerance: `+${t.cpu_pct} %`, kept: overlap || p <= t.cpu_pct });
  }
  const broke = checks.filter((x) => x.kept === false);
  return { checks, kept: broke.length === 0, summary: broke.length ? `B changes ${broke.map((x) => `${x.aspect} (${x.change}, tolerance ${x.tolerance})`).join('; ')}` : `B keeps everything checked within tolerance${c.null_db < -40 ? ' (it nulls against A)' : ''}` };
}
