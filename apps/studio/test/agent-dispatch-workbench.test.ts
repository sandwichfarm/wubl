import { expect, it, vi } from 'vitest';
import { dispatch, editingSong, runTool } from './agent-dispatch.ts';
import { codeOpener } from './bench-driver.ts';
import { EXAMPLE_MODULE } from '../src/agent/prompt.ts';
import * as profiling from '../src/bench/profile.ts';
import { moduleHtml } from '../src/modules.ts';

it('keeps bundled source read-only and requires a comparison target before opening a frame', async () => {
  const s = editingSong();
  const module = 'acid';
  expect(await runTool(s, 'get_module_source', { module })).toMatchObject({
    ok: false, error: expect.stringContaining('a bundled module'),
  });
  expect(await runTool(s, 'compare_modules', { module })).toMatchObject({
    ok: false, error: expect.stringContaining('give B'),
  });
  expect(s.bench).toBeNull();
});

it('clears busy state and reports quarantine failures in both the workbench and the tool reply', async () => {
  const s = editingSong();
  const song = s.project;
  const benchDriver = vi.fn().mockRejectedValue(new Error('no ready message'));
  Object.assign(s.studio, { helloOfKind: () => undefined, benchDriver });
  for (const [tool, label] of [
    ['test_module', 'the module failed under test'],
    ['profile_module', 'the module failed while profiled'],
    ['analyse_module', 'the module failed while analysed'],
    ['compare_modules', 'compare failed'],
  ] as const) {
    const input = { module: 'acid', ...(tool === 'compare_modules' ? { module_b: 'acid', params_b: { cutoff: 800 } } : {}) };
    expect(await runTool(s, tool, input)).toMatchObject({ ok: false, error: label + ': no ready message' });
    expect(s.bench).toMatchObject({ kind: 'acid', role: 'instrument', error: 'no ready message', running: undefined });
  }
  expect(benchDriver).toHaveBeenCalledTimes(4);
  expect(s.project).toBe(song);
});

function profile(ms: number): profiling.Profile {
  return {
    module: 'SOFTSAW', role: 'instrument', measured_in_module: true,
    rows: [{ scenario: '4 notes held', ms_per_block: ms, p10: ms, p90: ms, ci95: [ms, ms], budget_pct: ms * 100 / 8, runs: 3 }],
    params: [], findings: [], method: { warmup_runs: 1, reps: 3, order: 'rotated' }, took_ms: 20,
  };
}

function softsaw() {
  const s = editingSong();
  const module = '33570:' + 'b'.repeat(64) + ':softsaw';
  const html = moduleHtml('SOFTSAW', EXAMPLE_MODULE);
  vi.spyOn(s, 'moduleBytes').mockResolvedValue({ address: module, title: 'SOFTSAW', html, hash: 'ab'.repeat(32) });
  Object.assign(s.studio, { helloOfKind: () => undefined, benchDriver: codeOpener(EXAMPLE_MODULE) });
  return { s, input: { module, module_b: module, params_b: { level: .59 }, notes: [60, 64], seconds: .5 } };
}

it('compares instrument envelopes in quarantine and flags a simulated CPU regression separately', async () => {
  const { s, input } = softsaw();
  // The device core renders both variants and the single-note envelope.
  const timings = vi.spyOn(profiling, 'profileModule').mockResolvedValueOnce(profile(.2)).mockResolvedValueOnce(profile(.3));
  const result = await dispatch(s, 'compare_modules', {
    ...input, preserve: { envelope_pct: 5, cpu_pct: 10 },
  });
  expect(timings).toHaveBeenCalledTimes(2);
  expect(result.result).toMatchObject({
    a: { module: 'SOFTSAW' }, b: { module: 'SOFTSAW (B)' },
    regression: { kept: false, checks: expect.arrayContaining([
      expect.objectContaining({ aspect: 'envelope release', kept: true }),
      expect.objectContaining({ aspect: 'CPU (ms per block)', kept: false, tolerance: '+10 %' }),
    ]) },
  });
  expect(s.bench?.compare?.regression).toMatchObject({ kept: false });
  expect(s.bench?.compare).not.toHaveProperty('audio');
  expect(s.history).toEqual([]);
});

it('retains the audible comparison when the optional timing probe fails', async () => {
  const { s, input } = softsaw();
  vi.spyOn(profiling, 'profileModule').mockRejectedValue(new Error('profiling frame timed out'));
  await dispatch(s, 'compare_modules', { ...input, preserve: true });
  const result = s.bench?.compare?.regression;
  expect(result?.kept).toBe(true);
  expect(result?.checks.map(c => c.aspect)).toContain('envelope attack');
  expect(result?.checks.map(c => c.aspect)).not.toContain('CPU (ms per block)');
});
