import { expect, it } from 'vitest';
import { Biquad, Osc, softclip, type DeviceEvent } from '@wubl/device';
import { B, SR, harness } from '@wubl/device/conformance';
import { meter } from '@wubl/op1/module';
import { bandHz, definition, formantRatio } from '../src/device.ts';

// Two ordinary SDK biquads in series. Specify the bandwidth in octaves
// directly to avoid rounding the coefficients through an intermediate Q.
function band(rate: number, centre: number, count: number) {
  const w = 2 * Math.PI * centre / rate;
  const width = Math.log2(80) / count * 1.15;
  const sine = Math.sin(w);
  const alpha = sine * Math.sinh(Math.LN2 / 2 * width * (w / sine));
  const taps = {
    b0: alpha / (1 + alpha), b1: 0, b2: -alpha / (1 + alpha),
    a1: -2 * Math.cos(w) / (1 + alpha), a2: (1 - alpha) / (1 + alpha),
  };
  const first = Object.assign(new Biquad(rate), taps);
  const second = Object.assign(new Biquad(rate), taps);
  return (x: number) => second.process(first.process(x));
}

type Span = { frames: number; mix: number; strike?: boolean };

// A4 at full sustain and volume makes the carrier a single saw at half gain.
// Follow the two banks one sample at a time, carrying state across host blocks.
function reference(rate: number, count: number, formant: number) {
  const bands = Array.from({ length: count }, (_, k) => {
    const centre = bandHz(k, count);
    const pan = k % 2 ? 0.35 : -0.35;
    return {
      analyse: band(rate, centre, count),
      synthesise: band(rate, centre * formantRatio(formant), count),
      left: Math.sqrt(0.5 * (1 - pan)) * Math.SQRT2,
      right: Math.sqrt(0.5 * (1 + pan)) * Math.SQRT2,
      envelope: 0,
    };
  });
  const osc = new Osc();
  osc.phase = 0.3;
  const attack = 1 - Math.exp(-1 / (0.002 * rate));
  const release = 1 - Math.exp(-1 / (0.03 * rate));
  const gain = 22 * count ** 0.73;
  let playing = false;
  let level = meter.level;
  let aux = meter.aux;
  return {
    render(out: Float32Array, start: number, span: Span, input?: Float32Array) {
      if (span.strike) playing = true;
      const mix = span.mix / 99;
      let dryPeak = 0, peak = 0, sourcePeak = 0;
      for (let frame = start; frame < start + span.frames; frame++) {
        const i = frame * 2;
        const speech = input ? (input[i]! + input[i + 1]!) / 2 : 0;
        sourcePeak = Math.max(sourcePeak, Math.abs(speech));
        const saw = playing ? Math.fround(osc.nextSaw(440 / rate)) : 0;
        const dry = Math.fround(softclip(saw * 0.5));
        dryPeak = Math.max(dryPeak, Math.abs(dry));
        let left = 0, right = 0;
        for (const b of bands) {
          const magnitude = Math.abs(b.analyse(speech));
          b.envelope += (magnitude - b.envelope) * (magnitude > b.envelope ? attack : release);
          const sound = b.synthesise(dry) * b.envelope;
          left += sound * b.left;
          right += sound * b.right;
        }
        out[i] = softclip(dry * (1 - mix) + left * gain * mix);
        out[i + 1] = softclip(dry * (1 - mix) + right * gain * mix);
        peak = Math.max(peak, Math.abs(out[i]!), Math.abs(out[i + 1]!));
      }
      // The active OP-1 carrier updates the shared peak hold before the wet mix.
      const fall = Math.exp((-span.frames / rate) / 0.3);
      if (playing) level = Math.max(dryPeak, level * fall);
      level = Math.max(peak, level * fall);
      aux = Math.max(sourcePeak, aux * fall);
    },
    display() {
      return { level, aux, bands: Float32Array.from(bands, b => Math.min(1, b.envelope * 4)) };
    },
  };
}

function checkBands(sampleRate: number, count: number) {
  const h = harness(definition);
  const bands = Math.round((count - 4) * 99 / 28);
  const formant = (count * 37) % 100;
  const params = { bands, formant, wave: 0, sus: 99, vol: 99 };
  h.send({ type: 'configure', sampleRate, blockFrames: B, encoding: 'f32' });
  h.send({ type: 'state.set', state: { params } });
  const scalar = reference(sampleRate, count, formant);
  const play = (spans: Span[], input?: Float32Array) => {
    const events: DeviceEvent[] = [];
    const expected = new Float32Array(B * 2);
    let offset = 0;
    for (const span of spans) {
      const t = h.t + offset;
      events.push({ t, kind: 'param', id: 'mix', value: span.mix });
      if (span.strike) events.push({ t, kind: 'on', note: 69, vel: 1 });
      scalar.render(expected, offset, span, input);
      offset += span.frames;
    }
    expect(offset).toBe(B);
    const actual = h.render(events, undefined, true, input);
    const mismatch = actual.findIndex((x, i) => !Number.isFinite(x) || !Object.is(x, expected[i]));
    expect(mismatch, `first differing sample at ${count} bands, block ending ${h.t}`).toBe(-1);
    expect(meter).toEqual(scalar.display());
    return actual;
  };

  const source = Float32Array.from({ length: 2 * B }, (_, i) => 0.27 * Math.sin(i * 0.13) + 0.12 * Math.cos(i * 0.29));
  const opening = play([
    { frames: 127, mix: 99 }, { frames: 128, mix: 99, strike: true },
    { frames: 129, mix: 46 }, { frames: 128, mix: 0 },
  ], source);
  expect(opening.subarray(0, 2 * 127).every(x => x === 0)).toBe(true);
  expect(opening.subarray(2 * 127, 2 * (127 + 128)).some(x => x !== 0)).toBe(true);
  play([{ frames: B, mix: 99 }]);
  const resumed = play([{ frames: 1, mix: 33 }, { frames: B - 1, mix: 99 }], source);
  expect(resumed.some(x => Math.abs(x) > 0.001)).toBe(true);
  const final = { ...params, mix: 99 };
  expect(h.core.view().params).toMatchObject(final);
  expect(h.send({ type: 'state.get', id: 'played' })).toMatchObject([{ state: { params: final, device: null } }]);
}

it.each([44100, SR, 96000])('preserves stereo PCM and meters across partial spans and reconnection at %i Hz', sampleRate => {
  for (let count = 4; count <= 32; count++) checkBands(sampleRate, count);
});
