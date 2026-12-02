/**
 * The dsynth / dbox control panel (shared). Left: three columns of two rows
 * (XFADE / FREQ knob, OSC 1 / OSC 2 wave slider, ENV / ENV 2 knob with a
 * decay meter); right: the MODE dial (cross modulation 0..7) that turns into
 * the FILTER knob while shift is held. dsynth tops the right column with a
 * mini scope and filter strip; dbox puts a mini keyboard under the dial.
 */
import { FONT, clamp01, lerp, pct, rrect, type ScreenState } from '../kit.ts';

/** Shades sampled from the OP-1 guide renders (not in kit's palette). */
export const D = {
  hdrBlue: '#3B648C',
  navy: '#284261',
  ink: '#0C1A24',
  ochre: '#8A663C',
  cream: '#CCCFC2',
  brown: '#3E3932',
  brownInk: '#1F1B17',
  slate: '#5A6670',
  dark: '#27201B',
  red: '#EF3C22',
  redDim: '#B8321C',
  panel: '#1A232A',
  dimGray: '#373D42',
  tick: '#252D35',
  text: '#A1A3A4',
  waveDim: '#514A40',
  scope: '#2E7D7D',
  keys: '#A1A3A4',
  keyBlue: '#396087',
} as const;

const TAU = Math.PI * 2;
const rad = (deg: number): number => (deg * Math.PI) / 180;
/** OP-1 type draws "1" as a plain bar; "I" in Helvetica is the closest. */
const op = (s: string): string => s.replace(/1/g, 'I');

function txt(g: CanvasRenderingContext2D, s: string, x: number, y: number, color: string, size: number, align: CanvasTextAlign = 'center', weight = 400): void {
  g.fillStyle = color; g.font = `${weight} ${size}px ${FONT}`; g.textAlign = align; g.textBaseline = 'alphabetic';
  g.fillText(op(s), x, y);
}

function dot(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  g.fillStyle = color; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
}

function line(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, color: string, w: number): void {
  g.strokeStyle = color; g.lineWidth = w; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
}

/** Knob angle (canvas radians): 0 → bottom-left, 0.5 → straight up, 1 → bottom-right. */
const knobA = (v: number): number => rad(135 + clamp01(v) * 270);

/** A header plate (XFADE, OSC 1, ENV ...). */
function plate(g: CanvasRenderingContext2D, x: number, y: number, w: number, text: string, bg: string, ink: string): void {
  rrect(g, x, y, w, 14, 2); g.fillStyle = bg; g.fill();
  txt(g, text, x + w / 2, y + 12, ink, 13.5);
}

/** Round knob: filled disc, centre cap, pointer. */
function knob(g: CanvasRenderingContext2D, x: number, y: number, v: number, fill: string, cap: string, capR: number, ptr: string): void {
  dot(g, x, y, 16.5, fill);
  const a = knobA(v);
  line(g, x, y, x + Math.cos(a) * 13.5, y + Math.sin(a) * 13.5, ptr, 2.2);
  dot(g, x, y, capR, cap);
}

/** Wave glyphs (saw "7", square, sine) at x, centred on y. */
function waveGlyph(g: CanvasRenderingContext2D, kind: number, x: number, y: number, color: string): void {
  g.strokeStyle = color; g.lineWidth = 1.3; g.beginPath();
  if (kind === 0) { g.moveTo(x - 4, y - 4); g.lineTo(x + 4, y - 4); g.lineTo(x - 1, y + 5); }
  else if (kind === 1) { g.moveTo(x - 5, y + 3); g.lineTo(x - 2.5, y + 3); g.lineTo(x - 2.5, y - 3); g.lineTo(x + 2.5, y - 3); g.lineTo(x + 2.5, y + 3); g.lineTo(x + 5, y + 3); }
  else for (let i = 0; i <= 12; i++) { const u = i / 12; const px = x - 5 + u * 10; const py = y - Math.sin(u * TAU) * 2.6; (i ? g.lineTo(px, py) : g.moveTo(px, py)); }
  g.stroke();
}

/** One row of the left panel. row 0 = osc 1 page, row 1 = osc 2 page. */
function row(g: CanvasRenderingContext2D, rowI: 0 | 1, vals: readonly [number, number, number], active: boolean, readout: string): void {
  const dy = rowI * 106;
  const y0 = 19 + dy;
  // headers
  rrect(g, 22, y0, 14, 14, 2); g.fillStyle = D.hdrBlue; g.fill();
  txt(g, rowI ? '2' : '1', 29, y0 + 12, D.ink, 13.5);
  plate(g, 38, y0, 65, rowI ? 'FREQ' : 'XFADE', D.hdrBlue, D.ink);
  plate(g, 110, y0, 70, rowI ? 'OSC 2' : 'OSC 1', active ? D.ochre : D.brown, active ? D.cream : D.brownInk);
  plate(g, 187, y0, 81, 'ENV', active ? D.cream : D.slate, '#0A0A0A');

  // column 1: XFADE knob (row 0) / FREQ knob (row 1)
  const kx = 63; const ky = 79 + dy;
  if (rowI === 0) {
    txt(g, readout, kx, 47, D.text, 8, 'center', 600);
    dot(g, kx, 55, 1.7, D.text);
    dot(g, 42, 93, 1.9, D.dimGray); dot(g, 85, 93, 1.9, D.red);
    if (active) knob(g, kx, ky, vals[0], D.navy, D.cream, 4.5, D.cream);
    else knob(g, kx, ky, vals[0], D.ink, D.slate, 4.5, D.slate);
    // ENVELOPE 1 · 2
    rrect(g, 22, 104, 14, 14, 2); g.fillStyle = D.hdrBlue; g.fill(); txt(g, '1', 29, 116, D.ink, 13.5);
    rrect(g, 89, 104, 14, 14, 2); g.fillStyle = D.hdrBlue; g.fill(); txt(g, '2', 96, 116, D.ink, 13.5);
    txt(g, 'ENVELOPE', kx, 114, D.text, 7, 'center', 600);
  } else {
    // FREQ tick ring with 1/8 · 1/2 · 1/1 marks
    for (let i = 0; i <= 16; i++) {
      const u = i / 16; const a = knobA(u); const major = i === 0 || i === 8 || i === 16;
      const r0 = major ? 20 : 21; const r1 = major ? 27 : 25;
      line(g, kx + Math.cos(a) * r0, ky + Math.sin(a) * r0, kx + Math.cos(a) * r1, ky + Math.sin(a) * r1, major ? D.text : D.dimGray, major ? 1.4 : 1.1);
    }
    txt(g, '1/2', kx, 153, D.text, 8, 'center', 600);
    txt(g, '1/8', 35, 220, D.text, 8, 'center', 600);
    txt(g, '1/1', 91, 220, D.text, 8, 'center', 600);
    if (active) knob(g, kx, ky, vals[0], D.navy, D.cream, 4.5, D.cream);
    else knob(g, kx, ky, vals[0], D.slate, '#070707', 4.5, '#070707');
  }

  // column 2: wave slider (saw / square / sine)
  const w = clamp01(vals[1]); const sel = Math.round(w * 2);
  const gy = [44 + dy, 75 + dy, 106 + dy] as const;
  for (let k = 0; k < 3; k++) waveGlyph(g, k, 122, gy[k]!, k === sel ? D.ochre : D.waveDim);
  for (let i = 0; i < 13; i++) {
    const ty = 44 + dy + i * 5.25;
    line(g, 142, ty, 151, ty, D.tick, 1.2); line(g, 159, ty, 168, ty, D.tick, 1.2);
  }
  line(g, 155, 42 + dy, 155, 110 + dy, D.dimGray, 1.5);
  const cy = lerp(44, 106, w) + dy;
  rrect(g, 140, cy - 7, 30, 14, 2.5); g.fillStyle = active ? D.ochre : D.brown; g.fill();
  g.save(); rrect(g, 140, cy - 7, 30, 14, 2.5); g.clip();
  g.fillStyle = active ? '#6B4F2E' : '#2E2A25'; g.fillRect(140, cy + 3, 30, 4);
  g.restore();
  line(g, 141, cy, 169, cy, active ? D.cream : '#51575B', 1.6);

  // column 3: envelope meter + knob
  const e = clamp01(vals[2]); const lit = Math.min(8, Math.round(e * 12));
  for (let i = 0; i < 8; i++) {
    const sy = 85 + dy - i * 6.15;
    g.fillStyle = i < lit ? D.red : D.dark; g.fillRect(191, sy, 10, 4.3);
  }
  txt(g, 'LONG DECAY', 231, 47 + dy, D.text, 7, 'center', 600);
  dot(g, 229, 55 + dy, 1.8, D.text);
  dot(g, 207, 93 + dy, 1.9, D.dimGray); dot(g, 251, 93 + dy, 1.9, rowI ? D.text : D.dimGray);
  if (active) knob(g, 229, 79 + dy, e, D.cream, '#070707', 5, '#070707');
  else knob(g, 229, 79 + dy, e, D.slate, '#070707', 5, '#070707');
  txt(g, 'SHORT', 204, 114 + dy, D.text, 7, 'center', 600);
  txt(g, 'ATTACK', 252, 114 + dy, D.text, 7, 'center', 600);
}

/** Mode number positions around the dial: angle (deg) per mode 0..7. */
const MODE_A = [90, 150, 191, 225, 270, 315, 349, 30] as const;

/** The MODE dial (cross modulation 0..7); while shift is held it shows the FILTER knob. */
function dial(g: CanvasRenderingContext2D, x: number, y: number, mode: number, filter: number, shift: boolean, boxed: boolean): void {
  // tick ring: 30 ticks from 140° to 400°, brighter where a mode sits, a dotted tail near 0
  for (let i = 0; i <= 30; i++) {
    const deg = 140 + i * (260 / 30); const a = rad(deg);
    const near = MODE_A.some((m, k) => k > 0 && Math.abs(((deg - m + 540) % 360) - 180) < 4.5);
    const r0 = 43; const r1 = near ? 53 : 50;
    line(g, x + Math.cos(a) * r0, y + Math.sin(a) * r0, x + Math.cos(a) * r1, y + Math.sin(a) * r1, near ? D.text : D.dimGray, near ? 1.4 : 1.2);
  }
  for (let i = 0; i < 4; i++) { const a = rad(100 + i * 10); dot(g, x + Math.cos(a) * 48, y + Math.sin(a) * 48, 0.9, D.text); }
  // numbers
  for (let k = 0; k < 8; k++) {
    const a = rad(MODE_A[k]!);
    if (k === 0) { txt(g, '0', x + Math.cos(a) * 50, y + Math.sin(a) * 50 + 5, D.text, 14); continue; }
    const nx = x + Math.cos(a) * 72; const ny = y + Math.sin(a) * 72;
    const on = k === mode;
    rrect(g, nx - 9, ny - 8.5, 18, 17, 2);
    if (on) { g.fillStyle = D.red; g.fill(); }
    else if (boxed) { g.strokeStyle = D.redDim; g.lineWidth = 1.3; g.stroke(); }
    else { g.fillStyle = D.dark; g.fill(); }
    txt(g, String(k), nx, ny + 5.5, on ? D.dark : D.red, 14);
  }
  const ma = rad(MODE_A[mode]!);
  if (!shift) {
    dot(g, x, y, 38, D.red);
    dot(g, x, y, 15, D.dark);
    line(g, x + Math.cos(ma) * 15, y + Math.sin(ma) * 15, x + Math.cos(ma) * 38, y + Math.sin(ma) * 38, D.cream, 1.8);
  } else {
    dot(g, x, y, 38, D.dark);
    dot(g, x, y, 15, D.red);
    const fa = knobA(filter);
    line(g, x, y, x + Math.cos(fa) * 13, y + Math.sin(fa) * 13, D.cream, 1.8);
  }
}

/** dsynth's scope + filter strip above the dial. */
function scope(g: CanvasRenderingContext2D, s: ScreenState, cross: number, filter: number): void {
  rrect(g, 273, 16, 138, 48, 4); g.fillStyle = D.panel; g.fill();
  rrect(g, 413, 16, 48, 48, 4); g.fill();
  g.strokeStyle = D.red; g.lineWidth = 1.5; g.beginPath(); g.arc(291, 31, 4.3, 0, TAU); g.stroke();
  g.strokeStyle = D.cream; g.beginPath(); g.arc(291, 51, 4.3, 0, TAU); g.stroke();
  const sx = 311; const sy = 19; const sw = 97; const sh = 44;
  g.fillStyle = '#040503'; g.fillRect(sx, sy, sw, sh);
  g.strokeStyle = D.ink; g.lineWidth = 1; g.beginPath();
  for (let gx = sx + 8; gx < sx + sw; gx += 9.7) { g.moveTo(gx, sy); g.lineTo(gx, sy + sh); }
  for (let gy = sy + 4; gy < sy + sh; gy += 9.7) { g.moveTo(sx, gy); g.lineTo(sx + sw, gy); }
  g.stroke();
  // live wave: sine with a cross-mod overtone, drifting with time, swelling with level
  const amp = 5 + s.level * 2.5; const ph = s.t * 2.2;
  g.strokeStyle = D.scope; g.lineWidth = 1.5; g.beginPath();
  for (let i = 0; i <= 96; i++) {
    const u = i / 96; const a = u * TAU * 3.5 + ph;
    const yv = Math.sin(a) + cross * 0.35 * Math.sin(a * 3 + ph * 0.5);
    const px = sx + u * sw; const py = 40 - yv * amp;
    (i ? g.lineTo(px, py) : g.moveTo(px, py));
  }
  g.stroke();
  line(g, sx, 40, sx + sw, 40, D.cream, 1);
  line(g, 359, sy, 359, sy + sh, D.cream, 1);
  const fx = lerp(420, 454, clamp01(filter));
  line(g, fx, 23, fx, 58, D.cream, 1.6);
}

/** Mini keyboard (dbox): two octaves from C2 (MIDI 36); held notes light blue. */
function keyboard(g: CanvasRenderingContext2D, notes: readonly number[] | undefined): void {
  const x = 287; const y = 177; const w = 166; const h = 36; const n = 14; const kw = w / n;
  rrect(g, x, y, w, h, 4); g.fillStyle = '#3B3B38'; g.fill();
  const held = new Set((notes ?? []).map((m) => (((m - 36) % 24) + 24) % 24));
  const whiteSemis = [0, 2, 4, 5, 7, 9, 11] as const;
  g.save(); rrect(g, x, y, w, h, 4); g.clip();
  for (let i = 0; i < n; i++) {
    const semi = Math.floor(i / 7) * 12 + whiteSemis[i % 7]!;
    g.fillStyle = held.has(semi) ? D.keyBlue : D.keys;
    g.fillRect(x + i * kw + 0.6, y, kw - 1.2, h);
  }
  for (let i = 0; i < n - 1; i++) {
    const deg = i % 7; if (deg === 2 || deg === 6) continue;
    const semi = Math.floor(i / 7) * 12 + whiteSemis[deg]! + 1;
    g.fillStyle = held.has(semi) ? D.keyBlue : '#0A0A0A';
    g.fillRect(x + (i + 1) * kw - 3.2, y, 6.4, h * 0.58);
  }
  g.restore();
}

/** Draw the whole dsynth / dbox panel. */
export function drawDPanel(g: CanvasRenderingContext2D, s: ScreenState, variant: 'dsynth' | 'dbox'): void {
  const [q, w, e, r] = s.v;
  const s2 = s.s ?? [0.5, 0.5, 0.5, 0.5];
  const shift = !!s.shift;
  const readout = (shift ? undefined : s.text?.[0]) ?? pct(q);
  row(g, 0, [q, w, e], !shift, readout);
  row(g, 1, [s2[0], s2[1], s2[2]], shift, readout);
  const mode = Math.round(clamp01(r) * 7);
  const filter = s2[3];
  const top = variant === 'dsynth' ? 85 : 30;
  txt(g, 'MODE', 280, top, shift ? D.slate : D.cream, 15.5, 'left');
  txt(g, 'FILTER', 456, top, shift ? D.cream : D.slate, 15.5, 'right');
  if (variant === 'dsynth') {
    scope(g, s, r, filter);
    dial(g, 368, 160, mode, filter, shift, true);
  } else {
    dial(g, 369, 104, mode, filter, shift, false);
    keyboard(g, s.notes);
  }
}
