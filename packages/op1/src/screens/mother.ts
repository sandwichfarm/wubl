import { C, W, H, big, clear, clamp01, label, levelBar, pct, type Screen } from '../kit.ts';
import { curve, curves, dot, seg } from '../art/line.ts';

const NUM = '#C4C6C8';
const ROOM = '#1C242C';
const PANEL = '#4A5158';
const FIG = '#4677AA';
const RAY = '#B8262B';

// one-point perspective: vanishing point and the back wall's offsets from it
const VX = 181; const VY = 113;
const BL = -48; const BR = 99; const BT = -36; const BB = 39;
const DEPTHS = [1, 1.17, 1.36, 1.57, 1.82, 2.12, 2.48, 2.92, 3.45, 4.1, 4.9, 5.9];
const FAR = 7;

const mirror = (p: readonly number[], ax: number): number[] => {
  const out: number[] = [];
  for (let i = p.length - 2; i >= 0; i -= 2) out.push(2 * ax - p[i]!, p[i + 1]!);
  return out;
};
const mirrorKeep = (p: readonly number[], ax: number): number[] => p.map((v, i) => (i % 2 ? v : 2 * ax - v));

// the big figure, left half (traced), mirrored about x = 240.5
const AX = 240.5;
const HAIR_L = [219.5, 66, 222, 50, 226.5, 33, 232.5, 26, 240.5, 24];
const FACE_L = [240.5, 68, 232.5, 62, 229.5, 50, 230, 40, 240.5, 40];
const BODY_L: readonly (readonly number[])[] = [
  [235, 66, 235, 74, 230, 80, 217.5, 86, 211, 91, 207.5, 100, 205, 115, 204, 130, 202.5, 150, 202.5, 172, 205, 195, 204, 203, 206, 211, 209, 218],
  [216, 110, 218, 126, 221.5, 142, 220, 152, 213, 160, 210, 175, 211, 190, 215, 205, 217.5, 220, 219.5, 228],
  [210, 194, 212, 202, 210, 209], [208.5, 202, 207.5, 209],
  [219.5, 66, 232.5, 67.5],
];

/** A small full-body figure, feet at (cx, fy), height h. */
function smallFigure(g: CanvasRenderingContext2D, cx: number, fy: number, h: number): void {
  const k = h / 70; const top = fy - h;
  const P = (p: readonly number[]): number[] => p.map((v, i) => (i % 2 ? top + v * k : cx + v * k));
  const L: readonly (readonly number[])[] = [
    [-2.5, 11, -3, 14.5, -7, 16.5, -9, 19.5, -9.5, 27, -9.5, 35, -9, 41, -7.5, 43.5],
    [-6, 22, -6.5, 30, -6, 41],
    [-5.5, 27, -6, 37, -5.5, 45, -6.3, 53, -5, 61, -6, 69, -1, 69.5],
    [-1, 47, -1.2, 58, -1, 69],
  ];
  g.strokeStyle = FIG; g.lineWidth = Math.max(1, 1.5 * Math.min(1.4, k)); g.beginPath();
  g.ellipse(cx, top + 6 * k, 4.8 * k, 6 * k, 0, 0, Math.PI * 2); g.stroke();
  for (const p of L) { curve(g, P(p), FIG, g.lineWidth); curve(g, P(mirrorKeep(p, 0)), FIG, g.lineWidth); }
}

function room(g: CanvasRenderingContext2D): void {
  const pt = (ox: number, oy: number, s: number): [number, number] => [VX + ox * s, VY + oy * s];
  g.strokeStyle = ROOM; g.lineWidth = 1; g.beginPath();
  // depth frames
  for (const s of DEPTHS) {
    const [x0, y0] = pt(BL, BT, s); const [x1, y1] = pt(BR, BB, s);
    g.rect(x0, y0, x1 - x0, y1 - y0);
  }
  // back wall grid and the lines running from it toward the viewer
  const cols = 13; const rows = 7.5;
  for (let i = 0; i <= cols; i++) {
    const ox = BL + (BR - BL) * (i / cols);
    g.moveTo(VX + ox, VY + BT); g.lineTo(VX + ox, VY + BB);
  }
  // the corners
  for (const [ox, oy] of [[BL, BT], [BR, BT], [BL, BB], [BR, BB]] as const) {
    g.moveTo(VX + ox, VY + oy); g.lineTo(VX + ox * FAR, VY + oy * FAR);
  }
  for (let j = 0; j <= Math.floor(rows); j++) {
    const oy = BT + 10 * j;
    g.moveTo(VX + BL, VY + oy); g.lineTo(VX + BR, VY + oy);
    g.moveTo(VX + BL, VY + oy); g.lineTo(VX + BL * FAR, VY + oy * FAR);
    g.moveTo(VX + BR, VY + oy); g.lineTo(VX + BR * FAR, VY + oy * FAR);
  }
  g.stroke();
  // lighter panel on the right wall
  const s0 = 1.17; const s1 = 2.32; const ph = BB - (BB - BT) * 0.8;
  g.strokeStyle = PANEL; g.lineWidth = 1.2; g.beginPath();
  g.moveTo(VX + BR * s1, VY + BB * s1); g.lineTo(VX + BR * s1, VY + ph * s1);
  g.lineTo(VX + BR * s0, VY + ph * s0);
  g.moveTo(VX + BR * s0, VY + BB * s0); g.lineTo(VX + BR * s1, VY + BB * s1);
  g.stroke();
}

/** mother: a mirrored corridor; a figure walks away (distance), a gate frames it, red rays colour it. */
export const screen: Screen = {
  id: 'mother', title: 'mother', kind: 'fx',
  labels: ['distance', 'gate', 'color', 'mix'],
  draw(g, s) {
    clear(g);
    const [q, w, e, r] = s.v;
    const t = s.text;

    g.save(); g.beginPath(); g.rect(0, 0, W, H); g.clip();
    room(g);
    g.restore();

    // small figure: further away as DISTANCE grows
    const d = 0.4 + clamp01(q) * 0.6; const sF = 1 / d;
    smallFigure(g, VX - 21.5 * sF, VY + BB * sF, 48.6 * sF);

    // gate frame
    const gw = 20 + w * 50; const gh = 40 + w * 88;
    g.strokeStyle = '#8F6C3E'; g.lineWidth = 1.5; g.strokeRect(107, 174 - gh, gw, gh);
    label(g, 'gate', 115, 192, C.ochre, 14);

    // the mother
    g.fillStyle = C.bg;
    curves(g, [[...HAIR_L, ...mirror(HAIR_L, AX)], [...FACE_L, ...mirror(FACE_L, AX)]], FIG, 1.5);
    curves(g, BODY_L, FIG, 1.5);
    curves(g, BODY_L.map((p) => mirrorKeep(p, AX)), FIG, 1.5);
    seg(g, AX, 195, AX, 228, FIG, 1.5);
    const pulse = 4.5 + s.level * 0.8;
    dot(g, 209, 49, pulse, '#C8232A'); dot(g, 272, 49, pulse, '#C8232A');

    // colour rays: count and fan follow COLOR
    const n = 1 + Math.round(e * 4);
    const fan = 6 + e * 14;
    for (let i = 0; i < n; i++) {
      const y0 = 49 + (i - (n - 1) / 2) * fan;
      seg(g, 294, y0, 397, 101, RAY, 1.2);
    }
    label(g, 'color', 301, 213, '#C8CACC', 14);

    label(g, 'distance', 26, 33, C.blueHi, 14);
    big(g, t?.[0] ?? pct(q), 25, 80, NUM, 50);
    label(g, 'mix', 453, 124, C.red, 15, 'right');
    levelBar(g, 435, 139, r, 11, 15, 7.3);
  },
};
