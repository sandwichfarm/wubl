import assert from 'node:assert/strict';
import { npubEncode, nsecEncode } from 'nostr-tools/nip19';
import { RESERVED } from '../../e2e/fixtures/publish-licence.mjs';
import { network, phone, sealed } from './signin-network.mjs';

export async function cancelLicence(page) {
  const panel = page.locator('[data-nostr-publish-window]');
  const prompt = panel.locator('[data-license-confirm]');
  const change = prompt.locator('[data-license-confirm-change]');
  await panel.locator('[data-nostr-publish]').click();
  await change.click();
  const search = prompt.locator('[data-license-find]');
  await search.fill('no-such-SPDX-licence');
  await prompt.getByText('No licence matches.', { exact: true }).waitFor();
  await search.press('Enter');
  assert.equal(await prompt.getByRole('option').count(), 0);
  // Escape backs out of the list, the change and the confirmation, in order.
  await search.press('Escape');
  assert.equal(await prompt.locator('[data-license-open]').getAttribute('aria-expanded'), 'false');
  await prompt.locator('[data-license-open]').press('Escape');
  await change.waitFor();
  assert.equal(await prompt.getAttribute('data-license-confirm'), RESERVED);
  await prompt.locator('[data-license-confirm-go]').press('Escape');
  await prompt.waitFor({ state: 'detached' });
  assert.equal(await panel.locator('[data-nostr-unlisted]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('[data-nostr-progress], [data-nostr-signer-prompt]').count(), 0);
  assert.deepEqual(network(page).uploadPermits, []);
  assert.deepEqual(network(page).published, []);
}

export async function readOnly(page) {
  const { uploadPermits, published } = network(page);
  const writes = [uploadPermits.length, published.length];
  await page.locator('[data-nostr-adapter="readonly"]').click();
  await page.locator('[data-nostr-field="person"]').fill(npubEncode(phone.pk));
  await page.locator('[data-nostr-action="continue"]').click();
  assert.equal(await page.locator('[data-nostr-method]').innerText(), 'read-only');
  await page.locator('[data-nostr-close]').click();
  await page.keyboard.press('Meta+Shift+P');
  const login = page.locator('[data-nostr-publish-signin]');
  await login.waitFor();
  assert.ok(await page.locator('[data-nostr-publish]').isDisabled());
  assert.ok(await page.locator('[data-nostr-dry-run]').isDisabled());
  assert.equal(await page.locator('[data-nostr-signer-prompt]').count(), 0);
  await login.locator('[data-nostr-signin-open]').click();
  assert.equal(await page.locator('[data-nostr-npub]').getAttribute('title'), npubEncode(phone.pk));
  await page.locator('[data-nostr-signout]').click();
  await page.locator('[data-nostr-adapter="key"]').waitFor();
  assert.deepEqual([uploadPermits.length, published.length], writes);
}

function desktopProfile() {
  if (self !== top) return;
  // A new document has no copy of this machine's key. On the second reload
  // the real sealed vault and the public account are all that survive.
  let saved = null;
  window.wublKeystore = {
    async available() { return true; },
    async save(key) { saved = key; },
    async open() { return saved; },
    async remove() { saved = null; },
  };
  Object.defineProperty(window, 'requestIdleCallback', { value: undefined });
}

export async function lostKeystore(page, requestBatch) {
  const { uploadPermits, published } = network(page);
  const writes = [uploadPermits.length, published.length];
  await page.addInitScript(desktopProfile);
  await page.reload();
  await page.locator('[data-nostr-signin-open]').first().click();
  await page.locator('[data-nostr-adapter="key"]').click();
  await page.locator('[data-nostr-field="key"]').fill(nsecEncode(sealed.sk));
  await page.locator('[data-nostr-action="save"]').click();
  assert.equal(await page.locator('[data-nostr-method]').innerText(), 'key on this computer');
  const vault = () => page.evaluate(() => localStorage.getItem('wubl.vault.nostr'));
  const encrypted = await vault();
  assert.ok(JSON.parse(encrypted)[sealed.pk]);
  await page.reload();
  // With no idle callback available, the startup timer still restores this account.
  await page.locator('[data-nostr-account-button]').click();
  const account = page.locator('[data-nostr-signin]');
  await account.locator('[data-nostr-keystore-unavailable]').waitFor();
  await account.filter({ hasText: sealed.name }).waitFor();
  assert.equal(await account.locator('[data-nostr-npub]').getAttribute('title'), npubEncode(sealed.pk));
  assert.equal(await account.locator('[data-nostr-unlock-input]').count(), 0);
  await page.locator('[data-nostr-close]').click();
  await requestBatch(page);
  await page.locator('[data-nostr-sign]').click();
  const prompt = page.locator('[data-nostr-signer-prompt="batch"]');
  assert.match(await prompt.locator('[data-nostr-keystore-unavailable]').innerText(), /job waits in the queue/);
  assert.equal(await prompt.locator('[data-nostr-unlock-input]').count(), 0);
  await prompt.locator('[data-nostr-later]').click();
  await page.locator('[data-nostr-stage="needs-signature"]').waitFor();
  assert.deepEqual([uploadPermits.length, published.length], writes);
  assert.ok(await vault() === encrypted, 'keystore failure must not replace the sealed key');
}
