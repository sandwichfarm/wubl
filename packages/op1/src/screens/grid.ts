import { C, big, clear, label, levelBar, pct, type Screen } from '../kit.ts';
import { dot, seg } from '../art/line.ts';

const NUM = '#C4C6C8';
const OCHRE = '#A88350';
const BLUE = '#3A5F95';
const FLOOR = '#1D2E48';
const WALL = '#3C2340';
const ZGRAY = '#7E858C';

/** The guide's oblique projection: a runs right-up, b runs right-down, z up. */
const P = (a: number, b: number, z: number, ox = 150, oy = 165): [number, number] =>
  [ox + 0.9 * a + 0.833 * b, oy - 0.475 * a + 0.578 * b - z];

function line3(g: CanvasRenderingContext2D, p: [number, number, number], q: [number, number, number], color: string, w = 1.5): void {
  const [x0, y0] = P(...p); const [x1, y1] = P(...q); seg(g, x0, y0, x1, y1, color, w);
}

function arrow(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, color: string, w = 1.5): void {
  seg(g, x0, y0, x1, y1, color, w);
  const a = Math.atan2(y1 - y0, x1 - x0); const h = 8;
  g.beginPath();
  g.moveTo(x1 + Math.cos(a + 2.6) * h, y1 + Math.sin(a + 2.6) * h); g.lineTo(x1, y1);
  g.lineTo(x1 + Math.cos(a - 2.6) * h, y1 + Math.sin(a - 2.6) * h); g.stroke();
}

/** grid: an isometric room of boxes; X/Y sizes stretch the boxes, the red arrow is the feedback. */
export const screen: Screen = {
  id: 'grid', title: 'grid', kind: 'fx',
  labels: ['x size', 'y size', 'z feedback', 'mix'],
  draw(g, s) {
    clear(g);
    const [q, w, e, r] = s.v;
    const t = s.text;

    big(g, 'Y', 21, 37, C.ochre, 19);
    big(g, t?.[1] ?? pct(w), 24, 80, NUM, 50);
    big(g, 'X', 21, 166, C.blueHi, 19);
    big(g, t?.[0] ?? pct(q), 24, 212, NUM, 50);
    label(g, 'feedback', 454, 33, '#7C8894', 14, 'right');
    big(g, t?.[2] ?? pct(e), 456, 80, NUM, 50, 'right');
    label(g, 'mix', 451, 123, C.red, 15, 'right');
    levelBar(g, 435, 138, r, 11, 15, 7.4);

    const A = 84 + q * 80; // blue box length (x size)
    const D = 20 + w * 75; // ochre box depth (y size)

    // floor grid
    const FA = 120; const FB = 90; const step = 7.5;
    g.strokeStyle = FLOOR; g.lineWidth = 1.2; g.beginPath();
    for (let a = 0; a <= FA + 0.01; a += step) { const [x0, y0] = P(a, 0, 0); const [x1, y1] = P(a, FB, 0); g.moveTo(x0, y0); g.lineTo(x1, y1); }
    for (let b = 0; b <= FB + 0.01; b += step) { const [x0, y0] = P(0, b, 0); const [x1, y1] = P(FA, b, 0); g.moveTo(x0, y0); g.lineTo(x1, y1); }
    g.stroke();

    // back wall grid (b = 0 plane)
    const WA = 122; const WZ = 92;
    g.strokeStyle = WALL; g.beginPath();
    for (let a = 0; a <= WA + 0.01; a += WA / 15) { const [x0, y0] = P(a, 0, 0); const [x1, y1] = P(a, 0, WZ); g.moveTo(x0, y0); g.lineTo(x1, y1); }
    for (let z = WZ; z > 0; z -= 10) { const [x0, y0] = P(0, 0, z); const [x1, y1] = P(WA, 0, z); g.moveTo(x0, y0); g.lineTo(x1, y1); }
    g.stroke();

    // blue box: a 0..A, b 0..40, z 0..28
    const bb = 40; const bz = 28;
    const blue: [number, number, number][][] = [
      [[0, 0, bz], [A, 0, bz]], [[A, 0, bz], [A, bb, bz]], [[A, bb, bz], [0, bb, bz]], [[0, bb, bz], [0, 0, bz]],
      [[0, bb, 0], [A, bb, 0]], [[A, bb, 0], [A, 0, 0]],
      [[0, bb, 0], [0, bb, bz]], [[A, bb, 0], [A, bb, bz]], [[A, 0, 0], [A, 0, bz]],
    ];
    for (const [p0, p1] of blue) line3(g, p0!, p1!, BLUE);

    // ochre box: a 0..64, b 0..D, z 0..55
    const oa = 64; const oz = 55;
    const ochre: [number, number, number][][] = [
      [[0, 0, oz], [oa, 0, oz]], [[oa, 0, oz], [oa, D, oz]], [[oa, D, oz], [0, D, oz]], [[0, D, oz], [0, 0, oz]],
      [[0, D, 0], [oa, D, 0]], [[0, 0, 0], [0, D, 0]],
      [[0, 0, 0], [0, 0, oz]], [[0, D, 0], [0, D, oz]], [[oa, D, 0], [oa, D, oz]], [[oa, 0, 20], [oa, 0, oz]],
    ];
    for (const [p0, p1] of ochre) line3(g, p0!, p1!, OCHRE);

    // ochre handle on the top edge, arrow along x
    const [hx, hy] = P(oa, D * 0.55, oz);
    const [ax, ay] = P(oa + 22 + w * 90, D * 0.55, oz);
    arrow(g, hx, hy, ax, ay, OCHRE, 1.6);
    dot(g, hx, hy, 4, OCHRE);

    // little white cube in the corner
    const cp = (a: number, b: number, z: number): [number, number] => P(a, b, z, 150, 161);
    const cube: [number, number, number][][] = [
      [[0, 0, 0], [10, 0, 0]], [[10, 0, 0], [10, 12, 0]], [[10, 12, 0], [0, 12, 0]], [[0, 12, 0], [0, 0, 0]],
      [[0, 0, 16], [10, 0, 16]], [[10, 0, 16], [10, 12, 16]], [[10, 12, 16], [0, 12, 16]], [[0, 12, 16], [0, 0, 16]],
      [[0, 0, 0], [0, 0, 16]], [[10, 0, 0], [10, 0, 16]], [[10, 12, 0], [10, 12, 16]], [[0, 12, 0], [0, 12, 16]],
      [[0, 6, 0], [0, 6, 16]], [[0, 6, 16], [10, 6, 16]],
    ];
    g.strokeStyle = '#D8D8D8'; g.lineWidth = 1.2; g.beginPath();
    for (const [p0, p1] of cube) { const [x0, y0] = cp(...p0!); const [x1, y1] = cp(...p1!); g.moveTo(x0, y0); g.lineTo(x1, y1); }
    g.stroke();

    // red feedback arrow: length follows Z FEEDBACK, wobbles with the signal
    const [rx, ry] = P(A * 0.62, 27, 0);
    const len = 10 + e * 66 + s.level * 3;
    const [tx, ty] = P(A * 0.62, 27 + len, 0);
    arrow(g, rx, ry, tx, ty, C.red, 1.8);
    dot(g, rx, ry, 4.5, C.red);

    // Z axis marker
    seg(g, 336, 113, 336, 158, ZGRAY, 1.5);
    dot(g, 336, 113, 3, ZGRAY); dot(g, 336, 158, 3, ZGRAY);
    big(g, 'Z', 351, 142, '#B8BCC0', 21);
  },
};
