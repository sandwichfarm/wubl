// BRASS in the built studio: it loads on a track, streams, is silent before its first note, plays a horn
// line and then the four-horn chord (a model change), keeps up without underruns, raises no page errors,
// and shows its pages in PARAMS. Screenshots for the PR go to docs/instruments/brass.
import { join } from 'node:path';

export const title = 'BRASS horns and brass sections in the studio';

export async function run({ root, check, open }) {
  const shots = join(root, 'docs/instruments/brass');
  const { page, errors } = await open();
  const ev = (fn, arg) => page.evaluate(fn, arg);

  // Track 5: BRASS (DISTANT HORN) playing a horn call (ticks at 480 per beat).
  const line = [[57, 0, 1], [62, 1, 1], [65, 2, 2], [64, 4, 0.5], [62, 4.5, 2.5], [62, 8, 0.4], [62, 8.5, 0.4], [57, 9, 3]];
  const notes = line.map(([pitch, b, d], k) => ({ tick: Math.round(b * 480), dur: Math.round(d * 480 * 0.95), pitch, vel: 0.5 + 0.05 * (k % 3) }));
  await ev((notes) => {
    const s = window.__wubl;
    if (s.playing) s.togglePlay();
    s.track = 4; s.scene = 1;
    while (s.selectedTrack.effects.length) s.removeDevice(4, 1);
    s.addDevice('brass', 4);
    if (!s.selectedTrack.clips?.[1]) s.createClip(4, 1);
    s.setClipBars?.(4);
    s.setClipNotes(4, 1, () => notes);
  }, notes);
  await page.waitForFunction(() => window.__wubl.devices.some((d) => d.kind === 'brass' && d.status === 'streaming'), null, { timeout: 15000 })
    .then(() => check('brass loads and streams', true), () => check('brass loads and streams', false));

  // Silent until the first note.
  await page.waitForTimeout(600);
  const meter = (ms) => ev(async (ms) => { const out = []; const t0 = performance.now(); while (performance.now() - t0 < ms) { out.push(window.__wubl.meters.peaks[4]); await new Promise((r) => setTimeout(r, 25)); } return out; }, ms);
  const idle = Math.max(...(await meter(600)));
  check('silent before its first note', idle === 0, `peak ${idle}`);

  // The horn call.
  const x0 = await ev(() => window.__wubl.xruns);
  await ev(() => window.__wubl.launchScene(1));
  const horn = Math.max(...(await meter(5000)));
  check('it sounds: track 5 meters the horn call', horn > 0.003 && horn <= 1, `peak ${horn.toFixed(3)}`);

  // A model change (FOUR HORNS) and the §12.13 chord: F4 D4 A3 D3.
  const chord = [65, 62, 57, 50].map((pitch) => ({ tick: 0, dur: 480 * 7, pitch, vel: 0.6 }));
  await ev((chord) => {
    const s = window.__wubl;
    const id = s.devices.find((d) => d.kind === 'brass').instanceId;
    s.setParam(id, 'model', 1); // FOUR HORNS
    s.setClipNotes(4, 1, () => chord);
  }, chord);
  const model = await ev(() => window.__wubl.selectedTrack.instrument?.params.model);
  check('MODEL is a parameter (factory models as presets)', model === 1, `model ${model}`);
  const four = Math.max(...(await meter(5000)));
  check('it sounds after a model change (four horns)', four > 0.003 && four <= 1, `peak ${four.toFixed(3)}`);
  const xruns = (await ev(() => window.__wubl.xruns)) - x0;
  check('no underruns over 10 s of playing', xruns <= 1, `xruns +${xruns}`);
  const status = await ev(() => window.__wubl.devices.find((d) => d.kind === 'brass')?.status);
  check('still streaming afterwards (no fault)', status === 'streaming', status);
  await page.screenshot({ path: join(shots, 'brass-studio.png') });

  // Its pages in PARAMS.
  await ev(() => { const s = window.__wubl; s.track = 4; s.deviceSlot = 0; s.setLayout?.((l) => ({ ...l, right: { ...(l.right ?? {}), open: true, view: 'params' } })); });
  await page.waitForTimeout(800);
  const pp = await page.$('.params, [data-view="params"]');
  const pb = pp && await pp.boundingBox();
  if (pb) await page.screenshot({ path: join(shots, 'brass-params.png'), clip: { x: pb.x, y: pb.y, width: pb.width, height: Math.min(pb.height, 620) } });
  const text = pp ? await pp.innerText() : '';
  check('PARAMS shows the BRASS pages', !!pb && /CHARACTER/.test(text) && /LIPS|BORE|BELL/.test(text), text.slice(0, 80).replace(/\s+/g, ' '));
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
}
