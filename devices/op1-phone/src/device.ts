import { Noise, Smoother, Svf, clamp, softclip, type ParamSpec } from '@wubl/device';
import { defineFx } from '@wubl/op1/module';

/**
 * phone: a hacked telephone line. Mono, like a handset; the same signal on L and R.
 * TONE     (Q) the band-pass of the line: centre 250 Hz .. 4 kHz, about
 *          two octaves wide, a little resonant.
 * GSM      (W) mobile codec damage: the band narrows (3.4 kHz down to 1.2 kHz),
 *          the voice is mu-law companded to fewer levels (8 bits down to 3),
 *          the level steps from one 20 ms frame to the next, and lost frames
 *          are concealed by repeating the last good one (up to ~35% of frames).
 * BAUD     (E) sample-rate reduction with no anti-aliasing, full rate down to
 *          about 400 Hz.
 * TELEMTRY (R) a line that misbehaves: 300-baud FSK modem chatter (1070/1270 Hz)
 *          in bursts, crackle, hiss and dropped frames. The line noise is gated
 *          by the input (1.5 s hang), so an empty track stays silent.
 * Inferred (the guide only names the encoders): everything about how each
 * stage works and its ranges. The OP-1 page has no mix; wubl adds MIX on a second page.
 */
export const params: readonly ParamSpec[] = [
  { id: 'tone', name: 'TONE', min: 0, max: 99, default: 50, step: 1 },
  { id: 'gsm', name: 'GSM', min: 0, max: 99, default: 30, step: 1 },
  { id: 'baud', name: 'BAUD', min: 0, max: 99, default: 15, step: 1 },
  { id: 'telemetry', name: 'TELEMTRY', min: 0, max: 99, default: 10, step: 1 },
];
export const T1 = ['tone', 'gsm', 'baud', 'telemetry'] as const;

export const definition = defineFx({
  name: 'phone',
  params,
  t1: T1,
  surface: { w: 480, h: 240 },
  create(sr) {
    const hp = new Svf(sr); const lp = new Svf(sr); const band = new Svf(sr);
    const tone = new Smoother(0.5, 30, sr);
    const gsmS = new Smoother(0.3, 30, sr);
    let gsm = 0.3; let baud = 0.15; let tel = 0.1; let started = false;
    const noise = new Noise(0x51ab0e);
    const frameLen = Math.max(16, Math.round(0.02 * sr));
    const last = new Float32Array(frameLen); // the last good frame, for concealment
    let pos = 0; let lost = false; let frameGain = 1; let drop = false; let n = 0;
    let dropG = 1; const dropA = 1 - Math.exp(-1 / (0.001 * sr));
    // baud: sample and hold
    let hPhase = 1; let hold = 0;
    // telemetry: FSK modem
    // the line only misbehaves while something is on it: a follower with a ~1.5 s hang
    let inEnv = 0; let hang = 0; let gate = 0;
    const hangLen = Math.round(1.5 * sr); const gateA = 1 - Math.exp(-1 / (0.05 * sr));
    let fskPhase = 0; let bitPhase = 0; let bit = 0; let burst = false; let burstLeft = 0;
    const TAU = Math.PI * 2;
    const MU = 255; const LMU = Math.log(1 + MU);
    return {
      param(id, v) {
        const u = clamp(v / 99, 0, 1);
        if (id === 'tone') { tone.target = u; if (!started) tone.value = u; }
        else if (id === 'gsm') { gsm = u; gsmS.target = u; if (!started) gsmS.value = u; }
        else if (id === 'baud') baud = u;
        else if (id === 'telemetry') tel = u;
      },
      panic() { hp.reset(); lp.reset(); band.reset(); last.fill(0); pos = 0; lost = false; hold = 0; hPhase = 1; burst = false; },
      wet(wet, input, off, frames) {
        started = true;
        const hInc = Math.pow(400 / sr, baud); // 1 = every sample
        for (let i = off; i < off + frames; i++) {
          const j = i * 2;
          let x = (input[j]! + input[j + 1]!) * 0.5;
          const ax = Math.abs(x);
          inEnv = ax > inEnv ? ax : inEnv * 0.9995;
          if (inEnv > 1e-3) hang = hangLen; else if (hang > 0) hang--;
          gate += ((hang > 0 ? 1 : 0) - gate) * gateA;
          const t = tone.next(); const g = gsmS.next();
          if ((n++ & 15) === 0) {
            const fc = 250 * Math.pow(16, t);
            hp.set(fc / 2, 0.3); lp.set(fc * 2, 0.35);
            band.set(3400 * (1 - 0.65 * g), 0.1);
          }
          // the line's band
          hp.process(x); lp.process(hp.hp); x = lp.lp * 1.3;
          // GSM: frame clock
          if (pos === 0) {
            lost = noise.next() * 0.5 + 0.5 < gsm * 0.35;
            frameGain = 1 - gsm * 0.45 * (noise.next() * 0.5 + 0.5);
            drop = noise.next() * 0.5 + 0.5 < tel * 0.15;
          }
          if (g > 0.001) {
            band.process(x); x = x + (band.lp - x) * Math.min(1, g * 3);
            const levels = Math.pow(2, 7 - 5 * g);
            const s = x < 0 ? -1 : 1;
            const m = Math.round((Math.log(1 + MU * Math.min(1, Math.abs(x))) / LMU) * levels) / levels;
            x = ((s * (Math.pow(1 + MU, m) - 1)) / MU) * frameGain;
          }
          if (lost) x = last[pos]! * 0.85;
          else last[pos] = x;
          if (++pos >= frameLen) pos = 0;
          // BAUD: sample and hold, the first sample is due at once
          if (hPhase >= 1) { hPhase -= Math.floor(hPhase); hold = x; }
          hPhase += hInc;
          x = hold;
          // TELEMETRY
          if (tel > 0 && gate > 1e-4) {
            const tg = tel * gate;
            if (--burstLeft <= 0) {
              burst = noise.next() * 0.5 + 0.5 < tel * 0.8;
              burstLeft = Math.round(sr * (0.15 + 0.5 * (noise.next() * 0.5 + 0.5)));
            }
            bitPhase += 300 / sr;
            if (bitPhase >= 1) { bitPhase -= 1; bit = noise.next() > 0 ? 1 : 0; }
            fskPhase += (bit ? 1270 : 1070) / sr; if (fskPhase >= 1) fskPhase -= 1;
            if (burst) x += Math.sin(fskPhase * TAU) * tg * 0.22;
            const r = noise.next();
            x += r * tg * 0.03;
            if (r > 1 - tel * 0.0015) x += (noise.next() > 0 ? 0.6 : -0.6) * tg;
          }
          dropG += ((drop ? 0 : 1) - dropG) * dropA;
          const y = softclip(x * dropG * 1.3) * 0.8;
          wet[j] = y; wet[j + 1] = y;
        }
      },
    };
  },
});
