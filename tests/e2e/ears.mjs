// Headless e2e and benchmark for the agent-native tools (listen, compose, transform, batch, context, variants, modes).
// Never opens a visible window.
//
// The integrated agent (Claude Messages API, stubbed: no key, no network) replays fixed scenarios of tool calls; the
// studio runs them for real. Every request the stub receives is measured: tool-definition bytes, each call's input
// and each result, so the same scenarios give the cost of a task with the classic tools and with the new ones.
// Run against any build: on a build without the new tools only the classic scenarios run (the "before" numbers).
//
//   node tests/e2e/ears.mjs                         (expects apps/studio/dist to be built)
//   WUBL_ROOT=../wubl-baseline node tests/e2e/ears.mjs   the same scenarios against another checkout (before)
//   WUBL_BENCH_OUT=bench.json                        write the measurements
//   WUBL_SHOTS=1                                     also write docs/screenshots/agent-ears-*.png and analysis-*.png
//                                                    (against an older build: analysis-before.png only)
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = join(dirname(fileURLToPath(import.meta.url)), '../..');
const root = process.env.WUBL_ROOT ? resolve(process.env.WUBL_ROOT) : here;
const shots = process.env.WUBL_SHOTS === '1';
const PORT = process.env.WUBL_PORT ?? '4317';
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', ...(process.env.WUBL_PORT ? ['--port', PORT, '--strictPort'] : [])], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const tok = (s) => Math.ceil(s.length / 4);

// ---------------------------------------------------------------- scenarios
// A 2-bar groove: what an agent has to say with write_clip, and what it says with write_pattern.
const GROOVE = { KICK: 'X... ..x. X... ..x. X... ..x. X..x ..x.', SNARE: '.... X... .... X... .... X... .... X..o', CH: 'x.x. x.xx x.x. x.xx x.x. x.xx x.x. xxxx', OH: '.... ..X. .... ..X. .... ..X. .... ..X.' };
const VOICE = { KICK: 36, SNARE: 37, CH: 38, OH: 39 };
const VEL = { X: 1, x: 0.8, o: 0.35 };
function grooveNotes() {
  const out = [];
  for (const [row, s] of Object.entries(GROOVE)) {
    [...s.replace(/\s/g, '')].forEach((ch, i) => { if (VEL[ch]) out.push({ start: i / 4, length: 0.25, pitch: VOICE[row], velocity: VEL[ch] }); });
  }
  return out.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}
// F#m9 Dmaj7 Aadd9 E6, voiced by hand the way an agent would have to.
const CHORDS = [[54, 57, 61, 64, 68], [54, 57, 61, 62], [57, 59, 61, 64], [56, 59, 61, 64]];
const chordNotes = () => CHORDS.flatMap((c, i) => c.map((pitch) => ({ start: i * 4, length: 4, pitch, velocity: 0.7 })));
const BASS = [{ start: 0, length: 0.5, pitch: 42 }, { start: 0.75, length: 0.25, pitch: 42 }, { start: 1.5, length: 0.5, pitch: 45 }, { start: 2.5, length: 0.5, pitch: 42 }, { start: 4, length: 0.5, pitch: 38 }, { start: 5.5, length: 0.5, pitch: 38 }, { start: 6.5, length: 0.5, pitch: 40 }, { start: 7.5, length: 0.25, pitch: 40 }];

const SCENARIOS = [
  {
    id: 'groove', task: 'Write a 2-bar house groove (kick, snare, closed and open hats, accents and a ghost)',
    classic: [['write_clip', { track: 1, slot: 7, bars: 2, notes: grooveNotes() }]],
    new: [['write_pattern', { track: 1, slot: 8, grid: 16, bars: 2, pattern: GROOVE }]],
  },
  {
    id: 'chords', task: 'Write F#m9 – Dmaj7 – Aadd9 – E6, one bar each, voiced in a register',
    classic: [['write_clip', { track: 3, slot: 7, bars: 4, notes: chordNotes() }]],
    new: [['write_pattern', { track: 3, slot: 8, chords: ['F#m9', 'Dmaj7', 'Aadd9', 'E6'], duration: '1 bar', register: [52, 72], voicing: 'close', velocity: 0.7 }]],
  },
  {
    id: 'build', task: 'Build a bass track: instrument, four params, name, volume, a send, a 2-bar clip',
    classic: [
      ['add_module', { track: 5, module: 'poly' }],
      ['set_param', { track: 5, chain: 0, param: 'cutoff', value: 420 }], ['set_param', { track: 5, chain: 0, param: 'detune', value: 0.1 }],
      ['set_param', { track: 5, chain: 0, param: 'tune2', value: 0 }], ['set_param', { track: 5, chain: 0, param: 'unison', value: 1 }],
      ['set_track', { track: 5, name: 'BASS', volume_db: -8, sends: { A: { db: -18 } } }],
      ['write_clip', { track: 5, slot: 1, bars: 2, notes: BASS }],
    ],
    new: [['batch_edit', { label: 'warm bass', quiet: true, operations: [
      { tool: 'add_module', input: { track: 6, module: 'poly' }, as: 'bass' },
      { tool: 'set_params', input: { track: '$bass.track', chain: 0, values: { cutoff: 420, detune: 0.1, tune2: 0, unison: 1 } } },
      { tool: 'set_track', input: { track: 6, name: 'BASS', volume_db: -8, sends: { A: { db: -18 } } } },
      { tool: 'write_clip', input: { track: 6, slot: 1, bars: 2, notes: BASS } },
    ] }]],
  },
  {
    id: 'refine', task: 'Make every second closed hat softer (×0.75)',
    classic: [['read_clip', { track: 1, slot: 7 }], ['write_clip', { track: 1, slot: 7, bars: 2, notes: (() => { let k = 0; return grooveNotes().map((n) => (n.pitch === 38 && (k++ % 2 === 1) ? { ...n, velocity: Math.round(n.velocity * 0.75 * 1000) / 1000 } : n)); })() }]],
    new: [['transform_notes', { track: 1, slot: 8, select: { pitch: 'CH', every: 2, offset: 2 }, ops: [{ op: 'velocity', multiply: 0.75 }] }]],
  },
  {
    id: 'listen', task: 'Hear the groove scene: how loud, how it is balanced, what clashes',
    classic: [['transport', { action: 'launch_scene', scene: 1 }], ['get_levels', { seconds: 2 }], ['transport', { action: 'stop' }]],
    new: [['render_preview', { range: { scene: 1 } }]],
  },
];

/** A 2 s stereo 16-bit WAV of bright noise (first differences of white noise), as base64: a stand-in reference recording. */
function brightWav() {
  const sr = 48000, n = sr * 2, data = Buffer.alloc(44 + n * 4);
  let seed = 7, prev = 0;
  const rnd = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 2 ** 31 - 1; };
  data.write('RIFF', 0); data.writeUInt32LE(36 + n * 4, 4); data.write('WAVE', 8); data.write('fmt ', 12);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(2, 22); data.writeUInt32LE(sr, 24); data.writeUInt32LE(sr * 4, 28); data.writeUInt16LE(4, 32); data.writeUInt16LE(16, 34);
  data.write('data', 36); data.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) { const x = rnd(), v = Math.round(((x - prev) / 2) * 0.4 * 32767); prev = x; data.writeInt16LE(v, 44 + i * 4); data.writeInt16LE(v, 46 + i * 4); }
  return data.toString('base64');
}

// ---------------------------------------------------------------- the stubbed model
let queue = [];
const seen = [];
let toolsBytes = 0, toolNames = [];
function reply(body) {
  if (!toolsBytes) { toolsBytes = JSON.stringify(body.tools ?? []).length; toolNames = (body.tools ?? []).map((t) => t.name); }
  const last = body.messages.at(-1);
  if (Array.isArray(last.content)) for (const b of last.content) if (b.type === 'tool_result') {
    const text = typeof b.content === 'string' ? b.content : (b.content.find((x) => x.type === 'text')?.text ?? '');
    const images = typeof b.content === 'string' ? 0 : b.content.filter((x) => x.type === 'image').length;
    const call = seen.find((s) => s.id === b.tool_use_id);
    if (call) { call.result = text; call.images = images; call.error = !!b.is_error; }
  }
  const turn = body.messages.filter((m) => m.role === 'assistant').length;
  const msg = (content, stop) => ({ id: `msg_${turn}`, type: 'message', role: 'assistant', model: body.model, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } });
  const next = queue.shift();
  if (!next) return msg([{ type: 'text', text: 'Done.' }], 'end_turn');
  const id = `c${seen.length + 1}`;
  seen.push({ id, name: next[0], input: JSON.stringify(next[1]), scenario: next[2] });
  return msg([{ type: 'tool_use', id, name: next[0], input: next[1] }], 'tool_use');
}

try {
  for (let i = 0; i < 300; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.route('https://stub.wubl.test/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' } });
    await route.fulfill({ status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'request-id': 'req_stub' }, body: JSON.stringify(reply(JSON.parse(req.postData()))) });
  });
  await page.goto(`http://127.0.0.1:${PORT}/?starter`);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); indexedDB.deleteDatabase('wubl-modules'); localStorage.clear(); });
  await page.evaluate(() => localStorage.setItem('wubl.agent', JSON.stringify({ apiKey: 'sk-ant-test', model: 'claude-opus-5-5', effort: 'medium', baseURL: 'https://stub.wubl.test' })));
  // These scripts make far more edits in a row than COLLABORATE lets wait for review: they run as AUTOPILOT (applied directly).
  await page.evaluate(() => localStorage.setItem('wubl.agentMode', 'autopilot'));
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 30000 });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
  await page.locator('[data-vault-setup], [data-agent] textarea').first().waitFor({ timeout: 20000 }).catch(async () => { await page.screenshot({ path: '/tmp/wubl-ears-fail.png' }); throw new Error('no agent panel: see /tmp/wubl-ears-fail.png'); });
  if (await page.locator('[data-vault-setup]').isVisible()) {
    await page.locator('[data-pass1]').fill('correct horse battery staple');
    await page.locator('[data-pass2]').fill('correct horse battery staple');
    await page.locator('[data-encrypt]').click();
  }
  const box = page.locator('[data-agent] textarea');
  await box.waitFor({ timeout: 15000 });
  const say = async (text, calls) => {
    queue = calls;
    const before = seen.length;
    const t0 = Date.now();
    await box.fill(text);
    await box.press('Enter');
    await page.waitForFunction(() => [...document.querySelectorAll('[data-agent] .t')].at(-1)?.textContent === 'Done.' && !document.querySelector('[data-busy]'), null, { timeout: 180000 });
    await page.waitForFunction(() => { const t = [...document.querySelectorAll('[data-agent] .t')]; return t.length > 0; });
    return { calls: seen.slice(before), ms: Date.now() - t0 };
  };
  await say('warm up', []);
  const hasNew = toolNames.includes('write_pattern');
  console.log(`INFO  ${toolNames.length} tools, ${toolsBytes} bytes of definitions (~${tok(JSON.stringify({ x: 'x'.repeat(toolsBytes) }))} tokens) · new tools: ${hasNew}`);

  const bench = { build: process.env.WUBL_LABEL ?? (hasNew ? 'after' : 'before'), tools: toolNames.length, tool_definition_tokens: Math.round(toolsBytes / 4), scenarios: [] };
  for (const s of SCENARIOS) {
    for (const kind of hasNew ? ['classic', 'new'] : ['classic']) {
      const r = await say(`${s.task} (${kind})`, s[kind].map((c) => [...c, s.id]));
      const inTok = r.calls.reduce((n, c) => n + tok(c.input), 0), outTok = r.calls.reduce((n, c) => n + tok(c.result ?? ''), 0);
      const errs = r.calls.filter((c) => c.error).map((c) => `${c.name}: ${c.result}`);
      bench.scenarios.push({ id: s.id, task: s.task, tools: kind, calls: r.calls.length, input_tokens: inTok, result_tokens: outTok, total_tokens: inTok + outTok, ms: r.ms, errors: errs.length });
      check(`${s.id} (${kind}) ran without tool errors`, errs.length === 0, errs.join(' | ').slice(0, 300));
      console.log(`INFO  ${s.id.padEnd(7)} ${kind.padEnd(7)} calls ${r.calls.length}  in ${inTok}  out ${outTok}  total ${inTok + outTok} tokens  ${r.ms} ms`);
    }
  }

  if (hasNew) {
    // Equivalence: the compact forms wrote what the long forms wrote.
    const same = await ev(() => {
      const t = window.__wubl.project.tracks;
      const sig = (c) => JSON.stringify((c?.notes ?? []).map((n) => [n.tick, n.dur, n.pitch, Math.round(n.vel * 1000)]));
      const kit = sig(t[0].slots[6]) === sig(t[0].slots[7]);
      const b5 = t[4], b6 = t[5];
      const strip = (x) => JSON.stringify({ n: x.name, v: x.volume, s: x.sends, p: x.instrument?.params, c: sig(x.slots[0]) });
      return { kit, bass: strip(b5) === strip(b6), chords: t[2].slots[7]?.notes.length, undo: window.__wubl.history.at(-1)?.label };
    });
    check('write_pattern + transform_notes wrote the same groove as write_clip + read/write', same.kit);
    check('batch_edit built the same track as seven classic calls', same.bass);
    check('write_pattern voiced four chords', same.chords >= 14, String(same.chords));

    // Ears on a planted defect: the master pushed into clipping, and the starter's kick and sub.
    const listen = seen.filter((c) => c.name === 'render_preview').at(-1);
    const L = JSON.parse(listen?.result ?? '{}');
    check('render_preview measured loudness, true peak and balance', typeof L.master?.lufs === 'number' && typeof L.master?.true_peak_dbtp === 'number' && Object.keys(L.master?.bands_db ?? {}).length >= 5, JSON.stringify(L.master));
    check('render_preview gave per-bar loudness and per-track levels', L.lufs_per_bar?.length >= 1 && L.tracks?.length >= 3);
    const r2 = await say('push the master and listen', [['batch_edit', { label: 'plant a clipping mix', operations: [1, 2, 3, 4].map((track) => ({ tool: 'set_track', input: { track, volume_db: 6 } })).concat([{ tool: 'set_studio', input: { master_db: 6 } }]) }], ['render_preview', { range: { scene: 2 }, attach: ['spectrogram'] }], ['analyse_audio', { what: 'groove', track: 2, relative_to: 1 }], ['analyse_music', { scope: { scene: 1 } }]]);
    const hot = JSON.parse(r2.calls[1]?.result ?? '{}');
    const heard = hot.assessment ? hot.assessment.readings.map((r) => `${r.stance}: ${r.says}`) : (hot.observations ?? []);
    check('a clipping master is heard as clipping, as a technical fact', (hot.master?.true_peak_dbtp ?? -99) > 0 && (hot.assessment ? hot.assessment.readings.some((r) => r.stance === 'technical' && r.confidence >= 0.9 && /clip/.test(r.says)) : heard.some((o) => /peak|clip/i.test(o))), `${hot.master?.true_peak_dbtp} dBTP · ${heard.join(' / ')}`);
    check('the spectrogram went to the model as an image', r2.calls[1]?.images === 1);
    const groove = JSON.parse(r2.calls[2]?.result ?? '{}');
    check('groove of the sub against the kick', groove.onsets > 0 && groove.relative?.to_track === 1 && groove.relative?.of > 0, JSON.stringify(groove.relative));
    const music = JSON.parse(r2.calls[3]?.result ?? '{}');
    check('analyse_music estimated a key and read the tracks', typeof music.estimated_key === 'string' && music.tracks?.length >= 3, music.estimated_key);
    bench.perception = { planted_clip_tp_dbtp: hot.master?.true_peak_dbtp, masking: hot.masking, readings: heard, render_ms: hot.render_ms, seconds: hot.seconds };

    // Context, variants, locks and modes.
    await say('brief and sections', [
      ['history', { action: 'undo' }],
      ['brief', { action: 'set', fields: { title: 'After Midnight', genre: ['deep house', 'UK garage'], key: 'D minor', bpm: 124, mood: ['intimate', 'nocturnal'], production: { low_end: 'warm and controlled', drums: 'loose and punchy', space: 'wide but intimate' }, constraints: ['Keep the original bass motif', 'Avoid overly bright leads'] } }],
      ['sections', { action: 'set', sections: [{ name: 'Intro', bars: 8, energy: 0.2 }, { name: 'Verse', bars: 16, energy: 0.45 }, { name: 'Build', bars: 8, energy: 0.7 }, { name: 'Drop', bars: 16, energy: 1 }, { name: 'Outro', bars: 8, energy: 0.25 }] }],
      ['brief', { action: 'note', kind: 'decision', text: 'Kept the sub under the kick, cut 60 Hz on the pad', why: 'render_preview showed the pad and sub sharing the sub band in every bar' }],
      ['variant', { action: 'save', name: 'A', note: 'before the darker bass' }],
      ['set_params', { track: 2, chain: 1, values: { cutoff: 300 } }],
      ['variant', { action: 'save', name: 'B darker' }],
      ['compare_audio', { variants: ['A'], range: { scene: 2 } }],
    ]);
    const cmp = JSON.parse(seen.filter((c) => c.name === 'compare_audio').at(-1)?.result ?? '{}');
    check('compare_audio rendered now and variant A at matched loudness, and they differ', cmp.versions?.length === 2 && typeof cmp.versus?.[0]?.gain_match_db === 'number' && cmp.versus[0].difference_db > -60, `${cmp.versus?.[0]?.summary} · difference ${cmp.versus?.[0]?.difference_db} dB`);
    // Context-aware analysis: a dark, sub-heavy mix of a repeating groove, under a brief that asks for exactly that.
    const BRIEF0 = { title: 'After Midnight', genre: ['deep house', 'UK garage'], key: 'D minor', bpm: 124, mood: ['intimate', 'nocturnal'], production: { low_end: 'warm and controlled', drums: 'loose and punchy', space: 'wide but intimate' }, constraints: ['Keep the original bass motif', 'Avoid overly bright leads'] };
    const dark = await say('make it dark and sub-heavy, then listen', [
      ['variant', { action: 'save', name: 'before dark' }],
      ['brief', { action: 'set', fields: { genre: ['dubstep'], mood: ['dark', 'heavy', 'hypnotic'], production: { low_end: 'sub-heavy, felt more than heard', top: 'dark and smoky' }, constraints: [] } }],
      ['batch_edit', { label: 'dark sub-heavy mix', operations: [{ tool: 'set_track', input: { track: 1, volume_db: -9 } }, { tool: 'set_track', input: { track: 3, volume_db: -30 } }, { tool: 'set_track', input: { track: 4, volume_db: -30 } }, { tool: 'set_track', input: { track: 2, volume_db: 0 } }] }],
      ['render_preview', { range: { scene: 1 } }],
    ]);
    const D = JSON.parse(dark.calls[3]?.result ?? '{}');
    const newAnalysis = !!D.assessment;
    console.log(`INFO  dark loop: ${JSON.stringify(D.master)} · ${JSON.stringify(D.assessment ?? D.observations)}`);
    if (shots) {
      await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'ears' } })));
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(here, `docs/screenshots/${newAnalysis ? 'analysis-ears' : 'analysis-before'}.png`), clip: { x: 760, y: 0, width: 680, height: 900 } });
      await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
      await page.waitForTimeout(300);
    }
    if (newAnalysis) {
      const says = D.assessment.readings.map((r) => r.says).join(' / ');
      check('a short repeating loop: loudness range is a caveat, not a verdict', /not read/.test(D.assessment.caveats?.lra ?? '') && !/compress/i.test(says), `${D.master?.range_lu} LU · ${D.assessment.caveats?.lra}`);
      check('a dark, sub-heavy mix under a dark dubstep brief is not called muffled or scooped', !/muffled|dull|no air|scooped/.test(says) && /bass music/.test(D.assessment.judged_against), `${D.assessment.judged_against} · ${says}`);
      check('readings carry confidence, stance and basis', D.assessment.readings.every((r) => r.confidence >= 0 && r.confidence <= 1 && r.stance && r.basis));
      const tg = await say('set targets', [['brief', { action: 'targets', targets: { lufs: { min: -16, max: -10 }, tilt: { min: -14, max: -6 } }, profile: 'bass' }], ['render_preview', { range: { scene: 1 } }]]);
      const T = JSON.parse(tg.calls[1]?.result ?? '{}');
      check('the musician\'s targets replace the profile', /^your targets/.test(T.assessment?.judged_against ?? ''), T.assessment?.judged_against);
      const brief = JSON.parse(tg.calls[0]?.result ?? '{}').brief;
      check('targets are saved in the brief', brief?.targets?.profile === 'bass' && brief?.targets?.tilt?.min === -14, JSON.stringify(brief?.targets));
      const st = await say('a stem', [['analyse_audio', { what: 'stem', track: 5 }]]);
      const S = JSON.parse(st.calls[0]?.result ?? '{}');
      check('a stem (the bass) is not judged against mix norms', /^nothing/.test(S.assessment?.judged_against ?? '') && typeof S.loudness?.integrated_lufs === 'number' && S.assessment.readings.every((r) => r.stance === 'technical' || r.stance === 'info'), JSON.stringify(S.assessment));

      // Targets measured on a reference recording, by the agent: a bright 2 s noise burst stands in for one.
      const ref = await say('measure a reference', [['sample', { action: 'import', data: brightWav(), name: 'ref-bright', track: 8, slot: 8 }], ['brief', { action: 'targets', from_sample: 'ref-bright' }]]);
      const RT = JSON.parse(ref.calls[1]?.result ?? '{}').brief?.targets;
      check('brief targets from_sample measures a reference recording', !ref.calls.some((c) => c.error) && RT?.from === 'ref-bright' && typeof RT?.tilt?.min === 'number' && RT?.profile === 'bass', `${ref.calls.map((c) => c.error ? c.result : '').join(' ')} ${JSON.stringify(RT)}`);
      const keep = await say('replace the brief words', [['brief', { action: 'set', replace: true, fields: { genre: ['dubstep'], mood: ['dark'] } }]]);
      check('replacing the brief keeps the musician\'s targets', JSON.parse(keep.calls[0]?.result ?? '{}').brief?.targets?.from === 'ref-bright');

      // The musician's own path: type a range in the BRIEF pane, pick a profile in EARS; EARS re-reads the last render.
      const lastRender = await ev(() => window.__wubl.ears?.id);
      await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'brief' } })));
      await page.locator('[data-brief-targets] button', { hasText: 'CLEAR' }).click();
      for (const [label, v] of [['LOUDNESS min', '-16'], ['LOUDNESS max', '-10'], ['TILT min', '-14'], ['TILT max', '-6']]) {
        const box = page.locator(`[data-brief-targets] input[aria-label="${label}"]`);
        await box.fill(v);
        await box.press('Tab');
      }
      await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'ears' } })));
      await page.locator('[data-ears-against] select').selectOption('bass');
      await page.waitForTimeout(200);
      const ui = await ev(() => ({ targets: window.__wubl.project.context?.brief?.targets, against: document.querySelector('[data-ears-against]')?.textContent ?? '', render: window.__wubl.ears?.id }));
      check('targets typed in the BRIEF pane are saved in the brief', ui.targets?.lufs?.min === -16 && ui.targets?.lufs?.max === -10 && ui.targets?.tilt?.min === -14 && !ui.targets?.from, JSON.stringify(ui.targets));
      check('the EARS profile picker saves a profile in the targets', ui.targets?.profile === 'bass');
      check('EARS re-reads the last render against them without rendering again', /your targets/.test(ui.against) && ui.render === lastRender, `${ui.against.trim()} · ${ui.render} vs ${lastRender}`);
    }
    if (shots && newAnalysis) {
      await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'brief' } })));
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(here, 'docs/screenshots/analysis-targets.png'), clip: { x: 760, y: 0, width: 680, height: 900 } });
      await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'ears' } })));
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(here, 'docs/screenshots/analysis-ears-targets.png'), clip: { x: 760, y: 0, width: 680, height: 900 } });
      await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
      await page.waitForTimeout(300);
    }
    if (newAnalysis) {
      // And from a reference, in the pane.
      await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'brief' } })));
      const id = await ev(() => window.__wubl.samples.find((x) => x.name === 'ref-bright')?.id);
      await page.locator('[data-brief-targets] select').selectOption(id ?? '');
      await page.locator('[data-brief-targets] button', { hasText: 'USE AS TARGETS' }).click();
      await page.waitForFunction(() => window.__wubl.project.context?.brief?.targets?.from === 'ref-bright', null, { timeout: 10000 }).catch(() => {});
      const fromUi = await ev(() => window.__wubl.project.context?.brief?.targets);
      check('USE AS TARGETS in the BRIEF pane measures the reference and keeps the profile', fromUi?.from === 'ref-bright' && fromUi?.profile === 'bass' && typeof fromUi?.high?.min === 'number', JSON.stringify(fromUi));
      await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
      await page.waitForTimeout(300);
    }
    await say('put it back', [['variant', { action: 'restore', variant: 'before dark' }], ['variant', { action: 'delete', variant: 'before dark' }], ['brief', { action: 'set', replace: true, fields: { ...BRIEF0, targets: {} } }]]);

    if (shots) {
      await say('listen for the pane', [['render_preview', { range: { scene: 2 } }]]);
      await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'ears' } })));
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(here, 'docs/screenshots/agent-ears-pane.png'), clip: { x: 760, y: 0, width: 680, height: 900 } });
      await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'brief' } })));
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(here, 'docs/screenshots/agent-ears-brief.png'), clip: { x: 760, y: 0, width: 680, height: 900 } });
      await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
    }
    const every = await say('every other action once', [
      ['render_preview', { range: { scene: 2 } }], ['analyse_audio', { what: 'mix', attach: ['audio'] }], ['analyse_audio', { what: 'spectrum', track: 1 }], ['analyse_audio', { what: 'masking' }], ['analyse_audio', { what: 'dynamics' }], ['analyse_audio', { what: 'stem', track: 1 }],
      ['sections', { action: 'edit', section: 'Verse', bars: 18 }], ['sections', { action: 'insert_bars', bar: 1, bars: 1 }], ['sections', { action: 'duplicate', section: 'Intro' }], ['sections', { action: 'move_to', section: 'Outro', to_bar: 1 }],
      ['automation', { action: 'curve', track: 2, chain: 1, param: 'cutoff', section: 'Build', from: 200, to: 4000, shape: 'exponential' }],
      ['variant', { action: 'diff', variant: 'A' }], ['variant', { action: 'adopt', variant: 'A', what: 'mix', track: 2 }], ['variant', { action: 'restore', variant: 'A' }],
      ['batch_edit', { dry_run: true, operations: [{ tool: 'set_track', input: { track: 4, name: 'DRY' } }] }], ['transform_notes', { track: 3, slot: 8, to_slot: 6, ops: [{ op: 'variation', amount: 0.5, seed: 7 }] }],
      ['brief', { action: 'get' }],
    ]);
    const bad = every.calls.filter((c) => c.error);
    check('every other action ran without errors', bad.length === 0, bad.map((c) => `${c.name}: ${c.result}`).join(' | ').slice(0, 400));
    const secs = JSON.parse(every.calls[6]?.result ?? '{}').sections?.find((x) => x.name === 'Verse');
    check('sections edit lengthened the section', secs?.bars === 18, JSON.stringify(secs));
    check('dry run changed nothing', (await ev(() => window.__wubl.project.tracks[3].name)) !== 'DRY');
    const cut = await ev(() => { const s = window.__wubl; const ref = s.project.tracks[1].effects[0]; return ref.params.cutoff; });
    check('restoring variant A brought its filter back', cut !== 300, String(cut));
    bench.compare = cmp.versus?.[0]?.summary;
    await ev(() => window.__wubl.setLock(window.__wubl.project.tracks[0].id, true));
    const locked = await say('try the locked kit', [['transform_notes', { track: 1, slot: 8, ops: [{ op: 'delete' }] }]]);
    check('a locked track refuses the agent and nothing changes', locked.calls[0]?.error && /locked/.test(locked.calls[0]?.result ?? ''), locked.calls[0]?.result);
    const failing = await say('a batch that fails half way', [['batch_edit', { operations: [{ tool: 'set_track', input: { track: 4, name: 'CHANGED' } }, { tool: 'set_param', input: { track: 4, chain: 0, param: 'nope', value: 1 } }] }]]);
    const kept = await ev(() => window.__wubl.project.tracks[3].name);
    check('a failed batch changes nothing (atomic)', failing.calls[0]?.error && kept === 'PAD', `${kept} · ${failing.calls[0]?.result?.slice(0, 120)}`);
    await ev(() => window.__wubl.setAgentMode('suggest'));
    const sug = await say('suggest mode', [['set_track', { track: 4, name: 'NOPE' }], ['render_preview', { range: { scene: 2 } }], ['brief', { action: 'get' }]]);
    check('SUGGEST refuses edits but still listens and reads the brief', sug.calls[0]?.error && !sug.calls[1]?.error && !sug.calls[2]?.error);
    await ev(() => { window.__wubl.setAgentMode('assist'); });

    if (shots) {
      await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(here, 'docs/screenshots/agent-ears-mode.png'), clip: { x: 760, y: 0, width: 680, height: 900 } });
    }
  }
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  if (process.env.WUBL_BENCH_OUT) writeFileSync(process.env.WUBL_BENCH_OUT, JSON.stringify(bench, null, 2));
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.kill();
}
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);
