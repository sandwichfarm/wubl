import { describe, expect, it } from 'vitest';
import { MODELS } from '../src/models.ts';
import { at, cents, dB, harmonic, lastReport, mag, model, off, on, play, rms, SR, upperRegister } from './util.ts';

const hz = (n: number): number => 440 * Math.pow(2, (n - 69) / 12);
const kinds = (): string[] => lastReport.map((e) => e.kind);
const details = (): string => lastReport.map((e) => `${e.kind}: ${e.detail}`).join('\n');

/** Seconds from `from` until the level first reaches half (−6 dB) of the steady level in [a, b). */
function speaks(x: Float64Array, from: number, a: number, b: number): number {
  const steady = rms(x, at(a), at(b));
  for (let w = 0; w < 400; w++) { const s = at(from) + w * 120; if (rms(x, s, s + 240) > steady * 0.5) return (w * 120) / SR; }
  return Infinity;
}

describe('breath: physics', () => {
  it('plays in tune, in its own register, across every model (soft and loud)', () => {
    for (let mi = 0; mi < MODELS.length; mi++) {
      const m = MODELS[mi]!;
      const notes = [m.comfortable[0], Math.round((m.comfortable[0] + m.comfortable[1]) / 2), m.comfortable[1]];
      for (const n of notes) for (const vel of [0.3, 0.85]) {
        const x = play([on(0.01, n, vel), off(0.8, n)], 0.82, { model: mi, vibrato: 0 });
        const c = cents(x, at(0.45), 4096, hz(n));
        // A flute or recorder blown hard goes sharp (§9.7): allow more for jets at forte.
        const tol = m.family === 'jet' && vel > 0.5 ? 25 : 12;
        expect(Math.abs(c), `${m.title} ${n} vel ${vel}: ${c.toFixed(1)} cents`).toBeLessThan(tol);
        expect(upperRegister(x, at(0.45), 4096, hz(n)), `${m.title} ${n} vel ${vel} in its own register`).toBeLessThan(0.93);
      }
    }
  }, 60_000);

  it('a clarinet low down has odd harmonics; an oboe has them all', () => {
    const cl = play([on(0.01, 52, 0.6), off(0.9, 52)], 0.95, { model: model('CLARINET'), vibrato: 0 });
    const h = [1, 2, 3, 4, 5].map((k) => harmonic(cl, at(0.4), 8192, hz(52), k));
    expect(h[2]! - h[1]!, 'clarinet H3 over H2').toBeGreaterThan(15);
    expect(h[2]! - h[3]!, 'clarinet H3 over H4').toBeGreaterThan(15);
    const ob = play([on(0.01, 64, 0.6), off(0.9, 64)], 0.95, { model: model('OBOE'), vibrato: 0 });
    const o = [1, 2, 3, 4].map((k) => harmonic(ob, at(0.4), 8192, hz(64), k));
    expect(o[1]! - o[2]!, 'oboe H2 against H3').toBeGreaterThan(-10);
    expect(o[3]! - o[2]!, 'oboe H4 against H3').toBeGreaterThan(-15);
  });

  it('a flute is air as well as tone: noise between the harmonics, more than a clarinet', () => {
    const between = (x: Float64Array, f: number): number => {
      let e = 0; let t = 0;
      for (let k = 1; k <= 6; k++) { e += mag(x, at(0.4), 8192, f * (k + 0.5)) ** 2; t += mag(x, at(0.4), 8192, f * k) ** 2; }
      return dB(Math.sqrt(e / t));
    };
    const fl = play([on(0.01, 72, 0.5), off(0.9, 72)], 0.95, { model: model('CONCERT FLUTE'), vibrato: 0 });
    const cl = play([on(0.01, 72, 0.5), off(0.9, 72)], 0.95, { model: model('CLARINET'), vibrato: 0 });
    expect(between(fl, hz(72)) - between(cl, hz(72))).toBeGreaterThan(4);
    const dry = play([on(0.01, 72, 0.5), off(0.9, 72)], 0.95, { model: model('CONCERT FLUTE'), vibrato: 0, breathy: 0 });
    expect(between(fl, hz(72)) - between(dry, hz(72)), 'AIR adds the breath').toBeGreaterThan(3);
  });

  it('needs enough pressure: no air no note, a soft onset is slow, a loud one quick', () => {
    const none = play([on(0.01, 60, 0.9), off(0.8, 60)], 0.85, { pressure: 0 });
    expect(dB(rms(none, at(0.3), at(0.8)))).toBeLessThan(-80);
    const low = play([on(0.01, 60, 0.6), off(0.8, 60)], 0.85, { pressure: 20 });
    const mf = play([on(0.01, 60, 0.6), off(0.8, 60)], 0.85, {});
    expect(dB(rms(mf, at(0.4), at(0.8))) - dB(rms(low, at(0.4), at(0.8))), 'under the threshold only air is left').toBeGreaterThan(15);
    const soft = play([on(0.01, 55, 0.12), off(1.5, 55)], 1.6, {});
    const loud = play([on(0.01, 55, 0.95), off(1.5, 55)], 1.6, {});
    const ts = speaks(soft, 0.01, 1, 1.4); const tl = speaks(loud, 0.01, 1, 1.4);
    expect(tl).toBeLessThan(0.06);
    expect(ts).toBeGreaterThan(tl * 2);
  });

  it('louder is brighter as well as louder (the reed beats, the spectrum fills in)', () => {
    const tilt = (vel: number): [number, number] => {
      const x = play([on(0.01, 60, vel), off(0.9, 60)], 0.95, { vibrato: 0 });
      const h = (k: number) => harmonic(x, at(0.45), 8192, hz(60), k);
      return [dB(rms(x, at(0.45), at(0.85))), h(7) - h(1)];
    };
    const [lp, bp] = tilt(0.25); const [lf, bf] = tilt(0.95);
    expect(lf - lp).toBeGreaterThan(8);
    expect(bf - bp).toBeGreaterThan(6);
  });

  it('a slur keeps the air going; a gap stops it', () => {
    const slur = play([on(0.01, 60, 0.6), on(0.5, 65, 0.6), off(0.52, 60), off(1, 65)], 1.05, { vibrato: 0 });
    const gap = play([on(0.01, 60, 0.6), off(0.3, 60), on(0.5, 65, 0.6), off(1, 65)], 1.05, { vibrato: 0 });
    const steady = rms(slur, at(0.2), at(0.29));
    let minSlur = Infinity; let minGap = Infinity;
    for (let t = 0.44; t < 0.56; t += 0.005) { minSlur = Math.min(minSlur, rms(slur, at(t), at(t + 0.005))); minGap = Math.min(minGap, rms(gap, at(t), at(t + 0.005))); }
    expect(dB(minSlur / steady), 'slur dips no more than 12 dB').toBeGreaterThan(-12);
    expect(dB(minGap / steady), 'a gap goes (nearly) silent').toBeLessThan(-30);
    expect(kinds()).toContain('inferred');
  });

  it('key noise follows the fingers that move: a big change clicks more, a repeat not at all', () => {
    // KEYS on against off: the difference is only the key noise (everything else is identical).
    const keyEnergy = (a: number, b: number): number => {
      const evs = [on(0.01, a, 0.6), off(0.4, a), on(0.5, b, 0.6), off(0.9, b)];
      const k = play(evs, 0.95, { keys: 100, vibrato: 0 }); const z = play(evs, 0.95, { keys: 0, vibrato: 0 });
      let e = 0; for (let i = at(0.49); i < at(0.56); i++) e += (k[i]! - z[i]!) ** 2;
      return e;
    };
    const repeat = keyEnergy(62, 62); const step = keyEnergy(62, 64); const leap = keyEnergy(55, 70);
    expect(repeat).toBe(0);
    expect(step).toBeGreaterThan(0);
    expect(dB(Math.sqrt(leap / step))).toBeGreaterThan(2);
  });

  it('a phrase longer than the breath is reported infeasible and still played to the end', () => {
    const x = play([on(0.05, 60, 0.95), off(24, 60)], 24.2);
    expect(kinds()).toContain('infeasible');
    expect(details()).toMatch(/breath/);
    expect(dB(rms(x, at(22), at(23.5)))).toBeGreaterThan(-30);
  }, 30_000);

  it('a breath snatched in a short rest makes the next note speak late (the §9.9 hesitation)', () => {
    const bc = model('BASS CLARINET');
    // A long first phrase, then a short rest: the player has to breathe in it, and the next onset waits.
    const phrase = (rest: number) => [on(0.05, 62, 0.6), on(2, 60, 0.6), off(2.02, 62), off(4.2, 60), on(4.2 + rest, 58, 0.6), off(6, 58)];
    const short = play(phrase(0.25), 6.2, { model: bc });
    expect(details()).toMatch(/breath taken in the short rest/);
    const long = play(phrase(1.5), 7.5, { model: bc });
    expect(details()).not.toMatch(/breath taken in the short rest/);
    const ts = speaks(short, 4.45, 5.2, 5.8); const tl = speaks(long, 5.7, 6.4, 7);
    expect(ts).toBeGreaterThan(tl + 0.01);
  });

  it('one player plays one line: FREE plays a chord and reports it, HUMAN keeps the top note', () => {
    const free = play([on(0.05, 60, 0.6), on(0.05, 64, 0.6), off(0.8, 60), off(0.8, 64)], 0.9);
    expect(kinds()).toContain('infeasible');
    const human = play([on(0.05, 60, 0.6), on(0.05, 64, 0.6), off(0.8, 60), off(0.8, 64)], 0.9, { performer: 2 });
    expect(kinds()).toContain('adjusted');
    expect(dB(rms(free, at(0.3), at(0.7))) - dB(rms(human, at(0.3), at(0.7)))).toBeGreaterThan(1);
    expect(upperRegister(human, at(0.3), 4096, hz(64))).toBeLessThan(0.93);
    expect(Math.abs(cents(human, at(0.3), 4096, hz(64)))).toBeLessThan(12);
  });

  it('out of range: played and reported, or moved an octave by HUMAN', () => {
    play([on(0.05, 40, 0.6), off(0.5, 40)], 0.6);
    expect(kinds()).toContain('infeasible');
    const x = play([on(0.05, 40, 0.6), off(0.6, 40)], 0.65, { performer: 2, vibrato: 0 });
    expect(kinds()).toContain('adjusted');
    expect(Math.abs(cents(x, at(0.3), 4096, hz(52)))).toBeLessThan(12);
  });

  it('ASSIST snatches a breath in a slur too long for one, and says so', () => {
    const evs = []; let t = 0.05;
    for (let i = 0; i < 40; i++) { const n = 60 + ((i * 7) % 12); evs.push(on(t, n, 0.9)); if (i > 0) evs.push(off(t + 0.02, 60 + (((i - 1) * 7) % 12))); t += 0.6; }
    evs.push(off(t, 60 + ((39 * 7) % 12)));
    play(evs, t + 0.2, { performer: 1 });
    expect(details()).toMatch(/quick breath/);
  }, 30_000);

  it('the articulation fx sets the attack: staccato is short, a breath attack slow', () => {
    const tng = play([on(0.05, 62, 0.6), off(0.6, 62)], 0.7, { vibrato: 0 });
    const brt = play([{ t: at(0.05), kind: 'fx', note: 62, id: 'art', value: 4 }, on(0.05, 62, 0.6), off(0.6, 62)], 0.7, { vibrato: 0 });
    expect(speaks(brt, 0.05, 0.4, 0.55)).toBeGreaterThan(speaks(tng, 0.05, 0.4, 0.55) + 0.01);
    const stc = play([{ t: at(0.05), kind: 'fx', note: 62, id: 'art', value: 3 }, on(0.05, 62, 0.6), off(0.4, 62)], 0.7, { vibrato: 0 });
    const plain = play([{ t: at(0.05), kind: 'fx', note: 62, id: 'art', value: 1 }, on(0.05, 62, 0.6), off(0.4, 62)], 0.7, { vibrato: 0 });
    expect(rms(stc, at(0.43), at(0.5))).toBeLessThan(rms(plain, at(0.43), at(0.5)));
  });
});
