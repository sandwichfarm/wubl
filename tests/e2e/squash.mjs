// Headless check of fx-squash in the built studio: on a track after an
// instrument, it must stream, stay unstopped with no underruns, and squash for
// real (a phrase of very soft notes comes out much louder at full DEPTH than
// at DEPTH 0: UP lifts quiet playing towards the threshold, then makeup). Its surface is screenshotted. Never opens a visible window.
//
//   node tests/e2e/squash.mjs            (expects apps/studio/dist to be built)
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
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

  // Track 5: keys playing very soft notes, then fx-squash.
  const notes = [60, 64, 67, 72, 67, 64, 60, 55].map((p, i) => ({ tick: i * 480, dur: 400, pitch: p, vel: 0.06 }));
  await ev((notes) => {
    const s = window.__wubl;
    if (s.playing) s.togglePlay();
    s.track = 4; s.scene = 1;
    while (s.selectedTrack.effects.length) s.removeDevice(4, 1);
    if (s.selectedTrack.instrument?.kind !== 'keys') s.addDevice('keys', 4);
    if (!s.selectedTrack.clips?.[1]) s.createClip(4, 1);
    s.setClipNotes(4, 1, () => notes);
    s.addDevice('fx-squash', 4);
  }, notes);
  await page.waitForFunction(() => window.__wubl.devices.some((d) => d.kind === 'fx-squash' && d.status === 'streaming'), null, { timeout: 15000 })
    .then(() => check('fx-squash streams', true), () => check('fx-squash streams', false));
  const id = await ev(() => window.__wubl.devices.find((d) => d.kind === 'fx-squash')?.instanceId);

  // Track 5's meter every 20 ms over two bars at a given DEPTH; `hi` is its 95th-percentile peak.
  const range = async (depth) => {
    await ev(({ id, depth }) => {
      const s = window.__wubl;
      s.setParam(id, 'depth', depth); s.setParam(id, 'up', 100); s.setParam(id, 'down', 100);
      s.launchScene(1); s.track = 4; s.deviceSlot = 1;
      s.setLayout((l) => ({ ...l, bottom: { open: true, view: 'surface', max: false }, right: { open: true, view: 'params' } }));
    }, { id, depth });
    await page.waitForTimeout(2500);
    const x0 = await ev(() => window.__wubl.xruns);
    const samples = await ev(async () => {
      const out = []; const t0 = performance.now();
      while (performance.now() - t0 < 4200) { out.push(window.__wubl.meters.peaks[4]); await new Promise((r) => setTimeout(r, 20)); }
      return out;
    });
    const xruns = (await ev(() => window.__wubl.xruns)) - x0;
    const sorted = samples.filter((v) => v > 1e-4).sort((a, b) => a - b);
    const hi = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
    return { hi, xruns };
  };
  const dry = await range(0);
  const wet = await range(100);
  check('no underruns while squashing with the surface drawn', dry.xruns + wet.xruns <= 1, `xruns +${dry.xruns}/+${wet.xruns}`);
  const lift = 20 * Math.log10(wet.hi / Math.max(dry.hi, 1e-6));
  check('squash lifts soft playing by more than 6 dB', lift > 6, `track peak ${dry.hi.toFixed(4)} dry → ${wet.hi.toFixed(4)} squashed, ${lift.toFixed(1)} dB`);
  check('squashed output stays under full scale', wet.hi <= 1, `peak ${wet.hi.toFixed(3)}`);

  const box = await page.evaluate(() => {
    const vw = innerWidth; const vh = innerHeight;
    const f = [...document.querySelectorAll('iframe')].map((e) => e.getBoundingClientRect())
      .filter((r) => r.width >= 200 && r.x >= 0 && r.y >= 0 && r.right <= vw && r.bottom <= vh)
      .sort((a, b) => b.width * b.height - a.width * a.height)[0];
    return f ? { x: f.x, y: f.y, width: f.width, height: f.height } : null;
  });
  if (box) {
    await page.screenshot({ path: join(root, 'docs/screenshots/fx-squash.png'), clip: { x: box.x - 6, y: box.y - 6, width: box.width + 12, height: box.height + 12 } });
    await page.screenshot({ path: join(root, 'docs/screenshots/fx-squash-studio.png') });
    console.log('wrote docs/screenshots/fx-squash.png, fx-squash-studio.png');

    // The surface is plain HTML in the module's frame: drive its real controls with the pointer.
    // Positions come from the elements themselves (Playwright maps them through the frame's scale).
    let sf = null;
    for (const f of page.frames()) { if (await f.evaluate(() => !!document.querySelector('.sq')).catch(() => false)) { sf = f; break; } }
    check('the surface is HTML in the module frame', !!sf);
    if (sf) {
      const param = (pid) => ev((pid) => window.__wubl.selectedTrack.effects.find((e) => e.kind === 'fx-squash')?.params[pid], pid);
      const centre = async (sel) => { const b = await (await sf.$(sel)).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, sc: b.width / (await sf.$eval(sel, (e) => e.offsetWidth)) }; };
      const drag = async (sel, dy) => {
        const c = await centre(sel);
        await page.mouse.move(c.x, c.y); await page.mouse.down();
        await page.mouse.move(c.x, c.y + dy * c.sc, { steps: 8 }); await page.mouse.up();
        await page.waitForTimeout(300);
      };
      const dbl = async (sel) => { const c = await centre(sel); await page.mouse.dblclick(c.x, c.y); await page.waitForTimeout(300); };
      const click = async (sel) => { const c = await centre(sel); await page.mouse.click(c.x, c.y); await page.waitForTimeout(300); };

      const d0 = await param('depth');
      await drag('.knob[data-param="depth"]', 98); // 98 px down of 140 → −70 %
      const d1 = await param('depth');
      check('dragging the DEPTH knob sets DEPTH', d0 === 100 && Math.abs(d1 - 30) <= 2, `${d0} → ${d1}`);
      await dbl('.knob[data-param="depth"]');
      const d2 = await param('depth');
      check('double-clicking the DEPTH knob resets it', d2 === 50, `${d1} → ${d2}`);
      const h0 = await param('high');
      await drag('.band[data-param="high"]', -37.5); // 37.5 px up of 150 → +¼ of 48 dB
      const h1 = await param('high');
      check('dragging the HIGH fader sets its gain', (h0 ?? 0) === 0 && Math.abs(h1 - 12) <= 0.5, `${h0 ?? 0} → ${h1} dB`);
      await dbl('.band[data-param="high"]');
      const h2 = await param('high');
      check('double-clicking the HIGH fader resets it', h2 === 0, `${h1} → ${h2}`);
      await click('button[data-preset="HEAVY"]');
      const heavy = await ev(() => { const p = window.__wubl.selectedTrack.effects.find((e) => e.kind === 'fx-squash')?.params; return p && [p.depth, p.time, p.up, p.down]; });
      check('the HEAVY button sets four params at once', JSON.stringify(heavy) === '[100,25,100,100]', JSON.stringify(heavy));
      const lit = await sf.$eval('button[data-preset="HEAVY"]', (b) => b.classList.contains('on'));
      check('the HEAVY button lights when its values are set', lit);

      // The studio keeps the keyboard after the module is clicked: SPACE still stops and starts the transport.
      const p0 = await ev(() => window.__wubl.playing);
      await page.keyboard.press('Space'); await page.waitForTimeout(300);
      const p1 = await ev(() => window.__wubl.playing);
      check('after clicking the module, SPACE still reaches the studio', p0 !== p1, `playing ${p0} → ${p1}`);
      if (!p1) { await page.keyboard.press('Space'); await page.waitForTimeout(200); }
    }

    // AUTO right pane: a module with its own interface opens it; one without shows PARAMS.
    const views = await ev(() => {
      const s = window.__wubl;
      s.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: false }, right: { open: true, view: null } }));
      s.track = 4; s.deviceSlot = 1; const withSurface = s.rightView;
      s.deviceSlot = 0; const without = s.rightView;
      s.deviceSlot = 1;
      return { withSurface, without };
    });
    check('AUTO right pane opens the module\'s own interface', views.withSurface === 'surface' && views.without === 'params', JSON.stringify(views));
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(root, 'docs/screenshots/fx-squash-right.png') });
  } else check('surface frame found', false);

  const st = await ev(() => window.__wubl.devices.filter((d) => d.status !== 'streaming').map((d) => `${d.kind}:${d.status}`));
  check('no module stopped', st.length === 0, st.join(' '));
  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  await browser.close();
} finally {
  server.kill();
}
process.exitCode = failures ? 1 : 0;
