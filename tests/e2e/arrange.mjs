// Headless check of tempo points, automation lanes and scene follow actions in the built studio: the TEMPO row
// (click, drag, double-click to type, right-click ramp, ⌥-click), a track's automation lane (the A chip, the param
// picker, click / drag / ⌫), showing lanes from the lane, region and automation-lane menus, the AUTOMATION button
// and ⇧A, the scene FOLLOW menu and its badge, and the agent tools (through a stand-in WebMCP model context). Every
// edit is one labelled undo step. Writes docs/screenshots/arrange-*.png and automation-*.png. Never opens a visible
// window.
//
//   node tests/e2e/arrange.mjs      (expects apps/studio/dist to be built)
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = process.env.WUBL_PORT ?? '4327';
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', '--port', PORT, '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const shots = join(root, 'docs/screenshots');
const BAR = 3840;

try {
  const url = `http://127.0.0.1:${PORT}/`;
  for (let i = 0; i < 200; i++) { try { if ((await fetch(url)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  // A stand-in model context, so the agent tools can be called as a connected agent would.
  await page.addInitScript(() => {
    const tools = new Map();
    window.__mc = { tools };
    document.modelContext = { registerTool(tool) { tools.set(tool.name, tool); return Promise.resolve(); } };
  });
  await page.goto(url);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); localStorage.clear(); });
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 16 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 30000 }).catch(() => {});
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const lastLabel = () => ev(() => { const h = window.__wubl.history; return h[h.length - 1]?.label ?? ''; });
  const undo = () => ev(() => window.__wubl.undoCount);
  const menuItem = (label) => page.locator('[data-context-menu] [role=menuitem]', { hasText: label }).first();
  const menuChoice = (row, label) => page.locator(`[data-context-menu] [role=group][aria-label="${row}"] button`, { hasText: label }).first();
  await ev(() => { const s = window.__wubl; s.usePreset('ARRANGE'); if (s.playing) s.togglePlay(); });
  await page.waitForTimeout(400);

  // ---------------------------------------------------------------- tempo row
  const tbox = await (await page.$('[data-tempo-row]')).boundingBox();
  const total = await ev(() => Number(document.querySelector('.area').dataset.total));
  const xAt = (tick) => tbox.x + (tick / total) * tbox.width;
  const y = tbox.y + tbox.height / 2;
  const base = await ev(() => window.__wubl.project.bpm);
  let u = await undo();
  await page.mouse.click(xAt(16 * BAR + BAR / 2), y);
  await page.waitForTimeout(100);
  let tempo = await ev(() => window.__wubl.arrangement.tempo ?? []);
  check('click the TEMPO row: a point at that bar, at the tempo there', tempo.length === 1 && tempo[0].tick === 16 * BAR && tempo[0].bpm === base, JSON.stringify(tempo));
  check('one labelled undo step', (await undo()) === u + 1 && /tempo point bar 17/.test(await lastLabel()), await lastLabel());

  await page.dblclick(`[data-tempo-point="${16 * BAR}"]`);
  await page.waitForSelector('.tin');
  await page.fill('.tin', '132');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(100);
  tempo = await ev(() => window.__wubl.arrangement.tempo ?? []);
  check('double-click, type the BPM', tempo[0]?.bpm === 132, JSON.stringify(tempo));

  // drag it 4 bars later
  const pb = await (await page.$(`[data-tempo-point="${16 * BAR}"]`)).boundingBox();
  u = await undo();
  await page.mouse.move(pb.x + 4, y); await page.mouse.down();
  for (let k = 1; k <= 8; k++) await page.mouse.move(pb.x + 4 + ((xAt(20 * BAR) - xAt(16 * BAR)) * k) / 8, y);
  await page.mouse.up();
  await page.waitForTimeout(100);
  tempo = await ev(() => window.__wubl.arrangement.tempo ?? []);
  check('drag a point: moves by bars, one undo step', tempo[0]?.tick === 20 * BAR && (await undo()) === u + 1, `${tempo[0]?.tick / BAR + 1} ${await lastLabel()}`);
  await page.click(`[data-tempo-point="${20 * BAR}"]`, { button: 'right' });
  await menuChoice('Ramp', '4').click();
  await page.waitForTimeout(100);
  tempo = await ev(() => window.__wubl.arrangement.tempo ?? []);
  check('right-click › RAMP 4 BARS', tempo[0]?.ramp === 4 * BAR && /tempo ramp 4 bars/.test(await lastLabel()), await lastLabel());
  const label = await page.locator(`[data-tempo-point="${20 * BAR}"]`).innerText();
  check('the point reads ♩ 132 · RAMP 4 BARS', label.includes('♩ 132 · RAMP 4 BARS'), label);
  await page.mouse.click(xAt(40 * BAR + BAR / 2), y);
  await ev(() => window.__wubl.setTempo(40 * 3840, 118));
  await page.mouse.click(xAt(60 * BAR + BAR / 2), y);
  await page.waitForTimeout(100);
  await page.keyboard.down('Alt');
  await page.click(`[data-tempo-point="${60 * BAR}"]`);
  await page.keyboard.up('Alt');
  await page.waitForTimeout(100);
  tempo = await ev(() => window.__wubl.arrangement.tempo ?? []);
  check('⌥-click removes a point', tempo.length === 2 && !tempo.some((p) => p.tick === 60 * BAR), JSON.stringify(tempo.map((p) => p.tick / BAR + 1)));
  await page.click(`[data-tempo-point="${40 * BAR}"]`, { button: 'right' });
  check('the point menu has JUMP, RAMP and Remove', await menuItem('Jump').isVisible() && await menuItem('Remove').isVisible() && await page.locator('[data-context-menu] [role=group][aria-label="Ramp"]').isVisible());
  await page.keyboard.press('Escape');

  // ---------------------------------------------------------------- automation lane
  await page.click('[data-auto-toggle="0"]');
  await page.waitForSelector('[data-auto-lane="0"]');
  const opts = await page.$$eval('[data-auto-head="0"] select option', (os) => os.map((o) => o.textContent));
  check('▸ opens a lane under the track with a param picker', opts.length > 2 && opts.every((o) => o.includes(' · ')), opts.slice(0, 3).join(', '));
  const want = await ev(() => { const s = window.__wubl; const l = s.automatable(0); return l.find((x) => /tone/i.test(x.param)) ?? l[0]; });
  await page.selectOption('[data-auto-head="0"] select', `${want.device}\u0000${want.param}`);
  const lb = await (await page.$('[data-auto-lane="0"]')).boundingBox();
  const lx = (bar) => lb.x + (((bar - 1) * BAR) / total) * lb.width;
  const ly = (u01) => lb.y + lb.height * (0.9 - 0.8 * u01);
  u = await undo();
  for (const [bar, v] of [[1, 0.5], [9, 0.5], [17, 0.25], [25, 0.25], [33, 0.85], [49, 0.4], [57, 0.4]]) await page.mouse.click(lx(bar), ly(v));
  await page.waitForTimeout(100);
  let pts = await ev((w) => window.__wubl.arrangement.automation?.find((l) => l.device === w.device && l.param === w.param)?.points ?? [], want);
  check('click adds points on the 1/16 grid, in the param\'s range', pts.length === 7 && pts.every((p) => p.tick % 240 === 0 && p.value >= want.min && p.value <= want.max), JSON.stringify(pts.slice(0, 2)));
  check('each click is a labelled step', (await undo()) === u + 7 && /^automation .+ · /.test(await lastLabel()), await lastLabel());
  // drag the 49th-bar point up and back two bars
  const hp = await (await page.$(`[data-auto-lane="0"] [data-auto-point="${48 * BAR}"]`)).boundingBox();
  u = await undo();
  await page.mouse.move(hp.x + hp.width / 2, hp.y + hp.height / 2); await page.mouse.down();
  for (let k = 1; k <= 8; k++) await page.mouse.move(hp.x + hp.width / 2 + ((lx(47) - lx(49)) * k) / 8, hp.y + hp.height / 2 + ((ly(0.6) - ly(0.4)) * k) / 8);
  await page.mouse.up();
  await page.waitForTimeout(100);
  pts = await ev((w) => window.__wubl.arrangement.automation?.find((l) => l.device === w.device && l.param === w.param)?.points ?? [], want);
  const moved = pts.find((p) => Math.abs(p.tick - 46 * BAR) <= 240);
  check('drag moves a point (tick and value), one step', !!moved && moved.value > 0.5 * (want.max - want.min) + want.min && (await undo()) === u + 1, JSON.stringify(moved));
  await page.mouse.click(lx(60), ly(0.9));
  await page.waitForTimeout(80);
  const n0 = (await ev((w) => window.__wubl.arrangement.automation.find((l) => l.device === w.device && l.param === w.param).points.length, want));
  await page.keyboard.press('Backspace');
  await page.waitForTimeout(80);
  const n1 = (await ev((w) => window.__wubl.arrangement.automation.find((l) => l.device === w.device && l.param === w.param).points.length, want));
  check('⌫ deletes the selected point (not the region)', n1 === n0 - 1, `${n0} → ${n1}`);
  const svg = await page.$eval('[data-auto-lane="0"] polyline', (p) => p.getAttribute('points').split(' ').length);
  check('the lane draws a line through its points, held to both edges', svg === n1 + 2, `${svg}`);
  await page.click('.hname >> nth=1', { button: 'right' });
  await menuItem('Show automation').click();
  await page.waitForTimeout(100);
  check('track menu › Show automation opens a lane', !!(await page.$('[data-auto-lane="1"]')));
  await page.click('[data-auto-toggle="1"]');
  await page.waitForTimeout(150);
  check('A again closes it', !(await page.$('[data-auto-lane="1"]')));

  // ---------------------------------------------------------------- showing automation: chips, menus, all at once
  const shownN = () => ev(() => Object.keys(window.__wubl.autoShown).length);
  const tracksN = await ev(() => window.__wubl.project.tracks.filter((_, i) => window.__wubl.automatable(i).length).length);
  await page.click('[data-auto-toggle="0"]');
  await page.waitForTimeout(100);
  check('track 0\'s A chip marks it as automated while its lane is hidden', await page.$eval('[data-auto-toggle="0"]', (b) => b.classList.contains('has') && b.dataset.autoCount === '1')
    && await page.$eval('[data-auto-toggle="1"]', (b) => !b.classList.contains('has')));
  u = await undo();
  const laneBox = await (await page.$('[data-lane="0"]')).boundingBox();
  await page.mouse.click(laneBox.x + ((1.5 * BAR) / total) * laneBox.width, laneBox.y + laneBox.height / 2, { button: 'right' });
  check('lane menu › Show automation (1 automated) and Show all automation', await menuItem('Show automation (1 automated)').isVisible() && await menuItem('Show all automation').isVisible() && !(await menuItem('Hide all automation').count()));
  await page.waitForTimeout(100);
  await page.screenshot({ path: join(shots, 'automation-lane-menu.png'), clip: { x: 170, y: 30, width: 970, height: 548 } });
  await menuItem('Show automation (1 automated)').click();
  await page.waitForTimeout(100);
  check('…opens that track\'s lane, on its automated param', await ev((w) => { const s = window.__wubl; const a = s.autoShown[s.project.tracks[0].id]; return a?.device === w.device && a.param === w.param; }, want));
  const rb = await (await page.$('[data-lane="1"] button.rg')).boundingBox();
  await page.mouse.click(rb.x + 6, rb.y + rb.height / 2, { button: 'right' });
  check('with one lane open, the region menu offers both Show all and Hide all', await menuItem('Show all automation').isVisible() && await menuItem('Hide all automation').isVisible());
  await menuItem('Show all automation').click();
  await page.waitForTimeout(150);
  check('region menu › Show all automation opens every track\'s lane', (await shownN()) === tracksN && tracksN > 2, `${await shownN()} / ${tracksN}`);
  check('the track 0 lane kept its param', await ev((w) => { const s = window.__wubl; return s.autoShown[s.project.tracks[0].id]?.param === w.param; }, want));
  check('the AUTOMATION button reads as on', await page.$eval('[data-auto-all]', (b) => b.getAttribute('aria-pressed') === 'true' && b.textContent.includes('▾')));
  const scroll = await ev(() => { const t = document.querySelector('.tl'); return { sh: t.scrollHeight, ch: t.clientHeight }; });
  check('the timeline scrolls when the lanes outgrow it', scroll.sh > scroll.ch, JSON.stringify(scroll));
  await ev(() => { document.querySelector('.tl').scrollTop = 9999; });
  await page.waitForTimeout(100);
  const pinned = await ev(() => { const t = document.querySelector('.tl').getBoundingClientRect().top; return Math.abs(document.querySelector('.ruler').getBoundingClientRect().top - t) < 1 && Math.abs(document.querySelector('[data-auto-all]').getBoundingClientRect().top - t) < 60; });
  check('…with the ruler, tempo and markers rows pinned', pinned);
  await ev(() => { document.querySelector('.tl').scrollTop = 0; });
  await page.waitForTimeout(100);
  await page.screenshot({ path: join(shots, 'automation-all.png'), clip: { x: 170, y: 30, width: 970, height: 548 } });
  const al1 = await (await page.$('[data-auto-lane="1"]')).boundingBox();
  await page.mouse.click(al1.x + al1.width * 0.5, al1.y + al1.height / 2, { button: 'right' });
  check('an automation lane has its own menu', await menuItem('Clear this lane').isVisible() && await menuItem('Hide automation').isVisible() && await menuItem('Hide all automation').isVisible() && !(await menuItem('Show all automation').count()));
  await page.waitForTimeout(100);
  await page.screenshot({ path: join(shots, 'automation-lane-own-menu.png'), clip: { x: 170, y: 30, width: 970, height: 548 } });
  await menuItem('Hide automation').click();
  await page.waitForTimeout(100);
  check('…Hide automation closes just that lane', (await shownN()) === tracksN - 1 && !(await page.$('[data-auto-lane="1"]')));
  await page.click(`[data-auto-lane="0"] [data-auto-point="${8 * BAR}"]`);
  const ptsBefore = await ev((w) => window.__wubl.arrangement.automation.find((l) => l.device === w.device && l.param === w.param).points.length, want);
  check('with one lane hidden, the AUTOMATION button is not on', await page.$eval('[data-auto-all]', (b) => b.getAttribute('aria-pressed') === 'false'));
  await page.keyboard.press('Shift+A');
  await page.waitForTimeout(100);
  check('⇧A then shows them all again', (await shownN()) === tracksN);
  await page.click('[data-auto-all]');
  await page.waitForTimeout(100);
  check('the AUTOMATION button hides every lane', (await shownN()) === 0 && !(await page.$('[data-auto-lane]')));
  await ev(() => { window.__wubl.region = null; });
  await page.keyboard.press('Backspace');
  await page.waitForTimeout(80);
  check('⌫ leaves a hidden lane\'s selected point alone', (await ev((w) => window.__wubl.arrangement.automation.find((l) => l.device === w.device && l.param === w.param).points.length, want)) === ptsBefore);
  await page.keyboard.press('Escape');
  await ev(() => document.activeElement?.blur());
  await page.mouse.move(1000, 880);
  await page.waitForTimeout(100);
  await page.screenshot({ path: join(shots, 'automation-hidden.png'), clip: { x: 170, y: 30, width: 970, height: 548 } });
  await page.keyboard.press('Shift+A');
  await page.waitForTimeout(100);
  check('⇧A shows them all', (await shownN()) === tracksN);
  await page.keyboard.press('Shift+A');
  await page.waitForTimeout(100);
  check('⇧A again hides them all', (await shownN()) === 0);
  check('showing and hiding lanes is not an undo step', (await undo()) === u, `${u} → ${await undo()} ${await lastLabel()}`);
  await ev((w) => window.__wubl.showAutomation(0, true, { device: w.device, param: w.param }), want);
  await page.waitForTimeout(100);
  await ev(() => { const s = window.__wubl; s.select({ track: 0, scene: 0 }); s.status = ''; });
  await page.waitForTimeout(200);
  await page.mouse.move(1000, 880);
  await page.screenshot({ path: join(shots, 'arrange-tempo-automation.png') });

  // ---------------------------------------------------------------- scene follow
  await ev(() => window.__wubl.usePreset('COMPOSE'));
  await page.waitForTimeout(400);
  const sceneBtn = (r) => page.locator(`.scene[data-drop-scene="${r}"]`);
  await sceneBtn(1).click({ button: 'right' });
  check('scene menu has a FOLLOW section', await page.locator('[data-context-menu] [role=group][aria-label="After"]').isVisible() && await page.locator('[data-context-menu] [role=group][aria-label="Chance"]').isVisible());
  u = await undo();
  await menuChoice('After', '4').click();
  let follow = await ev(() => window.__wubl.project.scenes[1].follow);
  check('AFTER 4 → follow next after 4 bars', follow?.bars === 4 && follow.action === 'next' && (await undo()) === u + 1 && /follow scene .+ · 4 bars → next/.test(await lastLabel()), await lastLabel());
  check('the scene shows a →4 badge', (await page.locator('[data-follow-badge="1"]').innerText()) === '→4');
  await sceneBtn(1).click({ button: 'right' });
  await menuChoice('Chance', '75%').click();
  follow = await ev(() => window.__wubl.project.scenes[1].follow);
  check('CHANCE 75%', follow?.chance === 0.75);
  await sceneBtn(2).click({ button: 'right' });
  await menuChoice('or', 'AGAIN').click();
  await sceneBtn(2).click({ button: 'right' });
  await menuChoice('After', '2').click();
  await sceneBtn(3).click({ button: 'right' });
  await menuChoice('or', 'STOP').click();
  await sceneBtn(3).click({ button: 'right' });
  await menuChoice('or', 'OFF').click();
  check('THEN OFF clears it', !(await ev(() => window.__wubl.project.scenes[3].follow)) && !(await page.$('[data-follow-badge="3"]')));
  await sceneBtn(0).click({ button: 'right' });
  await menuChoice('After', '4').click();
  check('badges: →4 ↻2', (await page.locator('[data-follow-badge="0"]').innerText()) === '→4' && (await page.locator('[data-follow-badge="2"]').innerText()) === '↻2');

  // ---------------------------------------------------------------- agent tools
  await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
  await page.locator('[data-agent] details.set summary', { hasText: 'CONNECT AN AGENT' }).click();
  await page.locator('[data-webmcp-on]').click();
  await page.waitForFunction(() => window.__mc.tools.has('wubl_tempo'));
  const run = async (name, input) => JSON.parse(await page.evaluate(([n, i]) => window.__mc.tools.get(`wubl_${n}`).execute(i), [name, input]));
  u = await undo();
  const t1 = await run('tempo', { action: 'add', bar: 65, bpm: 100 });
  check('agent tempo.add', t1.points?.some((p) => p.bar === 65 && p.bpm === 100) && (await undo()) === u + 1, JSON.stringify(t1).slice(0, 120));
  const t2 = await run('tempo', { action: 'ramp', bar: 65, ramp_bars: 2 });
  check('agent tempo.ramp', t2.points?.find((p) => p.bar === 65)?.ramp_bars === 2);
  const t3 = await run('tempo', { action: 'remove', bar: 65 });
  check('agent tempo.remove', !t3.points?.some((p) => p.bar === 65));
  const bad = await run('tempo', { action: 'set', bar: 3, bpm: 120 });
  check('agent: a bad call comes back as an error', /no tempo point/.test(bad.error ?? ''), bad.error);
  const ls = await run('automation', { action: 'list', track: 2 });
  const prm = ls.params?.[0];
  const a1 = prm && await run('automation', { action: 'set_points', track: 2, chain: prm.chain, param: prm.param, points: [{ bar: 1, value: prm.min }, { bar: 9, value: prm.max }] });
  check('agent automation.set_points', a1?.ok === true && a1.lane.points.length === 2, JSON.stringify(a1).slice(0, 120));
  const a2 = await run('automation', { action: 'add_lane', track: 2, chain: prm.chain, param: prm.param });
  check('agent automation.add_lane shows the lane', a2.ok === true && !!(await ev(() => { const s = window.__wubl; return s.autoShown[s.project.tracks[1].id]; })));
  const a3 = await run('automation', { action: 'clear', track: 2, chain: prm.chain, param: prm.param });
  const a4 = await run('automation', { action: 'show_all' });
  check('agent automation.show_all', a4.ok === true && a4.shown?.length === tracksN && (await shownN()) === tracksN, JSON.stringify(a4.shown));
  const a5 = await run('automation', { action: 'hide_all' });
  check('agent automation.hide_all', a5.ok === true && a5.shown?.length === 0 && (await shownN()) === 0);
  await ev((w) => window.__wubl.showAutomation(0, true, { device: w.device, param: w.param }), want);
  check('agent automation.clear', a3.lane.points.length === 0);
  const f1 = await run('scene_follow', { action: 'set', scene: 4, bars: 8, then: 'first', chance_percent: 50 });
  check('agent scene_follow.set', f1.follow?.then === 'first' && f1.follow.chance_percent === 50);
  const f2 = await run('scene_follow', { action: 'clear', scene: 4 });
  check('agent scene_follow.clear', f2.follow === null);
  const tl = await run('get_timeline', {});
  check('get_timeline lists tempo, automation and follow', Array.isArray(tl.tempo) && tl.tempo.length === 2 && Array.isArray(tl.automation) && tl.scene_follow?.length === 3, `${tl.tempo?.length} ${tl.automation?.length} ${tl.scene_follow?.length}`);

  // ---------------------------------------------------------------- undo all the way back, then the screenshot
  const steps = await undo();
  await ev(() => window.__wubl.goto(0));
  check('undo back to the start removes every tempo point, lane and follow', await ev(() => { const s = window.__wubl; return !s.project.arrangement?.tempo && !s.project.arrangement?.automation && s.project.scenes.every((x) => !x.follow); }));
  await ev((n) => window.__wubl.goto(n), steps);
  await ev(() => { const s = window.__wubl; s.setLayout((l) => ({ ...l, right: { open: true, view: 'params' } })); s.select({ track: 0, scene: 0 }); s.status = ''; });
  await page.waitForTimeout(150);
  await sceneBtn(1).click({ button: 'right' });
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(shots, 'arrange-follow.png') });
  await page.keyboard.press('Escape');

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.kill();
}
console.log(failures ? `\n${failures} FAILED` : '\nALL PASS');
process.exit(failures ? 1 : 0);
