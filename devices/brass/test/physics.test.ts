import { describe, expect, it } from 'vitest';
import type { DeviceEvent } from '@wubl/device';
import { MODELS } from '../src/models.ts';
import { live } from '../src/device.ts';
import { at, broadCentroid, centroid, cents, dB, hzOf, lowShare, oddVsEven, pitchNear, play, playReports, rms } from './util.ts';

const model = (name: string): number => MODELS.findIndex((m) => m.name === name);
const note = (n: number, vel: number, from = 0.05, hold = 1.2): DeviceEvent[] => [{ t: at(from), kind: 'on', note: n, vel }, { t: at(from + hold), kind: 'off', note: n }];

describe('brass: pitch and slots', () => {
  for (const [name, notes] of [
    ['DISTANT HORN', [50, 57, 62, 65, 69]], ['NIGHT TRUMPET', [58, 65, 70, 74]], ['FLUGEL', [60, 67, 72]],
    ['LOW WARMTH', [46, 53, 58]], ['EUPHONIUM', [46, 53, 58, 65]], ['TUBA FLOOR', [34, 41, 46]], ['CORNET SONG', [62, 69]],
  ] as const) {
    it(`${name} speaks each note in tune, on its own resonance, at p and f`, { timeout: 60_000 }, () => {
      for (const n of notes) for (const vel of [0.3, 0.85]) {
        const { mono } = play(note(n, vel, 0.05, 1.5), 1.4, { model: model(name) });
        const f = hzOf(n);
        const per = lowShare(mono, at(0.9), at(1.25), f);
        const c = cents(pitchNear(mono, at(0.9), at(1.35), f), f);
        expect(per, `${name} ${n} vel ${vel}: periodic at the note`).toBeGreaterThan(0.9);
        expect(Math.abs(c), `${name} ${n} vel ${vel}: ${c.toFixed(1)} cents`).toBeLessThan(15);
        expect(oddVsEven(mono, at(0.9), at(1.25), f), `${name} ${n} vel ${vel}: not an octave up`).toBeGreaterThan(-20);
      }
    });
  }
});

describe('brass: dynamics open the harmonics', () => {
  // Conical horns open less above mf than cylindrical brass: their steepening is near its shock by then
  // and the hand takes the top off (README, known gaps).
  for (const [name, n, ratio] of [['DISTANT HORN', 62, 1.15], ['NIGHT TRUMPET', 67, 1.2], ['LOW WARMTH', 53, 1.2]] as const) {
    it(`${name}: brighter and louder, continuously, from ppp to fff`, { timeout: 60_000 }, () => {
      const f = hzOf(n);
      const rows = [0.05, 0.2, 0.4, 0.6, 0.8, 1].map((vel) => {
        const { mono } = play(note(n, vel), 1.0, { model: model(name), mute: 1 });
        return { vel, c: centroid(mono, at(0.5), at(0.95), f), l: dB(rms(mono, at(0.5), at(0.95))) };
      });
      for (let i = 1; i < rows.length; i++) {
        expect(rows[i]!.c, `centroid at vel ${rows[i]!.vel}`).toBeGreaterThan(rows[i - 1]!.c * 0.93);
        expect(rows[i]!.l, `level at vel ${rows[i]!.vel}`).toBeGreaterThan(rows[i - 1]!.l);
      }
      expect(Math.max(...rows.map((r) => r.c)) / rows[0]!.c).toBeGreaterThan(ratio);
      expect(rows.at(-1)!.c / rows[0]!.c).toBeGreaterThan(ratio * 0.95);
      expect(rows.at(-1)!.l - rows[0]!.l).toBeGreaterThan(25);
    });
  }
});

describe('brass: bores differ', () => {
  it('trumpet brighter than cornet, cornet brighter than flugelhorn, at the same note and dynamic', { timeout: 30_000 }, () => {
    const c = (m: string) => { const { mono } = play(note(67, 0.6), 1.0, { model: model(m), mute: 1, axis: 0, distance: 10 }); return centroid(mono, at(0.5), at(0.95), hzOf(67)); };
    const tp = c('NIGHT TRUMPET'), co = c('CORNET SONG'), fl = c('FLUGEL');
    expect(tp).toBeGreaterThan(co * 1.05);
    expect(co).toBeGreaterThan(fl * 1.05);
  });
});

describe('brass: the bell as a load', () => {
  it('mutes change colour and level, and the player keeps the pitch', { timeout: 60_000 }, () => {
    const f = hzOf(67);
    const open = play(note(67, 0.6), 1.0, { model: model('NIGHT TRUMPET'), mute: 1 }).mono;
    const lo = dB(rms(open, at(0.5), at(0.95))); const co = centroid(open, at(0.5), at(0.95), f);
    for (const m of [2, 3, 4, 5]) {
      const x = play(note(67, 0.6), 1.0, { model: model('NIGHT TRUMPET'), mute: m }).mono;
      expect(lowShare(x, at(0.55), at(0.95), f), `mute ${m} speaks`).toBeGreaterThan(0.9);
      expect(Math.abs(cents(pitchNear(x, at(0.55), at(0.95), f), f)), `mute ${m} in tune`).toBeLessThan(20);
      const l = dB(rms(x, at(0.5), at(0.95)));
      expect(l, `mute ${m} quieter`).toBeLessThan(lo - 1);
      expect(Math.abs(centroid(x, at(0.5), at(0.95), f) / co - 1), `mute ${m} changes colour`).toBeGreaterThan(0.08);
    }
  });
  it("a horn player's hand deeper in the bell darkens the sound", { timeout: 30_000 }, () => {
    const c = (hand: number) => centroid(play(note(62, 0.6), 1.0, { model: model('DISTANT HORN'), hand }).mono, at(0.5), at(0.95), hzOf(62));
    expect(c(90)).toBeLessThan(c(10) * 0.9);
  });
});

describe('brass: onsets and memory', () => {
  const rise = (x: Float64Array, from: number) => {
    const ref = rms(x, from + at(0.4), from + at(0.6));
    for (let t = from; t < from + at(0.4); t += at(0.002)) if (rms(x, t, t + at(0.004)) > ref * 0.3) return (t - from) / 48000;
    return 0.4;
  };
  it('air-led onsets speak later than immediate ones', { timeout: 30_000 }, () => {
    const air = play(note(62, 0.5, 0.05, 0.8), 0.9, { model: model('DISTANT HORN'), artic: 1 }).mono;
    const imm = play(note(62, 0.5, 0.05, 0.8), 0.9, { model: model('DISTANT HORN'), artic: 9 }).mono;
    expect(rise(air, at(0.05))).toBeGreaterThan(rise(imm, at(0.05)) + 0.02);
  });
  it('a repeated tongued note finds the air column still moving: it speaks faster', { timeout: 30_000 }, () => {
    const ev: DeviceEvent[] = [...note(62, 0.6, 0.05, 0.3), ...note(62, 0.6, 0.4, 0.5)];
    const x = play(ev, 1.0, { model: model('DISTANT HORN'), artic: 3 }).mono;
    expect(rise(x, at(0.4))).toBeLessThan(rise(x, at(0.05)));
  });
  it('a slur keeps sounding through the change (no gap), a valve change too', { timeout: 30_000 }, () => {
    for (const [a, b] of [[62, 65], [62, 64]] as const) {
      const ev: DeviceEvent[] = [{ t: at(0.05), kind: 'on', note: a, vel: 0.6 }, { t: at(0.6), kind: 'on', note: b, vel: 0.6 }, { t: at(0.61), kind: 'off', note: a }, { t: at(1.2), kind: 'off', note: b }];
      const x = play(ev, 1.2, { model: model('DISTANT HORN') }).mono;
      const ref = rms(x, at(0.3), at(0.55));
      let lo = Infinity; for (let t = at(0.55); t < at(0.8); t += at(0.005)) lo = Math.min(lo, rms(x, t, t + at(0.01)));
      expect(lo / ref, `${a}→${b}`).toBeGreaterThan(0.15);
      expect(lowShare(x, at(0.85), at(1.15), hzOf(b))).toBeGreaterThan(0.9);
    }
  });
  it('the trombone slides between positions (the pitch passes through the notes between)', { timeout: 30_000 }, () => {
    const ev: DeviceEvent[] = [{ t: at(0.05), kind: 'on', note: 46, vel: 0.6 }, { t: at(0.6), kind: 'on', note: 41, vel: 0.6 }, { t: at(0.61), kind: 'off', note: 46 }, { t: at(1.4), kind: 'off', note: 41 }];
    const x = play(ev, 1.4, { model: model('LOW WARMTH'), players: 1, artic: 10 }).mono;
    expect(lowShare(x, at(1.0), at(1.35), hzOf(41))).toBeGreaterThan(0.9);
    const mid = pitchNear(x, at(0.62), at(0.7), hzOf(43.5));
    expect(mid).toBeLessThan(hzOf(46) * 0.99);
    expect(mid).toBeGreaterThan(hzOf(41) * 1.01);
  });
});

describe('brass: the horn section', () => {
  it('divides a four-note chord 1/3 high, 2/4 low', () => {
    const ev: DeviceEvent[] = [65, 62, 57, 50].map((n) => ({ t: at(0.05), kind: 'on', note: n, vel: 0.5 }) as DeviceEvent);
    play(ev, 0.3, { model: model('FOUR HORNS') });
    expect(live.players.slice(0, 4).map((p) => p.note)).toEqual([65, 57, 62, 50]);
  });
  it('blends: four horns in unison at pp are not much brighter than one', { timeout: 60_000 }, () => {
    // Over 2.4 s, so the slow beating between the players averages out.
    const one = play(note(62, 0.25, 0.05, 3), 3.0, { model: model('FOUR HORNS'), players: 1 }).mono;
    const four = play(note(62, 0.25, 0.05, 3), 3.0, { model: model('FOUR HORNS') }).mono;
    expect(broadCentroid(four, at(0.5), at(2.9))).toBeLessThan(broadCentroid(one, at(0.5), at(2.9)) * 1.15);
    expect(lowShare(four, at(0.5), at(2.9), hzOf(62))).toBeGreaterThan(0.8);
  });
  it('staggers breathing on a long unison note, and reports it; a lone player has to break', { timeout: 120_000 }, () => {
    const ev = note(62, 0.6, 0.05, 24);
    const sec = playReports(ev, 24.5, { model: model('FOUR HORNS') });
    const breaths = sec.entries.filter((e) => /breathes; .* holds/.test(e.detail));
    expect(breaths.length).toBeGreaterThan(0);
    const ref = rms(sec.mono, at(1), at(3));
    let lo = Infinity; for (let t = at(1); t < at(23.5); t += at(0.05)) lo = Math.min(lo, rms(sec.mono, t, t + at(0.05)));
    expect(lo / ref).toBeGreaterThan(0.2);
    const solo = playReports(ev, 24.5, { model: model('DISTANT HORN') });
    expect(solo.entries.some((e) => /outlasts a breath/.test(e.detail))).toBe(true);
  });
});
