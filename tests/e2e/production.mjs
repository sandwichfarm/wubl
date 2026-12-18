// Headless check of the production infrastructure in the built studio: more tracks, group tracks with their own
// effects, output routing, more returns, longer chains, strip (volume/pan/send) automation and freeze/unfreeze,
// plus the screenshots for docs/production. Never opens a visible window.
//
//   node tests/e2e/production.mjs            (expects apps/studio/dist to be built; WUBL_PORT overrides 4317)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { RING_TRACKS } from '../../packages/engine/src/mix.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const out = join(root, 'docs/production');
mkdirSync(out, { recursive: true });
const PORT = process.env.WUBL_PORT ?? '4317';
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', ...(process.env.WUBL_PORT ? ['--port', PORT, '--strictPort'] : [])], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const RETURN_C = RING_TRACKS + 2;

try {
  for (let i = 0; i < 200; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${PORT}/?starter`);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); localStorage.clear(); });
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const streaming = (kind, n = 1) => page.waitForFunction(({ kind, n }) => window.__wubl.devices.filter((d) => d.kind === kind && d.status === 'streaming').length >= n, { kind, n }, { timeout: 20000 }).then(() => true, () => false);
  const peaks = (rings, ms = 1800) => ev(async ({ rings, ms }) => {
    const m = Object.fromEntries(rings.map((r) => [r, 0]));
    for (let i = 0; i < ms / 30; i++) { const p = window.__wubl.meters.peaks; for (const r of rings) m[r] = Math.max(m[r], p[r] ?? 0); await new Promise((r) => setTimeout(r, 30)); }
    return m;
  }, { rings, ms });

  // More tracks: four new ones (12 in all), each with a synth and four effects.
  const made = await ev(() => {
    const s = window.__wubl;
    s.usePreset('MIX');
    const first = s.project.tracks.length;
    for (let k = 0; k < 4; k++) s.addTrack({ at: s.project.tracks.length });
    for (let k = 0; k < 4; k++) {
      const t = first + k;
      s.addModuleAt('poly', { track: t, slot: 0 });
      for (const [j, fx] of ['fx-filter', 'fx-tape', 'fx-delay', 'fx-squash'].entries()) s.addModuleAt(fx, { track: t, slot: j + 1 });
    }
    return { tracks: s.project.tracks.length, chain: s.project.tracks[first].effects.map((e) => e.kind) };
  });
  check('tracks grow past eight', made.tracks === 12, String(made.tracks));
  check('a track takes four effects', made.chain.length === 4, made.chain.join());
  check('every module on the new tracks streams', await streaming('fx-squash', 4) && await streaming('poly', 4));

  // Groups: the starter's first two tracks into DRUMS (with an effect of its own), the new synths into SYNTHS.
  const g = await ev(() => {
    const s = window.__wubl;
    const n = s.project.tracks.length;
    const d = s.groupTracks([0, 1], 'DRUMS');
    s.addModuleAt('fx-squash', { track: d, slot: 1 });
    const syn = s.groupTracks([n - 3, n - 2, n - 1, n], 'SYNTHS');
    return { d, syn, tracks: s.project.tracks.map((t) => ({ name: t.name, group: !!t.group, output: t.output ? s.project.tracks.find((x) => x.id === t.output)?.name : null })) };
  });
  check('two groups made', g.tracks.filter((t) => t.group).length === 2, JSON.stringify(g.tracks.filter((t) => t.group)));
  check('tracks go into their groups', g.tracks.filter((t) => t.output === 'DRUMS').length === 2 && g.tracks.filter((t) => t.output === 'SYNTHS').length === 4);

  // Returns: C and D, sends into C from a grouped track and from the SYNTHS group.
  const r = await ev((returnC) => {
    const s = window.__wubl;
    s.addReturn(); s.addReturn();
    s.addModuleAt('fx-reverb', { track: returnC, slot: 1 });
    s.setSend(1, 2, { db: -6 });
    s.setSend(s.project.tracks.findIndex((t) => t.name === 'SYNTHS'), 2, { db: -8 });
    if (!s.playing) s.launchScene(0);
    return s.project.returns.map((b) => b.name);
  }, RETURN_C);
  check('four returns', r.join('') === 'ABCD', r.join());
  await streaming('fx-reverb');
  await page.waitForTimeout(2000);
  const gi = await ev(() => window.__wubl.project.tracks.findIndex((t) => t.name === 'DRUMS'));
  const lv = await peaks([gi, gi + 1, RETURN_C]);
  check('the DRUMS group sounds', lv[gi] > 0.001, lv[gi].toFixed(4));
  check('a grouped track is still metered', lv[gi + 1] > 0.001, lv[gi + 1].toFixed(4));
  check('return C sounds', lv[RETURN_C] > 0.001, lv[RETURN_C].toFixed(4));
  await page.screenshot({ path: join(out, 'production-1-mix.png') });

  // Output routing: move a track out of its group to the master, and back.
  const routed = await ev(() => {
    const s = window.__wubl;
    const i = s.project.tracks.findIndex((t) => t.name === 'DRUMS') + 1;
    const gid = s.project.tracks[i].output;
    s.setOutput(i, null); const a = s.project.tracks[i].output ?? 'master';
    s.setOutput(i, gid); const b = s.project.tracks[i].output === gid;
    return { a, b };
  });
  check('a track moves to the master and back into its group', routed.a === 'master' && routed.b);

  // Strip automation: the DRUMS group's volume from silence up to 0 dB over two bars; export twice.
  const auto = await ev(async () => {
    const s = window.__wubl;
    const syn = s.project.tracks.find((t) => t.name === 'DRUMS');
    s.edit((p) => ({ ...p, arrangement: { ...p.arrangement, automation: [...(p.arrangement?.automation ?? []), { device: `mix:${syn.id}`, param: 'volume', points: [{ tick: 0, value: -70 }, { tick: 2 * 3840, value: 0 }] }] } }));
    const lanes = s.project.tracks.map((t, i) => i);
    for (const i of lanes) if (!s.project.tracks[i].group && s.project.tracks[i].slots[0]) s.placeClip(i, 0, 0, 4 * 3840);
    const render = async () => {
      const blob = await s.studio.exportWav({ endTick: 4 * 3840 }, 0);
      return new Int16Array((await blob.arrayBuffer()).slice(44));
    };
    const a = await render(); const b = await render();
    const half = a.length >> 1;
    const rms = (x, from, to) => { let e = 0; for (let i = from; i < to; i++) e += x[i] * x[i]; return Math.sqrt(e / Math.max(1, to - from)); };
    return { same: a.length > 0 && a.every((v, i) => v === b[i]), first: rms(a, 0, half >> 2), later: rms(a, half, a.length), len: a.length };
  });
  check('export with strip automation is the same bytes twice', auto.same, String(auto.len));
  check('the automated group fades in', auto.first < auto.later, `${auto.first.toFixed(1)} < ${auto.later.toFixed(1)}`);

  // Freeze a synth track: its modules unload, it still sounds, and unfreezing loads them again.
  const fz = await ev(async () => {
    const s = window.__wubl;
    // A track the starter gave a clip (now on the timeline), with a chain.
    const i = s.project.tracks.findIndex((t, k) => !t.group && t.instrument && t.slots[0] && s.arrangement.lanes[k]?.length);
    const ids = [s.project.tracks[i].instrument.id, ...s.project.tracks[i].effects.map((e) => e.id)];
    const before = s.devices.filter((d) => ids.includes(d.instanceId)).length;
    const res = await s.freeze(i);
    await new Promise((r) => setTimeout(r, 800));
    const during = s.devices.filter((d) => ids.includes(d.instanceId)).length;
    return { i, res, before, during, frozen: !!s.project.tracks[i].frozen, n: ids.length };
  });
  check('freeze renders the track', fz.res.ok && fz.frozen, JSON.stringify(fz.res));
  check('a frozen track unloads its modules', fz.before === fz.n && fz.during === 0, `${fz.before} → ${fz.during}`);
  await ev(() => { const s = window.__wubl; if (s.playing) s.togglePlay(); s.studio.scheduler.backToTimeline(); s.seek(0); s.togglePlay(); });
  await page.waitForTimeout(2500);
  const fl = await peaks([fz.i]);
  check('a frozen track still sounds', fl[fz.i] > 0.001, fl[fz.i].toFixed(4));
  await page.screenshot({ path: join(out, 'production-2-frozen.png') });
  const un = await ev(() => { const s = window.__wubl; s.unfreeze(s.project.tracks.findIndex((t) => t.frozen)); return s.project.tracks.some((t) => t.frozen); });
  check('unfreeze', !un);
  check('unfreezing loads the modules again', await page.waitForFunction((i) => { const s = window.__wubl; const t = s.project.tracks[i]; return s.devices.filter((d) => d.instanceId === t.instrument.id && d.status === 'streaming').length === 1; }, fz.i, { timeout: 20000 }).then(() => true, () => false));

  // The timeline with the strip automation lane shown, and the minimum viewport.
  await ev(() => { const s = window.__wubl; s.usePreset('ARRANGE'); });
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(out, 'production-3-timeline.png') });
  await page.setViewportSize({ width: 1180, height: 600 });
  await ev(() => window.__wubl.usePreset('MIX'));
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(out, 'production-4-min-viewport.png') });

  const x = await ev(() => window.__wubl.xruns);
  console.log(`info  xruns over the run: ${x}`);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
} finally {
  server.kill();
}
if (failures) { console.log(`${failures} failed`); process.exit(1); }
console.log('production: all passed');
