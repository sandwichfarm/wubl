// Samples and objectives end to end in the built studio (issue #47), headless (never a visible window):
// synthesised one-shots, tones and a loop are imported through the agent's `sample` tool and measured; search by
// words, filters, licence and similarity; describe; an edited copy; a pitched multisample keymap with velocity
// layers played by a note clip and rendered (then again in the sampler's GRAIN mode); and an `objective` on the
// starter song with two iterations and a decision. Screenshots of the SAMPLES pane, the sampler's GRAIN params and
// the BRIEF pane's OBJECTIVES go to docs/samples/. Every tool runs through a stub WebMCP, as tests/e2e/audio.mjs.
//
//   node tests/e2e/samples.mjs      (expects apps/studio/dist to be built; WUBL_PORT overrides 4343)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = process.env.WUBL_PORT ?? '4343';
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = join(root, 'docs/samples');
const t0 = Date.now();
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'exec', 'vite', 'preview', '--host', '127.0.0.1', '--port', PORT, '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0, checks = 0;
const check = (name, ok, detail = '') => { checks++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };

// ---------------------------------------------------------------- synthesis (48 kHz mono, 16-bit)
const SR = 48000;
/** Deterministic noise. */
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 31 - 1; }; }
function wavOf(x) {
  const n = x.length, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 32000), 44 + i * 2);
  return b.toString('base64');
}
/** Kick: a sine that drops from 2.5× to f in ~15 ms, fast exponential decay. */
function kick(f, seconds = 0.4, gain = 0.9, into = null, at = 0) {
  const x = into ?? new Float32Array(Math.round(seconds * SR));
  let ph = 0;
  for (let i = 0; i < Math.round(seconds * SR) && at + i < x.length; i++) {
    const t = i / SR, fr = f * (1 + 1.5 * Math.exp(-t * 70));
    ph += (2 * Math.PI * fr) / SR;
    x[at + i] += Math.sin(ph) * Math.exp(-t * 18) * gain * Math.min(1, t * 2000);
  }
  return x;
}
/** Hat: white noise differenced twice (a steep high-pass), very short. */
function hat(seconds = 0.09, gain = 0.6, into = null, at = 0, seed = 7) {
  const x = into ?? new Float32Array(Math.round(seconds * SR));
  const r = rng(seed);
  let a = 0, b = 0;
  for (let i = 0; i < Math.round(seconds * SR) && at + i < x.length; i++) {
    const w = r(), d1 = w - a, d2 = d1 - b; a = w; b = d1;
    x[at + i] += d2 * 0.4 * Math.exp((-i / SR) * 55) * gain;
  }
  return x;
}
/** Snare: noise through a 4 kHz low-pole (the wires' rattle) plus a ~200 Hz body. */
function snare(seconds = 0.3, gain = 0.8, into = null, at = 0, seed = 11) {
  const x = into ?? new Float32Array(Math.round(seconds * SR));
  const r = rng(seed);
  let lp = 0;
  const k = 1 - Math.exp((-2 * Math.PI * 4000) / SR);
  for (let i = 0; i < Math.round(seconds * SR) && at + i < x.length; i++) {
    const t = i / SR;
    lp += k * (r() - lp);
    const body = Math.sin(2 * Math.PI * 200 * t) * Math.exp(-t * 28) * 0.4;
    x[at + i] += (lp * Math.exp(-t * 16) + body) * gain * Math.min(1, t * 3000);
  }
  return x;
}
/** Piano-ish tone: 10 harmonics at 1/n, the higher ones decaying faster, 5 ms attack. */
function tone(f, seconds = 1.5, gain = 0.7) {
  const x = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < x.length; i++) {
    const t = i / SR;
    let s = 0;
    for (let h = 1; h <= 10; h++) if (f * h < 16000) s += Math.sin(2 * Math.PI * f * h * t) / h * Math.exp(-t * (1.2 + 0.7 * h));
    x[i] = s * gain * 0.55 * Math.min(1, t / 0.005);
  }
  return x;
}
/** 2-bar drum loop at 120 BPM: kick on 1 and 3 (and the "and" of 4 in bar 2), snare on 2 and 4, hats on eighths. */
function loop() {
  const beat = SR / 2, x = new Float32Array(Math.round(8 * beat));
  for (let b = 0; b < 8; b++) {
    if (b % 2 === 0) kick(55, 0.4, 0.8, x, b * beat);
    if (b % 2 === 1) snare(0.25, 0.7, x, b * beat, 20 + b);
    hat(0.06, 0.45, x, b * beat, 40 + b); hat(0.05, 0.3, x, b * beat + beat / 2, 60 + b);
  }
  kick(55, 0.35, 0.6, x, Math.round(7.5 * beat));
  return x;
}
const DB12 = 10 ** (-12 / 20);
const SAMPLES = [
  ['kick-50.wav', kick(50)], ['kick-60.wav', kick(60)], ['hat.wav', hat()], ['snare.wav', snare()],
  ['keys-A2.wav', tone(110)], ['keys-A3.wav', tone(220)], ['keys-A3-soft.wav', tone(220, 1.5, 0.7 * DB12)], ['keys-A4.wav', tone(440)],
  ['drum-loop-120.wav', loop()],
].map(([name, pcm]) => ({ name, b64: wavOf(pcm) }));
const TONES = ['keys-A2.wav', 'keys-A3.wav', 'keys-A3-soft.wav', 'keys-A4.wav'];

try {
  mkdirSync(SHOTS, { recursive: true });
  for (let i = 0; i < 300; i++) { try { if ((await fetch(`${BASE}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(() => { const tools = new Map(); window.__mc = { tools }; document.modelContext = { registerTool(t) { tools.set(t.name, t); return Promise.resolve(); } }; });

  await page.goto(`${BASE}/?starter`);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); indexedDB.deleteDatabase('wubl-samples'); indexedDB.deleteDatabase('wubl-modules'); localStorage.clear(); });
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 30000 });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const right = (view) => ev((view) => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view } })), view);
  const shot = async (file) => { await page.waitForTimeout(500); await page.screenshot({ path: join(SHOTS, file), clip: { x: 760, y: 0, width: 680, height: 900 } }); console.log(`INFO  wrote docs/samples/${file}`); };

  // This long tool workflow exercises sample operations without the separate proposal cap.
  await ev(() => window.__wubl.setAgentMode('autopilot'));
  await right('agent');
  await page.locator('[data-agent] details.set summary', { hasText: 'CONNECT AN AGENT' }).click();
  await page.locator('[data-webmcp-on]').click();
  await page.waitForFunction(() => window.__mc.tools.size > 0);
  const run = async (name, input) => {
    const tool = await ev((n) => window.__mc.tools.has(`wubl_${n}`), name);
    if (!tool) throw new Error(`no WebMCP tool wubl_${name}`);
    const out = await ev(async ([n, i]) => { try { return await window.__mc.tools.get(`wubl_${n}`).execute(i); } catch (e) { return JSON.stringify({ thrown: String(e?.message ?? e) }); } }, [name, input]);
    try { return JSON.parse(out); } catch { return { raw: String(out) }; }
  };

  // ---------------------------------------------------------------- objectives on the starter song
  // The starter has scenes but an empty timeline: lay GROOVE then DROP on it so a bars range has music.
  const tl1 = await run('timeline', { action: 'place_scene', scene: 2, bar: 1, bars: 4 });
  const tl2 = await run('timeline', { action: 'place_scene', scene: 4, bar: 5, bars: 4 });
  check('timeline: GROOVE on bars 1–4, DROP on bars 5–8', !tl1.thrown && !tl2.thrown && (await ev(() => window.__wubl.arrangement.lanes.some((l) => l.length >= 2))), JSON.stringify([tl1, tl2]).slice(0, 200));
  const secs = await run('sections', { action: 'set', sections: [{ name: 'Groove', bars: 4, energy: 0.5 }, { name: 'Drop', bars: 4, energy: 1 }] });
  check('sections Groove + Drop', !secs.thrown && secs.sections?.length === 2, JSON.stringify(secs).slice(0, 160));
  const ob = await run('objective', {
    action: 'start', goal: 'improve the impact of the drop', preserve: ['main melody', 'bass character', 'overall darkness'],
    evaluate: ['contrast with preceding section', 'transient clarity', 'low-frequency separation', 'stereo expansion'], max_iterations: 4, range: { bars: [5, 8] },
  });
  check('objective start renders a baseline and says how each criterion is measured', ob.ok && ob.criteria?.length === 4 && ob.preserve?.length === 3 && ob.criteria.some((c) => typeof c.baseline === 'number'),
    JSON.stringify(ob.criteria?.map((c) => [c.criterion, c.measured_by, c.baseline])));
  const contrast = ob.criteria?.find((c) => c.criterion === 'contrast with preceding section');
  check('contrast is measured against the bars before the range', typeof contrast?.baseline === 'number', JSON.stringify(contrast));
  const v1 = await run('set_track', { track: 1, volume_db: -1 });
  const it1 = await run('objective', { action: 'iterate', note: 'drums up 3 dB in the drop', judged: { 'transient clarity': 'better: the kick cuts through the pad' } });
  check('objective iterate 1 measures against the baseline', !v1.thrown && it1.ok && it1.iterations_used === 1 && it1.criteria.every((c) => (c.per_iteration ?? c.judgements).length === 1), JSON.stringify(it1.criteria?.map((c) => [c.criterion, c.vs_baseline, c.reading])));
  const v2 = await run('set_track', { track: 3, volume_db: -6 });
  const it2 = await run('objective', { action: 'iterate', note: 'keys up 6 dB in the drop', judged: { 'main melody': 'same: the chords play the same notes', 'transient clarity': 'worse: the chords blur the kick' } });
  check('objective iterate 2 keeps both iterations', !v2.thrown && it2.ok && it2.iterations_used === 2 && it2.notes?.length === 2 && it2.iterations_left === 2, JSON.stringify(it2.notes));
  check('preserve items report drift', it2.preserve?.length === 3, JSON.stringify(it2.preserve));
  const st = await run('objective', { action: 'status' });
  check('objective status: the table so far', st.status === 'open' && st.iterations_used === 2 && st.goal === 'improve the impact of the drop', `${st.status} ${st.iterations_used}`);
  await right('brief');
  await page.locator('[data-objective="open"]').waitFor({ timeout: 5000 }).catch(() => {});
  const objRow = await page.locator('[data-objective="open"]').innerText().catch(() => '');
  check('BRIEF shows the OBJECTIVES table with both iterations', /improve the impact of the drop/.test(objRow) && /2 of 4/.test(objRow) && /contrast with preceding section/.test(objRow), objRow.replace(/\s+/g, ' ').slice(0, 160));
  await ev(() => {
    const el = document.querySelector('[data-objective="open"]');
    const pane = el?.closest('[data-brief]');
    const h = [...(pane?.querySelectorAll('h4') ?? [])].find((x) => x.textContent === 'OBJECTIVES');
    (h ?? el)?.scrollIntoView({ block: 'start' });
  });
  await shot('objectives.png');
  const fin = await run('objective', { action: 'finish', choose: 1, reason: 'the louder drums gave the drop its punch; louder keys blurred the kick' });
  check('objective finish keeps iteration 1', fin.ok && fin.status === 'done' && fin.chosen === 1, JSON.stringify({ chosen: fin.chosen, outcome: fin.outcome }));
  const back = await ev(() => ({ kit: window.__wubl.project.tracks[0].volume, keys: window.__wubl.project.tracks[2].volume }));
  check('the project is iteration 1 (drums up, keys as they were)', back.kit === -1 && back.keys === -12, JSON.stringify(back));
  const brief = await run('brief', { action: 'get' });
  const decision = (brief.notes ?? []).find((n) => n.kind === 'decision' && /improve the impact of the drop/.test(n.text));
  check('a decision note records the choice and the reason', !!decision && /punch/.test(decision.why ?? ''), JSON.stringify(decision ?? brief.notes ?? brief).slice(0, 240));

  // ---------------------------------------------------------------- import and measure
  const ids = {};
  const place = { 'kick-50.wav': [5, 1], 'kick-60.wav': [5, 2], 'hat.wav': [5, 3], 'snare.wav': [5, 4], 'keys-A2.wav': [6, 1], 'keys-A3.wav': [6, 2], 'keys-A3-soft.wav': [6, 3], 'keys-A4.wav': [6, 4], 'drum-loop-120.wav': [6, 5] };
  let imported = 0;
  for (const s of SAMPLES) {
    const [track, slot] = place[s.name];
    const r = await run('sample', { action: 'import', data: s.b64, name: s.name, track, slot });
    if (r.ok && r.track === track && r.slot === slot && r.sample) { ids[s.name] = r.sample; imported++; } else console.log(`INFO  import ${s.name}: ${JSON.stringify(r).slice(0, 200)}`);
  }
  check(`sample import ×${SAMPLES.length} → audio clips on tracks 5 and 6`, imported === SAMPLES.length, `${imported}`);
  check('the sampler was added to both tracks', await ev(() => [4, 5].every((i) => window.__wubl.project.tracks[i].instrument?.kind === 'sampler')));
  const traits = {};
  for (const s of SAMPLES) traits[s.name] = (await run('sample', { action: 'info', sample: s.name })).traits;
  for (const s of SAMPLES) { const t = traits[s.name]; console.log(`INFO  ${s.name.padEnd(18)} ${t ? `${t.category} (${t.category_confidence}) ${t.kind} f0 ${t.fundamental_hz} ${t.root_note ?? '-'} ${t.pitch_source ?? '-'} sound ${t.sound_ms} ms tr ${t.transient} br ${t.brightness} noisy ${t.noisiness} bpm ${t.bpm ?? '-'} [${t.character.join(' ')}]` : 'no traits'}`); }
  const info = await run('sample', { action: 'info', sample: 'kick-50.wav' });
  check('sample info returns measured traits', info.sample === ids['kick-50.wav'] && typeof info.traits?.fundamental_hz === 'number' && typeof info.traits?.lufs === 'number' && Array.isArray(info.traits?.character) && info.traits.vector === undefined, JSON.stringify(info.traits).slice(0, 200));
  check('the kicks measure as kicks, the hat as a hat, the snare as a snare', traits['kick-50.wav']?.category === 'kick' && traits['kick-60.wav']?.category === 'kick' && traits['hat.wav']?.category === 'hat' && traits['snare.wav']?.category === 'snare',
    ['kick-50.wav', 'kick-60.wav', 'hat.wav', 'snare.wav'].map((n) => traits[n]?.category).join(' '));
  check('the tones are pitched A2, A3, A3, A4', TONES.map((n) => traits[n]?.root_note).join() === 'A2,A3,A3,A4', TONES.map((n) => `${traits[n]?.root_note} ${traits[n]?.fundamental_hz}`).join(' · '));
  check('the loop measures as a drum loop near 120 BPM', traits['drum-loop-120.wav']?.kind === 'loop' && traits['drum-loop-120.wav']?.category === 'drum-loop' && Math.abs((traits['drum-loop-120.wav']?.bpm ?? 0) - 120) <= 2, `${traits['drum-loop-120.wav']?.category} ${traits['drum-loop-120.wav']?.bpm}`);

  // ---------------------------------------------------------------- search
  const s1 = await run('sample', { action: 'search', query: 'short warm kick' });
  const top = s1.results?.[0];
  check('search "short warm kick" → a kick first', !!top && (top.category === 'kick' || /kick/i.test(top.name)), JSON.stringify(s1.results?.slice(0, 3).map((r) => [r.name, r.category, r.score, r.why])));
  const s2 = await run('sample', { action: 'search', filters: { fundamental_hz: [45, 65] }, limit: 20 });
  const s2n = (s2.results ?? []).map((r) => r.name);
  check('filters fundamental_hz [45, 65] → both kicks, no tones', s2n.includes('kick-50.wav') && s2n.includes('kick-60.wav') && !s2n.some((n) => TONES.includes(n)), s2n.join(', '));
  const s3 = await run('sample', { action: 'search', like: 'kick-50.wav', limit: 20 });
  const s3n = (s3.results ?? []).map((r) => r.name);
  check('like kick-50 → kick-60 ranks before the hat', s3n.indexOf('kick-60.wav') >= 0 && s3n.indexOf('hat.wav') > s3n.indexOf('kick-60.wav') && !s3n.includes('kick-50.wav'), s3n.join(', '));
  check('like gives a distance', typeof s3.results?.[0]?.distance === 'number');

  // ---------------------------------------------------------------- describe and licence
  const d = await run('sample', { action: 'describe', sample: 'snare.wav', license: 'cc0', tags: ['own recording', 'tight'] });
  check('describe snare: licence and tags', d.ok && d.about?.license === 'cc0' && d.about?.tags?.includes('tight'), JSON.stringify(d.about));
  const s4 = await run('sample', { action: 'search', filters: { license: 'commercial-use' }, limit: 20 });
  check('filters license commercial-use → only the described snare', s4.results?.length === 1 && s4.results[0].name === 'snare.wav' && s4.results[0].license === 'cc0', JSON.stringify(s4.results?.map((r) => [r.name, r.license])));
  const s5 = await run('sample', { action: 'search', filters: { tags: ['tight'] } });
  check('filters tags → the described snare', s5.results?.length === 1 && s5.results[0].name === 'snare.wav');

  // ---------------------------------------------------------------- edit
  const e = await run('sample', { action: 'edit', sample: 'keys-A3.wav', ops: { trim_silence: true, fade_out_ms: 200, pitch_semis: 3 } });
  check('edit (trim, fade out, +3 st) → a new sample with traits', e.ok && e.sample && e.sample !== ids['keys-A3.wav'] && e.from === ids['keys-A3.wav'] && typeof e.traits?.fundamental_hz === 'number', JSON.stringify({ sample: e.sample?.slice(0, 20), name: e.name, seconds: e.seconds, root: e.traits?.root_note, f0: e.traits?.fundamental_hz, reason: e.reason }));
  check('the edit is 3 semitones up (C4)', e.traits?.root_note === 'C4', `${e.traits?.root_note} ${e.traits?.fundamental_hz} Hz`);
  const einfo = await run('sample', { action: 'info', sample: e.sample ?? 'none' });
  check('the edit knows its source', einfo.edit_of?.from === ids['keys-A3.wav'], JSON.stringify(einfo.edit_of));

  // ---------------------------------------------------------------- map, play, render, GRAIN
  const KT = 7; // an empty track (1-based)
  const m = await run('sample', { action: 'map', track: KT, layout: 'pitched', samples: TONES });
  const zones = m.keymap?.zones ?? [];
  const layered = zones.filter((z) => z.root === 'A3');
  check('map pitched → 4 zones on track 7, sampler added', m.ok && m.sampler_added && zones.length === 4, JSON.stringify(m).slice(0, 300));
  check('A3 has two velocity layers (soft below, loud above)', layered.length === 2 && layered.every((z) => Array.isArray(z.velocity)) && layered.find((z) => z.name === 'keys-A3-soft.wav')?.velocity[1] <= layered.find((z) => z.name === 'keys-A3.wav')?.velocity[0] + 1e-6,
    JSON.stringify(layered.map((z) => [z.name, z.keys, z.velocity])));
  check('key ranges split between roots and cover A2..A4', zones.some((z) => z.root === 'A2') && zones.some((z) => z.root === 'A4'), zones.map((z) => `${z.name} ${z.keys} @${z.root}`).join(' · '));
  const notes = [
    { start: 0, length: 1, pitch: 45, velocity: 0.9 }, { start: 1, length: 1, pitch: 57, velocity: 0.3 }, { start: 2, length: 1, pitch: 57, velocity: 1 },
    { start: 3, length: 1, pitch: 64, velocity: 0.7 }, { start: 4, length: 2, pitch: 69, velocity: 0.8 }, { start: 6, length: 2, pitch: 52, velocity: 0.5 },
  ];
  const wc = await run('write_clip', { track: KT, slot: 8, bars: 2, notes });
  check('write_clip: 6 notes at 5 pitches and 5 velocities on the keymap track', wc.ok && wc.notes === 6, JSON.stringify(wc));
  await page.waitForFunction((i) => window.__wubl.devices.some((d) => d.kind === 'sampler' && d.track === i && d.status === 'streaming'), KT - 1, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(500);
  const stemOf = (r) => r.tracks?.find((t) => t.track === KT);
  const r1 = await run('render_preview', { range: { clip: { track: KT, slot: 8 } } });
  check('render the note clip: non-silent', typeof r1.master?.lufs === 'number' && r1.master.lufs > -60 && (stemOf(r1)?.lufs ?? -99) > -60, `master ${r1.master?.lufs} LUFS · track ${stemOf(r1)?.lufs} LUFS ${r1.thrown ?? ''}`);
  const desc = await run('describe_module', { track: KT, chain: 0 });
  const modeP = desc.params?.find((p) => p.id === 'mode');
  check('the sampler has MODE with GRAIN as option 2', modeP?.options?.[2] === 'GRAIN' && desc.pages?.some((p) => p.name === 'GRAIN'), JSON.stringify({ mode: modeP, pages: desc.pages?.map((p) => p.name) }));
  const sp = await run('set_params', { track: KT, chain: 0, values: { mode: 2, grain: 120, density: 40, spray: 30, spread: 60 } });
  check('set_params mode GRAIN', !sp.thrown && (await ev((i) => window.__wubl.project.tracks[i].instrument.params.mode, KT - 1)) === 2, JSON.stringify(sp).slice(0, 200));
  await page.waitForTimeout(300);
  const r2 = await run('render_preview', { range: { clip: { track: KT, slot: 8 } } });
  check('render in GRAIN mode: non-silent', typeof r2.master?.lufs === 'number' && r2.master.lufs > -60 && (stemOf(r2)?.lufs ?? -99) > -60, `master ${r2.master?.lufs} LUFS · track ${stemOf(r2)?.lufs} LUFS ${r2.thrown ?? ''}`);
  check('GRAIN sounds different from GATE', r1.master?.lufs !== r2.master?.lufs || r1.master?.centroid_hz !== r2.master?.centroid_hz, `${r1.master?.lufs}/${r1.master?.centroid_hz} vs ${r2.master?.lufs}/${r2.master?.centroid_hz}`);

  // ---------------------------------------------------------------- screenshots of the panes
  // SAMPLES: search results and the selected kick's measurements.
  await ev((i) => window.__wubl.select({ track: i, scene: 7 }), KT - 1);
  await right('samples');
  await page.locator('[data-samples-pane]').waitFor({ timeout: 5000 });
  await page.locator('[data-sample-search]').fill('kick');
  await page.locator(`[data-sample-row="${ids['kick-50.wav']}"] .nm`).click();
  await page.locator('[data-sample-detail]').waitFor({ timeout: 5000 });
  const detail = await page.locator('[data-sample-detail]').innerText();
  const rows = await page.locator('[data-sample-results] [data-sample-row]').count();
  check('SAMPLES: search shows results and the selected sample\'s measurements', rows >= 2 && /kick-50/.test(detail) && /FUNDAMENTAL/.test(detail) && /TRANSIENT/.test(detail), `${rows} rows · ${detail.replace(/\s+/g, ' ').slice(0, 120)}`);
  await ev(() => document.querySelector('[data-samples-pane]')?.scrollTo?.(0, 0));
  await shot('samples-pane.png');
  // KEYMAP of track 7, with all samples listed.
  await page.locator('[data-sample-search]').fill('');
  await page.locator(`[data-sample-row="${ids['keys-A3.wav']}"] .nm`).click();
  await ev(() => document.querySelector('[data-keymap]')?.scrollIntoView({ block: 'end' }));
  const km = await page.locator('[data-keymap]').innerText();
  check('SAMPLES: the KEYMAP shows track 7\'s zones and velocity layers', /KEYMAP/.test(km) && (km.match(/keys-A/g) ?? []).length >= 4 && /v \d+–\d+/.test(km), km.replace(/\s+/g, ' ').slice(0, 200));
  await shot('samples-keymap.png');
  // PARAMS of the sampler on its GRAIN page.
  await ev(() => { const s = window.__wubl; s.selectModule(0); s.page = 2; });
  await right('params');
  await page.waitForTimeout(300);
  const params = await page.locator('.pages').first().innerText().catch(() => '');
  await ev(() => { const on = [...document.querySelectorAll('.pg.on')][0]; on?.scrollIntoView({ block: 'center' }); });
  const paramsText = await page.evaluate(() => document.body.innerText);
  check('PARAMS: the sampler in GRAIN mode with its GRAIN page lit', /GRAIN/.test(params) && /MODE/.test(paramsText) && /DENSITY/.test(paramsText), params.replace(/\s+/g, ' '));
  await shot('sampler-grain.png');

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
console.log(`samples e2e: ${checks} checks, ${failures} failed, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);
