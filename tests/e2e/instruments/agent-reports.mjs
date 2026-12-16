// Protocol 0.6 and the agent interface of LI-001 §13, in the studio: the REPORTER test fixture (a runtime module
// that declares `performance` and `reports` and can emit every report kind) is loaded on a track; describe_module
// shows its performance section and note FX; write_pattern writes articulations per note; check_performance
// checks a clip offline with no audio; playing and rendering keep reports per track, and render_preview mentions
// the infeasible and limited ones; the module window lists the latest report. Old modules are unchanged.
//
// Writes docs/instruments/agent/device-window-report.png and docs/instruments/agent/check-performance.png.
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEVICE_RUNTIME } from '../../../apps/studio/src/generated/device-runtime.ts';
import { wrapModule } from '../../../apps/studio/src/module-source.ts';

export const title = 'performance reports and the agent interface (protocol 0.6)';

// Two bars at the starter's tempo: a soft note, an overlap (legato), a note above the player's range (C6), a harmonic
// below its comfortable range, and a four-note chord past its polyphony of three. Beats are quarter notes.
const PART = [
  { start: 0, length: 0.5, pitch: 60, velocity: 0.2 }, { start: 1, length: 1.5, pitch: 62 }, { start: 2, length: 0.5, pitch: 64 },
  { start: 3, length: 0.5, pitch: 90 }, { start: 4, length: 0.5, pitch: 50, fx: { art: 3 } },
  ...[60, 64, 67, 72].map((pitch) => ({ start: 6, length: 1, pitch })),
];

export async function run({ url, root, browser, check }) {
  const SHOTS = join(root, 'docs/instruments/agent');
  mkdirSync(SHOTS, { recursive: true });
  const code = readFileSync(join(root, 'apps/studio/test/fixtures/reporter-module.js'), 'utf8');
  const html = wrapModule('REPORTER', code, DEVICE_RUNTIME);

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.addInitScript(() => { const tools = new Map(); window.__mc = { tools }; document.modelContext = { registerTool(t) { tools.set(t.name, t); return Promise.resolve(); } }; });
    await page.goto(`${url}?starter`);
    await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); indexedDB.deleteDatabase('wubl-modules'); localStorage.clear(); });
    await page.reload();
    await page.mouse.click(700, 450);
    await page.waitForFunction(() => window.__wubl?.devices.length > 0 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 });
    const ev = (fn, arg) => page.evaluate(fn, arg);
    await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
    await page.locator('[data-agent] details.set summary', { hasText: 'CONNECT AN AGENT' }).click();
    await page.locator('[data-webmcp-on]').click();
    await page.waitForFunction(() => window.__mc.tools.size > 0);
    const tool = async (name, input) => {
      const out = await ev(async ([n, i]) => { try { return await window.__mc.tools.get(`wubl_${n}`).execute(i); } catch (e) { return JSON.stringify({ thrown: String(e?.message ?? e) }); } }, [name, input]);
      try { return JSON.parse(out); } catch { return { raw: String(out) }; }
    };

    // An old module first: nothing new appears for it.
    const drums = await tool('describe_module', { track: 1, chain: 0 });
    check('an old module: describe_module has no performance section', drums.params?.length > 0 && drums.performance === undefined, drums.title);
    const oldCheck = await tool('check_performance', { track: 1, slot: 1 });
    check('an old module: check_performance answers reports: false', oldCheck.reports === false, JSON.stringify(oldCheck).slice(0, 120));
    const hellos = await ev(() => window.__wubl.devices.map((d) => d.hello?.protocol));
    check('bundled modules speak protocol 0.6', hellos.every((p) => p === '0.6.0'), [...new Set(hellos)].join(','));

    // REPORTER on track 5.
    const loaded = await ev(async (html) => {
      const s = window.__wubl;
      if (s.playing) s.togglePlay();
      while (s.project.tracks[4].effects.length) s.removeDevice(4, 1);
      return s.loadBytes(html, { title: 'REPORTER', track: 4 });
    }, html);
    check('the REPORTER fixture loads', loaded.ok === true, loaded.ok ? loaded.kind.slice(0, 15) : loaded.reason);
    if (!loaded.ok) return;
    await page.waitForFunction((k) => window.__wubl.devices.some((d) => d.kind === k && d.status === 'streaming'), loaded.kind, { timeout: 15000 });

    const desc = await tool('describe_module', { track: 5, chain: 0 });
    check('describe_module: the performance section (§13.1)', desc.performance?.model === 'Small' && desc.performance?.range?.names === 'C3–C6 (comfortable E3–G5)' && desc.performance?.polyphony?.physical === 3 && desc.performance?.performer?.mode === 'FREE' && desc.performance?.reports === true, JSON.stringify(desc.performance));
    check('describe_module: note_fx lists the articulation note fx', desc.note_fx?.[0]?.id === 'art' && desc.note_fx[0].options?.length === 4);

    // write_pattern: articulations per onset, compactly (§13.5); read_clip shows them.
    const wp = await tool('write_pattern', { track: 5, slot: 2, melody: '1 2 3 5 6 5 3 2', key: 'C major', octave: 4, articulation: 'legato . staccato harmonic' });
    const rc = await tool('read_clip', { track: 5, slot: 2 });
    check('write_pattern writes articulations per note and read_clip shows them', wp.ok === true && wp.fx?.art === 6 && rc.notes?.map((n) => n.fx?.art ?? '.').join(' ') === '1 . 2 3 1 . 2 3', `${JSON.stringify(wp.fx)} ${rc.notes?.map((n) => n.fx?.art ?? '.').join(' ')}`);

    // The part to check, in slot 1.
    const wc = await tool('write_clip', { track: 5, slot: 1, bars: 2, notes: PART });
    check('write_clip writes the part with a per-note fx', wc.ok === true && wc.notes === PART.length, JSON.stringify(wc));
    const free = await tool('check_performance', { track: 5, slot: 1 });
    check('check_performance in FREE: infeasible and limited, nothing adjusted', free.summary?.infeasible === 2 && free.summary?.limited === 1 && free.summary?.adjusted === 0, JSON.stringify(free.summary));
    check('check_performance places entries by bar and beat from the clip start', free.entries?.some((e) => e.kind === 'infeasible' && e.bar === 1 && e.beat === 4 && e.note === 'F#6'), JSON.stringify(free.entries?.[0]));
    check('check_performance summarises inferred entries by default', free.inferred?.count === PART.length - 1 && free.entries.every((e) => e.kind !== 'inferred'), JSON.stringify(free.inferred));
    check('check_performance sends back no audio', !/"pcm"|"audio"|data:audio/.test(JSON.stringify(free)));
    await tool('set_param', { track: 5, chain: 0, param: 'performer', value: 1 });
    const assist = await tool('check_performance', { track: 5, slot: 1 });
    check('check_performance uses the track\'s params: ASSIST adjusts the minor problem', assist.summary?.adjusted === 1 && assist.summary?.infeasible === 1 && assist.entries?.some((e) => e.kind === 'adjusted' && e.mode === 'ASSIST'), JSON.stringify(assist.summary));
    const all = await tool('check_performance', { track: 5, slot: 1, inferred: true });
    check('inferred: true lists every kind', ['inferred', 'adjusted', 'infeasible', 'limited'].every((k) => all.entries?.some((e) => e.kind === k)), JSON.stringify(all.summary));

    // The module window lists the latest report (the check just made).
    await tool('module', { action: 'open_window', track: 5, chain: 0 });
    const win = page.locator(`[data-window]`, { has: page.locator('[data-reports]') }).first();
    await win.waitFor({ timeout: 5000 });
    await page.waitForFunction(() => document.querySelectorAll('[data-reports] [data-kind]').length >= 3);
    const listed = await ev(() => [...document.querySelectorAll('[data-reports] [data-kind]')].map((e) => [e.getAttribute('data-kind'), e.querySelector('.at')?.textContent]));
    check('the module window lists the latest report (kind, bar.beat, detail); inferred only counted', ['adjusted', 'infeasible', 'limited'].every((k) => listed.some(([x]) => x === k)) && !listed.some(([x]) => x === 'inferred') && listed.some(([k, at]) => k === 'infeasible' && at === '1.4'), JSON.stringify(listed));
    await page.locator('[data-reports] [data-show-inferred]').click();
    const kinds = await ev(() => [...document.querySelectorAll('[data-reports] [data-kind]')].map((e) => e.getAttribute('data-kind')));
    check('clicking the inferred count lists them too', ['inferred', 'adjusted', 'infeasible', 'limited'].every((k) => kinds.includes(k)), [...new Set(kinds)].join(','));
    await page.locator('[data-reports] [data-show-inferred]').click();
    // Put the window where the screenshot can hold it, away from the panes it would cover.
    await ev((id) => window.__wubl.moveWindow(id, { x: 380, y: 160, scale: 1.4 }), await ev(() => window.__wubl.windows.at(-1).id));
    await page.waitForTimeout(400);
    const box = await win.boundingBox();
    await page.screenshot({ path: join(SHOTS, 'device-window-report.png'), clip: { x: box.x - 12, y: box.y - 12, width: box.width + 24, height: box.height + 24 } });
    console.log('INFO  wrote docs/instruments/agent/device-window-report.png');

    // check_performance's answer, as the agent reads it.
    const shot = await context.newPage();
    await shot.setViewportSize({ width: 900, height: 900 });
    await shot.setContent(`<!doctype html><html><head><style>
      body{margin:0;background:#0A0A0C;color:#EDEDF0;font:13px/1.45 ui-monospace,'JetBrains Mono',monospace}
      .call{padding:14px 18px;border-bottom:1px solid #2A2A32;color:#9A9AA6} .call b{color:#3D7BFF}
      pre{margin:0;padding:14px 18px;white-space:pre-wrap;word-break:break-word}
      .k{color:#B4B4BE}.s{color:#1FD18A}.n{color:#FFD21F}.inf{color:#FF3DA8}.lim{color:#FF6B1A}.adj{color:#3D7BFF}
    </style></head><body><div class="call">agent → <b>check_performance</b> { "track": 5, "slot": 1 }</div><pre id="out"></pre></body></html>`);
    await shot.evaluate((json) => {
      const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
      const hl = esc(json)
        .replace(/"(\w+)":/g, '<span class="k">"$1"</span>:')
        .replace(/: "(infeasible)"/g, ': <span class="inf">"$1"</span>').replace(/: "(limited)"/g, ': <span class="lim">"$1"</span>').replace(/: "(adjusted)"/g, ': <span class="adj">"$1"</span>')
        .replace(/: (-?\d+(\.\d+)?)/g, ': <span class="n">$1</span>');
      document.getElementById('out').innerHTML = hl;
    }, JSON.stringify(assist, null, 2));
    const h = await shot.evaluate(() => document.body.scrollHeight);
    await shot.setViewportSize({ width: 900, height: Math.min(1800, h) });
    await shot.screenshot({ path: join(SHOTS, 'check-performance.png'), fullPage: true });
    await shot.close();
    console.log('INFO  wrote docs/instruments/agent/check-performance.png');

    // Playing keeps a report per track (from: play).
    await tool('transport', { action: 'launch_clip', track: 5, slot: 1 });
    await page.waitForFunction(() => { const s = window.__wubl; const id = s.project.tracks[4].instrument.id; return s.reportOf(id)?.source === 'play' && s.reportOf(id).summary.infeasible >= 1; }, null, { timeout: 15000 })
      .then(() => check('playing keeps a report on the track (from: play)', true), () => check('playing keeps a report on the track (from: play)', false));
    await tool('transport', { action: 'stop' });
    const kept = await tool('check_performance', { track: 5 });
    check('check_performance without a slot reads the kept report', kept.from === 'play' && kept.summary?.infeasible >= 1, JSON.stringify({ from: kept.from, summary: kept.summary }));

    // A render: render_preview mentions the infeasible and limited entries, placed by the render's bars.
    const rp = await tool('render_preview', { range: { clip: { track: 5, slot: 1 } }, stems: false });
    const perf = rp.performance?.find((p) => p.track === 5);
    check('render_preview mentions infeasible and limited entries (§13.2)', perf?.infeasible >= 1 && perf?.limited >= 1 && perf.first?.[0]?.bar === 1 && /check_performance/.test(rp.performance_note ?? ''), JSON.stringify(rp.performance ?? rp.thrown ?? rp).slice(0, 300));
    const st = await ev(() => { const s = window.__wubl; return s.reportOf(s.project.tracks[4].instrument.id)?.source; });
    check('a render keeps its report on the track (from: render)', st === 'render', st);
    // The check plays what playback and renders play: the same counts as the render of that clip (both ASSIST).
    const same = (a, b) => ['inferred', 'adjusted', 'infeasible', 'limited'].every((k) => a?.[k] === b?.[k]);
    const kr = await tool('check_performance', { track: 5 });
    check('the render reports what check_performance reported for the clip', kr.from === 'render' && same(kr.summary, assist.summary) && perf?.infeasible === assist.summary.infeasible && perf?.limited === assist.summary.limited && perf?.adjusted === assist.summary.adjusted, `render ${JSON.stringify(kr.summary)} check ${JSON.stringify(assist.summary)}`);
    await tool('render_preview', { range: { clip: { track: 5, slot: 1 } }, stems: false, fresh: true });
    const again = await tool('check_performance', { track: 5 });
    check('a second render keeps its own report, not the sum of both', again.from === 'render' && same(again.summary, assist.summary), JSON.stringify(again.summary));
    // After a render the live engine picks up again (a module may read starved for a moment).
    await page.waitForFunction((k) => window.__wubl.devices.find((d) => d.kind === k)?.status === 'streaming', loaded.kind, { timeout: 8000 }).catch(() => {});
    const status = await ev((k) => window.__wubl.devices.find((d) => d.kind === k)?.status, loaded.kind);
    check('REPORTER still streams (reports never fault it)', status === 'streaming', status);
    check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  } finally {
    await context.close();
  }
}
