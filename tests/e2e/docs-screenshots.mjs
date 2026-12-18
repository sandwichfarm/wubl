// Screenshots for the user guide (site/guide/public/img), taken headless from the built studio.
// Never opens a visible window. Each section starts from a clean studio, so one can be re-run alone.
//
//   pnpm build && node tests/e2e/docs-screenshots.mjs [section ...]
//
// Needs `cwebp` on PATH (brew install webp): shots are written as WebP at 2x.
// WUBL_PORT picks the preview port (default 4317); a server already on it is reused.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { MASTER_RING, RING_TRACKS } from '../../packages/engine/src/mix.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const out = join(root, 'site/guide/public/img');
const tmp = mkdtempSync(join(tmpdir(), 'wubl-docs-shots-'));
mkdirSync(out, { recursive: true });
const PORT = Number(process.env.WUBL_PORT ?? 4317);
const URL_ = `http://127.0.0.1:${PORT}/`;
const W = 1440, H = 900;
const only = new Set(process.argv.slice(2));

const up = async () => { try { return (await fetch(URL_)).ok; } catch { return false; } };
let server = null;
if (!(await up())) {
  server = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { cwd: join(root, 'apps/studio'), stdio: 'ignore' });
  for (let i = 0; i < 200 && !(await up()); i++) await new Promise((r) => setTimeout(r, 100));
}

const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
const ev = (fn, arg) => page.evaluate(fn, arg);
const wait = (ms) => page.waitForTimeout(ms);

/** A fresh studio: no saved song, so it opens the demo (or the starter groove with `?starter`). */
async function fresh(query = '') {
  await page.goto(URL_ + query);
  await ev(() => { indexedDB.deleteDatabase('wubl'); localStorage.clear(); });
  await page.goto(URL_ + query);
  await page.mouse.click(W / 2, H / 2);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 4 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 30000 })
    .catch(() => errors.push(`${query || 'demo'}: modules did not all stream`));
  await page.mouse.move(W - 2, H - 2);
  await wait(500);
}

/** The rectangle of a pane: left (BROWSER), centre, bottom (the editor) or right (the sidebar). */
const pane = (id) => ev((id) => {
  for (const s of document.querySelectorAll('section.pane')) {
    const tabs = [...s.querySelectorAll('[role=tab]')].map((t) => t.textContent.trim());
    const which = s.getAttribute('aria-label') === 'BROWSER pane' ? 'left' : tabs.includes('ROLL') ? 'bottom' : tabs.includes('PARAMS') || tabs.includes('INSPECT') ? 'right' : 'centre';
    if (which === id) { const r = s.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }
  }
  return null;
}, id);
const rectOf = async (sel) => { const b = await page.locator(sel).first().boundingBox(); if (!b) throw new Error(`no ${sel}`); return b; };
const union = (...rs) => { const x = Math.min(...rs.map((r) => r.x)), y = Math.min(...rs.map((r) => r.y)); return { x, y, width: Math.max(...rs.map((r) => r.x + r.width)) - x, height: Math.max(...rs.map((r) => r.y + r.height)) - y }; };
const clamp = (r, pad = 0) => {
  const x = Math.max(0, Math.floor(r.x - pad)), y = Math.max(0, Math.floor(r.y - pad));
  return { x, y, width: Math.min(W, Math.ceil(r.x + r.width + pad)) - x, height: Math.min(H, Math.ceil(r.y + r.height + pad)) - y };
};

/** Write one shot as WebP. `clip` crops it; leave it out for the whole studio. */
async function shot(name, clip) {
  await wait(350);
  const png = join(tmp, `${name}.png`);
  await page.screenshot({ path: png, ...(clip ? { clip: clamp(clip) } : {}) });
  execFileSync('cwebp', ['-quiet', '-q', '82', '-m', '6', png, '-o', join(out, `${name}.webp`)]);
  console.log(`wrote ${name}.webp`);
}

/** Numbered callouts over parts of the screen, for the tour. Removed with `unmark()`. */
async function mark(items) {
  await ev((items) => {
    const layer = document.createElement('div');
    layer.id = 'docs-marks';
    layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:9999;font:800 13px "JetBrains Mono",monospace';
    for (const { r, n, at = 'tl' } of items) {
      const box = document.createElement('div');
      box.style.cssText = `position:absolute;left:${r.x + 1}px;top:${r.y + 1}px;width:${r.width - 2}px;height:${r.height - 2}px;outline:2px solid #FF6B1A;outline-offset:-2px`;
      const tag = document.createElement('div');
      tag.textContent = String(n);
      const [v, h] = typeof at === 'number' ? [] : at;
      const where = typeof at === 'number' ? `left:${Math.round(at * r.width)}px;top:${Math.round(r.height / 2 - 11)}px` : `${v === 't' ? 'top:6px' : 'bottom:6px'};${h === 'l' ? 'left:6px' : 'right:6px'}`;
      tag.style.cssText = `position:absolute;${where};width:22px;height:22px;border-radius:11px;background:#FF6B1A;color:#0A0A0C;display:flex;align-items:center;justify-content:center`;
      box.append(tag);
      layer.append(box);
    }
    document.body.append(layer);
  }, items);
}
const unmark = () => ev(() => document.getElementById('docs-marks')?.remove());
const key = (k) => page.keyboard.press(k);
const sections = {};

// ---------------------------------------------------------------- start/index: the demo song
sections.home = async () => {
  await fresh();
  await ev(() => { const s = window.__wubl; s.seek(8 * 3840); s.togglePlay(); });
  await wait(2500);
  await shot('studio-demo');
  await ev(() => window.__wubl.togglePlay());
};

// ---------------------------------------------------------------- start/tour
sections.tour = async () => {
  await fresh('?starter');
  await key('Shift+Digit1');
  await ev(() => { const s = window.__wubl; s.launchScene(1); s.track = 1; s.scene = 1; s.focus = 'centre'; });
  await wait(1500);
  const header = await rectOf('header'), footer = await rectOf('footer');
  const midiChip = await rectOf('header [data-midi-chip]'), rightGroup = await rectOf('header .right');
  const gap = ((midiChip.x + midiChip.width + rightGroup.x) / 2 - 11) / header.width; // badge between MIDI and the layout menu
  await mark([
    { r: header, n: 1, at: gap },
    { r: await pane('left'), n: 2, at: 'tr' },
    { r: await pane('centre'), n: 3, at: 'tr' },
    { r: await pane('bottom'), n: 4, at: 'tr' },
    { r: await pane('right'), n: 5, at: 'tr' },
    { r: footer, n: 6, at: 0.56 },
  ]);
  await shot('tour-map');
  await unmark();
  // The header in two halves, so the labels stay readable in the page column.
  const right = await rectOf('header .right');
  const midi = await rectOf('header [data-midi-chip]');
  await shot('tour-header-left', { x: 0, y: 0, width: midi.x + midi.width + 4, height: header.height });
  await shot('tour-header-right', { x: right.x - 4, y: 0, width: W - right.x + 4, height: header.height });
  await shot('tour-status', { x: 0, y: footer.y, width: 720, height: footer.height });
  const left = await pane('left');
  await shot('tour-browser', { ...left, height: left.height });
  await ev(() => { const s = window.__wubl; if (s.playing) s.togglePlay(); });
};

// ---------------------------------------------------------------- start/first-track
sections.first = async () => {
  await fresh('?starter');
  await page.getByRole('button', { name: /^FILE/ }).click();
  await page.getByRole('menuitem', { name: /^New project/ }).click();
  await page.waitForFunction(() => window.__wubl.project.tracks.every((t) => !t.instrument));
  await key('Shift+Digit1');
  await ev(() => { const s = window.__wubl; s.track = 0; s.scene = 0; s.focus = 'centre'; });
  await shot('first-empty');

  // Drums on track 1, a one-bar clip with the beat from the tutorial.
  await ev(() => {
    const s = window.__wubl;
    s.track = 0; s.scene = 0; s.addDevice('drums', 0); s.createClip(0, 0);
    const hit = (step, voice, vel = 1) => ({ tick: step * 240, dur: 240, pitch: 36 + voice, vel });
    s.setClipNotes(0, 0, () => [
      ...[0, 4, 8, 12].map((st) => hit(st, 0)),
      ...[4, 12].map((st) => hit(st, 4)),
      ...[0, 2, 4, 6, 8, 10, 12, 14].map((st) => hit(st, 2, st % 4 ? 0.45 : 0.75)),
    ]);
  });
  await page.waitForFunction(() => window.__wubl.devices.some((d) => d.kind === 'drums' && d.status === 'streaming'), null, { timeout: 15000 }).catch(() => errors.push('drums did not stream'));
  await wait(600);
  await shot('first-steps', await pane('bottom'));

  // Acid on track 2 with a bassline in ROLL.
  await ev(() => {
    const s = window.__wubl;
    s.track = 1; s.scene = 0; s.addDevice('acid', 1); s.createClip(1, 0);
    const n = (step, len, pitch, vel = 0.8) => ({ tick: step * 240, dur: len * 240, pitch, vel });
    s.setClipNotes(1, 0, () => [n(0, 2, 45), n(3, 1, 45), n(4, 2, 48), n(6, 1, 45), n(8, 2, 45), n(10, 1, 57, 0.6), n(12, 2, 48), n(14, 2, 43)]);
  });
  await page.waitForFunction(() => window.__wubl.devices.some((d) => d.kind === 'acid' && d.status === 'streaming'), null, { timeout: 15000 }).catch(() => errors.push('acid did not stream'));
  await wait(600);
  await shot('first-roll', await pane('bottom'));
  await ev(() => { const s = window.__wubl; s.launch(0, 0); s.launch(1, 0); s.track = 1; s.scene = 0; });
  await wait(1500);
  await shot('first-groove', { ...(await pane('centre')), height: 260 });
  await ev(() => { const s = window.__wubl; s.setLayout((l) => ({ ...l, right: { open: true, view: 'params' } })); });
  await shot('first-params', { ...(await pane('right')), height: 440 });

  // The delay after acid: PARAMS lists both, the encoders turn the delay.
  await ev(() => { const s = window.__wubl; s.addDevice('fx-delay', 1); });
  await wait(1200);
  await shot('first-delay', { ...(await pane('right')), height: 620 });

  // MIX.
  await key('Digit3');
  await wait(800);
  await shot('first-mix', await pane('centre'));
  await key('Digit1');

  // EXPORT dialog.
  await ev(() => { const s = window.__wubl; if (s.playing) s.togglePlay(); });
  await page.locator('header .right button.hot').click();
  const dlg = page.getByRole('dialog').first();
  await dlg.waitFor();
  await shot('first-export', await dlg.boundingBox());
  await key('Escape');
};

const menuBox = async () => (await page.locator('[role=menu]').last().boundingBox());
const rightClickText = async (text, within = 'centre') => {
  const r = await pane(within);
  const el = page.locator('section.pane').getByText(text, { exact: true }).filter({ visible: true });
  for (const h of await el.all()) {
    const b = await h.boundingBox();
    if (b && b.x >= r.x && b.x < r.x + r.width && b.y >= r.y && b.y < r.y + r.height) { await h.click({ button: 'right' }); return b; }
  }
  throw new Error(`no "${text}" in ${within}`);
};

// ---------------------------------------------------------------- guides/clips-and-scenes
sections.clips = async () => {
  await fresh();
  await key('Shift+Digit1');
  await ev(() => { const s = window.__wubl; s.launchScene(1); s.track = 1; s.scene = 1; s.focus = 'centre'; });
  await wait(1800);
  await ev(() => { const s = window.__wubl; s.launch(2, 2); }); // queued: blinks until the next bar
  await wait(150);
  const c = await pane('centre');
  await shot('groove-grid', { ...c, height: 290 });
  await ev(() => { const s = window.__wubl; if (s.playing) s.togglePlay(); });
  await wait(300);
  const at = await rightClickText('WALK');
  const m = await menuBox();
  await shot('groove-clip-menu', union({ x: at.x - 8, y: at.y - 8, width: at.width + 16, height: at.height + 16 }, m));
  await key('Escape');
};

// ---------------------------------------------------------------- guides/write-notes
sections.notes = async () => {
  await fresh();
  await key('Shift+Digit1');
  await ev(() => { const s = window.__wubl; s.track = 2; s.scene = 1; s.setLayout((l) => ({ ...l, bottom: { open: true, view: 'roll', max: false } })); });
  await shot('editor-roll', await pane('bottom'));
  await ev(() => { const s = window.__wubl; s.track = 1; s.scene = 1; s.setLayout((l) => ({ ...l, bottom: { open: true, view: 'tracker', max: false } })); s.focus = 'bottom'; });
  await shot('editor-tracker', { ...(await pane('bottom')), width: 620 });
  await ev(() => { const s = window.__wubl; s.setLayout((l) => ({ ...l, bottom: { open: true, view: 'roll', max: false } })); });
  await page.locator('section.pane').getByRole('button', { name: 'QUANT', exact: true }).click();
  const b = await pane('bottom');
  const q = await page.getByRole('dialog', { name: 'Quantise' }).boundingBox();
  await shot('editor-quantise', union({ x: b.x, y: b.y, width: 560, height: b.height }, clamp(q, 8)));
  await key('Escape');
  // The scene tracker: acid with note FX in a TRACK layout, as screenshots.mjs does.
  await key('Digit4');
  await ev(() => { const s = window.__wubl; s.track = 1; s.scene = 1; s.focus = 'centre'; });
  await shot('scene-tracker', await pane('centre'));
};

// ---------------------------------------------------------------- guides/arrange-on-the-timeline
sections.arrange = async () => {
  await fresh();
  await ev(() => { const s = window.__wubl; s.setLoop(() => ({ startTick: 8 * 3840, endTick: 16 * 3840, on: true })); s.seek(8 * 3840); s.togglePlay(); });
  await wait(2500);
  await shot('timeline', await pane('centre'));
  await ev(() => { const s = window.__wubl; s.launch(2, 4); });
  await wait(4000);
  const c = await pane('centre');
  await shot('timeline-groove-override', { ...c, width: 760 });
  await ev(() => { const s = window.__wubl; if (s.playing) s.togglePlay(); s.backToTimeline(); });
  await wait(300);
  const at = await rightClickText('WALK');
  await shot('timeline-region-menu', union({ x: at.x - 8, y: at.y - 8, width: at.width + 60, height: 50 }, await menuBox()));
  await key('Escape');
};

// ---------------------------------------------------------------- guides/automation-and-follow-actions
sections.automation = async () => {
  await fresh();
  await ev(() => {
    const s = window.__wubl;
    const a = s.automatable(1).find((p) => /cutoff/i.test(p.param ?? p.id ?? ''));
    const dev = a.device, param = a.param;
    const lo = a.min, hi = a.max;
    const v = (f) => lo * Math.pow(hi / Math.max(lo, 1e-6), f);
    const T = 3840;
    s.setAutomation(dev, param, [[4, 0.25], [12, 0.6], [16, 0.35], [24, 0.5], [28, 0.8], [36, 0.3]].map(([b, f]) => ({ tick: b * T, value: lo > 0 ? v(f) : lo + f * (hi - lo) })));
    s.showAutomation(1, true, { device: dev, param });
    s.track = 1;
  });
  await wait(500);
  const lane = await rectOf('[data-auto-lane]');
  const c = await pane('centre');
  await shot('automation-lane', { x: c.x, y: c.y, width: 900, height: lane.y + lane.height - c.y + 8 });
  await page.locator('[data-auto-pick]').first().click();
  await wait(300);
  await shot('automation-picker', clamp(union(await rectOf('[data-auto-pick]'), await rectOf('[data-param-picker]')), 8));
  await key('Escape');
  await key('Digit1');
  await wait(300);
  const at = await rightClickText('VERSE');
  await shot('scene-follow-menu', union({ x: at.x - 8, y: at.y - 8, width: at.width + 16, height: at.height + 16 }, await menuBox()));
  await key('Escape');
};

// ---------------------------------------------------------------- guides/shape-the-sound and presets
sections.sound = async () => {
  await fresh('?starter');
  await key('Shift+Digit1');
  await ev(() => { const s = window.__wubl; s.track = 1; s.scene = 1; s.deviceSlot = 0; s.setLayout((l) => ({ ...l, bottom: { open: true, view: 'chain', max: false }, right: { open: true, view: 'params' } })); });
  const b = await pane('bottom');
  await shot('chain', { ...b, height: 240 });
  const r = await pane('right');
  await shot('params', { ...r, height: 520 });
  // The piano draws its own interface and ships presets.
  await ev(() => { const s = window.__wubl; s.track = 4; s.scene = 1; s.addDevice('piano', 4); s.deviceSlot = 0; s.setLayout((l) => ({ ...l, bottom: { open: true, view: 'surface', max: false } })); });
  await page.waitForFunction(() => window.__wubl.devices.some((d) => d.kind === 'piano' && d.status === 'streaming'), null, { timeout: 20000 }).catch(() => errors.push('piano did not stream'));
  await wait(1500);
  await shot('surface', await pane('bottom'));
  await page.locator('[data-preset]').first().click();
  await wait(300);
  const m = await menuBox().catch(() => null);
  const p = await rectOf('[data-preset]');
  await shot('preset-menu', clamp(union({ x: r.x, y: p.y - 34, width: r.width, height: 40 }, m ?? p), 4));
  await key('Escape');
  await page.locator('section.pane[aria-label="BROWSER pane"] input').first().fill('hall');
  await wait(400);
  await shot('browser-search', { ...(await pane('left')), height: 300 });
};

// ---------------------------------------------------------------- guides/routing-returns-sends and mix-and-export
sections.mix = async () => {
  await fresh();
  await key('Digit3');
  await ev(() => { const s = window.__wubl; s.seek(16 * 3840); s.togglePlay(); });
  await wait(2500);
  await shot('mix', await pane('centre'));
  await ev(() => { const s = window.__wubl; if (s.playing) s.togglePlay(); });
  await page.locator('header .right button.hot').click();
  const dlg = page.getByRole('dialog').first();
  await dlg.waitFor();
  await page.getByRole('button', { name: 'STEMS', exact: true }).click();
  await shot('export-dialog', await dlg.boundingBox());
  await key('Escape');

  // Returns: reverb on A, delay on B, sends from three tracks (as tests/e2e/routing.mjs sets them up).
  await fresh('?starter');
  await ev(({ returnA, master }) => {
    const s = window.__wubl;
    for (let i = s.project.tracks.length - 1; i >= 4; i--) s.deleteTrack(i);
    s.usePreset('MIX');
    if (s.project.returns.length < 2) s.addReturn();
    s.setSend(0, 0, { db: -8 }); s.setSend(2, 0, { db: -6 }); s.setSend(3, 1, { db: -4, pre: true });
    s.addModuleAt('fx-reverb', { track: returnA, slot: 0 });
    s.addModuleAt('fx-delay', { track: returnA + 1, slot: 0 });
    s.addModuleAt('fx-limit', { track: master, slot: 0 });
    s.launchScene(1);
  }, { returnA: RING_TRACKS, master: MASTER_RING });
  await wait(3000);
  const c = await pane('centre');
  await shot('mix-returns', c);
  await ev(() => { const s = window.__wubl; if (s.playing) s.togglePlay(); });
};

// ---------------------------------------------------------------- guides/load-a-module
sections.load = async () => {
  await fresh('?starter');
  const l = await pane('left');
  await ev(() => { window.__wubl.load = { phase: 'fail', msg: 'not a wubl module', sub: 'no handshake in 8 s' }; });
  await shot('load-fail', { x: l.x, y: l.y + l.height - 150, width: l.width, height: 150 });
  await ev(() => { window.__wubl.load = null; });
};

// ---------------------------------------------------------------- guides/midi-controllers
sections.midi = async () => {
  await fresh('?starter');
  await key('Shift+Digit1');
  await page.locator('header [data-midi-chip]').click();
  await wait(400);
  await shot('midi-learn', clamp(await rectOf('.midilearn'), 10));
  await page.locator('header [data-midi-chip]').click();
};

// ---------------------------------------------------------------- guides/ableton-push
sections.push = async () => {
  await fresh('?starter');
  await page.locator('[data-midi-chip]').click();
  await page.locator('[data-push-open]').click();
  await page.locator('[data-push-virtual="push2"]').click();
  await page.locator('[data-cc="42"]').click();
  await page.locator('[data-pad][data-activity="playing"]').nth(3).waitFor();
  await page.mouse.move(0, 0);
  await shot('push-session', await rectOf('[data-push-panel]'));
  await page.locator('[data-cc="85"]').click();
  await page.getByRole('button', { name: 'Virtual Push 1' }).click();
  await page.locator('[data-cc="50"]').click();
  await page.locator('[data-pad="93"]').click();
  await page.locator('[data-cc="50"]').click({ modifiers: ['Shift'] });
  await page.waitForFunction(() => window.__wubl.pushView.frame?.lines[0].includes('16 VEL'));
  await page.mouse.move(0, 0);
  await shot('push-steps', await rectOf('[data-push-panel]'));
  await page.getByRole('button', { name: 'Virtual Push 3' }).click();
  for (const cc of [22, 50, 110]) await page.locator(`[data-cc="${cc}"]`).click();
  await page.locator('[data-pad="55"]').hover();
  const box = await rectOf('[data-pad="55"]');
  await page.mouse.down();
  await page.mouse.move(box.x + box.width, box.y);
  await page.waitForFunction(() => window.__wubl.pushView.frame.fingers?.[55]?.bend > 0);
  await shot('push-expression', await rectOf('[data-push-panel]'));
  await page.mouse.up();
  await key('Escape');
};

// ---------------------------------------------------------------- guides/work-with-the-agent
sections.agent = async () => {
  await fresh('?starter');
  await key('Shift+Digit1');
  await ev(() => { const s = window.__wubl; s.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })); });
  await wait(600);
  const r = await pane('right');
  await shot('agent', { ...r, height: 350 });
  await page.locator('section.pane').getByText(/CONNECTION$/).first().click().catch((e) => errors.push(`agent: ${e.message}`));
  await wait(500);
  await shot('agent-connection', { ...r, height: 520 });
};

// ---------------------------------------------------------------- guides/undo-and-history
sections.history = async () => {
  await fresh('?starter');
  await key('Shift+Digit1');
  await ev(() => {
    const s = window.__wubl;
    s.setBpm(118); s.renameClip?.('GROOVE');
    s.track = 4; s.addDevice('acid', 4); s.createClip(4, 1);
    s.setClipNotes(4, 1, () => [{ tick: 0, dur: 480, pitch: 45, vel: 0.8 }, { tick: 960, dur: 480, pitch: 48, vel: 0.8 }]);
    s.setSwing(0.2);
  });
  await wait(600);
  await page.locator('[data-history-toggle]').click();
  await wait(300);
  const pop = await rectOf('[data-history]');
  await shot('history', clamp(union(pop, await rectOf('[data-history-toggle]')), 8));
  await key('Escape');
};

// ---------------------------------------------------------------- guides/save-and-open
sections.files = async () => {
  await fresh();
  await page.getByRole('button', { name: /^FILE/ }).click();
  await wait(300);
  const m = await menuBox();
  await shot('file-menu', clamp(union(m, await rectOf('[data-menu="file"]')), 8));
  await key('Escape');
  await page.keyboard.press('Meta+o');
  const dlg = page.getByRole('dialog').first();
  await dlg.waitFor({ timeout: 5000 }).catch(async () => { await page.keyboard.press('Control+o'); await dlg.waitFor(); });
  await wait(500);
  await shot('projects', clamp(await dlg.boundingBox(), 0));
  await key('Escape');
};

// ---------------------------------------------------------------- concepts/panes-views-layouts
sections.layouts = async () => {
  await fresh();
  await page.locator('header .right > :first-child button').first().click();
  await wait(300);
  const m = await menuBox();
  await shot('layout-menu', clamp(union(m, { x: m.x, y: 0, width: m.width, height: 32 }), 8));
  await key('Escape');
};

const run = Object.entries(sections).filter(([n]) => !only.size || only.has(n));
try {
  for (const [name, fn] of run) {
    try { await fn(); } catch (e) { errors.push(`${name}: ${e.message.split('\n')[0]}`); }
  }
} finally {
  await browser.close();
  server?.kill();
  rmSync(tmp, { recursive: true, force: true });
}
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
