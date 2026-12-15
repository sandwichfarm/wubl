// profile_module: where a module's render time goes. Each scenario renders a second of audio in 8192-frame calls
// (the protocol's largest), best of a few runs, and reports ms per 512-frame block (the studio's block), the share
// of the 1.5 ms per-module budget, the cost of each extra voice and of each parameter's extremes, and whether the
// module keeps working when it is silent.

import type { DeviceEvent, Hello } from '@wubl/protocol';
import { noise, play, SR, type Driver, type Opener } from './driver.ts';
import { r1, r3 } from './measure.ts';

export const BUDGET_MS = 1.5;
const BLOCK_MS = (512 / SR) * 1000;

export interface ProfileRow { readonly scenario: string; readonly ms_per_block: number; readonly budget_pct: number }
export interface Profile {
  readonly module: string;
  readonly role: 'instrument' | 'effect';
  /** False when the module's runtime does not report render time: rows then hold round-trip time, an upper bound. */
  readonly measured_in_module: boolean;
  readonly rows: readonly ProfileRow[];
  /** Instruments: extra ms per block for each held voice (slope from 1 to 16 notes). */
  readonly per_voice_ms?: number;
  /** Params whose extremes change the cost by more than 15 % (and 0.01 ms), largest first. */
  readonly params: readonly { readonly param: string; readonly at: 'min' | 'max'; readonly ms_per_block: number; readonly change_pct: number }[];
  readonly findings: readonly string[];
  readonly took_ms: number;
}

const ON = (t: number, note: number): DeviceEvent => ({ t, kind: 'on', note, vel: 0.8 });

async function cost(d: Driver, h: Hello, reps: number, frames: number, events: readonly DeviceEvent[], params: Record<string, number> = {}, input?: Float32Array, from = 0): Promise<{ ms: number; inModule: boolean }> {
  let best = Infinity, inModule = true;
  for (let i = 0; i < reps; i++) {
    const t0 = performance.now();
    const r = await play(d, { frames, events, params, block: 8192, ...(input ? { input } : {}) });
    const wall = performance.now() - t0;
    // Only calls that start at or after `from` count (to time a tail on its own).
    const counted = r.ms.filter((_, j) => j * 8192 >= from);
    const known = counted.every((m) => m !== null);
    if (!known) inModule = false;
    const total = known ? counted.reduce<number>((a, b) => a + (b as number), 0) : wall * (counted.length / Math.max(1, r.ms.length));
    best = Math.min(best, total / ((frames - from) / 512));
  }
  void h;
  return { ms: best, inModule };
}

export async function profileModule(open: Opener, opts: { params?: Readonly<Record<string, number>>; reps?: number } = {}): Promise<Profile> {
  const t0 = performance.now();
  const d = await open();
  try {
    const h = d.hello, reps = opts.reps ?? 3, base = { ...opts.params };
    const len = SR, rows: ProfileRow[] = [], findings: string[] = [];
    let inModule = true;
    const row = (scenario: string, ms: number) => { rows.push({ scenario, ms_per_block: r3(ms), budget_pct: r1((ms / BUDGET_MS) * 100) }); return ms; };
    const run = async (name: string, events: readonly DeviceEvent[], params: Record<string, number> = {}, input?: Float32Array, from = 0) => {
      const c = await cost(d, h, reps, len, events, { ...base, ...params }, input, from);
      if (!c.inModule) inModule = false;
      return row(name, c.ms);
    };
    let perVoice: number | undefined;
    let loaded: { events: readonly DeviceEvent[]; input?: Float32Array };
    if (h.role === 'instrument') {
      const drum = !!h.voices?.length;
      const chord = (n: number) => Array.from({ length: n }, (_, i) => ON(0, drum ? 36 + (i % h.voices!.length) : 36 + i * 3));
      const idle = await run('idle (no notes)', []);
      const one = await run('1 note held', chord(1));
      const four = await run('4 notes held', chord(4));
      const sixteen = await run('16 notes held', chord(16));
      perVoice = r3(Math.max(0, (sixteen - one) / 15));
      // Released at 0.1 s; time the last 0.5 s, when a release should be over.
      const tail = await run('0.5 s after release', [...chord(4), ...chord(4).map((e) => ({ t: S01, kind: 'off' as const, note: (e as { note: number }).note }))], {}, undefined, 8192 * 3);
      loaded = { events: chord(4) };
      if (four > 0.001 && idle > four * 0.5 && idle > 0.02) findings.push(`idle costs ${r1((idle / four) * 100)} % of playing 4 notes: skip the voice loop (and filters) when nothing sounds`);
      if (four > 0.001 && tail > four * 0.5 && tail > 0.02) findings.push(`still ${r1((tail / four) * 100)} % of the playing cost half a second after release: end voices once their envelope is done, and flush tiny values (|x| < 1e-20 → 0) so state cannot decay into denormals`);
      if (sixteen > BUDGET_MS) findings.push(`16 notes need ${r3(sixteen)} ms per block, over the ${BUDGET_MS} ms budget: cap the voice count or make each voice cheaper (about ${perVoice} ms each)`);
    } else {
      const silent = await run('silent input', []);
      const nz = noise(len, 0.5);
      const busy = await run('noise in', [], {}, nz);
      const after = noise(len, 0.5, 0, 8192);
      const tail = await run('silence after loud input', [], {}, after, 8192 * 3);
      loaded = { events: [], input: nz };
      if (busy > 0.001 && silent > busy * 0.5 && silent > 0.02 && tail > silent * 1.5) findings.push(`silence after a signal costs ${r1((tail / Math.max(silent, 1e-6)) * 100 - 100)} % more than plain silence: flush feedback state below 1e-20 to zero (denormals)`);
    }
    // Every param at its min and max under load.
    const ref = rows.find((r) => r.scenario === (h.role === 'instrument' ? '4 notes held' : 'noise in'))!.ms_per_block;
    const paramRows: Profile['params'][number][] = [];
    for (const p of h.params) {
      for (const at of ['min', 'max'] as const) {
        const v = p.options ? (at === 'min' ? 0 : p.options.length - 1) : at === 'min' ? p.min : p.max;
        if (v === p.default) continue;
        const c = await cost(d, h, Math.max(1, reps - 1), len, loaded.events, { ...base, [p.id]: v }, loaded.input);
        const change = ref > 0 ? ((c.ms - ref) / ref) * 100 : 0;
        if (Math.abs(change) > 15 && Math.abs(c.ms - ref) > 0.01) paramRows.push({ param: p.name, at, ms_per_block: r3(c.ms), change_pct: r1(change) });
      }
    }
    paramRows.sort((a, b) => Math.abs(b.change_pct) - Math.abs(a.change_pct));
    for (const p of paramRows.slice(0, 2)) if (p.change_pct > 50) findings.push(`${p.param} at ${p.at} costs ${p.change_pct > 0 ? '+' : ''}${p.change_pct} %: look at what that parameter switches on (oversampling, voices, filter order)`);
    const worst = Math.max(...rows.map((r) => r.ms_per_block));
    if (worst > BUDGET_MS) findings.push(`the heaviest case uses ${r1((worst / BLOCK_MS) * 100)} % of a whole audio block (${r1(BLOCK_MS)} ms) on its own`);
    if (!findings.length) findings.push(`within budget: ${r1((worst / BUDGET_MS) * 100)} % of ${BUDGET_MS} ms in the heaviest case`);
    if (!inModule) findings.push('this module does not report its own render time (built before the workbench): the numbers include messaging and are an upper bound');
    return { module: h.name, role: h.role, measured_in_module: inModule, rows, ...(perVoice !== undefined ? { per_voice_ms: perVoice } : {}), params: paramRows.slice(0, 8), findings, took_ms: Math.round(performance.now() - t0) };
  } finally {
    d.close();
  }
}

const S01 = Math.round(SR * 0.1);
