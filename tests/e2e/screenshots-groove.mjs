// A clip launched while stopped plays groove-only: checks it in the real studio and takes the screenshots for docs.
// Headless only (never opens a window); 1440×900 at 2× into docs/screenshots/groove-*.png.
//
//   node tests/e2e/screenshots-groove.mjs      (expects apps/studio/dist to be built; WUBL_PORT overrides 4343)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = process.env.WUBL_PORT ?? '4343';
const BASE = `http://127.0.0.1:${PORT}`;
const out = join(root, 'docs/screenshots');
mkdirSync(out, { recursive: true });
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'exec', 'vite', 'preview', '--host', '127.0.0.1', '--port', PORT, '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
const BAR = 3840;
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failed++; };

try {
  for (let i = 0; i < 300; i++) { try { if ((await fetch(`${BASE}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  // The demo song: a full timeline, so a song that plays along would be heard and seen.
  await page.goto(`${BASE}/`);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); indexedDB.deleteDatabase('wubl-samples'); localStorage.clear(); });
  await page.reload();
  // The gesture that starts audio, on the logo: nothing there to drag.
  await page.mouse.click(16, 16);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 5 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 30000 });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const shot = async (name) => { await page.mouse.move(1, 1); await page.waitForTimeout(300); await page.screenshot({ path: join(out, `groove-${name}.png`) }); console.log(`groove-${name}.png`); };
  /** The loudest meter of each track over `ms`. */
  const loudest = (ms) => ev(async (ms) => {
    const s = window.__wubl, n = s.project.tracks.length, max = Array(n).fill(0);
    for (const end = performance.now() + ms; performance.now() < end; await new Promise((r) => setTimeout(r, 30))) {
      for (let i = 0; i < n; i++) max[i] = Math.max(max[i], s.meters.peaks[i] ?? 0);
    }
    return max;
  }, ms);

  // Song parked at bar 17, mid-song, where every track has a region.
  await ev((t) => window.__wubl.setCue(t), 16 * BAR);
  await ev(() => window.__wubl.usePreset('COMPOSE'));
  // A clip on a track whose timeline is busy at bar 17, so the other tracks would sound if the song came along.
  const { track, slot } = await ev(() => {
    const s = window.__wubl;
    for (let i = 0; i < s.project.tracks.length; i++) { const r = s.project.tracks[i].slots.findIndex((c) => c); if (r >= 0 && s.project.tracks[i].instrument) return { track: i, slot: r }; }
    return { track: -1, slot: -1 };
  });
  check(track >= 0, `found a clip (track ${track + 1}, slot ${slot + 1})`);
  await ev(({ track, slot }) => window.__wubl.select({ track, scene: slot }), { track, slot });
  const label = await ev(({ track, slot }) => `${window.__wubl.project.tracks[track].name} ${window.__wubl.project.tracks[track].slots[slot].name}`, { track, slot });
  await page.waitForTimeout(1500); // clicked at once after the layout switch, the cell did not launch (cause not pinned down)
  await page.locator(`button.cell[aria-label="${label}"]`).first().click();
  await page.waitForFunction(() => window.__wubl.playing, null, { timeout: 5000 });
  const solo = await loudest(2500);
  const st = await ev(() => ({ grooveOnly: window.__wubl.grooveOnly, songTick: window.__wubl.songTick, tick: window.__wubl.tick, cue: window.__wubl.cue }));
  check(st.grooveOnly, 'a clip launched while stopped runs groove-only');
  check(st.songTick === null && st.cue === 16 * BAR, 'the song position stays parked at the cue');
  check(st.tick !== null, 'the clip itself is running');
  check(solo[track] > 0.01, `the clip is heard (peak ${solo[track].toFixed(3)})`);
  const others = solo.filter((_, i) => i !== track);
  check(Math.max(...others) < 0.002, `every other track is silent (max ${Math.max(...others).toFixed(4)})`);
  check(await page.locator('[data-groove-only-status]').isVisible(), 'the status bar says GROOVE ONLY');
  check(await ev(() => { const h = document.querySelector('header'); return h.scrollWidth <= h.clientWidth; }), 'the header keeps its width (nothing pushed off at 1440)');
  await shot('1-clip-only');
  await page.setViewportSize({ width: 1180, height: 700 });
  await page.waitForTimeout(400);
  check(await ev(() => ['header', 'footer'].every((t) => { const h = document.querySelector(t); return h.scrollWidth <= h.clientWidth; })), 'header and status bar fit at the 1180 minimum');
  await page.setViewportSize({ width: 1440, height: 900 });

  await ev(() => window.__wubl.usePreset('ARRANGE'));
  await page.waitForTimeout(600);
  await shot('2-timeline-parked');

  // Bring the song in: the timeline joins from bar 17 on the next launch quantum, the clip keeps going.
  await page.click('.song-in button');
  await page.waitForFunction(() => window.__wubl.songTick !== null, null, { timeout: 8000 });
  const joined = await loudest(2500);
  const st2 = await ev(() => ({ grooveOnly: window.__wubl.grooveOnly, songTick: window.__wubl.songTick }));
  check(!st2.grooveOnly && st2.songTick >= 16 * BAR && st2.songTick < 20 * BAR, `+ SONG brings the song in from the cue (at ${(st2.songTick / BAR + 1).toFixed(2)})`);
  check(joined.filter((_, i) => i !== track).some((p) => p > 0.01), 'the other tracks play their timeline');
  await shot('3-song-in');

  // Stop, then launch and stop the same clip: the transport stops by itself, and play is the whole song again.
  await ev(() => window.__wubl.togglePlay());
  await page.waitForFunction(() => !window.__wubl.playing, null, { timeout: 5000 });
  await ev((t) => window.__wubl.setCue(t), 16 * BAR);
  await ev(({ track, slot }) => window.__wubl.launch(track, slot), { track, slot });
  await page.waitForFunction(() => window.__wubl.grooveOnly, null, { timeout: 5000 });
  await page.waitForTimeout(800);
  await ev(({ track, slot }) => window.__wubl.launch(track, slot), { track, slot });
  await page.waitForFunction(() => !window.__wubl.playing, null, { timeout: 8000 }).then(() => check(true, 'stopping the last clip stops the transport'), () => check(false, 'stopping the last clip stops the transport'));
  // Read at the audible frame, a little behind the scheduler.
  const back = await page.waitForFunction(() => window.__wubl.tracks.every((t) => t.source === 'timeline'), null, { timeout: 3000 }).then(() => true, () => false);
  check(back, 'every track is back on its timeline');
  await ev(() => window.__wubl.togglePlay());
  await page.waitForFunction(() => window.__wubl.songTick !== null, null, { timeout: 5000 });
  const song = await loudest(2000);
  check(song.filter((p) => p > 0.01).length >= 2, 'play then plays the song');
  await ev(() => window.__wubl.togglePlay());
  await browser.close();
} catch (e) {
  console.error(e);
  failed++;
} finally {
  server.kill();
}
console.log(failed ? `${failed} FAILED` : 'groove-only: all ok');
process.exit(failed ? 1 : 0);
