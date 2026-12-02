import { C, FONT, clamp01, type Screen } from '../kit.ts';

/** Centred spaced caps label (the springs screen uses larger, centred names). */
function cap(g: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, align: CanvasTextAlign = 'center'): void {
  g.fillStyle = color; g.font = `300 17px ${FONT}`; g.textAlign = align; g.textBaseline = 'alphabetic';
  g.fillText(text, x, y);
}

/**
 * One coil spring between two anchor squares. The coil is a trochoid (a helix
 * seen side-on), `turns` loops long; `wob` shakes each loop up and down.
 */
function spring(g: CanvasRenderingContext2D, y: number, turns: number, color: string, side: string, wob: number, t: number, seed: number): void {
  const x0 = 133; const x1 = 360; const pitch = (x1 - x0) / turns;
  // anchors and the hooked lead wires
  g.fillStyle = color; g.fillRect(100, y - 7, 15, 15); g.fillRect(378, y - 7, 15, 15);
  g.strokeStyle = C.gray; g.lineWidth = 1.2;
  g.beginPath(); g.moveTo(115, y); g.lineTo(120, y); g.bezierCurveTo(124, y, 124, y - 5, 128, y - 5); g.bezierCurveTo(132, y - 5, 133, y, x0, y + 1); g.stroke();
  g.beginPath(); g.moveTo(x1, y + 1); g.bezierCurveTo(x1 + 1, y - 5, x1 + 5, y - 5, x1 + 7, y - 2); g.bezierCurveTo(x1 + 9, y, x1 + 12, y, 378, y); g.stroke();
  g.fillStyle = C.gray; g.font = `600 9px ${FONT}`; g.textAlign = 'left'; g.fillText(side, 402, y + 4);
  // the coil
  g.beginPath();
  const steps = Math.ceil(turns * 28);
  for (let i = 0; i <= steps; i++) {
    const u = (i / steps) * turns; // turn number
    const k = Math.min(1, u / 1.2, (turns - u) / 1.2); // the end loops shrink
    const loop = Math.floor(u);
    const shake = wob * Math.sin(t * 19 + loop * 0.9 + seed) * Math.sin(Math.PI * u / turns);
    const ry = 17 * (0.55 + 0.45 * k);
    const rx = Math.min(8.5, pitch * 0.68) * (0.6 + 0.4 * k);
    const th = u * Math.PI * 2;
    const x = x0 + u * pitch + rx * (Math.cos(th) - 1);
    const yy = y - ry * Math.sin(th) + shake;
    i ? g.lineTo(x, yy) : g.moveTo(x, yy);
  }
  g.strokeStyle = C.gray; g.lineWidth = 1.2; g.stroke();
}

/** spring: two coiled springs (L ochre, R red) between TURNS / TONE / MIX / DAMPING. */
export const screen: Screen = {
  id: 'spring', title: 'spring', kind: 'fx',
  labels: ['tone', 'turns', 'damping', 'mix'],
  draw(g, s) {
    g.fillStyle = C.bg; g.fillRect(0, 0, 480, 240); g.lineCap = 'round'; g.lineJoin = 'round';
    const [q, w, e, r] = s.v;
    // label brightness hints the value (dim at 0, full at 1) without numbers, as the reference shows none
    const a = (v: number): number => 0.8 + 0.2 * clamp01(v);
    g.globalAlpha = a(w); cap(g, 'TURNS', 247, 40, C.ochre);
    g.globalAlpha = a(q); cap(g, 'TONE', 55, 123, C.blueHi, 'center');
    g.globalAlpha = a(r); cap(g, 'MIX', 457, 123, C.red, 'right');
    g.globalAlpha = a(e); cap(g, 'DAMPING', 247, 207, C.gray);
    g.globalAlpha = 1;
    const turns = Math.round(8 + w * 20);
    const wob = clamp01(s.level) * (1 - clamp01(e)) * 2.2;
    spring(g, 95, turns, C.ochre, 'L', wob, s.t, 0);
    spring(g, 138, turns, C.red, 'R', wob * (0.6 + 0.4 * r), s.t, 2.1);
    // TONE: a small blue brightness tick under TONE; MIX: red fill under MIX
    g.strokeStyle = C.blue; g.lineWidth = 2; g.beginPath(); g.moveTo(30, 132); g.lineTo(30 + 50 * clamp01(q), 132); g.stroke();
    g.strokeStyle = C.red; g.beginPath(); g.moveTo(457 - 34 * clamp01(r), 132); g.lineTo(457, 132); g.stroke();
  },
};
