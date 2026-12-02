import { Noise, clamp, type ParamSpec } from '@wubl/device';
import { defineSynth, type VoiceCore } from '@wubl/op1/module';

/**
 * string: a waveguide string (Karplus-Strong). Each voice is a pair of strings,
 * each a delay line one period long with a lowpass in the loop, set ringing by
 * an impulse. The OP-1 guide gives the four labels only; the mappings below are
 * inferred from the labels and the screen.
 *   Q TENSION  how stiff the string is: the loop lowpass opens (brighter, longer
 *              highs, metallic at the top; key-tracked so high notes keep their
 *              fundamental) and a hard pluck starts slightly sharp and settles,
 *              as a real string does under high tension. Its phase delay is
 *              taken off the loop, so the string stays in tune (within ~3 cents).
 *   W DECAY    how long the string rings, 0.15 s .. 12 s (T60 of the fundamental;
 *              the loop lowpass shortens the highs further, more so at low TENSION).
 *   E DETUNE   the second string's detune, 0 .. 30 cents, panned apart: a slow
 *              beat at first, a chorus of two strings at the top.
 *   R IMPULSE  impulse type (the IMP ladder and IMP TYPE bar): a soft, dark
 *              pluck at 0, a bright pick around the middle, and toward 99 a
 *              struck string (a short hammer pulse) instead of noise.
 * Velocity also brightens the impulse. A legato note glides the string and
 * plucks it again softly, without clearing it.
 */
export const params: readonly ParamSpec[] = [
  { id: 'tension', name: 'TENSION', min: 0, max: 99, default: 55, step: 1 },
  { id: 'decay', name: 'DECAY', min: 0, max: 99, default: 60, step: 1 },
  { id: 'detune', name: 'DETUNE', min: 0, max: 99, default: 25, step: 1 },
  { id: 'impulse', name: 'IMPULSE', min: 0, max: 99, default: 40, step: 1 },
];
export const T1 = ['tension', 'decay', 'detune', 'impulse'] as const;

export const definition = defineSynth({
  name: 'string',
  params,
  t1: T1,
  surface: { w: 480, h: 240 },
  gain: 0.85,
  create(sr) {
    const p = { tension: 0.55, decay: 0.6, detune: 0.25, impulse: 0.4 };
    // loop lowpass coefficient (y += la·(x − y)) before key tracking
    let la = 0.5;
    let t60 = 1; let detRatio = 1;
    // delay lines long enough for MIDI 0 (≈ 8.2 Hz), a power of two for masking
    let size = 2; while (size < sr / 7 + 8) size <<= 1;
    const mask = size - 1;
    const bendK = Math.exp(-1 / (0.06 * sr));
    let seed = 0x5791ab3d;

    const derive = (): void => {
      la = 0.12 + 0.86 * Math.pow(p.tension, 0.7);
      t60 = 0.15 * Math.pow(80, p.decay);
      detRatio = Math.pow(2, (p.detune * p.detune * 30) / 1200);
    };

    class Voice implements VoiceCore {
      readonly a = new Float32Array(size);
      readonly b = new Float32Array(size);
      readonly noise = new Noise((seed = (seed * 1664525 + 1013904223) >>> 0));
      w = 0; lpA = 0; lpB = 0;
      // excitation
      excLeft = 0; excLen = 1; excPos = 0; exc = 0; excC = 0.5; excNorm = 1; excKick = 0; excGain = 1;
      bend = 0;
      // per-pitch cache
      la = 0.5; lastHz = -1; lastT60 = -1; lastLa = -1; lastDet = -1; lenA = 2; lenB = 2; gA = 0.99; gB = 0.99;
      start(vel: number, hz: number, retrig: boolean): void {
        if (retrig) { this.a.fill(0); this.b.fill(0); this.lpA = 0; this.lpB = 0; }
        const per = sr / Math.max(8, hz);
        this.excLen = Math.max(4, Math.min(size - 4, Math.round(per)));
        this.excLeft = this.excLen; this.excPos = 0; this.exc = 0;
        const u = p.impulse;
        // noise brightness from impulse and velocity, normalised for the lowpass's loss
        const c = clamp((0.04 + 0.96 * Math.min(1, u * 1.6)) * (0.55 + 0.45 * vel), 0.02, 1);
        this.excC = c;
        this.excNorm = 0.8 * Math.sqrt((2 - c) / c) * 0.5;
        this.excKick = Math.max(0, (u - 0.6) / 0.4);
        this.excGain = retrig ? 1 : 0.5;
        this.bend = retrig ? p.tension * u : 0;
      }
      tick(hz: number, o: Float32Array): void {
        if (hz !== this.lastHz || t60 !== this.lastT60 || la !== this.lastLa || detRatio !== this.lastDet || this.bend > 2e-3) {
          this.lastHz = hz; this.lastT60 = t60; this.lastLa = la; this.lastDet = detRatio;
          const f = hz * (1 + 0.018 * this.bend);
          const max = size - 4;
          // key-tracked loop lowpass: its corner stays a few harmonics above the note
          const k = Math.min(0.98, Math.max(la, (2 * Math.PI * f * (6 + 14 * p.tension)) / sr));
          this.la = k;
          // its phase delay at the fundamental, taken off the delay so the string stays in tune
          const wv = (2 * Math.PI * f) / sr; const c = 1 - k;
          const fd = Math.atan2(c * Math.sin(wv), 1 - c * Math.cos(wv)) / wv;
          this.lenA = clamp(sr / f - fd, 2, max);
          this.lenB = clamp(sr / (f * detRatio) - fd, 2, max);
          this.gA = Math.exp(-6.9 / (f * t60));
          this.gB = Math.exp(-6.9 / (f * detRatio * t60));
          this.bend = this.bend > 2e-3 ? this.bend * bendK : 0;
        }
        // impulse
        let e = 0;
        if (this.excLeft > 0) {
          this.excLeft--;
          this.exc += this.excC * (this.noise.next() - this.exc);
          const k = this.excKick;
          const hw = this.excLen * 0.2;
          const hammer = this.excPos < hw ? Math.sin((Math.PI * (this.excPos + 0.5)) / hw) * 1.2 : 0;
          e = ((1 - k) * this.exc * this.excNorm + k * hammer) * this.excGain;
          this.excPos++;
        }
        const w = this.w;
        // string A
        let pos = w - this.lenA; let i = Math.floor(pos); let fr = pos - i;
        let r = this.a[i & mask]! + (this.a[(i + 1) & mask]! - this.a[i & mask]!) * fr;
        this.lpA += this.la * (r - this.lpA);
        const ya = this.lpA * this.gA + e;
        this.a[w] = ya;
        // string B
        pos = w - this.lenB; i = Math.floor(pos); fr = pos - i;
        r = this.b[i & mask]! + (this.b[(i + 1) & mask]! - this.b[i & mask]!) * fr;
        this.lpB += this.la * (r - this.lpB);
        const yb = this.lpB * this.gB + e;
        this.b[w] = yb;
        this.w = (w + 1) & mask;
        o[0] = 0.62 * ya + 0.38 * yb;
        o[1] = 0.38 * ya + 0.62 * yb;
      }
    }
    derive();
    return {
      param(id, v) {
        if (id in p) { (p as Record<string, number>)[id] = clamp(v / 99, 0, 1); derive(); }
      },
      voice: () => new Voice(),
    };
  },
});
