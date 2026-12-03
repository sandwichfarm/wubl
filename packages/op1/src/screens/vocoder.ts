import { C, ENC, big, clamp01, hash01, label, lerp, poly, type Screen } from '../kit.ts';

/**
 * vocoder: two head profiles facing each other. The left one speaks the
 * sidechain (its arcs follow the input level), the right one the output (arcs
 * follow the output level). Between them, the analysis bands as bars, and
 * under them the carrier bands, shifted left or right by FORMANT. The
 * carrier's waveform is drawn small at the top; the four values sit below.
 */

/** A head profile facing right, in a 100 x 150 box (top-left origin): crown, forehead, nose, lips, chin, neck. */
const HEAD = [
  6, 150, 12, 118, 4, 96, 0, 70, 6, 38, 26, 12, 56, 2, 80, 10, 92, 30, 94, 52, 92, 60, 102, 74, 94, 80,
  96, 88, 90, 92, 95, 98, 88, 104, 90, 112, 80, 120, 62, 122, 58, 150,
];
const MOUTH = { x: 96, y: 95 };

function head(g: CanvasRenderingContext2D, x: number, y: number, flip: boolean, color: string): void {
  const pts: number[] = [];
  for (let i = 0; i < HEAD.length; i += 2) pts.push(flip ? x + 100 - HEAD[i]! : x + HEAD[i]!, y + HEAD[i + 1]!);
  poly(g, pts, color, 1.6);
  // An eye.
  g.fillStyle = color; g.beginPath(); g.arc(flip ? x + 100 - 72 : x + 72, y + 52, 2.2, 0, Math.PI * 2); g.fill();
}

/** Sound arcs from a mouth: `n` lit by level, drifting outward with time. */
function arcs(g: CanvasRenderingContext2D, x: number, y: number, dir: 1 | -1, level: number, t: number, color: string): void {
  const n = 5;
  const lit = Math.round(clamp01(level * 1.6) * n);
  for (let i = 0; i < n; i++) {
    const r = 10 + i * 9 + ((t * 18) % 9);
    g.strokeStyle = i < lit ? color : C.dim; g.lineWidth = i < lit ? 1.8 : 1.2;
    g.beginPath();
    const a = dir === 1 ? 0 : Math.PI;
    g.arc(x, y, r, a - 0.55, a + 0.55);
    g.stroke();
  }
}

/** The carrier waveform for WAVEFORM 0..1, as the device morphs it (saw → square → pulse → noise). */
function waveAt(w: number, p: number, k: number): number {
  const saw = 2 * p - 1;
  if (w < 1 / 3) { const a = w * 3; return saw * (1 - a) + (p < 0.5 ? 1 : -1) * a; }
  if (w < 2 / 3) return p < 0.5 - 0.42 * (w - 1 / 3) * 3 ? 1 : -1;
  const a = (w - 2 / 3) * 3;
  return (p < 0.08 ? 1 : -1) * (1 - 0.75 * a) + (hash01(k) - 0.5) * 1.8 * a;
}

export const screen: Screen = {
  id: 'vocoder', title: 'vocoder', kind: 'synth',
  labels: ['waveform', 'formant', 'bands', 'mix'],
  draw(g, s) {
    g.fillStyle = C.bg; g.fillRect(0, 0, 480, 240);
    g.lineCap = 'round'; g.lineJoin = 'round';
    const [q, w, e, r] = s.v;
    const aux = s.aux ?? 0;
    const lvl = s.level;
    // Heads, the input (sidechain) on the left in blue, the output on the right in red.
    head(g, 14, 30, false, C.blueHi);
    head(g, 366, 30, true, C.red);
    arcs(g, 14 + MOUTH.x, 30 + MOUTH.y, 1, aux, s.t, C.blueHi);
    arcs(g, 366 + 100 - MOUTH.x, 30 + MOUTH.y, -1, lvl, s.t, C.red);

    // Bands: as many bars as BANDS gives (4..32), heights from the analysis, else a resting contour.
    const n = Math.round(4 + clamp01(e) * 28);
    const x0 = 168; const x1 = 312; const base = 150; const top = 58;
    const bw = (x1 - x0) / n;
    for (let k = 0; k < n; k++) {
      const live = s.bands && s.bands.length === n ? clamp01(s.bands[k]!) : 0;
      const rest = 0.08 + 0.06 * Math.sin(k * 0.9 + s.t * 1.5);
      const h = Math.max(rest, live) * (base - top);
      const x = x0 + k * bw + bw * 0.2;
      g.fillStyle = k / n < clamp01(r) ? C.red : C.gray;
      g.globalAlpha = 0.35 + 0.65 * Math.max(live, 0.15);
      g.fillRect(x, base - h, Math.max(1, bw * 0.6), h);
    }
    g.globalAlpha = 1;
    // Carrier bands under them, shifted by FORMANT (±1 octave ≈ ±1/7 of the range).
    const shift = (w - 0.5) * 2 * ((x1 - x0) / 6.6);
    g.strokeStyle = C.ochre; g.lineWidth = 1.4;
    for (let k = 0; k < n; k++) {
      const x = x0 + (k + 0.5) * bw + shift;
      if (x < x0 - 30 || x > x1 + 30) continue;
      g.beginPath(); g.moveTo(x, base + 8); g.lineTo(x, base + 16); g.stroke();
    }
    poly(g, [x0, base + 4, x1, base + 4], C.dim, 1);
    // The formant arrow.
    const ax = 240 + shift;
    poly(g, [240, base + 24, ax, base + 24], C.ochre, 1.4);
    if (Math.abs(shift) > 2) poly(g, [ax - Math.sign(shift) * 5, base + 20, ax, base + 24, ax - Math.sign(shift) * 5, base + 28], C.ochre, 1.4);

    // The carrier waveform, top centre.
    const pts: number[] = [];
    for (let i = 0; i <= 96; i++) {
      const p = ((i / 96) * 2) % 1;
      pts.push(lerp(192, 288, i / 96), 30 - waveAt(clamp01(q), p, i) * 11);
    }
    poly(g, pts, C.blueHi, 1.3);

    // Values.
    const text = s.text ?? [String(Math.round(q * 99)), String(Math.round(w * 99)), String(n), String(Math.round(r * 99))];
    const names = ['WAVE', 'FORMANT', 'BANDS', 'MIX'];
    for (let i = 0; i < 4; i++) {
      const x = 60 + i * 120;
      label(g, names[i]!, x, 228, ENC[i]!, 11, 'center');
      big(g, i === 2 ? String(n) : text[i]!, x, 214, i === s.touched ? C.white : ENC[i]!, 26, 'center');
    }
  },
};
