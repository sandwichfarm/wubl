// Audio workflows end to end in the built studio (issue #25), headless (never a visible window):
// import a sample through the store, the file picker and a file drop; the sampler gets added and
// receives the sample; the track renders non-silent; slice by grid into STEPS rows; warp to the song
// tempo; bounce a synth track into an audio clip; record a take from Chromium's fake microphone;
// and every agent audio tool through a stub WebMCP, the same path tests/e2e/agent.mjs uses.
//
//   node tests/e2e/audio.mjs      (expects apps/studio/dist to be built; WUBL_PORT overrides 4341)
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = process.env.WUBL_PORT ?? '4341';
const BASE = `http://127.0.0.1:${PORT}`;
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'exec', 'vite', 'preview', '--host', '127.0.0.1', '--port', PORT, '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };

/** 16-bit mono WAV: `hits` decaying 220 Hz hits spread over `seconds`. */
function wav(seconds = 2, rate = 44100, hits = 4) {
  const n = Math.round(seconds * rate), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  const every = Math.floor(n / hits);
  for (let i = 0; i < n; i++) { const t = (i % every) / rate; b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 220 * i / rate) * Math.exp(-t * 18) * 20000), 44 + i * 2); }
  return b;
}

try {
  for (let i = 0; i < 300; i++) { try { if ((await fetch(`${BASE}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({
    headless: true,
    args: ['--headless=new', '--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await context.grantPermissions(['microphone'], { origin: BASE });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  // A stub WebMCP, installed before the page loads (as in agent.mjs).
  await page.addInitScript(() => { const tools = new Map(); window.__mc = { tools }; document.modelContext = { registerTool(t) { tools.set(t.name, t); return Promise.resolve(); } }; });
  await page.route('https://samples.wubl.test/**', (r) => r.fulfill({ status: 200, headers: { 'content-type': 'audio/wav', 'access-control-allow-origin': '*' }, body: wav(1, 48000, 2) }));

  await page.goto(`${BASE}/?starter`);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); indexedDB.deleteDatabase('wubl-samples'); indexedDB.deleteDatabase('wubl-modules'); localStorage.clear(); });
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 30000 });
  const ev = (fn, arg) => page.evaluate(fn, arg);

  // Helpers in the page: the peak of a track's render, of a stored sample, and whether a sampler got a sample.
  await ev(() => {
    const s = window.__wubl;
    window.__t = {
      async trackPeak(track, row) {
        const c = s.project.tracks[track].slots[row];
        const bars = Math.max(1, Math.ceil(c.lengthTicks / 3840));
        const r = await s.studio.renderBuffers([{ row, bars }], 0, [{ only: new Set([track]), tap: 'post-fx' }]);
        let p = 0; for (const x of r.pcm[0]) p = Math.max(p, Math.abs(x));
        return p;
      },
      async samplePeak(id) {
        const db = await new Promise((res, rej) => { const r = indexedDB.open('wubl-samples'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
        const rec = await new Promise((res) => { const r = db.transaction('bytes').objectStore('bytes').get(id); r.onsuccess = () => res(r.result); });
        db.close();
        let p = 0; for (const x of rec?.pcm ?? []) p = Math.max(p, Math.abs(x));
        return p;
      },
      received(track, id) {
        return [...s.studio.devices.values()].some((d) => d.info.kind === 'sampler' && d.info.track === track && d.sent.has(id));
      },
    };
  });
  const tracks = await ev(() => window.__wubl.project.tracks.map((t, i) => ({ i, kind: t.instrument?.kind ?? null, clips: t.slots.filter(Boolean).length })));
  const empty = tracks.filter((t) => !t.kind && t.clips === 0).map((t) => t.i);
  check('starter has an empty track for audio', empty.length >= 1, JSON.stringify(tracks));
  const E = empty[0];

  // 1 · Import through the store API: 4 decaying hits over 2 s, 44.1 kHz → 48 kHz.
  const imp = await ev(async ([E, b64]) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
    const r = await window.__wubl.importSampleBytes(bytes, 'hits.wav', { track: E, slot: 0 });
    const t = window.__wubl.project.tracks[r.track];
    return { r, inst: t.instrument?.kind, audio: t.slots[0]?.audio ?? null, notes: t.slots[0]?.notes.length };
  }, [E, wav().toString('base64')]);
  check('store import places an audio clip', imp.r.ok && imp.r.track === E && imp.audio?.sample === imp.r.sample, JSON.stringify(imp.r).slice(0, 160));
  check('sampler added to the empty track', imp.inst === 'sampler' && imp.r.sampler === 'add', `${imp.inst} ${imp.r.sampler}`);
  check('clip holds 2 s of audio at 48 kHz', Math.abs((imp.audio?.frames ?? 0) - 96000) < 10, `${imp.audio?.frames} frames`);
  await page.waitForFunction((E) => window.__wubl.devices.some((d) => d.kind === 'sampler' && d.track === E && d.status === 'streaming'), E, { timeout: 15000 }).catch(() => {});
  await page.waitForFunction(([E, id]) => window.__t.received(E, id), [E, imp.r.sample], { timeout: 10000 }).catch(() => {});
  check('the sampler received the sample', await ev(([E, id]) => window.__t.received(E, id), [E, imp.r.sample]));
  const peak1 = await ev((E) => window.__t.trackPeak(E, 0), E);
  check('the audio track renders non-silent', peak1 > 0.05, `peak ${peak1.toFixed(3)}`);
  const listed = await ev(() => ({ names: window.__wubl.samples.map((x) => x.name), usage: window.__wubl.sampleUsage }));
  check('sample listed with usage', listed.names.includes('hits.wav') && listed.usage.used > 0 && listed.usage.budget === 256 * 1024 * 1024, JSON.stringify(listed).slice(0, 160));

  // 2 · Import through the file picker, then a desktop file drop on a cell.
  await ev((E) => window.__wubl.select({ track: E, scene: 1 }), E);
  await page.setInputFiles('input[data-import-sample]', { name: 'picked.wav', mimeType: 'audio/wav', buffer: wav(1, 44100, 2) });
  await page.waitForFunction((E) => window.__wubl.project.tracks[E].slots[1]?.audio, E, { timeout: 15000 }).catch(() => {});
  check('file picker import → audio clip in the selected cell', await ev((E) => !!window.__wubl.project.tracks[E].slots[1]?.audio, E));
  check('AUTO bottom view switches to WAVE', (await ev(() => window.__wubl.bottomView)) === 'wave' && (await page.locator('[data-wave]').count()) === 1);
  await ev(async ([E, b64]) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer(); dt.items.add(new File([bytes], 'dropped.wav', { type: 'audio/wav' }));
    const el = document.querySelector(`[data-drop-cell="${E}:2"]`);
    const r = el.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    el.dispatchEvent(new DragEvent('dragenter', o)); el.dispatchEvent(new DragEvent('dragover', o)); el.dispatchEvent(new DragEvent('drop', o));
  }, [E, wav(1, 48000, 4).toString('base64')]);
  await page.waitForFunction((E) => window.__wubl.project.tracks[E].slots[2]?.audio, E, { timeout: 15000 }).catch(() => {});
  check('file drop on a cell → audio clip there', await ev((E) => window.__wubl.project.tracks[E].slots[2]?.name.toLowerCase() === 'dropped', E), await ev((E) => window.__wubl.project.tracks[E].slots[2]?.name ?? 'none', E));

  // 3 · Slice by grid into 4 → notes 36..39 and four SLICE rows in STEPS.
  const sl = await ev(async (E) => { const r = await window.__wubl.sliceClip(E, 0, 4); const c = window.__wubl.project.tracks[E].slots[0]; return { r, pitches: [...new Set(c.notes.map((n) => n.pitch))].sort(), slices: c.audio.slices?.length }; }, E);
  check('slice by 4 → 4 slices on notes 36..39', sl.r.ok && sl.slices === 4 && sl.pitches.join() === '36,37,38,39', JSON.stringify(sl));
  await ev((E) => { const s = window.__wubl; s.select({ track: E, scene: 0 }); s.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: true, view: 'steps' } })); }, E);
  await page.waitForSelector('.steps[data-steps-slices="4"]', { timeout: 5000 }).catch(() => {});
  const rows = await page.locator('.steps[data-steps-slices="4"]').innerText().catch(() => '');
  check('STEPS shows SLICE 1..4 rows', [1, 2, 3, 4].every((n) => rows.includes(`SLICE ${n} · ${35 + n}`)), rows.replace(/\s+/g, ' ').slice(0, 120));
  const peakSliced = await ev((E) => window.__t.trackPeak(E, 0), E);
  check('the sliced clip renders non-silent', peakSliced > 0.05, `peak ${peakSliced.toFixed(3)}`);

  // 4 · Warp: source at 120, song at 100 → a stretched copy for 100, still non-silent.
  const warp = await ev(async (E) => {
    const s = window.__wubl;
    s.setAudio(E, 0, { bpm: 120 });
    s.setBpm(100);
    const r = await s.stretchClip(E, 0);
    const a = s.project.tracks[E].slots[0].audio;
    return { r, a, bpm: s.project.bpm, status: s.stretchStatus(s.project.tracks[E].slots[0]) };
  }, E);
  check('warp on → stretched for the project bpm', warp.r.ok && warp.a.warp && warp.a.stretched?.bpm === 100 && warp.a.stretched.sample !== warp.a.sample && warp.status === 'ready', JSON.stringify({ r: warp.r, st: warp.a.stretched, status: warp.status }).slice(0, 220));
  await page.waitForFunction(([E, id]) => window.__t.received(E, id), [E, warp.a.stretched?.sample], { timeout: 10000 }).catch(() => {});
  const peakWarp = await ev((E) => window.__t.trackPeak(E, 0), E);
  check('the warped clip renders non-silent', peakWarp > 0.05, `peak ${peakWarp.toFixed(3)}`);
  const exp = await ev(async () => { const b = await window.__wubl.exportScenes('scene'); return b ? b.size : 0; });
  check('export of the scene still works', exp > 44, `${exp} bytes`);

  // 5 · Bounce a synth track into an empty slot on the audio track.
  const synth = await ev(() => {
    const s = window.__wubl, row = 0;
    const i = s.project.tracks.findIndex((t) => t.instrument && t.instrument.kind !== 'drums' && t.instrument.kind !== 'sampler' && t.slots[row]?.notes.length);
    return { i, kind: s.project.tracks[i]?.instrument?.kind };
  });
  const b = await ev(async ([T, E]) => window.__wubl.bounce({ what: 'clip', track: T, slot: 0, tap: 'post-fx', into: { track: E, slot: 3 } }), [synth.i, E]);
  check(`bounce ${synth.kind} → audio clip in slot 4`, b.ok && b.track === E && b.slot === 3 && b.seconds > 0, JSON.stringify(b).slice(0, 200));
  const bp = b.ok ? await ev((id) => window.__t.samplePeak(id), b.sample) : 0;
  check('the bounce is non-silent', bp > 0.01, `peak ${bp.toFixed(3)}`);
  check('bounce clip is audio', await ev((E) => !!window.__wubl.project.tracks[E].slots[3]?.audio, E));

  // 6 · Record a ~1 bar take from the fake microphone.
  const armed = await ev(async (E) => { await window.__wubl.toggleArm(E); return window.__wubl.armed; }, E);
  await page.waitForFunction(() => window.__wubl.live === 'on', null, { timeout: 10000 }).catch(() => {});
  check('arm the track (fake mic on)', armed === E && (await ev(() => window.__wubl.live)) === 'on', `${armed} ${await ev(() => window.__wubl.live)}`);
  const rs = await ev((E) => window.__wubl.recordTake(E, 4), E);
  check('record a take starts', rs.ok && rs.slot === 4, JSON.stringify(rs));
  await page.waitForFunction(() => window.__wubl.take?.phase === 'recording' && window.__wubl.take.seconds >= 2.6, null, { timeout: 15000 }).catch(() => {});
  check('status bar shows the take', /TAKE \d:\d\d/.test(await page.locator('[data-take-status]').innerText().catch(() => '')));
  const take = await ev(async () => { const r = await window.__wubl.stopTake(true); if (window.__wubl.playing) window.__wubl.togglePlay(); return r; });
  const takeClip = await ev((E) => { const c = window.__wubl.project.tracks[E].slots[4]; return c ? { name: c.name, frames: c.audio?.frames, len: c.lengthTicks } : null; }, E);
  check('take → audio clip', take.ok && takeClip?.frames > 48000, JSON.stringify(takeClip));
  const tp = take.ok ? await ev((id) => window.__t.samplePeak(id), take.sample) : 0;
  check('the take holds the fake microphone signal', tp > 0.001, `peak ${tp.toFixed(4)}`);

  // 6b · The RECORD view: input first, the target shown before recording, a 1-bar take that stops by itself, review, discard.
  await ev(() => window.__wubl.openRecord());
  await page.waitForSelector('[data-record-view]');
  check('RECORD view opens with the input live', (await page.getAttribute('[data-record-live]', 'data-record-live')) === 'on');
  const want = await page.getAttribute('[data-record-target]', 'data-record-target');
  check('RECORD shows where the take will land', /^\d+:\d+$/.test(want ?? ''), want);
  await page.click('[data-record-bars="1"]');
  await page.click('[data-record-rec]');
  await page.waitForFunction(() => !!window.__wubl.take, null, { timeout: 10000 }).catch(() => {});
  const tab = await page.getAttribute('[data-view-tab="record"]', 'data-take-chip').catch(() => null);
  check('the RECORD tab shows the take', tab === 'waiting' || tab === 'recording', String(tab));
  await page.waitForFunction(() => !window.__wubl.take && !!window.__wubl.reviewTake, null, { timeout: 20000 }).catch(() => {});
  const rv = await ev((want) => {
    const s = window.__wubl, id = s.reviewTake;
    const [t, r] = want.split(':').map(Number);
    const c = s.project.tracks[t]?.slots[r];
    return { id, landed: c?.id === id, len: c?.lengthTicks, takes: s.takes.length, launched: s.studio.scheduler.trackAt(t, s.frame).slot === r };
  }, want);
  check('a 1-bar take lands where RECORD said, 1 bar long', rv.landed && rv.len === 3840, JSON.stringify(rv));
  check('the take waits for PLAY (no auto-loop) and is listed', !rv.launched && rv.takes >= 1, JSON.stringify(rv));
  check('review shows the take', (await page.getAttribute('[data-record-review]', 'data-record-review')) === rv.id);
  await page.click('[data-record-discard]');
  check('DISCARD removes the clip', await ev((id) => !window.__wubl.project.tracks.some((t) => t.slots.some((c) => c?.id === id)), rv.id));
  if (await ev(() => window.__wubl.playing)) await ev(() => window.__wubl.togglePlay());
  await ev(() => { const s = window.__wubl; if (s.armed !== null) s.toggleArm(s.armed); s.openRecord(); });
  await ev(() => window.__wubl.setLayout((l) => ({ ...l, centre: { view: 'groove' } })));
  await page.waitForTimeout(300);
  check('leaving RECORD releases the microphone (nothing armed)', (await ev(() => window.__wubl.live)) === 'off', await ev(() => window.__wubl.live));
  await ev(() => window.__wubl.toggleArm(window.__wubl.armed));

  // 7 · Every agent audio tool through WebMCP.
  await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
  await page.locator('[data-agent] details.set summary', { hasText: 'CONNECT AN AGENT' }).click();
  await page.locator('[data-webmcp-on]').click();
  await page.waitForFunction(() => window.__mc.tools.size > 0);
  const run = async (name, input) => JSON.parse(await ev(([n, i]) => window.__mc.tools.get(`wubl_${n}`).execute(i), [name, input]));
  const A = empty[1] ?? E; // 0-based track for the agent, 1-based in its inputs
  const ai = await run('sample', { action: 'import', data: wav(2, 44100, 8).toString('base64'), name: 'agent.wav', track: A + 1, slot: 6 });
  check('agent sample.import', ai.ok && ai.slot === 6 && Math.abs(ai.seconds - 2) < 0.01, JSON.stringify(ai).slice(0, 160));
  const at = ai.track ?? A + 1;
  const al = await run('sample', { action: 'list' });
  check('agent sample.list', al.samples?.some((x) => x.name === 'agent.wav' && x.used_by.length === 1) && al.budget_mb === 256, JSON.stringify(al).slice(0, 160));
  const ad = await run('sample', { action: 'delete', sample: 'agent.wav' });
  check('agent sample.delete refused while used', ad.ok === false && /in use/.test(ad.reason ?? ''), ad.reason);
  const ac = await run('clip', { action: 'audio', track: at, slot: 6, start_seconds: 0.25, length_seconds: 1, gain_db: -3 });
  check('agent clip.audio trims', ac.ok && ac.start_seconds === 0.25 && ac.length_seconds === 1, JSON.stringify(ac).slice(0, 160));
  const as = await run('sample', { action: 'slice', track: at, slot: 6, count: 4 });
  check('agent sample.slice', as.ok && as.slices === 4 && as.notes.map((n) => n.pitch).join() === '36,37,38,39', JSON.stringify(as).slice(0, 160));
  const ast = await run('sample', { action: 'stretch', track: at, slot: 6 });
  check('agent sample.stretch', ast.ok && ast.warp && ast.stretch === 'ready', JSON.stringify(ast).slice(0, 160));
  const ab = await run('track', { action: 'bounce', what: 'clip', track: at, slot: 6, into_track: at, into_slot: 7 });
  check('agent track.bounce', ab.ok && ab.slot === 7 && ab.seconds > 0, JSON.stringify(ab).slice(0, 160));
  const aa = await run('record', { action: 'arm', track: at });
  check('agent record.arm', aa.ok && aa.armed === at, JSON.stringify(aa));
  const ars = await run('record', { action: 'start', track: at, slot: 8 });
  check('agent record.start', ars.ok && ars.slot === 8, JSON.stringify(ars));
  await page.waitForFunction(() => window.__wubl.take?.phase === 'recording' && window.__wubl.take.seconds > 2.5, null, { timeout: 15000 }).catch(() => {});
  const arp = await run('record', { action: 'stop', now: true });
  check('agent record.stop → take clip', arp.ok && arp.slot === 8 && arp.length_seconds > 1, JSON.stringify(arp).slice(0, 160));
  await run('transport', { action: 'stop' });
  const adis = await run('record', { action: 'disarm' });
  check('agent record.disarm', adis.ok && (await ev(() => window.__wubl.armed)) === null);
  const au = await run('sample', { action: 'import', url: 'https://samples.wubl.test/thump.wav', track: at, slot: 5 });
  check('agent sample.import by url', au.ok && au.sample_name === 'thump.wav', JSON.stringify(au).slice(0, 160));
  await ev((sl) => window.__wubl.deleteClip(sl[0] - 1, sl[1] - 1), [at, 5]);
  const del = await run('sample', { action: 'delete', sample: 'thump.wav' });
  check('agent sample.delete of an unused sample', del.ok && !(await ev(() => window.__wubl.samples.some((x) => x.name === 'thump.wav'))), JSON.stringify(del));

  const stopped = await ev(() => window.__wubl.devices.filter((d) => d.status === 'stopped').map((d) => `${d.kind}: ${d.error}`));
  check('no module stopped', stopped.length === 0, stopped.join(' | '));
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.kill();
}
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
