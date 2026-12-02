import { C, big, clamp01, clear, gauge, hash01, label, levelBar, pct, two, type Screen } from '../kit.ts';

const SKIN = C.ochre;
const GLOVE = C.red;

/** Draw a path from a compact list: 'M' x y, 'L' x y, 'Q' cx cy x y, 'C' c1x c1y c2x c2y x y. */
function path(g: CanvasRenderingContext2D, d: string): void {
  const t = d.trim().split(/[\s,]+/); let i = 0;
  const n = (): number => Number(t[i++]);
  g.beginPath();
  while (i < t.length) {
    const op = t[i++];
    if (op === 'M') g.moveTo(n(), n());
    else if (op === 'L') g.lineTo(n(), n());
    else if (op === 'Q') g.quadraticCurveTo(n(), n(), n(), n());
    else if (op === 'C') g.bezierCurveTo(n(), n(), n(), n(), n(), n());
    else if (op === 'Z') g.closePath();
  }
}

function stroke(g: CanvasRenderingContext2D, d: string, color: string, w = 1.5): void {
  path(g, d); g.strokeStyle = color; g.lineWidth = w; g.stroke();
}

/**
 * A boxing glove in local coordinates: knuckle mitt to the right, thumb lobe on
 * top-left, cuff to the left. Filled red with black detail lines.
 */
function glove(g: CanvasRenderingContext2D, x: number, y: number, k: number, rot: number, laces: boolean): void {
  g.save(); g.translate(x, y); g.rotate(rot); g.scale(k, k);
  // cuff
  path(g, 'M -40 -10 L -24 -16 L -20 16 L -36 18 Z'); g.fillStyle = GLOVE; g.fill();
  g.strokeStyle = '#000'; g.lineWidth = 1.4; g.stroke();
  // mitt body
  path(g, 'M -26 -12 C -26 -28 -6 -30 8 -27 C 26 -24 33 -10 31 6 C 29 22 14 29 -2 27 C -16 25 -26 16 -26 2 Z');
  g.fillStyle = GLOVE; g.fill();
  // thumb lobe
  path(g, 'M -28 -8 C -34 -18 -24 -30 -12 -26 C -4 -23 -4 -12 -10 -6 C -16 0 -24 0 -28 -8 Z');
  g.fill(); g.strokeStyle = '#000'; g.lineWidth = 1.3; g.stroke();
  // knuckle crease and palm seam
  stroke(g, 'M 6 -26 C 14 -18 16 -6 12 4', '#000', 1.3);
  stroke(g, 'M -24 4 C -14 12 -4 14 6 12', '#000', 1.1);
  if (laces) { stroke(g, 'M -36 -2 L -30 6 M -30 -2 L -36 6', '#000', 1.6); }
  g.restore();
}

/** punch: a boxer (ochre line art) with red gloves, FREQ gauge, PUNCH, ROUNDS, POWER and a level ladder. */
export const screen: Screen = {
  id: 'punch', title: 'punch', kind: 'fx',
  labels: ['frequency', 'punch', 'rounds', 'power'],
  draw(g, s) {
    clear(g);
    const [q, w, e, r] = s.v;
    const t = s.text;
    const lvl = clamp01(s.level);
    // corner numbers
    label(g, 'freq', 53, 33, C.blueHi, 13, 'center');
    gauge(g, 56, 74, 30, q, C.blueHi);
    label(g, 'punch', 28, 140, C.ochre, 13);
    big(g, t?.[1] ?? pct(w), 22, 183, C.white);
    label(g, 'rounds', 457, 33, C.gray, 13, 'right');
    big(g, t?.[2] ?? two(e), 458, 78, C.white, 46, 'right');
    label(g, 'power', 457, 140, C.red, 13, 'right');
    big(g, t?.[3] ?? two(r), 458, 183, C.white, 46, 'right');
    // ring rope
    g.strokeStyle = '#1C2836'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(15, 193); g.lineTo(178, 193); g.moveTo(274, 193); g.lineTo(468, 193); g.stroke();

    // the jab: the rear (right) glove shoots toward the viewer on loud hits; POWER sets its reach
    const hit = clamp01(lvl * (0.35 + r * 0.9));
    const bob = Math.sin(s.t * (1.5 + w * 3)) * 1.2; // the boxer bounces; faster with PUNCH
    g.save(); g.translate(0, bob);
    // impact lines above the head: longer with POWER, they flicker with the level
    g.strokeStyle = '#5C7894'; g.lineWidth = 1.5;
    const rays: readonly number[] = [205, 40, 213, 46, 226, 21, 230, 33, 252, 18, 250, 31, 276, 32, 268, 40];
    for (let i = 0; i < rays.length; i += 4) {
      const x0 = rays[i]!; const y0 = rays[i + 1]!; const x1 = rays[i + 2]!; const y1 = rays[i + 3]!;
      const k = 0.6 + 0.4 * r + 0.25 * hash01(i + Math.floor(s.t * 8)) * lvl;
      g.beginPath(); g.moveTo(x1 + (x0 - x1) * k, y1 + (y0 - y1) * k); g.lineTo(x1, y1); g.stroke();
    }
    // shorts / legs (white, below the gloves)
    stroke(g, 'M 190 196 C 186 203 191 208 187 218 M 195 196 C 192 204 197 209 194 218', C.gray, 1.3);
    stroke(g, 'M 262 186 L 287 218', C.gray, 1.5);
    stroke(g, 'M 222 213 L 230 207 L 238 213 M 230 207 L 231 218', C.gray, 1.3);
    // body (ochre outline)
    // left arm: shoulder, elbow, forearm toward the lead glove
    stroke(g, 'M 226 84 C 212 92 196 98 184 106 C 170 116 160 132 152 150 C 148 158 152 166 162 167 C 170 168 178 166 186 163', SKIN);
    stroke(g, 'M 172 140 C 178 150 186 156 196 158', SKIN, 1.3);
    // right shoulder and arm toward the rear glove
    stroke(g, 'M 262 84 C 270 84 276 90 276 98 C 276 110 272 122 266 132', SKIN);
    stroke(g, 'M 262 94 C 266 104 264 114 258 122', SKIN, 1.3);
    // chest and abs
    stroke(g, 'M 206 108 C 216 104 228 108 240 112 C 248 110 254 104 258 100', SKIN, 1.3);
    stroke(g, 'M 198 126 C 210 134 226 136 240 130 C 248 128 256 124 262 118', SKIN, 1.3);
    stroke(g, 'M 240 112 L 241 130', SKIN, 1.2);
    stroke(g, 'M 206 142 C 218 147 232 147 246 142', SKIN, 1.2);
    stroke(g, 'M 214 152 C 222 156 232 156 242 152', SKIN, 1.2);
    // neck
    stroke(g, 'M 233 96 L 231 104 M 254 95 L 257 102', SKIN, 1.3);
    // head: bald, slightly tucked, ears at the sides
    stroke(g, 'M 234 97 C 228 92 226 86 226 80 C 223 80 221 74 223 69 C 224 66 226 67 226 68 C 225 52 232 43 244 43 C 256 43 263 52 263 66 C 264 64 267 65 267 69 C 267 75 265 79 262 80 C 261 88 256 95 250 98 C 245 100 239 100 234 97 Z', SKIN);
    // brows, eyes, nose, mouth
    stroke(g, 'M 230 71 L 240 74 M 249 74 L 258 71', SKIN, 1.4);
    stroke(g, 'M 233 77 L 238 78 M 251 78 L 256 77', C.white, 1.6);
    stroke(g, 'M 243 78 L 241 86 C 243 88 246 88 248 86', SKIN, 1.2);
    stroke(g, 'M 238 92 C 242 91 246 91 250 92', SKIN, 1.3);
    g.restore();

    // level ladder: lit with the input level
    levelBar(g, 304, 50, lvl * (0.5 + 0.5 * r) + 0.05, 10, 15, 6.3);

    // gloves: rear glove (behind, right) jabs; lead glove (front, low left) guards
    glove(g, 306 - hit * 16, 143 + bob + hit * 8, 0.95 + hit * 0.3, -0.15 + hit * 0.2, true);
    glove(g, 222 + bob * 0.5, 178 + bob, 1.05, -0.15, false);
  },
};
