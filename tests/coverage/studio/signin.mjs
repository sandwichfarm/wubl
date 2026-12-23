import assert from 'node:assert/strict';
import { npubEncode, nsecEncode } from 'nostr-tools/nip19';
import { verifyEvent } from 'nostr-tools/pure';
import { publishReserved } from '../../e2e/fixtures/publish-licence.mjs';
import { device, directory, files, network, pairing, phone, preference } from './signin-network.mjs';
import { cancelLicence, lostKeystore, readOnly } from './signin-guards.mjs';
export { configure } from './signin-network.mjs';

const passphrase = 'synthetic studio key';

async function checkAccount(page, identity) {
  await page.locator('[data-nostr-account]').filter({ hasText: identity.name }).waitFor();
  assert.equal(await page.locator('[data-nostr-npub]').getAttribute('title'), npubEncode(identity.pk));
  await page.locator('[data-nostr-targets-toggle]').click();
  const targets = page.locator('[data-nostr-targets]');
  await targets.filter({ hasText: files }).filter({ hasText: directory.slice(0, -1) }).waitFor();
  await page.locator('[data-nostr-close]').click();
}

async function keepDeviceKey(page) {
  await page.locator('[data-nostr-signin-open]').first().click();
  await page.locator('[data-nostr-adapter="extension"]').click();
  await page.getByText('Nothing to set up here yet. Go back and pick another way in.', { exact: true }).waitFor();
  await page.locator('[data-nostr-back]').click();
  await page.locator('[data-nostr-adapter="key"]').click();
  const save = page.locator('[data-nostr-action="save"]');
  const secret = nsecEncode(device.sk);
  const fill = async confirm => {
    await page.locator('[data-nostr-field="key"]').fill(secret);
    await page.locator('[data-nostr-field="password"]').fill(passphrase);
    await page.locator('[data-nostr-field="confirm"]').fill(confirm);
    await save.click();
  };
  await fill('different passphrase');
  const error = page.locator('[data-nostr-error]');
  await error.waitFor();
  assert.equal(await page.locator('[data-nostr-account]').count(), 0);
  await error.locator('button').click();
  await error.waitFor({ state: 'detached' });
  await fill(passphrase);
  await checkAccount(page, device);
  assert.equal(await page.evaluate(secret => JSON.stringify(localStorage).includes(secret), secret), false);
}

async function requestBatch(page, beforePublish) {
  await page.locator('[data-nostr-to-publish]:not([data-nostr-to-publish="0"])').waitFor();
  await page.keyboard.press('Meta+Shift+P');
  await page.locator('[data-nostr-publish-window] [data-nostr-unlisted]').click();
  await page.locator('[data-nostr-unlisted-note]').waitFor();
  await beforePublish?.(page);
  await publishReserved(page);
  await page.locator('[data-nostr-signer-prompt="batch"]').waitFor();
}

async function reviewOneByOne(page) {
  await requestBatch(page, cancelLicence);
  const skip = page.locator('[data-nostr-skip-uploads]');
  assert.equal(await skip.isChecked(), true);
  await skip.uncheck();
  await page.locator('[data-nostr-one-by-one]').click();
  const review = page.locator('[data-nostr-signer-prompt="review"]');
  const event = review.locator('[data-nostr-raw-event="review"]');
  assert.equal(JSON.parse(await event.innerText()).kind, 24242);
  await review.press('Escape');
  await page.locator('[data-nostr-stage="needs-signature"]').waitFor();
  assert.deepEqual(network(page).uploadPermits, []);

  await page.evaluate(() => window.__wubl.togglePlay());
  await page.waitForFunction(() => window.__wubl.playing);
  await page.locator('[data-nostr-sign-job]').click();
  await page.locator('[data-nostr-sign-toast]').waitFor();
  assert.equal(await page.locator('[data-nostr-signer-prompt]').count(), 0);
  assert.equal(await page.evaluate(() => !!document.activeElement?.closest('[data-nostr-sign-toast]')), false);
  assert.equal(await page.evaluate(() => window.__wubl.playing), true);
  await page.locator('[data-nostr-sign-toast-open]').click();
  await page.evaluate(() => window.__wubl.togglePlay());
  await page.waitForFunction(() => !window.__wubl.playing);
  await skip.uncheck();
  await page.locator('[data-nostr-one-by-one]').click();
  assert.equal(JSON.parse(await event.innerText()).kind, 24242);
  await review.press('Enter');
  await review.locator('[data-nostr-skip-uploads]').waitFor({ state: 'detached' });
  assert.equal(JSON.parse(await event.innerText()).kind, 33572);
  await review.locator('[data-nostr-later]').click();
  await page.locator('[data-nostr-stage="needs-signature"]').waitFor();
  assert.deepEqual(network(page).published, []);
  assert.deepEqual(network(page).uploadPermits, []);
}

async function restoreLockedKey(page) {
  const task = await page.locator('[data-nostr-progress]').getAttribute('data-nostr-progress');
  await page.reload();
  await page.waitForFunction(() => window.__wubl?.studio.ctx);
  await page.keyboard.press('Shift');
  await page.waitForFunction(() => window.__wubl.audioRunning && window.__wubl.saveState === 'saved');
  await page.locator('[data-nostr-queue-chip]').waitFor();
  await page.keyboard.press('Meta+Shift+U');
  const queued = page.locator('[data-nostr-job-stage="needs-signature"]');
  assert.equal(await queued.getAttribute('data-nostr-job'), task);
  await queued.locator('[data-nostr-job-action="sign"]').click();
  const batch = page.locator('[data-nostr-signer-prompt="batch"]');
  await batch.press('Enter');
  const input = batch.locator('[data-nostr-unlock-input]');
  await input.fill('wrong passphrase');
  await input.press('Enter');
  await batch.locator('[data-nostr-unlock]:enabled').waitFor();
  assert.deepEqual(network(page).published, []);
  await input.fill(passphrase);
  await input.press('Enter');
  await batch.waitFor({ state: 'detached' });
  await page.locator('[data-nostr-job-stage="published"], [data-nostr-stage="published"]').first().waitFor();
  const { published, uploadPermits } = network(page);
  assert.ok(uploadPermits.length > 0 && uploadPermits.every(p => p.pubkey === device.pk));
  assert.equal(published.length, 1);
  assert.equal(published[0].kind, 33572);
  assert.equal(published[0].pubkey, device.pk);
  assert.ok(verifyEvent(published[0]));
  await page.keyboard.press('Meta+Shift+U');
  await page.locator('[data-nostr-queue]').waitFor({ state: 'detached' });
}

async function choosePhone(page) {
  await page.locator('[data-nostr-account-button]').click();
  await page.locator('[data-nostr-switch]').click();
  await page.locator('[data-nostr-adapter="remote"]').click();
  const uri = page.locator('[data-nostr-pairing-uri]');
  const qr = page.locator('[data-nostr-pairing-qr] svg');
  const retry = page.locator('[data-nostr-pairing-start]');
  await retry.or(page.locator('[data-nostr-pairing-loading]')).waitFor();
  // The unavailable relay's probe times out after four seconds.
  await page.clock.fastForward(5000);
  await retry.waitFor();
  assert.equal(await uri.count(), 0);
  await retry.click();
  await qr.waitFor();
  const first = await uri.innerText();
  assert.equal(new URL(first).protocol, 'nostrconnect:');
  assert.equal(new URL(new URL(first).searchParams.get('relay')).origin, pairing);
  await page.locator('[data-nostr-pairing-copy]').click();
  assert.ok(await page.evaluate(async text => await navigator.clipboard.readText() === text, first));
  await page.locator('[data-nostr-relays-toggle]').click();
  const original = page.locator('[data-nostr-relay="' + pairing + '"] [data-nostr-relay-switch]');
  await original.click();
  const error = page.locator('[data-nostr-relay-error]');
  assert.match(await error.innerText(), /at least one/i);
  const add = page.locator('[data-nostr-relay-add]');
  await add.fill('not a relay');
  await add.press('Enter');
  await error.filter({ hasText: /not a relay address|did not answer/i }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('wubl.pairing.extra-relays')), null);
  const extra = 'second.signin.test';
  await add.fill(extra + '///');
  await add.press('Enter');
  const added = page.locator('[data-nostr-relay="wss://' + extra + '"] [data-nostr-relay-switch]');
  await added.waitFor();
  await original.click();
  await uri.filter({ hasText: extra }).waitFor();
  const selected = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), preference);
  assert.deepEqual(selected.map(url => new URL(url).hostname), [extra]);
  // Only the relay addresses actually offered in the dialog may be probed.
  const choices = await page.locator('[data-nostr-relay]').evaluateAll(rows => rows.map(row => row.dataset.nostrRelay));
  await page.routeWebSocket(url => choices.includes(url.origin), network(page).connect);
  await page.locator('[data-nostr-relays-reset]').click();
  await page.locator('[data-nostr-relays-reset]').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(key => localStorage.getItem(key), preference), null);
  assert.equal(await added.isChecked(), false);
  await page.locator('[data-nostr-relays-toggle]').click();
  await qr.waitFor();
  const current = await uri.innerText();
  assert.ok(current !== first && !current.includes(extra));
  network(page).signer.pair(current);
  await checkAccount(page, phone);
}

async function waitForPhone(page) {
  const { signer, published, uploadPermits } = network(page);
  const writes = [published.length, uploadPermits.length];
  await requestBatch(page);
  // Live intervals keep ticking. Freeze only the date so the permit expiration
  // cannot roll to the next second during the manual retry.
  const start = await page.evaluate(() => Date.now());
  await page.clock.setFixedTime(new Date(start));
  await page.locator('[data-nostr-sign]').click();
  const wait = page.locator('[data-nostr-remote-wait]');
  await wait.waitFor();
  const first = await signer.request(0);
  assert.equal(JSON.parse(first.params[0]).kind, 24242);
  await wait.locator('[data-nostr-remote-resend]').click();
  await wait.locator('[data-nostr-remote-resent="yes"]').waitFor();
  const second = await signer.request(1);
  assert.notEqual(first.id, second.id);
  assert.equal(first.params[0], second.params[0]);
  await page.clock.setFixedTime(new Date(start + 125_000));
  await wait.locator('[data-nostr-remote-quiet]').waitFor();
  await wait.locator('[data-nostr-remote-stop]').click();
  await wait.waitFor({ state: 'detached' });
  await page.locator('[data-nostr-stage="cancelled"]').waitFor();
  await page.locator('[data-nostr-hide]').click();

  await requestBatch(page);
  await page.locator('[data-nostr-sign]').click();
  await wait.waitFor();
  const pending = await signer.request(2);
  await page.clock.setFixedTime(new Date(start + 160_000));
  await wait.locator('[data-nostr-remote-resent="yes"]').waitFor();
  const automatic = await signer.request(3);
  const hashes = request => JSON.parse(request.params[0]).tags.filter(([name]) => name === 'x');
  assert.notEqual(pending.id, automatic.id);
  assert.deepEqual(hashes(automatic), hashes(pending));
  await wait.locator('[data-nostr-remote-background]').click();
  await wait.waitFor({ state: 'detached' });
  await page.locator('[data-nostr-stage="signing"] [data-nostr-stop]').click();
  await page.locator('[data-nostr-progress]').waitFor({ state: 'detached' });
  assert.deepEqual([published.length, uploadPermits.length], writes);
  await page.locator('[data-nostr-account-button]').click();
  await page.locator('[data-nostr-signout]').click();
  await page.locator('[data-nostr-adapter="key"]').waitFor();
  assert.equal(await page.locator('[data-nostr-account]').count(), 0);
}

export async function exercise(page) {
  await keepDeviceKey(page);
  await reviewOneByOne(page);
  await restoreLockedKey(page);
  await choosePhone(page);
  await waitForPhone(page);
  await readOnly(page);
  await lostKeystore(page, requestBatch);
}
