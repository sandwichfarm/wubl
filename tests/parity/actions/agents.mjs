import assert from 'node:assert/strict';
import { setupConnection } from '../upgrade/account.mjs';
import { addConversation } from '../upgrade/conversations.mjs';
import { downloadJson } from './permissions.mjs';

const connection = 'Add, edit or delete a connection (provider, key, model, media it may be sent)';
const vault = 'Encrypt, lock or unlock the keys';
const voice = "Offer a connection's model as a sound provider";
const membership = 'Put a connection on the TEAM, set AT ONCE and what sub-agents may change';
const chat = 'Open, rename, pin or delete a saved conversation';
const file = 'Export or import conversations (.json), put them in a song file';

async function soundRole(page) {
  const url = new URL('/action-provider', page.url()).href;
  const model = 'fixture-voice';
  const info = {
    id: model, architecture: { input_modalities: ['text'], output_modalities: ['text', 'audio'] },
    supported_parameters: ['tools'],
  };
  await page.route(url + '/models', route => route.fulfill({ json: { data: [info] } }), { times: 1 });
  await page.locator('[data-conn-chip]').click();
  await page.locator('[data-conn-picker] [data-conn-new]').click();
  const form = page.locator('[data-conn-form]');
  await form.locator('[data-provider]').selectOption('custom');
  await form.locator('[data-name]').fill('Voice');
  await form.locator('[data-endpoint]').fill(url);
  await form.locator('[data-model]').fill(model);
  const sound = form.locator('[data-role-sound]');
  assert.ok(await sound.isDisabled());
  await form.locator('[data-test]').click();
  await form.locator('[data-test-result]').filter({ hasText: 'key works' }).waitFor();
  await sound.check();
  await form.locator('[data-save]').click();
  await page.locator('[data-conn-card="Voice"]').waitFor();
  assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem('wubl.connections')).list.some(c =>
    c.name === 'Voice' && c.model === 'fixture-voice' && c.roles?.sound && !c.secret)));
  await page.locator('[data-conn-page] .ptop .bk').click();
}

async function providers(trace) {
  const page = trace.page;
  await trace.human([connection, vault], () => setupConnection(page), 'Create a connection and seal a synthetic key');
  if (await page.locator('[data-conn-page]').isVisible()) await page.locator('[data-connections]').click();
  await trace.human([connection, voice], () => soundRole(page), 'Offer a keyless audio model after checking its capabilities');
  await trace.human('Switch the connection a conversation uses', async () => {
    const chip = page.locator('[data-conn-chip]');
    assert.ok((await chip.innerText()).includes('Voice'));
    await chip.click();
    await page.locator('[data-conn-item="claude"]').click();
    assert.ok((await chip.innerText()).includes('claude'));
    assert.ok(!(await chip.innerText()).includes('Voice'));
  });
}

async function team(trace) {
  const page = trace.page;
  const ask = to => ({ tasks: [{ to, task: 'Review the mix' }] });
  await trace.refuse('delegate.run', ask('claude'), /nobody is on the TEAM/, 'Nobody is on the team');
  await trace.human(membership, async () => {
    await page.locator('[data-team-chip]').click();
    await page.locator('[data-team-row="claude"] input').check();
    await page.locator('[data-team-max="2"]').click();
    await page.locator('[data-team-mode="read"]').click();
    await page.locator('[data-team-chip]').click();
    await page.locator('[data-team-pop]').waitFor({ state: 'detached' });
  }, 'Allow two simultaneous read-only tasks on one connection');
  const permissions = await trace.run('delegate.team');
  assert.equal(permissions.at_once, 2);
  assert.equal(permissions.sub_agents, 'read only');
  assert.deepEqual(permissions.members.map(m => [m.name, m.role]), [['claude', 'agent']]);
  await trace.refuse('delegate.run', ask('Voice'), /no team member/, 'Cannot use an unlisted connection');
  await trace.refuse('delegate.run', { tasks: [] }, /tasks: 1 to 8/, 'No tasks');
  await trace.refuse('settings.set', { id: 'agent.team_mode', value: 'own' }, /musician's to set/,
    'Cannot grant write access to sub-agents', membership);
  assert.deepEqual(await trace.run('delegate.team'), permissions);
}

function reply(model, block) {
  return {
    id: 'msg_1', type: 'message', role: 'assistant', model, content: [block],
    stop_reason: block.type === 'text' ? 'end_turn' : 'tool_use', stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 5 },
  };
}

function checkResults(result) {
  for (const task of result.tasks) {
    assert.equal(task.state, 'done');
    assert.equal(task.answer, 'Checked.');
    assert.equal(task.steps, 2);
    assert.deepEqual(task.tools, ['get_session', 'describe_module']);
    assert.ok(Number.isFinite(task.seconds) && task.seconds >= 0);
  }
  return { ...result, tasks: result.tasks.map(task => ({ ...task, seconds: '<elapsed>' })) };
}

// Block each request at Playwright. Hold the first until both assignments have
// arrived, then ask for the session and verify its answer on the follow-up.
async function delegate(trace) {
  const { page } = trace;
  const endpoint = new URL('/upgrade-fixture/**', page.url()).href;
  const before = await trace.capture();
  const selected = [1, 2].map(n => ({ to: 'claude', task: 'Check track ' + n, tracks: [n] }));
  const two = Promise.withResolvers();
  let starts = 0, reviewed = 0, refusals = 0;
  let timeout = false;
  let allowed = true;
  await page.route(endpoint, async route => {
    const body = route.request().postDataJSON();
    const names = body.tools.map(t => t.name);
    allowed &&= ['get_session', 'describe_module'].every(n => names.includes(n))
      && !['track', 'transport', 'delegate', 'settings'].some(n => names.includes(n));
    const result = body.messages.at(-1).content.find(b => b.type === 'tool_result');
    if (!result) {
      if (++starts === 2) two.resolve();
      await two.promise;
      const call = { type: 'tool_use', id: 'read_1', name: 'get_session', input: {} };
      const request = reply(body.model, call);
      request.content.push({ type: 'tool_use', id: 'read_2', name: 'describe_module', input: { track: 0, chain: 0 } });
      return route.fulfill({ json: request });
    }
    const song = JSON.parse(result.content);
    if (!result.is_error && song.bpm === before.project.bpm && song.tracks?.length === before.project.tracks.length) reviewed++;
    const invalid = body.messages.at(-1).content.find(b => b.tool_use_id === 'read_2');
    if (invalid?.is_error && /track/.test(JSON.parse(invalid.content).error)) refusals++;
    return route.fulfill({ json: reply(body.model, { type: 'text', text: 'Checked.' }) });
  });
  const timer = setTimeout(() => { if (!starts || starts < 2) timeout = true; two.resolve(); }, 5000);
  try {
    const output = await trace.run('delegate.run', { tasks: selected }, undefined, checkResults);
    assert.deepEqual(output.tasks.map(({ to, task, tracks }) => ({ to, task, tracks })), selected);
    assert.deepEqual([starts, reviewed, refusals, allowed, timeout], [2, 2, 2, true, false]);
    const after = await trace.capture();
    assert.deepEqual(after.project, before.project);
    assert.deepEqual(after.history, before.history);
  } finally {
    clearTimeout(timer);
    await page.unroute(endpoint);
  }
}

// Only the port enforces the advertised sub-agent tool set during dispatch.
// The provider can return more than one tool result in a single model turn.
async function restrictedTeam(trace) {
  if (!trace.ported) return;
  const { page } = trace;
  const endpoint = new URL('/upgrade-fixture/**', page.url()).href;
  const before = await trace.capture();
  const calls = [
    { type: 'tool_use', id: 'deny_1', name: 'track', input: { action: 'rename', track: 1, name: 'BLOCKED' } },
    { type: 'tool_use', id: 'deny_2', name: 'delegate', input: { action: 'team' } },
  ];
  let denials = [];
  await page.route(endpoint, route => {
    const body = route.request().postDataJSON();
    const results = body.messages.at(-1).content.filter(b => b.type === 'tool_result');
    const answer = reply(body.model, { type: 'text', text: 'Finished.' });
    if (!results.length) return route.fulfill({ json: { ...answer, stop_reason: 'tool_use', content: calls } });
    denials = results.filter(r => r.is_error && /unavailable to this sub-agent/.test(JSON.parse(r.content).error))
      .map(r => r.tool_use_id);
    return route.fulfill({ json: answer });
  });
  try {
    const output = await trace.call('delegate', { action: 'run', tasks: [{ to: 'claude', task: 'Read only' }] });
    assert.equal(output.tasks?.[0]?.state, 'done');
    assert.deepEqual(denials, calls.map(c => c.id));
    assert.deepEqual(await trace.capture(), before);
    for (const call of calls) trace.extra.push({ after: trace.steps.length, selector: call.name + '.' + call.input.action,
      detail: 'Read-only team does not dispatch ' + call.name });
  } finally {
    await page.unroute(endpoint);
  }
}

async function turn(trace) {
  const { page } = trace;
  const before = await trace.capture();
  const endpoint = new URL('/upgrade-fixture/**', page.url()).href;
  let edits = 0, nudges = 0;
  await page.route(endpoint, route => {
    const body = route.request().postDataJSON();
    const content = body.messages.at(-1).content;
    if (JSON.stringify(content).includes('[AUTOPILOT:')) {
      nudges++;
      return route.fulfill({ json: reply(body.model, { type: 'text', text: 'Ready to review.' }) });
    }
    const results = Array.isArray(content) ? content.filter(b => b.type === 'tool_result') : [];
    if (results.length) {
      edits += results.filter(r => !r.is_error).length;
      return route.fulfill({ json: reply(body.model, { type: 'text', text: 'Tempo and name changed.' }) });
    }
    const json = reply(body.model, {
      type: 'tool_use', id: 'step_1', name: 'transport', input: { action: 'tempo', bpm: 107 },
    });
    json.content.push({ type: 'tool_use', id: 'step_2', name: 'track', input: { action: 'rename', track: 1, name: 'Pulse' } });
    return route.fulfill({ json });
  });
  try {
    const prompt = page.getByLabel('Message the agent');
    await prompt.fill('Set 107 BPM and rename the first track Pulse.');
    await prompt.press('Enter');
    const card = page.locator('[data-turn]');
    await card.locator('[data-undo-turn]').waitFor({ timeout: 10000 });
    const changed = await trace.capture();
    assert.equal(edits, 2);
    assert.equal(nudges, 1);
    assert.equal(changed.undo, before.undo + 2);
    assert.equal(changed.project.bpm, 107);
    assert.equal(changed.project.tracks[0].name, 'PULSE');
    assert.deepEqual(changed.history.slice(-2).map(h => h.actor), ['agent', 'agent']);
    const undo = () => card.locator('[data-undo-turn]').click();
    const reset = await trace.human('Undo an agent turn', undo, 'Undo a two-edit turn with one click');
    assert.deepEqual(reset.project, before.project);
    assert.equal(reset.undo, before.undo);
    await card.locator('[data-redo-turn]').click();
    assert.deepEqual((await trace.capture()).project, changed.project);
    await undo();
    assert.deepEqual((await trace.capture()).project, before.project);
  } finally {
    await page.unroute(endpoint);
  }
}

async function conversations(trace) {
  const { page } = trace;
  const menu = async (title, name) => {
    await page.getByRole('button', { name: title + ' menu', exact: true }).click();
    await page.getByRole('menuitem', { name }).click();
  };
  const entry = page.locator('[data-conv="Mix note 1"]');
  const next = page.locator('[data-conv="Take review"]');
  await trace.human(file, () => addConversation(page, 1), 'Import a local conversation JSON file');
  await trace.human(chat, async () => {
    await menu('Mix note 1', /^Pin/);
    await entry.locator('.ttl').filter({ hasText: '📌' }).waitFor();
    await menu('Mix note 1', /^Rename/);
    await entry.locator('.ren').fill('Take review');
    await entry.locator('.ren').press('Enter');
    await next.locator('.ttl').filter({ hasText: '📌' }).waitFor();
  }, 'Pin and rename a saved conversation');
  await trace.human(file, async () => {
    const { body } = await downloadJson(page, () => menu('Take review', /^Export as JSON/));
    assert.equal(body.format, 'wubl-agent-conversation/1');
    assert.equal(body.title, 'Take review');
    assert.deepEqual(body.entries.map(e => e.text), ['Where is take 1?', 'Listen to scene 1.']);
  }, 'Read the exported chat file and verify both messages');
  await trace.human(chat, async () => {
    await next.click();
    await page.locator('[data-conv-title]').filter({ hasText: 'Take review' }).waitFor();
    await page.locator('[data-conv-list]').click();
    await menu('Take review', /^Delete/);
    await next.waitFor({ state: 'detached' });
    await page.locator('[data-conv-list]').click();
  }, 'Open and delete the saved conversation');
}

async function removeAndLock(trace) {
  const { page } = trace;
  await trace.human(connection, async () => {
    await page.locator('[data-connections]').click();
    await page.locator('[data-conn-card="Voice"]').dblclick();
    await page.locator('[data-conn-form]').getByRole('button', { name: 'DELETE', exact: true }).click();
    await page.locator('[data-delete-yes]').click();
    await page.locator('[data-conn-card="claude"]').waitFor();
    assert.equal(await page.locator('[data-conn-card]').count(), 1);
  }, 'Delete a synthetic audio connection with confirmation');
  await trace.human(vault, async () => {
    await page.locator('[data-lock-now]').click();
    await page.locator('[data-locked]').waitFor();
    await page.locator('[data-connections]').click();
  }, 'Lock the credential vault from Connections');
}

export async function agents(trace) {
  await providers(trace);
  await team(trace);
  await delegate(trace);
  await restrictedTeam(trace);
  await turn(trace);
  await conversations(trace);
  await removeAndLock(trace);
}
