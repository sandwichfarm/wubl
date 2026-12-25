import assert from 'node:assert/strict';

function healthStatus({ audio, modules, lost_blocks }) {
  assert.equal(audio.engine, 'running');
  assert.equal(lost_blocks ?? 0, 0);
  assert.ok(Number.isInteger(audio.xruns_total) && audio.xruns_total >= 0);
  assert.ok(Number.isFinite(audio.xruns_per_second) && audio.xruns_per_second >= 0);
  assert.ok(audio.pattern && Number.isFinite(audio.block_budget_ms));
  assert.equal(modules.length, 7);
  assert.ok(modules.every(m => m.state === 'running'));
  return { engine: audio.engine, modules: modules.map(({ module, where, state }) => ({ module, where, state })) };
}

function loadStatus(result) {
  const { active, calibration, load, headroom, locked, adaptiveQuality, horizonMs } = result;
  assert.ok(active);
  assert.equal(calibration, 'ready');
  assert.ok(Number.isFinite(load) && load >= 0);
  assert.equal(headroom, Math.max(0, 1 - load));
  assert.ok(result.tracks.length > 0);
  assert.ok(result.tracks.every(t => Number.isInteger(t.track) && Number.isFinite(t.ms) && t.ms >= 0));
  return { active, calibration, locked, adaptiveQuality, horizonMs };
}

async function diagnostics(trace) {
  const { page } = trace;
  const before = await trace.capture();
  for (const enabled of [true, false]) {
    const changed = await trace.run('playback_performance.quality', { enabled });
    assert.equal(changed.adaptive_quality, enabled);
    await page.waitForFunction(on => window.__wubl.studio.performanceReport.adaptiveQuality === on, enabled);
  }
  await trace.run('playback_performance.recalibrate');
  await page.waitForFunction(() => {
    const r = window.__wubl.studio.performanceReport;
    return r.calibration === 'ready' && r.active && r.tracks.length > 0;
  });
  await trace.run('playback_performance.check', {}, undefined, loadStatus);
  const projection = await trace.run('playback_performance.project', { kind: 'poly' }, undefined, result => {
    const { projected_load, ...rest } = result;
    assert.ok(Number.isFinite(projected_load) && projected_load > 0);
    return rest;
  });
  assert.equal(projection.kind, 'poly');
  await trace.refuse('playback_performance.project', { track: 1, kind: 'poly' }, /choose either/, 'Ambiguous load projection');
  const scope = ['See whether every module is really running',
    'See whether playback keeps up (XRUNs), and whether one module or the whole studio is behind'];
  await trace.run('module_health.check', {}, scope, healthStatus);
  assert.deepEqual((await trace.capture()).project, before.project);
}

async function levels(trace) {
  const target = { track: 2, seconds: 0.3 };
  const silence = await trace.run('module_health.listen', target);
  assert.equal(silence.tracks[0].verdict, 'silent music');
  const read = 'Read levels: strip, return and master meters';
  const inspect = 'Find where a track goes silent';
  const idle = await trace.run('get_levels', target, read);
  assert.match(idle.note, /nothing played/);
  assert.equal(idle.master.out_db.left, null);
  assert.ok(idle.returns.every(r => r.pre_fader_db === null));
  await trace.run('set_track', { track: 2, mute: true }, 'Volume, pan, mute, solo');
  const muted = await trace.run('get_levels', { ...target, audition: 48 }, inspect);
  const strip = muted.tracks[0];
  assert.ok(Number.isFinite(strip.pre_fader_db));
  assert.equal(strip.post_fader_db, null);
  assert.match(strip.problem, /muted/);
  await trace.run('set_track', { track: 2, mute: false }, 'Volume, pan, mute, solo');
}

async function routing(trace) {
  const target = { track: 7, chain: 0 };
  const add = 'Add a module';
  const remove = 'Remove a module';
  const input = await trace.run('add_module', { track: 7, module: 'op1-vocoder' }, add);
  assert.equal(input.status, 'streaming');
  await trace.run('module.sidechain', { ...target, from: 1 });
  const linked = (await trace.capture()).project.tracks;
  assert.equal(linked[6].instrument.sidechain, linked[0].id);
  await trace.refuse('module.sidechain', { ...target, from: 7 }, /loop/, 'No sidechain self-loop');
  await trace.run('module.sidechain', { ...target, from: 'none' });
  assert.equal((await trace.capture()).project.tracks[6].instrument.sidechain, undefined);
  const delayed = await trace.run('add_module', { track: 7, module: 'fx-limit' }, add);
  assert.equal(delayed.status, 'streaming');
  await trace.page.waitForFunction(() => window.__wubl.studio.mixLatency === 112);
  const session = await trace.run('get_session', {}, 'Read chain and mix latency');
  assert.equal(session.mix_latency_frames, 112);
  assert.equal(session.tracks[6].latency_frames, 112);
  assert.equal(session.tracks[6].effects[0].latency_frames, 112);
  const effect = { track: 7, chain: 1 };
  await trace.run('module.reload', effect, undefined, ({ ok, health }) => {
    assert.equal(health.state, 'running');
    return { ok, where: health.where, state: health.state, module: health.module };
  });
  await trace.run('remove_module', effect, remove);
  await trace.run('remove_module', target, remove);
  await trace.page.waitForFunction(() => window.__wubl.studio.mixLatency === 0);
}

export async function playback(trace) {
  await diagnostics(trace);
  await levels(trace);
  await routing(trace);
}
