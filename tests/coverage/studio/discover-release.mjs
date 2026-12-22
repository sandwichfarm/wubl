import assert from 'node:assert/strict';
import { publishReserved } from '../../e2e/fixtures/publish-licence.mjs';
import { wav } from './discover-network.mjs';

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
  await feed.locator('[data-feed-zap]:enabled').first().click();
  await feed.locator('[data-feed-zap-request]').click();
  await feed.locator('[data-feed-zap-copy]').click();
  const ticket = await feed.locator('[data-feed-zap-invoice]').innerText();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), ticket);
  await page.clock.setSystemTime(new Date(Date.now() + 3601000));
  await feed.locator('[data-feed-zap-error]').filter({ hasText: /invoice expired/ }).waitFor();
  await page.clock.setSystemTime(new Date());
  assert.equal(await feed.locator('[data-feed-zap-link]').count(), 0);
  await feed.locator('[data-feed-zap-request]').press('Escape');
}

async function anonymous(page) {
  await page.keyboard.press('Meta+Shift+KeyF');
  const feed = page.locator('[data-feed="global"]');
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

async function listen(page) {
  await page.keyboard.press('Meta+Shift+KeyP');
  await page.locator('[data-nostr-publish-signin] [data-nostr-signin-open]').click();
  // A damaged saved audio choice must not strand the owner at sign-in.
  await page.evaluate(() => {
    const id = localStorage.getItem('wubl.openProject');
    if (!id) throw Error('Starter project was not saved');
    localStorage.setItem('wubl:publish-audio:' + id, '{');
  });
  await page.locator('[data-nostr-adapter="extension"]').click();
  await page.locator('[data-nostr-account]').waitFor();
  await page.locator('[data-nostr-close]').click();
  await page.keyboard.press('Meta+Shift+KeyF');
  const feed = page.locator('[data-feed][data-signed-in="true"]');
  await feed.locator('[data-feed-widen="network"]').click();
  await feed.locator('[data-feed-widen="global"]').click();
  await feed.locator('[data-feed-item]').first().waitFor();
  assert.equal(await feed.getAttribute('data-feed'), 'global');
  await feed.press('Escape');
}

async function mine(page) {
  await page.keyboard.press('Meta+Shift+KeyY');
  const profile = page.locator('[data-profile][data-own="true"]');
  await profile.locator('[data-profile-section="projects"]').click();
  await profile.locator('[data-profile-filter="here"]').click();
  await profile.locator('[data-profile-open]').click();
  await profile.waitFor({ state: 'detached' });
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
}
