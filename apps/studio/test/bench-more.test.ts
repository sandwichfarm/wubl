// Polyphony, A/B at matched loudness, and the DSP SDK used from a written module.
import { describe, expect, it } from 'vitest';
import { testModule } from '../src/bench/suite.ts';
import { compareModules } from '../src/bench/compare.ts';
import { EXAMPLE_MODULE } from '../src/agent/prompt.ts';
import * as F from '../../../tests/e2e/fixtures/modules.mjs';
import { codeOpener } from './bench-driver.ts';

/** Three voices that ignore new notes once all are busy: the newest notes are the ones lost. */
const KEEPOLD = EXAMPLE_MODULE
  .replace("name: 'SOFTSAW'", "name: 'KEEPOLD'")
  .replace('Array.from({ length: 6 }', 'Array.from({ length: 3 }')
  .replace('noteOn(note, vel) { const v = voices.take(note);', 'noteOn(note, vel) { if (voices.voices.every((x) => x.active())) return; const v = voices.take(note);');

/** A tanh drive run 4× oversampled with the SDK's Oversampler, its dry path delayed to match. */
const CLEANCLIP = `const { runDevice, Oversampler, Smoother } = wubl;
runDevice({
  name: 'CLEANCLIP', role: 'effect',
  params: [{ id: 'drive', name: 'DRIVE', min: 1, max: 8, default: 3 }, { id: 'mix', name: 'MIX', min: 0, max: 1, default: 1 }],
  pages: [{ name: 'MAIN', params: ['drive', 'mix'] }],
  create({ sampleRate }) {
    const os = [new Oversampler(4), new Oversampler(4)];
    const drive = new Smoother(3, 20, sampleRate), mix = new Smoother(1, 20, sampleRate);
    let d = 3;
    const clip = (v) => Math.tanh(v * d) / Math.sqrt(d);
    // The dry path is delayed by the oversampler's latency, so MIX blends aligned signals.
    const lat = os[0].latency, dl = [new Float32Array(lat + 1), new Float32Array(lat + 1)]; let w = 0;
    return {
      param(id, v) { if (id === 'drive') drive.target = v; else mix.target = v; },
      panic() { for (const o of os) o.reset(); for (const b of dl) b.fill(0); },
      render(out, off, n, ctx) {
        const x = ctx.input;
        for (let i = 0; i < n; i++) {
          d = drive.next(); const m = mix.next();
          for (let c = 0; c < 2; c++) {
            const j = (off + i) * 2 + c, v = x ? x[j] : 0;
            const wet = os[c].process(v, clip);
            dl[c][w] = v; const dry = dl[c][(w + 1) % (lat + 1)];
            out[j] = mix.target === 0 && m < 1e-4 ? v : dry + m * (wet - dry);
          }
          w = (w + 1) % (lat + 1);
        }
      },
    };
  },
});`;

describe('polyphony', () => {
  it('counts the example module\'s six voices, stolen oldest first', async () => {
    const r = await testModule(codeOpener(EXAMPLE_MODULE), { checks: ['polyphony'] });
    const c = r.checks.find((x) => x.id === 'polyphony')!;
    expect(c.status).toBe('pass');
    expect(c.value).toBe('6 voices');
    expect(c.detail).toMatch(/oldest first/);
  }, 60_000);

  it('warns when new notes are dropped instead of stealing a voice', async () => {
    const r = await testModule(codeOpener(KEEPOLD), { checks: ['polyphony'] });
    const c = r.checks.find((x) => x.id === 'polyphony')!;
    expect(c.status).toBe('warn');
    expect(c.detail).toMatch(/newer notes were lost/);
  }, 60_000);
});

describe('compare_modules', () => {
  it('takes out a pure level difference and then finds nothing', async () => {
    const half = EXAMPLE_MODULE.replace('const y = filter.lp * level.next();', 'const y = filter.lp * level.next() * 0.5;');
    const c = await compareModules(codeOpener(EXAMPLE_MODULE), codeOpener(half), ['A', 'B'], {});
    expect(c.matched_gain_db).toBeCloseTo(6.02, 1);
    expect(c.null_db).toBeLessThan(-40);
    expect(c.verdict).toMatch(/quieter; matched, the two are practically identical/);
  }, 60_000);

  it('hears a darker filter as less top, at matched loudness', async () => {
    const c = await compareModules(codeOpener(EXAMPLE_MODULE), codeOpener(EXAMPLE_MODULE), ['open', 'dark'], { paramsB: { cutoff: 400 } });
    const high = c.tone_db.find((t) => t.band === 'high-mid')!;
    expect(high.db).toBeLessThan(-10);
    expect(c.null_db).toBeGreaterThan(-20);
    expect(c.verdict).toMatch(/dark is .*dB in the/);
  }, 60_000);

  it('refuses to compare an instrument with an effect', async () => {
    await expect(compareModules(codeOpener(EXAMPLE_MODULE), codeOpener(F.SOFTLP), ['a', 'b'])).rejects.toThrow(/like with like/);
  }, 60_000);
});

describe('the SDK in a written module', () => {
  it('a drive oversampled 4× does not fail the aliasing check that a plain hard clipper fails, by 10 dB or more', async () => {
    const plain = await testModule(codeOpener(F.HARDCLIP), { checks: ['aliasing'] });
    const clean = await testModule(codeOpener(CLEANCLIP), { checks: ['aliasing', 'dry', 'stability'] });
    expect(plain.checks.find((c) => c.id === 'aliasing')!.status).toBe('fail');
    expect(clean.verdict, JSON.stringify(clean.checks)).not.toBe('fail');
    expect(clean.checks.find((c) => c.id === 'aliasing')!.status).not.toBe('fail');
    const worst = (r: typeof plain) => Math.max(...r.aliasing!.map((a) => a.db));
    expect(worst(clean)).toBeLessThan(worst(plain) - 10);
  }, 60_000);
});
