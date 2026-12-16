// profile_module: where a module's render time goes, measured so the numbers can be trusted. Each scenario renders a
// second of audio in 8192-frame calls (the protocol's largest) and is reported in ms per 512-frame block (the studio's
// block) against the 1.5 ms per-module budget.
//
// Timing a module is noisy: the first runs pay for compiling (JIT), the machine is doing other things, and timers are
// coarse. So: every scenario is run once and thrown away first (warm-up); then `reps` rounds run every scenario in a
// rotated order (so drift over time spreads evenly); each row reports the median, the 10th and 90th percentiles and a
// 95 % confidence interval of the median (bootstrap). When the module does not report its own render time, the
// messaging round trip is measured on tiny calls and taken out. Voice cost comes from 1, 2, 4, 8 and 16 notes held
// around the same pitch (so pitch does not pass for voice count), fitted over every run; it is reported only when
// its interval excludes zero, and a cost that stops rising is called out (a voice cap, or stealing).

import type { DeviceEvent, Hello } from '@wubl/protocol';
import { noise, play, SR, type Driver, type Opener } from './driver.ts';
import { r1, r3 } from './measure.ts';

export const BUDGET_MS = 1.5;
const BLOCK_MS = (512 / SR) * 1000;
const NOTE_COUNTS = [1, 2, 4, 8, 16] as const;

export interface Stats {
  readonly median: number;
  readonly p10: number;
  readonly p90: number;
  /** 95 % interval of the median (bootstrap). */
  readonly ci95: readonly [number, number];
  readonly n: number;
}

export interface ProfileRow {
  readonly scenario: string;
  /** The median over runs. */
  readonly ms_per_block: number;
  readonly budget_pct: number;
  readonly p10: number;
  readonly p90: number;
  readonly ci95: readonly [number, number];
  readonly runs: number;
}
export interface Profile {
  readonly module: string;
  readonly role: 'instrument' | 'effect';
  /** False when the module's runtime does not report render time: rows are round trips less the measured messaging overhead. */
  readonly measured_in_module: boolean;
  readonly rows: readonly ProfileRow[];
  /** Instruments: extra ms per block for each held voice, when it is measurably above zero. */
  readonly per_voice_ms?: number;
  /** The fitted slope with its interval, always (instruments), so "no measurable per-voice cost" can be told from "not measured". */
  readonly per_voice?: { readonly ms: number; readonly ci95: readonly [number, number]; readonly significant: boolean; readonly plateau_after?: number };
  /** Params whose extremes change the cost by more than 15 % (and beyond the noise), largest first. */
  readonly params: readonly { readonly param: string; readonly at: 'min' | 'max'; readonly ms_per_block: number; readonly change_pct: number }[];
  readonly findings: readonly string[];
  readonly method: { readonly warmup_runs: number; readonly reps: number; readonly order: 'rotated'; readonly overhead_ms_per_call?: number };
  readonly took_ms: number;
}

const ON = (t: number, note: number): DeviceEvent => ({ t, kind: 'on', note, vel: 0.8 });

// ---------------------------------------------------------------- statistics

export function quantile(sorted: readonly number[], q: number): number {
  if (!sorted.length) return 0;
  const i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (i - lo);
}

/** Median, p10, p90 and a bootstrap 95 % interval of the median (seeded: the same samples give the same interval). */
export function stats(xs: readonly number[]): Stats {
  const s = [...xs].sort((a, b) => a - b);
  const median = quantile(s, 0.5);
  if (s.length < 3) return { median, p10: s[0] ?? 0, p90: s.at(-1) ?? 0, ci95: [s[0] ?? 0, s.at(-1) ?? 0], n: s.length };
  let seed = 0x9e3779b9;
  const rnd = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0; return seed / 4294967296; };
  const meds: number[] = [];
  for (let b = 0; b < 400; b++) {
    const r = Array.from({ length: s.length }, () => s[Math.floor(rnd() * s.length)]!).sort((a, c) => a - c);
    meds.push(quantile(r, 0.5));
  }
  meds.sort((a, b) => a - b);
  return { median, p10: quantile(s, 0.1), p90: quantile(s, 0.9), ci95: [quantile(meds, 0.025), quantile(meds, 0.975)], n: s.length };
}

/** Least-squares slope of y on x with a 95 % interval (normal approximation; t would be wider for few points). */
export function slope(points: readonly (readonly [number, number])[]): { b: number; ci95: [number, number] } {
  const n = points.length;
  if (n < 3) return { b: 0, ci95: [0, 0] };
  const mx = points.reduce((a, p) => a + p[0], 0) / n, my = points.reduce((a, p) => a + p[1], 0) / n;
  let sxx = 0, sxy = 0;
  for (const [x, y] of points) { sxx += (x - mx) ** 2; sxy += (x - mx) * (y - my); }
  if (sxx === 0) return { b: 0, ci95: [0, 0] };
  const b = sxy / sxx, a = my - b * mx;
  const sse = points.reduce((acc, [x, y]) => acc + (y - a - b * x) ** 2, 0);
  const se = Math.sqrt(sse / Math.max(1, n - 2) / sxx);
  const t = n > 30 ? 1.96 : n > 10 ? 2.2 : 2.6;
  return { b, ci95: [b - t * se, b + t * se] };
}

/** Whether two rows' intervals overlap (their difference is not measurable). */
export const overlaps = (a: Pick<Stats, 'ci95'>, b: Pick<Stats, 'ci95'>): boolean => a.ci95[0] <= b.ci95[1] && b.ci95[0] <= a.ci95[1];

// ---------------------------------------------------------------- measuring

interface Scenario { readonly name: string; readonly events: readonly DeviceEvent[]; readonly params?: Record<string, number>; readonly input?: Float32Array; readonly from?: number }

/** One run of one scenario: ms per 512-frame block, in-module when the module reports it, else round trip less overhead. */
async function once(d: Driver, frames: number, sc: Scenario, base: Record<string, number>, overhead: () => Promise<number>): Promise<{ ms: number; inModule: boolean }> {
  const t0 = performance.now();
  const r = await play(d, { frames, events: sc.events, params: { ...base, ...sc.params }, block: 8192, ...(sc.input ? { input: sc.input } : {}) });
  const wall = performance.now() - t0;
  const from = sc.from ?? 0;
  const counted = r.ms.filter((_, j) => j * 8192 >= from);
  const known = counted.every((m) => m !== null);
  let total: number;
  if (known) total = counted.reduce<number>((a, b) => a + (b as number), 0);
  else {
    const share = counted.length / Math.max(1, r.ms.length);
    total = Math.max(0, wall * share - (await overhead()) * counted.length);
  }
  return { ms: total / ((frames - from) / 512), inModule: known };
}

/** Messaging cost of one render call, from tiny calls (64 frames) where the module's own work is negligible. */
async function messaging(d: Driver): Promise<number> {
  const xs: number[] = [];
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    await play(d, { frames: 64 * 8, block: 64 });
    xs.push((performance.now() - t0) / 8);
  }
  return stats(xs).median;
}

export async function profileModule(open: Opener, opts: { params?: Readonly<Record<string, number>>; reps?: number; warmup?: number } = {}): Promise<Profile> {
  const t0 = performance.now();
  const d = await open();
  try {
    const h: Hello = d.hello, reps = Math.max(1, opts.reps ?? 5), warmup = Math.max(0, opts.warmup ?? 1), base = { ...opts.params };
    const len = SR;
    let inModule = true;
    let overheadMs: number | undefined;
    const overhead = async () => (overheadMs ??= await messaging(d));
    const drum = h.role === 'instrument' && !!h.voices?.length;
    // n notes held around middle C (a semitone cluster centred on 60), so every count sits at about the same pitch.
    const chord = (n: number) => Array.from({ length: n }, (_, i) => ON(0, drum ? 36 + (i % h.voices!.length) : 60 - Math.floor(n / 2) + i));
    const scenarios: Scenario[] = [];
    if (h.role === 'instrument') {
      scenarios.push({ name: 'idle (no notes)', events: [] });
      for (const n of NOTE_COUNTS) scenarios.push({ name: `${n} note${n > 1 ? 's' : ''} held`, events: chord(n) });
      // Released at 0.1 s; time the last 0.5 s, when a release should be over.
      scenarios.push({ name: '0.5 s after release', events: [...chord(4), ...chord(4).map((e) => ({ t: S01, kind: 'off' as const, note: (e as { note: number }).note }))], from: 8192 * 3 });
    } else {
      scenarios.push({ name: 'silent input', events: [] });
      scenarios.push({ name: 'noise in', events: [], input: noise(len, 0.5) });
      scenarios.push({ name: 'silence after loud input', events: [], input: noise(len, 0.5, 0, 8192), from: 8192 * 3 });
    }
    const samples = new Map<string, number[]>(scenarios.map((s) => [s.name, []]));
    const run = async (sc: Scenario) => { const c = await once(d, len, sc, base, overhead); if (!c.inModule) inModule = false; return c.ms; };
    for (let w = 0; w < warmup; w++) for (const sc of scenarios) await run(sc);
    for (let r = 0; r < reps; r++) {
      const k = r % scenarios.length;
      for (const sc of [...scenarios.slice(k), ...scenarios.slice(0, k)]) samples.get(sc.name)!.push(await run(sc));
    }
    const st = new Map(scenarios.map((s) => [s.name, stats(samples.get(s.name)!)]));
    const rows: ProfileRow[] = scenarios.map((s) => {
      const x = st.get(s.name)!;
      return { scenario: s.name, ms_per_block: r3(x.median), budget_pct: r1((x.median / BUDGET_MS) * 100), p10: r3(x.p10), p90: r3(x.p90), ci95: [r3(x.ci95[0]), r3(x.ci95[1])], runs: x.n };
    });
    const findings: string[] = [];
    const med = (name: string) => st.get(name)!.median;
    let perVoice: Profile['per_voice'];
    let loaded: Scenario;
    if (h.role === 'instrument') {
      const name = (n: number) => `${n} note${n > 1 ? 's' : ''} held`;
      // Fit over every run, below a plateau if there is one.
      const top = NOTE_COUNTS.at(-1)!, prev = NOTE_COUNTS.at(-2)!;
      const plateau = st.get(name(top))!.median <= st.get(name(prev))!.ci95[1] && st.get(name(prev))!.median > st.get(name(1))!.ci95[1] ? prev : undefined;
      const counts = NOTE_COUNTS.filter((n) => plateau === undefined || n <= plateau);
      const fit = slope(counts.flatMap((n) => samples.get(name(n))!.map((y) => [n, y] as [number, number])));
      const significant = fit.ci95[0] > 0;
      perVoice = { ms: r3(fit.b), ci95: [r3(fit.ci95[0]), r3(fit.ci95[1])], significant, ...(plateau ? { plateau_after: plateau } : {}) };
      const one = st.get(name(1))!, many = st.get(name(top))!;
      if (!significant) findings.push(`the cost does not measurably grow with notes held (${perVoice.ms} ms per voice, 95 % interval ${perVoice.ci95[0]}…${perVoice.ci95[1]}): most of the work is per block, not per voice${many.median < one.median ? `; ${top} notes measuring cheaper than 1 is within that noise` : ''}`);
      if (plateau) findings.push(`the cost stops rising after ${plateau} notes: probably a voice limit (later notes steal or are dropped); test_module's polyphony check counts the voices`);
      if (significant && many.median > one.median && !overlaps(one, many) && many.median > BUDGET_MS) findings.push(`${top} notes need ${r3(many.median)} ms per block, over the ${BUDGET_MS} ms budget: cap the voice count or make each voice cheaper (about ${perVoice.ms} ms each)`);
      const idle = st.get('idle (no notes)')!, four = st.get(name(4))!, tail = st.get('0.5 s after release')!;
      if (four.median > 0.001 && idle.median > four.median * 0.5 && idle.ci95[0] > 0.02) findings.push(`idle costs ${r1((idle.median / four.median) * 100)} % of playing 4 notes: skip the voice loop (and filters) when nothing sounds`);
      if (four.median > 0.001 && tail.median > four.median * 0.5 && tail.ci95[0] > 0.02) findings.push(`still ${r1((tail.median / four.median) * 100)} % of the playing cost half a second after release: end voices once their envelope is done, and flush tiny values (|x| < 1e-20 → 0) so state cannot decay into denormals`);
      loaded = scenarios.find((s) => s.name === name(4))!;
    } else {
      const silent = st.get('silent input')!, busy = st.get('noise in')!, tail = st.get('silence after loud input')!;
      if (busy.median > 0.001 && silent.median > busy.median * 0.5 && silent.median > 0.02 && tail.ci95[0] > silent.ci95[1] && tail.median > silent.median * 1.5) findings.push(`silence after a signal costs ${r1((tail.median / Math.max(silent.median, 1e-6)) * 100 - 100)} % more than plain silence: flush feedback state below 1e-20 to zero (denormals)`);
      loaded = scenarios.find((s) => s.name === 'noise in')!;
    }
    // Every param at its min and max under load, a few runs each; kept only when the change is beyond the noise.
    const ref = st.get(loaded.name)!;
    const paramRows: Profile['params'][number][] = [];
    for (const p of h.params) {
      for (const at of ['min', 'max'] as const) {
        const v = p.options ? (at === 'min' ? 0 : p.options.length - 1) : at === 'min' ? p.min : p.max;
        if (v === p.default) continue;
        const xs: number[] = [];
        for (let i = 0; i < Math.max(3, Math.ceil(reps / 2)); i++) xs.push(await run({ ...loaded, params: { [p.id]: v } }));
        const x = stats(xs);
        const change = ref.median > 0 ? ((x.median - ref.median) / ref.median) * 100 : 0;
        if (Math.abs(change) > 15 && Math.abs(x.median - ref.median) > 0.01 && !overlaps(x, ref)) paramRows.push({ param: p.name, at, ms_per_block: r3(x.median), change_pct: r1(change) });
      }
    }
    paramRows.sort((a, b) => Math.abs(b.change_pct) - Math.abs(a.change_pct));
    for (const p of paramRows.slice(0, 2)) if (p.change_pct > 50) findings.push(`${p.param} at ${p.at} costs ${p.change_pct > 0 ? '+' : ''}${p.change_pct} %: look at what that parameter switches on (oversampling, voices, filter order)`);
    const worst = Math.max(...rows.map((r) => r.ms_per_block));
    if (worst > BUDGET_MS) findings.push(`the heaviest case uses ${r1((worst / BLOCK_MS) * 100)} % of a whole audio block (${r1(BLOCK_MS)} ms) on its own`);
    if (!findings.some((f) => /budget|block \(/.test(f)) && worst <= BUDGET_MS) findings.push(`within budget: ${r1((worst / BUDGET_MS) * 100)} % of ${BUDGET_MS} ms in the heaviest case`);
    const wide = rows.filter((r) => r.ms_per_block > 0.005 && r.ci95[1] - r.ci95[0] > r.ms_per_block * 0.5);
    if (wide.length) findings.push(`noisy timing for ${wide.map((r) => r.scenario).join(', ')} (interval wider than half the value): run again with more reps before acting on small differences`);
    if (!inModule) findings.push(`this module does not report its own render time (built before the workbench): rows are round trips less the measured messaging overhead (${r3(overheadMs ?? 0)} ms per call), so they are estimates`);
    return {
      module: h.name, role: h.role, measured_in_module: inModule, rows,
      ...(perVoice ? { per_voice: perVoice, ...(perVoice.significant ? { per_voice_ms: perVoice.ms } : {}) } : {}),
      params: paramRows.slice(0, 8), findings,
      method: { warmup_runs: warmup, reps, order: 'rotated', ...(overheadMs !== undefined ? { overhead_ms_per_call: r3(overheadMs) } : {}) },
      took_ms: Math.round(performance.now() - t0),
    };
  } finally {
    d.close();
  }
}

const S01 = Math.round(SR * 0.1);
