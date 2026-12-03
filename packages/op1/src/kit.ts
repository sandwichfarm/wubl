/**
 * Drawing kit for the OP-1 style screens. Every screen draws into a
 * 480 x 240 logical canvas (the caller scales for DPR and size).
 * Pure canvas 2D: no DOM access, no allocation-heavy work per frame.
 */
export const W = 480;
export const H = 240;

export const C = {
  bg: '#000000',
  blue: '#2E5A94', // encoder 1 (Q)
  blueHi: '#4C7DC0', // bright blue line art
  ochre: '#A3804F', // encoder 2 (W)
  gray: '#BDBDBD', // encoder 3 (E)
  grayDim: '#6E6E6E',
  red: '#F0402A', // encoder 4 (R)
  white: '#E8E8E8',
  dim: '#1E2430', // grid lines, panels
  panel: '#0F1622',
} as const;

/** The four encoder colours in Q W E R order. */
export const ENC = [C.blue, C.ochre, C.gray, C.red] as const;

export const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';

/** What a screen is given each frame. v = the four T1 encoders, 0..1. */
export interface ScreenState {
  /** Q W E R normalised 0..1 (blue, ochre, gray, red). */
  v: readonly [number, number, number, number];
  /** Shift-page values (dsynth/dbox osc 2). Same order. */
  s?: readonly [number, number, number, number];
  shift?: boolean;
  /** Display values for the numbers on screen (already formatted), Q W E R. */
  text?: readonly [string, string, string, string];
  /** Seconds since start, for animation. */
  t: number;
  /** Recent audio level 0..1 (meters, wiggles). */
  level: number;
  /** Notes held right now (MIDI), for keyboards. */
  notes?: readonly number[];
  /** Index of the encoder last touched (0..3) or -1; for value pop-ups. */
  touched?: number;
  /** A second level 0..1 (the vocoder's sidechain input). */
  aux?: number;
  /** Per-band levels 0..1, low to high (the vocoder's analysis). */
  bands?: ArrayLike<number>;
}

export interface Screen {
  id: string;
  title: string;
  kind: 'synth' | 'drum' | 'fx';
  /** Encoder labels Q W E R as the OP-1 guide names them. */
  labels: readonly [string, string, string, string];
  draw(g: CanvasRenderingContext2D, s: ScreenState): void;
}

export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** 0..1 → integer 0..99 as OP-1 shows most values. */
export const pct = (v: number): string => String(Math.round(clamp01(v) * 99));
export const two = (v: number): string => String(Math.round(clamp01(v) * 99)).padStart(2, '0');

export function clear(g: CanvasRenderingContext2D): void {
  g.fillStyle = C.bg; g.fillRect(0, 0, W, H);
  g.lineCap = 'round'; g.lineJoin = 'round';
}

/** Thin caps label (FREQ, FEEDBACK...). */
export function label(g: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, size = 13, align: CanvasTextAlign = 'left'): void {
  g.fillStyle = color; g.font = `400 ${size}px ${FONT}`; g.textAlign = align; g.textBaseline = 'alphabetic';
  g.fillText(text.toUpperCase(), x, y);
}

/** Big thin outline-style number (the 48s). Drawn as stroked text for the hairline look. */
export function big(g: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, size = 46, align: CanvasTextAlign = 'left'): void {
  g.font = `100 ${size}px ${FONT}`; g.textAlign = align; g.textBaseline = 'alphabetic';
  g.fillStyle = color; g.fillText(text, x, y);
}

/** Speedometer-style tick arc with a needle (FREQ / TONE gauges). */
export function gauge(g: CanvasRenderingContext2D, x: number, y: number, r: number, v: number, color: string): void {
  const a0 = Math.PI * 1.1; const a1 = Math.PI * 1.9; const n = 9;
  g.strokeStyle = C.white; g.lineWidth = 1.5;
  for (let i = 0; i < n; i++) {
    const a = lerp(a0, a1, i / (n - 1));
    g.beginPath(); g.moveTo(x + Math.cos(a) * r * 0.78, y + Math.sin(a) * r * 0.78);
    g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); g.stroke();
  }
  const a = lerp(a0, a1, clamp01(v));
  g.strokeStyle = color; g.lineWidth = 2;
  g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * r * 0.95, y + Math.sin(a) * r * 0.95); g.stroke();
  g.fillStyle = color; g.beginPath(); g.arc(x, y, 3, 0, Math.PI * 2); g.fill();
}

/** Vertical stack of short bars; the lower `v` share are red (MIX / LEVEL). */
export function levelBar(g: CanvasRenderingContext2D, x: number, y: number, v: number, n = 12, w = 14, gap = 5): void {
  const lit = Math.round(clamp01(v) * n);
  for (let i = 0; i < n; i++) {
    const yy = y + (n - 1 - i) * gap;
    g.strokeStyle = i < lit ? C.red : C.white; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(x, yy); g.lineTo(x + w, yy); g.stroke();
  }
}

/** Rounded rect path. */
export function rrect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

/**
 * The side "pop-up" of digital / dr wave / fm: a light-gray hardware panel with
 * the touched parameter's name on a coloured plate, its value in a black LCD,
 * and a 3-D encoder cap in that colour.
 */
export function popup(g: CanvasRenderingContext2D, x: number, y: number, name: string, value: string, color: string): void {
  const w = 70; const h = 200;
  rrect(g, x, y, w, h, 6); g.fillStyle = '#D9D9D2'; g.fill();
  rrect(g, x + 6, y + 6, w - 12, 58, 3); g.fillStyle = color; g.fill();
  g.fillStyle = C.white; g.font = `400 13px ${FONT}`; g.textAlign = 'center';
  const words = name.toUpperCase().split(' ');
  words.forEach((wd, i) => g.fillText(wd, x + w / 2, y + 35 + (i - (words.length - 1) / 2) * 16));
  rrect(g, x + 6, y + 72, w - 12, 42, 3); g.fillStyle = '#000'; g.fill();
  big(g, value, x + w / 2, y + 107, C.white, 36, 'center');
  // encoder cap
  const cx = x + w / 2; const cy = y + 150;
  g.fillStyle = '#B8B8B2'; g.fillRect(cx - 18, cy, 36, 32);
  g.beginPath(); g.ellipse(cx, cy + 32, 18, 7, 0, 0, Math.PI); g.fill();
  g.fillStyle = '#9E9E98'; g.beginPath(); g.ellipse(cx, cy, 18, 7, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = color; g.beginPath(); g.ellipse(cx, cy - 6, 13, 6, 0, 0, Math.PI * 2); g.fill();
  g.fillRect(cx - 13, cy - 14, 26, 8);
  g.beginPath(); g.ellipse(cx, cy - 14, 13, 6, 0, 0, Math.PI * 2); g.fillStyle = color; g.fill();
  g.globalAlpha = 0.35; g.fillStyle = '#fff'; g.beginPath(); g.ellipse(cx - 3, cy - 16, 6, 2.5, 0, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1;
}

/** Isometric projection: x to the right-down, y to the left-down, z up. */
export function iso(ox: number, oy: number, x: number, y: number, z: number, k = 1): [number, number] {
  return [ox + (x - y) * 0.866 * k, oy + (x + y) * 0.5 * k - z * k];
}

/** Stroke a polyline from flat [x0,y0,x1,y1,...]. */
export function poly(g: CanvasRenderingContext2D, pts: readonly number[], color: string, width = 1.5, close = false): void {
  g.strokeStyle = color; g.lineWidth = width; g.beginPath();
  for (let i = 0; i < pts.length; i += 2) (i ? g.lineTo(pts[i]!, pts[i + 1]!) : g.moveTo(pts[i]!, pts[i + 1]!));
  if (close) g.closePath();
  g.stroke();
}

/** Deterministic pseudo-random 0..1 from an integer (for noise art). */
export function hash01(n: number): number {
  let x = (n | 0) * 374761393; x = (x ^ (x >>> 13)) * 1274126177; x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}
