// Headless check of unlocking the agent's keys with a passkey (WebAuthn PRF), against Chromium's virtual
// authenticator. Never opens a visible window. Runs on localhost: WebAuthn refuses an IP address as the site.
//
//   node tests/e2e/agent-passkey.mjs      (expects apps/studio/dist to be built)
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
const URL = 'http://localhost:4317/?starter';
const PASS = 'correct horse battery staple';
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };

try {
  for (let i = 0; i < 200; i++) { try { if ((await fetch('http://127.0.0.1:4317/')).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf: true, automaticPresenceSimulation: true } });

  const keys = [];
  await page.route('https://stub.wubl.test/**', async (route) => {
    const req = route.request();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const h = await req.allHeaders();
    keys.push(h['x-api-key'] ?? h.authorization ?? '');
    const body = JSON.parse(req.postData());
    await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: 'Unlocked and heard you.' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }) });
  });

  const boot = async () => {
    await page.mouse.click(700, 450);
    await page.waitForFunction(() => window.__wubl?.devices.length >= 7, null, { timeout: 20000 });
    await page.evaluate(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
  };
  await page.goto(URL);
  await page.evaluate(() => { localStorage.clear(); indexedDB.deleteDatabase('wubl-agent'); });
  await page.reload();
  await boot();

  // A Claude connection, then protect the keys with a passphrase and a passkey.
  await page.locator('[data-conn-add]').click();
  await page.locator('[data-key]').fill('sk-ant-passkey');
  await page.locator('[data-endpoint]').fill('https://stub.wubl.test');
  await page.locator('[data-save]').click();
  await page.locator('[data-conn-page] [data-protect]').click();
  await page.locator('[data-pass1]').fill(PASS);
  await page.locator('[data-pass2]').fill(PASS);
  const offered = await page.locator('[data-with-passkey]').isVisible();
  check('passkey unlock is offered where the browser has WebAuthn PRF', offered);
  if (offered) await page.locator('[data-with-passkey]').click();
  await page.locator('[data-encrypt]').click();
  await page.locator('[data-agent] textarea').waitFor({ timeout: 20000 });
  const vault = await page.evaluate(() => JSON.parse(localStorage.getItem('wubl.vault')));
  check('the vault holds one passkey-wrapped copy of its key', vault?.passkeys?.length === 1 && !JSON.stringify(vault).includes('sk-ant'), `${vault?.passkeys?.length} passkeys`);

  // A new session: locked; the passkey alone unlocks it, and the key reaches the request.
  await page.reload();
  await boot();
  await page.locator('[data-unlock-passkey]').click();
  const unlocked = await page.locator('[data-agent] textarea').waitFor({ timeout: 10000 }).then(() => true, () => false);
  check('a new session unlocks with the passkey, no passphrase', unlocked && await page.locator('[data-lock-menu]').isVisible());
  await page.locator('[data-agent] textarea').fill('hello');
  await page.locator('[data-agent] textarea').press('Enter');
  await page.waitForFunction(() => /heard you/.test(document.querySelector('[data-agent] .t')?.textContent ?? ''), null, { timeout: 10000 }).catch(() => {});
  check('the key opened from the vault is sent with the request', keys.some((k) => k.includes('sk-ant-passkey')), keys.join(','));
  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
} finally {
  server.kill();
}
console.log(failures ? `\n${failures} FAILED` : '\nall passkey checks passed');
process.exit(failures ? 1 : 0);
