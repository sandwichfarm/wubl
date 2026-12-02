import { Adsr, Noise, clamp, softclip, type DeviceDefinition, type ParamSpec } from '@wubl/device';

/**
 * dust: the room a record plays in. Hold any note and it sounds: vinyl
 * crackle (many tiny clicks), the odd pop, surface hiss and a low rumble.
 * Velocity sets the level. One texture, however many notes are held.
 */

const pct = (id: string, name: string, def: number): ParamSpec => ({ id, name, min: 0, max: 100, default: def, unit: '%' });
const TAU = 2 * Math.PI;

export const params: readonly ParamSpec[] = [
  pct('crackle', 'CRACKLE', 45),
  pct('pop', 'POP', 25),
  pct('hiss', 'HISS', 20),
  pct('rumble', 'RUMBLE', 15),
  { id: 'tone', name: 'TONE', min: 800, max: 16000, default: 5200, curve: 'exp', unit: 'Hz' },
  pct('width', 'WIDTH', 70),
  { id: 'fade', name: 'FADE', min: 5, max: 4000, default: 600, curve: 'exp', unit: 'ms' },
];

export const definition: DeviceDefinition = {
  name: 'dust',
  role: 'instrument',
  color: '#8A7F72',
  params,
  pages: [
    { name: 'DUST', params: ['crackle', 'pop', 'hiss', 'rumble'] },
    { name: 'SPACE', params: ['tone', 'width', 'fade'] },
  ],
  create({ sampleRate: sr }) {
    const rnd = new Noise(0xd057d057);
    const nz = new Noise(0x5e1f1e55);
    const env = new Adsr(sr);
    env.attack = 0.03; env.decay = 0.01; env.sustain = 1; env.release = 0.6;
    const p = { crackle: 0.45, pop: 0.25, hiss: 0.2, rumble: 0.15, width: 0.7 };
    const held = new Set<number>();
    let level = 0;
    let lpA = 0;
    const setTone = (hz: number): void => { lpA = 1 - Math.exp((-TAU * clamp(hz, 100, sr * 0.45)) / sr); };
    setTone(5200);
    // Click state: a decaying impulse per side; pop: a slower, darker one.
    let cL = 0, cR = 0, pL = 0, pR = 0, popLp = 0, lastL = 0, lastR = 0;
    let hL = 0, hR = 0, rum = 0, rum2 = 0;
    const ck = Math.exp(-1 / (0.00025 * sr));
    const pk = Math.exp(-1 / (0.0016 * sr));
    const popA = 1 - Math.exp((-TAU * 1400) / sr);
    const rumA = 1 - Math.exp((-TAU * 55) / sr);
    const u = (): number => (rnd.next() + 1) * 0.5;
    return {
      noteOn(note, vel) {
        if (!(vel > 0)) return;
        held.add(note);
        level = clamp(vel, 0, 1);
        env.gate(true);
      },
      noteOff(note) {
        held.delete(note);
        if (held.size === 0) env.gate(false);
      },
      panic() {
        held.clear(); env.kill();
        cL = cR = pL = pR = popLp = lastL = lastR = hL = hR = rum = rum2 = 0;
      },
      param(id, x) {
        switch (id) {
          case 'crackle': p.crackle = clamp(x, 0, 100) / 100; break;
          case 'pop': p.pop = clamp(x, 0, 100) / 100; break;
          case 'hiss': p.hiss = clamp(x, 0, 100) / 100; break;
          case 'rumble': p.rumble = clamp(x, 0, 100) / 100; break;
          case 'tone': setTone(x); break;
          case 'width': p.width = clamp(x, 0, 100) / 100; break;
          case 'fade': env.attack = Math.min(0.5, clamp(x, 1, 10000) / 4000); env.release = clamp(x, 1, 10000) / 1000; break;
        }
      },
      render(out, off, frames) {
        if (!env.active) return;
        const crackRate = (20 + 900 * p.crackle * p.crackle) / sr;
        const popRate = (0.15 + 3 * p.pop) / sr;
        const hissG = p.hiss * p.hiss * 0.12;
        const rumG = p.rumble * 2.2;
        const w = p.width;
        for (let i = 0; i < frames; i++) {
          const e = env.next() * level;
          if (u() < crackRate) {
            const a = Math.pow(u(), 3) * 0.35 * (rnd.next() < 0 ? -1 : 1);
            const side = rnd.next() * w;
            cL += a * (1 - side); cR += a * (1 + side);
          }
          if (p.pop > 0 && u() < popRate) {
            const a = (0.35 + 0.5 * u()) * (rnd.next() < 0 ? -1 : 1) * p.pop;
            const side = rnd.next() * w * 0.6;
            pL += a * (1 - side); pR += a * (1 + side);
          }
          // Clicks are high-passed (bright); pops are low-passed (thuds).
          const xl = cL - lastL; lastL = cL;
          const xr = cR - lastR; lastR = cR;
          cL *= ck; cR *= ck;
          popLp += ((pL + pR) * 0.5 - popLp) * popA;
          const popS = (pL - pR) * 0.15;
          pL *= pk; pR *= pk;
          // Surface hiss, then the tone control over everything bright.
          const n1 = nz.next() * hissG; const n2 = nz.next() * hissG;
          const m = (n1 + n2) * 0.5;
          const sl = m + (n1 - m) * w + xl * 3;
          const sr2 = m + (n2 - m) * w + xr * 3;
          hL += (sl - hL) * lpA; hR += (sr2 - hR) * lpA;
          // Rumble: twice-low-passed noise, mono.
          rum += (nz.next() - rum) * rumA; rum2 += (rum - rum2) * rumA;
          const low = rum2 * rumG + popLp * 2.2;
          const j = (off + i) * 2;
          // A non-zero floor at the onset (the first sample is never an exact zero).
          out[j] = softclip((hL + low + popS) * 1.5 + 1e-6) * 0.6 * e;
          out[j + 1] = softclip((hR + low - popS) * 1.5 + 1e-6) * 0.6 * e;
          if (!env.active) break;
        }
      },
    };
  },
};
