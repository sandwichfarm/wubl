import { expect, it } from 'vitest';
import { Adsr, Osc, Svf, midiToHz, softclip, type DeviceEvent } from '@wubl/device';
import { B, SR, harness } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';

const note = 72;
const onset = 13;
const patch = {
  osc1: 100, osc2: 100, noise: 0, sub: 50, drive: 0, spread: 100, atk: 1, sus: 100,
  envamt: 0, keytrk: 0, res: 18, cutoff: 1700, detune: 9, tune2: 0, unison: 0,
};

// Offsets are relative to the note, whose 16-frame clock starts inside the block.
// A unison toggle changes the mix immediately. Its detuned oscillators retain
// their previous increments until the next control tick.
const moves = new Map<number, [keyof typeof patch, number]>([
  [15, ['detune', 37]], [16, ['tune2', -12]], [17, ['unison', 1]],
  [49, ['res', 83]], [95, ['cutoff', 350]], [113, ['keytrk', 100]],
  [127, ['unison', 0]], [128, ['tune2', 7]], [129, ['unison', 1]],
  [177, ['detune', 0]], [223, ['res', 0]], [240, ['keytrk', 0]],
  [305, ['cutoff', 9100]], [369, ['unison', 0]], [419, ['unison', 1]],
]);

// A full-spread, unit-velocity voice sends OSC1 left and OSC2 right.
// Recalculate both pitches and both filters on every tick, even at rest.
function reference(rate: number, wave1: number, wave2: number) {
  const output = new Float32Array(B * 2);
  const oscillator = (phase: number) => Object.assign(new Osc(), { phase });
  const a = oscillator(0.11), b = oscillator(0.37), sub = oscillator(0.19);
  const twinA = oscillator(0.61), twinB = oscillator(0.83);
  const left = new Svf(rate), right = new Svf(rate);
  const amp = Object.assign(new Adsr(rate), { attack: 0.001, sustain: 1 });
  amp.gate(true);
  const p = { ...patch };
  const hz = midiToHz(note);
  let first = 0, second = 0, extraA = 0, extraB = 0;
  for (let frame = onset; frame < B; frame++) {
    const age = frame - onset;
    const change = moves.get(age);
    if (change) p[change[0]] = change[1];
    if (age % 16 === 0) {
      const detune = p.detune / 1200;
      first = hz * 2 ** (-detune / 2);
      second = hz * 2 ** (p.tune2 / 12 + detune / 2);
      if (p.unison) {
        const ratio = 2 ** ((11 + p.detune) / 1200);
        extraA = first * ratio;
        extraB = second / ratio;
      }
      // C5 is one octave above the key tracking centre.
      const cutoff = p.cutoff * 2 ** (p.keytrk / 100);
      for (const filter of [left, right]) filter.set(cutoff, p.res / 100 * 0.97);
    }
    const gain = p.unison ? 0.62 : 1;
    const one = a.next(first, rate, wave1) * gain;
    const two = b.next(second, rate, wave2) * gain;
    const bass = sub.next(hz / 2, rate, 1) * 0.4;
    const l = p.unison ? one + two : one;
    const r = p.unison ? twinA.next(extraA, rate, wave1) * gain + twinB.next(extraB, rate, wave2) * gain : two;
    const level = amp.next() * 0.32;
    left.process(l + bass);
    right.process(r + bass);
    // The device rounds once into its stereo bus before limiting each channel.
    output[2 * frame] = softclip(Math.fround(softclip(left.lp) * level));
    output[2 * frame + 1] = softclip(Math.fround(softclip(right.lp) * level * (1 - 0.35 / 2)));
  }
  return output;
}

it.each([44100, SR, 96000])('keeps pitch and filter automation sample-exact at %i Hz', sampleRate => {
  const events: DeviceEvent[] = [{ t: onset, kind: 'on', note, vel: 1 }];
  for (const [offset, [id, value]] of moves) events.push({ t: onset + offset, kind: 'param', id, value });
  for (let shape = 0; shape < 16; shape++) {
    const wave1 = shape >> 2, wave2 = shape & 3;
    const h = harness(definition);
    h.send({ type: 'configure', sampleRate, blockFrames: B, encoding: 'f32' });
    h.send({ type: 'state.set', state: { params: { ...patch, wave1, wave2 } } });
    const actual = h.render(events);
    const expected = reference(sampleRate, wave1, wave2);
    expect(actual.some(x => Math.abs(x) > 0.01)).toBe(true);
    const mismatch = actual.findIndex((x, i) => !Number.isFinite(x) || !Object.is(x, expected[i]));
    expect(mismatch, `first differing sample for waves ${wave1}/${wave2}`).toBe(-1);
    const final = { ...patch, wave1, wave2, cutoff: 9100, res: 0, detune: 0, tune2: 7, unison: 1 };
    expect(h.core.view().params).toMatchObject(final);
    expect(h.send({ type: 'state.get', id: 'played' })).toMatchObject([{ state: { params: final, device: null } }]);
  }
});
