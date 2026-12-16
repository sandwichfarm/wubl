/**
 * Render SKIN's success test (§11.19) and listening demos offline, through the device protocol
 * (exactly what the studio plays, with the transport running at the demo's tempo):
 *
 *   node scripts/instruments/run.mjs devices/skin/scripts/render-demos.ts docs/instruments/skin [.spike/skin] [names…]
 *
 * Writes `<name>.mp3` and `<name>.jpg` (spectrogram) to the first directory and the WAVs to the second
 * (default `.spike/skin`, gitignored), plus `success-test.json`: the measurement that the strokes
 * differ while the groove holds. Patterns are original.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDeviceCore, PROTOCOL_VERSION, type DeviceEvent } from '../../../packages/device/src/index.ts';
import { withParams } from '../../../packages/device/src/verify.ts';
import { spectrogram, toMp3, writeWav } from '../../../scripts/instruments/lib.ts';
import { definition } from '../src/device.ts';
import { ARTICULATIONS, V } from '../src/params.ts';
import { KITS } from '../src/kits.ts';

const SR = 48000; const B = 512;
const out = process.argv[2] ?? 'docs/instruments/skin';
const wavDir = process.argv[3] ?? '.spike/skin';
const only = process.argv.slice(4);
mkdirSync(out, { recursive: true }); mkdirSync(wavDir, { recursive: true });

const N = (v: number) => 36 + v;
const ART = (name: string) => ARTICULATIONS.indexOf(name as never);
const kit = (name: string) => KITS.findIndex((k) => k.name === name);

interface Ev { t: number; e: DeviceEvent }
class Score {
  readonly ev: Ev[] = [];
  constructor(readonly bpm: number) {}
  /** Seconds of a beat position (beats from the start). */
  s(beat: number): number { return (beat * 60) / this.bpm; }
  hit(beat: number, voice: number, vel: number, fx: Record<string, number> = {}, len = 0.1): this {
    const t = Math.round(this.s(beat) * SR);
    for (const [id, value] of Object.entries(fx)) this.ev.push({ t, e: { t, kind: 'fx', note: N(voice), id, value } as DeviceEvent });
    this.ev.push({ t, e: { t, kind: 'on', note: N(voice), vel } });
    const u = t + Math.max(1, Math.round(len * SR));
    this.ev.push({ t: u, e: { t: u, kind: 'off', note: N(voice) } });
    return this;
  }
  param(beat: number, id: string, value: number): this { const t = Math.round(this.s(beat) * SR); this.ev.push({ t, e: { t, kind: 'param', id, value } as DeviceEvent }); return this; }
}

/** Render with the transport playing at the score's tempo. */
function render(score: Score, seconds: number, set: Record<string, number>): Float32Array {
  const replies: { type: string; pcm?: Float32Array }[] = [];
  const core = createDeviceCore(withParams(definition, set), (m) => replies.push(m as never));
  core.start();
  core.handle({ type: 'configure', protocol: PROTOCOL_VERSION, sampleRate: SR, blockFrames: B, channels: 2, encoding: 'f32' });
  const order: Record<string, number> = { param: 0, fx: 1, off: 2, on: 3 };
  const evs = score.ev.map((x) => x.e).sort((a, b) => a.t - b.t || order[a.kind]! - order[b.kind]!);
  const blocks = Math.ceil((seconds * SR) / B);
  const pcm = new Float32Array(blocks * B * 2);
  let k = 0;
  for (let b = 0; b < blocks; b++) {
    const t0 = b * B; const list: DeviceEvent[] = [];
    while (k < evs.length && evs[k]!.t < t0 + B) list.push(evs[k++]!);
    replies.length = 0;
    core.handle({ type: 'render', t0, frames: B, events: list, bpm: score.bpm, playing: true, offline: true });
    const blk = replies.find((m) => m.type === 'block');
    if (blk?.pcm) pcm.set(blk.pcm, t0 * 2);
    const fault = replies.find((m) => m.type === 'fault');
    if (fault) throw new Error(`device fault: ${JSON.stringify(fault)}`);
  }
  return pcm;
}

function emit(name: string, pcm: Float32Array): void {
  const wav = join(wavDir, `${name}.wav`);
  const g = writeWav(wav, pcm);
  const mp3 = toMp3(wav, join(out, `${name}.mp3`));
  const jpg = spectrogram(wav, join(out, `${name}.jpg`));
  console.log(`${name}: gain ${g.toFixed(2)}${mp3 ? ', mp3' : ''}${jpg ? ', spectrogram' : ''}`);
}

// ---------------------------------------------------------------- §11.19: the success test
const PATTERN = {
  KICK: 'X..... ...... X..... ..o...',
  SNARE: '...... X..... ...... X.....',
  GHOST: '....o. ....o. ...o.. ....o.',
  SHAKER: 'x.x.xx x.x.x. x.x.xx x.x.x.',
  WOOD: '.....x ...... ..x... ......',
};
const BPM = 84; const BARS = 32;
function successScore(): { score: Score } {
  const sc = new Score(BPM);
  const lanes: [string, number, (c: string) => number][] = [
    [PATTERN.KICK, V.KICK, (c) => (c === 'X' ? 0.86 : 0.5)],
    [PATTERN.SNARE, V.SNARE, () => 0.82],
    [PATTERN.GHOST, V.SNARE, () => 0.2],
    [PATTERN.SHAKER, V.SHAKER, () => 0.55],
    [PATTERN.WOOD, V.WOOD, () => 0.5],
  ];
  for (let bar = 0; bar < BARS; bar++) {
    for (const [line, voice, vel] of lanes) {
      const steps = line.replace(/ /g, '');
      for (let i = 0; i < steps.length; i++) {
        const c = steps[i]!; if (c === '.') continue;
        const beat = bar * 4 + i / 6;
        sc.hit(beat, voice, vel(c));
      }
    }
  }
  return { score: sc };
}

/**
 * The measurement: strokes differ, the groove holds. Each lane is measured from a render of that lane
 * alone (its strokes do not depend on the other lanes: the shaker and wood are another player, the kick
 * a foot), so one stroke's onset is not hidden under another's.
 */
function measure(score: Score, set: Record<string, number>, label: string) {
  const barLen = ((4 * 60) / BPM) * SR;
  const dB = (x: number) => 20 * Math.log10(Math.max(1e-12, x));
  const stats = (x: number[], d = 1) => { const m = x.reduce((s, v) => s + v, 0) / x.length; const sd = Math.sqrt(x.reduce((s, v) => s + (v - m) ** 2, 0) / x.length); return { mean: +m.toFixed(d), sd: +sd.toFixed(d), min: +Math.min(...x).toFixed(d), max: +Math.max(...x).toFixed(d) }; };
  const lane = (voice: number, pick: (vel: number) => boolean) => {
    const sc = new Score(BPM);
    const keep = new Set<number>();
    for (const x of score.ev) if (x.e.kind === 'on' && x.e.note === N(voice) && pick(x.e.vel)) keep.add(x.t);
    for (const x of score.ev) if ('note' in x.e && x.e.note === N(voice) && keep.has(x.e.kind === 'off' ? -1 : x.t)) sc.ev.push(x);
    for (const x of score.ev) if (x.e.kind === 'off' && x.e.note === N(voice)) sc.ev.push(x);
    const pcm = render(sc, (BARS * 4 * 60) / BPM + 1, set);
    const mono = new Float32Array(pcm.length / 2); for (let i = 0; i < mono.length; i++) mono[i] = (pcm[i * 2]! + pcm[i * 2 + 1]!) / 2;
    const strokes = [...keep].sort((a, b) => a - b).map((g) => {
      // The onset: the first sample above both three times what was already sounding and a third of
      // this stroke's peak.
      let before = 0; for (let i = Math.max(0, g - 480); i < g; i++) before = Math.max(before, Math.abs(mono[i]!));
      let pk = 0; for (let i = g; i < g + 0.06 * SR; i++) pk = Math.max(pk, Math.abs(mono[i]!));
      const th = Math.max(3 * before, pk / 3);
      let on = -1; for (let i = g; i < g + 0.06 * SR; i++) if (Math.abs(mono[i]!) > th) { on = i; break; }
      const a = on < 0 ? g : on; const n = Math.round(0.05 * SR);
      let s = 0; let d = 0; for (let i = a; i < a + n; i++) { s += mono[i]! ** 2; if (i > a) d += (mono[i]! - mono[i - 1]!) ** 2; }
      return { bar: Math.floor(g / barLen), lateMs: ((a - g) * 1000) / SR, levelDb: dB(Math.sqrt(s / n)), bright: Math.sqrt(d / s) };
    });
    // The groove holds: the lane's mean lateness and level per eight bars.
    const per8 = [0, 1, 2, 3].map((q) => strokes.filter((s) => Math.floor(s.bar / 8) === q));
    return {
      strokes: strokes.length,
      lateMs: stats(strokes.map((s) => s.lateMs)),
      levelDb: stats(strokes.map((s) => s.levelDb)),
      brightness: stats(strokes.map((s) => s.bright), 4),
      lateMsPer8Bars: per8.map((g) => +(g.reduce((t, s) => t + s.lateMs, 0) / g.length).toFixed(1)),
      levelDbPer8Bars: per8.map((g) => +(g.reduce((t, s) => t + s.levelDb, 0) / g.length).toFixed(2)),
    };
  };
  const res = {
    label,
    backbeat: lane(V.SNARE, (v) => v > 0.5),
    ghosts: lane(V.SNARE, (v) => v <= 0.5),
    kick: lane(V.KICK, () => true),
    shaker: lane(V.SHAKER, () => true),
  };
  console.log(JSON.stringify(res));
  return res;
}

const demos: Record<string, () => void> = {
  '01-success-test': () => {
    const { score } = successScore();
    const seconds = (BARS * 4 * 60) / BPM + 2;
    const pcm = render(score, seconds, {});
    emit('01-success-test', pcm);
    // The same writing played literally (PLAIN on every note, LIFE 0): a drum pattern, for comparison.
    const plain = new Score(BPM);
    for (const x of score.ev) { if (x.e.kind === 'on') plain.ev.push({ t: x.t, e: { t: x.t, kind: 'fx', note: x.e.note, id: 'art', value: ART('PLAIN') } as DeviceEvent }); plain.ev.push(x); }
    const machine = render(plain, seconds, { life: 0, movement: 0 });
    const m = { drummer: measure(score, {}, 'DUST & SKIN, defaults'), pattern: measure(plain, { life: 0, movement: 0 }, 'the same notes, PLAIN and LIFE 0') };
    writeFileSync(join(out, 'success-test.json'), `${JSON.stringify({ bpm: BPM, bars: BARS, pattern: PATTERN, ...m }, null, 2)}\n`);
  },
  '02-kits': () => {
    // Two bars of one groove on each factory kit, in turn.
    const names = ['DUST & SKIN', 'SMALL HOURS', 'TIMBER', 'BLACK ROOM', 'CHAMBER', 'OLD STUDIO', 'WIDE KIT'];
    const parts: Float32Array[] = [];
    for (const name of names) {
      const sc = new Score(92);
      for (let bar = 0; bar < 2; bar++) {
        const o = bar * 4;
        const brush = name === 'SMALL HOURS';
        for (let i = 0; i < 8; i++) sc.hit(o + i / 2, brush ? V.RIDE : V.CH, i % 2 ? 0.45 : 0.62);
        sc.hit(o, V.KICK, 0.85).hit(o + 2.5, V.KICK, 0.6).hit(o + 1, brush ? V.BRUSH : V.SNARE, 0.8).hit(o + 3, brush ? V.BRUSH : V.SNARE, 0.84);
        sc.hit(o + 1.75, brush ? V.BRUSH : V.SNARE, 0.18).hit(o + 3.75, brush ? V.BRUSH : V.SNARE, 0.2);
        if (bar === 1) sc.hit(o + 3.5, V.HTOM, 0.7).hit(o + 3.75, V.TOM, 0.75);
      }
      parts.push(render(sc, (8 * 60) / 92 + 0.6, { model: kit(name) }));
    }
    const len = parts.reduce((s, p) => s + p.length, 0); const pcm = new Float32Array(len); let o = 0;
    for (const p of parts) { pcm.set(p, o); o += p.length; }
    emit('02-kits', pcm);
  },
  '03-hat-opening': () => {
    // Eighths on the hat while OPEN rises from closed to loose over eight bars, with pedal chicks on 2
    // and 4, then an open-and-close figure.
    const sc = new Score(96);
    for (let bar = 0; bar < 8; bar++) {
      for (let i = 0; i < 8; i++) { const b = bar * 4 + i / 2; sc.param(b - 0.01, 'open', Math.min(80, (b / 32) * 80)); sc.hit(b, V.CH, i % 2 ? 0.45 : 0.65); }
      sc.hit(bar * 4, V.KICK, 0.7).hit(bar * 4 + 2, V.KICK, 0.6);
    }
    sc.param(32 - 0.02, 'open', 0);
    for (let bar = 8; bar < 10; bar++) {
      const o = bar * 4;
      for (let i = 0; i < 4; i++) { sc.hit(o + i + 0.5, V.OH, 0.7); sc.hit(o + i + 1, V.PH, 0.7); sc.hit(o + i, V.CH, 0.55); }
      sc.hit(o, V.KICK, 0.75).hit(o + 1, V.SNARE, 0.8).hit(o + 3, V.SNARE, 0.8);
    }
    sc.hit(40, V.OH, 0.85, { art: ART('SPLASH') });
    emit('03-hat-opening', render(sc, (42 * 60) / 96 + 1, {}));
  },
  '04-brushes': () => {
    // SMALL HOURS: a held sweep on the snare each bar (the other hand taps 2 and 4), feathered kick.
    const sc = new Score(72);
    for (let bar = 0; bar < 6; bar++) {
      const o = bar * 4;
      sc.hit(o, V.SWEEP, 0.55 + 0.1 * (bar % 2), { pth: bar % 2 }, ((4 * 60) / 72) * 0.98);
      sc.hit(o + 1, V.BRUSH, 0.62).hit(o + 3, V.BRUSH, 0.66).hit(o + 2.67, V.BRUSH, 0.25);
      sc.hit(o, V.KICK, 0.4).hit(o + 2, V.KICK, 0.32);
      for (let i = 0; i < 4; i++) sc.hit(o + i, V.RIDE, 0.38).hit(o + i + 0.67, V.RIDE, 0.28);
      sc.hit(o + 1, V.PH, 0.45).hit(o + 3, V.PH, 0.45);
    }
    emit('04-brushes', render(sc, (24 * 60) / 72 + 2, { model: kit('SMALL HOURS') }));
  },
  '05-cymbals': () => {
    // Ride: bow, then bell, then edge (one cymbal, continuous regions); crash and choke; a mallet swell.
    const sc = new Score(100);
    for (let i = 0; i < 16; i++) sc.hit(i / 2, V.RIDE, i % 2 ? 0.45 : 0.6, { art: ART('BOW') });
    for (let i = 0; i < 16; i++) sc.hit(8 + i / 2, V.RIDE, i % 2 ? 0.5 : 0.68, { art: ART('BELL') });
    for (let i = 0; i < 16; i++) sc.hit(16 + i / 2, V.RIDE, 0.55, { pos: 100 });
    sc.hit(24, V.CRASH, 0.9).hit(24, V.KICK, 0.85).hit(26, V.CRASH, 0.8).hit(27, V.CRASH, 0.4, { art: ART('CHOKE') });
    sc.hit(30, V.SWELL, 0.85, {}, (6 * 60) / 100);
    sc.hit(36, V.CRASH, 0.95).hit(36, V.KICK, 0.9);
    emit('05-cymbals', render(sc, (44 * 60) / 100, {}));
  },
  '06-hands': () => {
    // SOFT HANDS: congas, frame drum, shaker and tambourine, all by hand.
    const sc = new Score(98);
    for (let bar = 0; bar < 8; bar++) {
      const o = bar * 4;
      for (let i = 0; i < 16; i++) sc.hit(o + i / 4, V.SHAKER, [0.55, 0.3, 0.42, 0.3][i % 4]!);
      sc.hit(o, V.FRAME, 0.75).hit(o + 2.5, V.FRAME, 0.55).hit(o + 1, V.PERC, 0.7).hit(o + 1.5, V.PERC, 0.4).hit(o + 3, V.PERC, 0.8, { pos: 15 }).hit(o + 3.75, V.PERC, 0.35);
      if (bar % 2) sc.hit(o + 2, V.TAMB, 0.6).hit(o + 3.5, V.WOOD, 0.5);
      else sc.hit(o + 1, V.CLAP, 0.6).hit(o + 3, V.CLAP, 0.65);
    }
    emit('06-hands', render(sc, (32 * 60) / 98 + 1.5, { model: kit('SOFT HANDS') }));
  },
  '07-velocity': () => {
    // One snare from a ghost to a rimshot (ten steps), then the floor tom and the kick the same way.
    const sc = new Score(120);
    const steps = [0.08, 0.18, 0.28, 0.38, 0.48, 0.58, 0.68, 0.78, 0.9, 1];
    steps.forEach((v, i) => sc.hit(i, V.SNARE, v));
    steps.forEach((v, i) => sc.hit(11 + i, V.TOM, v));
    steps.forEach((v, i) => sc.hit(22 + i, V.KICK, v));
    emit('07-velocity', render(sc, (33 * 60) / 120, {}));
  },
};

for (const [name, fn] of Object.entries(demos)) if (!only.length || only.includes(name)) fn();
