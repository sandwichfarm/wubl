// Headless e2e: agent conversations leave and come back as files, alone or inside a song file. Never opens a visible window.
//
// Profile A has no conversations. AGENT ☰ › IMPORT reads a conversation file (two conversations, one saved mid-turn)
// into this project; ⋯ › Export as JSON and EXPORT give them back; a file that is not a conversation is refused.
// FILE › Export › Song file with agent conversations downloads a .wubl.zip with conversations.json beside
// project.json, while the plain Song file (⌘⇧S) still leaves them out. Profile B (fresh) opens that zip: the song
// becomes a new project and both conversations are in its AGENT list, readable, under THIS PROJECT.
//
//   node tests/e2e/conversations-file.mjs                (expects apps/studio/dist to be built; WUBL_PORT overrides 4317)
//   WUBL_SHOTS=1 node tests/e2e/conversations-file.mjs   also writes docs/conversations-file/*.png
import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const { strFromU8, unzipSync } = createRequire(join(root, 'apps/studio/package.json'))('fflate');
const shots = process.env.WUBL_SHOTS === '1';
const SHOTS = join(root, 'docs/conversations-file');
const OUT = join(root, 'test-results/conversations-file');
const PORT = process.env.WUBL_PORT ?? '4317';
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', ...(process.env.WUBL_PORT ? ['--port', PORT, '--strictPort'] : [])], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const shot = async (page, name) => { if (shots) { await mkdir(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); } };

const now = Date.now();
const FILE = {
  format: 'wubl-agent-conversations/1',
  conversations: [
    {
      format: 'wubl-agent-conversation/1', title: 'Warmer bass for the chorus', created: now - 3600_000, updated: now - 3000_000, connectionName: 'Claude (studio)', projectName: 'late tram',
      entries: [
        { kind: 'user', text: 'The bass in the chorus is too bright. Make it warmer without losing the attack.' },
        { kind: 'tool', name: 'get_levels', input: { track: 2 }, result: { rms: -14.2, peak: -3.1, centroid: 1840 }, done: true, tokens: 60 },
        { kind: 'tool', name: 'set_params', input: { track: 2, params: { cutoff: 0.32, resonance: 0.18, env: 0.55 } }, result: { ok: true }, done: true, tokens: 45 },
        { kind: 'text', text: 'Its spectral centroid was 1.8 kHz. I lowered the filter cutoff to 0.32 and raised the envelope amount to 0.55, so the attack still opens up before it settles darker.' },
      ],
      history: [
        { role: 'user', text: 'The bass in the chorus is too bright. Make it warmer without losing the attack.' },
        { role: 'assistant', text: '', calls: [{ id: 'c1', name: 'get_levels', input: { track: 2 } }] },
        { role: 'tool', results: [{ id: 'c1', content: '{"rms":-14.2,"peak":-3.1,"centroid":1840}' }] },
        { role: 'assistant', text: '', calls: [{ id: 'c2', name: 'set_params', input: { track: 2, params: { cutoff: 0.32 } } }] },
        { role: 'tool', results: [{ id: 'c2', content: '{"ok":true}' }] },
        { role: 'assistant', text: 'Its spectral centroid was 1.8 kHz…', calls: [] },
      ],
      requests: [
        { at: 1, usage: { input: 5200, output: 140, cacheRead: 4800, cacheWrite: 400, reasoning: 0 }, model: 'claude-opus-5-5', ms: 2100, retries: 0 },
        { at: 3, usage: { input: 5400, output: 210, cacheRead: 5200, cacheWrite: 200, reasoning: 0 }, model: 'claude-opus-5-5', ms: 3400, retries: 0 },
      ],
    },
    {
      format: 'wubl-agent-conversation/1', title: 'Drum fill before the drop', created: now - 7200_000, updated: now - 7000_000,
      entries: [
        { kind: 'user', text: 'Write a drum fill into the last bar before the drop.' },
        { kind: 'tool', name: 'write_notes', input: { track: 0, row: 3 }, done: false },
      ],
      history: [
        { role: 'user', text: 'Write a drum fill into the last bar before the drop.' },
        { role: 'assistant', text: '', calls: [{ id: 'd1', name: 'write_notes', input: { track: 0, row: 3 } }] },
      ],
    },
  ],
};

async function profile(browser, url) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(url);
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length > 0 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 });
  return { context, page, errors };
}

async function flashOf(page, re) {
  await page.waitForFunction((re) => new RegExp(re).test(window.__wubl.status), re.source, { timeout: 20000 }).catch(() => {});
  return page.evaluate(() => window.__wubl.status);
}

/** The AGENT view's conversation list. */
async function openList(page) {
  await page.evaluate(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
  await page.locator('[data-conv-list]').waitFor({ timeout: 15000 });
  if (!(await page.locator('[data-conv-page]').isVisible().catch(() => false))) await page.locator('[data-conv-list]').click();
  await page.locator('[data-conv-page]').waitFor({ timeout: 5000 });
}

/** The PROJECTS manager once, so the song on screen is a project (as it is after any edit). */
async function keepAsProject(page) {
  await page.keyboard.press('Meta+o');
  await page.waitForSelector('.projects');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.projects', { state: 'detached' });
}

async function download(page, run) {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), run()]);
  const path = join(OUT, d.suggestedFilename());
  await d.saveAs(path);
  return { name: d.suggestedFilename(), path, bytes: await readFile(path) };
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const filePath = join(OUT, 'two-conversations.json');
  await writeFile(filePath, JSON.stringify(FILE, null, 1));
  const notJson = join(OUT, 'not-a-conversation.json');
  await writeFile(notJson, JSON.stringify({ tracks: [] }));

  const url = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('preview did not start')), 30000);
    server.stdout.on('data', (d) => { const m = String(d).match(/http:\/\/[\w.]+:\d+/); if (m) { clearTimeout(t); resolve(`${m[0].replace('127.0.0.1', 'localhost')}/`); } });
  });
  const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  try {
    // ---- profile A: import, export
    const a = await profile(browser, url);
    await keepAsProject(a.page);
    const projectA = await a.page.evaluate(() => localStorage.getItem('wubl.openProject'));
    await openList(a.page);
    check('A: the list offers IMPORT and EXPORT; EXPORT is off with nothing listed', await a.page.locator('[data-conv-import]').isVisible() && await a.page.locator('[data-conv-export]').isDisabled());
    await a.page.locator('[data-conv-file]').setInputFiles(notJson);
    const refused = await flashOf(a.page, /not a wubl conversation/);
    check('A: a file that is not a conversation is refused', /not a wubl conversation/.test(refused), refused);
    await a.page.locator('[data-conv-file]').setInputFiles(filePath);
    const imported = await flashOf(a.page, /^imported/);
    check('A: IMPORT keeps both conversations in this project', /^imported 2 conversations/.test(imported), imported);
    await a.page.locator('[data-conv]').nth(1).waitFor({ timeout: 5000 });
    const titles = await a.page.locator('[data-conv]').evaluateAll((els) => els.map((e) => e.getAttribute('data-conv')));
    check('A: both are listed under THIS PROJECT, newest first', JSON.stringify(titles) === JSON.stringify(['Warmer bass for the chorus', 'Drum fill before the drop']), JSON.stringify(titles));
    const metas = await a.page.evaluate(() => new Promise((res) => { const r = indexedDB.open('wubl-agent'); r.onsuccess = () => { const q = r.result.transaction('meta').objectStore('meta').getAll(); q.onsuccess = () => res(q.result); }; }));
    check('A: imported ones get new ids and this project, not the file\'s', metas.length === 2 && metas.every((m) => m.project === projectA && /^v/.test(m.id) && !m.pinned && m.bytes > 0));
    await a.page.locator('[data-conv]').first().hover();
    await shot(a.page, 'import-list');

    // One conversation as JSON from its ⋯ menu.
    await a.page.locator('[data-conv]').first().click({ button: 'right' });
    await shot(a.page, 'export-menu');
    const one = await download(a.page, () => a.page.locator('[data-context-menu]').getByText('Export as JSON').click());
    const oneJson = JSON.parse(String(one.bytes));
    check('A: ⋯ › Export as JSON gives one conversation with its requests', oneJson.format === 'wubl-agent-conversation/1' && oneJson.title === 'Warmer bass for the chorus' && oneJson.entries.length === 4 && oneJson.requests?.length === 2, one.name);
    const all = await download(a.page, () => a.page.locator('[data-conv-export]').click());
    const allJson = JSON.parse(String(all.bytes));
    check('A: EXPORT gives every listed conversation in one file', allJson.format === 'wubl-agent-conversations/1' && allJson.conversations.length === 2, all.name);
    // Open the one saved mid-turn: its call is closed off, not left running.
    await a.page.locator('[data-conv="Drum fill before the drop"]').click();
    await a.page.locator('[data-agent] textarea').waitFor({ timeout: 5000 }).catch(() => {});
    const midTurn = await a.page.locator('[data-agent]').textContent();
    check('A: a conversation saved mid-turn opens with its call stopped', /stopped/.test(midTurn) && !(await a.page.evaluate(() => document.querySelector('[data-agent]')?.textContent?.includes('RUNNING'))));

    // ---- song files
    const plain = await download(a.page, () => a.page.keyboard.press('Meta+Shift+s'));
    check('A: the plain song file (⌘⇧S) leaves conversations out', plain.name.endsWith('.wubl.json') && !String(plain.bytes).includes('Warmer bass'), plain.name);
    await a.page.getByRole('button', { name: /^FILE/ }).click();
    await a.page.getByRole('menuitem', { name: /^Export/ }).click();
    const item = a.page.getByText('Song file with agent conversations');
    check('A: FILE › Export offers the song file with agent conversations', await item.isVisible().catch(() => false));
    await shot(a.page, 'file-export-menu');
    const zip = await download(a.page, () => item.click());
    const zipFlash = await flashOf(a.page, /^saved .*agent conversation/);
    const files = unzipSync(new Uint8Array(zip.bytes));
    const inZip = files['conversations.json'] ? JSON.parse(strFromU8(files['conversations.json'])) : null;
    check('A: it downloads a .wubl.zip with project.json and conversations.json', zip.name.endsWith('.wubl.zip') && !!files['project.json'] && inZip?.conversations?.length === 2, Object.keys(files).join(', '));
    check('A: the flash counts them', /with 2 agent conversations/.test(zipFlash), zipFlash);
    await shot(a.page, 'saved-zip');
    check('A: no page errors', a.errors.length === 0, a.errors.join(' | '));

    // ---- profile B: open the zip
    const b = await profile(browser, url);
    await keepAsProject(b.page);
    const before = await b.page.evaluate(() => localStorage.getItem('wubl.openProject'));
    await openList(b.page);
    check('B: starts with no conversations', (await b.page.locator('[data-conv]').count()) === 0);
    await b.page.locator('input[type=file][accept*=".zip"]').setInputFiles(zip.path);
    const opened = await flashOf(b.page, /^opened /);
    check('B: opening the zip says the conversations came with it', /with 2 agent conversations/.test(opened), opened);
    const after = await b.page.evaluate(() => localStorage.getItem('wubl.openProject'));
    check('B: the song is a new project', after && after !== before);
    await b.page.locator('[data-conv]').nth(1).waitFor({ timeout: 5000 }).catch(() => {});
    const bTitles = await b.page.locator('[data-conv]').evaluateAll((els) => els.map((e) => e.getAttribute('data-conv')));
    check('B: both conversations are in the new project\'s list', bTitles.length === 2 && bTitles.includes('Warmer bass for the chorus'), JSON.stringify(bTitles));
    await shot(b.page, 'opened-zip-list');
    await b.page.locator('[data-conv="Warmer bass for the chorus"]').click();
    await b.page.waitForFunction(() => /spectral centroid/.test(document.querySelector('[data-agent]')?.textContent ?? ''), null, { timeout: 5000 }).catch(() => {});
    const log = await b.page.locator('[data-agent]').textContent();
    check('B: it opens with what was said, token meters intact', /too bright/.test(log) && /spectral centroid/.test(log) && !/NaN/.test(log));
    await shot(b.page, 'opened-zip-chat');
    check('B: no page errors', b.errors.length === 0, b.errors.join(' | '));
  } finally {
    await browser.close();
    server.kill();
  }
  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); server.kill(); process.exit(1); });
