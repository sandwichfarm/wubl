// Headless check of the demo song (never opens a visible window):
//
//   node tests/e2e/demo.mjs            (expects apps/studio/dist to be built)
//
// A fresh studio opens "late tram home" on the TIMELINE. Every module streams;
// played live through LIFT 2 (everything at once) it keeps up with no underruns;
// and EXPORT renders the whole arrangement, loud but unclipped, the same bytes twice.
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures++;
};

try {
  for (let i = 0; i < 200; i++) { try { if ((await fetch('http://127.0.0.1:4317/')).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('http://127.0.0.1:4317/');
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); localStorage.clear(); });
  await page.reload();
  await page.mouse.click(700, 450); // the wake overlay
  await page.waitForFunction(() => window.__wubl?.devices.length >= 16 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 30000 }).catch(() => {});
  const S = (fn, arg) => page.evaluate(fn, arg);

  const first = await S(() => {
    const s = window.__wubl; const a = s.project.arrangement;
    let end = 0; for (const lane of a?.lanes ?? []) for (const r of lane) end = Math.max(end, r.startTick + r.lengthTicks);
    return {
      name: s.project.name, view: s.layout.centre.view, preset: s.preset, bpm: s.project.bpm,
      bars: end / 3840, markers: a?.markers.map((m) => m.name) ?? [], lanes: a?.lanes.filter((l) => l.length > 0).length ?? 0,
      devices: s.devices.map((d) => `${d.kind}:${d.status}`),
    };
  });
  check('a fresh studio opens the demo song on the TIMELINE', first.name === 'late tram home' && first.view === 'timeline' && first.preset === 'ARRANGE', `${first.name} · ${first.view} · ${first.preset}`);
  check('the song is arranged: 80 bars, 8 lanes, section markers', first.bars === 80 && first.lanes === 8 && first.markers.join(',') === 'INTRO,VERSE,LIFT,BREAK,VERSE 2,LIFT 2,OUTRO', `${first.bars} bars, ${first.lanes} lanes, ${first.markers.join(',')}`);
  check('all 16 modules stream (keys, dust and tape included)', first.devices.length === 16 && first.devices.every((d) => d.endsWith(':streaming')) && ['keys', 'dust', 'fx-tape'].every((k) => first.devices.some((d) => d.startsWith(`${k}:`))), first.devices.join(' '));

  // Live, through LIFT 2 (all eight tracks): no underruns, sound on the master.
  await S(() => window.__wubl.seek(56 * 3840));
  const x0 = await S(() => window.__wubl.xruns);
  await page.keyboard.press(' ');
  let master = 0;
  for (let i = 0; i < 20; i++) { await page.waitForTimeout(1000); master = Math.max(master, await S(() => Math.max(...window.__wubl.meters.master))); }
  const live = await S(() => ({ xruns: window.__wubl.xruns, playing: window.__wubl.playing, tick: window.__wubl.songTick, stopped: window.__wubl.devices.filter((d) => d.status !== 'streaming').length }));
  await page.keyboard.press(' ');
  check('20 s live through LIFT 2 (every track at once): plays the timeline, no underruns, every module still streaming', live.playing && live.tick > 62 * 3840 && live.xruns - x0 === 0 && live.stopped === 0 && master > 0.05, `xruns +${live.xruns - x0}, bar ${(live.tick / 3840 + 1).toFixed(1)}, master peak ${master.toFixed(3)}, ${live.stopped} not streaming`);

  // Export: the whole timeline, loud and unclipped, and the same bytes every time (keys, dust and tape are deterministic).
  const wav = await S(async () => {
    const a = new Uint8Array(await (await window.__wubl.exportScenes('song')).arrayBuffer());
    const b = new Uint8Array(await (await window.__wubl.exportScenes('song')).arrayBuffer());
    let same = a.length === b.length; for (let i = 0; same && i < a.length; i++) if (a[i] !== b[i]) same = false;
    const buf = new Int16Array(a.buffer, 44, (a.length - 44) >> 1);
    let peak = 0; let sum = 0;
    for (let i = 0; i < buf.length; i++) { const x = Math.abs(buf[i]); if (x > peak) peak = x; sum += x * x; }
    return { same, seconds: buf.length / 2 / 48000, peak: peak / 32768, rms: Math.sqrt(sum / buf.length) / 32768 };
  });
  check('export twice → identical bytes', wav.same);
  const songSeconds = 80 * 240 / first.bpm;
  check('EXPORT renders the whole song (80 bars + tail), peak under 0 dBFS, not quiet', wav.seconds > songSeconds && wav.seconds < songSeconds + 6 && wav.peak < 0.99 && wav.rms > 0.06,
    `${wav.seconds.toFixed(1)} s, peak ${(20 * Math.log10(wav.peak)).toFixed(2)} dBFS, rms ${(20 * Math.log10(wav.rms)).toFixed(1)} dBFS`);

  // FILE → New from → Starter groove still loads the session groove (as a new project).
  await page.getByRole('button', { name: /^FILE/ }).click();
  await page.getByRole('menuitem', { name: /^New from/ }).hover();
  await page.getByRole('menuitem', { name: 'Starter groove' }).click();
  await page.waitForFunction(() => window.__wubl.devices.length === 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 }).catch(() => {});
  const starter = await S(() => ({ name: window.__wubl.project.name, view: window.__wubl.layout.centre.view, n: window.__wubl.devices.length }));
  check('FILE → New from → Starter groove loads the session groove', starter.name === 'first wubl' && starter.view === 'groove' && starter.n === 7, JSON.stringify(starter));

  const said = await S(() => /napplet/i.test(document.querySelector('#app').innerText));
  check('the UI never says napplet', !said);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.kill();
}
process.exit(failures ? 1 : 0);
