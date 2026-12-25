// MVP acceptance, headless (never a visible window). Each check maps to a line
// of docs/00-mvp-and-roadmap.md "Acceptance test". Run after `pnpm build`:
//   node tests/e2e/acceptance.mjs [--skip-network] [--flow]
import { previewPort as PORT, startPreview } from '../../apps/studio/test/preview.mjs';
import { readFileSync } from 'node:fs';
import { nip19 } from 'nostr-tools';
import { chromium } from 'playwright';

const URL_ = `http://127.0.0.1:${PORT}/?starter`; // the starter groove (the demo song is checked in demo.mjs)
const skipNetwork = process.argv.includes('--skip-network');
const binding = process.argv.includes('--flow') ? 'flow' : 'napplet';
let failures = 0;
const results = [];
const check = (name, ok, detail = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`;
  console.log(line); results.push(line);
  if (!ok) failures++;
};

const server = await startPreview();

/** Pull an Int16 WAV (after the 44-byte header) out of the page as a plain array of samples. */
async function exportScene(page, mode = 'scene') {
  return page.evaluate(async (m) => {
    const blob = await window.__wubl.exportScenes(m);
    const u8 = new Uint8Array(await blob.arrayBuffer());
    let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
    return btoa(s);
  }, mode).then((b64) => Buffer.from(b64, 'base64'));
}
const samples = (wav) => new Int16Array(wav.buffer.slice(wav.byteOffset + 44, wav.byteOffset + wav.byteLength));

async function waitDevices(page, n, ms = 25000) {
  return page.waitForFunction((k) => {
    const s = window.__wubl;
    return s && s.devices.length >= k && s.devices.every((d) => d.status === 'streaming');
  }, n, { timeout: ms }).then(() => true).catch(() => false);
}

// Sample existing counters on the edit calls. Leave the audio callbacks alone.
function editDuringPlayback(v) {
  const s = window.__wubl;
  const { start, observations } = window.__playback;
  const last = observations.at(-1);
  const xruns = s.xruns - window.__x0;
  if (v % 5 === 0 || last?.xruns !== xruns || last?.horizon !== s.horizon) {
    const report = s.performance;
    observations.push({
      ms: Math.round(performance.now() - start), view: s.layout.centre.view, track: s.track,
      xruns, horizon: s.horizon, replyP99: report?.replyP99, marginP5: report?.marginP5, fps: report?.fps,
    });
  }
  s.track = v % 8;
  s.setParam(`poly-${v % 8}`, 'cutoff', 400 + ((v * 97) % 4000));
}

try {
  // ---------------------------------------------------------------- 1. real start-up: no autoplay flag, a real click
  {
    const browser = await chromium.launch({ headless: true, args: ['--headless=new'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(URL_);
    await page.evaluate(() => indexedDB.deleteDatabase('wubl'));
    await page.reload();
    await page.waitForTimeout(800);
    const before = await page.evaluate(() => window.__wubl.studio.ctx.state);
    await page.getByRole('button', { name: /click or press any key/ }).click();
    const devicesOk = await waitDevices(page, 7);
    await page.keyboard.press('Shift+Enter');
    await page.waitForTimeout(3000);
    const st = await page.evaluate(() => ({ ctx: window.__wubl.studio.ctx.state, peak: Math.max(...window.__wubl.meters.master), playing: window.__wubl.playing }));
    check('1 start-up with a real gesture (no autoplay flag)', before !== 'running' && st.ctx === 'running' && devicesOk && st.playing && st.peak > 0.01, `ctx ${before}→${st.ctx}, devices ${devicesOk}, peak ${st.peak.toFixed(3)}`);
    await browser.close();
  }

  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL_);
  await page.evaluate(() => indexedDB.deleteDatabase('wubl'));
  await page.reload();
  await waitDevices(page, 7);

  // ---------------------------------------------------------------- 10. timeline export = the same song played from GROOVE
  {
    // The demo's scene sequence placed on the timeline, scene by scene, for the bars the scene export gives each.
    const seq = await page.evaluate(() => {
      const s = window.__wubl;
      const rows = [...Array(8).keys()].filter((r) => s.project.tracks.some((t) => t.slots[r]));
      let at = 0;
      for (const r of rows) { const bars = s.sceneBars(r) * 2; s.placeScene(r, at, bars); at += bars * 3840; }
      return { rows: rows.length, end: at, markers: s.arrangement.markers.length, hasTimeline: s.hasTimeline };
    });
    const scenes = await exportScene(page, 'scenes');
    const timeline = await exportScene(page, 'song'); // has regions now: renders the timeline
    const a = samples(scenes);
    const b = samples(timeline);
    let peak = 0; for (let i = 0; i < b.length; i++) peak = Math.max(peak, Math.abs(b[i]));
    let first = -1; let diff = 0;
    for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) { diff++; if (first < 0) first = i; }
    const bpm = await page.evaluate(() => window.__wubl.project.bpm);
    const where = first < 0 ? '' : `, ${diff} differ from ${(first / 2 / 48000).toFixed(4)} s (bar ${(first / 2 / 48000 / (240 / bpm) + 1).toFixed(3)})`;
    check('10 timeline export is byte-identical to the scene sequence it was built from', seq.hasTimeline && scenes.equals(timeline) && peak > 300,
      `${seq.rows} scenes → ${seq.markers} markers, ${a.length} vs ${b.length} samples, peak ${peak}${where}`);
    const again = await exportScene(page, 'timeline');
    check('10 timeline export is deterministic', again.equals(timeline), `${again.length} bytes`);
    await page.evaluate(() => window.__wubl.edit((p) => { const { arrangement, ...rest } = p; return rest; }));
  }

  // ---------------------------------------------------------------- 4. timing through the product: exact beat spacing in an export
  {
    await page.evaluate(async () => {
      const s = window.__wubl;
      const { emptyProject } = { emptyProject: null };
      s.studio.scheduler.stop();
      s.edit((p) => ({
        ...p, bpm: 120, swing: 0,
        tracks: p.tracks.map((t, i) => i === 0
          ? { ...t, instrument: { id: 'kick-test', kind: 'drums', params: {} }, effects: [], volume: 0, pan: 0, mute: false, solo: false,
              slots: t.slots.map((_, j) => j === 0 ? { id: 'k', name: 'K', lengthTicks: 3840, notes: [0, 960, 1920, 2880].map((tick) => ({ tick, dur: 240, pitch: 36, vel: 1 })) } : null) }
          : { ...t, instrument: null, effects: [], slots: t.slots.map(() => null) }),
      }), { devices: true });
      s.studio.scheduler.setBpm(120);
      s.scene = 0;
    });
    await page.waitForFunction(() => window.__wubl.devices.length === 1 && window.__wubl.devices[0].status === 'streaming' && window.__wubl.devices[0].hello, null, { timeout: 15000 });
    // Shortest kick so each onset starts from silence.
    await page.evaluate(() => {
      const s = window.__wubl; const h = s.devices[0].hello;
      const decay = h.params.find((p) => p.id === 'kick_decay');
      if (decay) s.setParam('kick-test', 'kick_decay', decay.min);
    });
    const x = samples(await exportScene(page, 'scene'));
    const L = []; for (let i = 0; i < x.length; i += 2) L.push(Math.abs(x[i]));
    const onsets = []; let quiet = 0;
    for (let i = 0; i < L.length; i++) {
      if (L[i] > 200) { if (quiet >= 2400) onsets.push(i); quiet = 0; } else quiet++;
    }
    const gaps = onsets.slice(1).map((o, i) => o - onsets[i]);
    const beat = 24000; // 120 bpm at 48 kHz
    const exact = gaps.length >= 12 && gaps.every((g) => g === beat);
    check('4 sequenced onsets are sample-exact through the whole product', exact, `${onsets.length} onsets, gaps ${[...new Set(gaps)].join('/')} (want ${beat})`);

    // ---------------------------------------------------------------- 7. same song, same bytes
    const a = await exportScene(page, 'scene');
    const b = await exportScene(page, 'scene');
    check('7 export twice → identical bytes', a.length === b.length && a.equals(b), `${a.length} vs ${b.length} bytes`);
  }

  // ---------------------------------------------------------------- 2/6/9. acceptance load: 8 × (poly + delay + reverb) while the UI is used
  {
    await page.evaluate(protocol => {
      const s = window.__wubl;
      s.studio.scheduler.stop();
      // Keep old, unpinned projects on their native binding. The companion
      // journey selects standalone processors for the same score and edits.
      const device = (id, kind) => ({
        id, kind, params: {}, ...(protocol === 'flow' ? { pin: s.builtinPin(kind, 'iframe') } : {}),
      });
      s.edit((p) => ({
        ...p, bpm: 124,
        tracks: p.tracks.map((t, i) => ({
          ...t, name: `P${i + 1}`, volume: -16, mute: false, solo: false,
          instrument: device(`poly-${i}`, 'poly'),
          effects: [device(`dly-${i}`, 'fx-delay'), device(`rev-${i}`, 'fx-reverb')],
          slots: t.slots.map((_, j) => j === 0 ? { id: `c${i}`, name: 'CH', lengthTicks: 3840 * 2, notes: [0, 1920, 3840, 5760].flatMap((tick, k) => [0, 3, 7].map((iv) => ({ tick, dur: 1700, pitch: 48 + i + iv + (k % 2) * 5, vel: 0.7 }))) } : null),
        })),
      }), { devices: true });
    }, binding);
    const ok24 = await waitDevices(page, 24, 40000);
    await page.evaluate(() => {
      window.__long = [];
      new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push(e.duration); }).observe({ type: 'longtask', buffered: false });
      window.__x0 = window.__wubl.xruns;
      window.__playback = { start: performance.now(), observations: [] };
      window.__wubl.launchScene(0);
    });
    const views = ['1', '2', '3', '4'];
    for (let sec = 0; sec < 30; sec++) {
      await page.keyboard.press(views[sec % 4]);
      for (let k = 0; k < 5; k++) {
        await page.evaluate(editDuringPlayback, sec * 5 + k);
        await page.waitForTimeout(200);
      }
    }
    const load = await page.evaluate(() => ({
      xruns: window.__wubl.xruns - window.__x0, horizon: window.__wubl.horizon, live: window.__wubl.liveMs, flow: window.__wubl.flowPerSec,
      long: window.__long.length, longMax: Math.round(Math.max(0, ...window.__long)), stopped: window.__wubl.devices.filter((d) => d.status === 'stopped').length,
      peak: Math.max(...window.__wubl.meters.master),
      protocols: [...window.__wubl.studio.devices.values()].map(({ handle }) => handle.protocol),
    }));
    check('all 24 mounted bindings use ' + binding, load.protocols.length === 24 && load.protocols.every(p => p === binding));
    check('2/6/9 24 devices (8 × poly→delay→reverb) stream', ok24 && load.stopped === 0, `${load.stopped} stopped`);
    check('9 30 s under UI use: underruns', load.xruns <= 3, `xruns ${load.xruns}, horizon ${load.horizon} ms, live ${load.live} ms, ${binding} messages ${load.flow}/s`);
    check('9 main-thread long tasks (>50 ms) during playback', load.long <= 2, `${load.long} long tasks, max ${load.longMax} ms`);
    if (load.xruns > 0) {
      const evidence = await page.evaluate(() => ({
        samples: window.__playback.observations,
        recent: window.__wubl.studio.xrunReport(),
      }));
      console.log('Playback timing', JSON.stringify(evidence));
    }
    await page.keyboard.press(' ');
  }

  // ---------------------------------------------------------------- 8. save and load
  {
    await page.keyboard.press('1');
    await page.evaluate(() => {
      const s = window.__wubl;
      s.track = 0; s.scene = 1;
      s.setClip(0, 1, { id: 'persist', name: 'KEEP', lengthTicks: 3840, notes: [{ tick: 0, dur: 240, pitch: 60, vel: 0.9 }, { tick: 960, dur: 240, pitch: 63, vel: 0.9 }] });
      s.setParam('poly-0', 'cutoff', 777);
    });
    await page.waitForTimeout(1200); // autosave debounce
    await page.reload();
    await waitDevices(page, 24, 40000);
    const kept = await page.evaluate(() => {
      const t = window.__wubl.project.tracks[0];
      return { notes: t.slots[1]?.notes.length ?? 0, name: t.slots[1]?.name, cutoff: t.instrument?.params.cutoff };
    });
    check('8 autosave survives a reload (clip + param)', kept.notes === 2 && kept.name === 'KEEP' && kept.cutoff === 777, JSON.stringify(kept));

    const [dl] = await Promise.all([page.waitForEvent('download'), (async () => { await page.getByRole('button', { name: /^FILE/ }).click(); await page.getByRole('menuitem', { name: /^Export/ }).hover(); await page.getByRole('menuitem', { name: /^Song file \(\.wubl\)\s*⌘⇧S/ }).click(); })()]);
    const file = await dl.path();
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    await page.getByRole('button', { name: /^FILE/ }).click();
    await page.getByRole('menuitem', { name: /^New project/ }).click();
    await page.waitForTimeout(500);
    await page.locator('input[type=file]:not([data-import-sample])').setInputFiles(file);
    await page.waitForTimeout(1500);
    const reopened = await page.evaluate(() => window.__wubl.project.tracks[0].slots[1]?.name ?? null);
    check('8 project file round-trips through SAVE → OPEN', saved.format === 'wubl.project/1' && reopened === 'KEEP', `format ${saved.format}, reopened ${reopened}`);
  }

  // ---------------------------------------------------------------- 1. load by napplet address (kehto-verified)
  if (!skipNetwork) {
    const addr = await findPublishedNapplet();
    if (!addr) check('1 resolve a published napplet by address', false, 'no napplet found on public relays');
    else {
      await page.evaluate(() => { window.__wubl.track = 7; });
      // LOAD: the module is checked in quarantine; a napplet that is not a wubl module is refused and never touches a track.
      const ok = await page.evaluate((a) => window.__wubl.loadAddress(a), addr.naddr);
      const res = await page.evaluate((a) => ({ load: window.__wubl.load, onTrack: window.__wubl.project.tracks.some((t) => [t.instrument, ...t.effects].some((d) => d?.kind === a)), frames: window.__wubl.devices.filter((d) => d.kind === a).length }), addr.naddr);
      check('1 resolve + verify a published napplet by address', !!res.load && res.load.phase !== 'checking' && !/could not fetch/.test(res.load.sub), `“${addr.title}”: ${res.load?.msg} · ${res.load?.sub}`);
      check('1 a napplet that is not a wubl module is refused: "not a wubl module", nothing on a track', ok || (res.load?.phase === 'fail' && /wubl module/.test(res.load.msg) && !res.onTrack && res.frames === 0), JSON.stringify(res));
    }
  }
  check('no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  await server.close();
}
process.exit(failures ? 1 : 0);

async function findPublishedNapplet() {
  const relays = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net'];
  const found = [];
  await Promise.all(relays.map((url) => new Promise((resolve) => {
    let ws; try { ws = new WebSocket(url); } catch { resolve(); return; }
    const t = setTimeout(() => { try { ws.close(); } catch {} resolve(); }, 6000);
    ws.onopen = () => ws.send(JSON.stringify(['REQ', 'f', { kinds: [35129], limit: 10 }]));
    ws.onmessage = (m) => { const msg = JSON.parse(m.data); if (msg[0] === 'EVENT') found.push({ ev: msg[2], url }); if (msg[0] === 'EOSE') { clearTimeout(t); ws.close(); resolve(); } };
    ws.onerror = () => { clearTimeout(t); resolve(); };
  })));
  const pick = found.find((f) => f.ev.tags.some((x) => x[0] === 'server')) ?? found[0];
  if (!pick) return null;
  const d = pick.ev.tags.find((x) => x[0] === 'd')?.[1] ?? '';
  return { title: pick.ev.tags.find((x) => x[0] === 'title')?.[1] ?? d, naddr: nip19.naddrEncode({ kind: 35129, pubkey: pick.ev.pubkey, identifier: d, relays: [pick.url] }) };
}
