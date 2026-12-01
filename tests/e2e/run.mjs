// Headless end-to-end check of the built studio: real sandboxed device frames,
// real kehto INC routing, the real worklet. Never opens a visible window.
//
//   node tests/e2e/run.mjs            (expects apps/studio/dist to be built)
//
// It loads the demo, launches scenes, and asserts: every device streams, the
// master meter moves, there are no stopped devices, and underruns stay ~0.
// Then it exports a scene to WAV and checks the file is non-silent.
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 4317;
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures++;
};

try {
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('preview server did not start')), 20000);
    server.stdout.on('data', (d) => { if (String(d).includes(String(PORT))) { clearTimeout(t); resolve(); } });
  });
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await page.evaluate(() => indexedDB.deleteDatabase('wubl'));
  await page.reload();
  await page.mouse.click(400, 400); // the wake overlay
  await page.waitForFunction(() => {
    const s = window.__wubl;
    return s && s.devices.length > 0 && s.devices.every((d) => d.status === 'streaming');
  }, null, { timeout: 20000 }).catch(() => {});
  const devs = await page.evaluate(() => window.__wubl.devices.map((d) => `${d.kind}:${d.status}${d.error ? `(${d.error})` : ''}`));
  check('all demo devices stream', devs.length >= 4 && devs.every((d) => d.includes(':streaming')), devs.join(' '));

  await page.evaluate(() => window.__wubl.launchScene(1));
  await page.waitForTimeout(6000);
  const s1 = await page.evaluate(() => {
    const s = window.__wubl;
    return { playing: s.playing, master: Math.max(...s.meters.master), xruns: s.xruns, horizon: s.horizon, tick: s.tick, inc: s.incPerSec, stopped: s.devices.filter((d) => d.status === 'stopped').length };
  });
  check('transport runs', s1.playing && s1.tick > 0, `tick ${s1.tick}`);
  check('sound reaches the master', s1.master > 0.01, `peak ${s1.master.toFixed(3)}`);
  check('no device stopped', s1.stopped === 0, `${s1.stopped} stopped`);
  check('underruns stay near zero', s1.xruns <= 2, `xruns ${s1.xruns}, horizon ${s1.horizon}ms, INC ${s1.inc}/s`);

  await page.evaluate(() => window.__wubl.launchScene(3));
  await page.waitForTimeout(3000);
  const s2 = await page.evaluate(() => window.__wubl.tracks.map((t) => t.slot));
  check('scene launch switches clips on the bar', s2[0] === 3, `slots ${JSON.stringify(s2)}`);

  const wav = await page.evaluate(async () => {
    const blob = await window.__wubl.exportScenes('scene');
    const buf = new Int16Array((await blob.arrayBuffer()).slice(44));
    let peak = 0; for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i]));
    return { bytes: blob.size, peak };
  });
  check('WAV export is non-silent', wav.bytes > 100000 && wav.peak > 300, `${wav.bytes} bytes, peak ${wav.peak}`);

  await page.evaluate(() => window.__wubl.launchScene(1));
  await page.waitForTimeout(3000);
  const s3 = await page.evaluate(() => ({ master: Math.max(...window.__wubl.meters.master), stopped: window.__wubl.devices.filter((d) => d.status === 'stopped').length }));
  check('playback resumes after export', s3.master > 0.01 && s3.stopped === 0, `peak ${s3.master.toFixed(3)}`);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.kill();
}
process.exit(failures ? 1 : 0);
