import assert from 'node:assert/strict';
import { ready } from '../../../apps/desktop/test/session.mjs';

const effect = { module: 'fx-filter' };

function checked({ took_ms, cpu_ms_per_block, ...report }) {
  for (const n of [took_ms, cpu_ms_per_block]) assert.ok(Number.isFinite(n) && n >= 0);
  assert.equal(report.module, effect.module);
  assert.equal(report.role, 'effect');
  assert.ok(report.rendered_s > 0);
  return report;
}

function profile({ module, role, measured_in_module, method, rows, took_ms }) {
  assert.equal(module, effect.module);
  assert.equal(role, 'effect');
  assert.equal(method.reps, 2);
  assert.equal(method.order, 'rotated');
  assert.ok(Number.isFinite(took_ms) && took_ms >= 0);
  assert.deepEqual(rows.map(r => r.scenario), ['silent input', 'noise in', 'silence after loud input']);
  for (const r of rows) {
    assert.equal(r.runs, method.reps);
    assert.ok(r.p10 <= r.ms_per_block && r.ms_per_block <= r.p90);
    for (const n of [r.ms_per_block, r.budget_pct, ...r.ci95]) assert.ok(Number.isFinite(n) && n >= 0);
  }
  return { module, role, measured_in_module, warmup: method.warmup_runs, rows: rows.map(r => r.scenario) };
}

// Simulate the stop reason that requires a manual restart. The recovery itself
// uses the real module lifecycle, fresh iframe, verification and tool response.
async function recover(trace) {
  const { page } = trace;
  const stopped = await page.evaluate(() => {
    const s = window.__wubl.studio;
    const target = [...s.devices.values()].find(d => d.info.track === 1 && d.info.slot === 1);
    s.stopDevice(target, 'bad hello in recovery fixture');
    return target.info.status;
  });
  assert.equal(stopped, 'stopped');
  await trace.run('module_health.recover', {}, undefined, ({ reloaded }) => {
    assert.equal(reloaded.length, 1);
    const { state, module, where } = reloaded[0];
    assert.equal(state, 'running');
    assert.equal(where, 'track 2 chain 1');
    return { state, module, where };
  });
  await ready(page, 7);
  assert.deepEqual((await trace.run('module_health.recover')).reloaded, []);
}

export async function workbench(trace) {
  const before = (await trace.capture()).project;
  await recover(trace);
  const checks = ['dc', 'clicks', 'response'];
  const report = await trace.run('test_module', { ...effect, checks, all: true }, undefined, checked);
  for (const check of checks) assert.ok(report.checks.some(c => c.check === check));
  await trace.run('profile_module', { ...effect, reps: 2 }, undefined, profile);
  const probe = await trace.run('analyse_module', { ...effect, input: 'sine', freq: 330, seconds: 0.6 });
  assert.equal(probe.module, effect.module);
  assert.ok(probe.level.peak_dbfs > -90 && probe.level.rms_dbfs <= probe.level.peak_dbfs);
  const same = { ...effect, module_b: effect.module };
  const compare = 'A/B two versions or modules at matched loudness';
  await trace.refuse('compare_modules', same, /same module/, 'Reject a comparison with identical settings', compare);
  const ab = await trace.run('compare_modules', { ...effect, module_b: 'fx-delay', input: 'noise', seconds: 1 }, compare);
  assert.notEqual(ab.a.module, ab.b.module);
  assert.ok(Number.isFinite(ab.matched_gain_db) && Number.isFinite(ab.null_db));
  assert.ok(ab.tone_db.length);
  assert.deepEqual((await trace.capture()).project, before);
}
