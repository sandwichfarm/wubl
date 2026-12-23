import { describe, expect, it, vi } from 'vitest';
import { THROWS } from '../../../tests/e2e/fixtures/modules.mjs';
import { EXAMPLE_MODULE } from '../src/agent/prompt.ts';
import { analyseModule } from '../src/bench/analyse.ts';
import { compareModules } from '../src/bench/compare.ts';
import { SR, type Opener } from '../src/bench/driver.ts';
import { quantile } from '../src/bench/measure.ts';
import { profileModule } from '../src/bench/profile.ts';
import { describeResponse, testModule } from '../src/bench/suite.ts';
import { openDefinition } from './bench-definition.ts';
import { codeOpener } from './bench-driver.ts';

// A known transfer function, with a delay in stereo frames that carries across render calls.
function gainStage(delay = 0): Opener {
  return openDefinition({
    name: 'GAIN', role: 'effect',
    params: [{ id: 'gain', name: 'GAIN', min: -1, max: 1, default: 1 }],
    pages: [{ name: 'MAIN', params: ['gain'] }],
    create() {
      const ring = new Float32Array(2 * delay);
      let gain = 1, cursor = 0;
      return {
        param(_id, v) { gain = v; },
        render(out, offset, frames, ctx) {
          for (let i = 2 * offset; i < 2 * (offset + frames); i++) {
            const sample = ctx.input![i]!;
            out[i] = gain * (delay ? ring[cursor]! : sample);
            if (delay) { ring[cursor] = sample; cursor = (cursor + 1) % ring.length; }
          }
        },
      };
    },
  });
}

describe('render analysis', () => {
  it('locates an impulse delayed across a block boundary and normalises its spectrum by the input peak', async () => {
    const r = await analyseModule(gainStage(4000), { input: 'impulse', params: { gain: 0.5 }, seconds: 0.2 });
    expect(r).toMatchObject({ latency_frames: 4000, decay_ms: 90, level: { peak_dbfs: -12 } });
    expect(r.response).toMatchObject({ shape: 'flat', db: Array(48).fill(-6), coherence: [] });
    expect([r.response!.hz[0], r.response!.hz.at(-1)]).toEqual([20, 20000]);
    // 10 ms into the input, plus the delay, at 20 frames per column.
    expect(r.curves.wave.max.indexOf(0.25)).toBe((480 + 4000) / 20);
  });

  it.each(['noise', 'sweep'] as const)('measures a coherent half-gain %s without adding latency', async (input) => {
    const r = await analyseModule(gainStage(), { input, seconds: 0.15, params: { gain: 0.5 } });
    expect(r.latency_frames).toBe(0);
    expect(r.response).toMatchObject({ db: Array(48).fill(-6), coherence: Array(48).fill(1), shape: 'flat' });
  });

  it('distinguishes a bin-centred sine from a silent take shorter than a spectrum window', async () => {
    const tone = await analyseModule(gainStage(), { freq: 1500, level_db: 0, seconds: 0.4 });
    expect(tone.pitch).toMatchObject({ hz: 1500, expected_hz: 1500 });
    expect(tone.harmonics!.thd_pct).toBeLessThan(0.01);
    expect(tone.stereo).toEqual({ correlation: 1, width: 0 });
    const quiet = await analyseModule(gainStage(), { input: 'silence', seconds: 0.02 });
    expect(quiet.level).toEqual({ peak_dbfs: -200, rms_dbfs: -200, crest_db: 0 });
    expect(quiet.stereo).toEqual({ correlation: 0, width: 0 });
    expect(quiet.curves.envelope).toEqual([-120, -120, -120, -120]);
    expect(quiet.pitch).toBeUndefined();
  });

  it('measures a pitched note and the release from the requested note-off time', async () => {
    const r = await analyseModule(codeOpener(EXAMPLE_MODULE), { notes: [69], hold_s: 0.5, seconds: 1.5, params: { release: 100 } });
    expect(r.pitch!.hz).toBeCloseTo(440, 0);
    expect(r.envelope!.attack_ms).toBeLessThan(30);
    expect(r.envelope!.release_ms).toBeGreaterThan(50);
    expect(r.envelope!.release_ms).toBeLessThan(200);
  });

  it('distinguishes a high-pass knee from a notch with both ends in the passband', () => {
    const shape = (db: number[]) => describeResponse({ hz: [50, 250, 1000, 4000], db, coherence: [] });
    expect(shape([-12, -3, 0, 0])).toBe('high-pass, −3 dB at 250 Hz');
    expect(shape([0, -12, 0, 0])).toBe('shaped (12 dB of tilt or notch)');
  });

  it('takes a quantile over the selected frames without sorting the source in place', () => {
    const levels = Float64Array.of(0.8, 0.2, 0.4, 0.6);
    expect(quantile(levels, 1)).toBe(0.8);
    expect(quantile(levels, 0.5, (i) => i > 0)).toBe(0.4);
    expect(quantile(levels, 0.5, () => false)).toBe(0);
    expect([...levels]).toEqual([0.8, 0.2, 0.4, 0.6]);
  });
});

describe('matched A/B renders', () => {
  it.each(['sine', 'noise'] as const)('detects opposite polarity on %s even with identical spectra', async (input) => {
    const r = await compareModules(gainStage(), gainStage(), ['dry', 'inverted'], { input, seconds: 0.25, paramsB: { gain: -1 } });
    expect(r.a.lufs).toBeNull();
    expect(r.matched_gain_db).toBe(0);
    expect(r.null_db).toBeCloseTo(9, 0);
    expect(r.tone_db).toContainEqual({ band: 'low', db: 0 });
    expect(r.tone_db.every((band) => band.db === 0)).toBe(true);
    expect(r.verdict).toContain('within 1.5 dB in every band');
  });

  it('matches half-gain on the default stereo beat and preserves its width', async () => {
    const r = await compareModules(gainStage(), gainStage(), ['unity', 'half'], { seconds: 0.6, paramsB: { gain: 0.5 } });
    expect(r.a.lufs).not.toBeNull();
    expect(r.matched_gain_db).toBeCloseTo(6.02, 1);
    expect(r.null_db).toBeLessThan(-40);
    expect(r.a.width).toBeGreaterThan(0);
    expect(r.width_change).toBe(0);
  });

  it('gives both sides a silent lead before a custom chord', async () => {
    const open = codeOpener(EXAMPLE_MODULE);
    const r = await compareModules(open, open, ['A', 'B'], { notes: [60, 64, 67], seconds: 0.5 });
    expect(r.scenario).toBe('notes 60 64 67 held for 0.3 s');
    for (const pcm of [r.audio.a, r.audio.b]) {
      expect(pcm).toHaveLength(2 * 0.6 * SR);
      expect(pcm.subarray(0, 2 * 0.1 * SR).every((v) => v === 0)).toBe(true);
      expect(pcm.subarray(2 * 0.1 * SR).some((v) => Math.abs(v) > 0.01)).toBe(true);
    }
    expect(r.null_db).toBeLessThan(-100);
  });
});

describe('workbench diagnostics', () => {
  it.each([[2, '+1 oct'], [0.25, '-2 oct'], [1.5, 'no clear pitch']] as const)('identifies an A4 played at %s times its pitch', async (ratio, value) => {
    // A sine isolates pitch. The fourth harmonic of a 110 Hz saw would also peak at 440 Hz.
    const code = EXAMPLE_MODULE.replace('midiToHz(v.note), sampleRate, 0', `midiToHz(v.note) * ${ratio}, sampleRate, 3`);
    const r = await testModule(codeOpener(code), { checks: ['tuning'] });
    expect(r.checks).toMatchObject([{ id: 'tuning', status: 'info', value }]);
  });

  it('checks the open filter as well as defaults on a smoothed instrument', async () => {
    const r = await testModule(codeOpener(EXAMPLE_MODULE), { checks: ['silence', 'clicks', 'aliasing'] });
    expect(r.checks.find((c) => c.id === 'silence')!.status).toBe('pass');
    expect(r.checks.find((c) => c.id === 'clicks')!.status).toBe('pass');
    expect(r.aliasing!.map((a) => a.at)).toEqual(['C6', 'C7', 'C6 · CUTOFF at max', 'C7 · CUTOFF at max']);
  });

  it('reports the offending parameter when an otherwise working module throws at its upper bound', async () => {
    const r = await testModule(codeOpener(THROWS), { checks: ['stability'] });
    expect(r.verdict).toBe('fail');
    expect(r.checks).toMatchObject([{ id: 'stability', status: 'fail', detail: expect.stringContaining('stability (depth 4)') }]);
    expect(r.rendered_s).toBeGreaterThan(0);
  });

  it('keeps testing other settings when a driver rejects with an unprintable object', async () => {
    const driver = await gainStage()();
    const render = driver.render;
    const attempts: number[] = [];
    driver.render = async (start, frames, events, input) => {
      for (const event of events) {
        if (event.kind !== 'param' || event.id !== 'gain') continue;
        attempts.push(event.value);
        // A message from a guest can shadow the built-in string conversion method.
        if (event.value === -1) throw { toString: 'broken' };
      }
      return render(start, frames, events, input);
    };
    const report = await testModule(async () => driver, { checks: ['stability'] });
    expect(attempts).toContain(-1);
    expect(attempts.slice(attempts.indexOf(-1) + 1)).toContain(1);
    expect(report.checks).toMatchObject([
      { id: 'stability', status: 'fail', detail: expect.stringContaining('GAIN at min: the module threw') },
    ]);
  });

  it('estimates legacy render cost after subtracting one calibration of message overhead', async () => {
    let clock = 0, probes = 0;
    const d = await gainStage()();
    const open: Opener = async () => ({
      ...d,
      async render(t0, frames, events, input) {
        const { pcm } = await d.render(t0, frames, events, input);
        clock += 0.25;
        if (frames === 64) probes++;
        else clock += 0.125 * frames / 512;
        return { pcm, ms: null };
      },
    });
    const time = vi.spyOn(performance, 'now').mockImplementation(() => clock);
    try {
      const p = await profileModule(open, { reps: 3, warmup: 0 });
      expect(probes).toBe(40);
      expect(p.measured_in_module).toBe(false);
      expect(p.method.overhead_ms_per_call).toBe(0.25);
      // The tail receives half the total time (3 of 6 calls), spread over 48,000 − 3 × 8,192 frames.
      expect(p.rows.map((r) => r.ms_per_block)).toEqual([0.125, 0.125, 0.128]);
      expect(p.rows[1]).toMatchObject({ runs: 3, ci95: [0.125, 0.125] });
      expect(p.findings.join(' ')).toContain('round trips less the measured messaging overhead');
    } finally { time.mockRestore(); }
  });
});
