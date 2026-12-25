import assert from 'node:assert/strict';

const provider = 'wubl-procedural';
const brief = {
  provider, type: 'pitched-one-shot', name: 'Short chime', description: 'Soft, clear wooden chime',
  character: ['wood', 'warm'], candidates: 2, root_note: 'A4', decay_ms: [100, 450], isolated: true, dry: true, seed: 3511,
};

async function generate(trace) {
  const available = await trace.run('sound.providers');
  const local = available.providers.find(p => p.id === provider);
  assert.ok(local.ready && local.enabled);
  assert.equal(local.execution, 'local');
  assert.equal(local.cost, 'free');
  const estimate = await trace.run('sound.estimate', brief);
  assert.equal(estimate.provider, provider);
  assert.equal(estimate.sounds, 2);
  assert.equal(estimate.would_send.seed, brief.seed);
  assert.deepEqual((await trace.run('sound.list')).commissions, []);
  const job = await trace.run('sound.commission', brief);
  assert.equal(job.provider, provider);
  assert.ok(['queued', 'generating', 'analysing', 'downloading'].includes(job.status));
  const settled = await trace.run('sound.status', { job: job.job, wait_seconds: 30, detail: true });
  assert.equal(settled.status, 'ready');
  assert.equal(settled.sent.seed, brief.seed);
  assert.equal(settled.completed_candidates, 2);
  const duplicate = await trace.run('sound.commission', brief);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.job, job.job);
  await trace.refuse('sound.cancel', { job: job.job }, /nothing to cancel/, 'Finished work cannot be cancelled');
  return settled.candidates.map(c => c.id);
}

async function audition(trace, [candidate, other]) {
  const measurements = await trace.run('sound.analyse', { candidate });
  assert.ok(Number.isFinite(measurements.headline.tuning_error_cents));
  const validated = await trace.run('sound.validate', { candidate });
  assert.ok(validated.validation.pitch.hard);
  assert.ok(validated.validation.duration.verdict);
  assert.equal(validated.artistic_character, 'requires_judgement');
  const heard = await trace.run('sound.preview', { candidate, notes: ['A4'] });
  assert.match(heard.played, /A4/);
  assert.ok(heard.seconds > 0);
  const comparison = await trace.run('sound.compare', { candidates_ids: [candidate, other] });
  assert.equal(comparison.loudness_matched, true);
  assert.deepEqual(comparison.results.map(r => r.candidate), [candidate, other]);
  assert.ok(comparison.results[1].versus_first);
  await trace.run('sound.reject', { candidate: other });
  await trace.refuse('sound.adopt', { candidate: other }, /nothing to adopt/, 'A rejected candidate cannot be adopted');
}

async function revise(trace, candidate) {
  const fixes = { fade_out_ms: 20, normalize_db: -4 };
  const altered = await trace.run('sound.correct', { candidate, fixes });
  assert.notEqual(altered.corrected.id, candidate);
  assert.equal(altered.corrected.parent, candidate);
  const request = { candidate, instruction: 'Shorter decay', preserve: ['timbre'], changes: { decay_ms: [70, 180] }, candidates: 1 };
  const next = await trace.run('sound.refine', request);
  assert.equal(next.refines, candidate);
  assert.equal(next.provider, provider);
  const refined = await trace.run('sound.status', { job: next.job, wait_seconds: 30 });
  assert.equal(refined.status, 'ready');
  assert.equal(refined.candidates[0].parent, candidate);
  const list = await trace.run('sound.list');
  assert.equal(list.commissions.length, 2);
  assert.equal(list.commissions.find(c => c.job === next.job).refines, candidate);
  return altered.corrected.id;
}

// Hold the procedural provider at its first yield. Otherwise the cancellation
// races the local synthesizer on fast machines. The queue handles cancellation.
async function cancel(trace) {
  const { page } = trace;
  await page.evaluate(() => {
    const local = window.__wubl.sound.procedural;
    const previous = local.yieldEvery;
    const blocked = new Promise(resolve => {
      window.resumeGenerator = () => {
        local.yieldEvery = previous;
        delete window.resumeGenerator;
        resolve();
      };
    });
    local.yieldEvery = () => blocked;
  });
  try {
    const request = await trace.run('sound.commission', { ...brief, name: 'Interrupt chime', seed: 3512 });
    assert.equal(request.provider, provider);
    assert.equal(request.status, 'generating');
    const id = { job: request.job };
    const result = await trace.run('sound.cancel', id);
    assert.equal(result.status, 'cancelled');
    const confirmed = await trace.run('sound.status', id);
    assert.equal(confirmed.status, 'cancelled');
    assert.equal(confirmed.completed_candidates, 0);
  } finally {
    await page.evaluate(() => window.resumeGenerator());
  }
}

// A synthetic quote exercises the approval UI with the same local synthesizer.
// The provider, request queue and sample generation stay entirely on the host.
function quote() {
  const { procedural, jobs } = window.__wubl.sound;
  const caps = procedural.capabilities.bind(procedural);
  const estimate = procedural.estimate.bind(procedural);
  procedural.capabilities = async () => ({ ...await caps(), cost: 'metered' });
  procedural.estimate = async request => ({
    ...await estimate(request), cost: 3, unit: 'test credits', basis: 'synthetic local quote',
  });
  jobs.forgetCaps();
  window.endQuote = () => {
    delete procedural.capabilities;
    delete procedural.estimate;
    jobs.forgetCaps();
    delete window.endQuote;
  };
}

async function approval(trace) {
  const { page } = trace;
  const action = 'Approve a paid commission (musician only)';
  const show = right => trace.run('layout', { right }, 'Centre / bottom / right view');
  await page.evaluate(quote);
  try {
    const request = await trace.run('sound.commission', { ...brief, name: 'Pending note', candidates: 1, seed: 3513 });
    assert.equal(request.provider, provider);
    assert.equal(request.status, 'awaiting_approval');
    assert.match(request.waiting_for, /musician.*3 test credits/);
    const id = { job: request.job };
    await trace.refuse('sound.approve', id, /action must be one of/, 'A tool cannot approve its own request', action);
    const pending = await trace.run('sound.status', id);
    assert.equal(pending.status, 'awaiting_approval');
    assert.equal(pending.completed_candidates, 0);
    await show('samples');
    await trace.human(action, async () => {
      await page.locator('[data-sound-tab="commissions"]').click();
      const card = page.locator('[data-sound-approval]');
      await card.locator('[data-sound-approve]').click();
      await page.waitForFunction(job => window.__wubl.sound.jobs.get(job).approval.approved?.by === 'you', id.job);
    }, 'Approve the three-credit offline fixture in SAMPLES');
    const done = await trace.run('sound.status', { ...id, wait_seconds: 30 });
    assert.equal(done.status, 'ready');
    assert.equal(done.completed_candidates, 1);
    const by = await page.evaluate(job => window.__wubl.sound.jobs.get(job).approval.approved, id.job);
    assert.ok(by.by === 'you' && !by.auto);
    const stale = await page.locator('[data-sound-approval]').isVisible();
    // A reference card can keep offering approval after the job is complete.
    // Record that observation separately and verify the persisted decision.
    await page.locator('[data-sound-tab="generate"]').click();
    await page.locator('[data-sound-tab="commissions"]').click();
    await page.locator('[data-sound-job="' + id.job + '"] [data-sound-prompt]').filter({ hasText: 'approved' }).waitFor();
    assert.equal(await page.locator('[data-sound-approval]').count(), 0);
    await show('agent');
    return stale;
  } finally {
    await page.evaluate(() => window.endQuote());
  }
}

export async function sound(trace) {
  const { project } = await trace.capture();
  const candidates = await generate(trace);
  await audition(trace, candidates);
  const candidate = await revise(trace, candidates[0]);
  const adopted = await trace.run('sound.adopt', { candidate, name: 'Quiet chime' });
  assert.equal(adopted.adopted[0].candidate, candidate);
  assert.deepEqual((await trace.capture()).project, project);
  const mapped = await trace.run('sound.map', { candidates_ids: [candidate], track: 8, layout: 'single' });
  assert.equal(mapped.track, 8);
  const sampler = (await trace.capture()).project.tracks[7].instrument;
  assert.equal(sampler.kind, 'sampler');
  assert.equal(sampler.keymap.zones[0].sample, adopted.adopted[0].sample);
  await cancel(trace);
  return approval(trace);
}
