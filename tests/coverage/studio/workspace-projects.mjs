import assert from 'node:assert/strict';
import { dismiss, download, fileButton, fileMenu, find, ready } from './workspace-commands.mjs';

const projectId = page => page.evaluate(() => localStorage.getItem('wubl.openProject'));
const projects = page => page.getByRole('dialog', { name: 'Projects', exact: true });

async function fileNavigation(page) {
  await fileButton(page).click();
  const first = page.getByRole('menuitem', { name: /^New project/ });
  await first.focus();
  await page.keyboard.press('ArrowUp');
  assert.match(await page.locator(':focus').innerText(), /^Export/);
  await page.keyboard.press('ArrowDown');
  assert.ok(await first.evaluate(el => el.matches(':focus')));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.locator('[data-submenu="New from"] :focus').waitFor();
  assert.equal(await page.locator(':focus').innerText(), 'Empty song');
  await page.keyboard.press('ArrowLeft');
  assert.match(await page.locator(':focus').innerText(), /^New from/);
  assert.equal(await page.locator('[data-submenu]').count(), 0);
  await page.keyboard.press('Escape');
}

async function startFromProjects(page, label, name, preset) {
  const previous = await projectId(page);
  await find(page, 'Projects…');
  const dialog = projects(page);
  await dialog.getByRole('button', { name: /NEW/ }).click();
  await dialog.getByRole('menuitem', { name: label }).click();
  await dialog.waitFor({ state: 'hidden' });
  await ready(page, name);
  const id = await projectId(page);
  assert.ok(id && id !== previous);
  if (preset) assert.equal(await page.evaluate(() => window.__wubl.preset), preset);
  return id;
}

async function openSaved(page) {
  const demo = await startFromProjects(page, 'Demo song', 'late tram home', 'ARRANGE');
  const starter = await startFromProjects(page, 'Starter groove', 'first wubl', 'COMPOSE');
  await find(page, 'Projects…');
  const dialog = projects(page);
  const row = dialog.locator('[data-project="late tram home"]').first();
  await row.click();
  assert.ok(await page.evaluate(() => window.scratch.estimates > 0));
  assert.equal(await dialog.locator('.foot').innerText(), 'stored in this browser');
  await dialog.getByRole('button', { name: 'SHARE', exact: true }).click();
  await page.waitForFunction(() => window.scratch.text.length > 0);
  const shared = JSON.parse(await page.evaluate(() => window.scratch.text));
  assert.equal(shared.name, 'late tram home');
  assert.equal(await projectId(page), starter);
  await row.dblclick();
  await dialog.waitFor({ state: 'hidden' });
  await ready(page, shared.name);
  assert.equal(await projectId(page), demo);
  assert.deepEqual(await page.evaluate(() => window.__wubl.project.tracks), shared.tracks);
}

// Persistence belongs to the browser profile. An interrupted or denied
// request must leave the song under inspection selected without opening it.
async function retryPersistence(page) {
  const restore = await page.evaluateHandle(() => {
    const storage = navigator.storage;
    const estimate = storage.estimate;
    let attempts = 0;
    storage.estimate = async () => ({ usage: 1500000, quota: 3000000000 });
    storage.persisted = async () => attempts >= 3;
    storage.persist = async () => {
      if (++attempts === 1) throw new DOMException('Storage request interrupted', 'AbortError');
      return attempts >= 3;
    };
    return () => {
      storage.estimate = estimate;
      delete storage.persisted;
      delete storage.persist;
    };
  });
  const current = await projectId(page);
  const dialog = projects(page);
  try {
    await find(page, 'Projects…');
    const other = dialog.locator('[data-project="first wubl"]').first();
    await other.click();
    const foot = dialog.locator('.foot');
    const ask = foot.getByRole('button', { name: 'PERSIST' });
    await ask.click();
    await page.waitForFunction(() => window.__wubl.status === 'Storage request interrupted');
    await ask.click();
    await page.waitForFunction(() => window.__wubl.status.startsWith('the browser said no'));
    assert.match(await foot.innerText(), /1\.5 MB of 3\.0 GB.*may clear this storage/s);
    assert.ok(await other.evaluate(row => row.classList.contains('sel')));
    await ask.click();
    await foot.getByText('the browser keeps this storage').waitFor();
    assert.match(await page.evaluate(() => window.__wubl.status), /this browser will keep wubl's storage/);
    assert.equal(await ask.count(), 0);
    assert.ok(await other.evaluate(row => row.classList.contains('sel')));
    assert.equal(await projectId(page), current);
    await dismiss(page, dialog);
    await find(page, 'Projects…');
    await foot.getByText('the browser keeps this storage').waitFor();
    assert.equal(await ask.count(), 0);
    await dismiss(page, dialog);
  } finally {
    await restore.evaluate(release => release());
    await restore.dispose();
  }
}

async function fileCommands(page) {
  const song = await page.evaluate(() => window.__wubl.project);
  const plain = await download(page, () => fileMenu(page, 'Song file (.wubl)', 'Export'));
  assert.match(plain.name, /\.wubl\.json$/);
  // The song format trims trailing unnamed scenes, retaining at least eight.
  const expected = JSON.parse(JSON.stringify(song));
  expected.scenes.length = 8;
  for (const track of expected.tracks) track.slots.length = 8;
  assert.deepEqual(JSON.parse(plain.bytes), expected);
  // There are no conversations to include in this profile, so the file stays plain JSON.
  const withChats = await download(page, () => find(page, 'Export song file with agent conversations (.wubl.zip)'));
  assert.deepEqual(withChats, plain);
  for (const [command, types] of [
    ['Import song file (.wubl.zip, .wubl.json)…', ['.json', '.zip']],
    ['Import sample…', ['audio/*', '.wav']],
  ]) {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), find(page, command)]);
    const accept = (await chooser.element().getAttribute('accept')).split(',');
    assert.ok(types.every(t => accept.includes(t)));
    await chooser.setFiles([]);
    assert.deepEqual(await page.evaluate(() => window.__wubl.project), song);
  }
  const rejected = await fileButton(page).evaluate(button => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['empty'], 'intro.wav', { type: 'audio/wav' }));
    return !button.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
  });
  assert.equal(rejected, true);
  await page.getByText('drop audio on a GROOVE cell, a timeline lane or the BROWSER', { exact: true }).waitFor();
}

export async function workspaceProjects(page) {
  await fileNavigation(page);
  await fileMenu(page, 'Empty song', 'New from');
  await ready(page, 'untitled');
  const original = await projectId(page);
  const tracks = await page.evaluate(() => window.__wubl.project.tracks);
  await fileMenu(page, 'Copy of this project', 'New from');
  await page.waitForFunction(id => localStorage.getItem('wubl.openProject') !== id, original);
  await ready(page, 'untitled');
  assert.deepEqual(await page.evaluate(() => window.__wubl.project.tracks), tracks);
  await openSaved(page);
  await retryPersistence(page);
  await startFromProjects(page, 'Empty song', 'untitled');
  await fileMenu(page, 'Starter groove', 'New from');
  await ready(page, 'first wubl');
  await fileCommands(page);
}
