import { C, FONT, clamp01, lerp, rrect, type Screen } from '../kit.ts';

/** dimension: waveform list (Q picks), stereo Lissajous (W), filter range text (E), red resonance peak (R). */
const BLUE = '#3E6597';
const BLUE_HI = '#5D90CC';
const LISS = '#5E8FC8';
const GRID = '#262626';
const AXIS = '#8A8A8A';
const ROWS = [32, 61, 90, 119, 148, 177, 206] as const; // grid lines, top to bottom
const ITEMS = [47, 75, 104, 133, 162, 192] as const; // list item centres

function txt(g: CanvasRenderingContext2D, s: string, x: number, y: number, color: string, size = 13, align: CanvasTextAlign = 'left'): void {
  g.fillStyle = color; g.font = `400 ${size}px ${FONT}`; g.textAlign = align; g.textBaseline = 'alphabetic';
  g.fillText(s, x, y);
}

function stroke(g: CanvasRenderingContext2D, pts: readonly number[], color: string, w = 1.5): void {
  g.strokeStyle = color; g.lineWidth = w; g.beginPath();
  for (let i = 0; i < pts.length; i += 2) (i ? g.lineTo(pts[i]!, pts[i + 1]!) : g.moveTo(pts[i]!, pts[i + 1]!));
  g.stroke();
}

function tag(g: CanvasRenderingContext2D, s: string, x: number, y: number, w: number, h: number, color: string, size: number): void {
  rrect(g, x, y, w, h, 3); g.strokeStyle = color; g.lineWidth = 1.3; g.stroke();
  txt(g, s, x + w / 2, y + h / 2 + size * 0.36, color, size, 'center');
}

/** One list glyph: 0 noise, 1 pulse, 2 square, 3 saw, 4 saw + SUB, 5 noise. */
function glyph(g: CanvasRenderingContext2D, i: number, cy: number, c: string): void {
  const lo = cy + 8; const hi = cy - 8;
  switch (i) {
    case 0: case 5: tag(g, 'NOISE', 20, cy - 8.5, 54, 17, c, 12); break;
    case 1: stroke(g, [19, lo, 29, lo, 29, hi, 37, hi, 37, lo, 57, lo, 57, hi, 64, hi, 64, lo, 73, lo], c); break;
    case 2: stroke(g, [18, lo, 30, lo, 30, hi, 48, hi, 48, lo, 58, lo, 58, hi, 66, hi], c); break;
    case 3: stroke(g, [19, lo, 37, hi, 37, lo, 55, hi, 55, lo, 73, hi], c); break;
    case 4:
      stroke(g, [19, lo, 37, hi, 37, lo, 55, hi], c);
      g.fillStyle = '#000'; rrect(g, 51, cy - 5, 34, 14, 3); g.fill();
      tag(g, 'SUB', 51, cy - 5, 34, 14, c, 10);
      break;
  }
}

export const screen: Screen = {
  id: 'dimension', title: 'dimension', kind: 'synth',
  labels: ['waveform', 'modulation', 'filter cutoff frequency', 'filter resonance'],
  draw(g, s) {
    g.fillStyle = '#000'; g.fillRect(0, 0, 480, 240);
    g.lineCap = 'butt'; g.lineJoin = 'round';
    const [q, w, e, r] = s.v;
    // header
    txt(g, 'WAVEFORM', 18, 25, BLUE);
    txt(g, 'STEREO', 113, 25, C.ochre);
    stroke(g, [178, 20.5, 231, 20.5], '#6A6A6A', 1.3);
    const mx = lerp(182, 227, w);
    stroke(g, [mx - 12, 20.5, mx + 12, 20.5], C.ochre, 1.5);
    stroke(g, [mx, 16, mx, 25], '#9A9A9A', 1.2);
    txt(g, 'FILTER FREQ', 240, 25, '#8C8C8C');
    const lo = Math.round(20 * Math.pow(1000, e)); const hi = Math.round(lo * 3.27);
    // the cutoff range the module's filters sweep in (E is 0..99; the OP-1 shows Hz here)
    txt(g, `${lo} — ${hi}`, 428, 25, '#D8D8D8', 13, 'right');
    txt(g, 'RES', 466, 25, C.red, 13, 'right');
    // grid
    for (const y of ROWS) { stroke(g, [104, y, 467, y], GRID, 1); stroke(g, [96, y, 104, y], AXIS, 1); stroke(g, [459, y, 467, y], AXIS, 1); }
    stroke(g, [104, ROWS[0], 104, ROWS[6]], AXIS, 1.2);
    g.setLineDash([4, 4]);
    for (const x of [176, 333, 434]) stroke(g, [x, ROWS[0], x, ROWS[6]], '#3A4A60', 1.2);
    g.setLineDash([]);
    txt(g, '-1', 175, 221, '#8C8C8C', 12, 'center');
    txt(g, '0', 254.5, 221, '#8C8C8C', 12, 'center');
    txt(g, '1', 333, 221, '#8C8C8C', 12, 'center');
    // waveform list; the selected row gets the bright box that runs up to the axis
    const sel = Math.min(5, Math.floor(clamp01(q) * 6));
    const sy = ITEMS[sel]!;
    rrect(g, 15, sy - 14, 88, 28, 1); g.fillStyle = '#0D1E2C'; g.fill();
    g.strokeStyle = BLUE_HI; g.lineWidth = 1.3; g.stroke();
    for (let i = 0; i < 6; i++) glyph(g, i, ITEMS[i]!, i === sel ? BLUE_HI : BLUE);
    // stereo Lissajous: an ellipse that opens with W and two figure-eights that twist with it
    const cx = 254; const cy = 113; const drift = Math.sin(s.t * 0.7) * 0.15; const lv = 0.92 + 0.08 * s.level;
    const curve = (ax: number, by: number, fx: number, fy: number, ph: number): void => {
      g.strokeStyle = LISS; g.lineWidth = 1.2; g.beginPath();
      for (let k = 0; k <= 160; k++) {
        const a = (k / 160) * Math.PI * 2;
        const x = cx + ax * lv * Math.sin(fx * a); const y = cy + by * lv * Math.sin(fy * a + ph);
        k ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.stroke();
    };
    curve(85, 36, 1, 1, Math.PI / 2 * (0.5 + w * 1.05) + drift);
    curve(88, 38, 1, 1, Math.PI / 2 * (0.55 + w * 1.0) + drift);
    curve(88, 36, 1, 2, (w - 0.48) * 1.6 + drift);
    curve(94, 40, 1, 2, (w - 0.48) * 1.6 + 0.3 + drift);
    // resonance peak
    const base = ROWS[6]; const peak = base - (8 + clamp01(r) * 70) * (0.95 + 0.05 * s.level);
    g.fillStyle = C.red; g.beginPath(); g.moveTo(436, base);
    g.lineTo(445, peak + 5); g.quadraticCurveTo(450.5, peak - 3, 456, peak + 5); g.lineTo(465, base); g.closePath(); g.fill();
  },
};
