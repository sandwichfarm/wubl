import assert from 'node:assert/strict';

// A loopback service that accepts the order but never finishes it. Intercept
// every request before it reaches the preview server, including cancellation.
async function pendingProvider(page, base, quote = { cost: 0, unit: 'free' }) {
  const calls = [];
  const replies = {
    'GET /capabilities': {
      execution: 'local', cost: quote.cost === 0 ? 'free' : 'metered', types: ['pitched-one-shot'], max_candidates: 2,
      features: { text_to_audio: 'prompt', pitch: 'native', duration: 'native', cancellation: 'native' },
    },
    'POST /estimate': { ...quote, seconds: 3 },
    'POST /jobs': { id: 'queued' },
    'GET /jobs/queued': { state: 'generating', completed: 0, requested: 1 },
    'DELETE /jobs/queued': { state: 'cancelled' },
  };
  await page.route(base + '/**', route => {
    const req = route.request();
    const action = req.method() + ' ' + req.url().slice(base.length);
    calls.push(action);
    return route.fulfill({ json: replies[action], status: replies[action] ? 200 : 404 });
  });
  return calls;
}

async function order(page, provider) {
  const pane = page.locator('[data-sound-generate]');
  await pane.getByLabel('VIA').selectOption(provider);
  await pane.getByLabel('×', { exact: true }).fill('1');
  await pane.getByLabel('SEC', { exact: true }).fill('0.6');
  await pane.locator('[data-sound-desc]').fill('A dry struck wooden bell');
  const estimate = pane.locator('[data-sound-estimate]').filter({ hasText: provider });
  await estimate.waitFor();
  assert.match(await estimate.innerText(), /1 × 0\.6 s.*free/);
  assert.match(await estimate.innerText(), /constraints: requested-only/);
}

async function cancelJob(page) {
  const base = new URL('/sound-fixture', page.url()).href;
  const calls = await pendingProvider(page, base);
  const providers = page.locator('[data-sound-providers]');
  await providers.getByRole('combobox').selectOption('http');
  const address = providers.getByPlaceholder('http://127.0.0.1:8000');
  await providers.getByPlaceholder('name', { exact: true }).fill('Test queue');
  await address.fill('file:///not-a-server');
  await providers.locator('[data-sound-add-provider]').click();
  await providers.locator('.bad').waitFor();
  assert.deepEqual(calls, []);

  await address.fill(base);
  await providers.locator('[data-sound-add-provider]').click();
  const provider = providers.locator('[data-sound-provider=http-test-queue]');
  await provider.getByRole('checkbox').check();
  await order(page, 'http-test-queue');
  assert.ok(calls.includes('POST /estimate'));
  assert.ok(!calls.includes('POST /jobs'));
  await page.locator('[data-sound-go]').click();
  await page.waitForFunction(() => window.__wubl.sound.listFor().some(c => c.provider_job === 'queued'));
  await page.locator('[data-sound-tab=generate]').click();
  await page.locator('[data-sound-generate]').getByRole('button', { name: 'CANCEL' }).click();
  await page.waitForFunction(() => window.__wubl.sound.listFor().some(c => c.provider_job === 'queued' && c.status === 'cancelled'));
  assert.equal(calls.filter(action => action === 'POST /jobs').length, 1);
  assert.ok(calls.includes('DELETE /jobs/queued'));
  await provider.getByTitle(/Remove this provider/).click();
  await provider.waitFor({ state: 'detached' });
}

// An agent can propose a sound, but the musician must be able to inspect
// and decline an unpriced request before the provider starts any work.
async function declineProposal(page) {
  const base = new URL('/unpriced-fixture', page.url()).href;
  const calls = await pendingProvider(page, base, { cost: null, unit: 'credits' });
  const id = await page.evaluate(async base => {
    const sound = window.__wubl.sound;
    const provider = 'http-unpriced';
    await sound.saveProvider({ id: provider, name: 'Unpriced', kind: 'http', base, model: '' });
    sound.setSettings({ enabled: { ...sound.settings.enabled, [provider]: true } });
    const { commission } = await sound.commission({
      type: 'pitched-one-shot', description: 'Soft felt mallet', negative_prompt: 'metallic ringing',
      root_note: 'C4', duration_seconds: 0.6, candidates: 2,
    }, { actor: 'agent', provider });
    return commission.id;
  }, base);
  await page.locator('[data-sound-tab=commissions]').click();
  const job = page.locator('[data-sound-job="' + id + '"]');
  const approval = job.locator('[data-sound-approval]');
  assert.match(await approval.innerText(), /2 × 0\.6 s.*cost unknown/);
  await approval.locator('[data-sound-prompt] summary').click();
  assert.match(await approval.locator('.prompt').innerText(), /Soft felt mallet.*single note, pitched at C4.*not: metallic ringing/s);
  await approval.getByRole('button', { name: 'CANCEL', exact: true }).click();
  await page.waitForFunction(id => window.__wubl.sound.jobs.get(id)?.status === 'cancelled', id);
  // Check the musician's history on returning to the list, as for finished jobs below.
  await page.locator('[data-sound-tab=library]').click();
  await page.locator('[data-sound-tab=commissions]').click();
  await job.locator('.jh').filter({ hasText: 'cancelled' }).waitFor();
  assert.equal(await approval.count(), 0);
  assert.equal(await job.locator('[data-sound-cand]').count(), 0);
  assert.ok(calls.includes('POST /estimate'));
  assert.ok(calls.every(request => !request.includes('/jobs')));
  await page.locator('[data-sound-tab=generate]').click();
  const provider = page.locator('[data-sound-provider=http-unpriced]');
  await provider.getByTitle(/Remove this provider/).click();
  await provider.waitFor({ state: 'detached' });
}

async function compareLayer(page, candidate) {
  const snapshot = await page.evaluateHandle(() => {
    const s = window.__wubl;
    const track = s.project.tracks.findIndex((t, i) => t.instrument?.kind === 'keys' && s.arrangement.lanes[i]?.length);
    const startTick = s.arrangement.lanes[track][0].startTick;
    s.setLoop(() => ({ startTick, endTick: startTick + 3840, on: true }));
    s.select({ track });
    return s.project;
  });
  await candidate.getByTitle('Shortlist').click();
  await page.locator('[data-sound-compare]').click();
  const result = candidate.locator('.cmp');
  await result.or(page.locator('[data-sound-commissions] > .bad')).waitFor();
  assert.match(await result.innerText(), /level -?[\d.]+ dB vs .*mix -?[\d.]+ LU.*peak -?[\d.]+ dB/);
  assert.ok(await snapshot.evaluate(original => {
    const s = window.__wubl;
    return s.project === original && s.studio.scheduler.project === original;
  }));
  await snapshot.dispose();
}

export async function compareSounds(page) {
  await page.locator('[data-sound-tab=generate]').click();
  await cancelJob(page);
  await declineProposal(page);

  await order(page, 'wubl-procedural');
  await page.locator('[data-sound-go]').click();
  await page.locator('[data-sound-commissions]').waitFor();
  // Returning from LIBRARY must show the finished job and its waveform.
  await page.locator('[data-sound-tab=library]').click();
  await page.waitForFunction(() => window.__wubl.sound.listFor().some(c => c.status === 'ready'));
  await page.locator('[data-sound-tab=commissions]').click();
  const candidate = page.locator('[data-sound-cand]');
  await candidate.locator('svg path[d^="M"]').waitFor({ state: 'attached' });
  const id = await candidate.getAttribute('data-sound-cand');
  await compareLayer(page, candidate);
  await candidate.getByRole('button', { name: 'REFINE' }).click();
  const instruction = candidate.getByRole('textbox');
  assert.ok(await candidate.getByRole('button', { name: 'SEND' }).isDisabled());
  await instruction.fill('  A softer attack  ');
  await instruction.press('Enter');
  const child = await page.waitForFunction(id => window.__wubl.sound.listFor()
    .find(job => job.parent?.candidate === id && job.status === 'ready'), id);
  const refined = await child.jsonValue();
  assert.equal(refined.parent.instruction, 'A softer attack');
  assert.equal(refined.candidates.length, 1);
  assert.ok(refined.candidates[0].sample);
}
