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

      // The chain card can show the module's own interface in place of its encoders, and a module
      // can open its interface in a floating window (move, resize, close), like a plugin window.
      const fe = await sf.frameElement();
      const inside = (f, r) => f && r && f.x >= r.x - 1 && f.y >= r.y - 1 && f.x + f.width <= r.x + r.width + 1 && f.y + f.height <= r.y + r.height + 1;
      await ev(() => { const s = window.__wubl; s.track = 4; s.deviceSlot = 1; s.setLayout((l) => ({ ...l, bottom: { open: true, view: 'chain', max: false }, right: { open: true, view: 'params' } })); });
      await page.waitForTimeout(400);
      await page.click(`[data-card-ui="${id}"]`); await page.waitForTimeout(400);
      const card = await page.$eval(`[data-card-ui="${id}"]`, (b) => { const r = b.closest('.card').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
      check('UI on a chain card shows the module\'s interface in the card', inside(await fe.boundingBox(), card), JSON.stringify(await fe.boundingBox()));
      await page.screenshot({ path: join(root, 'docs/screenshots/fx-squash-chain.png') });

      await page.click(`[data-card-win="${id}"]`); await page.waitForTimeout(400);
      const winBox = async () => { const w = await page.$(`[data-window="${id}"]`); return w && w.boundingBox(); };
      const w0 = await winBox();
      const f0 = await fe.boundingBox();
      check('⧉ opens the interface in its own window', !!w0 && inside(f0, w0) && Math.abs(f0.width - 480) < 2, `window ${JSON.stringify(w0)} frame ${JSON.stringify(f0)}`);
      const wd0 = await param('depth');
      await drag('.knob[data-param="depth"]', 28); // 28 px down of 140 → −20 %
      const wd1 = await param('depth');
      check('its controls work in the window', Math.abs(wd0 - wd1 - 20) <= 2, `${wd0} → ${wd1}`);
      await page.mouse.move(w0.x + 120, w0.y + 12); await page.mouse.down(); await page.mouse.move(w0.x + 20, w0.y + 112, { steps: 6 }); await page.mouse.up();
      await page.waitForTimeout(300);
      const w1 = await winBox(); const f1 = await fe.boundingBox();
      check('the window moves by its title bar, with the interface in it', Math.abs(w1.x - (w0.x - 100)) < 2 && Math.abs(w1.y - (w0.y + 100)) < 2 && inside(f1, w1), `${w0.x},${w0.y} → ${w1.x},${w1.y}`);
      const g = await (await page.$(`[data-window="${id}"] .grip`)).boundingBox();
      await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2); await page.mouse.down(); await page.mouse.move(g.x + g.width / 2 + 240, g.y + g.height / 2 + 120, { steps: 6 }); await page.mouse.up();
      await page.waitForTimeout(300);
      const f2 = await fe.boundingBox();
      check('the corner resizes the window and scales the interface', Math.abs(f2.width - 720) < 4, `frame ${f1.width.toFixed(0)} → ${f2.width.toFixed(0)} px wide`);
      await page.screenshot({ path: join(root, 'docs/screenshots/fx-squash-window.png') });
      await page.click(`[data-window="${id}"] button.x`); await page.waitForTimeout(400);
      const gone = !(await page.$(`[data-window="${id}"]`));
      check('× closes the window and the interface returns to the card', gone && inside(await fe.boundingBox(), card));
      // Open it again, then bring it back with the card's own placeholder button.
      await page.click(`[data-card-win="${id}"]`); await page.waitForTimeout(400);
      await page.click(`[data-surface-back="${id}"]`); await page.waitForTimeout(400);
      check('SHOW HERE in the card brings the interface back from its window', !(await page.$(`[data-window="${id}"]`)) && inside(await fe.boundingBox(), card));
      await page.click(`[data-card-ui="${id}"]`); await page.waitForTimeout(300);
      const fOff = await fe.boundingBox();
      check('UI again goes back to the encoders', !fOff || fOff.x < -1000 || !inside(fOff, card), JSON.stringify(fOff));
      const right = await ev(() => { const s = window.__wubl; s.setLayout((l) => ({ ...l, right: { open: true, view: null } })); return s.rightView; });
      check('AUTO right pane stays on PARAMS for a module with an interface', right === 'params', right);
    }
  } else check('surface frame found', false);

  const st = await ev(() => window.__wubl.devices.filter((d) => d.status !== 'streaming').map((d) => `${d.kind}:${d.status}`));
  check('no module stopped', st.length === 0, st.join(' '));
  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  await browser.close();
} finally {
  server.kill();
}
process.exitCode = failures ? 1 : 0;
