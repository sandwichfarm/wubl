import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { npubEncode } from 'nostr-tools/nip19';

// These values exist only for this process and the temporary test profiles.
// Keep credentials out of Playwright action descriptions and assertion output.
const pass = randomUUID();
const token = 'sk-ant-fixture-' + randomUUID();
const endpoint = page => new URL('/upgrade-fixture', page.url()).href;

export function checkArchivePrivacy(entries) {
  for (const data of Object.values(entries)) {
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    assert.ok(!bytes.includes(token) && !bytes.includes(pass), 'Song archive contains a credential');
  }
}

async function input(page, selector, text) {
  await page.locator(selector).evaluate((element, value) => {
    element.value = value;
    element.dispatchEvent(new Event('input', { bubbles: true }));
  }, text);
}

export async function showAgent(page) {
  await page.evaluate(() => window.__wubl.setLayout(l => ({ ...l, right: { open: true, view: 'agent' } })));
  await page.locator('[data-agent]').waitFor();
}

export async function signedOut(page) {
  const clean = await page.evaluate(() => {
    const absent = ['wubl.vault', 'wubl.vault.nostr', 'wubl:nostr:sigport:accounts:v1'];
    return absent.every(k => !localStorage.getItem(k)) &&
      !Object.keys(localStorage).some(k => /^wubl:nostr:settings:[0-9a-f]{64}$/.test(k)) &&
      !JSON.parse(localStorage.getItem('wubl.connections'))?.list?.length;
  });
  assert.ok(clean, 'Expected a fresh profile without an account or vault');
}

export async function setupConnection(page) {
  await showAgent(page);
  await page.locator('[data-conn-add]').click();
  await input(page, '[data-conn-form] [data-key]', token);
  await page.locator('[data-conn-form] [data-endpoint]').fill(endpoint(page));
  await page.locator('[data-conn-form] [data-save]').click();
  await page.locator('[data-conn-card="claude"]').waitFor();
  if (!await page.evaluate(() => !!localStorage.getItem('wubl.vault'))) {
    // Desktop Nostr sign-in already set up the shared vault. Fresh profiles need one here.
    await page.locator('[data-conn-page] [data-protect]').click();
    await input(page, '[data-pass1]', pass);
    await input(page, '[data-pass2]', pass);
    await page.locator('[data-encrypt]').click();
  }
  await page.locator('[data-lock-menu]').waitFor();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('wubl.connections'))?.list[0]?.secret?.sealed);
}

// Use the application's own connection test. Playwright answers the same-origin
// request in memory and checks the synthetic header without recording its value.
async function checkConnection(page) {
  let matched = false;
  await page.route(endpoint(page) + '/**', route => {
    matched = route.request().headers()['x-api-key'] === token;
    return route.fulfill({ json: { data: [{ id: 'fixture', type: 'model' }], has_more: false } });
  });
  await page.locator('[data-connections]').click();
  await page.locator('[data-conn-card="claude"]').dblclick();
  await page.locator('[data-conn-form] [data-test]').click();
  await page.locator('[data-test-result]').filter({ hasText: 'key works' }).waitFor();
  assert.ok(matched, 'The saved connection did not recover its synthetic credential');
  await page.locator('[data-conn-form] button').filter({ hasText: 'CANCEL' }).click();
}

async function verifyIdentity(page, npub) {
  await page.waitForFunction(identity => document.querySelector('[data-nostr-npub]')?.title === identity, npub);
  await page.locator('[data-nostr-unlock-input]').waitFor({ state: 'detached' });
  await page.locator('[data-nostr-close]').first().click();
}

async function protectedState(page, desktop) {
  return page.evaluate(async ({ pass, token, desktop }) => {
    const read = key => JSON.parse(localStorage.getItem(key));
    const accounts = read('wubl:nostr:sigport:accounts:v1');
    const active = accounts?.[0];
    const accountType = desktop ? 'wubl-keystore' : 'ncryptsec';
    if (accounts?.length !== 1 || active.type !== accountType) throw Error('Wrong saved account');
    const settings = read('wubl:nostr:settings:' + active.pubkey);
    if (settings.values.relays.length || settings.values.lookupRelays.length) throw Error('Unfenced relay list');
    const vault = read('wubl.vault');
    const credentials = read('wubl.vault.nostr');
    const connections = read('wubl.connections');
    const sealed = item => !!(item?.iv && item.ct);
    if (vault?.v !== 1 || !sealed(vault.wrapped)) throw Error('Unsealed vault');
    if (!sealed(connections?.list[0]?.secret?.sealed)) throw Error('Unsealed connection');
    if (desktop !== sealed(credentials?.[active.pubkey])) throw Error('Unexpected account storage');
    if ([pass, token].some(s => JSON.stringify(localStorage).includes(s))) throw Error('Unsealed credential');
    const records = JSON.stringify([accounts, settings, vault, credentials, connections]);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(records));
    return Array.from(new Uint8Array(digest)).join(',');
  }, { pass, token, desktop });
}

export async function createAccount(page, desktop) {
  await signedOut(page);
  const bytes = generateSecretKey();
  try {
    const pubkey = getPublicKey(bytes);
    // Suppress public defaults before the first account lookup or background worker.
    await page.evaluate(id => {
      const values = { relays: [], lookupRelays: [], waveformSource: 'local' };
      localStorage.setItem('wubl:nostr:settings:' + id, JSON.stringify({ version: 1, values }));
    }, pubkey);
    await page.locator('[data-nostr-signin-open]').first().click();
    await page.locator('[data-nostr-adapter="key"]').click();
    const hex = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('hex');
    await input(page, '[data-nostr-field="key"]', hex);
    await input(page, '[data-nostr-field="password"]', pass);
    await input(page, '[data-nostr-field="confirm"]', pass);
    await page.locator('[data-nostr-action="save"]').click();
    await verifyIdentity(page, npubEncode(pubkey));
    assert.ok(await page.evaluate(text => !JSON.stringify(localStorage).includes(text), hex));
    await setupConnection(page);
    return { npub: npubEncode(pubkey), sealed: await protectedState(page, desktop), desktop };
  } finally {
    bytes.fill(0);
  }
}

export async function reopenAccount(page, { npub, sealed, desktop }) {
  await page.locator('[data-nostr-account-button]').click();
  await page.locator('[data-nostr-unlock-input]').waitFor();
  assert.ok(await protectedState(page, desktop) === sealed, 'Saved credentials changed during restart');
  await input(page, '[data-nostr-unlock-input]', 'incorrect-fixture-passphrase');
  await page.locator('[data-nostr-unlock]').click();
  await page.locator('[data-nostr-error]').waitFor();
  await page.waitForFunction(() => document.querySelector('[data-nostr-unlock-input]')?.value === '');
  assert.ok(await protectedState(page, desktop) === sealed, 'A refused unlock changed the saved credentials');
  await input(page, '[data-nostr-unlock-input]', pass);
  await page.locator('[data-nostr-unlock]').click();
  await verifyIdentity(page, npub);
  await showAgent(page);
  if (!desktop) {
    await input(page, '[data-unlock] input', pass);
    await page.locator('[data-unlock-go]').click();
  }
  await page.locator('[data-lock-menu]').waitFor();
  await checkConnection(page);
  assert.ok(await protectedState(page, desktop) === sealed, 'Unlock changed the saved credentials');
}
