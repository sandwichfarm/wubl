import { Adsr, Osc, Smoother, Svf, VoiceAllocator, midiToHz, type DeviceDefinition } from '@wubl/device';

/** A tiny 4-voice synth: a starting point. Rename it, then make it yours. */
class Voice {
  note = -1; age = 0; vel = 0;
  readonly osc = new Osc();
  readonly env: Adsr;
  constructor(sr: number) { this.env = new Adsr(sr); }
  active(): boolean { return this.env.active; }
}

export const definition: DeviceDefinition = {
  name: 'template',
  role: 'instrument',
  color: '#3D7BFF',
  params: [
    { id: 'wave', name: 'WAVE', min: 0, max: 3, default: 0, options: ['SAW', 'SQR', 'TRI', 'SIN'] },
    { id: 'cutoff', name: 'CUTOFF', min: 40, max: 18000, default: 2400, curve: 'exp', unit: 'Hz' },
    { id: 'release', name: 'RELEASE', min: 5, max: 3000, default: 250, curve: 'exp', unit: 'ms' },
    { id: 'level', name: 'LEVEL', min: 0, max: 1, default: 0.6 },
  ],
  pages: [{ name: 'MAIN', params: ['wave', 'cutoff', 'release', 'level'] }],
  // Optional per-note effects (protocol 0.2), editable per note/step in the studio. Implement `noteFx(note, id, value)`
  // below: it arrives just before the matching `noteOn`. Parameter locks (`p:<paramId>`) need no code here.
  // noteFx: [{ id: 'accent', name: 'ACC', min: 0, max: 1, default: 0 }],
  create({ sampleRate }) {
    const voices = new VoiceAllocator(Array.from({ length: 4 }, () => new Voice(sampleRate)));
    const filter = new Svf(sampleRate);
    const cutoff = new Smoother(2400, 20, sampleRate);
    let wave = 0; let level = 0.6;
    return {
      noteOn(note, vel) { const v = voices.take(note); v.vel = vel; v.env.attack = 0; v.osc.phase = 0.25; v.env.gate(true); },
      noteOff(note) { for (const v of voices.find(note)) v.env.gate(false); },
      panic() { for (const v of voices.voices) v.env.kill(); filter.reset(); },
      param(id, value) {
        if (id === 'wave') wave = value;
        else if (id === 'cutoff') cutoff.target = value;
        else if (id === 'release') for (const v of voices.voices) v.env.release = value / 1000;
        else if (id === 'level') level = value;
      },
      render(out, offset, frames) {
        for (let i = 0; i < frames; i++) {
          let s = 0;
          for (const v of voices.voices) if (v.env.active) s += v.osc.next(midiToHz(v.note), sampleRate, wave) * v.env.next() * v.vel;
          if (s === 0) continue; // exact silence when idle
          filter.set(cutoff.next(), 0.2);
          filter.process(s * 0.3);
          const y = filter.lp * level;
          out[(offset + i) * 2] = y;
          out[(offset + i) * 2 + 1] = y;
        }
      },
    };
  },
};
