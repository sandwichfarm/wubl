// Headless check of the piano module in the built studio: it streams and sounds, keeps up while a
// pedalled passage rings, its surface loads a factory piano with one click (one undo step), the
// sustain pedal on the surface is a parameter (automatable), and screenshots for the PR are written
// to docs/piano. Never opens a visible window.
//
//   node tests/e2e/piano.mjs            (expects apps/studio/dist to be built)
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = process.env.WUBL_PORT ?? '4317';
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', ...(process.env.WUBL_PORT ? ['--port', PORT, '--strictPort'] : [])], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const shots = join(root, 'docs/piano');

try {
  const url = `http://127.0.0.1:${PORT}/`;
  for (let i = 0; i < 200; i++) { try { if ((await fetch(url)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${url}?starter`);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); localStorage.clear(); });
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 });
  const ev = (fn, arg) => page.evaluate(fn, arg);

  // Track 5: the piano playing a pedalled progression, wide voicings.
  const chords = [[45, 57, 64, 69, 72], [41, 53, 60, 65, 69], [43, 55, 62, 67, 71], [40, 52, 59, 64, 67]];
  const notes = chords.flatMap((ch, i) => ch.map((p, k) => ({ tick: i * 1920 + k * 40, dur: 1700, pitch: p, vel: 0.55 + 0.08 * k })));
  await ev((notes) => {
    const s = window.__wubl;
    if (s.playing) s.togglePlay();
    s.track = 4; s.scene = 1;
    while (s.selectedTrack.effects.length) s.removeDevice(4, 1);
    s.addDevice('piano', 4);
    if (!s.selectedTrack.clips?.[1]) s.createClip(4, 1);
    s.setClipBars?.(4);
    s.setClipNotes(4, 1, () => notes);
  }, notes);
  await page.waitForFunction(() => window.__wubl.devices.some((d) => d.kind === 'piano' && d.status === 'streaming'), null, { timeout: 15000 })
    .then(() => check('piano streams', true), () => check('piano streams', false));
  const id = await ev(() => window.__wubl.devices.find((d) => d.kind === 'piano')?.instanceId);
  const param = (pid) => ev(({ pid }) => window.__wubl.selectedTrack.instrument?.params[pid], { pid });

  // The studio knows piano's factory pianos from its hello (agents and PARAMS once saw only INIT), and PARAMS › PRESET
  // loads one: one undo step.
  const factory = await ev(() => { const s = window.__wubl; return s.hello(s.project.tracks[4].instrument)?.presets?.map((p) => p.name) ?? []; });
  check('the studio has the original factory pianos and the eight FELT models from its hello', factory.length >= 20
    && new Set(factory).size === factory.length && factory[0] === 'CONCERT GRAND' && factory.includes('PREPARED FELT'), `${factory.length}: ${factory.slice(0, 3).join(', ')}`);
  await ev(() => { const s = window.__wubl; s.track = 4; s.deviceSlot = 0; s.setLayout((l) => ({ ...l, right: { ...(l.right ?? {}), open: true, view: 'params' } })); });
  await page.waitForTimeout(400);
  await page.click('.preset[data-preset="piano"] .pn').catch(() => {});
  const items = await page.$$eval('.pmenu .pi', (els) => els.map((e) => e.textContent?.trim() ?? ''));
  check('PARAMS › PRESET lists INIT then the factory pianos', items.length === factory.length + 1 && /^INIT/.test(items[0] ?? '') && items.some((t) => t.startsWith('FELT UPRIGHT') && t.endsWith('factory')), `${items.length} items`);
  const p0 = await ev(() => window.__wubl.undoCount);
  await page.locator('.pmenu .pi', { hasText: 'HONKY TONK' }).click().catch(() => {});
  await page.waitForTimeout(300);
  check('picking HONKY TONK in PARAMS loads it in one undo step', (await param('unison')) === 22 && (await ev(() => window.__wubl.undoCount)) === p0 + 1, `unison ${await param('unison')}`);
  const shown = await page.$eval('.preset[data-preset="piano"] .pn', (e) => e.textContent?.trim()).catch(() => null);
  check('PARAMS shows HONKY TONK as the current preset', shown === 'HONKY TONK', `${shown}`);

  // Open its window.
  await ev(() => { const s = window.__wubl; s.track = 4; s.deviceSlot = 0; s.setLayout((l) => ({ ...l, bottom: { open: true, view: 'chain', max: false } })); });
  await page.waitForTimeout(500);
  const tool = await page.$(`[data-card-win="${id}"]`);
  const tb = tool && await tool.boundingBox();
  if (tb) await page.mouse.click(tb.x + tb.width / 2, tb.y + tb.height / 2);
  await page.waitForTimeout(800);
  let sf = null;
  for (const f of page.frames()) { if (await f.evaluate(() => !!document.querySelector('.gp')).catch(() => false)) { sf = f; break; } }
  check('the piano surface opens in a window', !!sf);
  if (!sf) throw new Error('no piano surface');
  const fe = await sf.frameElement();
  const shot = async (name) => { const b = await fe.boundingBox(); await page.screenshot({ path: join(shots, name), clip: { x: b.x, y: b.y, width: b.width, height: b.height } }); };
  const click = async (sel) => { const b = await (await sf.$(sel)).boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(300); };

  // A factory piano is one click and one undo step.
  const u0 = await ev(() => window.__wubl.undoCount);
  await click('button[data-preset="FELT UPRIGHT"]');
  await page.waitForTimeout(500);
  const u1 = await ev(() => window.__wubl.undoCount);
  check('FELT UPRIGHT loads its instrument', (await param('felt')) === 85 && (await param('size')) === 0, `felt ${await param('felt')}, size ${await param('size')}`);
  check('loading a factory piano is one undo step', u1 === u0 + 1, `undo ${u0} → ${u1}`);
  await click('button[data-preset="CONCERT GRAND"]');

  // The sustain pedal on the surface is the SUSTAIN parameter (so it can be automated and MIDI-learned).
  const sus = await (await sf.$('.pedal [data-param="pedal"], [data-param="pedal"]')).boundingBox();
  await page.mouse.move(sus.x + sus.width / 2, sus.y + sus.height - 4); await page.mouse.down();
  await page.mouse.move(sus.x + sus.width / 2, sus.y + 2, { steps: 8 }); await page.mouse.up();
  await page.waitForTimeout(300);
  check('dragging the SUS pedal sets SUSTAIN', (await param('pedal')) > 90, `${await param('pedal')}`);

  // Sound and keeping up, pedal down, all chords ringing.
  await ev(() => window.__wubl.launchScene(1));
  await page.waitForTimeout(2500);
  const x0 = await ev(() => window.__wubl.xruns);
  const peaks = await ev(async () => { const out = []; const t0 = performance.now(); while (performance.now() - t0 < 5000) { out.push(window.__wubl.meters.peaks[4]); await new Promise((r) => setTimeout(r, 25)); } return out; });
  const xruns = (await ev(() => window.__wubl.xruns)) - x0;
  const peak = Math.max(...peaks);
  check('it sounds: track 5 meters the progression', peak > 0.02 && peak <= 1, `peak ${peak.toFixed(3)}`);
  check('no underruns over 5 s of pedalled five-note chords with the surface open', xruns <= 1, `xruns +${xruns}`);
  await shot('piano-surface.png');

  // The expressive pages in PARAMS.
  await ev(() => { const s = window.__wubl; s.setLayout?.((l) => ({ ...l, right: { ...(l.right ?? {}), open: true, view: 'params' } })); });
  await page.waitForTimeout(600);
  const pp = await page.$('.params, [data-view="params"]');
  const pb = pp && await pp.boundingBox();
  if (pb) await page.screenshot({ path: join(shots, 'piano-params.png'), clip: { x: pb.x, y: pb.y, width: pb.width, height: Math.min(pb.height, 620) } });
  check('PARAMS shows the piano pages', !!pb);
  await page.screenshot({ path: join(shots, 'piano-studio.png') });

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
} catch (e) {
  console.error(e); failures++;
} finally {
  server.kill();
}
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);
