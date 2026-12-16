/**
 * Render *Where the River Widens* offline, from the song file, through the devices:
 *
 *   node scripts/instruments/run.mjs docs/instruments/river/render.ts [song.wubl.json] [docs dir] [wav dir]
 *
 * The studio's own `Scheduler` (@wubl/engine) turns the song into per-block events, exactly as it does for
 * playback and export (regions, clip loops, note FX, automation, tempo); each track's instrument renders its
 * events through the device protocol (`createDeviceCore`, offline, with the transport running); the tracks are
 * summed with their faders and pans (`stripGains`). No effects anywhere (§18.2).
 *
 * Writes to the docs dir (default docs/instruments/river):
 *   river-full.mp3 / .jpg      the whole piece, full range, normalised to −1 dBFS peak (at most +18 dB)
 *   river-hpf150.mp3 / .jpg    the same through a 150 Hz high-pass (a small speaker), at the same gain
 *   levels.json                per track and per section: peak and RMS (dBFS, before normalising), notes played
 *   render-reports.json        what each instrument reported while rendering (inferred / adjusted / infeasible / limited)
 * and the WAVs (the two mixes and one stem per track) to the wav dir (default .spike/river, gitignored).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkProject, mergeEvents, Scheduler, songEnd, stripGains, frameAt, type Project } from '../../../packages/engine/src/index.ts';
import { Biquad, createDeviceCore, PROTOCOL_VERSION, type DeviceDefinition, type DeviceEvent } from '../../../packages/device/src/index.ts';
import { withParams } from '../../../packages/device/src/verify.ts';
import { spectrogram, toMp3, writeWav } from '../../../scripts/instruments/lib.ts';
import { definition as piano } from '../../../devices/piano/src/device.ts';
import { definition as gut } from '../../../devices/gut/src/device.ts';
import { definition as skin } from '../../../devices/skin/src/device.ts';
import { definition as bow } from '../../../devices/bow/src/device.ts';
// PLACEHOLDER: BREATH and BRASS, once merged in.
// import { definition as breath } from '../../../devices/breath/src/device.ts';
// import { definition as brass } from '../../../devices/brass/src/device.ts';

/** The six instruments, by bundled device id. Nothing else may play in this piece. */
const DEVICES: Record<string, DeviceDefinition> = { piano, gut, skin, bow /* , breath, brass */ };

const SR = 48000;
const BLOCK = 128;
/** Seconds rendered after the last region ends (the Mouth's pedal ring-out). */
const TAIL = 6;

const songPath = process.argv[2] ?? 'docs/instruments/river/where-the-river-widens.wubl.json';
const out = process.argv[3] ?? 'docs/instruments/river';
const wavDir = process.argv[4] ?? '.spike/river';
mkdirSync(out, { recursive: true }); mkdirSync(wavDir, { recursive: true });

const checked = checkProject(JSON.parse(readFileSync(songPath, 'utf8')));
if (typeof checked === 'string') throw new Error(`${songPath}: ${checked}`);
const project: Project = checked;
if (project.tracks.some((t) => t.effects.length) || (project.masterEffects ?? []).length) throw new Error('§18.2: an effect is in the song');

interface Voice { readonly track: number; readonly name: string; readonly id: string; readonly core: ReturnType<typeof createDeviceCore>; readonly replies: { type: string; pcm?: Float32Array; entries?: { kind: string; detail: string; note?: number; frame?: number }[]; message?: string }[] }
const voices: Voice[] = [];
project.tracks.forEach((t, i) => {
  const ref = t.instrument;
  if (!ref) { console.log(`track ${i + 1} ${t.name}: no instrument (placeholder), silent`); return; }
  const def = DEVICES[ref.kind];
  if (!def) throw new Error(`track ${i + 1} ${t.name}: ${ref.kind} is not one of the six instruments`);
  const replies: Voice['replies'] = [];
  const core = createDeviceCore(withParams(def, ref.params), (m) => replies.push(m as never));
  core.start();
  core.handle({ type: 'configure', protocol: PROTOCOL_VERSION, sampleRate: SR, blockFrames: BLOCK, channels: 2, encoding: 'f32' });
  voices.push({ track: i, name: t.name, id: ref.id, core, replies });
});

const base = new Map<string, Readonly<Record<string, number>>>();
for (const t of project.tracks) if (t.instrument) {
  const def = DEVICES[t.instrument.kind]!;
  base.set(t.instrument.id, { ...Object.fromEntries(def.params.map((p) => [p.id, p.default])), ...t.instrument.params });
}

const sched = new Scheduler(project, SR, BLOCK);
sched.ignoreLoop = true;
sched.baseParam = (device, param) => base.get(device)?.[param];
sched.play(0);

const endTick = songEnd(project.arrangement);
const endFrame = frameAt({ tick0: 0, frame0: 0, bpm: project.bpm }, endTick, SR);
const total = Math.ceil((endFrame + TAIL * SR) / BLOCK) * BLOCK;
const gains = stripGains(project.tracks);
const master = Math.pow(10, (project.masterVolume ?? 0) / 20);
const mix = new Float32Array(total * 2);
/** Per track: the strip output (after fader and pan). */
const stems = voices.map(() => new Float32Array(total * 2));
const notesIn = voices.map(() => 0);
const reports = voices.map(() => [] as { kind: string; detail: string; note?: number; second?: number }[]);

const t0 = performance.now();
for (let f = 0; f < total; f += BLOCK) {
  const plan = sched.next();
  if (plan.t0 !== f || plan.frames !== BLOCK) throw new Error(`scheduler block ${plan.t0}+${plan.frames}, expected ${f}+${BLOCK}`);
  voices.forEach((v, k) => {
    const events: DeviceEvent[] = mergeEvents(plan.notes[v.track] ?? [], plan.params.get(v.id));
    for (const e of events) if (e.kind === 'on') notesIn[k]!++;
    v.replies.length = 0;
    v.core.handle({ type: 'render', t0: f, frames: BLOCK, events, bpm: plan.bpm, playing: plan.playing, offline: true });
    for (const m of v.replies) {
      if (m.type === 'fault') throw new Error(`${v.name}: device fault: ${m.message ?? JSON.stringify(m)}`);
      if (m.type === 'report') for (const e of m.entries ?? []) reports[k]!.push({ kind: e.kind, detail: e.detail, note: e.note, second: e.frame === undefined ? undefined : Math.round((e.frame / SR) * 100) / 100 });
    }
    const blk = v.replies.find((m) => m.type === 'block');
    if (!blk?.pcm) return;
    const gl = gains[v.track * 2]! * master; const gr = gains[v.track * 2 + 1]! * master;
    const s = stems[k]!;
    for (let i = 0; i < BLOCK; i++) {
      const l = blk.pcm[i * 2]! * gl; const r = blk.pcm[i * 2 + 1]! * gr;
      s[(f + i) * 2] = l; s[(f + i) * 2 + 1] = r;
      mix[(f + i) * 2] = mix[(f + i) * 2]! + l; mix[(f + i) * 2 + 1] = mix[(f + i) * 2 + 1]! + r;
    }
  });
}
const secs = total / SR;
console.log(`rendered ${secs.toFixed(1)} s in ${((performance.now() - t0) / 1000).toFixed(1)} s (${voices.length} instruments)`);

// ---------------------------------------------------------------- levels
const dB = (x: number) => (x > 0 ? Math.round(20 * Math.log10(x) * 10) / 10 : null);
function level(x: Float32Array, a: number, b: number): { peak: number | null; rms: number | null } {
  let pk = 0; let ss = 0;
  for (let i = a * 2; i < b * 2; i++) { const v = x[i]!; pk = Math.max(pk, Math.abs(v)); ss += v * v; }
  return { peak: dB(pk), rms: dB(Math.sqrt(ss / Math.max(1, (b - a) * 2))) };
}
const markers = project.arrangement?.markers ?? [];
const sections = markers.map((m, i) => {
  const a = frameAt({ tick0: 0, frame0: 0, bpm: project.bpm }, m.tick, SR);
  const b = i + 1 < markers.length ? frameAt({ tick0: 0, frame0: 0, bpm: project.bpm }, markers[i + 1]!.tick, SR) : total;
  return { name: m.name, from: Math.round((a / SR) * 10) / 10, to: Math.round((b / SR) * 10) / 10, a, b };
});
const levels = {
  song: songPath.split('/').pop(), bpm: project.bpm, seconds: Math.round(secs * 10) / 10, tail: TAIL,
  note: 'dBFS of each strip after its fader and pan, before the mix is normalised for listening; null is silence',
  mix: { whole: level(mix, 0, total), sections: Object.fromEntries(sections.map((s) => [s.name, level(mix, s.a, s.b)])) },
  tracks: voices.map((v, k) => ({
    track: v.track + 1, name: v.name, notes: notesIn[k],
    whole: level(stems[k]!, 0, total),
    sections: Object.fromEntries(sections.map((s) => [s.name, level(stems[k]!, s.a, s.b)])),
  })),
  sections: sections.map(({ name, from, to }) => ({ name, from, to })),
};
writeFileSync(join(out, 'levels.json'), `${JSON.stringify(levels, null, 2)}\n`);
const count = (k: number, kind: string) => reports[k]!.filter((e) => e.kind === kind).length;
writeFileSync(join(out, 'render-reports.json'), `${JSON.stringify({
  note: 'what each instrument reported during the offline render: adjusted entries should be none (§18.2)',
  tracks: voices.map((v, k) => ({
    track: v.track + 1, name: v.name,
    summary: { inferred: count(k, 'inferred'), adjusted: count(k, 'adjusted'), infeasible: count(k, 'infeasible'), limited: count(k, 'limited') },
    entries: reports[k]!.filter((e) => e.kind !== 'inferred').slice(0, 60),
  })),
}, null, 2)}\n`);
for (const t of levels.tracks) console.log(`${t.name.padEnd(8)} notes ${String(t.notes).padStart(4)}  ${Object.entries(t.sections).map(([n, l]) => `${n} ${l.rms ?? '—'}`).join('  ')}`);
console.log(`MIX      ${Object.entries(levels.mix.sections).map(([n, l]) => `${n} ${l.rms}/${l.peak}`).join('  ')}`);
for (const [k, v] of voices.entries()) if (count(k, 'adjusted') + count(k, 'infeasible') + count(k, 'limited')) console.log(`${v.name}: adjusted ${count(k, 'adjusted')}, infeasible ${count(k, 'infeasible')}, limited ${count(k, 'limited')}`);

// ---------------------------------------------------------------- audio
const full = join(wavDir, 'river-full.wav');
const g = writeWav(full, mix);
toMp3(full, join(out, 'river-full.mp3'));
spectrogram(full, join(out, 'river-full.jpg'), { width: 1600, height: 480 });
// The small speaker: a 150 Hz high-pass (12 dB/oct, as the GUT PR's), at the full mix's gain.
const hp = [0, 1].map(() => new Biquad(SR, 'highpass', 150, Math.SQRT1_2));
const small = new Float32Array(mix.length);
for (let i = 0; i < total; i++) { small[i * 2] = hp[0]!.process(mix[i * 2]!) * g; small[i * 2 + 1] = hp[1]!.process(mix[i * 2 + 1]!) * g; }
const hpf = join(wavDir, 'river-hpf150.wav');
writeWav(hpf, small, false);
toMp3(hpf, join(out, 'river-hpf150.mp3'));
spectrogram(hpf, join(out, 'river-hpf150.jpg'), { width: 1600, height: 480 });
// Each strip alone (after fader and pan), at the mix's gain, for checking one part: WAVs only, not committed.
voices.forEach((v, k) => writeWav(join(wavDir, `stem-${v.track + 1}-${v.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.wav`), stems[k]!.map((x) => x * g), false));
console.log(`gain ${g.toFixed(2)} (${(20 * Math.log10(g)).toFixed(1)} dB) on both versions`);
