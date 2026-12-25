import assert from 'node:assert/strict';

const modeAction = 'Pick what the agent may do (suggest, assist, collaborate, autopilot)';
const settingsAction = "Change the agent's own limits, connections, keys or the sound policy";
const locksAction = 'Lock a track, clip, module or param from agents';
const proposalAction = 'Accept / reject one proposal, or all';

async function mode(trace, name) {
  const state = await trace.human(modeAction, () =>
    trace.page.locator('[data-agent-mode] [data-mode="' + name + '"]').click(), 'Mode ' + name);
  assert.equal(state.mode, name);
}

async function scope(trace) {
  const buttons = trace.page.locator('[data-agent-scope] button');
  const scope = async (position, action) => trace.human(modeAction, () => buttons.nth(position).click(), action);
  await mode(trace, 'suggest');
  const modeInfo = await trace.run('settings.get', { id: 'agent.mode' });
  assert.equal(modeInfo.value, 'suggest');
  await trace.refuse('track.rename', { track: 1, name: 'SUGGEST' }, /SUGGEST/, 'Suggestion cannot rename');
  await trace.refuse('transport.tempo', { bpm: 142 }, /SUGGEST/, 'Transport cannot bypass suggestion mode');
  await trace.run('select', { track: 1 }, 'Select a track');
  await mode(trace, 'assist');
  const empty = await scope(0, 'Unpick the selected track');
  assert.deepEqual(empty.scope, []);
  const rename = { track: 2, name: 'PICKED' };
  await trace.refuse('track.rename', rename, /no tracks picked/, 'No assisted tracks');
  const picked = await scope(1, 'Allow just track 2');
  assert.deepEqual(picked.scope, [picked.project.tracks[1].id]);
  await trace.run('track.rename', rename);
  assert.equal((await trace.capture()).project.tracks[1].name, rename.name);
  await trace.refuse('track.rename', { ...rename, track: 3 }, /outside/, 'Unpicked track');
  await trace.refuse('transport.tempo', { bpm: 93 }, /outside/, 'Song-wide tempo');
}

async function proposals(trace) {
  await mode(trace, 'collaborate');
  const click = selector => () => trace.page.locator(selector).click();
  const earlier = await trace.capture();
  const change = await trace.run('transport.tempo', { bpm: 131 }, 'Set tempo');
  const id = change.proposal.id;
  assert.equal((await trace.run('proposals')).pending, 1);
  const audition = 'A/B a proposal (hear the project without it)';
  const toggle = click('[data-proposal-ab="' + id + '"]');
  const before = await trace.human(audition, toggle, 'Audition without tempo proposal');
  assert.deepEqual(before.project, earlier.project);
  await trace.refuse('track.rename', { track: 3, name: 'Blocked' }, /auditioning/, 'Audition blocks new proposals');
  assert.equal((await trace.human(audition, toggle, 'Return to proposed tempo')).project.bpm, 131);
  const reject = await trace.human(proposalAction, click('[data-proposal-reject="' + id + '"]'), 'Reject proposed tempo');
  assert.equal(reject.project.bpm, earlier.project.bpm);
  const undo = await trace.human('Take back the last accept or reject', click('[data-proposals-undo]'));
  assert.equal(undo.project.bpm, 131);
  const accepted = await trace.human(proposalAction, click('[data-proposal-accept="' + id + '"]'), 'Accept proposed tempo');
  assert.equal(accepted.proposals.at(-1).status, 'accepted');
  assert.equal((await trace.run('proposals')).pending, 0);
  const first = await trace.run('track.rename', { track: 3, name: 'HARMONY' });
  await trace.run('track.rename', { track: 3, name: 'CHORDS' });
  const edited = await trace.capture();
  assert.equal((await trace.run('proposals')).pending, 2);
  const blocked = await trace.human(proposalAction, async () => {
    await click('[data-proposal-reject="' + first.proposal.id + '"]')();
    const error = trace.page.locator('[data-proposals-error]');
    await error.waitFor();
    assert.match(await error.innerText(), /a later change builds on it/);
  }, 'Cannot reject an edit under a later dependent change', 'denial');
  assert.deepEqual(blocked, edited);
  const revert = await trace.human(proposalAction, click('[data-proposals-reject-all]'), 'Reject both track changes');
  assert.deepEqual(revert.project, accepted.project);
  const restored = await trace.human('Take back the last accept or reject', click('[data-proposals-undo]'));
  assert.deepEqual(restored.project, edited.project);
  const both = await trace.human(proposalAction, click('[data-proposals-accept-all]'), 'Accept both track changes');
  assert.deepEqual(both.proposals.slice(-2).map(p => p.status), ['accepted', 'accepted']);
  assert.equal((await trace.run('proposals')).pending, 0);
}

async function reviewLimit(trace) {
  const earlier = await trace.capture();
  for (let i = 1; i <= 12; i++) {
    const next = await trace.run('track.rename', { track: 4, name: 'Layer ' + i });
    assert.equal(next.proposal.status, 'pending');
  }
  assert.equal((await trace.run('proposals')).pending, 12);
  await trace.refuse('track.rename', { track: 4, name: 'EXTRA' }, /12 of your changes wait/, 'Require musician review');
  const rejected = await trace.human(proposalAction, async () => {
    await trace.page.locator('[data-proposals-reject-all]').click();
    await trace.page.locator('[data-proposals-summary]').waitFor({ state: 'detached' });
  }, 'Reject twelve dependent changes');
  assert.deepEqual(rejected.project, earlier.project);
  assert.equal((await trace.run('proposals')).pending, 0);
}

async function settings(trace) {
  const { sections } = await trace.run('settings.list');
  assert.ok(!sections.some(section => section.id === 'sound'));
  const get = id => trace.run('settings.get', { id });
  assert.equal((await get('agent.mode')).access, 'read');
  const endpoint = sections.find(s => s.id === 'connect').settings.find(s => s.value === true);
  assert.equal(endpoint.access, 'read');
  await trace.refuse('settings.set', { id: endpoint.id, value: false }, /musician's to set/, 'Cannot change endpoint', settingsAction);
  assert.equal((await get(endpoint.id)).value, true);
  await trace.refuse('settings.set', { id: 'agent.mode', value: 'assist' }, /musician's to set/, 'Cannot change agent mode', settingsAction);
  await trace.refuse('settings.get', { id: 'sound.auto_approve' }, /no setting/, 'No access to sound policy', settingsAction);
  await trace.refuse('settings.set', { id: 'sound.auto_approve', value: true }, /no setting/, 'No self approval', settingsAction);
  const before = await trace.capture();
  const id = 'keys.octave';
  const value = before.controls.octave === 6 ? 4 : 6;
  await trace.run('settings.set', { id, value });
  assert.equal((await get(id)).value, value);
  assert.equal((await trace.capture()).undo, before.undo);
  const reverted = await trace.human('Put back a change an agent made to a setting', () => trace.setting(id, async row => {
    const change = row.locator('[data-settings-byagent]');
    await change.getByRole('button', { name: 'REVERT' }).click();
    await change.waitFor({ state: 'detached' });
  }));
  assert.deepEqual(reverted.controls, before.controls);
  assert.equal((await get(id)).value, before.controls.octave);
}

async function sidebar(trace, name) {
  const action = ['Finder, keyboard help', 'Centre / bottom / right view'];
  const state = await trace.human(action, () => trace.find('Sidebar: ' + name), 'Open ' + name + ' from Finder');
  assert.equal(state.views.right, name.toLowerCase());
}

async function briefLock(trace, id, label, on) {
  const group = trace.page.locator('[data-brief] .locks');
  const button = on ? group.getByText('+ ' + label, { exact: true }) : group.getByTitle('Unlock');
  const state = await trace.human(locksAction, () => button.click(), (on ? 'Lock ' : 'Unlock ') + label);
  assert.equal(state.project.context?.locks?.includes(id) ?? false, on);
}

async function projectLocks(trace) {
  const protect = async (id, deny) => {
    await briefLock(trace, id, id.toUpperCase(), true);
    await deny();
    await briefLock(trace, id, id.toUpperCase(), false);
  };
  await protect('arrangement', () =>
    trace.refuse('timeline.add_marker', { bar: 2, name: 'TEST' }, /arrangement is locked/, 'Marker blocked'));
  await protect('brief', () =>
    trace.refuse('brief.set', { fields: { title: 'Untitled' } }, /brief is locked/, 'Brief blocked'));
  await protect('info', () =>
    trace.refuse('project_info.set', { fields: { title: 'Test' } }, /project info is locked/, 'Title blocked'));
  await trace.refuse('project_info.set', { fields: { license: 'CC0-1.0' } }, /licence is the musician/, 'License choice');
}

async function clipLocks(trace, lock) {
  const { tracks } = (await trace.capture()).project;
  const single = tracks[0].slots[0].id;
  const shared = tracks[1].slots[1].id;
  const occurrences = id => tracks.flatMap(t => t.slots.filter(c => c?.id === id)).length;
  assert.equal(occurrences(single), 1);
  assert.equal(occurrences(shared), 2);
  assert.equal(tracks[1].slots[2].id, shared);
  await lock(single, true, 'clip');
  await trace.refuse('clip.rename', { track: 1, slot: 1, name: 'DENIED' }, /clip .* locked/, 'Clip lock', locksAction);
  await lock(single, false, 'clip');
  await lock(shared, true, 'shared clip');
  // The reference protected only the final occurrence of a clip ID. Check both
  // on the port without accepting the earlier behavior as a valid outcome.
  for (const slot of [2, 3]) {
    const target = { track: 2, slot };
    await trace.run('select', target, 'Select a clip slot');
    await trace.candidateDenial('clip.rename', { ...target, name: 'DENIED' }, /clip .* locked/, 'Shared clip, slot ' + slot);
  }
  await lock(shared, false, 'shared clip');
}

async function locks(trace) {
  const track = (await trace.capture()).project.tracks[1];
  const where = { track: 2, chain: 0 };
  const module = await trace.run('describe_module', where, 'Read params');
  const param = module.params.find(p => p.min < p.max);
  const value = param.value === param.min ? param.max : param.min;
  const target = { ...where, param: param.id };
  const lock = async (id, on, what) => {
    const apply = () => trace.page.evaluate(([key, enabled]) => window.__wubl.setLock(key, enabled), [id, on]);
    const state = await trace.human(locksAction, apply, (on ? 'Lock ' : 'Unlock ') + what, 'store');
    assert.equal(state.project.context?.locks?.includes(id) ?? false, on);
  };
  await briefLock(trace, track.id, track.name, true);
  assert.deepEqual((await trace.run('brief.get')).locked, ['track 2 PICKED']);
  await trace.refuse('track.rename', { track: 2, name: 'DENIED' }, /track .* locked/, 'Track lock', locksAction);
  await trace.refuse('history.undo', {}, /locks are the musician/, 'Cannot undo a lock', locksAction);
  await lock(track.instrument.id, true, 'module under track lock');
  await trace.refuse('set_param', { ...target, value }, /track .* locked/, 'Report the earlier track lock', locksAction);
  await lock(track.instrument.id, false, 'module under track lock');
  await briefLock(trace, track.id, track.name, false);
  await clipLocks(trace, lock);
  await lock(track.instrument.id, true, 'module');
  await trace.refuse('set_param', { ...target, value }, /module .* locked/, 'Module lock', locksAction);
  await briefLock(trace, track.id, track.name, true);
  await trace.refuse('set_param', { ...target, value }, /module .* locked/, 'Report the earlier module lock', locksAction);
  await lock(track.instrument.id, false, 'module');
  await briefLock(trace, track.id, track.name, false);
  const key = track.instrument.id + ':' + param.id;
  await lock(key, true, 'parameter');
  await trace.refuse('set_param', { ...target, value }, /parameter .* locked/, 'Parameter lock', locksAction);
  const points = [{ bar: 1, value }, { bar: 2, value: param.value }];
  await trace.refuse('automation.set_points', { ...target, points }, /parameter .* locked/, 'Automation lock', locksAction);
  await lock(key, false, 'parameter');
  await trace.run('set_param', { ...target, value }, 'Turn a param');
  await trace.run('automation.set_points', { ...target, points }, 'Add, move, delete automation points');
  await trace.run('automation.clear', target);
}

async function batches(trace) {
  const operations = [
    { tool: 'track', input: { action: 'rename', track: 3, name: 'TRIAD' } },
    { tool: 'transport', input: { action: 'tempo', bpm: 118 } },
  ];
  await briefLock(trace, 'tempo', 'TEMPO', true);
  await trace.refuse('batch_edit', { operations }, /operation 2 .*tempo is locked/, 'Rollback first operation');
  await trace.refuse('set_studio', { swing: 15 }, /tempo is locked/, 'Tempo lock protects swing');
  await trace.refuse('tempo.add', { bar: 3, bpm: 86 }, /tempo is locked/, 'Tempo lock protects map');
  await briefLock(trace, 'tempo', 'TEMPO', false);
  const before = await trace.capture();
  const draft = [operations[0], { tool: 'track', input: { action: 'rename', track: 4, name: 'PAD TWO' } }];
  const dryRun = await trace.run('batch_edit', { operations: draft, dry_run: true });
  assert.ok(dryRun.dry_run);
  assert.deepEqual(await trace.capture(), before);
  const applied = await trace.run('batch_edit', { operations, label: 'New shape' });
  assert.equal(applied.operations, 2);
  const after = await trace.capture();
  assert.equal(after.undo, before.undo + 1);
  assert.equal(after.project.bpm, 118);
  assert.equal(after.project.tracks[2].name, 'TRIAD');
  const list = await trace.run('history.list');
  assert.equal(list.steps.at(-1).label, 'New shape');
  await trace.run('history.undo');
  assert.deepEqual((await trace.capture()).project, before.project);
  await trace.run('history.redo');
  assert.deepEqual((await trace.capture()).project, after.project);
  await trace.run('history.goto', { step: before.undo }, 'Jump to a step');
  assert.deepEqual((await trace.capture()).project, before.project);
  await trace.run('history.goto', { step: after.undo }, 'Jump to a step');
  assert.deepEqual((await trace.capture()).project, after.project);
}

export async function authority(trace) {
  await scope(trace);
  await proposals(trace);
  await reviewLimit(trace);
  await mode(trace, 'autopilot');
  await settings(trace);
  await sidebar(trace, 'BRIEF');
  await projectLocks(trace);
  await locks(trace);
  await batches(trace);
  await sidebar(trace, 'AGENT');
}
