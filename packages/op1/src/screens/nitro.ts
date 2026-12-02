import { C, big, clamp01, clear, hash01, label, lerp, levelBar, rrect, type Screen } from '../kit.ts';
import { dot, seg } from '../art/line.ts';

const FRAME = '#1C2833';
const DASH = '#3C1C30';
const GLOW = '#1C0A07';
const LOWS = '#2C4A70';
const ROAD_BLUE = '#3A6496';
const DIM = '#13202A';

/** Windscreen tick gauge: ticks on an arc, a blue zero mark and a red needle. */
function tickGauge(g: CanvasRenderingContext2D, cx: number, cy: number, v: number): void {
  const a0 = Math.PI * 1.1; const a1 = Math.PI * 1.86; const n = 18;
  g.strokeStyle = '#B9BBBD'; g.lineWidth = 1.7; g.beginPath();
  for (let i = 0; i < n; i++) {
    const a = lerp(a0, a1, i / (n - 1)); const r0 = i === 0 || i === n - 1 ? 29 : 31;
    g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0); g.lineTo(cx + Math.cos(a) * 37, cy + Math.sin(a) * 37);
  }
  g.stroke();
  seg(g, cx, cy - 7, cx, cy - 38, C.blueHi, 1.6);
  const a = lerp(a0, a1, clamp01(v));
  seg(g, cx + Math.cos(a) * 11, cy + Math.sin(a) * 11, cx + Math.cos(a) * 39, cy + Math.sin(a) * 39, C.red, 2);
}

/** Small cluster dial (the FREQ FOLLOW pair). */
function clusterDial(g: CanvasRenderingContext2D, cx: number, cy: number, v: number, color: string, letter: string): void {
  const a0 = Math.PI * 0.8; const a1 = Math.PI * 2.05; const n = 14;
  g.strokeStyle = '#8E9296'; g.lineWidth = 1.3; g.beginPath();
  for (let i = 0; i < n; i++) {
    const a = lerp(a0, a1, i / (n - 1));
    g.moveTo(cx + Math.cos(a) * 18, cy + Math.sin(a) * 18); g.lineTo(cx + Math.cos(a) * 22.5, cy + Math.sin(a) * 22.5);
  }
  g.stroke();
  const a = lerp(a0, a1, clamp01(v));
  seg(g, cx + Math.cos(a) * 9, cy + Math.sin(a) * 9, cx + Math.cos(a) * 25, cy + Math.sin(a) * 25, color, 1.8);
  g.fillStyle = color; g.font = '600 9px "Helvetica Neue", Helvetica, Arial, sans-serif'; g.textAlign = 'center';
  g.fillText(letter, cx, cy + 17);
}

/** The mirror: skyline and the road behind. */
function mirror(g: CanvasRenderingContext2D, s: { t: number; level: number }): void {
  // skyline spills past the glass, darker outside
  const sky = (x0: number, x1: number, seed: number, col: string, hMin: number, hMax: number, gap: number): void => {
    g.fillStyle = col;
    for (let x = x0, i = 0; x < x1; i++) {
      const w = 2 + Math.floor(hash01(seed + i) * 4);
      const tall = hash01(seed + i * 5 + 2) < 0.3;
      const h = hMin + hash01(seed + i * 3 + 1) * (tall ? hMax : hMax * 0.4);
      if (hash01(seed + i * 11) > gap) g.fillRect(x, 68 - h, w, h);
      x += w + 1;
    }
  };
  sky(161, 175, 11, '#14273A', 3, 6, 0.3); sky(296, 327, 23, '#14273A', 3, 7, 0.3);
  g.save(); rrect(g, 171, 37, 130, 37, 8); g.clip();
  sky(174, 300, 41, '#1C3654', 4, 20, 0.12); sky(176, 298, 57, '#2E5A8A', 4, 26, 0.45);
  // glare
  g.globalAlpha = 0.28; g.fillStyle = '#6A90C0';
  g.beginPath(); g.moveTo(247, 74); g.lineTo(276, 37); g.lineTo(288, 37); g.lineTo(259, 74); g.fill();
  g.globalAlpha = 1;
  // road and the car behind
  g.fillStyle = '#3F6EA6'; g.beginPath(); g.moveTo(222, 65); g.lineTo(250, 65); g.lineTo(256, 74); g.lineTo(216, 74); g.fill();
  g.fillStyle = '#D8D8D8'; g.fillRect(220, 60.5, 15, 2.5);
  g.fillStyle = C.red; g.fillRect(236, 60.5, 14, 2.5);
  g.fillStyle = '#E8E8E8'; g.fillRect(216, 72, 10, 1.6); g.fillRect(243, 72, 11, 1.6);
  g.restore();
  rrect(g, 171, 37, 130, 37, 8); g.strokeStyle = '#4677AA'; g.lineWidth = 1.6; g.stroke();
}

/** nitro: driving at night; LOWS/HIGHS gauges on the windscreen, FREQ FOLLOW in the cluster, feedback on the stick. */
export const screen: Screen = {
  id: 'nitro', title: 'nitro', kind: 'fx',
  labels: ['frequency', 'filter follow', 'feedback', 'frequency'],
  draw(g, s) {
    clear(g);
    const [q, w, e, r] = s.v;

    // pillar glows
    g.fillStyle = GLOW;
    g.save(); g.beginPath(); g.rect(15, 18, 450, 110); g.clip();
    g.beginPath(); g.ellipse(15, 72, 52, 54, 0, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(465, 72, 52, 54, 0, 0, Math.PI * 2); g.fill();
    g.restore();

    // roof line and mirror mount
    g.strokeStyle = FRAME; g.lineWidth = 2; g.beginPath();
    g.moveTo(15, 13); g.quadraticCurveTo(60, 16, 100, 24); g.lineTo(380, 24); g.quadraticCurveTo(420, 16, 463, 13); g.stroke();
    rrect(g, 198, 21, 75, 7, 3); g.fillStyle = '#05080B'; g.fill(); g.strokeStyle = FRAME; g.lineWidth = 1.5; g.stroke();

    mirror(g, s);

    label(g, 'lows', 33, 58, LOWS, 21);
    label(g, 'highs', 447, 58, C.red, 21, 'right');
    tickGauge(g, 62, 105, q);
    tickGauge(g, 416, 105, r);

    // road: perspective dashes rolling toward the car
    const rows = 17; const speed = 0.6 + e * 1.4;
    const flow = s.t * speed; const ph = flow % 1; const base = Math.floor(flow);
    for (let i = 0; i < rows; i++) {
      const u = (i + ph) / rows;
      const y = 86 + 62 * Math.pow(u, 1.25);
      const half = 52 + 118 * u; const cx = 243 + 8 * u;
      const lanes = 9; const dl = (half / lanes) * 0.8;
      const id = i - base;
      const fade = clamp01(u * 2.2);
      for (let k = -lanes; k <= lanes; k++) {
        const h = hash01(id * 97 + k * 13);
        if (h < 0.1 || (u < 0.3 && h < 0.4)) continue;
        const x = cx + (k / lanes) * half;
        const central = k > -4 && k < 2 && hash01(id * 7 + k) < 0.5;
        g.globalAlpha = 0.35 + 0.65 * fade;
        seg(g, x - dl / 2, y, x + dl / 2, y, central ? (h > 0.7 ? '#D0D0D0' : '#8E8E8E') : ROAD_BLUE, 1.6);
      }
    }
    g.globalAlpha = 1;

    // dashboard
    g.strokeStyle = DASH; g.lineWidth = 1.5; g.beginPath();
    g.moveTo(16, 138); g.lineTo(146, 138); g.quadraticCurveTo(155, 139, 162, 146); g.lineTo(186, 162); g.quadraticCurveTo(192, 165, 200, 165); g.lineTo(462, 165);
    g.moveTo(16, 143); g.lineTo(143, 143); g.quadraticCurveTo(151, 144, 157, 150); g.lineTo(180, 166); g.quadraticCurveTo(186, 171, 194, 171); g.lineTo(462, 171);
    // console
    g.moveTo(188, 220); g.lineTo(194, 184); g.quadraticCurveTo(196, 176, 204, 176); g.lineTo(290, 176);
    g.moveTo(200, 220); g.lineTo(203, 188); g.quadraticCurveTo(204, 182, 210, 182); g.lineTo(267, 182);
    g.moveTo(197, 200); g.lineTo(205, 200); g.lineTo(206, 192); g.lineTo(211, 192);
    g.moveTo(196, 208); g.lineTo(206, 208);
    for (let i = 0; i < 5; i++) { g.moveTo(267, 188 + i * 6.3); g.lineTo(291, 188 + i * 6.3); }
    // right panel
    g.moveTo(312, 220); g.lineTo(315, 202); g.quadraticCurveTo(316, 200, 320, 200); g.lineTo(450, 200); g.quadraticCurveTo(453, 200, 454, 203); g.lineTo(462, 220);
    g.stroke();
    // radio
    rrect(g, 362, 206, 55, 11, 4); g.fillStyle = '#16212B'; g.fill();
    dot(g, 388, 211.5, 3.5, '#000');
    // indicator strip
    const strip: [number, number, string][] = [[315, 325, C.ochre], [329, 339, ROAD_BLUE], [363, 383, C.ochre], [387, 397, C.ochre], [400, 410, C.ochre], [414, 424, C.ochre], [429, 439, '#6E6E6E']];
    for (const [x0, x1, col] of strip) {
      seg(g, x0, 182.5, x1, 182.5, col, 1.6);
      g.globalAlpha = 0.45; seg(g, x0, 187, x1, 187, col, 1.4); g.globalAlpha = 1;
    }
    for (let i = 0; i < 3; i++) seg(g, 348 + i * 4, 181, 348 + i * 4, 188, '#8E8E8E', 1.3);

    // instrument cluster: FREQ FOLLOW dials, a VU bar between
    rrect(g, 17, 150, 123, 51, 24); g.strokeStyle = '#132838'; g.lineWidth = 2; g.stroke();
    clusterDial(g, 46, 178, 0.5 - w * 0.5 + 0.0, C.blueHi, 'L');
    clusterDial(g, 111, 178, 0.5 + w * 0.5, C.red, 'H');
    dot(g, 66, 186, 2.5, '#4A2630'); dot(g, 130, 186, 3, C.red);
    levelBar(g, 74, 154, 0.15 + s.level * 0.5, 10, 9, 4.6);
    label(g, 'freq follow', 28, 218, '#18304C', 16);

    // colour blocks
    const blocks = [DIM, DIM, DIM, C.red, C.red, '#8A6A40', DIM, '#B0B0B0'];
    blocks.forEach((col, i) => { g.fillStyle = col; g.fillRect(147.5 + (i % 2) * 9, 170 + Math.floor(i / 2) * 9.8, 8.5, 9.3); });

    // gear stick: its lean follows FEEDBACK
    const lean = (e - 0.5) * 16;
    const kx = 235 + lean; const ky = 140;
    g.strokeStyle = '#5E666E'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(218, 217); g.lineTo(222, 196); g.quadraticCurveTo(223, 190, 229, 190); g.lineTo(241, 190); g.quadraticCurveTo(247, 190, 248, 196); g.lineTo(252, 217); g.closePath(); g.stroke();
    g.beginPath(); g.arc(235, 193, 7, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = '#8C939A'; g.lineWidth = 1.5; g.beginPath();
    g.moveTo(233.3, 193); g.lineTo(kx - 1.7, ky + 14); g.moveTo(236.7, 193); g.lineTo(kx + 1.7, ky + 14); g.stroke();
    dot(g, kx, ky, 16, '#8A9097');
    big(g, 'Q', kx, ky + 6.5, '#DADCDE', 18, 'center');
  },
};
