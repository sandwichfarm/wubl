import assert from 'node:assert/strict';

const original = 'studio-demo-only';
const changed = 'studio-replacement';

export function fakePasskeys() {
  if (window !== top) return;
  const credential = async () => ({
    rawId: Uint8Array.of(17, 23).buffer,
    getClientExtensionResults: () => ({ prf: { enabled: true, results: { first: new Uint8Array(32).fill(17).buffer } } }),
  });
  PublicKeyCredential.getClientCapabilities = async () => ({ 'extension:prf': true });
  Object.defineProperty(navigator, 'credentials', { value: { create: credential, get: credential } });
}

async function keySettings(page) {
  await page.locator('[data-settings-open]').click();
  await page.locator('[data-settings-section="agent"]').click();
  await page.locator('[data-setting-row="agent.keys"] button.go').click();
  await page.locator('[data-settings]').waitFor({ state: 'hidden' });
}

async function skippedKeys(page) {
  const panel = page.locator('[data-agent]');
  const saved = () => page.evaluate(() => localStorage.getItem('wubl.connections'));
  const before = await saved();
  await keySettings(page);
  const keys = panel.locator('[data-vault-keys]');
  assert.match(await keys.innerText(), /Keys are stored unencrypted/);
  await keys.getByRole('button', { name: 'PROTECT KEYS' }).click();
  await panel.locator('[data-vault-setup] [data-skip]').click();
  await panel.locator('[data-conv-title]').filter({ hasText: 'Session review' }).waitFor();
  assert.equal(await saved(), before);
  assert.equal(await page.evaluate(() => localStorage.getItem('wubl.vault')), null);
}

async function lockMenu(page, label) {
  await page.locator('[data-lock-menu]').click();
  await page.locator('[data-context-menu]').getByText(label, { exact: true }).click();
}

async function changeLock(page) {
  const panel = page.locator('[data-agent]');
  const keys = panel.locator('[data-vault-keys]');
  await lockMenu(page, 'Add a passkey…');
  await keys.locator('[data-add-passkey]').click();
  await keys.locator('[data-passkey-pass]').fill(original);
  await keys.locator('[data-passkey-go]').click();
  await keys.getByText('Passkey added.').waitFor();
  await keys.getByText('1 H', { exact: true }).click();
  const file = () => page.evaluate(() => JSON.parse(localStorage.getItem('wubl.vault')));
  assert.equal((await file()).lockAfter, '1h');
  await lockMenu(page, '15 MIN');
  assert.equal((await file()).lockAfter, '15m');
  await keys.getByText('LOCK NOW').click();
  await panel.locator('[data-locked]').click();
  await panel.locator('[data-unlock-passkey]').click();
  await lockMenu(page, 'Change passphrase…');
  await keys.getByText('CHANGE PASSPHRASE').click();
  const current = keys.getByLabel('CURRENT');
  await current.fill('wrong passphrase');
  await keys.getByLabel('NEW').fill(changed);
  const apply = keys.getByText('CHANGE', { exact: true });
  await apply.click();
  await keys.getByText(/wrong passphrase/i).waitFor();
  await current.fill(original);
  await apply.click();
  await keys.getByText('Passphrase changed.').waitFor();
  assert.equal((await file()).passkeys.length, 1);
  await panel.getByRole('button', { name: 'Back' }).click();
  await panel.locator('[data-lock-now]').click();
}

async function replaceKey(page) {
  const panel = page.locator('[data-agent]');
  await panel.locator('[data-conn-card="Conductor"]').press('Enter');
  await panel.locator('[data-key-replace]').click();
  await panel.locator('[data-key]').fill('fixture-only-overwrite');
  const pass = panel.locator('[data-form-pass]');
  await pass.fill(original);
  await pass.press('Enter');
  await panel.locator('[data-form-error]').filter({ hasText: /wrong passphrase/i }).waitFor();
  await pass.fill(changed);
  await pass.press('Enter');
  await panel.locator('[data-conn-card="Conductor"]').waitFor();
  const stored = await page.evaluate(() => localStorage.getItem('wubl.connections'));
  assert.ok(JSON.parse(stored).list.find(c => c.id === 'Conductor').secret.sealed);
  assert.ok(!stored.includes('fixture-only-'));
  await panel.getByRole('button', { name: 'Back' }).click();
  await lockMenu(page, 'Lock now');
  await panel.locator('[data-unlock] input').fill(changed);
  await panel.locator('[data-unlock] input').press('Enter');
  await panel.locator('[data-lock-menu]').waitFor();
}

async function resetKeys(page) {
  await lockMenu(page, 'Forgot passphrase: reset keys…');
  const panel = page.locator('[data-agent]');
  await panel.locator('[data-reset]').click();
  await panel.getByText('CANCEL', { exact: true }).click();
  assert.ok(await page.evaluate(() => localStorage.getItem('wubl.vault') !== null));
  await panel.locator('[data-reset]').click();
  await panel.locator('[data-reset-yes]').click();
  await panel.locator('[data-protect]').click();
  assert.ok(await page.evaluate(() => {
    const { list } = JSON.parse(localStorage.getItem('wubl.connections'));
    return localStorage.getItem('wubl.vault') === null && list.length === 3 && list.every(c => !c.secret);
  }));
  const setup = panel.locator('[data-vault-setup]');
  await setup.locator('[data-pass1]').fill(original);
  const again = setup.locator('[data-pass2]');
  await again.fill('mistyped');
  assert.ok(await setup.locator('[data-encrypt]').isDisabled());
  await again.fill(original);
  await setup.getByText('15 MIN').click();
  await again.press('Enter');
  await panel.locator('[data-lock-menu]').waitFor();
  await panel.locator('[data-conv-title]').filter({ hasText: 'Session review' }).waitFor();
  assert.equal(await panel.locator('[data-prompt]').count(), 2);
  await panel.locator('[data-connections]').click();
  await panel.locator('[data-conn-card="Conductor"]').dblclick();
  await panel.locator('[data-key]').fill('fixture-only-migration');
  await panel.locator('[data-save]').click();
  await panel.locator('[data-conn-card="Conductor"]').waitFor();
}

function declinedLogin() {
  window.wublChatGPT = {
    host: async () => 'offline-studio',
    listen: async () => 1,
    read: async () => null,
    write: async () => null,
    open: async url => ({ state: new URL(url).searchParams.get('state'), error: 'access_denied' }),
  };
}

export async function protectKeys(page) {
  await skippedKeys(page);
  // Sign-in uses a synthetic callback and never opens an external window.
  await page.evaluate(declinedLogin);
  const panel = page.locator('[data-agent]');
  await panel.locator('[data-connections]').click();
  await panel.locator('[data-conn-card="Plan"]').dblclick();
  const pass = panel.locator('[data-plan-pass]');
  await pass.fill('short');
  await pass.press('Enter');
  await panel.locator('[data-plan-error]').filter({ hasText: 'at least 8 characters' }).waitFor();
  await pass.fill(original);
  await pass.press('Enter');
  await panel.locator('[data-plan-error]').filter({ hasText: 'Sign-in was declined' }).waitFor();
  await panel.locator('[data-connections]').click();
  await changeLock(page);
  await replaceKey(page);
  await resetKeys(page);
}

export async function migrateKeys(page) {
  await page.evaluate(declinedLogin);
  const panel = page.locator('[data-agent]');
  const edit = () => panel.locator('[data-conn-card="Plan"]').dblclick();
  await panel.locator('[data-connections]').click();
  await edit();
  await panel.locator('[data-plan-notallowed]').waitFor();
  await panel.locator('[data-plan-usekey]').click();
  assert.equal(await panel.locator('[data-provider]').inputValue(), 'openai');
  await panel.getByRole('button', { name: 'Back' }).click();
  await edit();
  await panel.locator('[data-plan-signout]').click();
  await panel.locator('[data-plan-signedout]').waitFor();
  const pass = panel.locator('[data-plan-pass]');
  for (const [value, error] of [['', 'Enter your passphrase'], ['wrong', 'wrong passphrase'], [original, 'Sign-in was declined']]) {
    await pass.fill(value);
    await pass.press('Enter');
    await panel.locator('[data-plan-error]').filter({ hasText: error }).waitFor();
  }
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('wubl.vault'))), { v: 2, keystore: true });
  await panel.locator('[data-keystore]').click();
  await panel.locator('[data-moved]').getByText('OK').click();
  await panel.locator('[data-moved]').waitFor({ state: 'detached' });
}

export async function missingKey(page) {
  await page.evaluate(declinedLogin);
  const panel = page.locator('[data-agent]');
  await keySettings(page);
  await panel.getByText('Opening your keys…', { exact: true }).waitFor();
  assert.equal(await panel.locator('[data-reset], [data-protect]').count(), 0);
  await panel.getByRole('button', { name: 'Back' }).click();
  await panel.getByText('KEYS · opening…', { exact: true }).waitFor();
  await page.evaluate(() => window.completeKeyLookup());
  const back = panel.getByRole('button', { name: 'Back' });
  const saved = () => page.evaluate(() => localStorage.getItem('wubl.connections'));
  const original = await saved();
  await panel.locator('[data-conn-card="Conductor"]').dblclick();
  await panel.locator('[data-key-replace]').click();
  await panel.locator('[data-key]').fill('fixture-only-locked');
  await panel.locator('[data-keystore-unavailable]').filter({ hasText: "new key can't be saved" }).waitFor();
  await panel.locator('[data-save]').click();
  await panel.locator('[data-form-error]').filter({ hasText: /see KEYS/ }).waitFor();
  await back.click();
  await panel.locator('[data-conn-card="Plan"]').dblclick();
  await panel.locator('[data-keystore-unavailable]').filter({ hasText: 'no longer has the key' }).waitFor();
  await panel.locator('[data-chatgpt-signin]').click();
  await panel.locator('[data-plan-error]').filter({ hasText: 'See KEYS' }).waitFor();
  assert.equal(await saved(), original);
  await back.click();
}
