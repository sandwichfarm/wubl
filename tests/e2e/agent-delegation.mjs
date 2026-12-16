// Headless check of model capabilities, connection sound providers and parallel sub-agents, with every provider call
// stubbed (no key, no network). Writes the real-UI screenshots to docs/agent-delegation/real-*.png.
//
//   node tests/e2e/agent-delegation.mjs      (expects apps/studio/dist to be built)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const shotDir = join(root, 'docs/agent-delegation');
mkdirSync(shotDir, { recursive: true });
const PORT = process.env.WUBL_PORT ?? '4377';
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', '--port', PORT, '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };

const BASE = 'https://or.wubl.test/api/v1';
const MODELS = { data: [
  { id: 'google/lyria-3-clip-preview', name: 'Lyria 3 Clip', description: 'Lyria 3 makes short music clips from a text prompt.', architecture: { input_modalities: ['text'], output_modalities: ['text', 'audio'] }, supported_parameters: ['max_tokens'], pricing: { prompt: '0', completion: '0', request: '0.04' } },
  { id: 'openai/gpt-audio-mini', name: 'GPT Audio Mini', description: 'Hears and speaks.', architecture: { input_modalities: ['text', 'audio'], output_modalities: ['text', 'audio'] }, supported_parameters: ['tools', 'tool_choice', 'max_tokens'], pricing: { prompt: '0.0000006', completion: '0.0000024' } },
  { id: 'anthropic/claude-sonnet-5-5', name: 'Claude Sonnet 5.5', description: 'Text and images.', architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] }, supported_parameters: ['tools', 'tool_choice', 'max_tokens'], pricing: { prompt: '0.000003', completion: '0.000015' } },
] };
const conn = (id, name, model, color, roles) => ({ id, name, provider: 'openrouter', model, baseURL: BASE, effort: 'medium', color, roles, secret: { plain: 'sk-or-test' } });
const CONNS = { list: [
  conn('c1', 'claude', 'anthropic/claude-sonnet-5-5', '#FF8A3D', {}),
  conn('c2', 'voice', 'openai/gpt-audio-mini', '#3D8BFF', { sub: true }),
  conn('c3', 'lyria clips', 'google/lyria-3-clip-preview', '#FFD23D', { sound: true }),
  conn('c4', 'helper', 'anthropic/claude-sonnet-5-5', '#FF3DA8', { sub: true }),
], def: 'c1' };

let subDelay = 300;
const tc = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const chat = (model, message, finish) => ({ id: 'r', object: 'chat.completion', model, choices: [{ index: 0, message: { role: 'assistant', ...message }, finish_reason: finish }], usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } });
function reply(body) {
  const sys = body.messages.filter((m) => m.role === 'system').map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n');
  const steps = body.messages.filter((m) => m.role === 'assistant').length;
  if (sys.includes('SUB-AGENT')) {
    if (steps === 0) return chat(body.model, { content: 'Reading the session first.', tool_calls: [tc(`s${Math.random().toString(36).slice(2, 8)}`, 'get_session', {})] }, 'tool_calls');
    return chat(body.model, { content: 'Done: my part sits under the others.' }, 'stop');
  }
  if (steps === 0) return chat(body.model, { content: 'Two parts that do not touch each other, so I will hand them out.', tool_calls: [tc('d1', 'delegate', { action: 'run', tasks: [
    { to: 'voice', task: 'Bass on track 2 under the keys', tracks: [2] },
    { to: 'helper', task: 'Keys on track 3: Rhodes, Fmaj9-Em7-Dm9-G13', tracks: [3] },
  ] })] }, 'tool_calls');
  return chat(body.model, { content: 'All back: bass on track 2, keys on track 3.' }, 'stop');
}

let page;
const ev = (fn, arg) => page.evaluate(fn, arg);
const pane = () => page.locator('div.right').filter({ has: page.locator('[data-pane="right"], .pane') }).first();
const shot = (name) => pane().screenshot({ path: join(shotDir, `real-${name}.png`) });
const has = (sel) => ev((s) => !!document.querySelector(s), sel);

try {
  for (let i = 0; i < 200; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.route('https://or.wubl.test/**', async (route) => {
    const req = route.request();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const json = (body) => route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (req.method() === 'GET' && req.url().includes('/models')) return json(MODELS);
    const body = JSON.parse(req.postData() ?? '{}');
    const sub = JSON.stringify(body.messages ?? []).includes('SUB-AGENT');
    await new Promise((r) => setTimeout(r, sub ? subDelay : 200));
    return json(reply(body));
  });
  await page.goto(`http://127.0.0.1:${PORT}/?starter`);
  await ev((conns) => {
    indexedDB.deleteDatabase('wubl'); indexedDB.deleteDatabase('wubl-sound'); localStorage.clear();
    localStorage.setItem('wubl.connections', JSON.stringify(conns));
    localStorage.setItem('wubl.vault.skip', '1');
  }, CONNS);
  await page.reload();
  await page.mouse.click(720, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7, null, { timeout: 20000 });
  const right = (view) => ev((view) => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view } })), view);
  await right('agent');
  await page.locator('[data-agent] textarea').waitFor();

  // 1–2. The edit form of an OpenRouter connection, its model list after TEST, filtered to MAKES SOUND.
  await page.locator('[data-conn-chip]').click();
  await page.locator('[data-conn-manage]').click();
  await page.locator('[data-conn-card="voice"]').dblclick();
  await page.locator('[data-conn-form]').waitFor({ timeout: 5000 });
  await page.locator('[data-test]').click();
  await page.locator('[data-model-item]').first().waitFor({ timeout: 5000 });
  check('TEST fetches the model list', (await page.locator('[data-model-item]').count()) === 3);
  check('the form shows CAN and USE IT AS', (await has('[data-conn-form] [data-can]')) && (await has('[data-conn-form] [data-roles]')));
  check('sub-agent role is ticked and enabled for a tool model', await ev(() => { const c = document.querySelector('[data-role-sub]'); return c.checked && !c.disabled; }));
  await page.locator('[data-can]').scrollIntoViewIfNeeded();
  await shot('1-edit-form');
  await page.locator('[data-filter="sound"]').click();
  const soundItems = await page.locator('[data-model-item]').evaluateAll((els) => els.map((e) => e.getAttribute('data-model-item')));
  check('MAKES SOUND lists the sound models', soundItems.includes('google/lyria-3-clip-preview') && soundItems.includes('openai/gpt-audio-mini') && !soundItems.includes('anthropic/claude-sonnet-5-5'), soundItems.join(','));
  await page.locator('[data-model-list]').scrollIntoViewIfNeeded();
  await shot('2-model-filter');

  // 3. The connections list with capability badges.
  await page.locator('[data-conn-form] .ptop .bk').click();
  await page.locator('[data-conn-page]').waitFor();
  check('cards show capability badges', (await page.locator('[data-conn-caps]').count()) === 4);
  check('the lyria card says sound only', /sound only/.test(await page.locator('[data-conn-card="lyria clips"] [data-conn-caps]').textContent()));
  await shot('3-connections');

  // 4. The TEAM popover.
  await page.locator('[data-conn-page] .ptop .bk').click();
  await page.locator('[data-team-chip]').click();
  await page.locator('[data-team-pop]').waitFor({ timeout: 5000 });
  check('TEAM lists the sub-agent members', (await has('[data-team-row="voice"]')) && (await has('[data-team-row="helper"]')));
  check('TEAM has AT ONCE and mode', (await has('[data-team-max]')) && (await has('[data-team-mode]')));
  await shot('4-team');
  await page.locator('[data-team-chip]').click();

  // 5–6. A delegate turn while the sub-agents run, then folded.
  subDelay = 2500;
  const box = page.locator('[data-agent] textarea');
  await box.fill('Sketch a lo-fi idea: bass and keys');
  await box.press('Enter');
  await page.locator('[data-delegation] [data-sub]').first().waitFor({ timeout: 10000 });
  await page.waitForTimeout(800);
  const states = await page.locator('[data-delegation] [data-sub]').evaluateAll((els) => els.map((e) => e.getAttribute('data-sub')));
  check('two sub-agents run in parallel', states.length === 2 && states.every((s) => s !== 'done'), states.join(','));
  check('STOP ALL while running', await has('[data-stop-all]'));
  await shot('5-delegation-running');
  await page.locator('[data-delegation-done]').waitFor({ timeout: 30000 });
  await page.waitForFunction(() => !document.querySelector('[data-working]'), null, { timeout: 30000 });
  await page.waitForTimeout(300);
  check('the block folds when all are back', await has('[data-delegation-done]'));
  await shot('6-delegation-done');

  // 7. SAMPLES › GENERATE with a connection sound provider and the misfit warning.
  await right('samples');
  await page.locator('[data-sound-tab="generate"]').click({ timeout: 5000 });
  await page.locator('[data-sound-group="connection"]').waitFor({ timeout: 5000 });
  check('FROM YOUR CONNECTIONS lists lyria', await has('[data-sound-provider="conn:c3"]'));
  await page.locator('[data-sound-provider="conn:c3"] input[type=checkbox]').check();
  const remote = page.locator('label:has-text("allow remote") input');
  if (!(await remote.isChecked())) await remote.check();
  await page.waitForFunction(() => [...document.querySelectorAll('select option')].some((o) => o.value === 'conn:c3' && !o.disabled), null, { timeout: 5000 });
  await page.locator('[data-sound-desc]').fill('dusty vinyl crackle bed, warm');
  await page.locator('select:has(option[value="percussion"])').selectOption('percussion');
  await page.locator('select:has(option[value="conn:c3"])').selectOption('conn:c3');
  await page.locator('[data-sound-misfit]').waitFor({ timeout: 5000 });
  check('misfit warning for percussion via lyria', /lyria clips/.test(await page.locator('[data-sound-misfit]').textContent()));
  await page.waitForTimeout(1000);
  await page.locator('[data-sound-group="connection"]').scrollIntoViewIfNeeded();
  await shot('7-generate');

  check('no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
} catch (e) {
  console.log(`FAIL  ${String(e).split('\n')[0]}`);
  failures++;
} finally {
  server.kill();
}
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
