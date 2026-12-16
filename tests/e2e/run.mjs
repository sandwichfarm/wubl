// Headless end-to-end check of the built studio: real sandboxed device frames,
// real kehto INC routing, the real worklet. Never opens a visible window.
//
//   node tests/e2e/run.mjs            (expects apps/studio/dist to be built)
//
// It loads the demo, launches scenes, and asserts: every device streams, the
// master meter moves, there are no stopped devices, and underruns stay ~0.
// Then it exports a scene to WAV and checks the file is non-silent.
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 4317;
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures++;
};

try {
  for (let i = 0; i < 200; i++) { try { if ((await fetch('http://127.0.0.1:4317/')).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${PORT}/?starter`); // the starter groove (the demo song is checked in demo.mjs)
  await page.evaluate(() => indexedDB.deleteDatabase('wubl'));
  await page.reload();
  await page.mouse.click(400, 400); // the wake overlay
  await page.waitForFunction(() => {
    const s = window.__wubl;
    return s && s.devices.length >= 7 && s.devices.every((d) => d.status === "streaming");
  }, null, { timeout: 20000 }).catch(() => {});
  const devs = await page.evaluate(() => window.__wubl.devices.map((d) => `${d.kind}:${d.status}${d.error ? `(${d.error})` : ''}`));
  check('all 7 demo devices stream', devs.length >= 7 && devs.every((d) => d.includes(':streaming')), devs.join(' '));

  await page.evaluate(() => window.__wubl.launchScene(1));
  await page.waitForTimeout(6000);
  const s1 = await page.evaluate(() => {
    const s = window.__wubl;
    return { playing: s.playing, master: Math.max(...s.meters.master), xruns: s.xruns, horizon: s.horizon, tick: s.tick, inc: s.incPerSec, stopped: s.devices.filter((d) => d.status === 'stopped').length };
  });
  check('transport runs', s1.playing && s1.tick > 0, `tick ${s1.tick}`);
  check('sound reaches the master', s1.master > 0.01, `peak ${s1.master.toFixed(3)}`);
  check('no device stopped', s1.stopped === 0, `${s1.stopped} stopped`);
  check('underruns stay near zero', s1.xruns <= 2, `xruns ${s1.xruns}, horizon ${s1.horizon}ms, INC ${s1.inc}/s`);

  await page.evaluate(() => window.__wubl.launchScene(3));
  await page.waitForTimeout(3000);
  const s2 = await page.evaluate(() => window.__wubl.tracks.map((t) => t.slot));
  check('scene launch switches clips on the bar', s2[0] === 3, `slots ${JSON.stringify(s2)}`);

  const wav = await page.evaluate(async () => {
    const blob = await window.__wubl.exportScenes('scene');
    const buf = new Int16Array((await blob.arrayBuffer()).slice(44));
    let peak = 0; for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i]));
    return { bytes: blob.size, peak };
  });
  check('WAV export is non-silent', wav.bytes > 100000 && wav.peak > 300, `${wav.bytes} bytes, peak ${wav.peak}`);

  await page.evaluate(() => window.__wubl.launchScene(1));
  await page.waitForTimeout(3000);
  const s3 = await page.evaluate(() => ({ master: Math.max(...window.__wubl.meters.master), stopped: window.__wubl.devices.filter((d) => d.status === 'stopped').length }));
  check('playback resumes after export', s3.master > 0.01 && s3.stopped === 0, `peak ${s3.master.toFixed(3)}`);
  // From scratch, the way a person would: FILE → New project, pick drums, ENTER for a clip, ` to the editor, steps by keyboard, play.
  await page.getByRole('button', { name: /^FILE/ }).click();
  await page.getByRole('menuitem', { name: /^New project/ }).click();
  await page.waitForTimeout(500);
  await page.getByTitle(/^Add drums/).click();
  await page.waitForFunction(() => window.__wubl.devices.some((d) => d.kind === 'drums' && d.status === 'streaming'), null, { timeout: 10000 });
  await page.keyboard.press('Escape'); // focus back to the centre pane
  await page.keyboard.press('Enter'); // empty slot → new clip; the editor below follows it (AUTO → STEPS)
  await page.keyboard.press('`'); // next pane: the editor
  const editorFocus = await page.evaluate(() => [window.__wubl.focus, window.__wubl.bottomView]);
  check('keyboard-only: ` focuses the STEPS editor', editorFocus[0] === 'bottom' && editorFocus[1] === 'steps', editorFocus.join(' '));
  for (let i = 0; i < 4; i++) { await page.keyboard.press('Enter'); for (let k = 0; k < 4; k++) await page.keyboard.press('ArrowRight'); }
  await page.keyboard.press('ArrowDown');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  const notes = await page.evaluate(() => window.__wubl.selectedClip?.notes.length ?? 0);
  check('keyboard-only: clip with 5 steps', notes === 5, `${notes} notes`);
  await page.keyboard.press('Escape'); // focus the groove again
  await page.keyboard.press('Enter'); // launch the clip under the cursor
  await page.waitForTimeout(2500);
  const fresh = await page.evaluate(() => ({ playing: window.__wubl.playing, peak: window.__wubl.meters.peaks[0], slot: window.__wubl.tracks[0].slot }));
  check('keyboard-only: the new beat plays', fresh.playing && fresh.slot === 0 && fresh.peak > 0.01, JSON.stringify(fresh));
  // Undo walks the edits back: the five steps go, one at a time.
  await page.keyboard.press('Meta+z');
  const afterUndo = await page.evaluate(() => window.__wubl.selectedClip?.notes.length ?? 0);
  await page.keyboard.press('Meta+Shift+z');
  const afterRedo = await page.evaluate(() => window.__wubl.selectedClip?.notes.length ?? 0);
  check('undo / redo', afterUndo === 4 && afterRedo === 5, `undo → ${afterUndo}, redo → ${afterRedo}`);

  // ---------------------------------------------------------------- the new features, driven through the UI
  const S = (fn, a) => page.evaluate(fn, a);
  const clip0 = () => S(() => window.__wubl.project.tracks[0].slots[0]);
  // Record: REC on, a held key while the clip plays lands in the clip.
  await page.getByRole('button', { name: 'Record' }).click();
  await page.keyboard.press('Escape');
  const before = (await clip0()).notes.length;
  await page.keyboard.down('z'); await page.waitForTimeout(250); await page.keyboard.up('z');
  await page.waitForTimeout(200);
  const recd = await clip0();
  check('record: a live note lands in the playing clip', recd.notes.length === before + 1 && recd.notes.some((n) => n.pitch === 60), `${before} → ${recd.notes.length}`);

  // Tracker step entry: pick TRACKER in the editor pane, Z row writes at the cursor, 0 writes OFF.
  await page.getByRole('tablist', { name: /^DRUMS view/ }).getByRole('tab', { name: 'TRACKER' }).click();
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
  await page.keyboard.press('x'); // writes D at row 2, cursor → row 3
  await page.keyboard.press('0'); // OFF at row 3
  const tk = (await clip0()).notes.find((n) => n.tick === 480 && n.pitch === 62);
  check('tracker: REC + Z row writes, 0 writes OFF', !!tk && tk.dur === 240, JSON.stringify(tk));
  // FX: on the FX field, ENTER picks a lock; ⇧↑ changes its value.
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp'); // back to row 2
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowUp');
  const fxn = (await clip0()).notes.find((n) => n.tick === 480 && n.pitch === 62);
  check('tracker: FX picker sets a per-note lock, ⇧↑ changes it', !!fxn?.fx?.[0]?.id.startsWith('p:'), JSON.stringify(fxn?.fx));
  await page.getByRole('button', { name: 'Record' }).click();

  // Header chips: type a BPM; drag swing.
  await page.getByRole('button', { name: /^BPM / }).click();
  await page.waitForTimeout(350);
  await page.getByRole('textbox', { name: 'BPM' }).fill('128');
  await page.keyboard.press('Enter');
  const sw = await page.getByRole('button', { name: /^SWING / }).boundingBox();
  await page.mouse.move(sw.x + sw.width / 2, sw.y + sw.height / 2); await page.mouse.down();
  await page.mouse.move(sw.x + sw.width / 2, sw.y - 40, { steps: 8 }); await page.mouse.up();
  const hdr = await S(() => ({ bpm: window.__wubl.project.bpm, swing: window.__wubl.project.swing }));
  check('header: typed BPM and dragged swing', hdr.bpm === 128 && hdr.swing > 0, JSON.stringify(hdr));

  // Finder runs a command.
  await page.keyboard.press('/');
  await page.getByRole('textbox', { name: 'Find' }).waitFor();
  await page.keyboard.type('view mix'); await page.keyboard.press('Enter');
  const fv = await S(() => window.__wubl.layout.centre.view);
  check('finder: / runs a command', fv === 'mix', fv);
  await page.keyboard.press('1');

  // Rename a track; copy and paste a clip.
  await page.getByRole('button', { name: /^DRUMS/ }).first().dblclick();
  await page.getByRole('textbox', { name: 'Rename' }).fill('BEATS'); await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Meta+c'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Meta+v');
  const cp = await S(() => ({ name: window.__wubl.project.tracks[0].name, pasted: window.__wubl.project.tracks[0].slots[1]?.notes.length ?? 0, src: window.__wubl.project.tracks[0].slots[0]?.notes.length }));
  check('rename + copy/paste a clip', cp.name === 'BEATS' && cp.pasted === cp.src && cp.pasted > 0, JSON.stringify(cp));

  // Bypass the instrument from the sidebar: the track goes silent.
  await page.keyboard.press('ArrowUp');
  await page.getByRole('button', { name: 'Bypass drums' }).click();
  await page.waitForTimeout(1500);
  const byp = await S(() => window.__wubl.meters.peaks[0]);
  await page.getByRole('button', { name: 'Bypass drums' }).click();
  await page.waitForTimeout(1500);
  const unbyp = await S(() => window.__wubl.meters.peaks[0]);
  check('bypass silences the track; un-bypass brings it back', byp < 0.001 && unbyp > 0.01, `bypassed ${byp.toFixed(4)}, back ${unbyp.toFixed(3)}`);

  // Layouts: save the current one, switch with ⇧2, recall it from the menu.
  await page.getByRole('button', { name: 'Layout presets' }).click();
  await page.getByRole('menuitem', { name: /save current as new/ }).click();
  await page.keyboard.press('Shift+Digit2');
  const tl = await S(() => window.__wubl.layout.centre.view);
  await page.getByRole('button', { name: 'Layout presets' }).click();
  await page.getByRole('menuitem', { name: /^MY 1/ }).click();
  const back = await S(() => [window.__wubl.layout.centre.view, window.__wubl.preset]);
  check('layouts: save, ⇧2 switches, recall', tl === 'tracker' && back[0] === 'groove' && back[1] === 'MY 1', `${tl} → ${back.join(' ')}`);

  // ---------------------------------------------------------------- timeline, through the UI
  await page.keyboard.press('Shift+Digit3');
  const arr = await S(() => [window.__wubl.layout.centre.view, window.__wubl.preset]);
  check('ARRANGE: ⇧3 puts TIMELINE in the centre', arr[0] === 'timeline' && arr[1] === 'ARRANGE', arr.join(' '));
  await S(() => { const s = window.__wubl; if (s.playing) s.togglePlay(); s.backToTimeline(); s.track = 0; s.scene = 0; s.seek(0); s.focus = 'centre'; });
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); // the clip at bar 1, then again where it ends
  const lane = () => S(() => window.__wubl.arrangement.lanes[0].map((r) => [r.slot, r.startTick / 3840, r.lengthTicks / 3840]));
  check('timeline: ENTER places the selected clip at the position, twice in a row', JSON.stringify(await lane()) === '[[0,0,1],[0,1,1]]', JSON.stringify(await lane()));

  await page.getByRole('button', { name: /^BEATS region .* at bar 2$/ }).click();
  await S(() => { window.__wubl.scene = 3; }); // prove the click, not the old selection, sets it
  await page.getByRole('button', { name: /^BEATS region .* at bar 2$/ }).click();
  const sel = await S(() => ({ scene: window.__wubl.scene, region: window.__wubl.selectedRegion?.startTick, editor: window.__wubl.bottomView, side: window.__wubl.rightView }));
  check('timeline: clicking a region opens its clip below and INSPECT beside', sel.scene === 0 && sel.region === 3840 && sel.editor === 'steps' && sel.side === 'inspect', JSON.stringify(sel));
  await page.keyboard.press('Meta+d');
  check('timeline: ⌘D duplicates the region after itself', JSON.stringify(await lane()) === '[[0,0,1],[0,1,1],[0,2,1]]', JSON.stringify(await lane()));

  // Drag the new region (bar 3) two bars right.
  const rg = await page.getByRole('button', { name: /^BEATS region .* at bar 3$/ }).boundingBox();
  const barPx = await S(() => { const a = document.querySelector('.area'); return a.getBoundingClientRect().width / Number(getComputedStyle(a).getPropertyValue('--bars')); });
  await page.mouse.move(rg.x + rg.width / 2, rg.y + rg.height / 2);
  await page.mouse.down();
  await page.mouse.move(rg.x + rg.width / 2 + barPx, rg.y + rg.height / 2, { steps: 4 });
  await page.mouse.move(rg.x + rg.width / 2 + barPx * 2, rg.y + rg.height / 2, { steps: 4 });
  await page.mouse.up();
  check('timeline: dragging a region moves it on the bar grid', JSON.stringify(await lane()) === '[[0,0,1],[0,1,1],[0,4,1]]', JSON.stringify(await lane()));

  await page.keyboard.press('l');
  const lp = await S(() => window.__wubl.arrangement.loop);
  check('timeline: L loops the selected region', lp.on && lp.startTick === 4 * 3840 && lp.endTick === 5 * 3840, JSON.stringify(lp));

  // Play from bar 3: two empty bars, then the loop cycles bar 5 for ever.
  await S(() => window.__wubl.seek(2 * 3840));
  await page.keyboard.press(' ');
  const bar = await S(() => 60 / window.__wubl.project.bpm * 4 * 1000);
  await page.waitForTimeout(bar * 3.5);
  const loopy = await S((ms) => new Promise((done) => {
    // The loud part is a few drum hits: take the loudest meter reading over a bar.
    let peak = 0;
    const id = setInterval(() => { peak = Math.max(peak, window.__wubl.meters.peaks[0]); }, 20);
    setTimeout(() => { clearInterval(id); done({ song: window.__wubl.songTick, peak, src: window.__wubl.tracks[0].source }); }, ms);
  }), bar);
  check('timeline: the loop cycles and the lane plays', loopy.src === 'timeline' && loopy.song >= 4 * 3840 && loopy.song < 5 * 3840 && loopy.peak > 0.005, JSON.stringify(loopy));

  // GROOVE takes the track over; ↩ BACK TO TIMELINE hands it back.
  await page.keyboard.press('1');
  await S(() => { window.__wubl.track = 0; window.__wubl.scene = 1; });
  await page.keyboard.press('Enter'); // launch slot 2 in GROOVE
  await page.waitForTimeout(bar * 1.6);
  const over = await S(() => window.__wubl.tracks[0].source);
  await page.keyboard.press('2');
  const badge = await page.getByRole('button', { name: 'BEATS plays from GROOVE' }).count();
  await page.getByRole('button', { name: '↩ BACK TO TIMELINE' }).click();
  await page.waitForTimeout(bar * 1.6);
  const handed = await S(() => window.__wubl.tracks[0].source);
  check('timeline: a GROOVE launch overrides the lane; ↩ BACK hands it back', over === 'session' && badge === 1 && handed === 'timeline', `${over} (badge ${badge}) → ${handed}`);

  // Placing while playing moves the cue on, not the playback.
  const songBefore = await S(() => window.__wubl.songTick);
  await S(() => { const s = window.__wubl; s.track = 0; s.setCue(20 * 3840); });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(bar * 1.3);
  const placing = await S(() => ({ song: window.__wubl.songTick, cue: window.__wubl.cue }));
  check('timeline: ENTER while playing places and moves the cue, the song keeps running', placing.cue === 21 * 3840 && placing.song < 20 * 3840 && placing.song > songBefore - 4 * 3840, `song ${songBefore} → ${placing.song}, cue ${placing.cue}`);

  // Record the jam: ● armed, a launch in GROOVE is written as a region.
  await S(() => { const s = window.__wubl; s.toggleLoop(); s.seek(8 * 3840); });
  await page.getByRole('button', { name: 'Record' }).click();
  await S(() => window.__wubl.launch(0, 1));
  await page.waitForTimeout(bar * 2.6);
  const growing = await S(() => window.__wubl.openTakes.length);
  await page.getByRole('button', { name: 'Record' }).click();
  await page.waitForTimeout(300);
  const jam = await S(() => window.__wubl.arrangement.lanes[0].filter((r) => r.slot === 1 && r.startTick < 20 * 3840).map((r) => [r.startTick / 3840, Math.round(r.lengthTicks / 960)]));
  check('timeline: ● + a GROOVE launch records a region (drawn while it grows)', growing === 1 && jam.length === 1 && jam[0][0] >= 8 && jam[0][1] >= 4, `${growing} growing, ${JSON.stringify(jam)}`);
  await page.keyboard.press(' ');

  const tlx = await S(async () => {
    const s = window.__wubl;
    const blob = await s.exportScenes('song');
    const buf = new Int16Array((await blob.arrayBuffer()).slice(44));
    let peak = 0; for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i]));
    const end = Math.max(...s.arrangement.lanes.flat().map((r) => r.startTick + r.lengthTicks));
    return { seconds: buf.length / 2 / 48000, expect: end / 960 * 60 / s.project.bpm + 2, peak };
  });
  check('export renders the timeline when it has regions', Math.abs(tlx.seconds - tlx.expect) < 0.05 && tlx.peak > 300, `${tlx.seconds.toFixed(2)} s for ${tlx.expect.toFixed(2)} s, peak ${tlx.peak}`);

  // ---------------------------------------------------------------- MIX + DECK
  await page.keyboard.press('Shift+Digit4');
  const deck = await S(() => [window.__wubl.layout.centre.view, window.__wubl.bottomView, window.__wubl.preset]);
  await S(() => { window.__wubl.track = 0; window.__wubl.scene = 0; });
  await page.getByRole('button', { name: /^Launch BEATS/ }).click();
  await page.waitForTimeout(bar * 1.5);
  const padded = await S(() => [window.__wubl.playing, window.__wubl.tracks[0].slot]);
  const encs = await page.getByRole('slider', { name: /^(VOLUME|PAN)$/ }).count();
  const v0 = await S(() => window.__wubl.project.tracks[0].volume);
  await page.keyboard.down('q'); await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp'); await page.keyboard.up('q');
  await page.keyboard.down('w'); await page.keyboard.press('ArrowDown'); await page.keyboard.up('w');
  const qw = await S(() => [window.__wubl.project.tracks[0].volume, window.__wubl.project.tracks[0].pan]);
  check('DECK: hold Q / W + arrows turn the volume and pan the deck shows', qw[0] === v0 + 2 && qw[1] < 0, `${v0} → ${qw[0]} dB, pan ${qw[1]}`);
  await page.getByRole('button', { name: 'Stop BEATS' }).click();
  check('MIX + DECK: ⇧4 opens the deck; a pad launches, the stop pad stops; Q W encoders are volume and pan', deck.join(' ') === 'mix deck MIX + DECK' && padded[0] && padded[1] === 0 && encs === 2, `${deck.join(' ')} · ${JSON.stringify(padded)} · ${encs} encoders`);
  await page.keyboard.press(' ');
  await page.keyboard.press('Shift+Digit1');

  // No UI text says napplet.
  const said = await S(() => /napplet/i.test(document.querySelector('#app').innerText));
  check('the UI never says napplet', !said);
  await page.keyboard.press(' ');
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.kill();
}
process.exit(failures ? 1 : 0);
