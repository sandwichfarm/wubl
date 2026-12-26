// Headless check of the timeline in a long, crowded song: a 270-bar song on 16+ tracks, regions the agent places near
// the end land under the ruler's bar for them (also on tracks the agent just added), the ruler's labels never touch,
// ⌘-wheel / pinch zooms across the bars at the pointer, ⌥-wheel sets track height, the view scrolls both ways with the
// track names and ruler pinned, the overview shows the whole song with the view's window on it (drag to move), the
// BARS / TRACKS readout says what's on screen, FOLLOW pages with the playhead, ⌘= ⌘- ⌘0 zoom and fit. Writes
// docs/timeline/*.png. Never opens a visible window.
//
//   node tests/e2e/timeline-zoom.mjs      (expects apps/studio/dist to be built)
import { startPreview } from '../../apps/studio/test/preview.mjs';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = process.env.WUBL_PORT ?? '4331';
const server = await startPreview({ port: PORT });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const shots = process.env.WUBL_SHOTS ?? join(root, 'docs/timeline');
mkdirSync(shots, { recursive: true });
const BAR = 3840;

try {
  const url = `http://127.0.0.1:${PORT}/`;
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(() => {
    const tools = new Map();
    window.__mc = { tools };
    document.modelContext = { registerTool(tool) { tools.set(tool.name, tool); return Promise.resolve(); } };
  });
  await page.goto(url);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); localStorage.clear(); });
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 16, null, { timeout: 30000 }).catch(() => {});
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const run = async (name, input) => {
    const out = await page.evaluate(([n, i]) => window.__mc.tools.get(`wubl_${n}`).execute(i), [name, input]);
    try { return JSON.parse(out); } catch { return out; }
  };
  await ev(() => { const s = window.__wubl; s.usePreset('ARRANGE'); if (s.playing) s.togglePlay(); });
  await page.waitForTimeout(300);
  // Connect the stand-in agent (WebMCP), then put the agent pane away again.
  await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
  await page.locator('[data-agent] details.set summary', { hasText: 'CONNECT AN AGENT' }).click();
  await page.locator('[data-webmcp-on]').click();
  await page.waitForFunction(() => window.__mc.tools.has('wubl_timeline'));
  await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { ...l.right, open: false } })));
  await page.waitForTimeout(200);

  // ---------------------------------------------------------------- a long, crowded song
  await ev(() => { const s = window.__wubl; while (s.project.tracks.length < 12) s.addTrack({ at: s.project.tracks.length }); });
  // Every existing track: its first clip placed again and again across 270 bars, with gaps, as in a real song.
  await ev((BAR) => {
    const s = window.__wubl;
    const n = s.project.tracks.length;
    for (let i = 0; i < n; i++) {
      const t = s.project.tracks[i];
      if (t.group) continue;
      let slot = t.slots.findIndex((c) => c);
      if (slot < 0) { s.createClip(i, 0, 2); slot = 0; }
      for (let bar = (i * 5) % 12; bar < 262; bar += 12 + ((i * 7) % 9)) s.placeClip(i, slot, bar * BAR, (2 + ((i + bar) % 6)) * BAR);
    }
  }, BAR);
  const before = await ev(() => window.__wubl.project.tracks.length);
  // The agent adds tracks, makes clips and places them near the end, as the user saw it do.
  const added = [];
  for (let k = 0; k < 4; k++) {
    const r0 = await run('track', { action: 'add', at: before + k + 1 });
    if (!r0?.ok) throw new Error(`track add: ${JSON.stringify(r0).slice(0, 200)}`);
    const t = before + k + 1;
    await run('clip', { action: 'create', track: t, slot: 1, bars: 4 });
    const bar = 241 + k * 4;
    await run('timeline', { action: 'place_clip', track: t, slot: 1, bar, bars: 8 });
    added.push({ track: t - 1, bar });
  }
  await page.waitForTimeout(300);
  const tracks = await ev(() => window.__wubl.project.tracks.length);
  const songEnd = await ev(() => Math.max(...window.__wubl.arrangement.lanes.flatMap((l) => l.map((r) => r.startTick + r.lengthTicks))));
  check('a long song: 270 bars or so, 16+ tracks', songEnd / BAR > 250 && tracks >= 16, `${songEnd / BAR} bars, ${tracks} tracks`);
  const data = await ev((xs) => xs.map((a) => window.__wubl.arrangement.lanes[a.track].map((r) => r.startTick)), added);
  check('the agent\'s regions are at the bars it asked for', added.every((a, k) => data[k].includes((a.bar - 1) * BAR)), JSON.stringify(data));

  await page.screenshot({ path: join(shots, 'long-song-fit.png') });

  /** Where bar `b` (1-based) is on screen by the ruler: the left of its label, or interpolated from the area. */
  const xOfBar = (b) => ev((b) => { const a = document.querySelector('.area'); const r = a.getBoundingClientRect(); return r.left + ((b - 1) * 3840 / Number(a.dataset.total)) * r.width; }, b);
  // ---------------------------------------------------------------- regions sit under their bar on the ruler
  const placed = await ev((xs) => xs.map((a) => {
    const lane = document.querySelector(`[data-lane="${a.track}"]`);
    const rg = [...lane.querySelectorAll('.rg')].find((el) => /bar (\d+)/.exec(el.getAttribute('aria-label'))?.[1] === String(a.bar));
    const area = document.querySelector('.area').getBoundingClientRect();
    const total = Number(document.querySelector('.area').dataset.total);
    const label = [...document.querySelectorAll('.ruler .bn')].map((el) => ({ bar: Number(el.textContent), x: el.getBoundingClientRect().left }));
    return { found: !!rg, x: rg?.getBoundingClientRect().left, expect: area.left + ((a.bar - 1) * 3840 / total) * area.width, label: label.filter((l) => l.bar <= a.bar).at(-1) };
  }), added);
  check('each agent region is drawn at its bar on the ruler (within 2px)', placed.every((p) => p.found && Math.abs(p.x - p.expect) < 2), JSON.stringify(placed.map((p) => [Math.round(p.x), Math.round(p.expect)])));

  // ---------------------------------------------------------------- ruler labels never touch
  const overlaps = () => ev(() => {
    const ls = [...document.querySelectorAll('.ruler .bn')].map((el) => el.getBoundingClientRect());
    let n = 0; for (let i = 1; i < ls.length; i++) if (ls[i].left < ls[i - 1].left + ls[i - 1].width - 0.5) n++;
    return { n, count: ls.length };
  });
  let o = await overlaps();
  check('fit: the ruler\'s bar numbers never overlap', o.n === 0, JSON.stringify(o));
  const fitPx = await ev(() => Number(document.querySelector('.area').dataset.barPx));
  const scroll = await ev(() => { const t = document.querySelector('.tl'); return { sw: t.scrollWidth, cw: t.clientWidth, sh: t.scrollHeight, ch: t.clientHeight }; });
  check('a long song never squeezes a bar under 14px: it scrolls across instead', fitPx >= 14 && scroll.sw > scroll.cw, `${fitPx.toFixed(1)}px/bar ${JSON.stringify(scroll)}`);

  // ---------------------------------------------------------------- ⌘-wheel zooms across at the pointer
  const tlBox = await (await page.$('.tl')).boundingBox();
  const px = tlBox.x + 190 + 400, py = tlBox.y + 200;
  const tickUnder = () => ev((x) => { const a = document.querySelector('.area'); const r = a.getBoundingClientRect(); return ((x - r.left) / r.width) * Number(a.dataset.total); }, px);
  const t0 = await tickUnder();
  await page.mouse.move(px, py);
  await page.keyboard.down('Control');
  for (let k = 0; k < 5; k++) { await page.mouse.wheel(0, -120); await page.waitForTimeout(40); }
  await page.keyboard.up('Control');
  await page.waitForTimeout(150);
  const zPx = await ev(() => Number(document.querySelector('.area').dataset.barPx));
  const t1 = await tickUnder();
  check('ctrl-wheel / pinch zooms in across the bars', zPx > fitPx * 2, `${fitPx.toFixed(1)} → ${zPx.toFixed(1)} px/bar`);
  check('…keeping the bar under the pointer where it was', Math.abs(t1 - t0) < BAR / 2, `${(t0 / BAR + 1).toFixed(2)} → ${(t1 / BAR + 1).toFixed(2)}`);
  o = await overlaps();
  check('zoomed in: ruler numbers every bar, never overlapping', o.n === 0 && (await ev(() => { const b = [...document.querySelectorAll('.ruler .bn')].map((e) => Number(e.textContent)); return b[1] - b[0]; })) <= 2, JSON.stringify(o));
  await page.screenshot({ path: join(shots, 'zoomed-in.png') });

  // ---------------------------------------------------------------- scroll across: heads stay pinned, readout follows
  await ev(() => { document.querySelector('.tl').scrollLeft = 99999; });
  await page.waitForTimeout(150);
  const pinned = await ev(() => {
    const t = document.querySelector('.tl').getBoundingClientRect();
    const h = document.querySelector('.heads').getBoundingClientRect();
    return Math.abs(h.left - t.left) < 1;
  });
  check('scrolled to the end: the track names stay pinned left', pinned);
  const where = await ev(() => document.querySelector('[data-where]').textContent.replace(/\s+/g, ' ').trim());
  check('the readout says which bars are on screen', /BARS \d+–\d+ \/ \d+/.test(where) && !/BARS 1–/.test(where), where);
  const win = await ev(() => { const w = document.querySelector('[data-overview-window]').getBoundingClientRect(); const o = document.querySelector('[data-overview]').getBoundingClientRect(); return { l: (w.left - o.left) / o.width, r: (w.right - o.left) / o.width }; });
  check('the overview window sits at the end of the song', win.r > 0.95 && win.l > 0.5, JSON.stringify(win));

  // ---------------------------------------------------------------- ⌥-wheel: track height; the view scrolls down
  const h0 = await ev(() => document.querySelector('.lane[data-lane="1"]').getBoundingClientRect().height);
  await page.mouse.move(px, py);
  await page.keyboard.down('Alt');
  for (let k = 0; k < 4; k++) { await page.mouse.wheel(0, -120); await page.waitForTimeout(40); }
  await page.keyboard.up('Alt');
  await page.waitForTimeout(150);
  const h1 = await ev(() => document.querySelector('.lane[data-lane="1"]').getBoundingClientRect().height);
  check('⌥-wheel makes tracks taller', h1 > h0 * 1.3, `${h0} → ${h1}px`);
  const vs = await ev(() => { const t = document.querySelector('.tl'); return t.scrollHeight > t.clientHeight; });
  check('taller than the pane: it scrolls up and down', vs);
  await ev(() => { document.querySelector('.tl').scrollTop = 99999; });
  await page.waitForTimeout(150);
  const rulerPinned = await ev(() => Math.abs(document.querySelector('.ruler').getBoundingClientRect().top - document.querySelector('.tl').getBoundingClientRect().top) < 1);
  check('scrolled down: ruler stays pinned at the top', rulerPinned);
  const rows = await ev(() => document.querySelector('[data-where]').textContent.replace(/\s+/g, ' ').trim());
  check('the readout says which tracks are on screen', /TRACKS \d+–\d+ \/ \d+/.test(rows) && !/TRACKS 1–/.test(rows), rows);
  await page.screenshot({ path: join(shots, 'scrolled-end.png') });

  // ---------------------------------------------------------------- overview: drag the window back to the start
  const ob = await (await page.$('[data-overview]')).boundingBox();
  await page.mouse.click(ob.x + 4, ob.y + 4);
  await page.waitForTimeout(150);
  const sl = await ev(() => document.querySelector('.tl').scrollLeft);
  const st = await ev(() => document.querySelector('.tl').scrollTop);
  check('click the overview at the start: the view goes there', sl < 200 && st < 200, `left ${sl} top ${st}`);

  // ---------------------------------------------------------------- buttons, keys and fit
  await page.click('[data-zoom-fit]');
  await page.waitForTimeout(150);
  const fitted = await ev(() => ({ px: Number(document.querySelector('.area').dataset.barPx), sl: document.querySelector('.tl').scrollLeft }));
  check('FIT: back to the whole song, at the start', Math.abs(fitted.px - fitPx) < 0.5 && fitted.sl === 0, JSON.stringify(fitted));
  await page.click('[data-zoom-in-x]');
  await page.waitForTimeout(100);
  const b1 = await ev(() => Number(document.querySelector('.area').dataset.barPx));
  check('+ zooms in across', b1 > fitted.px * 1.4, `${fitted.px} → ${b1}`);
  await ev(() => { window.__wubl.focus = 'centre'; });
  await page.keyboard.press('ControlOrMeta+Equal');
  await page.waitForTimeout(100);
  const b2 = await ev(() => Number(document.querySelector('.area').dataset.barPx));
  check('⌘= zooms in across (not the page)', b2 > b1 * 1.4, `${b1} → ${b2}`);
  await page.keyboard.press('ControlOrMeta+Digit0');
  await page.waitForTimeout(100);
  const b3 = await ev(() => Number(document.querySelector('.area').dataset.barPx));
  check('⌘0 fits again', Math.abs(b3 - fitPx) < 0.5, `${b3}`);

  // ---------------------------------------------------------------- the agent's region, zoomed: still under its bar
  await ev(() => { window.__wubl.seek(240 * 3840); });
  for (let k = 0; k < 3; k++) await page.click('[data-zoom-in-x]');
  await page.waitForTimeout(200);
  const late = await ev((a) => {
    const rg = [...document.querySelectorAll(`[data-lane="${a.track}"] .rg`)].find((el) => / at bar (\d+)/.exec(el.getAttribute('aria-label'))?.[1] === String(a.bar));
    const lbl = [...document.querySelectorAll('.ruler .bn')].find((el) => el.textContent === String(a.bar));
    const tl = document.querySelector('.tl').getBoundingClientRect();
    return { rg: rg?.getBoundingClientRect().left, lbl: lbl?.getBoundingClientRect().left, onScreen: rg ? rg.getBoundingClientRect().left > tl.left + 190 && rg.getBoundingClientRect().left < tl.right : false };
  }, added[0]);
  check('the cue at bar 241 brings it into view; the region\'s left edge is on its ruler label', late.onScreen && Math.abs(late.rg - late.lbl) < 2, JSON.stringify(late));
  await page.screenshot({ path: join(shots, 'agent-regions-zoomed.png') });

  // ---------------------------------------------------------------- follow
  await page.click('[data-zoom-fit]');
  for (let k = 0; k < 4; k++) await page.click('[data-zoom-in-x]');
  await ev(() => { const s = window.__wubl; s.seek(0); });
  await ev(() => { document.querySelector('.tl').scrollLeft = 0; });
  const follow = await ev(() => document.querySelector('[data-follow]').getAttribute('aria-pressed'));
  check('FOLLOW is on by default', follow === 'true');
  await ev(() => { window.__wubl.seek(120 * 3840); window.__wubl.togglePlay(); });
  await page.waitForTimeout(800);
  const playing = await ev(() => window.__wubl.songTick);
  const followed = await ev(() => { const t = document.querySelector('.tl'); const a = document.querySelector('.area'); const x = (window.__wubl.songTick / Number(a.dataset.total)) * a.getBoundingClientRect().width; return x >= t.scrollLeft && x <= t.scrollLeft + t.clientWidth - 190; });
  check('playing far from the view: FOLLOW brings the playhead on screen', playing !== null && followed, `songTick ${playing}`);
  const moving = await ev(async () => {
    const s = window.__wubl, tracks = s.tracks, tick = s.songTick;
    await new Promise((resolve) => setTimeout(resolve, 120));
    const area = document.querySelector('.area'), overview = document.querySelector('[data-overview] svg');
    const offset = (line, box, total) => {
      const { left, width } = box.getBoundingClientRect();
      return document.querySelector(line).getBoundingClientRect().left - left - (s.songTick / total) * width;
    };
    return {
      advanced: s.songTick > tick, stable: s.tracks === tracks, scale: devicePixelRatio,
      grid: offset('.area .playhead', area, Number(area.dataset.total)),
      overview: offset('.overview .ovph', overview, overview.viewBox.baseVal.width),
    };
  });
  check('the moving playhead leaves unchanged clip state alone', moving.advanced && moving.stable, JSON.stringify(moving));
  check('both playheads line up with the current tick after zoom and scroll', Math.abs(moving.grid) * moving.scale <= 0.51 && Math.abs(moving.overview) < 1, JSON.stringify(moving));

  // A GROOVE override does change clip progress. Only its current column should light up in the roll.
  await ev((track) => {
    const s = window.__wubl;
    s.track = track;
    s.scene = 0;
    s.setLayout((l) => ({ ...l, bottom: { open: true, view: 'roll', max: false } }));
    s.launch(track, 0);
  }, added[0].track);
  const activeColumn = (previous = -1) => page.waitForFunction((previous) => {
    const s = window.__wubl, view = s.tracks[s.track];
    const roll = document.querySelector('.roll');
    if (!roll || view.source !== 'session') return false;
    const box = roll.getBoundingClientRect();
    const rows = [...roll.querySelectorAll('.lane')].filter((row) => {
      const { top, bottom } = row.getBoundingClientRect();
      return bottom > box.top && top < box.bottom;
    });
    if (!rows.length) return false;
    const col = Math.floor(view.progress * s.selectedClip.lengthTicks / 240);
    if (col === previous || !rows.every((row) => row.children[col]?.classList.contains('now') && row.querySelectorAll('.now').length === 1)) return false;
    return { col };
  }, previous, { timeout: 6000 }).then((h) => h.jsonValue(), () => null);
  const first = await activeColumn();
  check('a launched clip advances one highlighted column across the roll', first && await activeColumn(first.col));
  const rolled = await ev(() => {
    const roll = document.querySelector('.roll');
    const before = roll.querySelectorAll('.rc').length;
    roll.scrollTop = roll.scrollHeight;
    return roll.scrollTop > 0 && before < 30 * window.__wubl.selectedClip.lengthTicks / 240;
  });
  check('scrolling to the bottom draws the active step on the newly visible pitches', rolled && await activeColumn());
  await ev(() => window.__wubl.backToTimeline());
  const cleared = await page.waitForFunction(() => window.__wubl.tracks[window.__wubl.track].source === 'timeline' && !document.querySelector('.roll .now'), null, { timeout: 6000 }).then(() => true, () => false);
  check('handing playback back to the timeline clears the highlight', cleared);
  await ev(() => { if (window.__wubl.playing) window.__wubl.togglePlay(); });

  // ---------------------------------------------------------------- the region title says exactly where it is
  const title = await ev((a) => [...document.querySelectorAll(`[data-lane="${a.track}"] .rg`)].map((el) => el.getAttribute('title')).find((t) => /bars 241/.test(t)), added[0]);
  check('hovering a region says its bars', !!title && /bars 241–249 \(8 bars\)/.test(title), title);

  // ---------------------------------------------------------------- zoom survives a view switch
  await page.click('[data-zoom-in-x]');
  const kept0 = await ev(() => Number(document.querySelector('.area').dataset.barPx));
  await ev(() => window.__wubl.setLayout((l) => ({ ...l, centre: { view: 'mix' } })));
  await page.waitForTimeout(200);
  await ev(() => window.__wubl.setLayout((l) => ({ ...l, centre: { view: 'timeline' } })));
  await page.waitForTimeout(300);
  const kept1 = await ev(() => Number(document.querySelector('.area').dataset.barPx));
  check('zoom survives switching to MIX and back', Math.abs(kept0 - kept1) < 0.01, `${kept0} ${kept1}`);

  // Changing the row height while scrolled can bring a different set of tracks into view
  // without a scroll event. The region stays in the grid and gets its notes when visible.
  const preview = await ev(async ({ track, bar }) => {
    const s = window.__wubl, tl = document.querySelector('.tl');
    const settle = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    s.setClip(track, 0, { ...s.project.tracks[track].slots[0], notes: [{ tick: 0, dur: 240, pitch: 60, vel: 0.7 }] });
    Object.assign(s.timelineZoom, { barPx: 25, trackH: 132, follow: false });
    await settle();
    tl.scrollTo((bar - 1) * 25, (track - 5) * 50);
    await settle();
    const svg = document.querySelector(`[data-lane="${track}"] .rg .notes`);
    const hidden = svg.children.length === 0;
    s.timelineZoom.trackH = 50;
    await settle();
    const marks = svg.querySelector('path:not(.lp)');
    // This region contains both a note and a repeat. Other visible regions can
    // be empty or shorter than one pass of their clips after zooming.
    const styles = [marks, svg.querySelector('path.lp')].map(mark => {
      if (!mark) return null;
      const { opacity, fillOpacity } = getComputedStyle(mark);
      return { opacity: Number(opacity), fill: Number(fillOpacity) };
    });
    return { hidden, notes: marks?.getAttribute('d')?.match(/M/g)?.length, width: marks?.getBBox().width, styles };
  }, added[0]);
  check('resizing scrolled rows restores the newly visible note and its repeat', preview.hidden && preview.notes === 2 && preview.width > 240, JSON.stringify(preview));

  // Element opacity on thousands of individual marks makes Chromium revisit them as the playhead moves.
  const marks = preview.styles;
  check('note and loop previews only fade their fills', marks[0]?.fill === 0.8 && marks[1]?.fill === 0.25 && marks.every((m) => m.opacity === 1), JSON.stringify(marks));

  // Opening the same long scene in TRACKER must not mount three buttons per cell for every
  // off-screen track and row. Editing at the far end must still hit the right track and step.
  const last = added.at(-1).track;
  await ev(({ last, BAR }) => {
    const s = window.__wubl;
    s.setClip(last, 0, { ...s.project.tracks[last].slots[0], lengthTicks: 15 * BAR, notes: [] });
    s.track = s.project.tracks.findIndex((t) => !t.group);
    s.scene = 0;
    s.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: false } }));
  }, { last, BAR });
  await page.keyboard.press('4');
  await page.locator('.tk [data-cell="1:1"]').waitFor();
  const grid = await ev(() => {
    const g = document.querySelector('.tk .grid');
    const columns = g.querySelectorAll('.th').length, cells = g.querySelectorAll('.cell').length;
    g.scrollTo(g.scrollWidth, g.scrollHeight);
    return { columns, cells };
  });
  check('TRACKER only mounts a window of the long scene', grid.columns >= 16 && grid.cells < grid.columns * 240 / 2, JSON.stringify(grid));
  await page.locator(`.tk [data-cell="${grid.columns - 1}:239"] .n`).click({ timeout: 5000 });
  await ev(() => { window.__wubl.rec = true; });
  await page.keyboard.press('z');
  const end = await ev((last) => {
    const s = window.__wubl;
    const g = document.querySelector('.tk .grid');
    return { track: s.track, tick: s.project.tracks[last].slots[0].notes[0]?.tick, top: g.scrollTop, left: g.scrollLeft };
  }, last);
  check('TRACKER writes the final step and scrolls the cursor back to row zero', end.track === last && end.tick === 239 * 240 && end.top === 0 && end.left > 0, JSON.stringify(end));
  await page.keyboard.press('Tab');
  const wrapped = await ev(() => document.querySelector('.tk [data-cell="0:0"] .cur')?.getBoundingClientRect().left);
  check('Tab brings the first track back into view', wrapped > 0 && wrapped < 1440, String(wrapped));

  // Open the 15-bar roll during playback. Its controls are built in batches, including the
  // note entered in TRACKER above. Every visible pitch should end up with all 240 steps.
  await ev((last) => {
    const s = window.__wubl;
    s.rec = false;
    s.track = last;
    s.togglePlay();
  }, last);
  await page.waitForFunction(() => window.__wubl.playing);
  // Return from MIX with the cursor at the far end. Batched mounting must still fill
  // the viewport, including the bottom row in every visible column.
  await page.keyboard.press('3');
  await page.locator('.mix [data-strip="0"]').waitFor();
  await page.keyboard.press('4');
  const trackerReady = await page.waitForFunction((last) => {
    const g = document.querySelector('.tk .grid');
    const cell = g?.querySelector('.cell .cur')?.parentElement;
    if (!cell || !window.__wubl.playing || window.__wubl.track !== last) return false;
    const box = g.getBoundingClientRect();
    const x = cell.getBoundingClientRect().left;
    const row = Math.ceil(g.clientHeight / cell.offsetHeight) - 2; // subtract the header and use zero-based rows
    return x >= box.left && x < box.right && [...g.querySelectorAll('.th')].every((head, i) => {
      const { left, right } = head.getBoundingClientRect();
      return right <= box.left || left >= box.right || g.querySelector(`[data-cell="${i}:${row}"] .n`);
    });
  }, last, { timeout: 5000 }).then(() => true, () => false);
  check('TRACKER keeps the cursor visible and fills every visible column during playback', trackerReady);

  // Observe another real entry before its first reveal. Focusing the note button must
  // neither scroll the window nor replace the selected control as the grid fills.
  await page.keyboard.press('3');
  await page.locator('.mix [data-strip="0"]').waitFor();
  const entry = await page.evaluateHandle(() => {
    const first = {};
    const watcher = new MutationObserver(() => {
      const button = document.querySelector('.tk .cell .n.cur');
      if (!button) return;
      watcher.disconnect();
      first.cells = button.closest('.grid').querySelectorAll('.cell').length;
      first.button = button;
      button.focus({ preventScroll: true });
    });
    watcher.observe(document.body, { childList: true, subtree: true });
    return first;
  });
  await page.keyboard.press('4');
  const retained = await page.waitForFunction(({ button, cells }) => {
    const g = button?.closest('.grid');
    return cells === 1 && button === document.activeElement && button.matches('.n.cur')
      && g.scrollLeft > 0 && g.querySelectorAll('.cell').length > 72 && !g.querySelector('[data-cell="0:0"]');
  }, entry, { timeout: 5000 }).then(() => true, () => false);
  await entry.dispose();
  check('TRACKER mounts the selected control first and keeps keyboard focus through subsequent batches', retained);
  await ev(() => window.__wubl.setLayout((l) => ({ ...l, bottom: { open: true, view: 'roll', max: false } })));
  const ready = await page.waitForFunction(() => {
    const roll = document.querySelector('.roll');
    if (!roll?.querySelector('.rc.head[aria-label$="step 240 note"]')) return false;
    const box = roll.getBoundingClientRect();
    return [...roll.querySelectorAll('.lane')].every((row) => {
      const { top, bottom } = row.getBoundingClientRect();
      return bottom <= box.top || top >= box.bottom || row.children.length === 240;
    });
  }, null, { timeout: 5000 }).then(() => true, () => false);
  check('the long roll opens during playback with all visible steps and the note at the end', ready);
  await ev(() => { if (window.__wubl.playing) window.__wubl.togglePlay(); });

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  await server.close();
}
console.log(failures ? `\n${failures} failure(s)` : '\nall pass');
process.exit(failures ? 1 : 0);
