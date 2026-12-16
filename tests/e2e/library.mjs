// Headless check of the library features in the built studio: history browser, agent undo-this-turn,
// quantise popover, projects and versions, export dialog with stems, sound discovery and presets,
// MIDI learn. Each feature lives in tests/e2e/library/<name>.mjs and exports `run(ctx)`.
// Writes the PR screenshots to docs/screenshots. Never opens a visible window.
//
//   node tests/e2e/library.mjs      (expects apps/studio/dist to be built)
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = process.env.WUBL_PORT ?? '4317';
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', ...(process.env.WUBL_PORT ? ['--port', PORT, '--strictPort'] : [])], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const shots = join(root, 'docs/screenshots');
// Run only some sections: node tests/e2e/library.mjs history projects
const only = process.argv.slice(2);
const SECTIONS = ['history', 'quantise', 'projects', 'discovery', 'midi'];

try {
  const url = `http://127.0.0.1:${PORT}/`;
  for (let i = 0; i < 200; i++) { try { if ((await fetch(url)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  for (const name of SECTIONS.filter((s) => !only.length || only.includes(s))) {
    console.log(`-- ${name}`);
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, acceptDownloads: true });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(`${url}?starter`);
    // Wait for the delete: the studio holds the database open (it closes on versionchange), so it finishes a moment later.
    await page.evaluate(() => new Promise((done) => { localStorage.clear(); const q = indexedDB.deleteDatabase('wubl'); q.onsuccess = q.onerror = () => done(); setTimeout(done, 5000); }));
    await page.reload();
    await page.mouse.click(700, 450);
    await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 });
    const ev = (fn, arg) => page.evaluate(fn, arg);
    try {
      const mod = await import(`./library/${name}.mjs`);
      await mod.run({ page, context, ev, check, shots, join, root });
    } catch (e) { console.error(e); failures++; }
    const stopped = await ev(() => window.__wubl.devices.filter((d) => d.status === 'stopped').map((d) => `${d.kind}: ${d.error}`));
    check(`${name}: no module stopped`, stopped.length === 0, stopped.join(' | '));
    check(`${name}: no page errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.kill();
}
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
