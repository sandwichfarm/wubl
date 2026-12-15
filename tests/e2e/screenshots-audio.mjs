// Screenshots of the audio workflows in the real studio (issue #25), for docs/audio.md.
// Headless only (never opens a window); 1440×900 at 2× into docs/screenshots/audio-*.png.
//
//   node tests/e2e/screenshots-audio.mjs      (expects apps/studio/dist to be built; WUBL_PORT overrides 4342)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = process.env.WUBL_PORT ?? '4342';
const BASE = `http://127.0.0.1:${PORT}`;
const out = join(root, 'docs/screenshots');
mkdirSync(out, { recursive: true });
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'exec', 'vite', 'preview', '--host', '127.0.0.1', '--port', PORT, '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });

/** A 16-bit mono WAV drawn by `fn(t)` (seconds → -1..1). */
function wav(seconds, fn, rate = 44100) {
  const n = Math.round(seconds * rate), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, fn(i / rate))) * 30000), 44 + i * 2);
  return b;
}
// Deterministic noise.
let seed = 7; const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x3fffffff - 1; };
// Two bars of a break at 120 BPM: kick on 1 and 3 (and the "and" of 3), snare on 2 and 4, hats on eighths.
const brk = wav(4, (t) => {
  const beat = 0.5, b = t / beat, pos = t % beat, bar = Math.floor(b) % 4;
  const kick = (bar === 0 || bar === 2 ? 1 : 0) * Math.sin(2 * Math.PI * (50 + 90 * Math.exp(-pos * 30)) * pos) * Math.exp(-pos * 9);
  const ghost = bar === 2 && pos > 0.25 ? Math.sin(2 * Math.PI * 60 * (pos - 0.25)) * Math.exp(-(pos - 0.25) * 12) * 0.7 : 0;
  const snare = (bar === 1 || bar === 3 ? 1 : 0) * (noise() * 0.7 + Math.sin(2 * Math.PI * 190 * pos) * 0.4) * Math.exp(-pos * 14);
  const hp = t % 0.25;
  const hat = noise() * 0.22 * Math.exp(-hp * 60);
  return kick * 0.9 + ghost + snare * 0.8 + hat;
});
const vox = wav(1.6, (t) => Math.sin(2 * Math.PI * 330 * t + Math.sin(2 * Math.PI * 5 * t) * 2) * Math.min(1, t * 20) * Math.exp(-t * 1.2) * 0.6);
const pad = wav(6, (t) => (Math.sin(2 * Math.PI * 130.8 * t) + Math.sin(2 * Math.PI * 196 * t) * 0.6 + Math.sin(2 * Math.PI * 261.6 * t * 1.003) * 0.4) * Math.min(1, t) * Math.min(1, (6 - t) * 2) * 0.35);

try {
  for (let i = 0; i < 300; i++) { try { if ((await fetch(`${BASE}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({
    headless: true,
    args: ['--headless=new', '--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await context.grantPermissions(['microphone'], { origin: BASE });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.goto(`${BASE}/?starter`);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); indexedDB.deleteDatabase('wubl-samples'); localStorage.clear(); });
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 30000 });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const shot = async (name) => { await page.mouse.move(1, 1); await page.waitForTimeout(400); await page.screenshot({ path: join(out, `audio-${name}.png`) }); console.log(`audio-${name}.png`); };
  const E = await ev(() => window.__wubl.project.tracks.findIndex((t) => !t.instrument && t.slots.every((c) => !c)));

  // Import: a pad and a vocal chop on the next track, then the break through the file picker.
  await ev((E) => window.__wubl.select({ track: E + 1, scene: 0 }), E);
  await page.setInputFiles('input[data-import-sample]', [{ name: 'pad_c3.wav', mimeType: 'audio/wav', buffer: pad }, { name: 'vox_chop.wav', mimeType: 'audio/wav', buffer: vox }]);
  await page.waitForFunction((E) => window.__wubl.project.tracks[E + 1].slots[1]?.audio, E, { timeout: 15000 });
  await ev((E) => window.__wubl.select({ track: E, scene: 0 }), E);
  await page.setInputFiles('input[data-import-sample]', { name: 'break_120.wav', mimeType: 'audio/wav', buffer: brk });
  await page.waitForFunction((E) => window.__wubl.project.tracks[E].slots[0]?.audio, E, { timeout: 15000 });
  await page.locator('[data-samples]').scrollIntoViewIfNeeded().catch(() => {});
  await shot('import');

  // Slice the break by 1/4 (one slice per hit) and send it to STEPS.
  await page.click('[data-slice-mode="1/4"]');
  await page.click('[data-wave-slice-steps]');
  await page.waitForSelector('.steps[data-steps-slices]');
  await shot('steps');

  // Back to WAVE: the committed slice markers.
  await ev(() => window.__wubl.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: true, view: 'wave' } })));
  await page.waitForSelector('[data-wave]');
  await shot('wave');

  // INSPECT: the AUDIO section, warped to a slower song tempo.
  await ev(() => window.__wubl.setBpm(96));
  await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { ...l.right, open: true, view: 'inspect' } })));
  await ev((E) => window.__wubl.stretchClip(E, 0), E);
  await page.locator('details[data-inspect-audio]').scrollIntoViewIfNeeded().catch(() => {});
  await shot('inspect');

  // Bounce dialog on a synth clip.
  await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { ...l.right, view: 'params' }, bottom: { ...l.bottom, view: null } })));
  await ev(() => { const s = window.__wubl; s.select({ track: 2, scene: 0 }); s.openBounce(2, 0, 'clip'); });
  await page.waitForSelector('[data-bounce-dialog]');
  await shot('bounce');
  await page.keyboard.press('Escape');

  // Record: arm the audio track, ● on, launch an empty cell; mid-take.
  await ev((E) => window.__wubl.select({ track: E, scene: 2 }), E);
  await page.keyboard.press('Shift+KeyR');
  await page.waitForFunction(() => window.__wubl.live === 'on', null, { timeout: 10000 });
  await ev(() => { window.__wubl.rec = true; });
  await page.click(`[data-drop-cell="${E}:2"]`);
  await page.waitForFunction(() => window.__wubl.take?.phase === 'recording' && window.__wubl.take.seconds > 2.2, null, { timeout: 15000 });
  await page.waitForFunction(() => !/-inf/.test(document.querySelector('[data-take-status]')?.textContent ?? ''), null, { timeout: 4000 }).catch(() => {});
  await shot('record');
  await ev(async () => { await window.__wubl.stopTake(true); if (window.__wubl.playing) window.__wubl.togglePlay(); window.__wubl.rec = false; });

  await browser.close();
} finally {
  server.kill();
}
