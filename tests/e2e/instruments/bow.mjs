// BOW in the built studio: the module streams on a track, a slurred cello line sounds without underruns
// or page errors, its surface loads a factory instrument with one click (one undo step) and shows the
// bows, the full section plays, and a written note out of range reaches the studio as a performance
// report (protocol 0.5). Writes screenshots for the PR to docs/instruments/bow/.
import { join } from 'node:path';

export const title = 'BOW: bowed strings and ensembles';

export async function run({ root, check, open }) {
  const shots = join(root, 'docs/instruments/bow');
  const { page, errors } = await open();
  const ev = (fn, arg) => page.evaluate(fn, arg);

  // Track 5: a cello phrase, slurred in pairs, with one note below the cello (C1) for the report.
  const line = [[0, 50, 900], [960, 53, 900], [1920, 52, 1860], [3840, 55, 440], [4320, 57, 440], [4800, 59, 440], [5280, 60, 1820], [7200, 24, 400]];
  const notes = line.map(([tick, pitch, dur]) => ({ tick, dur, pitch, vel: 0.62 }));
  await ev((notes) => {
    const s = window.__wubl;
    if (s.playing) s.togglePlay();
    s.track = 4; s.scene = 1;
    while (s.selectedTrack.effects.length) s.removeDevice(4, 1);
    s.addDevice('bow', 4);
    if (!s.selectedTrack.clips?.[1]) s.createClip(4, 1);
    s.setClipBars?.(4);
    s.setClipNotes(4, 1, () => notes);
  }, notes);
  await page.waitForFunction(() => window.__wubl.devices.some((d) => d.kind === 'bow' && d.status === 'streaming'), null, { timeout: 15000 })
    .then(() => check('bow streams', true), () => check('bow streams', false));
  const id = await ev(() => window.__wubl.devices.find((d) => d.kind === 'bow')?.instanceId);
  const param = (pid) => ev(({ pid }) => window.__wubl.selectedTrack.instrument?.params[pid], { pid });

  // Open its window: the surface.
  await ev(() => { const s = window.__wubl; s.track = 4; s.deviceSlot = 0; s.setLayout((l) => ({ ...l, bottom: { open: true, view: 'chain', max: false } })); });
  await page.waitForTimeout(500);
  const tool = await page.$(`[data-card-win="${id}"]`);
  const tb = tool && await tool.boundingBox();
  if (tb) await page.mouse.click(tb.x + tb.width / 2, tb.y + tb.height / 2);
  await page.waitForTimeout(800);
  let sf = null;
  for (const f of page.frames()) { if (await f.evaluate(() => !!document.querySelector('.gb')).catch(() => false)) { sf = f; break; } }
  check('the bow surface opens in a window', !!sf);
  if (!sf) throw new Error('no bow surface');
  const fe = await sf.frameElement();
  const shot = async (name) => { const b = await fe.boundingBox(); await page.screenshot({ path: join(shots, name), clip: { x: b.x, y: b.y, width: b.width, height: b.height } }); };
  const click = async (sel) => { const b = await (await sf.$(sel)).boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(300); };

  // A factory instrument is one click and one undo step.
  const u0 = await ev(() => window.__wubl.undoCount);
  await click('button[data-preset="SOLO VIOLIN"]');
  await page.waitForTimeout(500);
  const u1 = await ev(() => window.__wubl.undoCount);
  check('SOLO VIOLIN loads its instrument', (await param('model')) === 0 && (await param('identity')) === 7, `model ${await param('model')}, identity ${await param('identity')}`);
  check('loading a factory instrument is one undo step', u1 === u0 + 1, `undo ${u0} → ${u1}`);
  await click('button[data-preset="SOLO CELLO"]');
  await page.waitForTimeout(400);

  // Sound and keeping up.
  await ev(() => window.__wubl.launchScene(1));
  await page.waitForTimeout(1500);
  const x0 = await ev(() => window.__wubl.xruns);
  const peaks = await ev(async () => { const out = []; const t0 = performance.now(); while (performance.now() - t0 < 5000) { out.push(window.__wubl.meters.peaks[4]); await new Promise((r) => setTimeout(r, 25)); } return out; });
  const xruns = (await ev(() => window.__wubl.xruns)) - x0;
  const peak = Math.max(...peaks);
  check('it sounds: track 5 meters the cello line', peak > 0.02 && peak <= 1, `peak ${peak.toFixed(3)}`);
  check('no underruns over 5 s with the surface open', xruns <= 1, `xruns +${xruns}`);
  const bowing = await sf.evaluate(() => { const c = document.querySelector('.bows canvas'); return !!c && c.width > 0; });
  check('the surface draws the bows', bowing);
  await shot('bow-surface.png');

  // The out-of-range C1 comes back as a performance report for the track (FREE plays as written: infeasible).
  const iid = await ev(() => window.__wubl.project.tracks[4].instrument.id);
  const rep = await page.waitForFunction((iid) => { const r = window.__wubl.reportOf?.(iid); return r && r.summary.infeasible >= 1 ? r.summary : null; }, iid, { timeout: 15000 })
    .then((h) => h.jsonValue(), () => null);
  check('a note below the cello is reported (infeasible, FREE)', !!rep, JSON.stringify(rep));

  // The full section: a chord divided among the families.
  await click('button[data-preset="STRINGS"]');
  await page.waitForTimeout(600);
  await ev(() => { const s = window.__wubl; if (s.playing) s.togglePlay(); s.setClipNotes(4, 1, () => [36, 48, 55, 64, 72, 79].map((pitch, k) => ({ tick: 0, dur: 3600, pitch, vel: 0.6 + 0.03 * k }))); });
  await page.waitForTimeout(400);
  await ev(() => window.__wubl.launchScene(1));
  await page.waitForTimeout(1000);
  await shot('bow-surface-section.png');
  const x1 = await ev(() => window.__wubl.xruns);
  const sect = await ev(async () => { let m = 0; const t0 = performance.now(); while (performance.now() - t0 < 3000) { m = Math.max(m, window.__wubl.meters.peaks[4]); await new Promise((r) => setTimeout(r, 25)); } return m; });
  check('the full section sounds and keeps up', sect > 0.02 && (await ev(() => window.__wubl.xruns)) - x1 <= 1, `peak ${sect.toFixed(3)}`);

  // The pages in PARAMS.
  await ev(() => { const s = window.__wubl; s.setLayout?.((l) => ({ ...l, right: { ...(l.right ?? {}), open: true, view: 'params' } })); });
  await page.waitForTimeout(600);
  const pp = await page.$('.params, [data-view="params"]');
  const pb = pp && await pp.boundingBox();
  if (pb) await page.screenshot({ path: join(shots, 'bow-params.png'), clip: { x: pb.x, y: pb.y, width: pb.width, height: Math.min(pb.height, 620) } });
  check('PARAMS shows the bow pages', !!pb);
  await page.screenshot({ path: join(shots, 'bow-studio.png') });
  if (await ev(() => window.__wubl.playing)) await ev(() => window.__wubl.togglePlay());

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
}
