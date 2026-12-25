import assert from 'node:assert/strict';
import { checkArchivePrivacy, setupConnection } from '../../parity/upgrade/account.mjs';
import { dismiss, download, fileMenu, find, shortcut } from './workspace-commands.mjs';

const dialog = (page, name) => page.getByRole('dialog', { name, exact: true });

async function recordView(page) {
  const centre = () => page.evaluate(() => window.__wubl.layout.centre.view);
  for (const command of ['Record', 'Record…']) {
    await find(page, command);
    assert.equal(await centre(), 'record');
    await shortcut(page, '1');
    assert.equal(await centre(), 'groove');
  }
  await shortcut(page, '5');
  assert.equal(await centre(), 'record');
  await find(page, 'Groove');
  assert.equal(await centre(), 'groove');
  await page.evaluate(() => window.__wubl.select({ track: 0, scene: 0 }));
  await find(page, 'Arm KIT for recording');
  assert.equal(await page.evaluate(() => window.__wubl.armed), 0);
  await find(page, 'Disarm KIT');
  assert.equal(await page.evaluate(() => window.__wubl.armed), null);
}

async function review(page, command) {
  await command('Publish…', 'Publish… (review what isn’t out yet)');
  const publish = dialog(page, 'Publish');
  await publish.locator('[data-nostr-signin-open]').waitFor();
  await dismiss(page, publish);
  await command('Publish queue', 'Publish queue (signing, uploading, sending)');
  const queue = page.locator('[data-nostr-queue]');
  await queue.getByRole('button', { name: 'Close', exact: true }).click();
  await queue.waitFor({ state: 'hidden' });
}

async function midiLearn(page) {
  const learn = dialog(page, 'MIDI learn');
  await learn.getByRole('button', { name: 'DONE' }).click();
  await learn.waitFor({ state: 'hidden' });
}

// Changing views while learning must not consume the click or replace the
// pending controller assignment. SAMPLES is in the sidebar's overflow menu.
async function switchWhileLearning(page) {
  const record = page.locator('[data-midi-target="transport:record"]');
  await record.click();
  await dialog(page, 'MIDI learn').getByText(/waiting…/).waitFor();
  const more = page.locator('.right').getByRole('button', { name: /more views/ });
  await more.click();
  const menu = page.locator('[data-context-menu]');
  await menu.getByRole('menuitem', { name: 'SAMPLES', exact: true }).click();
  assert.equal(await page.evaluate(() => window.__wubl.rightView), 'samples');
  assert.match(await more.innerText(), /SAMPLES/);
  assert.ok(await record.evaluate(button => button.hasAttribute('data-midi-armed')));
  assert.equal(await page.evaluate(() => window.__wubl.rec), false);
  await midiLearn(page);
  assert.equal(await page.locator('[data-midi-armed]').count(), 0);
}

async function virtualPush(page) {
  await find(page, 'MIDI learn: map a controller');
  await switchWhileLearning(page);
  const panel = dialog(page, 'Ableton Push');
  const show = () => find(page, 'Ableton Push 1 / 2 / 3: connect or play virtually');
  // Push 3 SETS, SETUP and LEARN are routed into separate Studio panels.
  for (const [cc, name] of [[80, 'Projects'], [30, 'Settings'], [81, 'MIDI learn']]) {
    await show();
    await panel.locator('[data-push-virtual="push3"]').click();
    await panel.locator('[data-cc="' + cc + '"]').click();
    await panel.waitFor({ state: 'hidden' });
    if (cc === 30) {
      await page.locator('[data-setting-row="keys.push"]').waitFor();
      await dialog(page, name).getByRole('button', { name: 'Close settings' }).click();
      await dialog(page, name).waitFor({ state: 'hidden' });
    } else if (cc === 81) await midiLearn(page);
    else await dismiss(page, dialog(page, name));
  }
}

async function exportPreferences(page) {
  await find(page, 'Settings…');
  const settings = dialog(page, 'Settings');
  const { name, bytes } = await download(page, () => settings.getByRole('button', { name: 'EXPORT…' }).click());
  assert.equal(name, 'wubl-settings.json');
  checkArchivePrivacy({ settings: bytes });
  assert.ok(!bytes.includes('/upgrade-fixture'));
  const file = JSON.parse(bytes);
  assert.equal(file.wubl_settings, 1);
  assert.equal(file.values['keys.octave'], await page.evaluate(() => window.__wubl.octave));
  assert.equal(file.values['audio.metronome'], await page.evaluate(() => window.__wubl.metronome));
  await dismiss(page, settings);
}

export async function workspaceNavigation(page) {
  await recordView(page);
  for (const [command, title] of [
    ['Keyboard', 'Keyboard'], ['Settings…', 'Settings'], ['Project info…', 'Project info'],
    ['Open link… (an unlisted song)', 'Open link'], ['Bounce to a clip…', 'Bounce to audio'],
  ]) {
    await find(page, command);
    if (title === 'Project info') await dialog(page, title).getByRole('textbox').first().focus();
    await dismiss(page, dialog(page, title));
  }
  await fileMenu(page, 'Bounce to a clip…', 'Export');
  await dismiss(page, dialog(page, 'Bounce to audio'));
  await review(page, (_, label) => find(page, label));
  await review(page, label => fileMenu(page, label));
  await virtualPush(page);
  // The shared profile fixture seals a synthetic key without contacting a provider.
  await setupConnection(page);
  await exportPreferences(page);
  await find(page, 'Agent: lock keys');
  await page.locator('[data-agent] [data-locked]').waitFor();
  assert.equal(await page.locator('[data-lock-menu]').count(), 0);
}
