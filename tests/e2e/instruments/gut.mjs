// GUT in the built studio: it loads on a track, streams, is silent before its first note, plays a bass
// line and then a strummed guitar (a model change), keeps up without underruns, raises no page errors,
// and shows its pages in PARAMS. Screenshots for the PR go to docs/instruments/gut.
import { join } from 'node:path';

export const title = 'GUT plucked strings in the studio';

export async function run({ root, check, open }) {
  const shots = join(root, 'docs/instruments/gut');
  const { page, errors } = await open();
  const ev = (fn, arg) => page.evaluate(fn, arg);

  // Track 5: GUT playing the D minor bass line (ticks at 480 per beat).
  const line = [[38, 0, 1.5], [33, 1.5, 0.5], [36, 2, 0.5], [38, 2.5, 1.5], [34, 4, 1.25], [41, 5.25, 1.25], [38, 6.5, 1.5],
    [33, 8, 1.5], [36, 9.5, 0.5], [40, 10, 0.5], [41, 10.5, 1.5], [36, 12, 1.5], [31, 13.5, 1], [36, 14.5, 1.5]];
  const notes = line.map(([pitch, b, d], k) => ({ tick: Math.round(b * 480), dur: Math.round(d * 480 * 0.92), pitch, vel: b % 4 === 0 ? 0.72 : 0.55 + 0.05 * (k % 3) }));
  await ev((notes) => {
    const s = window.__wubl;
    if (s.playing) s.togglePlay();
    s.track = 4; s.scene = 1;
    while (s.selectedTrack.effects.length) s.removeDevice(4, 1);
    s.addDevice('gut', 4);
    if (!s.selectedTrack.clips?.[1]) s.createClip(4, 1);
    s.setClipBars?.(4);
    s.setClipNotes(4, 1, () => notes);
  }, notes);
  await page.waitForFunction(() => window.__wubl.devices.some((d) => d.kind === 'gut' && d.status === 'streaming'), null, { timeout: 15000 })
    .then(() => check('gut loads and streams', true), () => check('gut loads and streams', false));

  // Silent until the first note.
  await page.waitForTimeout(600);
  const meter = (ms) => ev(async (ms) => { const out = []; const t0 = performance.now(); while (performance.now() - t0 < ms) { out.push(window.__wubl.meters.peaks[4]); await new Promise((r) => setTimeout(r, 25)); } return out; }, ms);
  const idle = Math.max(...(await meter(600)));
  check('silent before its first note', idle === 0, `peak ${idle}`);

  // The bass line.
  const x0 = await ev(() => window.__wubl.xruns);
  await ev(() => window.__wubl.launchScene(1));
  const bass = Math.max(...(await meter(5000)));
  check('it sounds: track 5 meters the bass line', bass > 0.01 && bass <= 1, `peak ${bass.toFixed(3)}`);

  // A model change (STEEL FOLK) and a strummed progression on the same track.
  const chords = [[50, 57, 62, 65], [46, 53, 58, 62], [41, 48, 53, 57, 60], [48, 52, 55, 60, 64]];
  const strums = chords.flatMap((ch, i) => [0, 1, 1.5, 2.5, 3, 3.5].flatMap((b) => ch.map((pitch) => ({ tick: Math.round((i * 4 + b) * 480), dur: 200, pitch, vel: b === 0 ? 0.7 : 0.55 }))));
  await ev((strums) => {
    const s = window.__wubl;
    const id = s.devices.find((d) => d.kind === 'gut').instanceId;
    s.setParam(id, 'model', 9); // STEEL FOLK
    s.setParam(id, 'strum', 40);
    s.setClipNotes(4, 1, () => strums);
  }, strums);
  const model = await ev(() => window.__wubl.selectedTrack.instrument?.params.model);
  check('MODEL is a parameter (factory models as presets)', model === 9, `model ${model}`);
  const guitar = Math.max(...(await meter(5000)));
  check('it sounds after a model change (strummed guitar)', guitar > 0.01 && guitar <= 1, `peak ${guitar.toFixed(3)}`);
  const xruns = (await ev(() => window.__wubl.xruns)) - x0;
  check('no underruns over 10 s of playing', xruns <= 1, `xruns +${xruns}`);
  const status = await ev(() => window.__wubl.devices.find((d) => d.kind === 'gut')?.status);
  check('still streaming afterwards (no fault)', status === 'streaming', status);
  await page.screenshot({ path: join(shots, 'gut-studio.png') });

  // Its pages in PARAMS.
  await ev(() => { const s = window.__wubl; s.track = 4; s.deviceSlot = 0; s.setLayout?.((l) => ({ ...l, right: { ...(l.right ?? {}), open: true, view: 'params' } })); });
  await page.waitForTimeout(800);
  const pp = await page.$('.params, [data-view="params"]');
  const pb = pp && await pp.boundingBox();
  if (pb) await page.screenshot({ path: join(shots, 'gut-params.png'), clip: { x: pb.x, y: pb.y, width: pb.width, height: Math.min(pb.height, 620) } });
  const text = pp ? await pp.innerText() : '';
  check('PARAMS shows the GUT pages', !!pb && /CHARACTER/.test(text) && /PLUCK|STRING|TECHNIQUE/.test(text), text.slice(0, 80).replace(/\s+/g, ' '));
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
}
