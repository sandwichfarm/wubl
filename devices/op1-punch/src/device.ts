import { Svf, clamp, softclip, type ParamSpec } from '@wubl/device';
import { defineFx } from '@wubl/op1/module';

/**
 * punch: a hard-hitting lowpass.
 * FREQ    the cutoff, 40 Hz .. 16 kHz.
 * PUNCH   how far each hit throws the cutoff open (envelope follower on the input).
 * ROUNDS  how many filter stages (1..4 rounds of 12 dB), so the slope gets steeper.
 * POWER   drive into a soft clipper, with level compensation.
 * The OP-1 page has no mix; wubl adds MIX on a second page.
 */
export const params: readonly ParamSpec[] = [
  { id: 'freq', name: 'FREQ', min: 0, max: 99, default: 48, step: 1 },
  { id: 'punch', name: 'PUNCH', min: 0, max: 99, default: 48, step: 1 },
  { id: 'rounds', name: 'ROUNDS', min: 1, max: 4, default: 2, step: 1 },
  { id: 'power', name: 'POWER', min: 0, max: 99, default: 30, step: 1 },
];
export const T1 = ['freq', 'punch', 'rounds', 'power'] as const;

export const definition = defineFx({
  name: 'punch',
  params,
  t1: T1,
  surface: { w: 480, h: 240 },
  create(sr) {
    const fl = [0, 1, 2, 3].map(() => new Svf(sr));
    const fr = [0, 1, 2, 3].map(() => new Svf(sr));
    let freq = 0.48; let punch = 0.48; let rounds = 2; let power = 0.3;
    let fol = 0; let slow = 0; let cut = 0; let n = 0;
    const atk = 1 - Math.exp(-1 / (0.002 * sr)); const rel = 1 - Math.exp(-1 / (0.12 * sr));
    const slowA = 1 - Math.exp(-1 / (0.25 * sr));
    const cutA = 1 - Math.exp(-1 / (0.003 * sr));
    return {
      param(id, v) {
        if (id === 'freq') freq = clamp(v / 99, 0, 1);
        else if (id === 'punch') punch = clamp(v / 99, 0, 1);
        else if (id === 'rounds') rounds = clamp(Math.round(v), 1, 4);
        else if (id === 'power') power = clamp(v / 99, 0, 1);
      },
      panic() { for (const f of [...fl, ...fr]) f.reset(); fol = slow = 0; },
      wet(wet, input, off, frames) {
        const drive = 1 + power * 9;
        const makeup = 1 / (1 + power * 1.8);
        for (let i = off; i < off + frames; i++) {
          const j = i * 2;
          const xl = input[j]!; const xr = input[j + 1]!;
          const a = Math.max(Math.abs(xl), Math.abs(xr));
          fol += (a - fol) * (a > fol ? atk : rel);
          slow += (a - slow) * slowA;
          // a hit: the fast follower jumps above the slow one
          const hit = Math.max(0, fol - slow * 1.1);
          const target = 40 * Math.pow(400, freq) * Math.pow(2, punch * 6 * Math.min(1, hit * 4));
          cut += (target - cut) * cutA;
          if ((n++ & 15) === 0) for (let k = 0; k < rounds; k++) { fl[k]!.set(Math.min(cut, sr * 0.45), 0.15); fr[k]!.set(Math.min(cut, sr * 0.45), 0.15); }
          let yl = xl; let yr = xr;
          for (let k = 0; k < rounds; k++) { fl[k]!.process(yl); yl = fl[k]!.lp; fr[k]!.process(yr); yr = fr[k]!.lp; }
          wet[j] = softclip(yl * drive) * makeup;
          wet[j + 1] = softclip(yr * drive) * makeup;
        }
      },
    };
  },
});
