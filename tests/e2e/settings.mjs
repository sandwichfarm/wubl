// Headless e2e: the SETTINGS window (⚙, ⌘,), its sections, filter and in-context links; settings kept across a
// reload in the same keys as before; and the agent's `settings` tool through the built-in agent (a scripted Messages
// API stands in for the model): write settings change, read ones are refused with a reason, hidden ones don't exist.
//
//   node scripts/build-devices.mjs && pnpm --filter @wubl/studio build
//   WUBL_PORT=4396 node tests/e2e/settings.mjs        (WUBL_SHOTS=1 writes docs/settings/*.png)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = join(dirname(fileURLToPath(import.meta.url)), '../..');
const root = process.env.WUBL_ROOT ? resolve(process.env.WUBL_ROOT) : here;
const shots = process.env.WUBL_SHOTS === '1';
const PORT = process.env.WUBL_PORT ?? '4396';
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', '--port', PORT, '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const shotDir = join(here, 'docs/settings');
if (shots) mkdirSync(shotDir, { recursive: true });

// ---------------------------------------------------------------- the stubbed model
let queue = [];
let onNudge = [];
const seen = [];
const userTexts = [];
function reply(body) {
  const last = body.messages.at(-1);
  if (last.role === 'user') {
    const text = typeof last.content === 'string' ? last.content : last.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    if (text) userTexts.push(text);
    if (Array.isArray(last.content)) for (const b of last.content) if (b.type === 'tool_result') {
      const call = seen.find((s) => s.id === b.tool_use_id);
      if (call) { call.result = typeof b.content === 'string' ? b.content : (b.content.find((x) => x.type === 'text')?.text ?? ''); call.error = !!b.is_error; }
    }
    if (/\[AUTOPILOT/.test(text) && onNudge.length) { queue = onNudge; onNudge = []; }
  }
  const msg = (content, stop) => ({ id: `msg_${seen.length}`, type: 'message', role: 'assistant', model: body.model, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } });
  const next = queue.shift();
  if (!next) return msg([{ type: 'text', text: 'Done.' }], 'end_turn');
  const id = `c${seen.length + 1}`;
  seen.push({ id, name: next[0], input: next[1] });
  return msg([{ type: 'tool_use', id, name: next[0], input: next[1] }], 'tool_use');
}

try {
  for (let i = 0; i < 300; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  // The minimum viewport (viewport.ts): the window has to fit there.
  const context = await browser.newContext({ viewport: { width: 1180, height: 600 }, deviceScaleFactor: 2, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.route('https://stub.wubl.test/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' } });
    await route.fulfill({ status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'request-id': 'req_stub' }, body: JSON.stringify(reply(JSON.parse(req.postData()))) });
  });
  await page.goto(`http://127.0.0.1:${PORT}/?starter`);
  await page.evaluate(() => new Promise((done) => { localStorage.clear(); const q = indexedDB.deleteDatabase('wubl'); q.onsuccess = q.onerror = () => done(); setTimeout(done, 5000); }));
  // A preference people already have, in today's key: it must still be read.
  await page.evaluate(() => { localStorage.setItem('wubl.agent.team', JSON.stringify({ max: 6, mode: 'own' })); localStorage.setItem('wubl.agent', JSON.stringify({ apiKey: 'sk-ant-test', model: 'claude-opus-5-5', effort: 'medium', baseURL: 'https://stub.wubl.test' })); });
  await page.reload();
  await page.mouse.click(600, 300);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 30000 });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const shot = async (name) => { if (!shots) return; await page.waitForTimeout(250); await page.screenshot({ path: join(shotDir, `${name}.png`) }); };
  const win = page.locator('[data-settings]');
  const row = (id) => page.locator(`[data-setting-row="${id}"]`);

  // ---- open: ⚙ and ⌘,
  await page.locator('[data-settings-open]').click();
  check('⚙ opens SETTINGS', await win.isVisible());
  const box = await win.boundingBox();
  check('the window fits the 1180×600 minimum', box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 1180 && box.y + box.height <= 600, JSON.stringify(box));
  const sections = await page.locator('[data-settings-section]').evaluateAll((els) => els.map((e) => e.dataset.settingsSection));
  check('sections in order', sections.join(',') === 'audio,keys,layout,agent,connect,sharing,sound', sections.join(', '));
  await page.keyboard.press('Escape');
  check('ESC closes it', !(await win.isVisible()));
  await page.keyboard.press('Meta+,');
  check('⌘, opens it', await win.isVisible());

  // ---- a value set here is the studio's value, and is kept
  await row('audio.metronome').locator('[data-value="true"]').click();
  check('METRONOME ON in settings turns the click on', await ev(() => window.__wubl.metronome === true));
  await row('audio.count_in').locator('[data-value="2"]').click();
  check('count-in 2 reaches the RECORD setup', await ev(() => window.__wubl.recordSetup.countIn === 2));
  await row('audio.horizon').locator('[data-value="150"]').click();
  check('horizon SAFE 150 locks the engine', await ev(() => window.__wubl.studio.horizonLock === 150));
  await shot('1-audio');

  await page.locator('[data-settings-section="agent"]').click();
  check('a team size people already chose is read from its old key', await row('agent.team_max').locator('[data-value="6"]').getAttribute('aria-pressed') === 'true');
  await shot('2-agent');
  await page.locator('[data-settings-section="sound"]').click();
  await shot('3-sound');

  // ---- filter across sections
  await page.locator('[data-settings-filter]').fill('max');
  const hits = await page.locator('[data-setting-row]').evaluateAll((els) => els.map((e) => e.dataset.settingRow));
  check('the filter finds matches in more than one section', hits.includes('agent.team_max') && hits.includes('sound.max_candidates'), hits.join(','));
  await shot('4-filter');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  // ---- a contextual control changed elsewhere is kept too (the header click, the OCT chip key)
  await ev(() => window.__wubl.setOctave(6));
  await page.waitForTimeout(100);
  check('an octave set from the keyboard is kept', await ev(() => JSON.parse(localStorage.getItem('wubl.settings') ?? '{}')['keys.octave'] === 6));
  check('mode keeps its old key', await ev(() => { window.__wubl.setAgentMode('assist'); return localStorage.getItem('wubl.agentMode') === 'assist'; }));
  await ev(() => window.__wubl.setAgentMode('collaborate'));

  // ---- right-click a control that is a setting
  await page.locator('[data-setting="audio.horizon"]').click({ button: 'right' });
  const item = page.locator('[role="menu"] >> text=Audio horizon in Settings…');
  check('right-click HORIZON offers it in Settings', await item.isVisible());
  await item.click();
  check('…which opens Audio with that row lit', await page.locator('[data-setting-row="audio.horizon"].lit').isVisible());
  await shot('5-in-context');
  await page.keyboard.press('Escape');

  // ---- the agent's settings tool, through the built-in agent
  await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
  await page.locator('[data-vault-setup], [data-agent] textarea').first().waitFor({ timeout: 20000 });
  if (await page.locator('[data-vault-setup]').isVisible()) {
    await page.locator('[data-pass1]').fill('correct horse battery staple');
    await page.locator('[data-pass2]').fill('correct horse battery staple');
    await page.locator('[data-encrypt]').click();
  }
  const input = page.locator('[data-agent] textarea');
  await input.waitFor({ timeout: 15000 });
  const say = async (text, calls) => {
    queue = calls;
    const before = seen.length;
    await input.fill(text);
    await input.press('Enter');
    await page.waitForFunction(() => [...document.querySelectorAll('[data-agent] .t')].at(-1)?.textContent === 'Done.' && !document.querySelector('[data-busy]'), null, { timeout: 60000 });
    return seen.slice(before);
  };
  const [list, set1, set2, set3] = await say('give me a four bar count-in, and switch yourself to autopilot', [
    ['settings', { action: 'list' }],
    ['settings', { action: 'set', id: 'audio.count_in', value: 4 }],
    ['settings', { action: 'set', id: 'agent.mode', value: 'autopilot' }],
    ['settings', { action: 'set', id: 'sound.allow_remote', value: true }],
  ]);
  const listed = JSON.parse(list.result ?? '{}');
  const ids = (listed.sections ?? []).flatMap((s) => s.settings.map((x) => x.id));
  check('list shows write and read settings', ids.includes('audio.count_in') && ids.includes('agent.mode'), ids.join(','));
  check('list never shows the sound policy', !ids.some((i) => i.startsWith('sound.')));
  check('an agent sets a write setting', !set1.error && (await ev(() => window.__wubl.recordSetup.countIn)) === 4, set1.result);
  check('an agent is refused a read setting, told whose it is', set2.error && /musician's to set/.test(set2.result) && (await ev(() => window.__wubl.agentMode)) === 'collaborate', set2.result);
  check('a hidden setting does not exist for an agent', set3.error && /no setting \\?"sound\.allow_remote/.test(set3.result), set3.result);
  await page.keyboard.press('Meta+,');
  await page.locator('[data-settings-section="audio"]').click();
  check('SETTINGS shows what the agent changed, with REVERT', await row('audio.count_in').locator('[data-settings-byagent]').isVisible());
  await shot('6-agent-changed');
  await row('audio.count_in').locator('[data-settings-byagent] button').click();
  check('REVERT puts it back', (await ev(() => window.__wubl.recordSetup.countIn)) === 2);
  check('…and the agent line goes', !(await row('audio.count_in').locator('[data-settings-byagent]').isVisible()));
  await page.keyboard.press('Escape');

  // ---- kept across a reload
  await page.reload();
  await page.mouse.click(600, 300);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7, null, { timeout: 30000 });
  const after = await ev(() => ({ met: window.__wubl.metronome, count: window.__wubl.recordSetup.countIn, horizon: window.__wubl.studio.horizonLock, oct: window.__wubl.octave }));
  check('metronome, count-in, horizon and octave survive a reload', after.met === true && after.count === 2 && after.horizon === 150 && after.oct === 6, JSON.stringify(after));

  // The sound check asks, and its answers hand the keyboard back: the pressed button is gone, Escape still closes.
  for (const answer of ['YES', 'NO']) {
    await page.evaluate(() => window.__wubl.openSettings?.('audio.sound_check'));
    if (!(await page.locator('[data-settings]').count())) await page.keyboard.press('ControlOrMeta+,');
    const sound = page.locator('[data-setting-row="audio.sound_check"]');
    await sound.locator('button', { hasText: 'TEST SOUND' }).click();
    await sound.locator('button', { hasText: answer }).click();
    const said = await sound.locator('[data-setting-prompt]').allTextContents();
    check(`sound check, ${answer}: ${answer === 'YES' ? 'nothing more is said' : 'one cause'}`, said.length === (answer === 'YES' ? 0 : 1), said.join('|'));
    await page.keyboard.press('Escape');
    check(`Escape closes SETTINGS after ${answer}`, (await page.locator('[data-settings]').count()) === 0);
  }
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.kill();
}
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);
