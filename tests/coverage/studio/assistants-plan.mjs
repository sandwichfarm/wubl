import assert from 'node:assert/strict';
import { createCipheriv, randomBytes } from 'node:crypto';

// Restore a desktop session with a fresh, synthetic keystore and a matching
// sealed file. The studio opens it through the same bridge as on restart.
function planFile() {
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const now = Date.now();
  const tokens = {
    access: 'synthetic-plan', refresh: 'synthetic-refresh', idToken: 'synthetic-id',
    savedAt: now, expiresAt: now + 3600000, scopes: ['chatgpt.tokens.use.direct'],
  };
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('Plan:chatgpt-plan'));
  const bytes = Buffer.concat([cipher.update(JSON.stringify(tokens)), cipher.final(), cipher.getAuthTag()]);
  return { key: key.toString('base64'), sealed: { iv: iv.toString('base64'), ct: bytes.toString('base64') } };
}

function planProfile({ key, sealed }) {
  if (window !== top) return;
  window.wublKeystore = { available: async () => true, open: async () => key };
  window.wublAgent = { serve() {} };
  window.wublChatGPT = { read: async id => id === 'Plan' ? { v: 1, sealed } : null };
  const profiles = JSON.parse(localStorage.getItem('wubl.connections'));
  const plan = profiles.list.find(c => c.id === 'Plan');
  plan.account = { ...plan.account, planUse: true, signedIn: true };
  plan.model = 'main';
  localStorage.setItem('wubl.connections', JSON.stringify(profiles));
}

export async function preparePlan(page) {
  const sent = [];
  await page.route('https://api.openai.com/v1/models', route => {
    const models = ['main', 'second', 'spare'].map(slug => ({ slug, display_name: slug, visibility: 'list' }));
    return route.fulfill({ json: { models } });
  });
  await page.route('https://api.openai.com/v1/responses', route => {
    const { model, input } = route.request().postDataJSON();
    const text = input.at(-1).content[0].text;
    sent.push({ model, text });
    const deny = (status, code, param) => route.fulfill({ status, json: { error: { code, param, message: 'Fixture refusal' } } });
    if (model === 'second') return deny(429, 'subscription_sharing_usage_limit_exceeded');
    if (model === 'main') return deny(400, 'subscription_sharing_unsupported_capability', 'model');
    return deny(403, 'subscription_sharing_user_not_eligible');
  });
  await page.evaluate(() => sessionStorage.setItem('mockDesktop', 'plan'));
  await page.addInitScript(planProfile, planFile());
  await page.reload();
  return sent;
}

async function setupTeam(page) {
  const panel = page.locator('[data-agent]');
  await panel.locator('[data-connections]').click();
  await panel.locator('[data-conn-card="Plan"]').dblclick();
  const model = slug => panel.locator(`[data-plan-submodel="${slug}"] input`);
  await model('second').check();
  await model('spare').check();
  await model('spare').uncheck();
  assert.ok(await model('main').isDisabled());
  await panel.locator('[data-save]').click();
  await panel.locator('[data-conn-page]').getByRole('button', { name: 'Back' }).click();
  await panel.locator('[data-team-chip]').click();
  await panel.locator('[data-team-max="4"]').click();
  const plan = panel.locator('[data-team-row="Plan"]');
  await plan.getByRole('checkbox').check();
  assert.match(await plan.textContent(), /main, second/);
  assert.doesNotMatch(await plan.textContent(), /spare/);
  await panel.locator('[data-team-chip]').click();
}

async function competition(page) {
  const lead = () => page.evaluate(() => window.__wubl.project.tracks[0].name);
  const original = await lead();
  const box = page.getByRole('textbox', { name: 'Message the agent' });
  await box.fill('Coordinate changes');
  await box.press('Enter');
  const waiting = page.locator('[data-sub="waiting"]');
  await waiting.filter({ hasText: /wants track 1 .* after Keys/ }).waitFor();
  await page.locator('[data-sub="paused"]').filter({ hasText: /Usage limit reached/ }).waitFor();
  // Partial text cannot be copied as a complete reply while the turn runs.
  const partial = page.locator('[data-entry]').filter({ hasText: 'Reviewing the lead.' });
  await partial.click({ button: 'right' });
  const menu = page.locator('[data-context-menu]');
  await menu.waitFor();
  assert.equal(await menu.getByRole('menuitem', { name: 'Copy reply' }).count(), 0);
  await page.keyboard.press('Escape');
  await waiting.locator('[data-sub-stop]').click();
  await page.locator('[data-delegation-done] [data-sub="stopped"]').filter({ hasText: 'Rename the lead' }).waitFor();
  await page.locator('[data-busy]').waitFor({ state: 'detached' });
  assert.equal(await lead(), original);
  await page.locator('[data-sub="paused"] [data-sub-retry]').waitFor();
  const failed = page.locator('[data-agent] details.fail summary');
  assert.match((await failed.allTextContents()).join('\n'), /load module Unlisted.*add Unlisted to track 1/s);
  await partial.click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Copy reply' }).click();
  assert.equal(await page.evaluate(() => window.copied), 'Reviewing the lead.\n\nOne part **finished**.');
}

export async function planRecovery(page, requests) {
  await setupTeam(page);
  await competition(page);
  await page.locator('[data-conn-chip]').click();
  await page.locator('[data-conn-item="Plan"]').click();
  const text = 'Check the arrangements';
  const box = page.getByRole('textbox', { name: 'Message the agent' });
  await box.fill(text);
  await box.press('Enter');
  const card = page.locator('[data-plan-card="model"]');
  const resend = card.locator('[data-plan-resend]');
  assert.ok(await resend.isDisabled());
  await card.locator('[data-plan-pick]').selectOption('spare');
  await resend.click();
  await page.locator('[data-plan-card="ineligible"] [data-plan-usekey]').click();
  assert.equal(await page.locator('[data-provider]').inputValue(), 'openai');
  assert.equal(await page.locator('[data-key]').inputValue(), '');
  assert.deepEqual(requests, [
    { model: 'second', text: 'Review the changes' },
    { model: 'main', text }, { model: 'spare', text },
  ]);
}
