import assert from 'node:assert/strict';
import { connections, delegation, failNextWrite, modelRoutes, savedChat } from './assistants-chat.mjs';
import { fakePasskeys, migrateKeys, missingKey, protectKeys } from './assistants-keys.mjs';
import { queueRoutes, restoredQueue } from './assistants-queue.mjs';
import { preparePlan, planRecovery } from './assistants-plan.mjs';

function studioProfile() {
  if (window !== top) return;
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text; } } });
  if (sessionStorage.getItem('mockDesktop') === 'plan') return;
  if (sessionStorage.getItem('mockDesktop')) {
    // The test keystore only exists in this document. Reloading simulates
    // moving a sealed profile to a machine without its original vault key.
    let kept = null;
    const pending = sessionStorage.getItem('mockDesktop') === 'missing'
      ? new Promise(resolve => { window.completeKeyLookup = resolve; })
      : Promise.resolve();
    window.wublKeystore = {
      available: async () => true,
      save: async key => { kept = key; },
      open: async () => { await pending; return kept; },
      remove: async () => { kept = null; },
    };
    window.wublAgent = {
      serve() {},
      mcp: async on => on ? { url: 'http://127.0.0.1:1/mcp', token: 'test-mcp-secret' } : null,
    };
    return;
  }
  const make = (name, sub = false) => ({
    id: name, name, model: name, roles: { sub }, provider: 'custom',
    effort: 'medium', color: '#3D8BFF', baseURL: 'https://models.invalid/v1',
    secret: { plain: 'fixture-only-' + name },
  });
  const plan = { ...make('Plan'), provider: 'chatgpt-plan', model: '', baseURL: '', secret: undefined };
  const list = [make('Conductor'), make('Keys', true), plan];
  localStorage.setItem('wubl.connections', JSON.stringify({ list, def: plan.id }));
  localStorage.setItem('wubl.agent.team', JSON.stringify({ max: 1 }));
  localStorage.setItem('wubl.vault.skip', '1');

  document.execCommand = action => {
    const field = document.activeElement;
    if (action !== 'copy' || !(field instanceof HTMLTextAreaElement)) return false;
    window.copiedFallback = field.value.slice(field.selectionStart, field.selectionEnd);
    return true;
  };
}

export async function configure(page) {
  await page.addInitScript(studioProfile);
  await page.addInitScript(fakePasskeys);
  await modelRoutes(page);
  await queueRoutes(page);
}

async function tempo(page) {
  const button = page.getByRole('button', { name: /^BPM / });
  const value = bpm => page.waitForFunction(n => window.__wubl.project.bpm === n, bpm);
  await button.dblclick();
  await button.press('ArrowUp');
  await button.press('Shift+ArrowDown');
  await value(120.9);
  await button.hover();
  await page.mouse.wheel(0, 100);
  await value(119.9);
  const { x, y, width, height } = await button.boundingBox();
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2, y + height / 2 - 10, { steps: 2 });
  await page.mouse.up();
  await value(121.9);

  const input = page.getByRole('textbox', { name: 'BPM', exact: true });
  for (const [text, key, expected] of [['135', 'Enter', 135], ['invalid', 'Escape', 135], ['112', 'Tab', 112]]) {
    await button.click();
    await input.fill(text);
    await input.press(key);
    await button.waitFor();
    assert.equal(await page.evaluate(() => window.__wubl.project.bpm), expected, key);
  }
  await button.dblclick();
  await value(120);
}

async function preferences(page) {
  const memory = page.locator('[data-musical-memory]');
  await memory.locator('summary').click();
  const notes = memory.locator('textarea');
  await notes.fill('Short rooms');
  await notes.press('End');
  const save = memory.getByRole('button', { name: 'SAVE & SHARE' });
  await page.evaluate(failNextWrite, 'wubl.agent.musical-memory');
  await save.click();
  await memory.getByRole('alert').filter({ hasText: 'Storage full' }).waitFor();
  assert.equal(await notes.inputValue(), 'Short rooms');
  await save.click();
  assert.equal(await page.evaluate(() => localStorage.getItem('wubl.agent.musical-memory')), 'Short rooms');
  await memory.locator('summary').click();
}

async function desktop(page) {
  await page.evaluate(() => {
    sessionStorage.setItem('mockDesktop', '1');
    const profiles = JSON.parse(localStorage.getItem('wubl.connections'));
    profiles.list.find(c => c.id === 'Plan').account = {
      clientId: 'offline-client', sub: 'studio', email: 'studio@example.test', signedIn: true, planUse: false,
    };
    localStorage.setItem('wubl.connections', JSON.stringify(profiles));
  });
  await page.reload();
  await openAgent(page);
  await migrateKeys(page);
  const connect = page.locator('[data-agent] details').filter({ hasText: 'CONNECT AN AGENT' });
  await connect.locator('summary').click();
  await connect.locator('[data-mcp-on]').click();
  await connect.getByRole('button', { name: 'COPY', exact: true }).click();
  assert.equal(await page.evaluate(() => window.copied), 'test-mcp-secret');
  await page.evaluate(() => { window.wublAgent.copy = async () => { throw Error('Copy unavailable'); }; });
  await connect.getByRole('button', { name: /COPY claude/ }).click();
  await connect.getByText(/Could not copy/).waitFor();
  await connect.getByRole('button', { name: 'OFF' }).click();
  await connect.locator('summary').click();
  await page.evaluate(() => sessionStorage.setItem('mockDesktop', 'missing'));
  await page.reload();
  await openAgent(page);
  await page.locator('[data-opening]').waitFor();
  await missingKey(page);
  await page.locator('[data-keys-keystore]').click();
  await page.locator('[data-keystore-unavailable]').filter({ hasText: 'no longer has the key' }).waitFor();
  await page.locator('[data-reset]').click();
  await page.locator('[data-reset-yes]').click();
  await page.locator('[data-keys-keystore]').filter({ hasText: 'sealed by' }).waitFor();
}

async function openAgent(page) {
  await page.waitForFunction(() => window.__wubl?.studio.ctx);
  await page.evaluate(() => window.__wubl.setLayout(l => ({ ...l, right: { open: true, view: 'agent' } })));
}

export async function exercise(page) {
  await tempo(page);
  await restoredQueue(page);
  await openAgent(page);
  await preferences(page);
  await connections(page);
  await delegation(page);
  await savedChat(page);
  await protectKeys(page);
  await desktop(page);
  const requests = await preparePlan(page);
  await openAgent(page);
  await planRecovery(page, requests);
}
