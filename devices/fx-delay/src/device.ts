import { DelayLine, softclip, clamp, type DeviceDefinition, type ParamSpec } from '@wubl/device';

/** Linear ramp that lands exactly on its target. */
class Ramp {
  value: number; target: number;
  private inc = 0; private left = 0; private readonly n: number;
  constructor(v: number, ms: number, sr: number) { this.value = this.target = v; this.n = Math.max(1, Math.round((ms / 1000) * sr)); }
  set(t: number, snap = false): void {
    this.target = t;
    if (snap) { this.value = t; this.left = 0; return; }
    this.left = this.n; this.inc = (t - this.value) / this.n;
  }
  next(): number {
    if (this.left > 0) this.value = --this.left === 0 ? this.target : this.value + this.inc;
    return this.value;
  }
}

/** Note lengths for TIME, in beats (quarter notes). */
export const TIMES = ['1/16', '1/8', '3/16', '1/4', '3/8', '1/2'] as const;
export const BEATS = [0.25, 0.5, 0.75, 1, 1.5, 2] as const;
const MAX_SECONDS = 4; // 1/2 note down to 30 bpm

export const params: readonly ParamSpec[] = [
  { id: 'time', name: 'TIME', min: 0, max: 5, default: 2, step: 1, options: TIMES },
  { id: 'fdbk', name: 'FDBK', min: 0, max: 95, default: 42, unit: '%' },
  { id: 'tone', name: 'TONE', min: 400, max: 18000, default: 6100, curve: 'exp', unit: 'Hz' },
  { id: 'mix', name: 'MIX', min: 0, max: 100, default: 25, unit: '%' },
  { id: 'ping', name: 'PING', min: 0, max: 1, default: 1, step: 1, options: ['OFF', 'ON'] },
];

export const definition: DeviceDefinition = {
  name: 'fx-delay',
  role: 'effect',
  offlineSpans: true,
  color: '#1FD18A',
  params,
  pages: [
    { name: 'DELAY', params: ['time', 'fdbk', 'tone', 'mix'] },
    { name: 'STEREO', params: ['ping'] },
  ],
  create({ sampleRate: sr }) {
    const max = Math.ceil(MAX_SECONDS * sr) + 4;
    const dl = new DelayLine(max); const dr = new DelayLine(max);
    // A TIME or tempo change crossfades from the old tap to the new one (no click, no pitch swoop).
    // A change that arrives mid-fade waits for the fade to finish.
    let tapA = -1; let tapB = 0; // samples; -1 until the first render sees ctx.bpm
    let fadePos = 0; const fadeN = Math.round(0.04 * sr);
    const fdbk = new Ramp(0.42, 20, sr);
    const mix = new Ramp(0.25, 20, sr);
    let toneA = 0; let lpL = 0; let lpR = 0;
    let timeIdx = 2; let ping = 1; let pingMix = 1; let started = false;
    const setTone = (hz: number): void => { toneA = 1 - Math.exp((-2 * Math.PI * clamp(hz, 20, sr * 0.45)) / sr); };
    setTone(6100);
    return {
      param(id, v) {
        switch (id) {
          case 'time': timeIdx = clamp(Math.round(v), 0, BEATS.length - 1); break;
          case 'fdbk': fdbk.set(clamp(v, 0, 95) / 100, !started); break;
          case 'tone': setTone(v); break;
          case 'mix': mix.set(clamp(v, 0, 100) / 100, !started); break;
          case 'ping': ping = v >= 0.5 ? 1 : 0; if (!started) pingMix = ping; break;
        }
      },
      panic() { dl.clear(); dr.clear(); lpL = lpR = 0; },
      render(out, off, frames, ctx) {
        started = true;
        const target = clamp((BEATS[timeIdx]! * 60 * sr) / clamp(ctx.bpm, 20, 999), 2, max - 4);
        if (tapA < 0) tapA = target;
        if (fadePos === 0 && target !== tapA) { tapB = target; fadePos = 1; }
        const inp = ctx.input;
        const pingStep = 1 / (0.03 * sr);
        for (let i = 0; i < frames; i++) {
          const j = (off + i) * 2;
          const xl = inp ? inp[j]! : 0; const xr = inp ? inp[j + 1]! : 0;
          pingMix += pingMix < ping ? Math.min(pingStep, ping - pingMix) : -Math.min(pingStep, pingMix - ping);
          const fb = fdbk.next(); const m = mix.next();
          let wl = dl.read(tapA); let wr = dr.read(tapA);
          if (fadePos > 0) {
            const w = fadePos / fadeN;
            wl += w * (dl.read(tapB) - wl); wr += w * (dr.read(tapB) - wr);
            if (++fadePos > fadeN) { tapA = tapB; fadePos = 0; }
          }
          lpL += (wl - lpL) * toneA; lpR += (wr - lpR) * toneA;
          // Stereo: each side feeds itself. Ping-pong: mono in on the left, sides cross-feed.
          const mono = (xl + xr) * 0.5;
          const inL = xl + pingMix * (mono - xl);
          const inR = xr * (1 - pingMix);
          const fbL = lpL + pingMix * (lpR - lpL);
          const fbR = lpR + pingMix * (lpL - lpR);
          dl.write(softclip(inL + fb * fbL));
          dr.write(softclip(inR + fb * fbR));
          out[j] = xl + m * (wl - xl);
          out[j + 1] = xr + m * (wr - xr);
        }
      },
    };
  },
};
