// *Where the River Widens* (LI-001 §18) in the built studio: the song file opens through FILE → Open in a fresh
// profile; it uses only the six instruments (no effects anywhere, §18.2); every instrument streams; check_performance
// runs on every clip (the report goes to docs/instruments/river/check-performance.json) and nothing in it is
// `adjusted`; then, section by section, the song plays from that section and module_health listen hears every
// instrument that plays there. Screenshot: docs/instruments/river/river-timeline.png. Never opens a visible window.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const title = 'Where the River Widens: the reference composition opens and every instrument sounds';

const SIX = ['piano', 'bow', 'breath', 'gut', 'skin', 'brass'];
const BAR = 3840;
/** Where to listen in each section (0-based bar) and which tracks play there (names). */
const LISTEN = [
  { section: 'SOURCE', bar: 0, tracks: ['FELT'] },
  { section: 'CURRENT', bar: 8, tracks: ['FELT', 'BASS', 'DRUMS'] },
  { section: 'BEND', bar: 16, tracks: ['CELLO'] },
  { section: 'BEND', bar: 20, tracks: ['BASS CL'] },
  { section: 'WIDENING', bar: 36, tracks: ['FELT', 'BASS', 'DRUMS', 'STRINGS'] },
  { section: 'WIDENING', bar: 52, tracks: ['FELT', 'BASS', 'DRUMS', 'STRINGS', 'HORNS'] },
  { section: 'WIDENING', bar: 32, tracks: ['HORNS', 'BASS', 'DRUMS'] },
  { section: 'WIDENING', bar: 40, tracks: ['BASS CL', 'STRINGS'] },
  { section: 'MOUTH', bar: 56, tracks: ['FELT'] },
  { section: 'MOUTH', bar: 57, tracks: ['HORN'] },
];

export async function run({ url, root, browser, check }) {
  const dir = join(root, 'docs/instruments/river');
  const song = join(dir, 'where-the-river-widens.wubl.json');
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    // A stand-in model context, so the agent tools can be called as a connected agent would.
    await page.addInitScript(() => { const tools = new Map(); window.__mc = { tools }; document.modelContext = { registerTool(t) { tools.set(t.name, t); return Promise.resolve(); } }; });
    await page.goto(`${url}?starter`);
    await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); indexedDB.deleteDatabase('wubl-modules'); localStorage.clear(); });
    await page.reload();
    await page.mouse.click(700, 450);
    await page.waitForFunction(() => window.__wubl?.devices.length > 0 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 });
    const ev = (fn, arg) => page.evaluate(fn, arg);

    // FILE → Open.
    await page.locator('input[type=file][accept*=".zip"]').setInputFiles(song);
    await page.waitForFunction(() => window.__wubl.project.name === 'Where the River Widens', null, { timeout: 10000 })
      .then(() => check('the song file opens', true), () => check('the song file opens', false));
    const shape = await ev(() => {
      const p = window.__wubl.project;
      return {
        bpm: p.bpm,
        tracks: p.tracks.map((t) => ({ name: t.name, kind: t.instrument?.kind ?? null, effects: t.effects.length, clips: t.slots.filter(Boolean).length })),
        master: (p.masterEffects ?? []).length, returns: (p.returns ?? []).reduce((n, r) => n + r.effects.length, 0),
        markers: (p.arrangement?.markers ?? []).map((m) => m.name).join(' '),
      };
    });
    const kinds = shape.tracks.map((t) => t.kind).filter(Boolean);
    check('the six instruments, and only them (§18)', kinds.every((k) => SIX.includes(k)) && SIX.every((k) => kinds.includes(k)), [...new Set(kinds)].join(','));
    check('every track has its instrument', shape.tracks.every((t) => t.kind), shape.tracks.filter((t) => !t.kind).map((t) => t.name).join(', '));
    check('no effects on any track, return or the master (§18.2)', shape.tracks.every((t) => t.effects === 0) && shape.master === 0 && shape.returns === 0);
    check('five sections on the timeline', shape.markers === 'SOURCE CURRENT BEND WIDENING MOUTH', shape.markers);
    await page.waitForFunction((n) => window.__wubl.project.tracks.filter((t) => t.instrument).every((t) => window.__wubl.devices.some((d) => d.instanceId === t.instrument.id && d.status === 'streaming')), null, { timeout: 30000 })
      .then(() => check(`every instrument streams (${kinds.length})`, true), () => check(`every instrument streams (${kinds.length})`, false));

    // The agent's tools.
    await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
    await page.locator('[data-agent] details.set summary', { hasText: 'CONNECT AN AGENT' }).click();
    await page.locator('[data-webmcp-on]').click();
    await page.waitForFunction(() => window.__mc.tools.size > 0);
    const tool = async (name, input, playFrom = null) => {
      const out = await ev(async ([n, i, tick]) => {
        try {
          const s = window.__wubl;
          if (tick !== null) {
            if (s.studio.scheduler.playing) s.togglePlay();
            s.seek(tick);
          }
          // module_health opens its capture synchronously, before waiting for the audio.
          const result = window.__mc.tools.get(`wubl_${n}`).execute(i);
          if (tick !== null) s.togglePlay();
          return await result;
        } catch (e) {
          return JSON.stringify({ thrown: String(e?.message ?? e) });
        }
      }, [name, input, playFrom]);
      try { return JSON.parse(out); } catch { return { raw: String(out) }; }
    };

    // check_performance on every clip.
    const checks = [];
    for (const [i, t] of shape.tracks.entries()) {
      if (!t.kind) continue;
      const slots = await ev((i) => window.__wubl.project.tracks[i].slots.map((c, s) => (c ? s + 1 : 0)).filter(Boolean), i);
      for (const slot of slots) {
        const r = await tool('check_performance', { track: i + 1, slot, limit: 200 });
        checks.push({ track: i + 1, name: t.name, module: t.kind, slot, clip: r.clip, reports: r.reports !== false, summary: r.summary, checked_seconds: r.checked_seconds, entries: r.entries ?? [], ...(r.thrown || r.error ? { error: r.thrown ?? r.error } : {}) });
      }
    }
    writeFileSync(join(dir, 'check-performance.json'), `${JSON.stringify({ song: 'where-the-river-widens.wubl.json', note: 'check_performance on every clip, in the built studio (tests/e2e/instruments/river.mjs)', clips: checks }, null, 2)}\n`);
    const line = (c) => `${c.name} ${c.clip}: ${c.summary ? Object.entries(c.summary).map(([k, v]) => `${k} ${v}`).join(', ') : c.error ?? 'no summary'}`;
    for (const c of checks) console.log(`      ${line(c)}`);
    check('check_performance ran on every clip', checks.length > 0 && checks.every((c) => c.summary && !c.error), `${checks.length} clips`);
    check('every instrument reports (protocol 0.6)', checks.every((c) => c.reports));
    const adjusted = checks.filter((c) => (c.summary?.adjusted ?? 0) > 0);
    check('no clip needs an adjustment to be playable (§18.2)', adjusted.length === 0, adjusted.map(line).join(' | '));
    const infeasible = checks.filter((c) => (c.summary?.infeasible ?? 0) > 0);
    check('nothing written is infeasible for its player', infeasible.length === 0, infeasible.map(line).join(' | '));

    // Listen, section by section.
    await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: false, view: null } })));
    const x0 = await ev(() => window.__wubl.xruns);
    for (const w of LISTEN) {
      const want = w.tracks;
      const r = await tool('module_health', { action: 'listen', seconds: 4 }, w.bar * BAR);
      const rows = (r.tracks ?? []).filter((x) => want.includes(x.name));
      const heard = rows.filter((x) => x.verdict === 'sounding' && x.notes_in > 0);
      check(`${w.section} (bar ${w.bar + 1}): ${want.join(', ')} sound${want.length === 1 ? 's' : ''}`, heard.length === want.length, rows.map((x) => `${x.name} ${x.verdict} ${x.notes_in} notes ${x.out_dbfs ?? '—'} dBFS`).join(' | ') || JSON.stringify(r).slice(0, 200));
    }
    await ev(() => { const s = window.__wubl; if (s.playing) s.togglePlay(); });
    const xruns = (await ev(() => window.__wubl.xruns)) - x0;
    console.log(`      underruns while listening: ${xruns}`);
    const health = await tool('module_health', {});
    check('every module still running afterwards', !/not running/.test(health.summary ?? ''), health.summary);

    // The timeline with the piece.
    await ev(() => { const s = window.__wubl; s.usePreset('ARRANGE'); s.seek(24 * 3840); });
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(dir, 'river-timeline.png') });
    check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  } finally {
    await context.close();
  }
}
