// Headless check of direct manipulation in the built studio, with real pointer and key events:
// no text highlighting, no browser context menu (shell and module frames), right-click menus,
// drag to move and ⌥-drag to copy (clips, scenes, tracks, regions, modules, notes), browser drops,
// ESC cancels, one drag = one undo step. Writes the PR screenshots. Never opens a visible window.
//
//   node tests/e2e/interactions.mjs      (expects apps/studio/dist to be built)
import { previewPort as PORT, startPreview } from '../../apps/studio/test/preview.mjs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const server = await startPreview();
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const shots = join(root, 'docs/screenshots');

// Leaving a dense roll must not tear down its reactive grid during playback.
// Hold a real note drag through the switch and check both editors' keyboard ownership.
async function retainedRoll(page) {
  await page.evaluate(() => {
    const s = window.__wubl;
    const track = s.project.tracks.findIndex((t, i) => t.instrument && !s.isDrumTrack(i) && s.hello(t.instrument)?.surface);
    s.createClip(track, 2, 8);
    s.setClipNotes(track, 2, () => [{ tick:0, dur:240, pitch:60, vel:.75 }]);
    s.select({track, scene:2});
    s.usePreset('ARRANGE');
    if (!s.playing) s.togglePlay();
  });
  const note = page.locator('.roll [aria-label="C4 step 1 note"]');
  await note.waitFor();
  await page.waitForFunction(() => {
    const roll = document.querySelector('.roll');
    const bottom = roll.getBoundingClientRect().bottom;
    return window.__wubl.playing && [...roll.querySelectorAll('.lane')].every(row =>
      row.getBoundingClientRect().top >= bottom || row.lastElementChild?.matches('.rc'));
  });
  const old = await note.elementHandle();
  const box = await note.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  const hidden = await old.evaluate(async cell => {
    const s = window.__wubl;
    const key = s.keyHandlers.bottom;
    cell.closest('.roll').scrollTop = 13;
    s.usePreset('MIX');
    await Promise.resolve();
    return { inert:!!cell.closest('[hidden][inert]'), same:cell.isConnected, handler:!!s.keyHandlers.bottom && key !== s.keyHandlers.bottom };
  });
  check('MIX keeps the inactive roll inert and releases its keys', Object.values(hidden).every(Boolean), JSON.stringify(hidden));
  await page.mouse.move(box.x + 64, box.y + 35);
  await page.mouse.up();
  const restored = await old.evaluate(async cell => {
    const s = window.__wubl;
    const key = s.keyHandlers.bottom;
    const [n] = s.selectedClip.notes;
    s.setNotes(ns => [...ns, { tick:480, dur:240, pitch:60, vel:1 }]);
    s.usePreset('ARRANGE');
    await Promise.resolve();
    const roll = document.querySelector('.roll');
    return { same:cell.isConnected && !cell.closest('[inert]'), selected:cell.matches('.sel'),
      unchanged:n.tick === 0 && n.pitch === 60, scroll:roll.scrollTop === 13,
      current:!!roll.querySelector('[aria-label="C4 step 3 note"]'), handler:!!s.keyHandlers.bottom && key !== s.keyHandlers.bottom };
  });
  check('ARRANGE restores the live roll, scroll and selection without continuing the drag',
    Object.values(restored).every(Boolean), JSON.stringify(restored));
  await releasedVelocity(page);
  await rollSurface(page);
  await page.evaluate(() => { window.__wubl.usePreset('MIX'); window.__wubl.togglePlay(); });
  await page.waitForFunction(() => !window.__wubl.playing && !document.querySelector('.roll'));
  await old.dispose();
}

// A completed velocity drag must not resume when an unrelated pointer
// crosses the same retained bar while pressed.
async function releasedVelocity(page) {
  const bar = page.locator('.rollhost .vb').first();
  const start = await bar.boundingBox();
  await page.mouse.move(start.x + 2, start.y + start.height - 4);
  await page.mouse.down();
  const pressed = await bar.getAttribute('aria-label');
  await page.mouse.move(start.x + 2, start.y + start.height / 2);
  await page.mouse.up();
  const before = await bar.getAttribute('aria-label');
  await page.evaluate(async () => {
    window.__wubl.usePreset('MIX');
    await Promise.resolve();
    window.__wubl.usePreset('ARRANGE');
  });
  const box = await bar.boundingBox();
  const bottom = box.y + box.height - 2;
  await page.mouse.move(box.x + 40, bottom);
  await page.mouse.down();
  await page.mouse.move(box.x + 2, bottom);
  await page.mouse.up();
  const after = await bar.getAttribute('aria-label');
  check('a released velocity bar ignores unrelated drags after switching', before === after && before !== pressed, `${before} → ${after}`);
}

async function rollSurface(page) {
  const surface = page.locator('.mid .surf > .slot[role=group][data-surface-slot]');
  async function showSurface(max) {
    await page.evaluate(max => {
      const s = window.__wubl;
      s.deviceSlot = 0;
      s.setLayout(l => ({ ...l, bottom:{ open:true, view:'surface', max } }));
    }, max);
    await surface.waitFor();
    return surface.evaluate(el => {
      const s = window.__wubl;
      const id = s.selectedDevice?.id;
      return !!id && el.dataset.surfaceSlot === id && s.slotFor(id)?.el === el
        && s.studio.frameOf(id)?.isConnected && !!el.getAttribute('aria-label');
    });
  }
  const roll = page.locator('.mid .rollhost');
  check('the selected module owns the surface while its roll stays inert',
    await showSurface(false) && await roll.count() === 1 && await roll.evaluate(el => el.inert && el.hidden));
  check('maximising a different editor does not construct an unvisited roll',
    await showSurface(true) && await roll.count() === 0);
  check('restoring the surface keeps the previous grid disposed', await showSurface(false) && await roll.count() === 0);
  const empty = await page.evaluate(() => {
    const s = window.__wubl;
    const scene = s.selectedTrack.slots.findIndex(slot => !slot);
    if (scene < 0) throw Error('Expected an empty slot on the starter track');
    s.select({ track:s.track, scene });
    s.usePreset('ARRANGE');
    return scene;
  });
  const label = await roll.locator('.empty p').textContent();
  check('returning to an empty slot shows the selected scene', label.includes(`slot ${empty + 1}.`), label);
  await page.evaluate(() => {
    const s = window.__wubl;
    s.setLayout(l => ({ ...l, bottom:{ ...l.bottom, open:false } }));
  });
  check('closing the pane releases the hidden grid', await roll.count() === 0 && await showSurface(false) && await roll.count() === 0);
  await page.evaluate(() => { const s = window.__wubl; s.select({ track:s.track, scene:2 }); });
  await page.evaluate(() => window.__wubl.usePreset('ARRANGE'));
  await roll.waitFor();
  await roll.locator('[aria-label="C4 step 3 note"]').waitFor({ state:'attached' });
  check('the selected clip returns in the active roll after pane replacement',
    await roll.evaluate(el => !el.hidden && !el.inert && !!window.__wubl.keyHandlers.bottom));
}

try {
  const url = `http://127.0.0.1:${PORT}/`;
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${url}?starter`);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); localStorage.clear(); });
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const S = () => ev(() => { const s = window.__wubl; return { track: s.track, scene: s.scene, undo: s.undoCount, names: s.project.tracks.map((t) => t.slots.map((c) => c?.name ?? '-')), tracks: s.project.tracks.map((t) => ({ name: t.name, inst: t.instrument?.id ?? null, kind: t.instrument?.kind ?? null, fx: t.effects.map((e) => e.kind) })), scenes: s.project.scenes.map((x) => x.name) }; });
  const center = async (sel) => { const b = await (await page.$(sel)).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  const menuOpen = () => page.$('[data-context-menu]');
  const menuItem = (label) => page.locator('[data-context-menu] [role=menuitem]', { hasText: label }).first();
  /** Press, move in steps (so the 4 px threshold and the targets update), optionally hold, release. */
  async function drag(a, b, { alt = false, shot = null, release = true } = {}) {
    if (alt) await page.keyboard.down('Alt');
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    for (let k = 1; k <= 8; k++) await page.mouse.move(a.x + ((b.x - a.x) * k) / 8, a.y + ((b.y - a.y) * k) / 8);
    await page.waitForTimeout(80);
    if (shot) await page.screenshot({ path: join(shots, shot) });
    if (release) await page.mouse.up();
    if (alt) await page.keyboard.up('Alt');
    await page.waitForTimeout(150);
  }
  const reset = async () => { await page.keyboard.press('Escape'); await page.waitForTimeout(80); };

  // ---------------------------------------------------------------- no highlighting, no browser menu
  await ev(() => window.__wubl.usePreset('COMPOSE'));
  await page.waitForTimeout(300);
  const us = await page.$eval('.cell', (el) => getComputedStyle(el).userSelect);
  await page.mouse.move(20, 120); await page.mouse.down(); await page.mouse.move(600, 600, { steps: 10 }); await page.mouse.up();
  const selected = await ev(() => window.getSelection()?.toString() ?? '');
  check('nothing highlights: user-select none, a sweep across the studio selects no text', us === 'none' && selected === '', `${us} "${selected.slice(0, 30)}"`);
  const inputUs = await page.$eval('input', (el) => getComputedStyle(el).userSelect);
  check('text fields can still select', inputUs !== 'none', inputUs);

  const prevented = await ev(() => { const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 700, clientY: 700 }); document.querySelector('.gv')?.dispatchEvent(e); return e.defaultPrevented; });
  check('no browser menu: a right-click is always handled by the studio', prevented);
  await page.waitForTimeout(100);
  check('an empty spot gets the studio menu (undo, find, layouts)', !!(await menuOpen()) && await page.locator('[data-context-menu]').innerText().then((t) => t.includes('Find a command')));
  await reset();
  check('ESC closes the menu', !(await menuOpen()));

  // Inside module frames too.
  // (The shell's endpoint frame is display:none and about:blank: nothing to click.)
  const framePrevented = await Promise.all(page.frames().filter((f) => f !== page.mainFrame() && f.url() !== 'about:blank').map((f) => f.evaluate(() => {
    const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true }); document.body.dispatchEvent(e); return e.defaultPrevented;
  }).catch(() => null)));
  const fr = framePrevented.filter((x) => x !== null);
  check('no browser menu inside module frames either', fr.length > 0 && fr.every(Boolean), `${fr.filter(Boolean).length}/${fr.length} frames`);

  // ---------------------------------------------------------------- GROOVE: clip menu → duplicate
  const cell = (t, r) => `.cell[data-drop-cell="${t}:${r}"]`;
  let st = await S();
  const u0 = st.undo;
  await page.click(cell(0, 1), { button: 'right' });
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(shots, 'interactions-clip-menu.png') });
  check('right-click a clip: its menu, with Duplicate', !!(await menuOpen()) && await menuItem('Duplicate').isVisible());
  await menuItem('Duplicate').click();
  await page.waitForTimeout(150);
  st = await S();
  check('Duplicate copies the clip into the next free slot below, one undo step', st.names[0][4] === 'GROOVE' && st.undo === u0 + 1, st.names[0].join(' '));

  // ⌥-drag a clip onto an empty cell: copy (mid-drag screenshot shows the ghost, + and label).
  const before = (await S()).names;
  await drag(await center(cell(2, 1)), await center(cell(4, 3)), { alt: true, shot: 'interactions-clip-alt-drag.png' });
  st = await S();
  check('⌥-drag a clip copies it there and leaves the original', st.names[4][3] === 'STAB' && st.names[2][1] === 'STAB', `${st.names[4][3]} ${st.names[2][1]}`);
  // Plain drag moves.
  await drag(await center(cell(4, 3)), await center(cell(5, 6)));
  st = await S();
  check('a plain drag moves a clip', st.names[5][6] === 'STAB' && st.names[4][3] === '-');
  // A plain drag onto a full cell swaps.
  await drag(await center(cell(0, 0)), await center(cell(0, 2)));
  st = await S();
  check('dropping on a full cell swaps the two clips', st.names[0][0] === 'LIFT' && st.names[0][2] === 'INTRO', `${st.names[0][0]} ${st.names[0][2]}`);
  const uDrag = st.undo;
  await ev(() => window.__wubl.undo());
  st = await S();
  check('one drag is one undo step', st.names[0][0] === 'INTRO' && st.undo === uDrag - 1);
  // ESC cancels a drag.
  await drag(await center(cell(1, 1)), await center(cell(6, 6)), { release: false });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.waitForTimeout(150);
  st = await S();
  check('ESC mid-drag cancels it', st.names[1][1] === 'ROOT' && st.names[6][6] === '-');
  // Clicks still launch / select after all that.
  await page.waitForTimeout(350);
  await page.click(cell(3, 0));
  st = await S();
  check('a plain click still selects (no drag)', st.track === 3 && st.scene === 0);
  await ev(() => { const s = window.__wubl; s.stopAll(); if (s.studio.scheduler.playing) s.togglePlay(); });
  void before;

  // ---------------------------------------------------------------- scenes
  await page.click('.scene[data-drop-scene="1"]', { button: 'right' });
  await page.waitForTimeout(120);
  await page.screenshot({ path: join(shots, 'interactions-scene-menu.png') });
  await menuItem('Duplicate scene').click();
  await page.waitForTimeout(150);
  st = await S();
  check('scene menu → Duplicate scene inserts a copy below', st.scenes[2] === 'GROOVE 2' && st.names[0][2] === 'GROOVE' && st.names[2][2] === 'STAB', st.scenes.join(','));
  await drag(await center('.scene[data-drop-scene="2"]'), await center('.scene[data-drop-scene="0"]'));
  st = await S();
  check('drag a scene onto another row moves it', st.scenes[0] === 'GROOVE 2', st.scenes.join(','));
  await ev(() => { window.__wubl.undo(); window.__wubl.undo(); });

  // ---------------------------------------------------------------- tracks
  await drag(await center('.head[data-drop-track="1"]'), await center('.head[data-drop-track="2"]'), { alt: true, shot: 'interactions-track-alt-drag.png' });
  st = await S();
  check('⌥-drag a track header copies the track (new module ids, same kinds) into an empty track', st.tracks[2].name === 'SUB' && st.tracks[2].inst !== st.tracks[1].inst && st.tracks[2].kind === 'poly' && st.tracks[3].name === 'KEYS', st.tracks.map((t) => t.name).join(','));
  await page.click('.head[data-drop-track="2"]', { button: 'right' });
  await page.waitForTimeout(120);
  await page.screenshot({ path: join(shots, 'interactions-track-menu.png') });
  check('track menu has colour, duplicate, mute/solo, editor and clear', await page.locator('[data-context-menu]').innerText().then((t) => ['Colour', 'Duplicate track', 'Mute', 'Editor', 'Clear track'].every((w) => t.includes(w))));
  await menuItem('Clear track').click();
  await page.waitForTimeout(150);
  st = await S();
  check('Clear track empties it in place', st.tracks[2].inst === null && st.names[2].every((x) => x === '-'));
  await ev(() => { window.__wubl.undo(); window.__wubl.undo(); });
  await page.waitForTimeout(300);

  // ---------------------------------------------------------------- browser → track, chain menu and reorder
  st = await S();
  const subFx = st.tracks[1].fx.length;
  const delayRow = '.br .row[title^="Add delay to"]';
  // The sticky Samples footer can cover a row that is technically within the scroll box.
  await page.locator(delayRow).evaluate((row) => row.scrollIntoView({ block: 'center' }));
  await drag(await center(delayRow), await center('.head[data-drop-track="1"]'), { shot: 'interactions-browser-drag.png' });
  st = await S();
  check('drag a module from the browser onto a track header adds it there', st.tracks[1].fx.length === subFx + 1 && st.tracks[1].fx.at(-1) === 'fx-delay', st.tracks[1].fx.join(','));
  await ev(() => { const s = window.__wubl; s.track = 1; s.deviceSlot = 0; s.setLayout((l) => ({ ...l, bottom: { open: true, view: 'chain', max: false } })); });
  await page.waitForTimeout(600);
  const cards = await page.$$('.chain .card');
  check('SUB chain shows three cards', cards.length === 3, `${cards.length}`);
  const t1 = await (await cards[1].$('.dname')).boundingBox();
  const c2 = await cards[2].boundingBox();
  await drag({ x: t1.x + t1.width / 2, y: t1.y + t1.height / 2 }, { x: c2.x + c2.width * 0.8, y: c2.y + 40 }, { shot: 'interactions-chain-drag.png' });
  st = await S();
  check('drag a chain card by its title past the next one: effects reorder', st.tracks[1].fx.join(',') === 'fx-delay,fx-filter', st.tracks[1].fx.join(','));
  await page.click('.chain .card >> nth=1', { button: 'right', position: { x: 60, y: 60 } });
  await page.waitForTimeout(120);
  await page.screenshot({ path: join(shots, 'interactions-module-menu.png') });
  check('module menu: settings copy/paste, remove and duplicate', await page.locator('[data-context-menu]').innerText().then((t) => t.includes('Copy settings') && t.includes('Remove')) && await menuItem('Duplicate').isEnabled());
  await reset();
  const filled = await ev(() => {
    const s = window.__wubl;
    const before = s.undoCount;
    for (let attempt = 0; attempt < 32; attempt++) {
      const n = s.project.tracks[1].effects.length;
      s.addModuleAt('fx-filter', { track: 1, slot: n + 1 });
      if (s.project.tracks[1].effects.length === n) return { added: s.undoCount - before, limit: s.status };
    }
    throw new Error('the effect chain did not reach capacity');
  });
  await page.click('.chain .card >> nth=1', { button: 'right', position: { x: 60, y: 60 } });
  check('module menu: duplicate is off when the chain is full', /already has \d+ effects/.test(filled.limit) && await menuItem('Duplicate').isDisabled(), filled.limit);
  await reset();
  await ev((n) => { for (let i = 0; i < n; i++) window.__wubl.undo(); }, filled.added);
  await page.click('.chain .card >> nth=1', { button: 'right', position: { x: 60, y: 60 } });
  await menuItem('Remove').click();
  await page.waitForTimeout(150);
  await page.click('.chain .card >> nth=1', { button: 'right', position: { x: 60, y: 60 } });
  await menuItem('Duplicate').click();
  await page.waitForTimeout(400);
  st = await S();
  check('module menu → Duplicate puts a copy right after it', st.tracks[1].fx.join(',') === 'fx-filter,fx-filter', st.tracks[1].fx.join(','));
  await ev(() => { const s = window.__wubl; s.undo(); s.undo(); s.undo(); s.undo(); });
  await page.waitForTimeout(300);

  // ---------------------------------------------------------------- timeline regions
  await ev(() => { const s = window.__wubl; s.usePreset('ARRANGE'); s.placeScene(1, 0); s.placeScene(2, 3840 * 2); });
  await page.waitForTimeout(400);
  const region = '.lane[data-lane="2"] .rg >> nth=0';
  const rb = await page.locator(region).boundingBox();
  const lane5 = await page.locator('.lane[data-lane="5"]').boundingBox();
  const n2 = await ev(() => window.__wubl.arrangement.lanes[2].length);
  await drag({ x: rb.x + rb.width / 2, y: rb.y + rb.height / 2 }, { x: rb.x + rb.width / 2 + rb.width * 2, y: rb.y + rb.height / 2 }, { alt: true, shot: 'interactions-region-alt-drag.png' });
  const lanes = await ev(() => window.__wubl.arrangement.lanes.map((l) => l.map((r) => r.startTick / 3840)));
  check('⌥-drag a region copies it to where it is dropped (original stays)', lanes[2].length === n2 + 1 && lanes[2].includes(0), JSON.stringify(lanes[2]));
  await drag({ x: rb.x + rb.width / 2, y: rb.y + rb.height / 2 }, { x: rb.x + rb.width / 2, y: lane5.y + lane5.height / 2 });
  const after = await ev(() => { const s = window.__wubl; return { lanes: s.arrangement.lanes.map((l) => l.length), clip: s.project.tracks[5].slots.find(Boolean)?.name ?? null }; });
  check('drag a region onto another track moves it there, bringing its clip', after.lanes[5] === 1 && after.clip === 'STAB', JSON.stringify(after));
  const r5 = await page.locator('.lane[data-lane="5"] .rg >> nth=0').boundingBox();
  await page.mouse.click(r5.x + r5.width / 2, r5.y + r5.height / 2, { button: 'right' });
  await page.waitForTimeout(120);
  await page.screenshot({ path: join(shots, 'interactions-region-menu.png') });
  check('region menu: duplicate, split, loop, make unique, delete', await page.locator('[data-context-menu]').innerText().then((t) => ['Duplicate', 'Split at playhead', 'Loop it', 'Make unique', 'Delete'].every((w) => t.includes(w))));
  await reset();
  await ev(() => { const s = window.__wubl; s.stopAll(); if (s.studio.scheduler.playing) s.togglePlay(); s.seek(3840); });
  await page.mouse.click(r5.x + r5.width / 2, r5.y + r5.height / 2, { button: 'right' });
  await menuItem('Split at playhead').click();
  check('Split at playhead cuts the region in two', await ev(() => window.__wubl.arrangement.lanes[5].length) === 2);
  const empty = await page.locator('.lane[data-lane="6"]').boundingBox();
  await page.mouse.click(empty.x + empty.width * 0.6, empty.y + empty.height / 2, { button: 'right' });
  await page.waitForTimeout(120);
  check('an empty lane has its own menu (place clip, scene, paste, loop, marker)', await page.locator('[data-context-menu]').innerText().then((t) => t.includes('Place scene') && t.includes('Add marker here')));
  await reset();

  // ---------------------------------------------------------------- ROLL: ⌥-drag notes
  await ev(() => { const s = window.__wubl; s.usePreset('COMPOSE'); s.track = 1; s.scene = 1; s.setLayout((l) => ({ ...l, bottom: { open: true, view: 'roll', max: false } })); });
  await page.waitForTimeout(400);
  const count0 = await ev(() => window.__wubl.selectedClip.notes.length);
  const note = page.locator('.rc.head').first();
  const nb = await note.boundingBox();
  await drag({ x: nb.x + nb.width / 2, y: nb.y + nb.height / 2 }, { x: nb.x + nb.width / 2 + nb.width * 8, y: nb.y + nb.height / 2 - nb.height * 2 }, { alt: true, shot: 'interactions-roll-alt-drag.png' });
  const notes1 = await ev(() => window.__wubl.selectedClip.notes.length);
  check('⌥-drag a note copies it (+8 steps, +2 semitones)', notes1 === count0 + 1, `${count0} → ${notes1}`);
  const nb2 = await page.locator('.rc.sel').first().boundingBox();
  await drag({ x: nb2.x + nb2.width / 2, y: nb2.y + nb2.height / 2 }, { x: nb2.x + nb2.width / 2 + nb2.width * 2, y: nb2.y + nb2.height / 2 });
  check('a plain drag moves the selected note (no new notes)', await ev(() => window.__wubl.selectedClip.notes.length) === notes1);
  await page.mouse.click(nb.x + nb.width / 2, nb.y + nb.height / 2, { button: 'right' });
  await page.waitForTimeout(120);
  check('right-click a note: velocity, transpose, delete', await page.locator('[data-context-menu]').innerText().then((t) => t.includes('Velocity') && t.includes('Transpose') && t.includes('Delete')));
  await reset();

  // ---------------------------------------------------------------- frames, ctrl-click, rename, clip → timeline, playback
  await ev(() => { const s = window.__wubl; s.usePreset('COMPOSE'); s.track = 0; s.scene = 1; s.deviceSlot = 0; });
  await page.waitForTimeout(500);
  const frameBox = await page.evaluate(() => {
    for (const f of document.querySelectorAll('iframe')) { const r = f.getBoundingClientRect(); if (r.left >= 0 && r.width > 40 && r.height > 40 && r.left < innerWidth) return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
    return null;
  });
  if (frameBox) {
    await drag(await center(cell(1, 1)), frameBox);
    const stuck = await ev(() => ({ view: !!window.__wubl.dragView, attr: document.documentElement.dataset.drag ?? null }));
    check('releasing a drag over a module frame ends it (no stuck ghost)', !stuck.view && stuck.attr === null, JSON.stringify(stuck));
  } else check('releasing a drag over a module frame ends it (no stuck ghost)', false, 'no visible module frame');

  await ev(() => { const s = window.__wubl; s.track = 1; s.scene = 1; s.setLayout((l) => ({ ...l, bottom: { open: true, view: 'roll', max: false } })); });
  await page.waitForTimeout(300);
  const nBefore = await ev(() => window.__wubl.selectedClip.notes.length);
  const emptyCell = page.locator('.rc:not(.on)').nth(40);
  await emptyCell.click({ modifiers: ['Control'] });
  await page.waitForTimeout(120);
  check('a macOS ctrl-click in the roll adds no note', await ev(() => window.__wubl.selectedClip.notes.length) === nBefore);
  await reset();

  await page.click(cell(2, 0), { button: 'right' });
  await menuItem('Rename').click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('HOOK');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(120);
  check('clip menu → Rename renames the clip in place', (await S()).names[2][0] === 'HOOK', (await S()).names[2][0]);

  const regions2 = await ev(() => window.__wubl.arrangement.lanes[2].length);
  const src = await center(cell(2, 0));
  await page.mouse.move(src.x, src.y);
  await page.mouse.down();
  const tab = await center('[data-view-tab="timeline"]');
  await page.mouse.move(src.x + 10, src.y + 10, { steps: 3 });
  await page.mouse.move(tab.x, tab.y, { steps: 8 });
  await page.waitForTimeout(400);
  const laneBox = await page.locator('.lane[data-lane="2"]').boundingBox();
  await page.mouse.move(laneBox.x + laneBox.width * 0.55, laneBox.y + laneBox.height / 2, { steps: 10 });
  await page.waitForTimeout(100);
  await page.screenshot({ path: join(shots, 'interactions-clip-to-timeline.png') });
  await page.mouse.up();
  await page.waitForTimeout(150);
  check('drag a clip onto the TIMELINE tab, then onto its lane: placed there', await ev(() => window.__wubl.arrangement.lanes[2].length) === regions2 + 1);

  // Moving a playing track or row keeps the same clip playing.
  await ev(() => { const s = window.__wubl; s.usePreset('COMPOSE'); if (!s.studio.scheduler.playing) s.togglePlay(); s.launch(2, 1); });
  await page.waitForFunction(() => window.__wubl.tracks[2]?.slot === 1, null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(300);
  await drag(await center('.head[data-drop-track="2"]'), await center('.head[data-drop-track="0"]'));
  await page.waitForTimeout(300);
  const tv = await ev(() => ({ names: window.__wubl.project.tracks.map((t) => t.name).slice(0, 3), slot0: window.__wubl.tracks[0]?.slot, slot2: window.__wubl.tracks[2]?.slot }));
  check('moving a playing track: its clip keeps playing on it', tv.names[0] === 'KEYS' && tv.slot0 === 1, JSON.stringify(tv));
  await drag(await center('.scene[data-drop-scene="1"]'), await center('.scene[data-drop-scene="5"]'));
  await page.waitForTimeout(300);
  const tv2 = await ev(() => ({ slot0: window.__wubl.tracks[0]?.slot, name: window.__wubl.project.tracks[0].slots[window.__wubl.tracks[0]?.slot ?? 0]?.name }));
  check('moving a playing scene row: the clip follows its row', tv2.slot0 === 5 && tv2.name === 'STAB', JSON.stringify(tv2));
  await ev(() => { const s = window.__wubl; s.undo(); s.undo(); s.stopAll(); if (s.studio.scheduler.playing) s.togglePlay(); });
  await page.waitForTimeout(200);

  // ---------------------------------------------------------------- keyboard menu
  await page.click(cell(1, 1));
  await page.keyboard.press('Shift+F10');
  await page.waitForTimeout(120);
  check('⇧F10 opens the selected clip’s menu', await page.locator('[data-context-menu]').innerText().then((t) => t.toLowerCase().includes('clip · root')).catch(() => false));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  check('and the keyboard closes it', !(await menuOpen()));

  await page.screenshot({ path: join(shots, 'interactions-studio.png') });
  await retainedRoll(page);
  const stopped = await ev(() => window.__wubl.devices.filter((d) => d.status === 'stopped').map((d) => `${d.kind}: ${d.error}`));
  check('no module stopped along the way', stopped.length === 0, stopped.join(' | '));
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  await server.close();
}
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
