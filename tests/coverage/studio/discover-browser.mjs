import assert from 'node:assert/strict';
import { find, shortcut } from './workspace-commands.mjs';
import { wav } from './discover-network.mjs';

const kind = page => page.evaluate(() => window.__wubl.selectedTrack.instrument.kind);

async function chooseBundled(page, browser) {
  const rows = browser.locator('button.row[data-menu]');
  const names = await rows.locator('.n').allTextContents();
  await browser.getByText('INSTRUMENTS', { exact: true }).click();
  const current = browser.locator('button.row.cur .n');
  await page.keyboard.press('ArrowDown');
  assert.equal(await current.innerText(), names[1]);
  await page.keyboard.press('ArrowRight');
  assert.equal(await current.innerText(), names[1]);
  await page.keyboard.press('ArrowUp');
  assert.equal(await current.innerText(), names[0]);
  await page.keyboard.press('Enter');
  assert.doesNotMatch(await kind(page), /^naddr/);
  const old = await kind(page);
  await rows.nth(1).click({ button: 'right' });
  await page.getByRole('menuitem').filter({ hasText: /Replace .*instrument/ }).click();
  assert.notEqual(await kind(page), old);
}

async function applySaved(page, browser) {
  const search = browser.getByRole('searchbox');
  await search.fill('no such instrument');
  await browser.getByText('nothing matches').waitFor();
  await search.fill('Cedar');
  const apply = browser.locator('button[title^="Apply CEDAR"]');
  await apply.click();
  assert.match(await page.evaluate(() => window.__wubl.status), /has no FUZZSAW/);
  await search.fill('FUZZSAW');
  await browser.locator('button.hn:not([title^="Apply"])').click();
  await page.waitForFunction(() => window.__wubl.hello(window.__wubl.selectedTrack.instrument)?.name === 'FUZZSAW');
  await apply.click();
  assert.equal(await page.evaluate(() => window.__wubl.selectedTrack.instrument.params.cutoff), 560);
  await search.press('Escape');
  assert.equal(await search.inputValue(), '');
}

export async function browse(page) {
  const browser = page.getByRole('region', { name: 'Browser', exact: true });
  const address = await kind(page);
  await chooseBundled(page, browser);
  await applySaved(page, browser);
  const field = browser.getByRole('textbox', { name: 'Module address' });
  await field.fill('invalid');
  await field.press('Enter');
  await browser.locator('[role="status"].fail').waitFor();
  assert.equal(await field.inputValue(), 'invalid');
  await browser.getByRole('button', { name: 'Dismiss' }).click();
  await field.fill(address);
  await browser.getByRole('button', { name: 'LOAD', exact: true }).click();
  await browser.locator('[role="status"].ok').waitFor();
  assert.equal(await field.inputValue(), '');
  assert.equal(await kind(page), address);
}

async function editTags(page) {
  await find(page, 'Project info…');
  const dialog = page.getByRole('dialog', { name: 'Project info' });
  const input = dialog.getByLabel('Add a tag');
  await input.fill('cedar, needles');
  await input.press('Enter');
  const last = dialog.getByTitle('remove needles');
  await last.waitFor();
  await input.fill('x');
  await input.press('Backspace');
  assert.ok(await last.isVisible(), 'editing a draft leaves committed tags intact');
  await input.press('Backspace');
  assert.equal(await last.count(), 0);
  assert.ok(await dialog.getByTitle('remove cedar').isVisible());
  await input.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
}

async function addToEmpty(page, browser) {
  const synth = browser.locator('button.row').filter({ hasText: 'FUZZSAW' });
  const previous = await page.evaluate(() => window.__wubl.selectedTrack.instrument.id);
  const address = await kind(page);
  await synth.click();
  assert.notEqual(await page.evaluate(() => window.__wubl.selectedTrack.instrument.id), previous);
  assert.equal(await kind(page), address);
  const source = await page.evaluate(() => window.__wubl.track);
  await page.getByRole('button', { name: '+ TRACK', exact: true }).click();
  const target = await page.evaluate(() => window.__wubl.track);
  await page.locator('[data-drop-track="' + source + '"]').click();
  await synth.click({ button: 'right' });
  await page.getByRole('menuitem').filter({ hasText: 'Add to an empty track (' + (target + 1) + ')' }).click();
  const tracks = await page.evaluate(() => window.__wubl.project.tracks.map(t => t.instrument?.kind));
  assert.deepEqual([tracks[source], tracks[target]], [address, address]);
}

async function dropRecording(page, browser) {
  const dataTransfer = await page.evaluateHandle(encoded => {
    const data = new DataTransfer();
    const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
    data.items.add(new File([bytes], 'cedar.wav', { type: 'audio/wav' }));
    return data;
  }, wav.toString('base64'));
  await browser.dispatchEvent('dragover', { dataTransfer });
  const importing = browser.getByText('drop to import');
  await importing.waitFor();
  await browser.dispatchEvent('dragleave', { dataTransfer });
  assert.equal(await importing.count(), 0);
  await browser.dispatchEvent('dragover', { dataTransfer });
  await browser.dispatchEvent('drop', { dataTransfer });
  await dataTransfer.dispose();
  const sample = browser.locator('[data-sample]').filter({ hasText: /cedar/i });
  await sample.waitFor();
  return sample;
}

export async function browserLibrary(page) {
  await editTags(page);
  const browser = page.getByRole('region', { name: 'Browser', exact: true });
  await addToEmpty(page, browser);
  await page.getByRole('button', { name: '+ TRACK', exact: true }).click();
  const sample = await dropRecording(page, browser);
  const id = await sample.getAttribute('data-sample');
  assert.ok(id);
  await page.waitForFunction(key => window.__wubl.selectedClip?.audio?.sample === key, id);
  const { track, scene } = await page.evaluate(() => ({ track: window.__wubl.track, scene: window.__wubl.scene }));
  const slot = scene === 0 ? 1 : 0;
  await shortcut(page, '1');
  await sample.dragTo(page.locator('[data-drop-cell="' + track + ':' + slot + '"]'));
  await page.waitForFunction(({ id, slot }) =>
    window.__wubl.scene === slot && window.__wubl.selectedClip?.audio?.sample === id, { id, slot });
  const action = async name => {
    await sample.click({ button: 'right' });
    await page.getByRole('menuitem').filter({ hasText: name }).click();
  };
  await action('Delete (used by 2 clips)');
  assert.match(await page.evaluate(() => window.__wubl.status), /uses this sample/);
  const before = await page.evaluate(() => window.__wubl.selectedClip.id);
  await action('Put in ');
  const replaced = await page.evaluate(() => window.__wubl.selectedClip.id);
  assert.notEqual(replaced, before);
  const picker = page.waitForEvent('filechooser');
  await action('Import sample');
  await (await picker).setFiles({ name: 'copy.wav', mimeType: 'audio/wav', buffer: wav });
  await page.waitForFunction(previous => {
    const clip = window.__wubl.selectedClip;
    return clip?.audio && clip.id !== previous;
  }, replaced);
  assert.equal(await page.evaluate(() => window.__wubl.selectedClip.audio.sample), id);
  assert.equal(await browser.locator('[data-sample]').count(), 1);
}
