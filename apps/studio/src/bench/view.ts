// What the BENCH pane shows: the module workbench's last result for one module.
import type { Analysis } from './analyse.ts';
import type { Profile } from './profile.ts';
import type { Regression } from './regress.ts';
import type { Report } from './suite.ts';
import type { Comparison } from './compare.ts';

export interface BenchVersion { readonly version: number; readonly module: string; readonly note?: string; readonly at?: number }

export interface BenchView {
  /** The module kind (`sha256:…`, a bundled id, an address) or `draft` for code not installed. */
  readonly kind: string;
  readonly title: string;
  readonly role: 'instrument' | 'effect';
  /** This version's number in its lineage (1 = as first written), null when it has none. */
  readonly version: number | null;
  readonly versions: readonly BenchVersion[];
  readonly at: number;
  /** A run in progress, in words ("testing", "profiling"…). */
  readonly running?: string;
  readonly test?: Report;
  /** The previous test of the version this one was patched from, for before/after. */
  readonly before?: Report;
  readonly profile?: Profile;
  readonly analysis?: Analysis;
  /** An A/B at matched loudness against another module or version (audio left out). */
  readonly compare?: Omit<Comparison, 'audio'> & { readonly regression?: Regression };
  readonly patch?: { readonly from: string; readonly fromVersion: number | null; readonly added: number; readonly removed: number; readonly note?: string; readonly swapped: number };
  readonly error?: string;
}

/** Lines added and removed between two sources (a plain LCS on lines; sources are small). */
export function lineDiff(a: string, b: string): { added: number; removed: number } {
  const x = a.split('\n'), y = b.split('\n');
  if (x.length * y.length > 4_000_000) return { added: y.length, removed: x.length };
  const prev = new Uint32Array(y.length + 1), cur = new Uint32Array(y.length + 1);
  for (let i = 1; i <= x.length; i++) {
    for (let j = 1; j <= y.length; j++) cur[j] = x[i - 1] === y[j - 1] ? prev[j - 1]! + 1 : Math.max(prev[j]!, cur[j - 1]!);
    prev.set(cur);
  }
  const common = prev[y.length]!;
  return { added: y.length - common, removed: x.length - common };
}
