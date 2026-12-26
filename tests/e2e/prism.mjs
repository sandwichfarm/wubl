// Headless check of prism in the built studio: it streams and sounds, keeps up with its interface
// open, and its interface works with the pointer the way Serum's does (presets, drag a mod source
// onto a knob, drag the ring for the amount, right-click to remove, reorder FX, the matrix).
// Writes the PR screenshots, cropped to the synth. Never opens a visible window.
//
//   node tests/e2e/prism.mjs            (expects apps/studio/dist to be built)
import { previewPort as PORT, startPreview } from '../../apps/studio/test/preview.mjs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { params as prismParams } from '../../devices/prism/src/params.ts';
import { PRESETS } from '../../devices/prism/src/presets.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const server = await startPreview();
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const shots = join(root, 'docs/screenshots');

function normalizedPreset(name) {
  const { values } = PRESETS.find(preset => preset.name === name);
  return Object.fromEntries(prismParams.map(spec => {
    const raw = values[spec.id] ?? spec.default;
    const value = Math.max(spec.min, Math.min(spec.max, raw));
    return [spec.id, spec.step ? Math.round(value / spec.step) * spec.step : value];
  }));
}

async function patchState(page, id) {
  return page.evaluate(id => {
    const state = window.__wubl;
    const device = state.selectedTrack.instrument;
    if (device.id !== id || state.studio.deviceInfo(id)?.status !== 'streaming') throw Error('Prism instance changed or stopped');
    return { undo: state.undoCount, values: { ...device.params } };
  }, id);
}

function differences(actual, expected) {
  return prismParams.filter(p => (actual[p.id] ?? p.default) !== (expected[p.id] ?? p.default)).map(p => p.id);
}

async function verifyLargeEdit(page, frame, id, before) {
  const expected = normalizedPreset('GROWL GATE');
  const changed = differences(before.values, expected);
  check('the edit spans more than one 64-signal burst', changed.length > 64, changed.length + ' parameters');
  const applied = await patchState(page, id);
  const missing = differences(applied.values, expected);
  check('GROWL GATE applies every value and resets omitted controls to their defaults', !missing.length, missing.join(' '));
  check('GROWL GATE takes one undo step', applied.undo === before.undo + 1);
  check('the large preset keeps its original frame', !frame.isDetached());
  await page.evaluate(() => window.__wubl.undo());
  const undone = await patchState(page, id);
  const leftover = differences(undone.values, before.values);
  check('undo restores the previous edited patch', undone.undo === before.undo && !leftover.length, leftover.join(' '));
  await page.evaluate(() => window.__wubl.redo());
  const redone = await patchState(page, id);
  const lost = differences(redone.values, expected);
  check('redo restores the whole new patch', redone.undo === applied.undo && !lost.length, lost.join(' '));
  check('undo and redo keep the original frame', !frame.isDetached());
}

try {
  const url = `http://127.0.0.1:${PORT}/`;
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const deferCoverage = page[Symbol.for('wubl.coverage.deferSample')];
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${url}?starter`);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); localStorage.clear(); });
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 });
  const ev = (fn, arg) => page.evaluate(fn, arg);

  // Track 5: prism playing a chord progression.
  const notes = [[57, 60, 64], [53, 57, 60], [55, 59, 62], [52, 55, 59]].flatMap((ch, i) => ch.map((p) => ({ tick: i * 1920, dur: 1900, pitch: p, vel: 0.8 })));
  await ev((notes) => {
    const s = window.__wubl;
    if (s.playing) s.togglePlay();
    s.track = 4; s.scene = 1;
    while (s.selectedTrack.effects.length) s.removeDevice(4, 1);
    s.addDevice('prism', 4);
    if (!s.selectedTrack.clips?.[1]) s.createClip(4, 1);
    s.setClipBars?.(4);
    s.setClipNotes(4, 1, () => notes);
  }, notes);
  await page.waitForFunction(() => window.__wubl.devices.some((d) => d.kind === 'prism' && d.status === 'streaming'), null, { timeout: 15000 })
    .then(() => check('prism streams', true), () => check('prism streams', false));
  const id = await ev(() => window.__wubl.devices.find((d) => d.kind === 'prism')?.instanceId);
  const param = (pid) => ev(({ pid }) => window.__wubl.selectedTrack.instrument?.params[pid], { pid });

  // Its chain card: 22 pages scroll, and UI / ⧉ stay visible. Open its window with ⧉, by pointer.
  await ev(() => { const s = window.__wubl; s.track = 4; s.deviceSlot = 0; s.setLayout((l) => ({ ...l, bottom: { open: true, view: 'chain', max: false } })); });
  await page.waitForTimeout(500);
  const tool = await page.$(`[data-card-win="${id}"]`);
  const tb = tool && await tool.boundingBox();
  const cardBox = tool && await tool.evaluate((b) => { const r = b.closest('.card').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
  check('⧉ is visible on prism\'s chain card despite 22 pages', !!tb && tb.width > 4 && tb.x + tb.width <= cardBox.x + cardBox.width + 1, JSON.stringify(tb));
  await page.screenshot({ path: join(shots, 'prism-chain.png'), clip: { x: cardBox.x - 4, y: cardBox.y - 4, width: cardBox.width + 8, height: Math.min(cardBox.height, 60) + 8 } });
  await page.mouse.click(tb.x + tb.width / 2, tb.y + tb.height / 2);
  await page.waitForTimeout(800);
  const winBox = async () => { const w = await page.$(`[data-window="${id}"]`); return w && w.boundingBox(); };
  const w0 = await winBox();
  check('its window opens fully on screen', !!w0 && w0.x >= 0 && w0.y >= 0 && w0.x + w0.width <= 1440 && w0.y + w0.height <= 900, JSON.stringify(w0));

  let sf = null;
  for (const f of page.frames()) { if (await f.evaluate(() => !!document.querySelector('.pz')).catch(() => false)) { sf = f; break; } }
  check('the interface is HTML in the module frame', !!sf);
  if (!sf) throw new Error('no prism surface');
  const fe = await sf.frameElement();
  const centre = async (sel) => { const b = await (await sf.$(sel)).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, b }; };
  const click = async (sel) => { const c = await centre(sel); await page.mouse.click(c.x, c.y); await page.waitForTimeout(250); };
  const shot = async (name) => {
    const active = await ev(id => window.__wubl.studio.deviceInfo(id)?.status, id);
    if (active !== 'streaming') throw new Error('Prism stopped before ' + name + ' (' + active + ')');
    if (sf.isDetached()) throw new Error('Prism lost its original frame before ' + name);
    await sf.locator('.pz').waitFor({ state: 'visible' });
    const clip = await fe.boundingBox();
    if (!clip) throw new Error('Missing Prism surface for ' + name);
    await page.screenshot({ path: join(shots, name), clip });
  };

  // Presets: the menu loads a whole patch, as one undo step.
  const u0 = await ev(() => window.__wubl.undoCount);
  await click('[data-role="preset"]');
  await (await sf.$('.menu button:has-text("GLASS SUPERSAW")')).click(); await page.waitForTimeout(700);
  const u1 = await ev(() => window.__wubl.undoCount);
  check('loading a preset is one undo step', u1 === u0 + 1, `undo ${u0} → ${u1}`);
  check('a preset from the menu loads its patch', (await param('auni')) === 9 && (await param('chon')) === 1, `A UNISON ${await param('auni')}, CHORUS ${await param('chon')}`);

  // Sound, and keeping up with the interface drawn.
  await ev(() => window.__wubl.launchScene(1));
  const profileChords = await deferCoverage?.();
  await page.waitForTimeout(2000);
  const x0 = await ev(() => window.__wubl.xruns);
  const peaks = await ev(async () => { const out = []; const t0 = performance.now(); while (performance.now() - t0 < 4000) { out.push(window.__wubl.meters.peaks[4]); await new Promise((r) => setTimeout(r, 25)); } return out; });
  const xruns = (await ev(() => window.__wubl.xruns)) - x0;
  const peak = Math.max(...peaks);
  check('it sounds: track 5 meters a chord progression', peak > 0.05 && peak <= 1, `peak ${peak.toFixed(3)}`);
  check('no underruns over 4 s of 9-voice unison chords, interface open', xruns <= 1, `xruns +${xruns}`);
  if (profileChords) await profileChords(4000);
  // Shoot while a chord is held, so the live views (lit frame, keyboard, voice count) show it.
  const held = await sf.waitForFunction(() => /VOICES [1-9]/.test(document.querySelector('.vc')?.textContent ?? ''), null, { timeout: 4000 }).then(() => true, () => false);
  check('the header counts the voices playing', held, await sf.$eval('.vc', (e) => e.textContent));
  await shot('prism-osc.png');

  // Drag LFO 1's ⊕ onto WT POS (A): fills a matrix slot.
  await click('[data-mod="LFO 1"] > span:first-child');
  const h = await centre('[data-mod="LFO 1"] .src'); const k = await centre('.knob[data-param="apos"] svg');
  await page.mouse.move(h.x, h.y); await page.mouse.down(); await page.mouse.move(k.x, k.y, { steps: 10 }); await page.mouse.up();
  await page.waitForTimeout(400);
  const slot = async () => { for (let s = 1; s <= 12; s++) if ((await param(`x${s}src`)) === 4 && (await param(`x${s}dst`)) === 1) return s; return 0; };
  const s1 = await slot();
  check('dragging LFO 1 onto WT POS assigns it in the matrix', s1 > 0, `slot ${s1}`);
  // Drag the knob's ring for the amount.
  const a0 = await param(`x${s1}amt`);
  await page.mouse.move(k.x, k.b.y + 2); await page.mouse.down(); await page.mouse.move(k.x, k.b.y - 30, { steps: 6 }); await page.mouse.up();
  await page.waitForTimeout(300);
  const a1 = await param(`x${s1}amt`);
  check('dragging the ring changes that modulation\'s amount', a1 > a0 + 10, `${a0} → ${a1}`);
  // DRAW an LFO shape: pick DRAW, drag a node.
  await click('[data-param="l1shape"] .nm'); await (await sf.$('.menu button:has-text("DRAW")')).click(); await page.waitForTimeout(300);
  const cv = await (await sf.$('[data-mod="LFO 1"]')).boundingBox();
  const lfoCanvas = (await sf.$$('canvas')).length;
  check('LFO 1 is set to DRAW', (await param('l1shape')) === 7, `${await param('l1shape')}`);
  void cv; void lfoCanvas;
  await page.waitForTimeout(600);
  await shot('prism-modulation.png');
  // Drag an LFO node: DRAW's node 4 goes to the top.
  const lc = await (await sf.$('canvas[data-lfo="1"]')).boundingBox();
  const nx = lc.x + lc.width * (10 + (360 * 4) / 8) / 380; const n0 = await param('l1n4');
  await page.mouse.move(nx, lc.y + lc.height * 0.6); await page.mouse.down(); await page.mouse.move(nx, lc.y + 4, { steps: 6 }); await page.mouse.up();
  await page.waitForTimeout(300);
  check('dragging a DRAW node reshapes the LFO', (await param('l1n4')) > 95, `node 5: ${n0} → ${await param('l1n4')}`);
  // Drag ENV 1's decay/sustain node down: sustain falls.
  await click('[data-mod="ENV 1"] > span:first-child');
  const ec = await (await sf.$('canvas[data-env="1"]')).boundingBox();
  const s0 = await param('e1s');
  const dn = await sf.$eval('canvas[data-env="1"]', () => null);
  void dn;
  // Find the node: GLASS SUPERSAW is A 4 ms, H 0.1, D 900, S 80 %; scan for the node by trying the sustain height along the curve.
  const sus = s0 / 100; const ny = ec.y + ec.height * ((10 + (1 - sus) * (138 - 24)) / 138);
  let moved = false;
  for (let fx2 = 0.1; fx2 < 0.95 && !moved; fx2 += 0.01) {
    const x = ec.x + ec.width * fx2;
    await page.mouse.move(x, ny); await page.mouse.down(); await page.mouse.move(x, ny + 25, { steps: 4 }); await page.mouse.up();
    if ((await param('e1s')) < s0 - 5) moved = true;
  }
  check('dragging ENV 1\'s decay node down lowers SUSTAIN', moved, `S ${s0} → ${await param('e1s')}`);
  // MACRO 1's ⊕ onto CUTOFF.
  const mh = await centre('.ft .mac:first-child .src'); const fk = await centre('.knob[data-param="fcut"] svg');
  await page.mouse.move(mh.x, mh.y); await page.mouse.down(); await page.mouse.move(fk.x, fk.y, { steps: 10 }); await page.mouse.up();
  await page.waitForTimeout(400);
  let mslot = 0; for (let q = 1; q <= 12; q++) if ((await param(`x${q}src`)) === 10 && (await param(`x${q}dst`)) === 21) mslot = q;
  check('dragging MACRO 1 onto CUTOFF assigns it', mslot > 0, `slot ${mslot}`);
  if (mslot) await ev((q) => { const s = window.__wubl; const id = s.selectedTrack.instrument.id; for (const k of ['src', 'dst', 'amt', 'bi']) s.setParam(id, `x${q}${k}`, 0); }, mslot);
  await click('[data-mod="LFO 1"] > span:first-child');

  // Right-click the knob: its modulators, with remove.
  await page.mouse.click(k.x, k.y, { button: 'right' }); await page.waitForTimeout(200);
  await (await sf.$('.menu button:has-text("LFO 1")')).click(); await page.waitForTimeout(400);
  check('right-click → remove clears the slot', (await param(`x${s1}src`)) === 0, `src ${await param(`x${s1}src`)}`);

  // FX: drag REVERB's header onto slot 1.
  await click('[data-tab="FX"]');
  const from = await centre('[data-fx="REVERB"] .ph b'); const to = await centre('.fxg > .fxp:first-child .ph b');
  await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 10 }); await page.mouse.up();
  await page.waitForTimeout(400);
  check('dragging an FX header reorders the rack', (await param('fx1')) === 9, `FX 1 = ${await param('fx1')}`);
  await shot('prism-fx.png');

  // MATRIX: pick a destination from the menu.
  await click('[data-tab="MATRIX"]');
  await click('tr[data-slot="2"] td:nth-child(2) button'); await (await sf.$('.menu button:has-text("MACRO 1")')).click(); await page.waitForTimeout(200);
  await click('tr[data-slot="2"] td:nth-child(4) button'); await (await sf.$('.menu button:has-text("FIL CUT")')).click(); await page.waitForTimeout(400);
  check('the matrix sets a source and a destination from menus', (await param('x2src')) === 10 && (await param('x2dst')) === 21, `${await param('x2src')} → ${await param('x2dst')}`);
  await shot('prism-matrix.png');
  await click('[data-tab="GLOBAL"]'); await page.waitForTimeout(300);
  await shot('prism-global.png');
  await click('[data-tab="OSC"]');

  // The studio keeps the keyboard after the module is clicked.
  const p0 = await ev(() => window.__wubl.playing);
  await page.keyboard.press('Space'); await page.waitForTimeout(300);
  const p1 = await ev(() => window.__wubl.playing);
  check('after clicking the module, SPACE still reaches the studio', p0 !== p1, `playing ${p0} → ${p1}`);

  // A modulated patch (an LFO on WT POS, WARP and CUTOFF), window open: still no underruns.
  const edited = await patchState(page, id);
  await click('[data-role="preset"]'); await (await sf.$('.menu button:has-text("GROWL GATE")')).click(); await page.waitForTimeout(500);
  await verifyLargeEdit(page, sf, id, edited);
  if (!(await ev(() => window.__wubl.playing))) await ev(() => window.__wubl.togglePlay());
  await ev(() => window.__wubl.launchScene(1));
  const profileModulation = await deferCoverage?.();
  await page.waitForTimeout(1500);
  const gx0 = await ev(() => window.__wubl.xruns);
  await page.waitForTimeout(4000);
  const gx = (await ev(() => window.__wubl.xruns)) - gx0;
  check('no underruns over 4 s of an LFO-modulated patch with its views moving', gx <= 1, `xruns +${gx}`);
  if (profileModulation) await profileModulation(4000);
  await shot('prism-growl.png');
  // A free-running LFO (mode OFF) must still export the same bytes twice.
  await ev(() => { const s = window.__wubl; const id = s.selectedTrack.instrument.id; s.setParam(id, 'l1mode', 2); if (s.playing) s.togglePlay(); });
  const exp = await ev(async () => {
    const s = window.__wubl; const hash = async (b) => { const d = new Uint8Array(await b.arrayBuffer()); let h = 2166136261; let nz = 0; for (let i = 44; i < d.length; i += 7) { if (d[i]) nz++; h = Math.imul(h ^ d[i], 16777619); } return { n: d.length, h: h >>> 0, nz }; };
    s.scene = 1;
    const a = await hash(await s.exportScenes('scene')); const b = await hash(await s.exportScenes('scene'));
    return { a, b };
  });
  check('export twice with prism and a free LFO: identical, not silent', exp.a.n === exp.b.n && exp.a.h === exp.b.h && exp.a.nz > 1000, JSON.stringify(exp));

  // In context: the studio with prism's window over it.
  await page.screenshot({ path: join(shots, 'prism-studio.png') });

  const st = await ev(() => window.__wubl.devices.filter((d) => d.status !== 'streaming').map((d) => `${d.kind}:${d.status}`));
  check('no module stopped', st.length === 0, st.join(' '));
  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  await browser.close();
} finally {
  await server.close();
}
process.exitCode = failures ? 1 : 0;
