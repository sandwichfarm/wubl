// The module workbench's checks, calibrated on modules with one known flaw each: every flaw is caught by its own
// check, and clean modules (the agent's example, a smoothed low-pass, FUZZSAW once patched) pass everything.
import { describe, expect, it } from 'vitest';
import { testModule, type Report } from '../src/bench/suite.ts';
import { profileModule } from '../src/bench/profile.ts';
import { analyseModule } from '../src/bench/analyse.ts';
import { lineDiff } from '../src/bench/view.ts';
import { moduleSource, wrapModule } from '../src/module-source.ts';

const moduleHtml = (name: string, code: string) => wrapModule(name, code, 'var wubl = {};');
import { EXAMPLE_MODULE } from '../src/agent/prompt.ts';
import * as F from '../../../tests/e2e/fixtures/modules.mjs';
import { codeOpener } from './bench-driver.ts';

const failing = (r: Report) => r.checks.filter((c) => c.status === 'fail').map((c) => c.id).sort();
const status = (r: Report, id: string) => r.checks.find((c) => c.id === id)?.status;
const fixed = () => F.FUZZSAW_FIXES.reduce((code: string, e: { old_text: string; new_text: string }) => {
  expect(code.split(e.old_text).length - 1).toBe(1);
  return code.replace(e.old_text, e.new_text);
}, F.FUZZSAW);

describe('test_module', () => {
  it('passes the example module the agent is shown, and a clean effect', async () => {
    for (const code of [EXAMPLE_MODULE, F.SOFTLP]) {
      const r = await testModule(codeOpener(code));
      expect(r.verdict, JSON.stringify(r.checks.filter((c) => c.status !== 'pass'))).toBe('pass');
    }
  }, 60_000);

  it('finds FUZZSAW\'s DC offset, note-off click, unsmoothed LEVEL and aliasing, and nothing once patched', async () => {
    const r = await testModule(codeOpener(F.FUZZSAW));
    expect(failing(r)).toEqual(['aliasing', 'clicks', 'dc']);
    const clicks = r.checks.find((c) => c.id === 'clicks')!;
    expect(clicks.detail).toMatch(/note-off C4 cuts the sound/);
    expect(clicks.detail).toMatch(/LEVEL 0.5 → 1/);
    expect(clicks.hint).toMatch(/Smoother/);
    const after = await testModule(codeOpener(fixed()));
    expect(after.verdict, JSON.stringify(after.checks.filter((c) => c.status !== 'pass'))).toBe('pass');
  }, 60_000);

  it('finds runaway feedback (instability) and says which setting', async () => {
    const r = await testModule(codeOpener(F.RUNAWAY));
    expect(failing(r)).toEqual(['stability']);
    expect(r.checks.find((c) => c.id === 'stability')!.detail).toMatch(/FEEDBK at max/);
  }, 60_000);

  it('finds a hard clipper\'s aliasing and a MIX 0 that is not dry', async () => {
    const r = await testModule(codeOpener(F.HARDCLIP));
    expect(failing(r)).toEqual(['aliasing', 'dry']);
    expect(r.aliasing!.some((a) => a.db > -40)).toBe(true);
  }, 60_000);

  it('finds Math.random (not deterministic)', async () => {
    const r = await testModule(codeOpener(F.SLOPPY));
    expect(status(r, 'determinism')).toBe('fail');
    expect(status(r, 'blocks')).toBe('info');
  }, 60_000);

  it('names the setting at which a module throws, and runs the other checks', async () => {
    const r = await testModule(codeOpener(F.THROWS));
    expect(status(r, 'stability')).toBe('fail');
    expect(r.checks.find((c) => c.id === 'stability')!.detail).toMatch(/DEPTH at max: the module threw|threw in .*depth 4/);
    expect(r.checks.length).toBeGreaterThan(8);
  }, 60_000);

  it('keeps testing other settings when a driver rejects with an unprintable object', async () => {
    const driver = await codeOpener(F.SOFTLP)();
    const reset = driver.reset;
    let attempts = 0;
    driver.reset = async () => {
      // The spectrum uses the first reset. Reject the first stability setting
      // with a payload that shadows the built-in string conversion method.
      if (++attempts === 2) throw { toString: 'broken' };
      await reset();
    };
    const report = await testModule(async () => driver, { checks: ['stability'] });
    expect(attempts).toBeGreaterThan(2);
    expect(status(report, 'stability')).toBe('fail');
    expect(report.checks.find(c => c.id === 'stability')!.detail).toContain('the module threw');
  });

  it('finds a module over its CPU budget', async () => {
    const r = await testModule(codeOpener(F.HEAVY), { checks: ['cpu'] });
    expect(failing(r)).toEqual(['cpu']);
  }, 60_000);

  it('asserts response bands an agent expects', async () => {
    const r = await testModule(codeOpener(F.SOFTLP), { checks: ['response'], expect: [{ hz: [20, 500], min_db: -3 }, { hz: [8000, 16000], max_db: -10 }] });
    expect(status(r, 'response')).toBe('pass');
    const bad = await testModule(codeOpener(F.SOFTLP), { checks: ['response'], expect: [{ hz: [8000, 16000], min_db: -3 }] });
    expect(status(bad, 'response')).toBe('fail');
    expect(r.response!.db[0]).toBeGreaterThan(-1);
  }, 60_000);
});

describe('profile_module and analyse_module', () => {
  it('profiles voices and finds the heavy one over budget', async () => {
    const p = await profileModule(codeOpener(F.HEAVY), { reps: 3 });
    expect(p.measured_in_module).toBe(true);
    expect(p.per_voice_ms!).toBeGreaterThan(0.05);
    expect(p.findings.join(' ')).toMatch(/over the 1.5 ms budget/);
    const light = await profileModule(codeOpener(EXAMPLE_MODULE), { reps: 2 });
    expect(Math.max(...light.rows.map((r) => r.ms_per_block))).toBeLessThan(1.5);
  }, 120_000);

  it('analyses a note (pitch, harmonics, envelope) and an effect (response, latency)', async () => {
    const a = await analyseModule(codeOpener(EXAMPLE_MODULE), { notes: [69], hold_s: 0.5 });
    expect(Math.abs(a.pitch!.cents)).toBeLessThan(2);
    expect(a.harmonics!.levels_db[1]!).toBeLessThan(0);
    expect(a.envelope!.release_ms!).toBeGreaterThan(100);
    const e = await analyseModule(codeOpener(F.SOFTLP), { input: 'noise' });
    expect(e.response!.shape).toMatch(/low-pass/);
    expect(e.latency_frames).toBe(0);
    const i = await analyseModule(codeOpener(F.RUNAWAY), { input: 'impulse' });
    expect(i.decay_ms === null || i.decay_ms > 200).toBe(true);
  }, 60_000);
});

describe('module source', () => {
  it('reads the JavaScript back out of a built module, even with </script> in it', () => {
    const code = 'const s = "</script>"; wubl.runDevice({});';
    expect(moduleSource({ html: moduleHtml('X', code), title: 'X' })).toBe(code);
    expect(moduleSource({ html: '<html>no</html>', title: 'X' })).toBeNull();
    expect(moduleSource({ html: '', title: 'X', source: 'kept' })).toBe('kept');
  });
  it('counts changed lines', () => {
    expect(lineDiff('a\nb\nc', 'a\nB\nc\nd')).toEqual({ added: 2, removed: 1 });
  });
});
