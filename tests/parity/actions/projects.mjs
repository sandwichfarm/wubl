import assert from 'node:assert/strict';
import { ready } from '../../../apps/desktop/test/session.mjs';

const info = "Read the project info (title, authors, tags, about, and the song's bpm, key, length, tracks…)";
const search = 'List and search saved projects';
const filter = 'Filter projects by tag or bpm; sort them';

function library(result) {
  return JSON.parse(JSON.stringify(result, (key, value) => {
    if (['at', 'updated', 'created'].includes(key) && typeof value === 'string') {
      assert.equal(new Date(value).toISOString(), value);
      return '<' + key + '>';
    }
    return value;
  }));
}

async function metadata(trace) {
  const song = (await trace.capture()).project;
  const fields = { title: 'After hours', about: 'Late night rehearsal', authors: ['Ada', 'Jo'], tags: ['house', 'draft'] };
  const change = await trace.run('project_info.set', { fields }, undefined, library);
  assert.deepEqual(change.changed, Object.keys(fields));
  for (const [k, value] of Object.entries(fields)) assert.deepEqual(change[k], value);
  await trace.refuse('project_info.set', { fields: { authors: ['Jo'] } }, /not remove one/, 'Cannot remove the other author');
  await trace.refuse('project_info.set', { fields: { bpm: 142 } }, /comes from the song/, 'Tempo is read only in metadata');
  const current = await trace.run('project_info.get', {}, info, library);
  assert.equal(current.id, (await trace.capture()).openId);
  assert.equal(current.license, song.meta.license);
  assert.equal(Date.parse(current.created), song.meta.created);
  assert.ok(Date.parse(current.updated) >= Date.parse(current.created));
  assert.deepEqual(current.authors, fields.authors);
  assert.equal(current.song.bpm, song.bpm);
  assert.equal(current.song.tracks, song.tracks.filter(t => !t.group).length);
  await trace.human('See whether the song is saved into its project', async () => {
    await trace.page.locator('[data-save-state="saved"]').waitFor();
    assert.ok(await trace.page.evaluate(() => window.__wubl.saveState === 'saved'));
  }, 'Check the FILE indicator after editing project info');
  return current;
}

async function versions(trace, { id, title }) {
  const version = async label => (await trace.run('projects.save_version', { label })).saved;
  const first = await version('First take');
  const before = (await trace.capture()).project;
  await trace.run('track.rename', { track: 1, name: 'TAKE 2' });
  const second = await version('Second take');
  assert.deepEqual([first.version, second.version], [1, 2]);
  const list = await trace.run('projects.list_versions', { id }, undefined, library);
  assert.equal(list.name, title);
  assert.equal(list.id, id);
  assert.ok(list.open);
  assert.deepEqual(list.versions.map(({ version, label }) => ({ version, label })), [second, first]);
  assert.ok(Date.parse(list.versions[0].at) >= Date.parse(list.versions[1].at));
  await trace.refuse('projects.restore_version', { id, version: 3 }, /has no v3/, 'Cannot restore a nonexistent version');
  await trace.run('projects.restore_version', { id, version: 1 });
  assert.deepEqual((await trace.capture()).project, before);
}

async function collection(trace, { id, title, song }) {
  const select = async (input, rows = search) => (await trace.run('projects.list', input, rows, library)).projects;
  const found = await select({ query: 'second take' });
  assert.deepEqual(found.map(p => p.id), [id]);
  const fork = await trace.run('projects.duplicate', { id, name: 'New mix' }, undefined, library);
  const copy = fork.created;
  assert.ok(!copy.open);
  assert.notEqual(copy.id, id);
  assert.deepEqual(copy.versions, []);
  const rename = await trace.run('projects.rename', { id: copy.id, name: 'New mix 2' }, undefined, library);
  assert.equal(rename.renamed.name, 'New mix 2');
  const byTag = await select({ tag: ['HOUSE', 'draft'], bpm: [song.bpm + 1, song.bpm] }, filter);
  assert.deepEqual(byTag.map(p => p.name), ['New mix 2', title]);
  assert.deepEqual(await select({ tag: 'draft', bpm: [song.bpm + 1, song.bpm + 4] }, filter), []);
  const empty = await trace.run('projects.new', { name: 'Interlude' }, undefined, library);
  assert.ok(empty.created.open);
  assert.equal((await trace.capture()).project.name, 'Interlude');
  const opened = await trace.run('projects.open', { id: copy.id }, 'Open a saved project', library);
  assert.ok(opened.opened.open);
  assert.equal(opened.opened.name, 'New mix 2');
  await trace.human('Open a recent project', async () => {
    const page = trace.page;
    await page.getByRole('button', { name: /^FILE/ }).click();
    await page.getByRole('menuitem', { name: /^Recent/ }).hover();
    await page.getByRole('menuitem', { name: /^After hours/ }).click();
    await page.waitForFunction(title => window.__wubl.project.name === title, title);
  }, 'FILE › Recent › After hours');
  assert.equal((await trace.capture()).openId, id);
  const removed = await trace.run('projects.delete', { id: copy.id });
  assert.equal(removed.deleted, 'New mix 2');
  assert.deepEqual(await select({ query: 'New mix' }), []);
}

function checkedFile(result) {
  const json = JSON.parse(result.json);
  assert.equal(JSON.stringify(json, null, 1), result.json);
  assert.equal(Buffer.byteLength(result.json), result.bytes);
  return { ...result, json };
}

async function templates(trace) {
  const saved = await trace.run('project.save', { download: false }, undefined, checkedFile);
  assert.equal(JSON.parse(saved.json).name, 'After hours');
  await trace.refuse('project.open', { json: saved.json, data: 'AA==' }, /takes one of/, 'Ambiguous song source');
  const empty = await trace.run('project.new');
  assert.equal(empty.tracks, 0);
  const loaded = await trace.run('project.open', { json: saved.json });
  assert.equal(loaded.name, 'After hours');
  assert.equal(loaded.skipped, 0);
  assert.deepEqual(loaded.refused, []);
  const reopened = await trace.run('project.save', { download: false }, undefined, checkedFile);
  assert.deepEqual(JSON.parse(reopened.json), JSON.parse(saved.json));
  const demo = await trace.run('project.demo');
  assert.equal(demo.name, 'late tram home');
  await ready(trace.page, 16);
  await starterAgain(trace);
}

export async function starterAgain(trace) {
  const starter = await trace.run('project.starter');
  assert.equal(starter.name, 'first wubl');
  await ready(trace.page, 7);
  const views = ['Centre / bottom / right view', 'Open, close, maximise panes; focus'];
  await trace.run('layout', { right_open: true, right: 'agent' }, views);
}

export async function projects(trace) {
  const current = await metadata(trace);
  await versions(trace, current);
  await collection(trace, current);
  await templates(trace);
}
