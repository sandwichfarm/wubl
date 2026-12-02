import { C, FONT, clamp01, hash01, lerp, rrect, type Screen, clear } from '../kit.ts';

/** Shades sampled from the OP-1 guide render. */
const SLATE = '#5A6670';
const NAVY = '#284261';
const NAVY_LINE = '#2F5079';
const CREAM = '#CCCFC2';
const WIRE = '#A3A199';
const PURPLE = '#512B45';
const GROUND = '#3E3932';
const GROUND_TXT = '#4A453C';
const FRAME = '#1A232A';
const TICK = '#A1A3A4';

const rad = (deg: number): number => (deg * Math.PI) / 180;

function text(g: CanvasRenderingContext2D, s: string, x: number, y: number, color: string, size: number, align: CanvasTextAlign = 'center'): void {
  g.fillStyle = color; g.font = `400 ${size}px ${FONT}`; g.textAlign = align; g.textBaseline = 'alphabetic';
  g.fillText(s, x, y);
}

function dot(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  g.fillStyle = color; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
}

/**
 * The flat "key" knob: a disc with a hole, a long handle and, opposite it, a
 * notch with a cream arrow. The notch is the pointer: v 0 bottom-left, 0.5 up, 1 bottom-right.
 */
function keyKnob(g: CanvasRenderingContext2D, x: number, y: number, v: number, color: string): void {
  const a = rad(135 + clamp01(v) * 270); const h = a + Math.PI;
  g.save(); g.translate(x, y);
  g.fillStyle = color;
  g.save(); g.rotate(h); rrect(g, 0, -7.5, 41, 15, 2); g.fill(); g.restore();
  g.save(); g.rotate(a); rrect(g, 12, -6.5, 15.5, 13, 1.5); g.fill(); g.restore();
  dot(g, 0, 0, 23, color);
  g.save(); g.rotate(a);
  g.fillStyle = CREAM; g.beginPath(); g.moveTo(24.5, 0); g.lineTo(19, -3.4); g.lineTo(19, 3.4); g.closePath(); g.fill();
  g.restore();
  dot(g, 0, 0, 6.6, '#000');
  g.restore();
}

/** voltage: a noisy wire between the poles, AMPERE and VOLT knobs and a panel voltmeter. */
export const screen: Screen = {
  id: 'voltage', title: 'voltage', kind: 'synth',
  labels: ['modulation', 'ground noise', 'phase filter', 'detune'],
  draw(g, s) {
    clear(g);
    const q = clamp01(s.v[0]); const w = clamp01(s.v[1]); const e = clamp01(s.v[2]); const r = clamp01(s.v[3]);

    // ---- the wire: ground noise rides in the middle, a purple shadow behind it ----
    const y0 = 50; const nx0 = 170; const nx1 = 312; const amp = lerp(0.5, 22, w) * (0.85 + 0.15 * s.level);
    const frame = Math.floor(s.t * 24);
    const noise = (color: string, k: number, seed: number, lw: number): void => {
      g.strokeStyle = color; g.lineWidth = lw; g.beginPath(); g.moveTo(112, y0);
      let i = 0;
      for (let x = nx0; x <= nx1; x += 2.3, i++) {
        const u = (x - nx0) / (nx1 - nx0);
        const env = Math.pow(Math.sin(Math.PI * u), 1.5) * (0.7 + 0.3 * hash01(Math.floor(u * 9) + seed));
        const sgn = i % 2 ? 1 : -1;
        g.lineTo(x, y0 + sgn * env * amp * k * (0.35 + 0.65 * hash01(i * 31 + seed + frame * 7)));
      }
      g.lineTo(368, y0); g.stroke();
    };
    noise(PURPLE, 1.35, 17, 1.4);
    noise(CREAM, 1, 3, 1.5);
    g.strokeStyle = WIRE; g.lineWidth = 1.5; g.beginPath(); g.moveTo(112, y0); g.lineTo(nx0, y0); g.moveTo(nx1, y0); g.lineTo(368, y0); g.stroke();
    dot(g, 101, y0, 11.5, C.red);
    dot(g, 379, y0, 11.5, SLATE);
    g.strokeStyle = '#000'; g.lineWidth = 2.4; g.lineCap = 'butt'; g.beginPath();
    g.moveTo(94, y0); g.lineTo(108, y0); g.moveTo(101, y0 - 7); g.lineTo(101, y0 + 7);
    g.moveTo(372, y0); g.lineTo(386, y0); g.stroke(); g.lineCap = 'round';
    // ground lead
    g.strokeStyle = GROUND; g.lineWidth = 1.5; g.beginPath();
    g.moveTo(379, 62); g.lineTo(379, 96); g.lineTo(303, 96); g.moveTo(303, 91); g.lineTo(303, 101); g.stroke();
    text(g, 'GROUND NOISE', 298, 102, GROUND_TXT, 14.5, 'right');

    // ---- knobs ----
    text(g, 'AMPERE', 118, 126, SLATE, 14.5);
    keyKnob(g, 118, 169, q, NAVY);
    text(g, 'VOLT', 369, 127, SLATE, 14.5);
    keyKnob(g, 369, 168, r, C.red);

    // ---- voltmeter: red needle = phase filter, blue needle swings with the signal ----
    rrect(g, 193, 121, 98, 102, 5); g.strokeStyle = FRAME; g.lineWidth = 4; g.stroke();
    text(g, 'V', 205, 144, CREAM, 13, 'left');
    const px = 273; const py = 205;
    for (let i = 0; i <= 12; i++) {
      const a = rad(lerp(198, 270, i / 12)); const last = i === 12;
      const r0 = last ? 58 : 60; const r1 = last ? 69 : 66;
      g.strokeStyle = TICK; g.lineWidth = 1.3; g.beginPath();
      g.moveTo(px + Math.cos(a) * r0, py + Math.sin(a) * r0); g.lineTo(px + Math.cos(a) * r1, py + Math.sin(a) * r1); g.stroke();
    }
    const nums = [['I2', 199], ['48', 212], ['II6', 227], ['230', 247], ['380', 270]] as const;
    for (const [t, deg] of nums) text(g, t, px + Math.cos(rad(deg)) * 49, py + Math.sin(rad(deg)) * 49 + 3, TICK, 8);
    const ab = rad(lerp(198, 270, clamp01(0.25 + 0.55 * s.level)));
    const ar = rad(lerp(198, 270, e));
    g.lineWidth = 1.8;
    g.strokeStyle = NAVY_LINE; g.beginPath(); g.moveTo(px, py); g.lineTo(px + Math.cos(ab) * 73, py + Math.sin(ab) * 73); g.stroke();
    g.strokeStyle = C.red; g.beginPath(); g.moveTo(px, py); g.lineTo(px + Math.cos(ar) * 55, py + Math.sin(ar) * 55); g.stroke();
    dot(g, px, py, 3.6, C.red);
  },
};
