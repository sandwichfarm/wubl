import { ENC, clamp01, pct, popup, type Screen } from '../kit.ts';

/** dr wave: one red trace. Q picks wave type and length, W rounds it (filter), E bends its phase (phase distortion), R ripples it (chorus). */
const TRACE = '#E8402A';
const POP = ['wave', 'filter', 'phase', 'chorus'] as const;

/** Raw wave in -1..1 for phase p (cycles). 0 sine, 1 triangle, 2 saw, 3 square. */
function raw(type: number, p: number): number {
  const f = p - Math.floor(p);
  switch (type) {
    case 0: return Math.sin(f * Math.PI * 2);
    case 1: return f < 0.25 ? f * 4 : f < 0.75 ? 2 - f * 4 : f * 4 - 4;
    case 2: return f < 0.5 ? f * 2 : f * 2 - 2;
    default: return f < 0.5 ? 1 : -1;
  }
}

export const screen: Screen = {
  id: 'drwave', title: 'dr wave', kind: 'synth',
  labels: ['wave type and length', 'filter', 'phase', 'chorus'],
  draw(g, s) {
    g.fillStyle = '#000'; g.fillRect(0, 0, 480, 240);
    g.lineCap = 'round'; g.lineJoin = 'round';
    const [q, w, e, r] = s.v;
    const qq = clamp01(q) * 4;
    const type = Math.min(3, Math.floor(qq));
    const cycles = 2.5 + (qq - type) * 3; // length within the type
    const x0 = 15; const x1 = 398; const span = 455; // the trace runs on under the pop-up
    const cy = 117; const amp = 25 * (0.88 + 0.12 * s.level);
    const win = 0.03 + clamp01(w) * 0.25; // filter: averaging window, in cycles
    const ph = s.t * 0.05;
    // PHASE: the first half-cycle squeezed into d of the period, as the module does
    const d = 0.5 - clamp01(e) * 0.44;
    const bend = (p: number): number => { const f = p - Math.floor(p); return f < d ? (f * 0.5) / d : 0.5 + ((f - d) * 0.5) / (1 - d); };
    const taps = 15;
    const shimmer = clamp01(r) * 2; // chorus: a slow ripple along the trace
    g.strokeStyle = TRACE; g.lineWidth = 1.5; g.beginPath();
    for (let x = x0; x <= x1; x += 1) {
      const p = ((x - x0) / span) * cycles + ph;
      let v = 0;
      for (let k = 0; k < taps; k++) v += raw(type, bend(p + (k / (taps - 1) - 0.5) * win));
      const y = cy - (v / taps) * amp + Math.sin(x * 0.045 + s.t * 3) * shimmer;
      x === x0 ? g.moveTo(x, y) : g.lineTo(x, y);
    }
    g.stroke();
    const k = s.touched !== undefined && s.touched >= 0 ? s.touched : 0;
    popup(g, 396, 17, POP[k]!, s.text?.[k] ?? pct(s.v[k]!), k === 3 ? TRACE : ENC[k]!);
  },
};
