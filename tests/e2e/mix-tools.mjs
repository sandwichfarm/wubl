// Headless check of the mix tools (issue #45) in the built studio, through the real UI where there is one:
// strip HP / LP / W fields on a track, an effect slot's MIX and MID / SIDE switch, latency shown and lined up for a
// module that declares it, and freeze → FLATTEN TO AUDIO from the track menu; the agent tools for the same through
// WebMCP. Measured in renders: width 0 is mono, MID on a mono source stays mono, mix 0 is the dry signal, a
// flattened track renders close to the frozen one. Never opens a visible window.
//
//   node tests/e2e/mix-tools.mjs          (expects apps/studio/dist to be built; WUBL_PORT overrides 4392)
//   WUBL_SHOTS=1 node tests/e2e/mix-tools.mjs   also writes docs/mix-tools/*.png
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const out = join(root, 'docs/mix-tools');
const shots = process.env.WUBL_SHOTS === '1';
if (shots) mkdirSync(out, { recursive: true });
const PORT = process.env.WUBL_PORT ?? '4392';
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', '--port', PORT, '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const BAR = 3840;

/** An effect that delays its input 96 frames (2 ms) and says so in its hello. */
const LAG96 = `const { runDevice } = wubl;
runDevice({
  name: 'LAG96', role: 'effect', latency: 96,
  params: [{ id: 'level', name: 'LEVEL', min: 0, max: 1, default: 1 }],
  pages: [{ name: 'MAIN', params: ['level'] }],
  create() {
    const N = 96, buf = new Float32Array(N * 2);
    let w = 0, g = 1;
    return {
      param(id, v) { if (id === 'level') g = v; },
      render(out, offset, frames, ctx) {
        for (let i = 0; i < frames; i++) {
          const j = (offset + i) * 2;
          out[j] = buf[w * 2] * g; out[j + 1] = buf[w * 2 + 1] * g;
          buf[w * 2] = ctx.input[j]; buf[w * 2 + 1] = ctx.input[j + 1];
          w = (w + 1) % N;
        }
      },
    };
  },
});`;

try {
  for (let i = 0; i < 200; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  // A stand-in for the browser's WebMCP, so the agent tools can be called as an agent would.
  await page.addInitScript(() => {
    const tools = new Map();
    window.__mc = { tools };
    document.modelContext = { registerTool(tool) { tools.set(tool.name, tool); return Promise.resolve(); } };
  });
  await page.goto(`http://127.0.0.1:${PORT}/?starter`);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); indexedDB.deleteDatabase('wubl-modules'); localStorage.clear(); localStorage.setItem('wubl.webmcp', '1'); });
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const tool = async (name, input) => JSON.parse(await ev(({ name, input }) => window.__mc.tools.get(`wubl_${name}`).execute(input), { name, input }));
  const streaming = (kind, n = 1) => page.waitForFunction(({ kind, n }) => window.__wubl.devices.filter((d) => d.kind === kind && d.status === 'streaming').length >= n, { kind, n }, { timeout: 20000 }).then(() => true, () => false);
  const settle = () => page.waitForTimeout(250);
  /** Render `only` (chain indexes) post-fader over `bars` bars from bar 1; stats on the stereo result. */
  const render = (only, bars = 2) => ev(async ({ only, bars }) => {
    const s = window.__wubl;
    if (s.playing) s.togglePlay();
    const r = await s.studio.renderBuffers({ startTick: 0, endTick: bars * 3840 }, 0, [{ only: new Set(only), tap: 'post-fader' }]);
    const x = r.pcm[0];
    let e = 0, side = 0, maxSide = 0;
    for (let i = 0; i < x.length; i += 2) { const m = (x[i] + x[i + 1]) / 2, d = (x[i] - x[i + 1]) / 2; e += m * m + d * d; side += d * d; maxSide = Math.max(maxSide, Math.abs(x[i] - x[i + 1])); }
    window.__last = x;
    return { frames: x.length >> 1, rms: Math.sqrt(e / Math.max(1, x.length >> 1)), sideRms: Math.sqrt(side / Math.max(1, x.length >> 1)), maxSide };
  }, { only, bars });
  /** Keep the last render under a name, for comparisons. */
  const keep = (name) => ev((name) => { (window.__keep ??= {})[name] = window.__last; }, name);
  /** Difference between two kept renders: residual RMS relative to the first, in dB, and the best lag (frames). */
  const compare = (a, b, maxLag = 0, part = 'lr') => ev(({ a, b, maxLag, part }) => {
    // part 'side': compare only L − R (as both channels).
    const sideOf = (v) => { const o = new Float32Array(v.length); for (let i = 0; i < v.length; i += 2) o[i] = o[i + 1] = (v[i] - v[i + 1]) / 2; return o; };
    const x = part === 'side' ? sideOf(window.__keep[a]) : window.__keep[a], y = part === 'side' ? sideOf(window.__keep[b]) : window.__keep[b];
    const n = Math.min(x.length, y.length) >> 1;
    let best = { lag: 0, c: -Infinity };
    for (let lag = -maxLag; lag <= maxLag; lag++) {
      let c = 0;
      for (let i = Math.max(0, -lag); i < Math.min(n, n - lag); i += 3) c += x[i * 2] * y[(i + lag) * 2];
      if (c > best.c) best = { lag, c };
    }
    let e = 0, d = 0;
    for (let i = 0; i < n * 2; i++) { e += x[i] * x[i]; d += (x[i] - y[i]) ** 2; }
    return { lag: best.lag, residualDb: d === 0 ? -Infinity : 10 * Math.log10(d / Math.max(1e-30, e)) };
  }, { a, b, maxLag, part });

  check('WebMCP tools registered', await page.waitForFunction(() => window.__mc.tools.size > 20, null, { timeout: 10000 }).then(() => true, () => false));

  // ---- set up: every starter clip on the timeline; track T (a synth) centred, with a stereo reverb after it.
  const T = await ev(() => {
    const s = window.__wubl;
    s.usePreset('MIX');
    s.project.tracks.forEach((t, i) => { if (!t.group && t.slots[0]) s.placeClip(i, 0, 0, 4 * 3840); });
    const i = s.project.tracks.findIndex((t) => !t.group && t.instrument && t.instrument.kind !== 'drums' && t.slots[0]);
    s.editTrack(i, (t) => ({ ...t, pan: 0, volume: -6, sends: undefined }));
    s.addModuleAt('fx-reverb', { track: i, slot: s.project.tracks[i].effects.length + 1 });
    s.track = i;
    return i;
  });
  const T_NAME = await ev((i) => window.__wubl.project.tracks[i].name, T);
  await streaming('fx-reverb');
  const verb = await ev((i) => { const t = window.__wubl.project.tracks[i]; return { id: t.effects.at(-1).id, slot: t.effects.length }; }, T);
  // The source alone (reverb bypassed) is it mono?
  await ev((id) => window.__wubl.toggleBypass(id), verb.id); await settle();
  const dry = await render([T]); await keep('dry');
  await ev((id) => window.__wubl.toggleBypass(id), verb.id); await settle();
  const wide = await render([T]); await keep('wet');
  check(`track ${T + 1} (${T_NAME}) sounds, and the reverb makes it stereo`, wide.rms > 0.001 && wide.sideRms > 1e-4, `rms ${wide.rms.toFixed(4)}, side ${wide.sideRms.toFixed(5)}; dry side ${dry.sideRms.toExponential(2)}`);

  // ---- strip HP / LP / W, by dragging the fields on the MIX strip.
  const drag = async (sel, dy) => {
    const b = await page.locator(sel).boundingBox();
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    await page.mouse.move(x, y); await page.mouse.down();
    for (let k = 1; k <= 10; k++) await page.mouse.move(x, y + (dy * k) / 10);
    await page.mouse.up();
  };
  await page.locator(`[data-tone="hpf:${T}"]`).scrollIntoViewIfNeeded();
  await drag(`[data-tone="hpf:${T}"]`, -90);
  await drag(`[data-tone="lpf:${T}"]`, 50);
  await drag(`[data-tone="width:${T}"]`, 200);
  const st = await ev((i) => { const t = window.__wubl.project.tracks[i]; return { hpf: t.hpf, lpf: t.lpf, width: t.width }; }, T);
  check('HP, LP and W set by dragging the strip fields', st.hpf > 100 && st.hpf < 1000 && st.lpf > 3000 && st.lpf < 12000 && st.width === 0, JSON.stringify(st));
  const labels = await page.locator(`[data-tone-strip="${T}"]`).innerText();
  check('the strip shows them', /HP\s*\d/.test(labels) && /LP\s*[\d.]+k/.test(labels) && /W\s*0%/.test(labels), labels.replace(/\s+/g, ' '));
  const mono = await render([T]); await keep('mono');
  check('width 0 renders L == R', mono.maxSide === 0 && mono.rms > 0.0005, `max |L−R| ${mono.maxSide}, rms ${mono.rms.toFixed(4)}`);
  check('the high- and low-pass take energy out', mono.rms < wide.rms, `${wide.rms.toFixed(4)} → ${mono.rms.toFixed(4)}`);
  if (shots) {
    await page.locator(`[data-strip="${T}"]`).hover();
    await page.locator('div.mix').screenshot({ path: join(out, 'strip-filters.png') });
  }
  await page.locator(`[data-tone="width:${T}"]`).dblclick();
  check('double-click W resets it to 100%', await ev((i) => window.__wubl.project.tracks[i].width === undefined, T));

  // ---- slot MIX and MID on the reverb's chain card.
  await ev((slot) => { const s = window.__wubl; s.selectModule(slot); s.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: true, view: 'chain' } })); }, verb.slot);
  await page.locator(`[data-card-ms="${verb.id}:mid"]`).click();
  await drag(`[data-card-mix="${verb.id}"]`, 100);
  const shape = await ev((i) => { const e = window.__wubl.project.tracks[i].effects.at(-1); return { mix: e.mix, ms: e.ms }; }, T);
  check('MID and MIX set on the chain card', shape.ms === 'mid' && shape.mix > 0.3 && shape.mix < 0.7, JSON.stringify(shape));
  const mixText = await page.locator(`[data-card-blend="${verb.id}"]`).innerText();
  check('the card shows them', /MIX\s*\d+%/.test(mixText) && (await page.locator(`[data-card-ms="${verb.id}:mid"]`).getAttribute('aria-pressed')) === 'true', mixText.replace(/\s+/g, ' '));
  const mixBtn = await page.locator(`[data-strip="${T}"] .mod .shape`).last().innerText().catch(() => '');
  check('the MIX strip marks the slot', /M\s*\d+%/.test(mixBtn), mixBtn);
  if (shots) {
    await page.waitForTimeout(200);
    await page.locator(`[data-card-blend="${verb.id}"]`).evaluate((el) => el.closest('.card').scrollIntoView());
    await page.locator('section.chain').screenshot({ path: join(out, 'slot-mix-ms.png') });
  }
  // Measured below: with the reverb on the mid only, the side passes untouched (width is back at 100%).
  await render([T]); await keep('mid');
  // Mix 0 is the dry signal: the same render as the reverb bypassed (through the same strip filters).
  await ev(({ id }) => window.__wubl.setSlot(id, { mix: 0, ms: null }), verb); await settle();
  await render([T]); await keep('mix0');
  await ev((id) => window.__wubl.toggleBypass(id), verb.id); await settle();
  await render([T]); await keep('bypassed');
  await ev((id) => window.__wubl.toggleBypass(id), verb.id); await settle();
  const m0 = await compare('bypassed', 'mix0');
  check('mix 0% renders the dry signal', m0.residualDb < -60, `residual ${m0.residualDb.toFixed(1)} dB`);
  const ms = await compare('bypassed', 'mid', 0, 'side');
  const mm = await compare('bypassed', 'mid', 0);
  check('MID mode leaves the side as it was and changes the mid', ms.residualDb < -60 && mm.residualDb > -40, `side residual ${ms.residualDb.toFixed(1)} dB, whole ${mm.residualDb.toFixed(1)} dB`);
  await ev(({ id }) => window.__wubl.setSlot(id, { mix: 0.5 }), verb);

  // ---- agent tools for the same (WebMCP).
  const tr = await tool('set_track', { track: 'A', hpf_hz: 250, width: 1.4 });
  check('agent set_track tones a return', tr.track === 'A' && tr.hpf_hz === 250 && tr.width === 1.4, JSON.stringify(tr));
  const bl = await tool('module', { action: 'blend', track: T + 1, chain: verb.slot, mode: 'side', mix: 0.75 });
  check('agent module blend', bl.ok && bl.mode === 'side' && bl.mix === 0.75, JSON.stringify(bl));
  const ses = await tool('get_session', {});
  const ts = ses.tracks[T];
  check('get_session shows strip tone and slot blend', ts.hpf_hz > 100 && ts.effects.at(-1).mode === 'side' && ses.returns[0].hpf_hz === 250, `hpf ${ts.hpf_hz}, mode ${ts.effects.at(-1).mode}`);
  await tool('set_track', { track: 'A', hpf_hz: null, width: null });
  await tool('module', { action: 'blend', track: T + 1, chain: verb.slot, mode: 'mid', mix: 0.5 });

  // ---- latency: a module that declares 96 frames, on another track U.
  const U = await ev((t) => window.__wubl.project.tracks.findIndex((x, i) => i !== t && !x.group && x.instrument && x.slots[0]), T);
  const made = await tool('create_module', { name: 'LAG96', code: LAG96, track: U + 1 });
  check('a module that declares latency loads', made.ok === true, JSON.stringify(made).slice(0, 120));
  await page.waitForTimeout(600);
  const lat = await ev((u) => ({ chain: window.__wubl.chainLatency(u), mix: window.__wubl.studio.mixLatency }), U);
  check('the chain and the mix report its latency', lat.chain === 96 && lat.mix === 96, JSON.stringify(lat));
  const lses = await tool('get_session', {});
  check('get_session shows it', lses.tracks[U].latency_frames === 96 && lses.tracks[U].latency_ms === 2 && lses.mix_latency_frames === 96, `${lses.tracks[U].latency_ms} ms, mix ${lses.mix_latency_ms} ms`);
  const latText = await page.locator(`[data-lat="${U}"]`).innerText().catch(() => '');
  check('the MIX strip shows LAT', /LAT 2\.0 ms/.test(latText), latText);
  if (shots) {
    await ev((u) => { const s = window.__wubl; s.track = u; s.selectModule(s.project.tracks[u].effects.length); }, U);
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(out, 'latency.png') });
  }
  // Compensation: T (no latency of its own) is delayed by the same 96 frames as U, so they stay lined up.
  const lagId = await ev((u) => window.__wubl.project.tracks[u].effects.at(-1).id, U);
  await ev((id) => window.__wubl.toggleBypass(id), lagId); await page.waitForTimeout(400);
  await render([T]); await keep('t0');
  await ev((id) => window.__wubl.toggleBypass(id), lagId); await page.waitForTimeout(400);
  await render([T]); await keep('t96');
  const comp = await compare('t0', 't96', 200);
  check('a strip without latency is delayed to match', comp.lag === 96, `lag ${comp.lag} frames`);

  // ---- freeze T, then FLATTEN TO AUDIO from its track menu.
  await ev((u) => window.__wubl.removeDevice(u, window.__wubl.project.tracks[u].effects.length), U);
  await page.waitForTimeout(400);
  await ev((i) => window.__wubl.editTrack(i, (t) => ({ ...t, width: 0.6 })), T);
  const fz = await ev(async (i) => { const r = await window.__wubl.freeze(i); return { ok: r.ok, frozen: !!window.__wubl.project.tracks[i].frozen }; }, T);
  check('freeze', fz.ok && fz.frozen, JSON.stringify(fz));
  await page.waitForTimeout(800);
  await render([T], 4); await keep('frozen');
  await ev(() => window.__wubl.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: false } })));
  await page.locator(`[data-strip="${T}"] .hd`).click({ button: 'right' });
  const item = page.locator('[data-context-menu] button[role="menuitem"]', { hasText: 'Flatten to audio' });
  check('the track menu offers FLATTEN TO AUDIO next to UNFREEZE', await item.isVisible() && await page.locator('[data-context-menu] button[role="menuitem"]', { hasText: 'Unfreeze' }).isVisible());
  if (shots) await page.screenshot({ path: join(out, 'flatten-menu.png') });
  await item.click();
  const flat = await page.waitForFunction((i) => { const t = window.__wubl.project.tracks[i]; return !t.frozen && t.instrument?.kind === 'sampler' && t.slots[0]?.audio ? { kind: t.instrument.kind, effects: t.effects.length, bars: t.slots[0].lengthTicks / 3840, width: t.width, hpf: t.hpf, regions: window.__wubl.arrangement.lanes[i].map((g) => g.startTick) } : null; }, T, { timeout: 20000 }).then((h) => h.jsonValue(), () => null);
  check('flattened: a sampler, one audio clip, one region from bar 1, strip kept', !!flat && flat.effects === 0 && flat.regions.join() === '0' && flat.width === 0.6 && flat.hpf > 100, JSON.stringify(flat));
  await streaming('sampler', 1);
  await page.waitForTimeout(1500);
  await render([T], 4); await keep('flat');
  const fl = await compare('frozen', 'flat', 64);
  const flatStats = await ev(() => { const x = window.__keep.flat; let e = 0; for (const v of x) e += v * v; return Math.sqrt(e / (x.length >> 1)); });
  check('a render after flatten matches the frozen render', fl.lag === 0 && fl.residualDb < -30 && flatStats > 0.0005, `residual ${fl.residualDb.toFixed(1)} dB, lag ${fl.lag}, rms ${flatStats.toFixed(4)}`);
  await ev((i) => { const s = window.__wubl; s.usePreset('ARRANGE'); s.track = i; }, T);
  await page.waitForTimeout(600);
  if (shots) await page.screenshot({ path: join(out, 'flatten.png') });
  const un = await ev(() => { const s = window.__wubl; s.undo(); return s.project.tracks.some((t) => t.frozen); });
  check('undo brings the frozen track back in one step', un);

  // ---- the minimum viewport still fits the new strip row.
  await page.setViewportSize({ width: 1180, height: 600 });
  await ev(() => window.__wubl.usePreset('MIX'));
  await page.waitForTimeout(500);
  // The MIX preset's editor pane leaves the strips little height at this size (as before this change): the tone
  // row must still be there and usable.
  const toneBox = await page.locator(`[data-tone="hpf:${T}"]`).boundingBox();
  check('at 1180×600 the tone row is still on screen', !!toneBox && toneBox.height >= 14 && toneBox.y + toneBox.height < 600, `HP field ${toneBox?.width.toFixed(0)}×${toneBox?.height.toFixed(0)} px at y ${toneBox?.y.toFixed(0)}`);
  if (shots) await page.screenshot({ path: join(out, 'min-viewport.png') });

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
} finally {
  server.kill();
}
if (failures) { console.log(`${failures} failed`); process.exit(1); }
console.log('mix-tools: all passed');
