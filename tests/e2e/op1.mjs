// Headless run of every OP-1 module in the built studio: each one is placed on
// a track, played, must reach 'streaming' and stay unstopped, and its surface
// is screenshotted. Never opens a visible window.
//
//   node tests/e2e/op1.mjs [--only=cluster,punch] [outDir]   (expects apps/studio/dist to be built)
import { previewOrigin, startPreview } from '../../apps/studio/test/preview.mjs';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const only = args.find((a) => a.startsWith('--only='))?.slice(7).split(',');
const out = resolve(args.find((a) => !a.startsWith('--')) ?? join(root, 'docs/op1/screenshots'));
mkdirSync(out, { recursive: true });

const SYNTHS = ['cluster', 'digital', 'dimension', 'dna', 'drwave', 'dsynth', 'fm', 'phase', 'pulse', 'string', 'voltage'];
const DRUMS = ['dbox'];
const FX = ['amp', 'cwo', 'delay', 'fazer', 'grid', 'mother', 'nitro', 'phone', 'punch', 'spring', 'terminal'];
const want = (id) => !only || only.includes(id);

const server = await startPreview();
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };

try {
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  // Precise V8 instrumentation disables optimized code. Record an extra
  // window on the same live instruments after each timing assertion.
  const deferCoverage = page[Symbol.for('wubl.coverage.deferSample')];
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); if (m.text().includes('[wubl]')) console.log('  console:', m.text()); });
  await page.goto(`${previewOrigin}/?starter`); // the starter groove (the demo song is checked in demo.mjs)
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); localStorage.clear(); });
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 });
  const ev = (fn, arg) => page.evaluate(fn, arg);

  // Track 5 plays a phrase (synths) or a beat across all 12 keys (dbox); effects sit after cluster on it.
  const phrase = (drum) => drum
    ? [0, 4, 7, 10, 2, 4, 6, 4, 0, 9, 7, 4, 1, 11, 8, 3].map((k, i) => ({ tick: i * 240, dur: 120, pitch: 36 + k, vel: i % 4 === 0 ? 1 : 0.75 }))
    : [[48, 55, 60, 64], [45, 52, 60, 64], [41, 48, 57, 60], [43, 50, 59, 62]].flatMap((ch, b) => ch.map((p) => ({ tick: b * 960, dur: 900, pitch: p, vel: 0.8 })))
      .concat([72, 74, 76, 79, 76, 74, 72, 67].map((p, i) => ({ tick: i * 480, dur: 300, pitch: p, vel: 0.9 })));
  const setup = async (kind, drum) => {
    await ev(({ kind, notes }) => {
      const s = window.__wubl;
      if (s.playing) s.togglePlay();
      s.track = 4; s.scene = 1;
      while (s.selectedTrack.effects.length) s.removeDevice(4, 1);
      if (s.selectedTrack.instrument?.kind !== kind) s.addDevice(kind, 4);
      if (!s.selectedTrack.clips?.[1]) s.createClip(4, 1);
      s.setClipNotes(4, 1, () => notes);
    }, { kind, notes: phrase(drum) });
  };
  const show = async (kind, slot) => {
    await page.waitForFunction((k) => window.__wubl.devices.some((d) => d.kind === k && d.status === 'streaming'), `op1-${kind}`, { timeout: 15000 })
      .then(() => check(`${kind} streams`, true), () => check(`${kind} streams`, false));
    await ev((slot) => {
      const s = window.__wubl;
      s.launchScene(1); s.track = 4; s.deviceSlot = slot;
      s.setLayout((l) => ({ ...l, bottom: { open: true, view: 'surface', max: false }, right: { open: true, view: 'params' } }));
    }, slot);
    const profileSurface = await deferCoverage?.();
    await page.waitForTimeout(2200);
    const x0 = await ev(() => window.__wubl.xruns);
    await page.waitForTimeout(1500);
    const st = await ev((k) => ({ status: window.__wubl.devices.find((d) => d.kind === k)?.status, xruns: window.__wubl.xruns, master: window.__wubl.meters.peaks[4] }), `op1-${kind}`);
    check(`${kind} still streaming while playing`, st.status === 'streaming', st.status);
    check(`${kind} makes sound, no underruns while its screen is drawn`, st.master > 0 && st.xruns - x0 <= 1, `track 5 peak ${st.master.toFixed(3)}, xruns +${st.xruns - x0}`);
    if (profileSurface) await profileSurface(1500);
    // The OP-1 screen as the studio draws it, and the module's params beside it.
    // The surface frame sits over the largest on-screen surface slot.
    const box = await page.evaluate(() => {
      const vw = innerWidth; const vh = innerHeight;
      const f = [...document.querySelectorAll('iframe')].map((e) => e.getBoundingClientRect())
        .filter((r) => r.width >= 200 && r.x >= 0 && r.y >= 0 && r.right <= vw && r.bottom <= vh)
        .sort((a, b) => b.width * b.height - a.width * a.height)[0];
      return f ? { x: f.x, y: f.y, width: f.width, height: f.height } : null;
    });
    if (box) await page.screenshot({ path: join(out, `${kind}.png`), clip: { x: box.x - 6, y: box.y - 6, width: box.width + 12, height: box.height + 12 } });
    else check(`${kind} surface frame found`, false);
    if (kind === 'cluster' || kind === 'mother') await page.screenshot({ path: join(out, `${kind}-studio.png`) });
    console.log(`wrote ${kind}.png`);
  };

  for (const kind of [...SYNTHS, ...DRUMS]) {
    if (!want(kind)) continue;
    await setup(`op1-${kind}`, DRUMS.includes(kind));
    await show(kind, 0);
  }
  for (const kind of FX) {
    if (!want(kind)) continue;
    await setup('op1-cluster', false);
    await ev((k) => window.__wubl.addDevice(k, 4), `op1-${kind}`);
    await show(kind, 1);
  }
  // Load: four OP-1 instruments, each with an OP-1 effect, all playing at once with the screen drawn.
  if (!only) {
    await ev((notes) => {
      const s = window.__wubl;
      const rig = [['op1-cluster', 'op1-mother'], ['op1-fm', 'op1-delay'], ['op1-string', 'op1-spring'], ['op1-dsynth', 'op1-nitro']];
      rig.forEach(([ins, fx], i) => {
        const t = 4 + i;
        s.track = t;
        while (s.selectedTrack.effects.length) s.removeDevice(t, 1);
        if (s.selectedTrack.instrument?.kind !== ins) s.addDevice(ins, t);
        s.addDevice(fx, t);
        if (!s.selectedTrack.clips?.[1]) s.createClip(t, 1);
        s.setClipNotes(t, 1, () => notes.map((n) => ({ ...n, pitch: n.pitch - 12 * (i % 2) })));
      });
      s.track = 4; s.deviceSlot = 0;
    }, phrase(false));
    await page.waitForFunction(() => window.__wubl.devices.filter((d) => d.kind.startsWith('op1-')).length >= 8 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 })
      .then(() => check('8 OP-1 modules at once all stream', true), () => check('8 OP-1 modules at once all stream', false));
    const profileRig = await deferCoverage?.();
    await ev(() => window.__wubl.launchScene(1));
    await page.waitForTimeout(1500);
    const x0 = await ev(() => window.__wubl.xruns);
    await page.waitForTimeout(5000);
    const r = await ev(() => ({ xruns: window.__wubl.xruns, peaks: window.__wubl.meters.peaks.slice(4, 8) }));
    check('8 OP-1 modules at once: no underruns over 5 s', r.xruns - x0 <= 1, `xruns +${r.xruns - x0}`);
    check('8 OP-1 modules at once: all four tracks sound', r.peaks.every((p) => p > 0), r.peaks.map((p) => p.toFixed(2)).join(' '));
    if (profileRig) await profileRig(5000);
  }
  const xr = await ev(() => window.__wubl.devices.filter((d) => d.status !== "streaming").map((d) => `${d.kind}#${d.instanceId}:${d.status}:${d.error ?? ""}:t${d.track}s${d.slot}`));
  check('no module stopped', xr.length === 0, xr.join(' '));
  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  await browser.close();
} finally {
  await server.close();
}
process.exitCode = failures ? 1 : 0;
