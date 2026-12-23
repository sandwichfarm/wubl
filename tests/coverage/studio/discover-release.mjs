import assert from 'node:assert/strict';
import { publishReserved } from '../../e2e/fixtures/publish-licence.mjs';
import { wav, rejectSocialCall } from './discover-network.mjs';
import { dismiss, find, shortcut } from './workspace-commands.mjs';

export async function cancelSeek(input) {
  const before = await input.getAttribute('aria-valuetext');
  // A range emits input while dragging. Losing the pointer before change
  // must clear the provisional position without starting playback.
  await input.evaluate(node => {
    node.valueAsNumber = 700;
    node.dispatchEvent(new Event('input', { bubbles: true }));
  });
  assert.notEqual(await input.getAttribute('aria-valuetext'), before);
  await input.dispatchEvent('pointercancel');
  assert.equal(await input.getAttribute('aria-valuetext'), before);
}

async function unpaidInvoice(page, feed) {
  await page.clock.install();
  const zap = feed.locator('[data-feed-zap]:enabled').first();
  const request = feed.locator('[data-feed-zap-request]');
  await zap.click();
  await rejectSocialCall(page, 'watchZap', 'Receipt subscription interrupted');
  await request.click();
  await feed.locator('[data-feed-zap-error]').filter({ hasText: 'Receipt subscription interrupted' }).waitFor();
  assert.equal(await feed.locator('[data-feed-zap-paid]').count(), 0);
  await feed.locator('[data-feed-zap-copy]').press('Escape');
  await zap.click();
  await request.click();
  await feed.locator('[data-feed-zap-copy]').click();
  assert.equal(await feed.locator('[data-feed-zap-error]').count(), 0);
  const ticket = await feed.locator('[data-feed-zap-invoice]').innerText();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), ticket);
  await page.clock.setSystemTime(new Date(Date.now() + 3601000));
  await feed.locator('[data-feed-zap-error]').filter({ hasText: /invoice expired/ }).waitFor();
  await page.clock.setSystemTime(new Date());
  assert.equal(await feed.locator('[data-feed-zap-link]').count(), 0);
  await request.press('Escape');
}

async function anonymous(page) {
  await rejectSocialCall(page, 'feed', 'Feed lookup interrupted');
  await page.keyboard.press('Meta+Shift+KeyF');
  const feed = page.locator('[data-feed="global"]');
  await feed.getByText('Feed lookup interrupted', { exact: true }).waitFor();
  assert.equal(await feed.locator('[data-feed-item], [data-feed-loading]').count(), 0);
  await feed.press('Escape');
  await feed.waitFor({ state: 'detached' });
  await page.keyboard.press('Meta+Shift+KeyF');
  await feed.locator('[data-feed-comments]').first().click();
  const panel = feed.locator('[data-feed-comments-panel]');
  await panel.getByText('No comments yet.').waitFor();
  await panel.locator('[data-feed-signin]').click();
  await page.locator('[data-nostr-close]').click();
  const scrub = feed.locator('[data-feed-scrub]').first();
  await scrub.waitFor();
  await cancelSeek(scrub);
  assert.equal(await feed.locator('[data-feed-playhead]').count(), 0);
  await unpaidInvoice(page, feed);
  const types = feed.locator('[data-feed-toggle]');
  for (const toggle of await types.all()) await toggle.click();
  await feed.locator('[data-feed-empty]').filter({ hasText: 'Nothing of the types switched on' }).waitFor();
  await feed.press('Escape');
}

async function signInWithExtension(page) {
  await page.locator('[data-nostr-adapter="extension"]').click();
  await page.locator('[data-nostr-account]').waitFor();
  await page.locator('[data-nostr-close]').click();
}

async function listen(page) {
  await page.keyboard.press('Meta+Shift+KeyP');
  await page.locator('[data-nostr-publish-signin] [data-nostr-signin-open]').click();
  // A damaged saved audio choice must not strand the owner at sign-in.
  await page.evaluate(() => {
    const id = localStorage.getItem('wubl.openProject');
    if (!id) throw Error('Starter project was not saved');
    localStorage.setItem('wubl:publish-audio:' + id, '{');
  });
  await signInWithExtension(page);
  await page.keyboard.press('Meta+Shift+KeyF');
  const feed = page.locator('[data-feed][data-signed-in="true"]');
  await feed.locator('[data-feed-widen="network"]').click();
  await feed.locator('[data-feed-widen="global"]').click();
  await feed.locator('[data-feed-item]').first().waitFor();
  assert.equal(await feed.getAttribute('data-feed'), 'global');
  await feed.press('Escape');
}

const projects = page => page.getByRole('dialog', { name: 'Projects', exact: true });

async function duplicateProject(page) {
  await find(page, 'Projects…');
  const dialog = projects(page);
  await dialog.getByRole('button', { name: 'DUPLICATE' }).click();
  const id = await dialog.locator('[data-project$=" copy"] [data-nostr-project]').getAttribute('data-nostr-project');
  assert.ok(id);
  await dismiss(page, dialog);
  return id;
}

// Simulate another tab deleting its versionless copy while the profile stays open.
async function removeCopy(page, id) {
  await page.evaluate(id => new Promise((resolve, reject) => {
    const request = indexedDB.open('wubl');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(['projects', 'meta'], 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      tx.objectStore('projects').delete(id);
      tx.objectStore('meta').delete(id);
      db.close();
    };
  }), id);
}

async function mine(page) {
  const copy = await duplicateProject(page);
  const original = await page.evaluate(() => localStorage.getItem('wubl.openProject'));
  assert.ok(original && original !== copy);
  await page.keyboard.press('Meta+Shift+KeyY');
  const profile = page.locator('[data-profile][data-own="true"]');
  await profile.locator('[data-profile-section="projects"]').click();
  await profile.locator('[data-profile-filter="here"]').click();
  await profile.locator('[data-profile-project="' + copy + '"]').click();
  await removeCopy(page, copy);
  await profile.locator('[data-profile-open]').click();
  await profile.locator('[data-profile-open-note].bad').filter({ hasText: 'that project is gone' }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('wubl.openProject')), original);
  await profile.locator('[data-profile-project="' + original + '"]').click();
  await profile.locator('[data-profile-open]').click();
  await profile.waitFor({ state: 'detached' });
}

export async function publishWithoutProject(page) {
  await page.locator('[data-nostr-account-button]').click();
  await page.locator('[data-nostr-signout]').click();
  await page.locator('[data-nostr-adapter="extension"]').waitFor();
  await page.locator('[data-nostr-close]').click();
  // Deleting the project keeps its song on screen. Sign back in with no saved project.
  await find(page, 'Projects…');
  const dialog = projects(page);
  await dialog.locator('[data-project].open').click();
  page.once('dialog', prompt => prompt.accept());
  await dialog.getByRole('button', { name: 'DELETE' }).click();
  await dialog.getByText('no projects yet', { exact: true }).waitFor();
  await dismiss(page, dialog);
  await page.locator('[data-nostr-signin-open]').click();
  await signInWithExtension(page);
  await shortcut(page, 'Meta+Shift+KeyP');
  const publish = page.locator('[data-nostr-publish-window]');
  await publish.getByRole('alert').filter({ hasText: /keep the song as a project first/ }).waitFor();
  assert.ok(await publish.locator('[data-nostr-publish]').isDisabled());
  await dismiss(page, publish);
  await find(page, 'Projects…');
  await dialog.locator('[data-project].open').waitFor();
  await dismiss(page, dialog);
  await shortcut(page, 'Meta+Shift+KeyP');
  await publish.locator('[data-nostr-publish-rows]').waitFor();
  assert.equal(await publish.getByRole('alert').count(), 0);
}

async function attachment(dialog) {
  const format = dialog.locator('[data-publish-format="mp3"]');
  assert.equal(await format.getAttribute('aria-pressed'), 'true');
  await dialog.locator('input[accept="audio/*"]').setInputFiles({
    name: 'master.wav', mimeType: 'audio/wav', buffer: wav,
  });
  const attached = dialog.locator('[data-publish-attached="master.wav"]');
  await attached.waitFor();
  await format.click();
  assert.equal(await format.getAttribute('aria-pressed'), 'false');
  await attached.getByRole('button', { name: 'Remove master.wav' }).click();
  assert.equal(await attached.count(), 0);
  assert.equal(await format.getAttribute('aria-pressed'), 'true', 'Removing the last alternate restores MP3');
}

async function refusedClip(page, dialog) {
  await dialog.getByRole('checkbox', { name: 'Publish the mix' }).click();
  const song = dialog.locator('[data-nostr-publish-tick^="song:"]');
  await song.click();
  assert.equal(await song.getAttribute('aria-checked'), 'false');
  const clips = dialog.locator('[data-nostr-publish-tick^="clip:"]');
  await clips.first().waitFor();
  const picked = await clips.first().getAttribute('data-nostr-publish-tick');
  // Unticking the song releases the rows it normally locks. Keep just
  // one inline clip so there are no audio renders or file uploads.
  const others = dialog.locator('[data-nostr-publish-tick]:not([data-nostr-publish-tick="' + picked + '"])[aria-checked="true"]:enabled');
  for (const tick of (await others.all()).reverse()) await tick.click();
  const chosen = clips.first();
  await chosen.click();
  await dialog.locator('[data-nostr-dry-run]').click();
  await dialog.getByText('Nothing would be sent: everything here is out already.').waitFor();
  await dialog.locator('[data-nostr-dry-back]').click();
  await chosen.click();
  assert.equal(await dialog.locator('[data-nostr-publish-tick][aria-checked="true"]').count(), 1);
  await publishReserved(page);
  await page.locator('[data-nostr-sign]').click();
  const progress = page.locator('[data-nostr-progress][data-nostr-stage="partial"]');
  await progress.waitFor();
  assert.match(await progress.locator('[data-nostr-progress-fallback]').getAttribute('data-nostr-progress-fallback'), /relays/);
  assert.match(await progress.locator('[data-nostr-progress-reasons]').innerText(), /offline test/);
  const job = await progress.getAttribute('data-nostr-progress');
  await progress.press('Escape');
  await page.keyboard.press('Meta+Shift+KeyU');
  const queued = page.locator('[data-nostr-job="' + job + '"]');
  await queued.locator('[data-nostr-job-action="open"]').click();
  await progress.locator('[data-nostr-ignore]').click();
  await page.locator('[data-nostr-progress]').waitFor({ state: 'detached' });
  // The dialog can close before the queue's next snapshot reaches the drawer.
  await queued.and(page.locator('[data-nostr-job-stage="published"]')).waitFor();
  assert.equal(await queued.getAttribute('data-nostr-job-stage'), 'published');
}

export async function review(page) {
  await anonymous(page);
  await listen(page);
  await mine(page);
  await page.keyboard.press('Meta+Shift+KeyP');
  await page.locator('[data-nostr-publish-rows]').waitFor();
  const dialog = page.locator('[data-nostr-publish-window]');
  await attachment(dialog);
  await dialog.locator('[data-nostr-scope-mine]').click();
  await dialog.locator('[data-nostr-publish-license] .cur').waitFor();
  await dialog.locator('[data-nostr-scope-song]').click();
  await refusedClip(page, dialog);
  await page.locator('[data-nostr-queue]').getByRole('button', { name: 'Close' }).click();
}
