import { C, FONT, big, clear, gauge, hash01, label, pct, type Screen } from '../kit.ts';
import { curve, dot, seg } from '../art/line.ts';

const NUM = '#C4C6C8';
const LINE = '#56626E'; // device outline
const KEY = '#4E3E2C';

const path = (g: CanvasRenderingContext2D, p: readonly number[], color: string, w = 1.5, close = false): void => {
  g.strokeStyle = color; g.lineWidth = w; g.beginPath();
  for (let i = 0; i < p.length; i += 2) (i ? g.lineTo(p[i]!, p[i + 1]!) : g.moveTo(p[i]!, p[i + 1]!));
  if (close) g.closePath();
  g.stroke();
};

/** Small square badge with a letter (the T / B call-outs). */
function badge(g: CanvasRenderingContext2D, x: number, y: number, fill: string, ch: string): void {
  g.fillStyle = fill; g.fillRect(x, y, 13, 12);
  g.fillStyle = '#000'; g.font = `700 10px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.fillText(ch, x + 6.5, y + 10);
}

/** phone: a field telephone; TONE gauge, GSM / BAUD / TELEMETRY numbers, the cord bounces with the signal. */
export const screen: Screen = {
  id: 'phone', title: 'phone', kind: 'fx',
  labels: ['tone', 'gsm', 'baud', 'telemetry'],
  draw(g, s) {
    clear(g);
    const [q, w, e, r] = s.v;
    const t = s.text;

    label(g, 'tone', 36, 33, C.blueHi, 14);
    gauge(g, 56, 75, 29, q, C.blueHi);
    label(g, 'gsm', 56, 142, C.ochre, 14, 'center');
    big(g, t?.[1] ?? pct(w), 25, 189, NUM, 50);
    label(g, 'baud', 454, 33, '#7C8894', 14, 'right');
    big(g, t?.[2] ?? pct(e), 456, 80, NUM, 50, 'right');
    label(g, 'telemetry', 454, 142, C.red, 14, 'right');
    big(g, t?.[3] ?? pct(r), 456, 189, NUM, 50, 'right');

    // carrying handle and its post
    g.strokeStyle = LINE; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(229, 21); g.lineTo(275, 21); g.arc(275, 27, 6, -Math.PI / 2, Math.PI / 2); g.lineTo(229, 33); g.stroke();
    g.beginPath(); g.ellipse(229, 27, 3, 6, 0, 0, Math.PI * 2); g.stroke();
    path(g, [268, 33, 268, 40], LINE); path(g, [276, 33, 276, 40], LINE);
    g.beginPath(); g.ellipse(272, 41, 5, 2.5, 0, 0, Math.PI * 2); g.stroke();

    // upper bracket: thin frame with an opening, vents on its side
    path(g, [212, 56, 278, 34, 286, 37, 220, 60, 212, 56], LINE);
    path(g, [220, 60, 220, 104], LINE);
    path(g, [286, 37, 286, 80], LINE);
    path(g, [278, 34, 278, 40], LINE);
    path(g, [227, 72, 267, 59, 267, 85, 227, 98], LINE);
    path(g, [227, 79, 263, 67], LINE);
    for (let i = 0; i < 6; i++) seg(g, 279, 55 + i * 4, 284, 53 + i * 4, LINE, 1.2);

    // main body: ledge, right face, base
    path(g, [205, 106, 279, 81, 302, 86, 223, 113, 205, 106], LINE);
    path(g, [223, 113, 223, 213, 302, 186, 302, 86], LINE);
    path(g, [179, 192, 223, 217, 306, 189, 306, 180], LINE);
    path(g, [183, 189, 223, 213], LINE);
    // shadow strap across the front
    g.fillStyle = '#3A2B1E';
    g.beginPath(); g.moveTo(223, 140); g.lineTo(223, 128); g.lineTo(250, 101); g.lineTo(256, 99); g.closePath(); g.fill();

    // B slot with leader
    g.strokeStyle = LINE; g.lineWidth = 1.5;
    g.beginPath(); g.ellipse(275, 109, 3, 8, 0, 0, Math.PI * 2); g.stroke();
    seg(g, 274, 104, 274, 115, LINE, 1.2);
    seg(g, 284, 108, 333, 108, '#7F8A94', 1.3);
    badge(g, 333, 102, '#C8C8C8', 'B');

    // telemetry panel: the red lamp brightens with TELEMETRY
    path(g, [272, 141, 296, 132, 296, 164, 272, 173], LINE, 1.5, true);
    path(g, [276, 144, 288, 140, 288, 158, 276, 162], LINE, 1.2, true);
    g.globalAlpha = 0.5 + 0.5 * r;
    g.fillStyle = C.red; g.font = `700 9px ${FONT}`; g.textAlign = 'center'; g.fillText('B', 285, 154);
    g.globalAlpha = 1;
    seg(g, 291, 137, 291, 141, C.blueHi, 1.3);
    seg(g, 274, 166, 294, 159, C.ochre, 1.5); seg(g, 274, 168.5, 294, 161.5, '#6E5434', 1);
    seg(g, 302, 150, 333, 150, '#7F8A94', 1.3); dot(g, 302, 150, 2, LINE);
    badge(g, 333, 145, C.red, 'T');

    // GSM plate: lit with GSM
    g.globalAlpha = 0.7 + 0.3 * w;
    g.fillStyle = '#A47D4A'; g.fillRect(207, 144, 32, 12);
    g.globalAlpha = 1;
    g.fillStyle = '#140E06'; g.font = `700 9.5px ${FONT}`; g.textAlign = 'center'; g.fillText('GSM', 223, 154);

    // lower window with blue jacks
    path(g, [227, 171, 267, 157, 267, 176, 227, 190], LINE, 1.5, true);
    path(g, [230, 172, 264, 160, 264, 174, 230, 186], '#2C3238', 1, true);
    g.strokeStyle = C.blueHi; g.lineWidth = 1.2;
    g.beginPath(); g.ellipse(233, 174, 1.8, 2.2, 0, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.ellipse(233, 180, 1.8, 2.2, 0, 0, Math.PI * 2); g.stroke();

    // handset: keypad slab
    g.fillStyle = C.bg;
    g.beginPath(); g.moveTo(180, 39); g.lineTo(220, 50); g.lineTo(229, 56); g.lineTo(213, 112); g.lineTo(204, 104); g.lineTo(164, 92); g.closePath(); g.fill();
    path(g, [180, 39, 220, 50, 204, 104, 164, 92], LINE, 1.5, true);
    path(g, [220, 50, 229, 56, 213, 112, 204, 104], LINE, 1.5);
    // slab-local frame: a along the top edge, b down the side
    const ax = 40; const ay = 11; const bx = -16; const by = 53;
    const L = (a: number, b: number): [number, number] => [180 + ax * a + bx * b, 39 + ay * a + by * b];
    const ang = Math.atan2(ay, ax);
    { const p = [L(0.06, 0.05), L(0.9, 0.05), L(0.9, 0.27), L(0.06, 0.27)];
      path(g, p.flat(), '#3A444E', 1.2, true); }
    const [dx, dy] = L(0.42, 0.21);
    g.save(); g.translate(dx, dy); g.rotate(ang);
    g.fillStyle = C.red; g.font = `700 11px ${FONT}`; g.textAlign = 'center'; g.fillText('031', 0, 0); g.restore();
    // keys: one lights up in turn
    const lit = Math.floor(s.t * 3);
    for (let i = 0; i < 16; i++) {
      const [kx, ky] = L(0.16 + (i % 4) * 0.22, 0.38 + Math.floor(i / 4) * 0.16);
      const on = Math.floor(hash01(lit * 7) * 16) === i;
      g.beginPath(); g.ellipse(kx, ky, 4, 4.6, ang, 0, Math.PI * 2);
      g.fillStyle = '#1C150E'; g.fill();
      g.strokeStyle = on ? C.ochre : KEY; g.lineWidth = 1.4; g.stroke();
    }

    // handset: lower grip
    g.fillStyle = C.bg;
    g.beginPath(); g.moveTo(163, 93); g.lineTo(163, 174); g.lineTo(170, 181); g.lineTo(182, 183); g.lineTo(197, 177); g.lineTo(197, 108); g.lineTo(182, 114); g.closePath(); g.fill();
    path(g, [163, 92, 163, 174], LINE);
    g.beginPath(); g.moveTo(163, 174); g.quadraticCurveTo(164, 181, 172, 182); g.lineTo(182, 183); g.stroke();
    path(g, [182, 114, 197, 108, 197, 177, 182, 183, 182, 114], LINE);
    path(g, [163, 141, 181, 148], LINE, 1.2);
    g.strokeStyle = C.ochre; g.lineWidth = 1.3;
    g.beginPath(); g.ellipse(172.5, 161, 1.9, 3.2, 0.2, 0, Math.PI * 2); g.stroke();

    // T call-out on the handset
    path(g, [130, 137, 130, 147, 144, 160, 160, 160], '#7F8A94', 1.3);
    g.fillStyle = LINE; g.beginPath(); g.moveTo(163, 160); g.lineTo(158, 157); g.lineTo(158, 163); g.closePath(); g.fill();
    badge(g, 123, 125, C.blue, 'T');

    // coiled cord, it bounces with the signal
    const sway = (s.level - 0.5) * 2;
    g.strokeStyle = C.red; g.lineWidth = 1.6; g.beginPath(); g.moveTo(170, 182);
    for (let i = 0; i <= 60; i++) {
      const u = i / 60; const a = u * Math.PI * 2 * 5;
      const cx = 170.5 + sway * u * 1.5; const cy = 186 + u * 19;
      g.lineTo(cx + Math.sin(a) * 4.6, cy - Math.cos(a) * 2.2 + 2.2);
    }
    g.stroke();
    curve(g, [172 + sway * 1.5, 207, 165, 210, 154, 212, 149, 215, 151, 219, 158, 218.5, 166, 214, 171 + sway, 209], C.red, 1.6);
  },
};
