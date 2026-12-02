// Headless screenshots of the built studio, one per layout and key state.
// Never opens a visible window.
//
//   node tests/e2e/screenshots.mjs [outDir]     (expects apps/studio/dist to be built)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const out = resolve(process.argv[2] ?? join(root, 'docs/screenshots'));
mkdirSync(out, { recursive: true });
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
const errors = [];

try {
  for (let i = 0; i < 200; i++) { try { if ((await fetch('http://127.0.0.1:4317/')).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('http://127.0.0.1:4317/?starter'); // the starter groove (the demo song is checked in demo.mjs)
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); localStorage.clear(); });
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 }).catch(() => errors.push('devices did not all stream'));
  const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: join(out, `${name}.png`) }); console.log(`wrote ${name}.png`); };
  const ev = (fn, arg) => page.evaluate(fn, arg);

  // Put acid on track 5 with a line that uses its declared note FX (slide, accent) and a p-lock.
  await ev(() => {
    const s = window.__wubl;
    s.track = 4; s.scene = 1; s.addDevice('acid', 4);
    const P = [36, 36, 48, 36, 39, 36, 43, 46];
    const notes = P.map((p, i) => ({ tick: i * 480, dur: 240, pitch: p, vel: i % 4 === 0 ? 1 : 0.7,
      ...(i === 2 ? { fx: [{ id: 'slide', value: 1 }] } : i === 4 ? { fx: [{ id: 'accent', value: 0.9 }] } : i === 6 ? { fx: [{ id: 'p:cutoff', value: 1800 }] } : {}) }));
    s.createClip(4, 1); s.setClipNotes(4, 1, () => notes); s.renameClip('SQUELCH');
  });
  await page.waitForFunction(() => window.__wubl.devices.some((d) => d.kind === 'acid' && d.status === 'streaming'), null, { timeout: 10000 }).catch(() => errors.push('acid did not stream'));

  // COMPOSE: groove playing, SUB selected, roll below, params on the right.
  await ev(() => { const s = window.__wubl; s.launchScene(1); s.track = 1; s.scene = 1; });
  await page.waitForTimeout(1200);
  await shot('01-compose');

  // Header chips + metronome + REC.
  await ev(() => { const s = window.__wubl; s.setMetronome(true); s.rec = true; });
  await page.screenshot({ path: join(out, '02-header.png'), clip: { x: 0, y: 0, width: 1440, height: 32 } });
  console.log('wrote 02-header.png');
  await ev(() => { const s = window.__wubl; s.setMetronome(false); s.rec = false; });

  // Drum track: steps editor (AUTO), INSPECT sidebar with the declaration closed.
  await ev(() => { const s = window.__wubl; s.track = 0; s.scene = 1; s.setLayout((l) => ({ ...l, right: { open: true, view: 'inspect' } })); });
  await shot('03-steps-inspect');

  // TRACK layout: scene tracker, acid column with note FX.
  await page.keyboard.press('Shift+Digit2');
  await ev(() => { const s = window.__wubl; s.track = 4; s.scene = 1; s.focus = 'centre'; });
  await shot('04-track-layout');

  // FX picker on an acid note.
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await shot('05-tracker-fx-picker');
  await page.keyboard.press('Escape');

  // MIX layout.
  await ev(() => window.__wubl.usePreset('MIX'));
  await shot('06-mix-layout');

  // Per-clip tracker in the bottom pane, maximised (the old CLIP view).
  await page.keyboard.press('Shift+Digit1');
  await ev(() => { const s = window.__wubl; s.track = 4; s.scene = 1; s.setLayout((l) => ({ ...l, bottom: { open: true, view: 'tracker', max: true } })); s.focus = 'bottom'; });
  await shot('07-clip-tracker-max');
  await ev(() => window.__wubl.usePreset('COMPOSE'));

  // Module surface (acid draws its own), chain encoders below.
  await ev(() => { const s = window.__wubl; s.track = 4; s.deviceSlot = 0; s.setLayout((l) => ({ ...l, bottom: { open: true, view: 'chain', max: false }, right: { open: true, view: 'params' } })); });
  await shot('08-chain-params-surface');

  // LOAD of something that is not a wubl module.
  await ev(() => { window.__wubl.load = { phase: 'fail', msg: 'not a wubl module', sub: 'no handshake in 8 s' }; });
  await page.screenshot({ path: join(out, '09-load-warning.png'), clip: { x: 0, y: 600, width: 360, height: 300 } });
  console.log('wrote 09-load-warning.png');
  await ev(() => { window.__wubl.load = null; });

  // The / finder.
  await page.mouse.move(5, 895);
  await page.keyboard.press('/');
  await page.keyboard.type('trac');
  await shot('10-finder');
  await page.keyboard.press('Escape');

  // ARRANGE: the demo's scenes on the timeline, a loop, KEYS overridden from GROOVE.
  await ev(() => {
    const s = window.__wubl;
    if (s.playing) s.togglePlay();
    let at = 0;
    for (const r of [0, 1, 2, 3]) { const bars = s.sceneBars(r) * 4; s.placeScene(r, at, bars); at += bars * 3840; }
    s.setLoop(() => ({ startTick: 8 * 3840, endTick: 16 * 3840, on: true }));
    s.usePreset('ARRANGE');
    s.backToTimeline();
    s.seek(8 * 3840);
    s.togglePlay();
    s.launch(2, 4);
    s.track = 0; s.selectRegion(0, s.arrangement.lanes[0][1].id);
  });
  await page.waitForTimeout(4500);
  await shot('12-arrange');

  // MIX + DECK.
  await ev(() => { const s = window.__wubl; s.usePreset('MIX + DECK'); s.track = 1; s.scene = 1; s.launchScene(1); });
  await page.waitForTimeout(2500);
  await shot('13-mix-deck');
  await ev(() => { const s = window.__wubl; if (s.playing) s.togglePlay(); s.usePreset('COMPOSE'); });

  // Narrow window: panes fold.
  await page.setViewportSize({ width: 1180, height: 800 });
  await shot('11-narrow-1180');

  await browser.close();
} finally {
  server.kill();
}
if (errors.length) { console.log(`ERRORS:\n${errors.join('\n')}`); process.exitCode = 1; }
