// SKIN (LI-001 chapter 11) in the built studio: the kit loads on a track, plays the §11.19 success-test pattern
// from a clip with no underruns or page errors, a factory kit is one click and one undo step, and the screenshots
// for the PR are written to docs/instruments/skin/ (the surface, the PARAMS pages, the studio).
import { join } from 'node:path';

export const title = 'SKIN: the kit and the drummer in the studio';

const PATTERN = {
  36: ['X..... ...... X..... ..o...', 0.86, 0.5], // KICK
  37: ['...... X..... ...... X.....', 0.82, 0.82], // SNARE
  g: ['....o. ....o. ...o.. ....o.', 0.2, 0.2], // GHOST (snare)
  49: ['x.x.xx x.x.x. x.x.xx x.x.x.', 0.55, 0.55], // SHAKER
  53: ['.....x ...... ..x... ......', 0.5, 0.5], // WOOD
};

function notes() {
  const out = [];
  for (let bar = 0; bar < 2; bar++) {
    for (const [key, [line, loud, soft]] of Object.entries(PATTERN)) {
      const pitch = key === 'g' ? 37 : Number(key);
      [...line.replace(/ /g, '')].forEach((c, i) => { if (c !== '.') out.push({ tick: bar * 3840 + i * 160, dur: 120, pitch, vel: c === 'o' || c === 'x' ? soft : loud }); });
    }
  }
  return out;
}

export async function run({ url, root, browser, check, open }) {
  const shots = join(root, 'docs/instruments/skin');
  const { page, errors } = await open();
  const ev = (fn, arg) => page.evaluate(fn, arg);

  await ev((n) => {
    const s = window.__wubl;
    if (s.playing) s.togglePlay();
    s.track = 4; s.scene = 1;
    while (s.selectedTrack.effects.length) s.removeDevice(4, 1);
    s.addDevice('skin', 4);
    if (!s.selectedTrack.clips?.[1]) s.createClip(4, 1);
    s.setClipBars?.(2);
    s.setClipNotes(4, 1, () => n);
  }, notes());
  await page.waitForFunction(() => window.__wubl.devices.some((d) => d.kind === 'skin' && d.status === 'streaming'), null, { timeout: 20000 })
    .then(() => check('skin streams', true), () => check('skin streams', false));
  const dev = await ev(() => { const d = window.__wubl.devices.find((x) => x.kind === 'skin'); return d && { id: d.instanceId, voices: d.hello?.voices, protocol: d.hello?.protocol, perf: !!d.hello?.performance, reports: d.hello?.reports }; });
  check('its hello maps twenty voices from note 36, the first eight as the drums device', dev?.voices?.length === 20 && dev.voices.slice(0, 8).join(' ') === 'KICK SNARE CH OH CLAP RIM TOM PERC', dev?.voices?.slice(0, 8).join(' '));
  check('its hello declares performance and reports (protocol 0.5)', dev?.perf === true && dev?.reports === true, `${dev?.protocol}`);
  const param = (pid) => ev(({ pid }) => window.__wubl.selectedTrack.instrument?.params[pid], { pid });

  // Its window.
  await ev(() => { const s = window.__wubl; s.track = 4; s.deviceSlot = 0; s.setLayout((l) => ({ ...l, bottom: { open: true, view: 'chain', max: false } })); });
  await page.waitForTimeout(500);
  const tool = await page.$(`[data-card-win="${dev?.id}"]`);
  const tb = tool && await tool.boundingBox();
  if (tb) await page.mouse.click(tb.x + tb.width / 2, tb.y + tb.height / 2);
  await page.waitForTimeout(800);
  let sf = null;
  for (const f of page.frames()) { if (await f.evaluate(() => !!document.querySelector('.sk')).catch(() => false)) { sf = f; break; } }
  check('the SKIN surface opens in a window', !!sf);
  if (!sf) throw new Error('no skin surface');
  const fe = await sf.frameElement();
  const click = async (sel) => { const b = await (await sf.$(sel)).boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(300); };

  // A factory kit is one click and one undo step.
  const u0 = await ev(() => window.__wubl.undoCount);
  await click('button[data-preset="SMALL HOURS"]');
  await page.waitForTimeout(500);
  const u1 = await ev(() => window.__wubl.undoCount);
  check('SMALL HOURS loads its kit', (await param('model')) === 0, `model ${await param('model')}`);
  check('loading a factory kit is one undo step', u1 === u0 + 1, `undo ${u0} → ${u1}`);
  await click('button[data-preset="DUST & SKIN"]');
  check('DUST & SKIN is back', (await param('model')) === 3, `model ${await param('model')}`);

  // Sound, keeping up.
  await ev(() => window.__wubl.launchScene(1));
  await page.waitForTimeout(2000);
  const x0 = await ev(() => window.__wubl.xruns);
  const peaks = await ev(async () => { const out = []; const t0 = performance.now(); while (performance.now() - t0 < 5000) { out.push(window.__wubl.meters.peaks[4]); await new Promise((r) => setTimeout(r, 25)); } return out; });
  const xruns = (await ev(() => window.__wubl.xruns)) - x0;
  const peak = Math.max(...peaks);
  const quiet = peaks.filter((p) => p < 0.002).length / peaks.length;
  check('it sounds: track 5 meters the §11.19 groove', peak > 0.02 && peak <= 1, `peak ${peak.toFixed(3)}`);
  check('the groove keeps sounding (not one hit)', quiet < 0.5, `${(quiet * 100).toFixed(0)}% of meter reads near silence`);
  check('no underruns over 5 s with the surface open', xruns <= 1, `xruns +${xruns}`);
  const b = await fe.boundingBox();
  await page.screenshot({ path: join(shots, 'skin-surface.png'), clip: { x: b.x, y: b.y, width: b.width, height: b.height } });

  // The pages in PARAMS.
  await ev(() => { const s = window.__wubl; s.setLayout?.((l) => ({ ...l, right: { ...(l.right ?? {}), open: true, view: 'params' } })); });
  await page.waitForTimeout(600);
  const pp = await page.$('.params, [data-view="params"]');
  const pb = pp && await pp.boundingBox();
  if (pb) await page.screenshot({ path: join(shots, 'skin-params.png'), clip: { x: pb.x, y: pb.y, width: pb.width, height: Math.min(pb.height, 620) } });
  check('PARAMS shows the SKIN pages', !!pb);
  const pageText = pb ? await pp.innerText() : '';
  check('PARAMS lists the CHARACTER page first', /CHARACTER/.test(pageText) && /WARMTH/.test(pageText), pageText.slice(0, 80).replace(/\s+/g, ' '));
  await page.screenshot({ path: join(shots, 'skin-studio.png') });
  console.log('INFO  wrote docs/instruments/skin/skin-surface.png, skin-params.png, skin-studio.png');

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

  await agentCheck({ url, browser, check });
}

/**
 * The agent checks a part with SKIN (protocol 0.5): a HUMAN drummer asked for four hand strokes at once on
 * bar 2 beat 3 leaves some out, and the report places them there (bars and beats from the clip start).
 */
async function agentCheck({ url, browser, check }) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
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
    await ev(() => { const s = window.__wubl; if (s.playing) s.togglePlay(); s.track = 4; while (s.selectedTrack.effects.length) s.removeDevice(4, 1); s.addDevice('skin', 4); });
    await page.waitForFunction(() => window.__wubl.devices.some((d) => d.kind === 'skin' && d.status === 'streaming'), null, { timeout: 20000 });
    await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
    await page.locator('[data-agent] details.set summary', { hasText: 'CONNECT AN AGENT' }).click();
    await page.locator('[data-webmcp-on]').click();
    await page.waitForFunction(() => window.__mc.tools.size > 0);
    const tool = async (name, input) => {
      const out = await ev(async ([n, i]) => { try { return await window.__mc.tools.get(`wubl_${n}`).execute(i); } catch (e) { return JSON.stringify({ thrown: String(e?.message ?? e) }); } }, [name, input]);
      try { return JSON.parse(out); } catch { return { raw: String(out) }; }
    };
    const desc = await tool('describe_module', { track: 5, chain: 0 });
    check('describe_module shows SKIN\'s performance', desc.performance?.reports === true && desc.performance?.performer?.mode === 'FREE', JSON.stringify(desc.performance ?? {}).slice(0, 160));
    await tool('set_param', { track: 5, chain: 0, param: 'performer', value: 2 });
    const part = [
      { start: 1, length: 0.25, pitch: 36, velocity: 0.8 }, { start: 2, length: 0.25, pitch: 37, velocity: 0.8 },
      ...[38, 37, 42, 46].map((pitch) => ({ start: 6, length: 0.25, pitch, velocity: 0.7 })),
    ];
    const wc = await tool('write_clip', { track: 5, slot: 2, bars: 2, notes: part });
    check('write_clip writes the part', wc.ok === true, JSON.stringify(wc).slice(0, 120));
    const r = await tool('check_performance', { track: 5, slot: 2 });
    const adj = (r.entries ?? []).filter((e) => e.kind === 'adjusted');
    console.log(`INFO  check_performance: ${JSON.stringify(r.summary)} ${adj.map((e) => `${e.bar}.${e.beat} ${e.note}: ${e.detail}`).join(' | ')}`);
    check('HUMAN: the four-hand chord is adjusted, and each entry says so', adj.length > 0 && adj.every((e) => e.mode === 'HUMAN'), JSON.stringify(r.summary));
    check('the entries sit where the chord was written (bar 2, beat 3)', adj.length > 0 && adj.every((e) => e.bar === 2 && e.beat === 3), adj.map((e) => `${e.bar}.${e.beat}`).join(' '));
    check('no page errors (agent check)', errors.length === 0, errors.slice(0, 3).join(' | '));
  } finally {
    await context.close();
  }
}
