import { C, big, clear, gauge, hash01, label, levelBar, pct, type Screen } from '../kit.ts';
import { curve, curves, dot, ring, seg } from '../art/line.ts';

const HIDE = '#7F8FA0'; // cow outline
const FLOW = '#8E8BAA'; // signal pipes
const GRASS = '#1F7F85';
const PLUM = '#5A2C4A';
const NUM = '#C4C6C8';

// Wireframe cow, traced from the OP-1 field guide (canvas units).
const COW: readonly (readonly number[])[] = [
  // ears, forehead
  [111, 47, 117, 44, 124, 45, 127, 48, 120, 50, 113, 50, 111, 47],
  [129, 44, 132, 40, 137, 37, 143, 37, 148, 40, 150, 45],
  [151, 52, 155, 48, 160, 47, 162, 51, 159, 57, 154, 63, 151, 58, 151, 52],
  // neck, back, rump
  [161, 53, 167, 58, 176, 62, 190, 63, 202, 63, 214, 65, 240, 65, 280, 64, 318, 63, 337, 63, 345, 67, 349, 75, 350, 90, 349, 110, 345, 128, 340, 142],
  // face
  [119, 47, 117, 57, 110, 66, 103, 72, 101, 79, 104, 86, 111, 90, 121, 91, 131, 91, 138, 89, 143, 86],
  // dewlap, chest
  [143, 86, 147, 94, 152, 104, 157, 115, 160, 130, 165, 144, 172, 153, 180, 157],
  // near front leg
  [174, 132, 179, 143, 182, 160, 184, 178, 185, 195, 184, 207, 178, 215, 175, 221, 177, 224, 199, 224, 200, 219, 196, 213, 195, 200, 196, 185, 199, 170, 200, 155, 199, 145, 194, 135],
  // far front leg
  [205, 152, 208, 166, 208, 188, 208, 203, 211, 212, 206, 217, 201, 219],
  // belly, udder
  [200, 154, 214, 155, 230, 158, 245, 162, 258, 164, 272, 166, 284, 171, 290, 176, 291, 181, 294, 182, 296, 178, 295, 173, 302, 171, 310, 172, 313, 177],
  // near hind leg
  [305, 146, 310, 160, 314, 175, 312, 194, 307, 207, 300, 216, 296, 221, 298, 224, 320, 224, 320, 218, 324, 205, 330, 186, 333, 172, 331, 160],
  // far hind leg
  [341, 168, 336, 188, 339, 207, 334, 216, 332, 223, 354, 223, 355, 212, 352, 197, 351, 180, 352, 172],
  // thigh crease, tail
  [336, 100, 331, 120, 329, 140, 333, 157, 341, 168],
  [345, 70, 343, 92, 341, 116, 340, 136, 343, 152, 349, 164, 355, 170, 353, 158, 351, 138, 351, 112, 352, 84],
  // face details
  [124, 51, 122, 57], [128, 66, 121, 73], [118, 76, 115, 80], [106, 77, 110, 79, 114, 78], [113, 84, 116, 86, 113, 89],
];

/** cwo: a wireframe cow with the comb/sideband signal path in its belly. */
export const screen: Screen = {
  id: 'cwo', title: 'cwo', kind: 'fx',
  labels: ['frequency', 'delay', 'feedback', 'sideband'],
  draw(g, s) {
    clear(g);
    const [q, w, e, r] = s.v;
    const t = s.text;

    // corners
    label(g, 'freq', 34, 32, C.blueHi, 14);
    gauge(g, 56, 75, 29, q, C.blueHi);
    label(g, 'delay', 33, 142, C.ochre, 14);
    big(g, t?.[1] ?? pct(w), 32, 188, NUM, 50);
    label(g, 'feedback', 454, 33, '#7C8894', 14, 'right');
    big(g, t?.[2] ?? pct(e), 456, 80, NUM, 50, 'right');
    label(g, 'sideband', 454, 142, C.red, 14, 'right');
    levelBar(g, 410, 153, r, 12, 14, 5.3);

    // grass
    g.strokeStyle = GRASS; g.lineWidth = 1.2; g.beginPath();
    for (let i = 0; i < 72; i++) {
      if (hash01(i * 7 + 3) < 0.45) continue;
      const x = 23 + i * 6 + hash01(i) * 4;
      const h = 3 + hash01(i * 13 + 1) * 6;
      g.moveTo(x, 223); g.lineTo(x, 223 - h);
    }
    g.stroke();

    // cow
    curves(g, COW, HIDE, 1.5);
    g.save(); g.translate(138, 57); g.rotate(-0.4);
    g.fillStyle = C.white; g.beginPath(); g.ellipse(0, 0, 3.2, 1.8, 0, 0, Math.PI * 2); g.fill(); g.restore();

    // throat pipe with the input flowing in (blue dashes run with time)
    curves(g, [
      [147, 73, 156, 75, 170, 84, 180, 93, 194, 95],
      [147, 82, 160, 86, 174, 100, 186, 107, 200, 118],
    ], FLOW, 1.5);
    g.save(); g.setLineDash([4, 3]); g.lineDashOffset = -s.t * 14;
    curve(g, [147, 77, 162, 83, 174, 93, 186, 100, 191, 102], C.blueHi, 1.5);
    g.restore();
    g.fillStyle = C.blueHi; g.beginPath(); g.moveTo(195, 103); g.lineTo(189, 99.5); g.lineTo(189.5, 105.5); g.closePath(); g.fill();

    // big chamber: the comb's taps flicker; density follows DELAY, brightness FEEDBACK
    const bx = 253; const by = 112; const br = 37;
    ring(g, bx, by, br, FLOW, 1.5);
    const cols = [240, 250, 260, 270, 280];
    const dashCol = [C.ochre, C.white, PLUM, C.red, PLUM, C.ochre];
    for (let ci = 0; ci < cols.length; ci++) {
      for (let ri = 0; ri < 5; ri++) {
        const k = ci * 7 + ri;
        const step = Math.floor(s.t * (2 + w * 6)) + k * 3;
        const on = hash01(step * 31 + k) < 0.45 + e * 0.5;
        const x = cols[ci]! + (ri % 2 ? 1 : -1) * 1.5;
        const y = 85 + ri * 11 + (ci % 2) * 5;
        if ((x - bx) ** 2 + (y + 4 - by) ** 2 > (br - 6) ** 2) continue;
        if (!on) continue;
        seg(g, x, y, x, y + 8, dashCol[Math.floor(hash01(k * 5 + step) * dashCol.length)]!, 1.5);
      }
    }

    // ochre tone circle (frequency) on blue mixer circle
    ring(g, 215, 93, 15, '#B88851', 1.5);
    seg(g, 206, 93, 224, 93, '#D9DCCF', 2);
    seg(g, 212, 108, 212, 117, '#B88851', 1.5); seg(g, 218, 108, 218, 117, '#B88851', 1.5);
    g.fillStyle = C.bg; g.beginPath(); g.arc(215, 126, 14, 0, Math.PI * 2); g.fill();
    ring(g, 215, 126, 14, '#3A6795', 1.5);
    dot(g, 215, 120, 2.6, '#3A6795');
    dot(g, 208, 127, 2.6, '#A87C45');
    dot(g, 222, 127, 2.6, '#E8E8E0');
    dot(g, 215, 133, 2.6, C.red);
    seg(g, 228, 125, 234, 125, '#3A6795', 1.5); seg(g, 228, 129, 234, 129, '#3A6795', 1.5);

    // red square wave = the carrier; pulse count follows FREQ, it scrolls with time
    const n = 2 + Math.round(q * 3);
    const wx0 = 298; const wx1 = 332; const per = (wx1 - wx0) / n;
    const ph = (s.t * 0.8) % 1;
    g.strokeStyle = C.red; g.lineWidth = 2; g.beginPath();
    g.moveTo(286, 100); g.lineTo(wx0, 100);
    let hi = false; let x = wx0;
    const firstEdge = wx0 + per * (0.5 - ph * 0.5);
    g.lineTo(firstEdge, 100); g.lineTo(firstEdge, 82); hi = true; x = firstEdge;
    while (x < wx1) {
      const nx = Math.min(wx1, x + per / 2);
      const y = hi ? 82 : 97;
      g.lineTo(nx, y);
      if (nx >= wx1) break;
      hi = !hi; g.lineTo(nx, hi ? 82 : 97); x = nx;
    }
    g.lineTo(wx1, 80); g.lineTo(341, 80); g.stroke();

    // sideband circle: lines widen with SIDEBAND
    seg(g, 289, 117, 295, 117, FLOW, 1.5); seg(g, 289, 121, 295, 121, FLOW, 1.5);
    ring(g, 308, 122, 14, '#4A2A40', 1.5);
    for (let i = 0; i < 8; i++) {
      const y = 114 + i * 2.6;
      const half = Math.sqrt(Math.max(0, 11 * 11 - (y - 122) ** 2));
      const len = half * (0.35 + 0.65 * r) * (0.75 + 0.25 * hash01(i + Math.floor(s.t * 4)));
      seg(g, 308 - len, y, 308 + len, y, i % 2 ? '#8C7A62' : '#A89478', 1.3);
    }
  },
};
