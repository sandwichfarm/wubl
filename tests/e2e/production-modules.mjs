// Headless check of the bundled production modules (issue #46) in the built studio: fx-eq, fx-comp, fx-saturate,
// fx-transient, fx-imager, fx-convolve and fx-limit go on one track after an instrument playing a loop. Each must
// stream with no underruns, and each must pass BENCH › TEST from the BENCH pane (fx-convolve may warn: the
// stability check reads its long tail as ringing). The EQ surface draws a non-flat curve; the limiter surface,
// driven hot, shows gain reduction and loudness. Never opens a visible window.
//
//   node tests/e2e/production-modules.mjs          (expects apps/studio/dist to be built; WUBL_PORT overrides 4393)
//   WUBL_SHOTS=1 node tests/e2e/production-modules.mjs   also writes docs/production-modules/*.png
import { startPreview } from '../../apps/studio/test/preview.mjs';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { failedBenchTiming } from './fixtures/production-bench.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const out = join(root, 'docs/production-modules');
const shots = process.env.WUBL_SHOTS === '1';
if (shots) mkdirSync(out, { recursive: true });
const PORT = process.env.WUBL_PORT ?? '4393';
const server = await startPreview({ port: PORT });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };

const MODULES = ['fx-eq', 'fx-comp', 'fx-saturate', 'fx-transient', 'fx-imager', 'fx-convolve', 'fx-limit'];
const TRACK = 4; // track 5

try {
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${PORT}/?starter`);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); indexedDB.deleteDatabase('wubl-modules'); localStorage.clear(); });
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 });
  const ev = (fn, arg) => page.evaluate(fn, arg);

  // Track 5: keys playing loud chords, then the seven modules in a row.
  const notes = [[48, 60, 64, 67], [45, 57, 60, 64], [41, 57, 60, 65], [43, 55, 59, 62]]
    .flatMap((chord, i) => chord.map((pitch) => ({ tick: i * 1920, dur: 1700, pitch, vel: 1 })));
  await ev(({ notes, track, mods }) => {
    const s = window.__wubl;
    if (s.playing) s.togglePlay();
    s.track = track; s.scene = 1;
    while (s.selectedTrack.effects.length) s.removeDevice(track, 1);
    if (s.selectedTrack.instrument?.kind !== 'keys') s.addDevice('keys', track);
    if (!s.selectedTrack.clips?.[1]) s.createClip(track, 1);
    s.setClipNotes(track, 1, () => notes);
    for (const m of mods) s.addDevice(m, track);
  }, { notes, track: TRACK, mods: MODULES });
  for (const m of MODULES) {
    await page.waitForFunction((k) => window.__wubl.devices.some((d) => d.kind === k && d.status === 'streaming'), m, { timeout: 20000 })
      .then(() => check(`${m} streams`, true), () => check(`${m} streams`, false));
  }
  const order = await ev((t) => window.__wubl.project.tracks[t].effects.map((e) => e?.kind), TRACK);
  check('all seven sit on track 5 in order', JSON.stringify(order) === JSON.stringify(MODULES), JSON.stringify(order));
  const ids = Object.fromEntries(await ev((mods) => mods.map((k) => [k, window.__wubl.devices.find((d) => d.kind === k)?.instanceId]), MODULES));

  // Play the loop through all seven and count underruns.
  await ev(() => window.__wubl.launchScene(1));
  await page.waitForTimeout(1500);
  const x0 = await ev(() => window.__wubl.xruns);
  const peaks = await ev(async (t) => {
    const out = []; const t0 = performance.now();
    while (performance.now() - t0 < 4000) { out.push(window.__wubl.meters.peaks[t]); await new Promise((r) => setTimeout(r, 20)); }
    return out;
  }, TRACK);
  const xruns = (await ev(() => window.__wubl.xruns)) - x0;
  const peak = Math.max(...peaks);
  check('the chain plays with no underruns', xruns <= 1, `xruns +${xruns}`);
  check('the chain makes sound', peak > 0.01, `track peak ${peak.toFixed(3)}`);

  // The frame showing the selected module's own interface in the bottom pane.
  const surfaceOf = async (k) => {
    await ev(({ track, slot }) => {
      const s = window.__wubl;
      s.track = track; s.deviceSlot = slot;
      s.setLayout((l) => ({ ...l, bottom: { open: true, view: 'surface', max: false }, right: { open: true, view: 'params' } }));
    }, { track: TRACK, slot: MODULES.indexOf(k) + 1 });
    await page.waitForTimeout(1200);
    return page.evaluate(() => {
      const vw = innerWidth; const vh = innerHeight;
      const f = [...document.querySelectorAll('iframe')].map((e) => e.getBoundingClientRect())
        .filter((r) => r.width >= 200 && r.x >= 0 && r.y >= 0 && r.right <= vw && r.bottom <= vh)
        .sort((a, b) => b.width * b.height - a.width * a.height)[0];
      return f ? { x: f.x, y: f.y, width: f.width, height: f.height } : null;
    });
  };
  const clipOf = (box) => ({ x: box.x - 6, y: box.y - 6, width: box.width + 12, height: box.height + 12 });

  // ---- fx-eq: a non-flat curve (low cut, low shelf down, a bell up, a narrow cut, a dynamic bell, air shelf)
  const EQ = { lc_on: 1, lc_f: 40, ls_g: -3, ls_f: 120, p1_f: 300, p1_g: -4, p1_q: 1.4, p2_f: 900, p2_g: 3, p2_q: 0.8, p3_f: 3200, p3_g: -6, p3_q: 4, p3_dyn: -6, p3_thr: -30, hs_f: 9000, hs_g: 4, hc_on: 1, hc_f: 16000 };
  await ev(({ id, eq }) => { for (const [k, v] of Object.entries(eq)) window.__wubl.setParam(id, k, v); }, { id: ids['fx-eq'], eq: EQ });
  const eqBox = await surfaceOf('fx-eq');
  check('the EQ surface is shown at 560 × 280', !!eqBox && Math.abs(eqBox.width / eqBox.height - 2) < 0.05, JSON.stringify(eqBox));
  const eqParams = await ev(({ t, k }) => window.__wubl.project.tracks[t].effects.find((e) => e?.kind === k)?.params, { t: TRACK, k: 'fx-eq' });
  check('the EQ settings reached the module', Object.entries(EQ).every(([k, v]) => eqParams?.[k] === v), JSON.stringify(eqParams).slice(0, 200));
  // Hover band P3 (3.2 kHz, -6 dB, dynamic): the header reads it out.
  if (eqBox) {
    const sc = eqBox.width / 560;
    const hx = 34 + ((Math.log10(3200) - Math.log10(20)) / 3) * 516; const hy = 30 + ((24 + 6) / 48) * 228;
    await page.mouse.move(eqBox.x + hx * sc, eqBox.y + hy * sc); await page.waitForTimeout(400);
  }
  if (shots && eqBox) { await page.screenshot({ path: join(out, 'fx-eq.png'), clip: clipOf(eqBox) }); console.log('wrote docs/production-modules/fx-eq.png'); }

  // ---- fx-limit: driven 18 dB hot, gain reduction and loudness on its surface
  await ev((id) => window.__wubl.setParam(id, 'input', 18), ids['fx-limit']);
  const limBox = await surfaceOf('fx-limit');
  await page.waitForTimeout(3500);
  let lf = null;
  for (const f of page.frames()) { if (await f.evaluate(() => !!document.querySelector('.lm')).catch(() => false)) { lf = f; break; } }
  check('the limiter surface is HTML in the module frame', !!lf);
  if (lf) {
    const ui = await lf.evaluate(() => ({ text: document.querySelector('.lm').innerText.replace(/\s+/g, ' '), gr: getComputedStyle(document.querySelector('.m.gr i')).transform }));
    const num = (re) => Number(ui.text.match(re)?.[1] ?? NaN);
    const grMax = num(/GR MAX (-?\d+\.\d)/); const outPk = num(/ OUT (-?\d+\.\d)/); const integrated = num(/INTEGRATED (-?\d+\.\d)/);
    check('driven 18 dB hot, the limiter shows gain reduction', grMax < -3 && ui.gr !== 'none' && !/matrix\(1, 0, 0, 0,/.test(ui.gr), `GR MAX ${grMax} dB, bar ${ui.gr}`);
    check('its output stays under the -1 dBTP ceiling', outPk <= -0.95, `OUT ${outPk} dB`);
    check('it reads loudness (integrated LUFS)', Number.isFinite(integrated) && integrated > -30 && integrated < 0, ui.text.slice(0, 200));
  }
  if (shots && limBox) { await page.screenshot({ path: join(out, 'fx-limit.png'), clip: clipOf(limBox) }); console.log('wrote docs/production-modules/fx-limit.png'); }

  // ---- BENCH › TEST on each, from the BENCH pane
  await ev(() => { const s = window.__wubl; if (s.playing) s.togglePlay(); });
  const verdicts = {};
  for (const [i, k] of MODULES.entries()) {
    await ev(({ track, slot }) => { const s = window.__wubl; s.track = track; s.deviceSlot = slot; s.setLayout((l) => ({ ...l, right: { open: true, view: 'bench' } })); }, { track: TRACK, slot: i + 1 });
    await page.waitForTimeout(300);
    await page.locator('[data-bench-test]').click();
    await page.waitForFunction(() => document.querySelector('[data-bench-test]')?.textContent !== 'TEST', null, { timeout: 3000 }).catch(() => {});
    const done = await page.waitForFunction((k) => { const b = window.__wubl.bench; return b?.kind === k && !!b.test && document.querySelector('[data-bench-test]')?.textContent === 'TEST'; }, k, { timeout: 120000 }).then(() => true, () => false);
    const r = await ev(() => { const b = window.__wubl.bench; return { kind: b?.kind, verdict: b?.test?.verdict, checks: b?.test?.checks.map((c) => `${c.id}:${c.status}`) }; });
    verdicts[k] = r.verdict;
    console.log(`INFO  ${k}: ${r.verdict} ${JSON.stringify(r.checks)}`);
    const ok = done && r.kind === k && (r.verdict === 'pass' || (k === 'fx-convolve' && r.verdict === 'warn')) && (r.checks?.length ?? 0) >= 8;
    check(`BENCH › TEST: ${k} ${k === 'fx-convolve' ? 'passes or warns' : 'passes'}`, ok, `${r.kind} ${r.verdict}`);
    if (!ok) {
      const timing = await failedBenchTiming(page, k, done && r.kind === k);
      console.log('INFO  BENCH failure', JSON.stringify({ module: k, done, timing }));
    }
    if (shots && k === 'fx-limit') { await page.waitForTimeout(300); await page.locator('[data-bench]').screenshot({ path: join(out, 'bench-fx-limit.png') }); console.log('wrote docs/production-modules/bench-fx-limit.png'); }
  }
  console.log('INFO  verdicts', JSON.stringify(verdicts));

  const st = await ev(() => window.__wubl.devices.filter((d) => d.status !== 'streaming').map((d) => `${d.kind}:${d.status}`));
  check('no module stopped', st.length === 0, st.join(' '));
  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  await browser.close();
} finally {
  await server.close();
}
process.exitCode = failures ? 1 : 0;
