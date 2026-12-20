import { Osc, Smoother, Svf, clamp, coef, midiToHz, softclip, type DeviceDefinition } from '@wubl/device';

/**
 * acid: a monophonic squelch bass. One oscillator (saw or square) into a
 * resonant 4-pole (or 2-pole) lowpass with a decaying envelope, a VCA and a
 * drive stage. Overlapping notes slide without retriggering; velocity above
 * ~0.6 is accent (more envelope, shorter decay, more level).
 *
 * Note FX (per step): SLD ON makes the note slide from the previous note even
 * when they do not overlap; ACC > 0 forces accent at that amount for the note,
 * overriding the velocity-derived accent.
 */

const STACK = 16; // held-note memory (oldest dropped on overflow)

export const definition: DeviceDefinition = {
  name: 'acid',
  role: 'instrument',
  color: '#C8F03C',
  surface: { w: 320, h: 120 },
  params: [
    { id: 'cutoff', name: 'CUTOFF', min: 40, max: 8000, default: 420, curve: 'exp', unit: 'Hz' },
    { id: 'reso', name: 'RESO', min: 0, max: 1, default: 0.7 },
    { id: 'envmod', name: 'ENV MOD', min: 0, max: 1, default: 0.55 },
    { id: 'decay', name: 'DECAY', min: 30, max: 2500, default: 320, curve: 'exp', unit: 'ms' },
    { id: 'wave', name: 'WAVE', min: 0, max: 1, default: 0, options: ['SAW', 'SQR'] },
    { id: 'slide', name: 'SLIDE', min: 10, max: 600, default: 70, curve: 'exp', unit: 'ms' },
    { id: 'accent', name: 'ACCENT', min: 0, max: 1, default: 0.6 },
    { id: 'tune', name: 'TUNE', min: -12, max: 12, default: 0, step: 1, unit: 'st' },
    { id: 'drive', name: 'DRIVE', min: 0, max: 1, default: 0.3 },
    { id: 'poles', name: 'SLOPE', min: 0, max: 1, default: 0, options: ['24DB', '12DB'] },
    { id: 'level', name: 'LEVEL', min: 0, max: 1, default: 0.7 },
  ],
  pages: [
    { name: 'FILTER', params: ['cutoff', 'reso', 'envmod', 'decay'] },
    { name: 'VOICE', params: ['wave', 'slide', 'accent', 'tune'] },
    { name: 'OUTPUT', params: ['drive', 'poles', 'level'] },
  ],
  noteFx: [
    { id: 'slide', name: 'SLD', min: 0, max: 1, default: 0, options: ['OFF', 'ON'] },
    { id: 'accent', name: 'ACC', min: 0, max: 1, default: 0 },
  ],
  create({ sampleRate: sr }) {
    const osc = new Osc();
    const svf = new Svf(sr);
    const cutoff = new Smoother(420, 15, sr);
    const level = new Smoother(0.7, 10, sr);
    const accSm = new Smoother(0, 4, sr);

    // Params.
    let reso = 0.7, envmod = 0.55, decay = 0.32, wave = 0, accent = 0.6, tune = 0, drive = 0.3, poles = 0;
    let glideA = 0;
    const setSlide = (ms: number) => { glideA = 1 - Math.exp(-1 / Math.max(1, (ms / 1000 / 3) * sr)); };
    setSlide(70);

    // Held notes, most recent last.
    const stack = new Int16Array(STACK);
    let held = 0;

    // Voice state.
    let pitch = 60, target = 60;
    let amp = 0, ampStage = 0; // 0 idle, 1 attack, 2 held, 3 release
    let fenv = 0, fenvCoef = 0;
    const attackInc = 1 / (0.002 * sr);
    const relCoef = coef(0.012, sr);
    let acc = 0;
    // Pending note FX for the next noteOn of `fxNote` (consumed by it).
    let fxNote = -1, fxSlide = false, fxAcc = 0;
    let played = false; // a previous note exists to slide from

    // 4-pole zero-delay-feedback ladder state.
    let s1 = 0, s2 = 0, s3 = 0, s4 = 0;

    const remove = (note: number) => {
      let w = 0;
      for (let r = 0; r < held; r++) if (stack[r] !== note) stack[w++] = stack[r]!;
      held = w;
    };
    const velAccent = (vel: number) => accent * clamp((vel - 0.6) / 0.4, 0, 1);
    const trigger = (a: number) => {
      acc = a;
      accSm.target = acc;
      fenv = 1;
      fenvCoef = coef(decay * (1 - 0.6 * acc), sr);
      if (ampStage === 0) { osc.phase = 0.25; amp = 0; accSm.value = acc; }
      ampStage = 1;
    };

    return {
      noteFx(note, id, v) {
        if (note !== fxNote) { fxNote = note; fxSlide = false; fxAcc = 0; }
        if (id === 'slide') fxSlide = Math.round(v) >= 1;
        else if (id === 'accent') fxAcc = clamp(v, 0, 1);
      },
      noteOn(note, vel) {
        const mine = fxNote === note;
        const slideIn = mine && fxSlide && played;
        const forced = mine ? fxAcc : 0;
        fxNote = -1; fxSlide = false; fxAcc = 0;
        const a = forced > 0 ? forced : velAccent(vel);
        const legato = held > 0 && ampStage !== 0 && ampStage !== 3;
        remove(note);
        if (held === STACK) { stack.copyWithin(0, 1); held--; }
        stack[held++] = note;
        target = note;
        played = true;
        if (legato) { acc = a; accSm.target = acc; } // slide: no retrigger
        else if (slideIn && ampStage !== 0) { acc = a; accSm.target = acc; ampStage = 1; } // tie a releasing note: glide, gate back open
        else if (slideIn) trigger(a); // idle: retrigger, but glide from the last pitch
        else { pitch = note; trigger(a); }
      },
      noteOff(note) {
        const wasTop = held > 0 && stack[held - 1] === note;
        remove(note);
        if (!wasTop) return;
        if (held > 0) target = stack[held - 1]!; // slide back to the note still held
        else if (ampStage !== 0) ampStage = 3;
      },
      panic() {
        held = 0; amp = 0; ampStage = 0; fenv = 0; acc = 0; accSm.value = accSm.target = 0;
        fxNote = -1; fxSlide = false; fxAcc = 0; played = false;
        s1 = s2 = s3 = s4 = 0; svf.reset();
      },
      param(id, v) {
        switch (id) {
          case 'cutoff': cutoff.target = v; break;
          case 'reso': reso = v; break;
          case 'envmod': envmod = v; break;
          case 'decay': decay = v / 1000; break;
          case 'wave': wave = Math.round(v) === 1 ? 1 : 0; break;
          case 'slide': setSlide(v); break;
          case 'accent': accent = v; break;
          case 'tune': tune = v; break;
          case 'drive': drive = v; break;
          case 'poles': poles = Math.round(v); break;
          case 'level': level.target = v; break;
        }
      },
      render(out, offset, frames) {
        const nyq = sr * 0.45;
        // A slide updates pitch every sample. Held notes keep their step until the next event.
        const steady = ampStage !== 0 && pitch === target ? midiToHz(target + tune) / sr : 0;
        const driveGain = 1 + 7 * drive, trim = 1 / (1 + 1.5 * drive);
        const envOctaves = envmod * 5, k = reso * 3.9, bass = 1 + 0.6 * reso, svfRes = reso * 0.95;
        for (let i = 0; i < frames; i++) {
          const fc0 = cutoff.next();
          const lvl = level.next();
          const a = accSm.next();
          if (ampStage === 0) continue; // exact silence when idle

          // Envelopes.
          if (ampStage === 1) { amp += attackInc; if (amp >= 1) { amp = 1; ampStage = 2; } }
          else if (ampStage === 3) { amp *= relCoef; if (amp < 1e-5) { amp = 0; ampStage = 0; continue; } }
          const fe = fenv;
          fenv *= fenvCoef;

          // Pitch glide and oscillator.
          let cycles = steady;
          if (!cycles) {
            pitch += (target - pitch) * glideA;
            cycles = midiToHz(pitch + tune) / sr;
          }
          const x = osc.nextStep(cycles, wave);

          // Cutoff: base × up to 5 octaves of envelope, plus accent sweep.
          const fc = clamp(fc0 * Math.pow(2, (envOctaves + a * 2.5) * fe), 20, nyq);
          let y: number;
          if (poles === 0) {
            const g = Math.tan((Math.PI * fc) / sr);
            const G = g / (1 + g);
            const inv = 1 / (1 + g);
            const S = G * G * G * s1 * inv + G * G * s2 * inv + G * s3 * inv + s4 * inv;
            const G4 = G * G * G * G;
            const xin = x * bass; // keep some bass as resonance rises
            const y4 = (G4 * xin + S) / (1 + k * G4);
            const u = softclip(xin - k * y4);
            let v = (u - s1) * G; const y1 = v + s1; s1 = y1 + v;
            v = (y1 - s2) * G; const y2 = v + s2; s2 = y2 + v;
            v = (y2 - s3) * G; const y3 = v + s3; s3 = y3 + v;
            v = (y3 - s4) * G; y = v + s4; s4 = y + v;
          } else {
            svf.set(fc, svfRes);
            svf.process(x * 0.8);
            y = svf.lp;
          }

          // Drive, VCA with accent, output.
          const d = softclip(y * driveGain) * trim * 1.2;
          const s = clamp(d * amp * lvl * (0.7 + 0.45 * a), -1, 1);
          out[(offset + i) * 2] = s;
          out[(offset + i) * 2 + 1] = s;
        }
      },
    };
  },
};
