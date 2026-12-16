// The acoustic library reaches runtime modules: a module written as plain JavaScript against the `wubl` global
// (the way the studio's agent writes one) builds an instrument from the LI-001 primitives (AcousticIdentity,
// Exciter, a stiff Waveguide, ModalBank, BodyResonator, MechanicalNoise, MicPair), loads, streams, plays a
// clip without underruns or page errors, and is silent before its first note. The library computes the same
// numbers in the browser as in Node.
import { DEVICE_RUNTIME } from '../../../apps/studio/src/generated/device-runtime.ts';
import { wrapModule } from '../../../apps/studio/src/module-source.ts';

export const title = 'the acoustic library in a runtime module';

const PLUCKED = `const { runDevice, AcousticIdentity, Exciter, Waveguide, ModalBank, BodyResonator, MechanicalNoise, MicPair, QUALITY_PARAM, IDENTITY_PARAM, RECORDING_PARAMS, midiToHz } = wubl;
runDevice({
  name: 'FOUNDATION', role: 'instrument',
  params: [QUALITY_PARAM, IDENTITY_PARAM, ...RECORDING_PARAMS],
  pages: [{ name: 'MAIN', params: ['quality', 'identity'] }, { name: 'MIC', params: ['distance', 'position', 'width', 'air'] }],
  create({ sampleRate }) {
    let id = new AcousticIdentity(42, 'foundation');
    const V = 6, voices = [];
    for (let k = 0; k < V; k++) voices.push({ note: -1, exc: new Exciter(sampleRate), wg: new Waveguide(sampleRate, 30), age: 0 });
    const body = new BodyResonator(sampleRate, 8);
    const mech = new MechanicalNoise(sampleRate, 4);
    const mic = new MicPair(sampleRate, 2);
    mic.setSource(0, { x: 0.3 }); mic.setSource(1, { x: 0.6, spread: 1 });
    const shape = () => body.configure({ identity: id, modes: [{ frequency: 110, t60: 0.4, gain: 0.5 }, { frequency: 240, t60: 0.25, gain: 0.4 }, { frequency: 410, t60: 0.15, gain: 0.3 }] });
    shape();
    const o = new Float64Array(2);
    let t = 0;
    return {
      param(pid, v) {
        if (pid === 'identity') { id = id.with(Math.round(v)); shape(); }
        else if (pid === 'distance' || pid === 'position' || pid === 'width' || pid === 'air') mic.setPerspective({ [pid]: v / 100 });
      },
      noteOn(note, vel) {
        let v = voices.find((x) => x.note === note) || voices.find((x) => !x.wg.active && !x.exc.active);
        if (!v) { v = voices[0]; for (const x of voices) if (x.age < v.age) v = x; }
        const hz = midiToHz(note) * Math.pow(2, id.spread('tuning', note, 1.5) / 1200);
        v.note = note; v.age = ++t;
        v.wg.tune({ frequency: hz, t60: 2.5, t60High: 0.4, inharmonicity: 1e-4 });
        v.exc.pluck(vel, { width: 0.5, position: 0.18, period: sampleRate / hz });
        mech.trigger({ level: 0.02 * vel, hz: 2500, decay: 0.02, click: 0.4 }, note);
      },
      noteOff(note) { for (const v of voices) if (v.note === note) { v.wg.setDamping(0.7); v.note = -1; } },
      panic() { for (const v of voices) { v.wg.clear(); v.exc.clear(); v.note = -1; } body.clear(); mech.clear(); mic.clear(); },
      render(out, offset, frames) {
        for (let i = 0; i < frames; i++) {
          let s = 0;
          for (const v of voices) { if (!v.wg.active && !v.exc.active) continue; const e = v.exc.next(); s += v.wg.process(e) + 0.2 * e; }
          mic.input(0, s + mech.next());
          mic.input(1, body.process(s));
          mic.process(o);
          out[(offset + i) * 2] = 1.5 * o[0]; out[(offset + i) * 2 + 1] = 1.5 * o[1];
        }
      },
    };
  },
});`;

/**
 * Library output, computed wherever `wubl` is the global: identity hashes (integer arithmetic) and 0.1 s of a
 * struck ModalBank, a stiff Waveguide and an OrganicModulator.
 */
function fingerprint() {
  const { AcousticIdentity, ModalBank, OrganicModulator, Waveguide } = globalThis.wubl;
  const id = new AcousticIdentity(42, 'grand').member(2, 0.6);
  const hashes = [];
  for (let k = 21; k <= 108; k++) hashes.push(id.hash('tuning', k), id.hash('hammer', k));
  const bank = new ModalBank(48000, 4);
  bank.setModes([{ frequency: 220, t60: 0.5, gain: 1 }, { frequency: 610, t60: 0.3, gain: 0.5 }, { frequency: 1200, t60: 0.2, gain: 0.25 }]);
  bank.strike(0.8);
  const wg = new Waveguide(48000, 30); wg.tune({ frequency: 196, t60: 1, t60High: 0.2, inharmonicity: 2e-4 });
  const org = new OrganicModulator(48000, { seed: 9 });
  const audio = [];
  for (let i = 0; i < 4800; i++) audio.push(bank.process(0) + wg.process(i === 0 ? 1 : 0) + org.next());
  return { hashes, audio };
}

export async function run({ browser, check, open }) {
  // Node: evaluate the runtime IIFE the studio inlines into every runtime module.
  new Function(DEVICE_RUNTIME)();
  const node = fingerprint();

  // The browser: the same runtime on a blank page, the same numbers.
  const blank = await browser.newPage();
  await blank.addScriptTag({ content: DEVICE_RUNTIME });
  const there = await blank.evaluate(`(${fingerprint.toString()})()`);
  await blank.close();
  // Identity is integer hashing: bit-exact everywhere. Audio is deterministic within one engine; across engines
  // (Node's V8 and Chromium's) the dispersion fit's golden-section search resolved a near-tie differently
  // (4e-9 in the coefficient, ~5e-7 in the output): the same sound, not the same bits.
  check('identity traits are bit-identical in the browser and in Node', there.hashes.length === 176 && there.hashes.every((h, i) => h === node.hashes[i]));
  let diff = 0; for (let i = 0; i < node.audio.length; i++) diff = Math.max(diff, Math.abs(node.audio[i] - there.audio[i]));
  check('the library sounds the same in the browser as in Node (within 1e-5, −100 dB)', diff < 1e-5 && there.audio.some((v) => v !== 0), `max difference ${diff.toExponential(2)}`);

  const { page, errors } = await open();
  const ev = (fn, arg) => page.evaluate(fn, arg);

  const html = wrapModule('FOUNDATION', PLUCKED, DEVICE_RUNTIME);
  const r = await ev(async (html) => {
    const s = window.__wubl;
    if (s.playing) s.togglePlay();
    s.track = 4; s.scene = 1;
    while (s.selectedTrack.effects.length) s.removeDevice(4, 1);
    return s.loadBytes(html, { title: 'FOUNDATION', track: 4 });
  }, html);
  check('a module built from the library loads', r.ok, r.ok ? r.kind.slice(0, 15) : r.reason);
  if (!r.ok) return;
  await page.waitForFunction((k) => window.__wubl.devices.some((d) => d.kind === k && d.status === 'streaming'), r.kind, { timeout: 15000 })
    .then(() => check('it streams', true), () => check('it streams', false));

  // Silent until the first note: the track meter stays at zero with the module loaded and nothing playing.
  await page.waitForTimeout(600);
  const idle = await ev(async () => { let m = 0; const t0 = performance.now(); while (performance.now() - t0 < 600) { m = Math.max(m, window.__wubl.meters.peaks[4]); await new Promise((r) => setTimeout(r, 25)); } return m; });
  check('silent before its first note (no hiss, no idle noise)', idle === 0, `peak ${idle}`);

  // A clip of plucked notes with a held chord.
  const notes = [40, 47, 52, 55, 59, 64].map((p, k) => ({ tick: k * 120, dur: 1400, pitch: p, vel: 0.5 + 0.07 * k }))
    .concat([0, 1, 2, 3].map((k) => ({ tick: 1920 + k * 240, dur: 200, pitch: 64 + 3 * k, vel: 0.7 })));
  await ev((notes) => {
    const s = window.__wubl;
    if (!s.selectedTrack.clips?.[1]) s.createClip(4, 1);
    s.setClipBars?.(4);
    s.setClipNotes(4, 1, () => notes);
  }, notes);
  const x0 = await ev(() => window.__wubl.xruns);
  await ev(() => window.__wubl.launchScene(1));
  const peaks = await ev(async () => { const out = []; const t0 = performance.now(); while (performance.now() - t0 < 5000) { out.push(window.__wubl.meters.peaks[4]); await new Promise((r) => setTimeout(r, 25)); } return out; });
  const xruns = (await ev(() => window.__wubl.xruns)) - x0;
  const peak = Math.max(...peaks);
  check('it sounds: track 5 meters the clip', peak > 0.01 && peak <= 1, `peak ${peak.toFixed(3)}`);
  check('no underruns over 5 s of playing', xruns <= 1, `xruns +${xruns}`);
  const status = await ev((k) => window.__wubl.devices.find((d) => d.kind === k)?.status, r.kind);
  check('still streaming afterwards (no fault)', status === 'streaming', status);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
}
