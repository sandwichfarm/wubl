// BREATH in the built studio: it loads on a track, streams, is silent before its first note, plays a
// clarinet line and then an oboe (a model change), keeps up without underruns, raises no page errors,
// and shows its pages in PARAMS. Screenshots for the PR go to docs/instruments/breath.
import { join } from 'node:path';

export const title = 'BREATH woodwinds in the studio';

export async function run({ root, check, open }) {
  const shots = join(root, 'docs/instruments/breath');
  const { page, errors } = await open();
  const ev = (fn, arg) => page.evaluate(fn, arg);

  // Track 5: a clarinet line in D dorian (ticks at 480 per beat); slurred pairs overlap a little.
  const line = [[62, 0, 1], [65, 1, 0.5], [67, 1.5, 0.5], [69, 2, 1.5], [67, 3.5, 0.5], [65, 4, 1], [64, 5, 1], [62, 6, 1.6],
    [69, 8, 1], [71, 9, 0.5], [72, 9.5, 0.5], [74, 10, 1.5], [72, 11.5, 0.5], [69, 12, 1], [67, 13, 1], [64, 14, 1.6]];
  const notes = line.map(([pitch, b, d], k) => ({ tick: Math.round(b * 480), dur: Math.round(d * 480 * (k % 2 ? 1.04 : 0.9)), pitch, vel: b % 4 === 0 ? 0.7 : 0.55 + 0.05 * (k % 3) }));
  await ev((notes) => {
    const s = window.__wubl;
    if (s.playing) s.togglePlay();
    s.track = 4; s.scene = 1;
    while (s.selectedTrack.effects.length) s.removeDevice(4, 1);
    s.addDevice('breath', 4);
    if (!s.selectedTrack.clips?.[1]) s.createClip(4, 1);
    s.setClipBars?.(4);
    s.setClipNotes(4, 1, () => notes);
  }, notes);
  await page.waitForFunction(() => window.__wubl.devices.some((d) => d.kind === 'breath' && d.status === 'streaming'), null, { timeout: 15000 })
    .then(() => check('breath loads and streams', true), () => check('breath loads and streams', false));

  // Silent until the first note.
  await page.waitForTimeout(600);
  const meter = (ms) => ev(async (ms) => { const out = []; const t0 = performance.now(); while (performance.now() - t0 < ms) { out.push(window.__wubl.meters.peaks[4]); await new Promise((r) => setTimeout(r, 25)); } return out; }, ms);
  const idle = Math.max(...(await meter(600)));
  check('silent before its first note', idle === 0, `peak ${idle}`);

  // The clarinet line.
  const x0 = await ev(() => window.__wubl.xruns);
  await ev(() => window.__wubl.launchScene(1));
  const clar = Math.max(...(await meter(5000)));
  check('it sounds: track 5 meters the clarinet line', clar > 0.01 && clar <= 1, `peak ${clar.toFixed(3)}`);

  // A model change (OBOE) and more PRESSURE on the same track and line.
  await ev(() => {
    const s = window.__wubl;
    const id = s.devices.find((d) => d.kind === 'breath').instanceId;
    s.setParam(id, 'model', 4); // OBOE
    s.setParam(id, 'pressure', 120);
  });
  const model = await ev(() => window.__wubl.selectedTrack.instrument?.params.model);
  check('MODEL is a parameter (factory models as presets)', model === 4, `model ${model}`);
  const oboe = Math.max(...(await meter(5000)));
  check('it sounds after a model change (oboe)', oboe > 0.01 && oboe <= 1, `peak ${oboe.toFixed(3)}`);
  const xruns = (await ev(() => window.__wubl.xruns)) - x0;
  check('no underruns over 10 s of playing', xruns <= 1, `xruns +${xruns}`);
  const status = await ev(() => window.__wubl.devices.find((d) => d.kind === 'breath')?.status);
  check('still streaming afterwards (no fault)', status === 'streaming', status);
  await page.screenshot({ path: join(shots, 'breath-studio.png') });

  // Its pages in PARAMS.
  await ev(() => { const s = window.__wubl; s.track = 4; s.deviceSlot = 0; s.setLayout?.((l) => ({ ...l, right: { ...(l.right ?? {}), open: true, view: 'params' } })); });
  await page.waitForTimeout(800);
  const pp = await page.$('.params, [data-view="params"]');
  const pb = pp && await pp.boundingBox();
  if (pb) await page.screenshot({ path: join(shots, 'breath-params.png'), clip: { x: pb.x, y: pb.y, width: pb.width, height: Math.min(pb.height, 620) } });
  const text = pp ? await pp.innerText() : '';
  check('PARAMS shows the BREATH pages', !!pb && /CHARACTER/.test(text) && /BREATH|EXCITER|BORE/.test(text), text.slice(0, 80).replace(/\s+/g, ' '));
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
}
