// Modules with one known flaw each (and clean ones), written the way an agent writes them: plain JavaScript
// against the device SDK global `wubl`. The workbench's unit tests check each flaw is caught by its own check and
// only that one; the e2e test patches FUZZSAW from flawed to clean through the agent tools.

/** A clean effect: smoothed one-pole low-pass with a dry/wet MIX. */
export const SOFTLP = `const { runDevice, Smoother } = wubl;
runDevice({
  name: 'SOFTLP', role: 'effect',
  params: [
    { id: 'cutoff', name: 'CUTOFF', min: 40, max: 18000, default: 2000, curve: 'exp', unit: 'Hz' },
    { id: 'mix', name: 'MIX', min: 0, max: 1, default: 1 },
  ],
  pages: [{ name: 'MAIN', params: ['cutoff', 'mix'] }],
  create({ sampleRate }) {
    const cut = new Smoother(2000, 20, sampleRate), wet = new Smoother(1, 20, sampleRate);
    let l = 0, r = 0;
    return {
      param(id, v) { if (id === 'cutoff') cut.target = v; else if (id === 'mix') wet.target = v; },
      render(out, offset, frames, ctx) {
        for (let i = 0; i < frames; i++) {
          const j = (offset + i) * 2, a = 1 - Math.exp(-2 * Math.PI * cut.next() / sampleRate), m = wet.next();
          const xl = ctx.input[j], xr = ctx.input[j + 1];
          l += a * (xl - l); r += a * (xr - r);
          if (Math.abs(l) < 1e-20) l = 0; if (Math.abs(r) < 1e-20) r = 0;
          out[j] = m === 0 ? xl : xl + (l - xl) * m; out[j + 1] = m === 0 ? xr : xr + (r - xr) * m;
        }
      },
    };
  },
});`;

/**
 * FUZZSAW, as first written: a naive (aliasing) saw, a DC offset from a 0..1 phase, no release (clicks at
 * note-off) and an unsmoothed LEVEL. The fixes are the four edits in FUZZSAW_FIXES.
 */
export const FUZZSAW = `const { runDevice, Svf, Smoother } = wubl;
runDevice({
  name: 'FUZZSAW', role: 'instrument', color: '#FF5C39',
  params: [
    { id: 'cutoff', name: 'CUTOFF', min: 200, max: 18000, default: 9000, curve: 'exp', unit: 'Hz' },
    { id: 'level', name: 'LEVEL', min: 0, max: 1, default: 0.5 },
  ],
  pages: [{ name: 'MAIN', params: ['cutoff', 'level'] }],
  create({ sampleRate }) {
    const voices = Array.from({ length: 4 }, () => ({ note: -1, phase: 0, on: false, env: 0 }));
    const filter = new Svf(sampleRate);
    const cutoff = new Smoother(9000, 20, sampleRate);
    let level = 0.5;
    return {
      noteOn(note) { const v = voices.find((x) => !x.on) ?? voices[0]; v.note = note; v.on = true; v.env = 1; },
      noteOff(note) { for (const v of voices) if (v.note === note) { v.on = false; v.env = 0; } },
      panic() { for (const v of voices) { v.on = false; v.env = 0; } filter.reset(); },
      param(id, value) { if (id === 'cutoff') cutoff.target = value; else if (id === 'level') level = value; },
      render(out, offset, frames) {
        for (let i = 0; i < frames; i++) {
          let s = 0, any = false;
          for (const v of voices) {
            if (v.env <= 0) continue;
            any = true;
            v.phase += 440 * Math.pow(2, (v.note - 69) / 12) / sampleRate;
            if (v.phase >= 1) v.phase -= 1;
            s += v.phase * v.env;
          }
          if (!any) continue;
          filter.set(cutoff.next(), 0.1);
          filter.process(s * 0.3);
          const y = filter.lp * level;
          out[(offset + i) * 2] = y;
          out[(offset + i) * 2 + 1] = y;
        }
      },
    };
  },
});`;

/** The patches that make FUZZSAW clean: band-limited saw, centred, an envelope release, a smoothed LEVEL, oldest-first voice stealing. */
export const FUZZSAW_FIXES = [
  { old_text: 'const { runDevice, Svf, Smoother } = wubl;', new_text: 'const { runDevice, Svf, Smoother, Osc, Adsr, midiToHz } = wubl;' },
  { old_text: "({ note: -1, phase: 0, on: false, env: 0 })", new_text: "({ note: -1, age: 0, osc: new Osc(), on: false, env: Object.assign(new Adsr(sampleRate), { attack: 0.003, release: 0.08, sustain: 1 }) })" },
  { old_text: 'noteOn(note) { const v = voices.find((x) => !x.on) ?? voices[0]; v.note = note; v.on = true; v.env = 1; },\n      noteOff(note) { for (const v of voices) if (v.note === note) { v.on = false; v.env = 0; } },\n      panic() { for (const v of voices) { v.on = false; v.env = 0; } filter.reset(); },\n      param(id, value) { if (id === \'cutoff\') cutoff.target = value; else if (id === \'level\') level = value; },',
    new_text: 'noteOn(note) { const v = voices.find((x) => !x.env.active) ?? voices.reduce((a, b) => (a.age < b.age ? a : b)); v.note = note; v.age = ++clock; v.on = true; v.env.gate(true); },\n      noteOff(note) { for (const v of voices) if (v.note === note && v.on) { v.on = false; v.env.gate(false); } },\n      panic() { for (const v of voices) { v.on = false; v.env.kill(); } filter.reset(); },\n      param(id, value) { if (id === \'cutoff\') cutoff.target = value; else if (id === \'level\') level.target = value; },' },
  { old_text: 'let level = 0.5;', new_text: 'const level = new Smoother(0.5, 15, sampleRate);\n    let clock = 0;' },
  { old_text: "            if (v.env <= 0) continue;\n            any = true;\n            v.phase += 440 * Math.pow(2, (v.note - 69) / 12) / sampleRate;\n            if (v.phase >= 1) v.phase -= 1;\n            s += v.phase * v.env;",
    new_text: "            if (!v.env.active) continue;\n            any = true;\n            s += v.osc.next(midiToHz(v.note), sampleRate, 0) * v.env.next();" },
  { old_text: 'if (!any) continue;', new_text: 'if (!any) { filter.reset(); continue; }' },
  { old_text: 'const y = filter.lp * level;', new_text: 'const y = filter.lp * level.next();' },
];

/** An effect with feedback that runs away at high FEEDBACK. */
export const RUNAWAY = `const { runDevice, DelayLine } = wubl;
runDevice({
  name: 'RUNAWAY', role: 'effect',
  params: [{ id: 'fb', name: 'FEEDBK', min: 0, max: 1.3, default: 0.4 }, { id: 'mix', name: 'MIX', min: 0, max: 1, default: 0.5 }],
  pages: [{ name: 'MAIN', params: ['fb', 'mix'] }],
  create({ sampleRate }) {
    const dl = new DelayLine(sampleRate), dr = new DelayLine(sampleRate);
    let fb = 0.4, mix = 0.5;
    return {
      param(id, v) { if (id === 'fb') fb = v; else mix = v; },
      render(out, offset, frames, ctx) {
        for (let i = 0; i < frames; i++) {
          const j = (offset + i) * 2;
          const yl = dl.read(4800), yr = dr.read(4800);
          dl.write(ctx.input[j] + yl * fb); dr.write(ctx.input[j + 1] + yr * fb);
          out[j] = ctx.input[j] * (1 - mix) + yl * mix; out[j + 1] = ctx.input[j + 1] * (1 - mix) + yr * mix;
        }
      },
    };
  },
});`;

/** A hard clipper with 40 dB of drive: folds harmonics back down (aliasing) and never fully dry. */
export const HARDCLIP = `const { runDevice } = wubl;
runDevice({
  name: 'HARDCLIP', role: 'effect',
  params: [{ id: 'drive', name: 'DRIVE', min: 1, max: 100, default: 20, curve: 'exp' }, { id: 'mix', name: 'MIX', min: 0, max: 1, default: 1 }],
  pages: [{ name: 'MAIN', params: ['drive', 'mix'] }],
  create() {
    let drive = 20, mix = 1;
    return {
      param(id, v) { if (id === 'drive') drive = v; else mix = v; },
      render(out, offset, frames, ctx) {
        for (let i = 0; i < frames; i++) for (let c = 0; c < 2; c++) {
          const j = (offset + i) * 2 + c, x = ctx.input[j];
          const y = Math.max(-0.5, Math.min(0.5, x * drive));
          out[j] = x * (1 - mix) * 0.9 + y * mix;
        }
      },
    };
  },
});`;

/** Noise from Math.random (not deterministic) and a per-call reset (output depends on block size). */
export const SLOPPY = `const { runDevice, Svf } = wubl;
runDevice({
  name: 'SLOPPY', role: 'instrument',
  params: [{ id: 'level', name: 'LEVEL', min: 0, max: 1, default: 0.3 }],
  pages: [{ name: 'MAIN', params: ['level'] }],
  create({ sampleRate }) {
    const f = new Svf(sampleRate);
    let on = 0, level = 0.3, env = 0;
    return {
      noteOn() { on++; }, noteOff() { on = Math.max(0, on - 1); }, panic() { on = 0; env = 0; f.reset(); },
      param(id, v) { level = v; },
      render(out, offset, frames) {
        f.reset();
        for (let i = 0; i < frames; i++) {
          env += ((on > 0 ? 1 : 0) - env) * 0.002;
          if (env < 1e-6 && on === 0) { env = 0; continue; }
          f.set(1200, 0.3); f.process((Math.random() * 2 - 1) * env);
          out[(offset + i) * 2] = out[(offset + i) * 2 + 1] = f.lp * level;
        }
      },
    };
  },
});`;

/** A clean instrument that burns CPU: 400 sines per voice. */
export const HEAVY = `const { runDevice, Adsr, VoiceAllocator, midiToHz } = wubl;
runDevice({
  name: 'HEAVY', role: 'instrument',
  params: [{ id: 'level', name: 'LEVEL', min: 0, max: 1, default: 0.3 }],
  pages: [{ name: 'MAIN', params: ['level'] }],
  create({ sampleRate }) {
    const mk = () => ({ note: -1, age: 0, ph: new Float64Array(400), env: new Adsr(sampleRate), active() { return this.env.active; } });
    const va = new VoiceAllocator(Array.from({ length: 8 }, mk));
    let level = 0.3;
    return {
      noteOn(n) { const v = va.take(n); v.env.gate(true); }, noteOff(n) { for (const v of va.find(n)) v.env.gate(false); },
      panic() { for (const v of va.voices) v.env.kill(); }, param(id, x) { level = x; },
      render(out, offset, frames) {
        for (let i = 0; i < frames; i++) {
          let s = 0;
          for (const v of va.voices) {
            if (!v.env.active) continue;
            const f = midiToHz(v.note) / sampleRate;
            let a = 0;
            for (let k = 0; k < 400; k++) { v.ph[k] += f * (1 + k * 1e-5); if (v.ph[k] > 1) v.ph[k] -= 1; a += Math.sin(6.283185307 * v.ph[k]); }
            s += a / 400 * v.env.next();
          }
          if (s === 0) continue;
          out[(offset + i) * 2] = out[(offset + i) * 2 + 1] = s * level;
        }
      },
    };
  },
});`;

/** Throws when DEPTH is at its max (an unguarded table lookup): stability must name the setting, not abort. */
export const THROWS = `const { runDevice } = wubl;
runDevice({
  name: 'THROWS', role: 'effect',
  params: [{ id: 'depth', name: 'DEPTH', min: 0, max: 4, default: 1, step: 1 }],
  pages: [{ name: 'MAIN', params: ['depth'] }],
  create() {
    const table = [0.2, 0.4, 0.6, 0.8];
    let depth = 1;
    return {
      param(id, v) { depth = v; },
      render(out, offset, frames, ctx) {
        const g = table[depth].toFixed ? table[depth] : 0;
        for (let i = 0; i < frames * 2; i++) out[offset * 2 + i] = ctx.input[offset * 2 + i] * g;
      },
    };
  },
});`;
