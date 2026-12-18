// Headless check that every mixer strip (tracks, groups, returns, master) keeps its rows in line, plus
// the screenshots for docs/mixer. Tracks get uneven effect chains and long names on purpose.
// Never opens a visible window.
//
//   node tests/e2e/mixer.mjs [suffix]      (expects apps/studio/dist to be built)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { MASTER_RING, RING_TRACKS as RETURN_A } from '../../packages/engine/src/mix.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const out = join(root, 'docs/mixer');
const suffix = process.argv[2] ?? 'after';
mkdirSync(out, { recursive: true });
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };

try {
  for (let i = 0; i < 200; i++) { try { if ((await fetch('http://127.0.0.1:4317/')).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('http://127.0.0.1:4317/?starter');
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); localStorage.clear(); });
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 });
  const ev = (fn, arg) => page.evaluate(fn, arg);

  await ev(([returnA, master]) => {
    const s = window.__wubl;
    s.usePreset('MIX');
    s.renameTrack(0, 'LATE TRAM KEYS');
    s.renameTrack(2, 'WARM PAD');
    s.addModuleAt('fx-delay', { track: 0, slot: 1 });
    s.addModuleAt('fx-reverb', { track: 0, slot: 2 });
    s.addModuleAt('fx-squash', { track: 0, slot: 3 });
    s.addModuleAt('fx-delay', { track: 2, slot: 1 });
    s.setSend(0, 0, { db: -8 }); s.setSend(2, 1, { db: -4, pre: true });
    s.addReturn();
    s.addModuleAt('fx-reverb', { track: returnA, slot: 0 });
    s.addModuleAt('fx-squash', { track: master, slot: 0 });
    const g = s.addTrack({ group: true, name: 'DRUM BUS GROUP' });
    if (g != null) s.renameTrack(g, 'DRUM BUS GRP');
  }, [RETURN_A, MASTER_RING]);
  await page.waitForTimeout(1500);

  // Every strip's rows start at the same height: header, chain, out, sends, pan, fader, value, buttons.
  // Header, chain, fader and value are in every strip; the rest must line up wherever they appear.
  const lineUp = async (label) => {
    const rows = await ev(() => {
      const strips = [...document.querySelectorAll('.mix .ch')];
      const sel = ['.hd', '.chain', '.out', '.sends', '.row', '.fader .track', '.v', '.ms'];
      return sel.map((q) => {
        const els = strips.map((s) => s.querySelector(q));
        const r = els.filter(Boolean).map((el) => el.getBoundingClientRect());
        return { q, missing: els.length - r.length, tops: r.map((x) => Math.round(x.top)), heights: r.map((x) => Math.round(x.height)) };
      });
    });
    for (const r of rows) {
      const t = new Set(r.tops), h = new Set(r.heights);
      const must = ['.hd', '.chain', '.fader .track', '.v'].includes(r.q);
      check(`${label}: ${r.q} lines up in every strip`, t.size === 1 && h.size === 1 && (!must || r.missing === 0), `tops ${[...t].join(',')} heights ${[...h].join(',')} missing ${r.missing}`);
    }
    const ctr = await ev(() => [...document.querySelectorAll('.mix .ch')].map((s) => { const a = s.getBoundingClientRect(), b = s.querySelector('.fader .track').getBoundingClientRect(); return Math.round(((b.left + b.width / 2 - a.left) / a.width) * 100); }));
    check(`${label}: every fader sits in the middle of its strip`, ctr.every((c) => Math.abs(c - 50) <= 3), ctr.join(','));
    const fh = await ev(() => Math.min(...[...document.querySelectorAll('.mix .fader .track')].map((t) => t.getBoundingClientRect().height)));
    check(`${label}: faders keep a usable throw`, fh >= 80, `${Math.round(fh)}px`);
    const names = await ev(() => [...document.querySelectorAll('.mix .hd .nm')].map((b) => Math.round(b.getBoundingClientRect().height)));
    check(`${label}: names stay on one line`, names.length > 0 && names.every((h) => h <= 18), names.join(','));
  };
  await lineUp('3 returns');
  const mix = page.locator('div.mix');
  await mix.screenshot({ path: join(out, `mixer-${suffix}.png`) });
  await page.screenshot({ path: join(out, `mixer-full-${suffix}.png`) });
  // Marquee: a cut name scrolls to its end on hover and snaps back on mouse out; a name that fits stays put.
  // Names are capped at 12 characters, so squeeze the strips until one is cut.
  await page.setViewportSize({ width: 1180, height: 900 });
  await page.waitForTimeout(400);
  const textLeft = (loc) => loc.evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getClientRects()[0].left; });
  const cut = await ev(() => [...document.querySelectorAll('.mix .hd .nm')].findIndex((el) => el.scrollWidth > el.clientWidth + 1));
  const fits = await ev(() => [...document.querySelectorAll('.mix .hd .nm')].findIndex((el) => el.scrollWidth <= el.clientWidth));
  check('a long name is cut with an ellipsis', cut >= 0 && await page.locator('.mix .hd .nm').nth(cut).evaluate((el) => getComputedStyle(el).textOverflow === 'ellipsis'));
  if (cut >= 0) {
    const long = page.locator('.mix .hd .nm').nth(cut);
    const over = await long.evaluate((el) => el.scrollWidth - el.clientWidth);
    const x0 = await textLeft(long);
    await long.hover();
    let min = x0;
    for (let k = 0; k < 30; k++) { await page.waitForTimeout(100); min = Math.min(min, await textLeft(long)); if (k === 14) await page.locator('.mix .ch').nth(cut).screenshot({ path: join(out, `mixer-marquee-${suffix}.png`) }); }
    check('a cut name scrolls to its end on hover', x0 - min >= over - 2, `moved ${Math.round(x0 - min)} of ${over}px`);
    await page.mouse.move(5, 5);
    await page.waitForTimeout(50);
    check('and snaps back on mouse out', Math.abs((await textLeft(long)) - x0) < 0.5);
  }
  if (fits >= 0) {
    const short = page.locator('.mix .hd .nm').nth(fits);
    const s0 = await textLeft(short);
    await short.hover();
    await page.waitForTimeout(800);
    check('a name that fits stays put on hover', Math.abs((await textLeft(short)) - s0) < 0.5);
    await page.mouse.move(5, 5);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(400);

  // Other shapes: a chain past the fixed height, a frozen track and a group member, one return, six returns, the minimum viewport.
  await ev(() => {
    const s = window.__wubl;
    for (const k of ['fx-filter', 'fx-delay', 'fx-reverb']) s.addModuleAt(k, { track: 0, slot: 4 });
  });
  await page.waitForTimeout(800);
  await lineUp('long chain');
  const scrolls = await ev(() => { const c = document.querySelector('.mix .ch .chain'); return c.scrollHeight > c.clientHeight; });
  check('a long chain scrolls inside its row', scrolls);
  await ev(async () => {
    const s = window.__wubl;
    const g = s.project.tracks.findIndex((t) => t.group);
    if (g >= 0) s.setOutput(1, s.project.tracks[g].id);
    await s.freeze(3);
  });
  await page.waitForTimeout(1500);
  await lineUp('member + frozen');
  await ev(() => { const s = window.__wubl; while (s.project.returns.length > 1) s.removeReturn(s.project.returns.length - 1); });
  await page.waitForTimeout(400);
  await lineUp('1 return');
  await mix.screenshot({ path: join(out, `mixer-1-return-${suffix}.png`) });
  await ev(() => { const s = window.__wubl; for (let i = 0; i < 5; i++) s.addReturn(); });
  await page.waitForTimeout(600);
  await lineUp('6 returns');
  await mix.screenshot({ path: join(out, `mixer-6-returns-${suffix}.png`) });
  await page.setViewportSize({ width: 1180, height: 600 });
  await page.waitForTimeout(600);
  await lineUp('1180x600');
  await page.screenshot({ path: join(out, `mixer-small-${suffix}.png`) });
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
} finally {
  server.kill();
}
process.exit(failures ? 1 : 0);
