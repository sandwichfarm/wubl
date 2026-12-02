import { C, FONT, clamp01, hash01, lerp, type Screen, clear } from '../kit.ts';

/** Shades sampled from the OP-1 guide render. */
const NAVY = '#2F5079';
const OCHRE = '#8A663C';
const CREAM = '#CCCFC2';
const PURPLE = '#3B1D2E';
const GRID = '#1A2836';
/** The waterfall's strings, back (blue) to front (red). */
const STRINGS = [
  '#3A6290', '#3A6290', '#3A6290', '#3A6290', '#5E554A', '#6E5C47', '#8A663C', '#9A7A52',
  '#CCCFC2', '#DCDED4', '#CCCFC2', '#E8A090', '#EF3C22', '#EF3C22', '#D92C24', '#CC2326',
] as const;
const N = STRINGS.length;
/** Floor parallelogram: back-left, front-left, front-right (fourth corner derived). */
const FL = [135, 173] as const; const FF = [243, 209] as const; const FR = [413, 161] as const;

function text(g: CanvasRenderingContext2D, s: string, x: number, y: number, color: string, align: CanvasTextAlign = 'left'): void {
  g.fillStyle = color; g.font = `300 19px ${FONT}`; g.textAlign = align; g.textBaseline = 'alphabetic';
  g.fillText(s, x, y);
}

function dot(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  g.fillStyle = color; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
}

/** Point k of string i: a near-vertical drop (tension) that runs out onto the floor (decay), roughened by detune, trembling with the level. */
function pt(i: number, k: number, n: number, q: number, w: number, e: number, t: number, level: number): [number, number] {
  const u = k / n;
  const tx = 120 + i * 11.3; const ty = 31;
  const f = i / (N - 1);
  const ex = lerp(FF[0], FR[0], f); const ey = lerp(FF[1], FR[1], f);
  const p = lerp(1.3, 3.3, q);
  const m = lerp(1.6, 0.6, w);
  let x = lerp(tx, ex, Math.pow(u, p));
  const y = lerp(ty, ey, 1 - Math.pow(1 - u, m));
  if (k > 0 && k < n) x += (hash01(i * 131 + k * 7) - 0.5) * (1 + e * 9) + Math.sin(t * 30 + i * 1.7 + k) * level * 4 * u * (1 - u);
  return [x, y];
}

/** string: a waterfall of plucked strings over a floor grid; IMP ladder and IMP TYPE bar. */
export const screen: Screen = {
  id: 'string', title: 'string', kind: 'synth',
  labels: ['tension', 'decay', 'detune', 'impulse'],
  draw(g, s) {
    clear(g);
    const q = clamp01(s.v[0]); const w = clamp01(s.v[1]); const e = clamp01(s.v[2]); const r = clamp01(s.v[3]);

    // ---- floor grid ----
    const BK = [FL[0] + FR[0] - FF[0], FL[1] + FR[1] - FF[1]] as const;
    g.strokeStyle = GRID; g.lineWidth = 1; g.beginPath();
    for (let i = 0; i <= 8; i++) {
      const u = i / 8;
      g.moveTo(lerp(FL[0], BK[0], u), lerp(FL[1], BK[1], u)); g.lineTo(lerp(FF[0], FR[0], u), lerp(FF[1], FR[1], u));
    }
    for (let j = 0; j <= 4; j++) {
      const u = j / 4;
      g.moveTo(lerp(FL[0], FF[0], u), lerp(FL[1], FF[1], u)); g.lineTo(lerp(BK[0], FR[0], u), lerp(BK[1], FR[1], u));
    }
    g.stroke();

    // ---- strings ----
    const n = 22;
    for (let i = 0; i < N; i++) {
      g.strokeStyle = STRINGS[i]!; g.lineWidth = 1.6; g.beginPath();
      for (let k = 0; k <= n; k++) { const [x, y] = pt(i, k, n, q, w, e, s.t, s.level); (k ? g.lineTo(x, y) : g.moveTo(x, y)); }
      g.stroke();
    }

    // ---- TENSION: label wired to a point on the first string ----
    text(g, 'TENSION', 23, 215, NAVY);
    const [dx, dy] = pt(0, Math.round(lerp(6, 14, q)), n, q, w, e, 0, 0);
    g.strokeStyle = NAVY; g.lineWidth = 1.5; g.beginPath();
    g.moveTo(117, 209); g.lineTo(132, 209); g.lineTo(132, dy + 13); g.lineTo(dx, dy); g.stroke();
    dot(g, dx, dy, 4.5, NAVY);

    // ---- detune: two dots on the front edge, spread by detune ----
    const ux = 0.962; const uy = -0.272; const d = lerp(8, 70, e);
    dot(g, 324, 197, 4.5, CREAM); dot(g, 324 + ux * d, 197 + uy * d, 4.5, CREAM);

    // ---- IMP ladder: rungs below the impulse level are lit ----
    g.strokeStyle = CREAM; g.lineWidth = 1.6; g.beginPath();
    g.moveTo(50, 32); g.lineTo(62, 32); g.moveTo(56, 26); g.lineTo(56, 38); g.moveTo(50, 185); g.lineTo(62, 185); g.stroke();
    const rows = 22; const level = lerp(176, 31, r);
    for (let j = 0; j < rows; j++) {
      const y = 31 + j * (145 / (rows - 1)); const slant = Math.max(0, j - 8) * 0.6;
      g.strokeStyle = y < level - 3 ? PURPLE : OCHRE; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(76, y + slant); g.lineTo(104, y); g.stroke();
    }
    g.strokeStyle = OCHRE; g.lineWidth = 1.8; g.beginPath(); g.moveTo(71, level + 2); g.lineTo(104, level); g.stroke();
    const ly = Math.min(168, Math.max(52, level));
    g.fillStyle = '#000'; g.fillRect(28, ly - 12, 40, 18);
    text(g, 'IMP', 32, ly + 6.5, OCHRE);

    // ---- IMP TYPE: bar filled red from the bottom ----
    text(g, 'IMP TYPE', 439, 46, C.red, 'right');
    g.lineCap = 'butt'; g.lineWidth = 1.8;
    const split = lerp(120, 30, r);
    g.strokeStyle = PURPLE; g.beginPath(); g.moveTo(452, 30); g.lineTo(452, split); g.stroke();
    g.strokeStyle = C.red; g.beginPath(); g.moveTo(452, split); g.lineTo(452, 120); g.stroke();
    g.lineCap = 'round';
  },
};
