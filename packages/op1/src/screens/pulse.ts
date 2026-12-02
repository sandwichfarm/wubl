import { C, FONT, clamp01, lerp, type Screen, clear } from '../kit.ts';

/** Shades sampled from the OP-1 guide render. */
const LIGHT_BLUE = '#4C7EAA';
const DIM_BLUE = '#14202C';
const NAVY_LINE = '#2F5079';
const OCHRE = '#8A663C';
const DASH = '#332E29';
const LINE = '#A9ABAB';
const BAR = '#27201B';
const DOT = '#A1A3A4';
const PURPLE = '#512B45';
const BASE = 207;

function text(g: CanvasRenderingContext2D, s: string, x: number, y: number, color: string, size: number, align: CanvasTextAlign = 'left'): void {
  g.fillStyle = color; g.font = `300 ${size}px ${FONT}`; g.textAlign = align; g.textBaseline = 'alphabetic';
  g.fillText(s, x, y);
}

function dot(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  g.fillStyle = color; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
}

/** pulse: two-pulse train (AMPL, TIME), filter rings and a MOD step pattern. */
export const screen: Screen = {
  id: 'pulse', title: 'pulse', kind: 'synth',
  labels: ['filter', 'amplitude', 'second pulse', 'modulation'],
  draw(g, s) {
    clear(g);
    const q = clamp01(s.v[0]); const w = clamp01(s.v[1]); const e = clamp01(s.v[2]); const r = clamp01(s.v[3]);

    // ---- FILTER: two bright rings slide between two dim ones and overlap more as the filter closes ----
    text(g, 'FILTER', 18, 31.5, LIGHT_BLUE, 19);
    g.lineWidth = 1.5;
    for (const cx of [101, 138]) { g.strokeStyle = DIM_BLUE; g.beginPath(); g.arc(cx, 24, 7, 0, Math.PI * 2); g.stroke(); }
    const fc = lerp(108, 131, q); const sep = lerp(3, 12, q);
    for (const cx of [fc - sep / 2, fc + sep / 2]) { g.strokeStyle = LIGHT_BLUE; g.beginPath(); g.arc(cx, 24, 7, 0, Math.PI * 2); g.stroke(); }

    // ---- the pulse train: first pulse height = AMPL, second pulse follows TIME ----
    const amp = Math.max(8, 160 * Math.sqrt(w));
    const hi = BASE - amp;
    const lo = BASE - amp * 0.72;
    const gap = lerp(24, 80, e);
    const pw = 19; const period = 187;
    const starts = [128, 128 + period];
    // mini pulse in the header mirrors the train shape
    {
      const x0 = 166; const k = 0.35; const top = 16; const bot = 31;
      const p1 = x0 + 37; const p2 = p1 + gap * k * 1.3;
      g.strokeStyle = NAVY_LINE; g.lineWidth = 1.5; g.beginPath();
      g.moveTo(x0, bot); g.lineTo(p1, bot); g.lineTo(p1, top); g.lineTo(p1 + pw, top); g.lineTo(p1 + pw, bot);
      g.lineTo(p2 + pw, bot); g.lineTo(p2 + pw, top + (bot - top) * 0.15); g.lineTo(p2 + 2 * pw, top + (bot - top) * 0.15); g.lineTo(p2 + 2 * pw, bot);
      g.lineTo(314, bot); g.stroke();
    }
    // AMPL guide: dashed reference at the pulse height, ochre rod with end dots
    g.save(); g.setLineDash([6, 5]); g.lineCap = 'butt'; g.strokeStyle = DASH; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(17, hi); g.lineTo(128, hi); g.stroke(); g.restore();
    g.strokeStyle = OCHRE; g.lineWidth = 1.5; g.beginPath(); g.moveTo(63.5, hi); g.lineTo(63.5, BASE); g.stroke();
    // AMPL sits in a gap halfway up the rod, or above it when the rod is too short
    const ay = amp > 44 ? (hi + BASE) / 2 + 7 : hi - 10;
    if (amp > 44) { g.fillStyle = '#000'; g.fillRect(34, ay - 20, 60, 26); }
    text(g, 'AMPL', 63.5, ay, OCHRE, 19, 'center');
    dot(g, 63.5, hi, 4.5, OCHRE); dot(g, 63.5, BASE, 4.5, OCHRE);
    // bars
    for (const x of starts) {
      g.fillStyle = BAR; g.fillRect(x, hi, pw, BASE - hi); g.fillRect(x + gap, lo, pw, BASE - lo);
    }
    g.strokeStyle = LINE; g.lineWidth = 1.8; g.beginPath(); g.moveTo(17, BASE);
    for (const x of starts) {
      g.lineTo(x, BASE); g.lineTo(x, hi); g.lineTo(x + pw, hi); g.lineTo(x + pw, BASE);
      g.lineTo(x + gap, BASE); g.lineTo(x + gap, lo); g.lineTo(x + gap + pw, lo); g.lineTo(x + gap + pw, BASE);
    }
    g.lineTo(464, BASE); g.stroke();
    // TIME: the gap between the two pulses
    text(g, 'TIME', 156 + (gap - 38) * 0.5, Math.min(99, lo - 9), LINE, 19);
    const ty = Math.min(Math.max(149, lo + 10), (lo + BASE) / 2);
    g.strokeStyle = DOT; g.lineWidth = 1.5; g.beginPath(); g.moveTo(128, ty); g.lineTo(128 + gap, ty); g.stroke();
    dot(g, 128, ty, 4, DOT); dot(g, 128 + gap, ty, 4, DOT);

    // ---- MOD: a step pattern whose depth follows modulation; a red cell walks the lower row ----
    text(g, 'MOD', 336, 31.5, C.red, 19);
    const steps = 8; const x0 = 389; const sw = 75 / steps;
    const pat = [0.2, 0.55, 1, 0.7, 0.45, 0.1, 0.35, 0.8] as const;
    g.lineWidth = 1.5; g.lineCap = 'butt';
    for (let i = 0; i < steps; i++) {
      const y = 22 - (pat[i]! - 0.5) * 10 * (0.2 + r * 1.1);
      g.strokeStyle = C.red; g.beginPath(); g.moveTo(x0 + i * sw + 1, y); g.lineTo(x0 + (i + 1) * sw - 1, y); g.stroke();
    }
    g.strokeStyle = PURPLE; g.beginPath(); g.moveTo(x0, 31); g.lineTo(x0 + 75, 31); g.stroke();
    const step = Math.floor(s.t * 4) % (steps - 1);
    g.strokeStyle = C.red; g.beginPath(); g.moveTo(x0 + step * sw, 31); g.lineTo(x0 + (step + 2) * sw, 31); g.stroke();
    g.lineCap = 'round';
  },
};
