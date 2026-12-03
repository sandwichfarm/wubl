// Sidechains (protocol 0.3) and the OP-1 vocoder, end to end in the built
// studio, headless (never a visible window). A track's sound modulates the
// vocoder on another track, pre-fader; chained sidechains; loops refused;
// export with a sidechain is deterministic and actually uses it; the live
// input (Chromium's fake microphone) drives it; the choice survives a reload
// without asking for the microphone again. Writes the screenshots.
//
//   WUBL_PORT=4327 node tests/e2e/vocoder.mjs [outDir]   (expects apps/studio/dist to be built)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(process.env.WUBL_PORT ?? 4317);
const BASE = `http://127.0.0.1:${PORT}`;
const shots = resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(root, 'docs/screenshots'));
const op1Shots = join(root, 'docs/op1/screenshots');
mkdirSync(shots, { recursive: true });

const server = spawn('pnpm', ['--filter', '@wubl/studio', 'exec', 'vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };

/** Pull an export (Int16 WAV) out of the page. */
async function exportWav(page, mode) {
  return page.evaluate(async (m) => {
    const blob = await window.__wubl.exportScenes(m);
    const u8 = new Uint8Array(await blob.arrayBuffer());
    let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
    return btoa(s);
  }, mode).then((b64) => Buffer.from(b64, 'base64'));
}
const peakOf = (wav) => { const x = new Int16Array(wav.buffer.slice(wav.byteOffset + 44, wav.byteOffset + wav.byteLength)); let p = 0; for (const v of x) p = Math.max(p, Math.abs(v)); return p; };

try {
  for (let i = 0; i < 200; i++) { try { if ((await fetch(`${BASE}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({
    headless: true,
    args: ['--headless=new', '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await context.grantPermissions(['microphone'], { origin: BASE });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); if (m.text().includes('[wubl]')) console.log('  console:', m.text()); });
  await page.goto(`${BASE}/?starter`);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); localStorage.clear(); });
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const peaks = () => ev(() => window.__wubl.meters.peaks.slice());
  /** The highest meter peak per track over `ms` (meters are short windows). */
  const peakOver = async (ms) => {
    const best = Array(8).fill(0);
    for (let t = 0; t < ms; t += 100) { (await peaks()).forEach((p, i) => { best[i] = Math.max(best[i], p); }); await page.waitForTimeout(100); }
    return best;
  };
  const streaming = (kind, n = 1) => page.waitForFunction(({ kind, n }) => window.__wubl.devices.filter((d) => d.kind === kind && d.status === 'streaming').length >= n, { kind, n }, { timeout: 15000 }).then(() => true, () => false);

  // ---------------------------------------------------------------- setup
  // Track 1 is the starter's KIT (the modulator). Track 5 gets the vocoder with a held chord in scene 2, MIX 99.
  const BAR = 3840; // ticks (PPQ 960)
  const chord = [48, 55, 60, 64].map((pitch) => ({ tick: 0, dur: BAR * 2 - 10, pitch, vel: 0.9 }));
  await ev((notes) => {
    const s = window.__wubl;
    s.track = 4; s.scene = 1;
    s.addDevice('op1-vocoder', 4);
    s.createClip(4, 1, 2);
    s.setClipNotes(4, 1, () => notes);
    // Only the kit and the vocoder in scene 2.
    for (const t of [1, 2, 3]) s.setClip(t, 1, null);
  }, chord);
  check('vocoder module streams', await streaming('op1-vocoder'));
  const hello = await ev(() => window.__wubl.devices.find((d) => d.kind === 'op1-vocoder')?.hello);
  check('vocoder declares a sidechain (protocol 0.3)', hello?.sidechain === true && hello?.protocol === '0.3.0', `${hello?.protocol} sidechain=${hello?.sidechain}`);
  const vocId = await ev(() => window.__wubl.project.tracks[4].instrument.id);
  await ev((id) => window.__wubl.setParam(id, 'mix', 99), vocId);
  await ev(() => window.__wubl.launchScene(1));
  await page.waitForTimeout(1500);

  // ---------------------------------------------------------------- 1. no sidechain at MIX 99: silent
  let p = await peakOver(1500);
  check('MIX 99 without a sidechain: the vocoder track is silent while the kit plays', p[4] < 0.002 && p[0] > 0.05, `vocoder ${p[4].toFixed(4)}, kit ${p[0].toFixed(3)}`);

  // ---------------------------------------------------------------- 2. pick the kit in the inspector
  await ev(() => window.__wubl.setLayout((l) => ({ ...l, centre: { view: 'groove' }, bottom: { open: true, view: 'chain', max: false }, right: { open: true, view: 'inspect' } })));
  await ev(() => { window.__wubl.track = 4; window.__wubl.deviceSlot = 0; });
  await page.waitForSelector('[data-sidechain-picker]', { timeout: 5000 }).then(() => check('inspector shows the SIDECHAIN picker for the vocoder', true), () => check('inspector shows the SIDECHAIN picker for the vocoder', false));
  const self = await page.$('[data-sidechain-picker] button[data-sc="4"]');
  check('its own track is not offered', !!self && (await self.isDisabled()));
  await page.click('[data-sidechain-picker] button[data-sc="0"]');
  await page.waitForTimeout(300);
  const sc = await ev(() => ({ stored: window.__wubl.project.tracks[4].instrument.sidechain, kit: window.__wubl.project.tracks[0].id, now: window.__wubl.sidechainOf(4) }));
  check('clicking 1 stores the kit track id on the vocoder', sc.stored === sc.kit && sc.now?.kind === 'track' && sc.now.track === 0, JSON.stringify(sc.now));
  const chip = await page.$eval('[data-card-sc]', (e) => [e.getAttribute('data-card-sc'), e.textContent]).catch(() => null);
  check('the chain card shows SC ← 1', chip?.[0] === '0' && chip?.[1]?.includes('1'), String(chip));
  await page.waitForTimeout(800);
  p = await peakOver(2000);
  check('with the kit as sidechain, the vocoder sounds', p[4] > 0.03, `vocoder ${p[4].toFixed(3)}`);
  await page.screenshot({ path: join(shots, 'vocoder-sidechain.png') });

  // ---------------------------------------------------------------- 3. pre-fader: a muted modulator still drives it
  await ev(() => window.__wubl.editTrack(0, (t) => ({ ...t, mute: true })));
  await page.waitForTimeout(600);
  p = await peakOver(2000);
  check('muting the kit silences it but the vocoder still speaks (pre-fader tap)', p[0] === 0 && p[4] > 0.03, `kit ${p[0]}, vocoder ${p[4].toFixed(3)}`);

  // ---------------------------------------------------------------- 4. timing: no underruns with a sidechain dependency
  const x0 = await ev(() => window.__wubl.xruns);
  await page.waitForTimeout(4000);
  const x1 = await ev(() => window.__wubl.xruns);
  check('no underruns over 4 s with the sidechain wait in the chain', x1 - x0 <= 1, `xruns +${x1 - x0}`);

  // ---------------------------------------------------------------- 5. chained sidechains, and loops refused
  await ev((notes) => {
    const s = window.__wubl;
    s.addDevice('op1-vocoder', 5);
    s.createClip(5, 1, 2);
    s.setClipNotes(5, 1, () => notes.map((n) => ({ ...n, pitch: n.pitch + 7 })));
  }, chord);
  check('second vocoder streams', await streaming('op1-vocoder', 2));
  const chained = await ev(() => {
    const s = window.__wubl;
    s.setParam(s.project.tracks[5].instrument.id, 'mix', 99);
    const ok = s.setSidechain(5, 4); // track 6 listens to track 5's vocoder
    const loop = s.setSidechain(4, 5); // track 5 may not then listen to track 6
    return { ok, loop, still: s.sidechainOf(4), choices: s.sidechainChoices(4) };
  });
  check('a vocoder can listen to another vocoder (chained)', chained.ok);
  check('a loop is refused and the old source kept', chained.loop === false && chained.still?.kind === 'track' && chained.still.track === 0 && chained.choices[5] === false, JSON.stringify(chained));
  await ev(() => window.__wubl.launchScene(1));
  await page.waitForTimeout(1500);
  p = await peakOver(2000);
  check('the chained vocoder sounds too', p[5] > 0.03 && p[4] > 0.03, `t5 ${p[4].toFixed(3)} t6 ${p[5].toFixed(3)}`);
  await ev(() => { window.__wubl.track = 4; window.__wubl.deviceSlot = 0; });
  await page.waitForTimeout(200);
  const disabled = await page.$eval('[data-sidechain-picker] button[data-sc="5"]', (b) => b.disabled).catch(() => null);
  check('the picker disables the track that would loop', disabled === true);

  // ---------------------------------------------------------------- 6. export: deterministic, and the sidechain is in it
  await ev(() => { if (window.__wubl.playing) window.__wubl.togglePlay(); window.__wubl.scene = 1; });
  const a = await exportWav(page, 'scene');
  const b = await exportWav(page, 'scene');
  check('export with sidechains twice → identical bytes', a.length > 44 && a.equals(b), `${a.length} vs ${b.length} bytes`);
  check('export is not silent (the muted kit still drives both vocoders)', peakOf(a) > 500, `peak ${peakOf(a)}`);
  await ev(() => { window.__wubl.setSidechain(4, null); window.__wubl.setSidechain(5, null); });
  const none = await exportWav(page, 'scene');
  check('without sidechains the same export is silent (MIX 99, kit muted): the sidechain was really used', peakOf(none) < 50, `peak ${peakOf(none)}`);
  await ev(() => window.__wubl.removeDevice(5, 0));

  // ---------------------------------------------------------------- 7. the live input
  await ev(() => { window.__wubl.track = 4; window.__wubl.deviceSlot = 0; window.__wubl.launchScene(1); });
  await page.click('[data-sidechain-picker] button[data-sc="live"]');
  await page.waitForFunction(() => window.__wubl.live === 'on', null, { timeout: 8000 }).then(() => check('LIVE arms the microphone (fake device)', true), async () => check('LIVE arms the microphone (fake device)', false, await ev(() => `${window.__wubl.live} ${window.__wubl.liveError}`)));
  await page.waitForTimeout(2500);
  // Chromium's fake microphone beeps: track the input level's peak alongside the vocoder's.
  let inMax = 0;
  const best = Array(8).fill(0);
  for (let t = 0; t < 3000; t += 50) {
    const r = await ev(() => ({ l: window.__wubl.liveLevel, p: window.__wubl.meters.peaks.slice() }));
    inMax = Math.max(inMax, r.l); r.p.forEach((v, i) => { best[i] = Math.max(best[i], v); });
    if (t === 1500) await page.screenshot({ path: join(shots, 'vocoder-live.png') });
    await page.waitForTimeout(50);
  }
  const live = await ev(() => ({ stats: window.__wubl.studio.liveStats(), sc: window.__wubl.sidechainOf(4) }));
  check('the live input is captured (fake microphone)', live.stats !== null && inMax > 0.01 && live.sc?.kind === 'live', `input peak ${inMax.toFixed(3)} ${JSON.stringify(live)}`);
  check('the live input drives the vocoder', best[4] > 0.01, `vocoder ${best[4].toFixed(3)}`);
  check('live jitter buffer stays primed (≤ 2 underflows)', (live.stats?.underflows ?? 99) <= 2, JSON.stringify(live.stats));
  // Disarm: the live sidechain is silence now, so at MIX 99 the vocoder goes quiet (it was the mic, not the kit).
  await ev(() => window.__wubl.disarmLive());
  await page.waitForTimeout(800);
  p = await peakOver(1500);
  check('disarming the microphone silences the live-sidechained vocoder', p[4] < 0.002, `vocoder ${p[4].toFixed(4)}`);
  await ev(() => window.__wubl.armLive());
  await page.waitForFunction(() => window.__wubl.live === 'on', null, { timeout: 8000 }).catch(() => {});

  // ---------------------------------------------------------------- 8. the OP-1 screen, live
  await ev(() => { window.__wubl.setSidechain(4, 0); window.__wubl.setLayout((l) => ({ ...l, bottom: { open: true, view: 'surface', max: false }, right: { open: true, view: 'params' } })); });
  await page.waitForTimeout(1500);
  const box = await page.evaluate(() => {
    const vw = innerWidth; const vh = innerHeight;
    const f = [...document.querySelectorAll('iframe')].map((e) => e.getBoundingClientRect())
      .filter((r) => r.width >= 200 && r.x >= 0 && r.y >= 0 && r.right <= vw && r.bottom <= vh)
      .sort((x, y) => y.width * y.height - x.width * x.height)[0];
    return f ? { x: f.x, y: f.y, width: f.width, height: f.height } : null;
  });
  check('vocoder surface on screen', !!box);
  if (box) await page.screenshot({ path: join(op1Shots, 'vocoder.png'), clip: { x: box.x - 6, y: box.y - 6, width: box.width + 12, height: box.height + 12 } });

  // ---------------------------------------------------------------- 8b. the source goes away mid-play: no stall, silence
  const xa = await ev(() => window.__wubl.xruns);
  await ev(() => window.__wubl.removeDevice(0, 0));
  await page.waitForTimeout(1200);
  p = await peakOver(1500);
  const gone = await ev(() => ({ st: window.__wubl.devices.find((d) => d.kind === 'op1-vocoder')?.status, xruns: window.__wubl.xruns, sc: window.__wubl.sidechainOf(4), stored: window.__wubl.project.tracks[4].instrument.sidechain }));
  check('removing the source instrument: the vocoder keeps streaming and goes silent (MIX 99)', gone.st === 'streaming' && p[4] < 0.002, `${gone.st}, vocoder ${p[4].toFixed(4)}`);
  check('…without underruns (no render left waiting)', gone.xruns - xa <= 1, `xruns +${gone.xruns - xa}`);
  check('…and the choice is kept for when an instrument comes back', gone.sc?.kind === 'track' && typeof gone.stored === 'string', JSON.stringify(gone.sc));
  await ev(() => window.__wubl.addDevice('drums', 0));
  check('a new instrument on the source track drives it again', await streaming('drums'));
  await page.waitForTimeout(1500);
  p = await peakOver(1500);
  check('…and the vocoder speaks again', p[4] > 0.03, `vocoder ${p[4].toFixed(3)}`);

  // ---------------------------------------------------------------- 9. persistence: the choice survives, the mic is not asked for
  await ev(() => window.__wubl.setSidechain(4, 'live'));
  await ev(() => window.__wubl.studio.disableLive());
  await page.waitForTimeout(1500); // the project autosaves
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.some((d) => d.kind === 'op1-vocoder' && d.status === 'streaming'), null, { timeout: 20000 });
  const after = await ev(() => ({ sc: window.__wubl.sidechainOf(4), live: window.__wubl.live }));
  check('after a reload the vocoder still listens to the live input', after.sc?.kind === 'live', JSON.stringify(after.sc));
  check('…but the microphone is not armed until asked (no prompt on load)', after.live === 'off', after.live);
  await ev(() => { const s = window.__wubl; s.track = 4; s.deviceSlot = 0; s.setLayout((l) => ({ ...l, right: { open: true, view: 'inspect' } })); });
  check('the inspector offers ARM for it', !!(await page.waitForSelector('[data-live-arm]', { timeout: 5000 }).catch(() => null)));

  const bad = await ev(() => window.__wubl.devices.filter((d) => d.status !== 'streaming').map((d) => `${d.kind}:${d.status}:${d.error ?? ''}`));
  check('no module stopped', bad.length === 0, bad.join(' '));
  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  await browser.close();
} finally {
  server.kill();
}
process.exitCode = failures ? 1 : 0;
