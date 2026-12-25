import assert from 'node:assert/strict';

function call(name, input) {
  return {
    content: null,
    tool_calls: [{ id: 'tool-' + name, type: 'function', function: { name, arguments: JSON.stringify(input) } }],
  };
}

function overlap() {
  const tasks = [
    { to: 'Keys', task: 'Review the lead', tracks: [1] },
    { to: 'Keys', task: 'Rename the lead' },
    { to: 'Plan · second', task: 'Review the changes' },
  ];
  const calls = [
    call('load_module', { address: 'sha256:' + '0'.repeat(64), title: 'Unlisted' }),
    call('add_module', { module: 'Unlisted', track: 1 }),
    call('delegate', { action: 'run', tasks }),
  ];
  return { content: 'Reviewing the lead.', tool_calls: calls.flatMap(c => c.tool_calls) };
}

async function reply(page, { model, messages }) {
  const followup = messages.at(-1).role === 'tool';
  const latest = JSON.stringify(messages.at(-1));
  if (model === 'Keys') {
    if (latest.includes('Rename the lead')) return call('set_track', { track: 1, name: 'Lead' });
    if (!followup) return call('get_session', {});
    // Keep the owner active until the musician cancels the queued or waiting task.
    await page.locator('[data-sub="stopped"]').waitFor();
    return { content: 'Keys are quiet.' };
  }
  if (followup && latest.includes('that edit reaches outside them')) return { content: 'The selected track stayed protected.' };
  if (followup) return { content: 'One part **finished**.' };
  const rename = latest.match(/Rename track (\d+) to Afterbeat/);
  if (rename) return call('set_track', { track: Number(rename[1]), name: 'Afterbeat' });
  if (latest.includes('Coordinate changes')) return overlap();
  if (latest.includes('Retry the task')) return { content: 'Retry received.' };
  const tasks = ['Check the keys', 'Check the bass', 'Check the drums'].map(task => ({ task, to: 'Keys' }));
  return call('delegate', { action: 'run', tasks });
}

export async function modelRoutes(page) {
  let listings = 0;
  await page.route('https://models.invalid/**', async route => {
    const request = route.request();
    if (request.method() === 'GET') {
      if (++listings === 1) return route.fulfill({ status: 503, json: { error: { message: 'Catalog unavailable' } } });
      const architecture = { input_modalities: ['text'], output_modalities: ['text'] };
      return route.fulfill({ json: { data: [{ id: 'Conductor', architecture, supported_parameters: ['tools'] }] } });
    }
    const body = request.postDataJSON();
    if (body.model === 'Keys' && JSON.stringify(body.messages.at(-1)).includes('Check the bass')) {
      return route.fulfill({ status: 400, json: { error: { message: 'Bass part unavailable' } } });
    }
    const message = { role: 'assistant', ...await reply(page, body) };
    const finish_reason = message.tool_calls ? 'tool_calls' : 'stop';
    return route.fulfill({ json: { model: body.model, choices: [{ index: 0, message, finish_reason }] } });
  });
}

async function menu(page, target, action) {
  await target.click({ button: 'right' });
  await page.locator('[data-context-menu]').getByText(action, { exact: true }).click();
}

// Fail the next write to this one record so the user can retry in the same form.
export function failNextWrite(item) {
  const write = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    if (key !== item) return write.call(this, key, value);
    Storage.prototype.setItem = write;
    throw new DOMException('Storage full', 'QuotaExceededError');
  };
  return localStorage.getItem(item);
}

async function roleDraft(panel, copy) {
  const sub = panel.locator('[data-role-sub]');
  await copy.dblclick();
  await sub.check();
  await panel.locator('[data-save]').click();
  await copy.press('Enter');
  assert.ok(await sub.isChecked());
  await sub.uncheck();
  await panel.locator('[data-conn-form]').getByRole('button', { name: 'CANCEL' }).click();
  await copy.press('Enter');
  assert.ok(await sub.isChecked());
  await panel.locator('[data-conn-form]').getByRole('button', { name: 'CANCEL' }).click();
}

export async function connections(page) {
  const panel = page.locator('[data-agent]');
  await panel.getByRole('button', { name: 'SET UP', exact: true }).click();
  await panel.locator('[data-conn-form] [data-plan-web]').waitFor();
  await panel.getByRole('button', { name: 'Back' }).click();
  const conductor = panel.locator('[data-conn-card="Conductor"]');
  await menu(page, conductor, 'Make default ★');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('wubl.connections')).def), 'Conductor');
  await menu(page, conductor, 'Duplicate');
  const copy = panel.locator('[data-conn-card="Conductor copy"]');
  await menu(page, copy, '▲ UP');
  assert.equal(await panel.locator('[data-conn-card]').nth(2).getAttribute('data-conn-card'), 'Conductor copy');
  await menu(page, copy, '▼ DOWN');
  assert.equal(await panel.locator('[data-conn-card]').last().getAttribute('data-conn-card'), 'Conductor copy');
  await roleDraft(panel, copy);
  await menu(page, copy, 'Delete');
  await copy.waitFor({ state: 'detached' });

  await menu(page, conductor, 'Edit');
  const tools = panel.locator('[data-cap-set=tools]');
  const sub = panel.locator('[data-role-sub]');
  assert.equal(await sub.isChecked(), false);
  await tools.getByText('NO', { exact: true }).click();
  assert.ok(await sub.isDisabled());
  await tools.getByText('AUTO', { exact: true }).click();
  assert.ok(await sub.isEnabled());
  await panel.locator('[data-test]').click();
  await panel.locator('[data-test-result]').filter({ hasText: /could not list models/ }).waitFor();
  await panel.locator('[data-test]').click();
  await panel.locator('[data-filter=hears]').click();
  await panel.getByText('No models match.').waitFor();
  await panel.locator('[data-filter=tools]').click();
  await panel.locator('[data-model-item="Conductor"]').click();
  await panel.locator('[data-media]').getByRole('button', { name: 'TEXT' }).click();
  const before = await page.evaluate(failNextWrite, 'wubl.connections');
  await panel.locator('[data-save]').click();
  await panel.locator('[data-form-error]').filter({ hasText: 'Storage full' }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('wubl.connections')), before);
  await panel.locator('[data-save]').click();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('wubl.connections')).list.find(c => c.id === 'Conductor').media), 'none');
  await menu(page, conductor, 'Use in this conversation');
  const box = panel.getByRole('textbox', { name: 'Message the agent' });
  for (const [digit, name] of [[2, 'Keys'], [1, 'Conductor']]) {
    await box.press('Alt+' + digit);
    await panel.locator('[data-conn-chip]').filter({ hasText: name }).waitFor();
  }
}

export async function delegation(page) {
  const box = page.getByRole('textbox', { name: 'Message the agent' });
  await box.fill('Check parts separately');
  await box.press('Enter');
  const job = page.locator('[data-delegation]');
  await job.locator('[data-sub=queued]').filter({ hasText: 'Check the drums' }).locator('[data-sub-stop]').click();
  await page.locator('[data-delegation-done]').getByRole('button', { name: /1 OF 3 DONE/ }).click();
  await job.locator('[data-sub=done] [data-sub-open]').click();
  const steps = job.locator('[data-sub-steps]');
  assert.match(await steps.textContent(), /get_session.*Keys are quiet\./s);
  await job.locator('[data-sub=stopped]').filter({ hasText: 'Check the drums' }).waitFor();
  const failed = job.locator('[data-sub=failed]');
  assert.match(await failed.textContent(), /Bass part unavailable/);
  await page.locator('[data-busy]').waitFor({ state: 'detached' });
  await failed.locator('[data-sub-retry]').click();
  await failed.locator('[data-retry-menu] button').click();
  await page.locator('[data-prompt]').filter({ hasText: 'Retry the task "Check the bass" on Keys.' }).waitFor();
  await page.getByText('Retry received.').waitFor();
}

async function scopeReview(page, panel) {
  const before = await page.evaluate(() => {
    const s = window.__wubl;
    return { selected: s.track, mode: s.agentMode, tracks: s.project.tracks.map(t => t.id), song: JSON.stringify(s.project) };
  });
  const mode = panel.locator('[data-agent-mode]');
  await mode.locator('[data-mode=assist]').click();
  const scope = panel.locator('[data-agent-scope] button');
  const picked = () => page.evaluate(() => window.__wubl.agentScope);
  const allowed = (before.selected + 1) % before.tracks.length;
  assert.deepEqual(await picked(), [before.tracks[before.selected]]);
  await scope.nth(allowed).click();
  await scope.nth(before.selected).click();
  assert.deepEqual(await picked(), [before.tracks[allowed]]);

  const prompt = 'Rename track ' + (before.selected + 1) + ' to Afterbeat';
  const box = panel.getByRole('textbox', { name: 'Message the agent' });
  await box.fill(prompt);
  await box.press('Enter');
  await panel.getByText('The selected track stayed protected.').waitFor();
  await panel.locator('[data-busy]').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => JSON.stringify(window.__wubl.project)), before.song);
  await mode.locator('[data-mode="' + before.mode + '"]').click();
  assert.equal(await scope.count(), 0);
  return prompt;
}

async function organizeChats(page, panel, prompt) {
  const list = panel.locator('[data-conv-list]');
  await list.click();
  const trial = panel.locator('[data-conv="' + prompt + '"]');
  await menu(page, trial, 'Pin');
  await trial.locator('.ttl').filter({ hasText: '📌' }).waitFor();
  await menu(page, trial, 'Rename');
  const name = trial.locator('input.ren');
  await name.fill('  Scope   check  ');
  await name.press('Tab');
  const renamed = panel.locator('[data-conv="Scope check"]');
  await renamed.locator('.ttl').filter({ hasText: '📌 Scope check' }).waitFor();
  await menu(page, panel.locator('[data-conv="Session review"]'), 'Open');
  await panel.locator('[data-conv-title]').filter({ hasText: 'Session review' }).waitFor();
  await list.click();
  await menu(page, renamed, 'Unpin');
  await panel.getByText('PINNED', { exact: true }).waitFor({ state: 'detached' });
  await menu(page, renamed, 'Delete');
  await renamed.waitFor({ state: 'detached' });
  await list.click();
  await panel.locator('[data-conv-title]').filter({ hasText: 'Session review' }).waitFor();
}

export async function savedChat(page) {
  const panel = page.locator('[data-agent]');
  const first = panel.locator('[data-prompt]').first();
  const response = panel.locator('[data-entry]').filter({ hasText: 'One part finished.' });
  await menu(page, response, 'Copy reply');
  assert.equal(await page.evaluate(() => window.copied), 'One part **finished**.');
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw Error('Clipboard permission denied'); }; });
  await menu(page, first, 'Copy prompt');
  assert.equal(await page.evaluate(() => window.copiedFallback), 'Check parts separately');
  await menu(page, first, 'Edit as new prompt');
  assert.equal(await panel.getByRole('textbox', { name: 'Message the agent' }).inputValue(), 'Check parts separately');
  await menu(page, first, 'Select all in the log');
  assert.match(await page.evaluate(() => getSelection().toString()), /Check parts separately.*Retry received/s);

  await panel.locator('[data-conv-title]').dblclick();
  const name = panel.locator('input.ren');
  await name.fill('Session review');
  await name.press('Enter');
  await panel.locator('[data-conv-title]').filter({ hasText: 'Session review' }).waitFor();
  await panel.locator('[data-conv-new]').click();
  const prompt = await scopeReview(page, panel);
  await organizeChats(page, panel, prompt);
  await response.waitFor();
  assert.equal(await panel.locator('[data-prompt]').count(), 2);
}
