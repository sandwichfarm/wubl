import { C, big, clamp01, clear, hash01, label, levelBar, poly, type Screen } from '../kit.ts';

const LINE = C.white;

/** Stroke a closed quad/polygon from flat points. */
const shape = (g: CanvasRenderingContext2D, p: readonly number[], w = 1.1): void => poly(g, p, LINE, w, true);

/** Point on the quad (tl, tr, br, bl) at u across, v down (bilinear). */
function quad(p: readonly number[], u: number, v: number): [number, number] {
  const tx = p[0]! + (p[2]! - p[0]!) * u; const ty = p[1]! + (p[3]! - p[1]!) * u;
  const bx = p[6]! + (p[4]! - p[6]!) * u; const by = p[7]! + (p[5]! - p[7]!) * u;
  return [tx + (bx - tx) * v, ty + (by - ty) * v];
}

const CRT = [207, 66, 263, 61, 265, 101, 209, 105] as const;
const KEYS = [240, 147, 293, 138, 310, 155, 258, 165] as const;

/** terminal: a retro desktop computer in white wireframe; KHZ (rate), BITS, MODEL and a MIX ladder. */
export const screen: Screen = {
  id: 'terminal', title: 'terminal', kind: 'fx',
  labels: ['rate', 'bits', 'model', 'mix'],
  draw(g, s) {
    clear(g);
    const [q, w, e, r] = s.v;
    const t = s.text;
    // one decimal always ("12.4", "8.2", "5.0"); the module's own text says "8.20" below 10 and "5" for MODEL
    const one = (x: string | undefined, fallback: number): string => { const n = x ? Number(x) : NaN; return (Number.isFinite(n) ? n : fallback).toFixed(1); };
    const khz = Math.max(0.1, 44.1 * Math.pow(clamp01(q), 1.8));
    const bits = 1 + clamp01(w) * 15;
    const model = 1 + clamp01(e) * 8;
    label(g, 'khz', 22, 32, C.blueHi, 13);
    big(g, one(t?.[0], khz), 18, 78, C.white);
    label(g, 'bits', 22, 160, C.ochre, 13);
    big(g, one(t?.[1], bits), 18, 206, C.white);
    label(g, 'model', 457, 32, C.gray, 13, 'right');
    big(g, one(t?.[2], model), 458, 78, C.white, 46, 'right');
    label(g, 'mix', 457, 120, C.red, 13, 'right');
    levelBar(g, 432, 134, r, 12, 20, 6.2);

    // ---- the computer ----
    // monitor hood: top face, left side, front bezel
    shape(g, [168, 43, 276, 39, 278, 44, 188, 48]);
    shape(g, [168, 43, 188, 48, 190, 123, 160, 112]);
    shape(g, [188, 48, 278, 44, 290, 113, 190, 123]);
    shape(g, [194, 54, 274, 49, 285, 108, 195, 117]);
    // CRT glass, rounded
    const c = CRT; g.strokeStyle = LINE; g.lineWidth = 1.1; g.beginPath();
    g.moveTo(c[0] + 4, c[1]); g.quadraticCurveTo((c[0] + c[2]) / 2, c[1] - 3, c[2] - 4, c[3]); g.quadraticCurveTo(c[2], c[3], c[2] + 0.5, c[3] + 4);
    g.quadraticCurveTo(c[2] + 3, (c[3] + c[5]) / 2, c[4], c[5] - 4); g.quadraticCurveTo(c[4], c[5], c[4] - 4, c[5] + 0.5);
    g.quadraticCurveTo((c[4] + c[6]) / 2, c[5] + 3, c[6] + 4, c[7]); g.quadraticCurveTo(c[6], c[7], c[6] - 0.5, c[7] - 4);
    g.quadraticCurveTo(c[6] - 3, (c[1] + c[7]) / 2, c[0], c[1] + 4); g.quadraticCurveTo(c[0], c[1], c[0] + 4, c[1]); g.stroke();
    // power LED
    g.fillStyle = C.red; g.fillRect(265, 57, 1.5, 1.5);
    // body under the monitor and the sloping keyboard deck
    poly(g, [160, 112, 160, 138, 218, 202, 222, 207, 333, 177, 337, 172, 335, 163, 290, 123, 290, 113], LINE, 1.1);
    poly(g, [185, 122, 185, 143], LINE, 1.1);
    poly(g, [185, 133, 290, 123], LINE, 1.1);
    poly(g, [185, 143, 290, 132], LINE, 1.1);
    poly(g, [160, 138, 185, 143], LINE, 1.1);
    poly(g, [185, 143, 217, 192, 335, 163], LINE, 1.1);
    poly(g, [217, 192, 218, 202, 337, 172], LINE, 1.1);
    // two indicator lamps
    g.fillStyle = '#6F7E8E'; g.fillRect(246, 122, 8, 6); g.fillRect(257, 121, 8, 6);
    // drive box on the deck
    shape(g, [198, 157, 230, 150, 248, 165, 217, 172]);
    poly(g, [198, 157, 200, 166, 218, 182, 248, 175, 248, 165], LINE, 1.1);
    poly(g, [217, 172, 218, 182], LINE, 1.1);
    // keyboard grid: rows x cols on the deck plane
    shape(g, KEYS);
    for (let i = 1; i < 4; i++) { const a = quad(KEYS, 0, i / 4); const b = quad(KEYS, 1, i / 4); poly(g, [a[0], a[1], b[0], b[1]], LINE, 0.9); }
    for (let i = 1; i < 11; i++) {
      const off = (i % 2) * 0.02; const a = quad(KEYS, i / 11 + off, 0); const b = quad(KEYS, i / 11 + off, 1);
      poly(g, [a[0], a[1], b[0], b[1]], LINE, 0.9);
    }

    // ---- the text on the CRT: line count follows BITS, line breaks get blockier with MODEL, scanlines follow RATE ----
    g.save();
    g.beginPath(); g.moveTo(c[0], c[1]); g.lineTo(c[2], c[3]); g.lineTo(c[4], c[5]); g.lineTo(c[6], c[7]); g.closePath(); g.clip();
    const rows = 3 + Math.round(clamp01(w) * 8);
    const scroll = Math.floor(s.t * (0.5 + q * 3));
    const quant = 2 + Math.round(e * 6); // chunkier text with a higher MODEL
    g.strokeStyle = C.blueHi; g.lineWidth = 1.6; g.lineCap = 'butt';
    for (let i = 0; i < rows; i++) {
      const n = i + scroll;
      const len = Math.max(quant, Math.round((0.15 + 0.85 * hash01(n * 7 + 3)) * 40 / quant) * quant);
      const short = i === 0 || i === rows - 1 ? 0.35 : 1;
      const y = 72 + i * (26 / rows);
      g.beginPath(); g.moveTo(217, y + 0.02 * (217 - 207)); g.lineTo(217 + len * short, y - 0.08 * len * short); g.stroke();
    }
    // cursor blinks after the last line
    if ((s.t * 2) % 1 < 0.6) { g.fillStyle = C.blueHi; g.fillRect(217, 72 + rows * (26 / rows), 4, 2); }
    // scanlines: fewer samples per second = wider gaps
    const gap = 2 + (1 - clamp01(q)) * 5;
    g.fillStyle = 'rgba(0,0,0,0.45)';
    for (let y = 58; y < 108; y += gap) g.fillRect(200, y, 70, 0.8);
    g.restore();
    g.lineCap = 'round';
    // a faint glow on the glass with the level
    g.globalAlpha = 0.08 + 0.12 * clamp01(s.level); g.fillStyle = C.blueHi;
    g.beginPath(); g.moveTo(c[0], c[1]); g.lineTo(c[2], c[3]); g.lineTo(c[4], c[5]); g.lineTo(c[6], c[7]); g.closePath(); g.fill();
    g.globalAlpha = 1;
  },
};
