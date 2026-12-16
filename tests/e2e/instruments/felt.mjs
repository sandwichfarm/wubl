// FELT (LI-001 chapter 07) is the piano device: it loads in the built studio, plays the §7.10 phrase at a
// low velocity (it sounds, keeps up, no page errors), its surface loads each of the eight §7.9 models with
// one click, QUALITY is a parameter on its OUTPUT page that moves without a fault, and screenshots for the
// PR go to docs/instruments/felt. Headless only.
import { join } from 'node:path';

export const title = 'FELT: the piano with QUALITY, AGE and the eight models';

const MODELS = ['MIDNIGHT UPRIGHT', 'FELT STUDIO', 'CHAMBER GRAND', 'CONCERT GRAND II', 'OLD IVORY', 'NORDIC GRAND', 'DARK WALNUT', 'PREPARED FELT'];

export async function run({ root, check, open }) {
  const shots = join(root, 'docs/instruments/felt');
  const { page, errors } = await open();
  const ev = (fn, arg) => page.evaluate(fn, arg);

  // Track 5: the success-test phrase (D2, A4, D5, E5, F5, E5), quiet, a beat apart, then a pedalled chord.
  const phrase = [38, 69, 74, 76, 77, 76].map((p, k) => ({ tick: k * 480, dur: 440, pitch: p, vel: 0.22 }));
  const chord = [38, 50, 57, 62, 65].map((p, k) => ({ tick: 3 * 1920 + k * 30, dur: 1800, pitch: p, vel: 0.4 }));
  await ev((notes) => {
    const s = window.__wubl;
    if (s.playing) s.togglePlay();
    s.track = 4; s.scene = 1;
    while (s.selectedTrack.effects.length) s.removeDevice(4, 1);
    s.addDevice('piano', 4);
    if (!s.selectedTrack.clips?.[1]) s.createClip(4, 1);
    s.setClipBars?.(4);
    s.setClipNotes(4, 1, () => notes);
  }, [...phrase, ...chord]);
  await page.waitForFunction(() => window.__wubl.devices.some((d) => d.kind === 'piano' && d.status === 'streaming'), null, { timeout: 15000 })
    .then(() => check('the piano streams', true), () => check('the piano streams', false));
  const id = await ev(() => window.__wubl.devices.find((d) => d.kind === 'piano')?.instanceId);
  const param = (pid) => ev(({ pid }) => window.__wubl.selectedTrack.instrument?.params[pid], { pid });
  const hello = await ev((id) => { const s = window.__wubl; const ref = s.selectedTrack.instrument; return s.hello?.(ref) ?? null; }, id);
  if (hello) {
    const q = hello.params.find((p) => p.id === 'quality');
    check('QUALITY is declared: SKETCH / PLAY / RENDER, default PLAY', !!q && q.default === 1 && q.options?.join() === 'SKETCH,PLAY,RENDER');
    check('QUALITY sits on the OUTPUT page', hello.pages.find((p) => p.name === 'OUTPUT')?.params.includes('quality') === true);
    check('the page names are unchanged', hello.pages.map((p) => p.name).join() === 'CHARACTER,STRINGS,BODY,MECHANICS,PERFORMANCE,RECORDING,PEDALS,TUNING,VOICING,OUTPUT', hello.pages.map((p) => p.name).join());
  } else check('the piano hello is readable', false);

  // Silent before the first note.
  await page.waitForTimeout(500);
  const meter = (ms) => ev(async (ms) => { const out = []; const t0 = performance.now(); while (performance.now() - t0 < ms) { out.push(window.__wubl.meters.peaks[4]); await new Promise((r) => setTimeout(r, 25)); } return out; }, ms);
  const idle = Math.max(...(await meter(500)));
  check('silent before its first note', idle === 0, `peak ${idle}`);

  // Open its window (the surface).
  await ev(() => { const s = window.__wubl; s.track = 4; s.deviceSlot = 0; s.setLayout((l) => ({ ...l, bottom: { open: true, view: 'chain', max: false } })); });
  await page.waitForTimeout(500);
  const tool = await page.$(`[data-card-win="${id}"]`);
  const tb = tool && await tool.boundingBox();
  if (tb) await page.mouse.click(tb.x + tb.width / 2, tb.y + tb.height / 2);
  await page.waitForTimeout(800);
  let sf = null;
  for (const f of page.frames()) { if (await f.evaluate(() => !!document.querySelector('.gp')).catch(() => false)) { sf = f; break; } }
  check('the piano surface opens in a window', !!sf);
  if (sf) {
    const click = async (sel) => { const el = await sf.$(sel); if (!el) return false; const b = await el.boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(250); return true; };
    const found = [];
    for (const m of MODELS) if (await sf.$(`button[data-preset="${m}"]`)) found.push(m);
    check('the surface offers all eight FELT models', found.length === 8, `${found.length}/8`);
    await click('button[data-preset="OLD IVORY"]');
    check('OLD IVORY loads its instrument (AGE 90)', (await param('age')) === 90, `age ${await param('age')}`);
    await click('button[data-preset="CHAMBER GRAND"]');
    check('CHAMBER GRAND loads its instrument', (await param('size')) === 60 && (await param('serial')) === 52, `size ${await param('size')}, serial ${await param('serial')}`);
    const pre = await sf.evaluate(() => document.querySelector('.pre')?.textContent);
    check('the surface names the model in use', pre === 'CHAMBER GRAND', pre);
  }

  // Play it, QUALITY moving underneath: no fault, no underruns, it sounds at a low velocity.
  const x0 = await ev(() => window.__wubl.xruns);
  await ev(() => window.__wubl.launchScene(1));
  await page.waitForTimeout(1200);
  await ev(({ id }) => window.__wubl.setParam(id, 'quality', 0), { id });
  const a = await meter(1500);
  await ev(({ id }) => window.__wubl.setParam(id, 'quality', 2), { id });
  const b = await meter(3500);
  const xruns = (await ev(() => window.__wubl.xruns)) - x0;
  const peak = Math.max(...a, ...b);
  check('it sounds: the quiet phrase and chord meter on track 5', peak > 0.002 && peak <= 1, `peak ${peak.toFixed(4)}`);
  check('QUALITY follows the parameter', (await param('quality')) === 2, `${await param('quality')}`);
  check('no underruns over 5 s, QUALITY switched SKETCH → RENDER mid-phrase', xruns <= 1, `xruns +${xruns}`);
  const status = await ev(() => window.__wubl.devices.find((d) => d.kind === 'piano')?.status);
  check('still streaming afterwards (no fault)', status === 'streaming', status);
  await ev(({ id }) => window.__wubl.setParam(id, 'quality', 1), { id });

  if (sf) {
    const fe = await sf.frameElement();
    const fb = await fe.boundingBox();
    if (fb) await page.screenshot({ path: join(shots, 'felt-surface.png'), clip: { x: fb.x, y: fb.y, width: fb.width, height: fb.height } });
  }

  // PARAMS with the OUTPUT page lit (Q W E R on VOLUME, VOICES, SERIAL NO, QUALITY).
  await ev(() => { const s = window.__wubl; s.deviceSlot = 0; s.page = 9; s.setLayout?.((l) => ({ ...l, right: { ...(l.right ?? {}), open: true, view: 'params' } })); });
  await page.waitForTimeout(600);
  await page.evaluate(() => { const row = [...document.querySelectorAll('.params .row')].find((r) => r.getAttribute('aria-label') === 'QUALITY'); row?.scrollIntoView({ block: 'center' }); });
  await page.waitForTimeout(300);
  const qrow = await page.$('.params .row[aria-label="QUALITY"]');
  check('PARAMS shows QUALITY', !!qrow);
  const pp = await page.$('.params');
  const pb = pp && await pp.boundingBox();
  const qb = qrow && await qrow.boundingBox();
  if (pb && qb) { const bottom = Math.min(pb.y + pb.height, qb.y + qb.height + 8); const top = Math.max(pb.y, bottom - 640); await page.screenshot({ path: join(shots, 'felt-params.png'), clip: { x: pb.x, y: top, width: pb.width, height: bottom - top } }); }
  await page.screenshot({ path: join(shots, 'felt-studio.png') });

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
}
