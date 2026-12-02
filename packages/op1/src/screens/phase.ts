import { C, FONT, clamp01, clear, type Screen } from '../kit.ts';

/** Shades sampled from the OP-1 guide render. */
const AXIS = '#434B52';
const NAVY = '#284261';
const BLUE_LINE = '#2F5079';
const OCHRE = '#8A663C';
const DIM = '#3E3932';
const DASH = '#332E29';
const CREAM = '#CCCFC2';
const PURPLE = '#512B45';
const DIST = '#2D2924';

function text(g: CanvasRenderingContext2D, s: string, x: number, y: number, color: string): void {
  g.fillStyle = color; g.font = `400 13.5px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.fillText(s, x, y);
}

function dot(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  g.fillStyle = color; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
}

function dashed(g: CanvasRenderingContext2D, x0: number, x1: number, y: number, color: string): void {
  g.save(); g.setLineDash([6, 5]); g.lineCap = 'butt'; g.strokeStyle = color; g.lineWidth = 1.5;
  g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke(); g.restore();
}

/** Axes with arrow heads: vertical from y 22 to the dot at 215, horizontal at y 118. */
function axes(g: CanvasRenderingContext2D, x: number, xEnd: number): void {
  g.strokeStyle = AXIS; g.lineWidth = 2; g.beginPath();
  g.moveTo(x, 28); g.lineTo(x, 211); g.moveTo(x, 118); g.lineTo(xEnd - 6, 118); g.stroke();
  g.fillStyle = AXIS; g.beginPath(); g.moveTo(x, 21); g.lineTo(x - 4.5, 30); g.lineTo(x + 4.5, 30); g.closePath(); g.fill();
  g.beginPath(); g.moveTo(xEnd, 118); g.lineTo(xEnd - 9, 113.5); g.lineTo(xEnd - 9, 122.5); g.closePath(); g.fill();
  dot(g, x, 215, 4, AXIS);
}

/**
 * One cycle of a phase-distorted sine: the zero crossing sits at k (0..1 of the
 * cycle), the upper lobe has height up, the lower lobe depth down.
 */
function pdCycle(g: CanvasRenderingContext2D, x0: number, w: number, y0: number, k: number, up: number, down: number, color: string): void {
  g.strokeStyle = color; g.lineWidth = 1.6; g.beginPath();
  for (let i = 0; i <= 120; i++) {
    const u = i / 120;
    const y = u < k ? -up * Math.sin(Math.PI * u / k) : down * Math.sin(Math.PI * (u - k) / (1 - k));
    (i ? g.lineTo(x0 + u * w, y0 + y) : g.moveTo(x0 + u * w, y0 + y));
  }
  g.stroke();
}

/** A chirp (frequency rising across the width, set by tilt) that ends with a drop back to the axis. */
function chirp(g: CanvasRenderingContext2D, x0: number, w: number, y0: number, amp: number, tilt: number, color: string, lw: number): void {
  const a = 1.77; const b = 0.2 + tilt * 3.3;
  g.strokeStyle = color; g.lineWidth = lw; g.beginPath();
  let x = x0; let y = y0;
  for (let i = 0; i <= 200; i++) {
    const u = i / 200; const ph = (a * u + b * u * u) * Math.PI * 2;
    const v = Math.sin(ph);
    x = x0 + u * w; y = y0 - v * (v > 0 ? amp : amp * 1.07);
    (i ? g.lineTo(x, y) : g.moveTo(x, y));
  }
  g.lineTo(x, y0);
  g.stroke();
}

/** phase: phase-distortion pair (PHASE / DIST) and the filtered chirp (FILTER / TILT). */
export const screen: Screen = {
  id: 'phase', title: 'phase', kind: 'synth',
  labels: ['phase shift', 'distortion amount', 'phase filter', 'phase tilt'],
  draw(g, s) {
    clear(g);
    const q = clamp01(s.v[0]); const w = clamp01(s.v[1]); const e = clamp01(s.v[2]); const r = clamp01(s.v[3]);
    // ---- left: PHASE (blue, Q) and DIST (ochre, W) ----
    axes(g, 31, 214);
    text(g, 'PHASE', 109, 29, NAVY);
    text(g, 'DIST', 112, 220, DIST);
    const x0 = 31; const cw = 112; const y0 = 118;
    // blue: crossing moves later and the lower lobe shrinks as phase shift grows
    const kB = 0.5 + q * 0.3; const downB = 80 * Math.pow(1 - q, 1.3);
    // ochre: crossing moves earlier and the upper lobe shrinks as distortion grows
    const kO = 0.5 - w * 0.33; const upO = 80 * Math.pow(1 - w, 1.3);
    dashed(g, x0 + cw * kO / 2, 166, y0 - upO, DASH);
    dot(g, 169, y0 - upO, 4.5, DIM);
    dashed(g, x0 + 4, x0 + cw - 5, y0 + downB, BLUE_LINE);
    pdCycle(g, x0, cw, y0, kB, 80, downB, BLUE_LINE);
    pdCycle(g, x0, cw, y0, kO, upO, 80, OCHRE);
    dot(g, x0, y0 + downB, 4, BLUE_LINE);
    dot(g, x0, y0, 4.5, OCHRE);
    dot(g, x0 + cw, y0, 4.5, OCHRE);
    // ---- right: FILTER (cream, E) and TILT (red, R) ----
    axes(g, 268, 443);
    text(g, 'FILTER', 362, 29, CREAM);
    text(g, 'TILT', 362, 220, C.red);
    const amp = Math.min(82, 12 + 80 * Math.pow(e, 0.4));
    dashed(g, 250, 446, y0 - amp, CREAM);
    dot(g, 245, y0 - amp, 4.5, CREAM);
    // the ghost (purple) trails the live chirp; it breathes a little with the level
    chirp(g, 285, 143, y0, amp, r, PURPLE, 1.5);
    chirp(g, 268, 142, y0, amp * (0.97 + 0.03 * s.level), r, C.red, 2);
    dot(g, 268, y0, 4, C.red);
  },
};
