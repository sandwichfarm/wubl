// Headless check of return buses, sends and the master chain (issue #26) in the built studio, plus the
// screenshots for docs/routing. Sends feed returns A and B through their effects, a master chain makes the
// mixer play the shell's summed mix, and an export through it is non-silent and the same bytes twice.
// Never opens a visible window.
//
//   node tests/e2e/routing.mjs            (expects apps/studio/dist to be built)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { MASTER_RING, RING_TRACKS as RETURN_A } from '../../packages/engine/src/mix.ts';

const RETURN_B = RETURN_A + 1;

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const out = join(root, 'docs/routing');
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
  const streaming = (kind, track) => page.waitForFunction(({ kind, track }) => window.__wubl.devices.some((d) => d.kind === kind && d.track === track && d.status === 'streaming'), { kind, track }, { timeout: 15000 }).then(() => true, () => false);

  // Sends: two tracks post-fader into A, one pre-fader into B. Reverb on A, delay on B.
  await ev(([a, b]) => {
    const s = window.__wubl;
    s.usePreset('MIX');
    s.setSend(0, 0, { db: -8 }); s.setSend(2, 0, { db: -6 }); s.setSend(3, 1, { db: -4, pre: true });
    s.addModuleAt('fx-reverb', { track: a, slot: 0 });
    s.addModuleAt('fx-delay', { track: b, slot: 0 });
    if (!s.playing) s.launchScene(0);
  }, [RETURN_A, RETURN_B]);
  check('return effects stream', await streaming('fx-reverb', RETURN_A) && await streaming('fx-delay', RETURN_B));
  const instrument = await ev((track) => { try { window.__wubl.addModuleAt('poly', { track, slot: 0 }); } catch {} return window.__wubl.project.returns[0].effects.map((e) => e.kind); }, RETURN_A);
  check('a return takes effects only', instrument.length === 1 && instrument[0] === 'fx-reverb', instrument.join());
  await page.waitForTimeout(2500);
  const rets = await ev(async ([ringA, ringB]) => {
    let a = 0, b = 0;
    for (let i = 0; i < 60; i++) { const p = window.__wubl.meters.peaks; a = Math.max(a, p[ringA] ?? 0); b = Math.max(b, p[ringB] ?? 0); await new Promise((r) => setTimeout(r, 30)); }
    return { a, b };
  }, [RETURN_A, RETURN_B]);
  check('return A sounds', rets.a > 0.001, rets.a.toFixed(4));
  check('return B sounds', rets.b > 0.001, rets.b.toFixed(4));

  // Shots: the mixer, the send menu, return A's chain.
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(out, 'routing-1-mix.png') });
  await page.click('[data-send="2:0"]', { button: 'right' });
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(out, 'routing-2-send-menu.png') });
  await page.keyboard.press('Escape');
  await page.click('[data-return="A"] .hd');
  await page.waitForTimeout(400);
  const sel = await ev(() => ({ bus: window.__wubl.bus, view: window.__wubl.bottomView }));
  check('clicking return A selects it and shows its chain', sel.bus === RETURN_A && sel.view === 'chain', JSON.stringify(sel));
  await page.screenshot({ path: join(out, 'routing-3-return-chain.png') });

  // Master chain: the shell sums the mix, the mixer plays its ring; meters keep moving.
  const x0 = await ev(() => window.__wubl.xruns);
  await ev((track) => window.__wubl.addModuleAt('fx-squash', { track, slot: 0 }), MASTER_RING);
  check('master effect streams', await streaming('fx-squash', MASTER_RING));
  await page.waitForTimeout(2500);
  const m = await ev(async (masterRing) => {
    let master = 0, track = 0, ring = 0;
    for (let i = 0; i < 60; i++) { const s = window.__wubl; master = Math.max(master, s.meters.master[0]); track = Math.max(track, ...s.meters.peaks.slice(0, 8)); ring = Math.max(ring, s.meters.starved[masterRing] ?? 0); await new Promise((r) => setTimeout(r, 30)); }
    return { master, track, ring };
  }, MASTER_RING);
  check('mix plays through the master chain', m.master > 0.001, m.master.toFixed(4));
  check('track meters still move with a master chain', m.track > 0.001, m.track.toFixed(4));
  const xruns = (await ev(() => window.__wubl.xruns)) - x0;
  console.log(`info  xruns after adding the master chain: ${xruns}; master ring starved quanta: ${m.ring}`);
  await page.click('.ch.master .hd');
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(out, 'routing-4-master-chain.png') });

  // Export through every bus twice: non-silent, and the same bytes.
  const exp = await ev(async () => {
    const s = window.__wubl;
    const peak = async () => {
      const blob = await s.studio.exportWav([{ row: 0, bars: 1 }], 0.5);
      const pcm = new Int16Array((await blob.arrayBuffer()).slice(44));
      let p = 0; for (const v of pcm) p = Math.max(p, Math.abs(v));
      return { p, bytes: Array.from(pcm.subarray(0, 48000)) };
    };
    const a = await peak(); const b = await peak();
    return { peak: a.p, same: a.bytes.length > 0 && a.bytes.every((v, i) => v === b.bytes[i]) };
  });
  check('export through returns and the master chain is not silent', exp.peak > 30, String(exp.peak));
  check('export is deterministic through the buses', exp.same);

  // The minimum viewport still fits eight strips, two returns and the master.
  await page.setViewportSize({ width: 1180, height: 600 });
  await ev(() => { const s = window.__wubl; s.track = 2; s.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: false } })); });
  await page.waitForTimeout(400);
  const fits = await ev(() => { const r = document.querySelector('.ch.master')?.getBoundingClientRect(); return !!r && r.right <= window.innerWidth + 1 && r.width > 80; });
  check('master strip fits at 1180×600', fits);
  await page.screenshot({ path: join(out, 'routing-5-min-viewport.png') });

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
} finally {
  server.kill();
}
if (failures) { console.log(`${failures} failed`); process.exit(1); }
console.log('routing: all passed');
