import { live } from '../device.ts';
import { LFO_NODES } from '../params.ts';
import { bend, curveK, Filter } from '../parts.ts';
import { FRAMES, fft, table } from '../tables.ts';
import { C, el, type Ui } from './kit.ts';

/** Canvas views: wavetable, filter response, envelope and LFO editors, keyboard. */

function canvas(w: number, h: number): { c: HTMLCanvasElement; g: CanvasRenderingContext2D } {
  const c = el('canvas'); const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
  c.width = w * dpr; c.height = h * dpr; c.style.width = `${w}px`; c.style.height = `${h}px`; c.style.display = 'block';
  const g = c.getContext('2d')!; g.scale(dpr, dpr);
  return { c, g };
}
/** Pointer position in canvas pixels, whatever the studio's scale. */
function at(c: HTMLCanvasElement, e: PointerEvent): { x: number; y: number } {
  const r = c.getBoundingClientRect(); const w = parseFloat(c.style.width); const h = parseFloat(c.style.height);
  return { x: ((e.clientX - r.left) / r.width) * w, y: ((e.clientY - r.top) / r.height) * h };
}

/** Phase warps, as the engine applies them, for drawing the lit frame. */
function warpDraw(mode: number, p: number, a: number): number {
  const frac = (x: number) => x - Math.floor(x);
  switch (mode) {
    case 1: case 2: return frac(p * (1 + a * 7));
    case 3: return Math.pow(p, 1 + a * 3);
    case 4: return 1 - Math.pow(1 - p, 1 + a * 3);
    case 5: return p < 0.5 ? 0.5 * Math.pow(2 * p, 1 + a * 3) : 1 - 0.5 * Math.pow(2 - 2 * p, 1 + a * 3);
    case 6: { const w = 1 - a * 0.97; return p < w ? p / w : 0; }
    case 7: case 8: case 9: { const s = mode === 7 ? a : mode === 8 ? -a : a * 2 - 1; const k = 0.5 + 0.49 * s; return p < k ? (p * 0.5) / k : 0.5 + ((p - k) * 0.5) / (1 - k); }
    case 11: { const m = p < 0.5 ? 2 * p : 2 - 2 * p; return p + (m - p) * a; }
    default: return p;
  }
}

/** The 3D wavetable: every 4th frame stacked into depth, the playing frame lit with its warp. */
export function wavetableView(ui: Ui, x: 'a' | 'b', w = 268, h = 112): HTMLCanvasElement {
  const { c, g } = canvas(w, h);
  const DX = 54; const DY = 34; const N = 120;
  let key = ''; let liveKey = '';
  const draw = (): void => {
    const tid = Math.round(ui.get(`${x}table`)); const on = ui.get(`${x}on`) >= 0.5;
    const posParam = ui.get(`${x}pos`) / 100;
    const pos = live.voices > 0 ? (x === 'a' ? live.apos : live.bpos) : posParam;
    const warp = Math.round(ui.get(`${x}warp`)); const wa = ui.get(`${x}wamt`) / 100;
    const k = `${tid}|${on}|${pos.toFixed(3)}|${warp}|${wa}`;
    if (k === key) return; key = k;
    const t = table(tid);
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#060608'; g.fillRect(0, 0, w, h);
    const bw = w - DX - 10; const base = h - 14; const amp = (h - DY - 20) * 0.5;
    const sample = (cy: Float32Array, p: number): number => { const n = cy.length - 1; const xx = p * n; const i = xx | 0; return cy[i]! + (cy[Math.min(n, i + 1)]! - cy[i]!) * (xx - i); };
    for (let f = FRAMES - 1; f >= 0; f -= 3) {
      const d = f / (FRAMES - 1); const ox = 6 + d * DX; const oy = base - amp - d * DY;
      const cy = t.cycle(f, 3);
      g.beginPath();
      for (let i = 0; i <= N; i++) { const p = i / N; const yy = oy - sample(cy, p) * amp * 0.9; if (i) g.lineTo(ox + p * bw, yy); else g.moveTo(ox + p * bw, yy); }
      g.strokeStyle = on ? `rgba(180,108,255,${0.12 + 0.18 * (1 - Math.abs(d - pos) * 3)})` : 'rgba(120,120,130,.18)'; g.lineWidth = 1; g.stroke();
    }
    // The lit frame.
    const fp = pos * (FRAMES - 1); const f0 = Math.floor(fp); const f1 = Math.min(FRAMES - 1, f0 + 1); const ff = fp - f0;
    const c0 = t.cycle(f0, 3); const c1 = t.cycle(f1, 3);
    const ox = 6 + pos * DX; const oy = base - amp - pos * DY;
    g.beginPath();
    for (let i = 0; i <= N * 2; i++) {
      const p = i / (N * 2); let rp = warpDraw(warp, p, wa);
      if (rp >= 1) rp = 0.99999;
      let s = sample(c0, rp) + (sample(c1, rp) - sample(c0, rp)) * ff;
      if (warp === 2) s *= 0.5 - 0.5 * Math.cos(2 * Math.PI * p);
      if (warp === 10 && p > 1 - wa) s = -s;
      if (warp === 12) { const st = Math.max(1, Math.pow(2, 8 * (1 - wa))); s = Math.round(s * st) / st; }
      const yy = oy - s * amp * 0.9;
      if (i) g.lineTo(ox + p * bw, yy); else g.moveTo(ox + p * bw, yy);
    }
    g.strokeStyle = on ? C.white : C.dim; g.lineWidth = 2; g.stroke();
    g.fillStyle = C.muted; g.font = '700 9px ui-monospace,Menlo,monospace';
    g.fillText(`FRAME ${Math.round(fp) + 1}/${FRAMES}`, w - 84, 12);
  };
  ui.frame.push(draw);
  ui.live.push(() => { const k = `${live.voices > 0}|${(x === 'a' ? live.apos : live.bpos).toFixed(3)}`; if (k !== liveKey) { liveKey = k; draw(); } });
  return c;
}

/** Filter response: the real filter's impulse response, through an FFT. */
export function filterView(ui: Ui, prefix: '' | 'xf', w = 232, h = 92): HTMLCanvasElement {
  const { c, g } = canvas(w, h);
  const N = 2048; const SR = 48000;
  const re = new Float64Array(N); const im = new Float64Array(N);
  let key = '';
  const ids = prefix ? { on: 'xfon', type: 'xftype', cut: 'xfcut', res: 'xfres' } : { on: 'fon', type: 'ftype', cut: 'fcut', res: 'fres' };
  const draw = (): void => {
    const type = Math.round(ui.get(ids.type)); const cut = ui.get(ids.cut); const res = ui.get(ids.res) / 100;
    const drive = prefix ? 0 : ui.get('fdrive') / 100; const vr = prefix ? 0 : ui.get('fvar') / 100; const on = ui.get(ids.on) >= 0.5;
    const shown = !prefix && live.voices > 0 ? live.cutoff : cut;
    // Modulated cutoffs redraw in semitone steps: an impulse response and an FFT per change, not per frame.
    const k = `${type}|${Math.round(12 * Math.log2(Math.max(20, shown)))}|${res}|${drive}|${vr}|${on}`;
    if (k === key) return; key = k;
    const f = new Filter(SR); f.set(type, shown, res, drive * 0.2, vr);
    for (let i = 0; i < N; i++) { f.process(i === 0 ? 0.02 : 0, 0); re[i] = f.out0 / 0.02; im[i] = 0; }
    // Comb, flange and phaser are wet+dry: their impulse response already includes the dry path.
    fft(re, im);
    g.clearRect(0, 0, w, h); g.fillStyle = '#060608'; g.fillRect(0, 0, w, h);
    const xOf = (hz: number) => (Math.log(hz / 20) / Math.log(1000)) * w;
    const yOf = (db: number) => 8 + ((18 - Math.max(-36, Math.min(18, db))) / 54) * (h - 16);
    g.strokeStyle = C.line; g.lineWidth = 1;
    for (const hz of [100, 1000, 10000]) { g.beginPath(); g.moveTo(xOf(hz), 0); g.lineTo(xOf(hz), h); g.stroke(); }
    g.beginPath(); g.moveTo(0, yOf(0)); g.lineTo(w, yOf(0)); g.stroke();
    g.beginPath();
    for (let px = 0; px <= w; px++) {
      const hz = 20 * Math.pow(1000, px / w); const bin = Math.min(N / 2 - 1, Math.max(1, Math.round((hz * N) / SR)));
      const db = 20 * Math.log10(Math.hypot(re[bin]!, im[bin]!) + 1e-9);
      if (px) g.lineTo(px, yOf(db)); else g.moveTo(px, yOf(db));
    }
    g.strokeStyle = on ? C.green : C.dim; g.lineWidth = 2; g.stroke();
    g.lineTo(w, h); g.lineTo(0, h); g.closePath(); g.fillStyle = on ? 'rgba(31,209,138,.08)' : 'rgba(90,90,102,.06)'; g.fill();
    g.fillStyle = on ? C.green : C.dim; g.beginPath(); g.arc(xOf(Math.max(20, Math.min(20000, shown))), yOf(0) , 4, 0, 2 * Math.PI); g.fill();
  };
  ui.frame.push(draw);
  if (!prefix) ui.live.push(draw);
  return c;
}

/** Times on a compressed scale, so a 1 ms attack and a 10 s release both fit. */
const tx = (ms: number): number => Math.sqrt(Math.max(0, ms) / 32000);
const fromTx = (u: number): number => Math.max(0, u) ** 2 * 32000;

/** ENV editor: drag the nodes for times and sustain; drag a segment's middle for its curve. */
export function envView(ui: Ui, getEnv: () => number, w = 360, h = 112): HTMLCanvasElement {
  const { c, g } = canvas(w, h);
  const L = 10; const R = w - 10; const T = 10; const Bt = h - 14; const SUS = 0.12;
  let key = '';
  /** While a node is dragged its zoom stays put, so the node follows the pointer. */
  let frozenK = 0;
  const geo = () => {
    const e = getEnv(); const id = (s: string) => `e${e}${s}`;
    const a = ui.get(id('a')); const hd = ui.get(id('h')); const d = ui.get(id('d')); const s = ui.get(id('s')) / 100; const r = ui.get(id('r'));
    // Zoom to fit, like Serum: the four times fill the width, but a short envelope isn't blown up past ~1.5 s.
    const total = tx(a) + tx(hd) + tx(d) + tx(r);
    const span = R - L; const k = frozenK || (span * (1 - SUS)) / Math.max(total, tx(1500));
    const xA = L + tx(a) * k; const xH = xA + tx(hd) * k; const xD = xH + tx(d) * k; const xS = xD + span * SUS; const xR = xS + tx(r) * k;
    const y = (v: number) => Bt - v * (Bt - T);
    return { e, id, a, hd, d, s, r, xA, xH, xD, xS, xR, y, k, ka: curveK(ui.get(id('ac'))), kd: curveK(ui.get(id('dc'))), kr: curveK(ui.get(id('rc'))) };
  };
  const seg = (x0: number, x1: number, y0: number, y1: number, k: number, decay: boolean) => {
    const n = 24; const den = Math.exp(k) - 1;
    for (let i = 1; i <= n; i++) { const t = i / n; const b = bend(t, k, den); g.lineTo(x0 + (x1 - x0) * t, decay ? y0 + (y1 - y0) * b : y0 + (y1 - y0) * b); }
  };
  const draw = (): void => {
    const q = geo();
    const k = `${q.e}|${q.a}|${q.hd}|${q.d}|${q.s}|${q.r}|${q.ka}|${q.kd}|${q.kr}|${live.env[q.e - 1]!.toFixed(2)}`;
    if (k === key) return; key = k;
    g.clearRect(0, 0, w, h); g.fillStyle = '#060608'; g.fillRect(0, 0, w, h);
    g.strokeStyle = C.line; g.beginPath(); g.moveTo(L, Bt); g.lineTo(R, Bt); g.stroke();
    g.beginPath(); g.moveTo(L, Bt);
    seg(L, q.xA, Bt, q.y(1), q.ka, false); g.lineTo(q.xH, q.y(1));
    seg(q.xH, q.xD, q.y(1), q.y(q.s), q.kd, true); g.lineTo(q.xS, q.y(q.s));
    seg(q.xS, q.xR, q.y(q.s), Bt, q.kr, true);
    g.strokeStyle = C.orange; g.lineWidth = 2; g.stroke();
    g.lineTo(q.xR, Bt); g.lineTo(L, Bt); g.fillStyle = 'rgba(255,107,26,.08)'; g.fill();
    const dot = (x: number, y: number, big = true) => { g.beginPath(); g.arc(x, y, big ? 4 : 3, 0, 2 * Math.PI); g.fillStyle = big ? C.white : C.orange; g.fill(); };
    dot(q.xA, q.y(1)); dot(q.xH, q.y(1)); dot(q.xD, q.y(q.s)); dot(q.xR, Bt);
    dot((L + q.xA) / 2, q.y(0.5), false); dot((q.xH + q.xD) / 2, q.y((1 + q.s) / 2), false); dot((q.xS + q.xR) / 2, q.y(q.s / 2), false);
    // Live level of the latest note.
    const lv = live.env[q.e - 1]!; if (live.voices > 0) { g.fillStyle = C.yellow; g.fillRect(L - 6, q.y(lv) - 1, 4, 3); }
    g.fillStyle = C.muted; g.font = '700 9px ui-monospace,Menlo,monospace';
    g.fillText(`A ${ui.fmt(q.id('a'))}  H ${ui.fmt(q.id('h'))}  D ${ui.fmt(q.id('d'))}  S ${Math.round(q.s * 100)}%  R ${ui.fmt(q.id('r'))}`, L, h - 3);
  };
  let drag: { kind: string; x0: number; y0: number; u0: number; v0: number } | null = null;
  c.style.touchAction = 'none'; c.style.cursor = 'crosshair';
  c.addEventListener('pointerdown', (e) => {
    const q = geo(); const p = at(c, e);
    const nodes: [string, number, number][] = [['a', q.xA, q.y(1)], ['h', q.xH, q.y(1)], ['d', q.xD, q.y(q.s)], ['r', q.xR, Bt],
      ['ac', (L + q.xA) / 2, q.y(0.5)], ['dc', (q.xH + q.xD) / 2, q.y((1 + q.s) / 2)], ['rc', (q.xS + q.xR) / 2, q.y(q.s / 2)]];
    let best: string | null = null; let bd = 14;
    for (const [k, x, y] of nodes) { const d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = k; } }
    if (!best) return;
    e.preventDefault(); e.stopPropagation(); c.setPointerCapture(e.pointerId);
    const id = q.id(best);
    drag = { kind: best, x0: p.x, y0: p.y, u0: best.endsWith('c') ? ui.get(id) : tx(ui.get(id)), v0: ui.get(q.id('s')) };
    frozenK = q.k;
  });
  c.addEventListener('pointermove', (e) => {
    if (!drag) return; const q = geo(); const p = at(c, e); const dx = p.x - drag.x0; const dy = p.y - drag.y0;
    const id = q.id(drag.kind);
    if (drag.kind.endsWith('c')) { ui.set(id, drag.u0 - dy * 1.5); ui.tipAt(c, `CURVE ${Math.round(ui.get(id))}`); return; }
    ui.set(id, fromTx(drag.u0 + dx / q.k));
    if (drag.kind === 'd') ui.set(q.id('s'), drag.v0 - (dy / (Bt - T)) * 100);
    ui.tipAt(c, `${drag.kind.toUpperCase()} ${ui.fmt(id)}${drag.kind === 'd' ? `  S ${Math.round(ui.get(q.id('s')))}%` : ''}`);
  });
  const end = () => { if (drag) { drag = null; frozenK = 0; key = ''; ui.hideTip(); } };
  c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
  ui.frame.push(draw); ui.live.push(draw);
  return c;
}

/** One LFO cycle as the engine computes it (for drawing). */
function lfoShape(shape: number, p: number, nodes: number[]): number {
  switch (shape) {
    case 0: return 0.5 - 0.5 * Math.cos(2 * Math.PI * p);
    case 1: return p < 0.5 ? 2 * p : 2 - 2 * p;
    case 2: return p;
    case 3: return 1 - p;
    case 4: return p < 0.5 ? 1 : 0;
    case 5: return [0.7, 0.2, 0.9, 0.4, 0.6, 0.1, 0.8, 0.3][Math.floor(p * 8)]!;
    case 6: { const v = [0.7, 0.2, 0.9, 0.4, 0.6, 0.1, 0.8, 0.3]; const i = Math.floor(p * 8); const f = p * 8 - i; return v[i]! + (v[(i + 1) & 7]! - v[i]!) * (0.5 - 0.5 * Math.cos(Math.PI * f)); }
    default: { const x = p * 8; const i = Math.floor(x); const f = x - i; return nodes[i]! + (nodes[(i + 1) & 7]! - nodes[i]!) * f; }
  }
}

/** LFO editor: the shape over one cycle; with DRAW, drag the 8 nodes (SHIFT snaps to eighths). */
export function lfoView(ui: Ui, getLfo: () => number, w = 360, h = 112): HTMLCanvasElement {
  const { c, g } = canvas(w, h);
  const L = 10; const R = w - 10; const T = 10; const Bt = h - 14;
  let key = '';
  const nodes = (l: number) => Array.from({ length: LFO_NODES }, (_, k) => ui.get(`l${l}n${k}`) / 100);
  const draw = (): void => {
    const l = getLfo(); const shape = Math.round(ui.get(`l${l}shape`)); const ns = nodes(l);
    const ph = live.lfoPhase[l - 1]!; const k = `${l}|${shape}|${ns.join(',')}|${live.voices > 0 ? ph.toFixed(3) : ''}`;
    if (k === key) return; key = k;
    g.clearRect(0, 0, w, h); g.fillStyle = '#060608'; g.fillRect(0, 0, w, h);
    g.strokeStyle = C.line; g.lineWidth = 1;
    for (let i = 0; i <= 8; i++) { const x = L + ((R - L) * i) / 8; g.beginPath(); g.moveTo(x, T); g.lineTo(x, Bt); g.stroke(); }
    for (let i = 0; i <= 4; i++) { const y = T + ((Bt - T) * i) / 4; g.beginPath(); g.moveTo(L, y); g.lineTo(R, y); g.stroke(); }
    const y = (v: number) => Bt - v * (Bt - T);
    g.beginPath();
    for (let i = 0; i <= 240; i++) { const p = Math.min(0.99999, i / 240); const v = lfoShape(shape, p, ns); if (i) g.lineTo(L + (R - L) * (i / 240), y(v)); else g.moveTo(L, y(v)); }
    g.strokeStyle = C.green; g.lineWidth = 2; g.stroke();
    if (shape === 7) for (let k2 = 0; k2 < LFO_NODES; k2++) { g.beginPath(); g.arc(L + ((R - L) * k2) / 8, y(ns[k2]!), 4.5, 0, 2 * Math.PI); g.fillStyle = C.white; g.fill(); }
    if (live.voices > 0) { const p = Math.min(0.99999, ph); g.beginPath(); g.arc(L + (R - L) * p, y(lfoShape(shape, p, ns)), 4, 0, 2 * Math.PI); g.fillStyle = C.yellow; g.fill(); }
    g.fillStyle = C.muted; g.font = '700 9px ui-monospace,Menlo,monospace';
    g.fillText(shape === 7 ? 'DRAW · drag the nodes · SHIFT snaps' : 'pick DRAW to draw your own', L, h - 3);
  };
  let dragK = -1;
  c.style.touchAction = 'none';
  const setNode = (e: PointerEvent) => {
    const l = getLfo(); const p = at(c, e);
    let v = (Bt - p.y) / (Bt - T); v = Math.max(0, Math.min(1, v)); if (e.shiftKey) v = Math.round(v * 8) / 8;
    ui.set(`l${l}n${dragK}`, v * 100); ui.tipAt(c, `NODE ${dragK + 1} ${Math.round(v * 100)}%`);
  };
  c.addEventListener('pointerdown', (e) => {
    const l = getLfo(); if (Math.round(ui.get(`l${l}shape`)) !== 7) return;
    const p = at(c, e); dragK = Math.max(0, Math.min(7, Math.round(((p.x - L) / (R - L)) * 8)));
    if (dragK === 8) dragK = 7;
    e.preventDefault(); e.stopPropagation(); c.setPointerCapture(e.pointerId); setNode(e);
  });
  c.addEventListener('pointermove', (e) => { if (dragK >= 0) setNode(e); });
  const end = () => { if (dragK >= 0) { dragK = -1; ui.hideTip(); } };
  c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
  ui.frame.push(draw); ui.live.push(draw);
  return c;
}

/** The keyboard strip: lights the notes played in the last moment. */
export function keyboardView(ui: Ui, w = 600, h = 30): HTMLCanvasElement {
  const { c, g } = canvas(w, h);
  const LO = 24; const HI = 108; const whites: number[] = [];
  for (let n = LO; n <= HI; n++) if (![1, 3, 6, 8, 10].includes(n % 12)) whites.push(n);
  const kw = w / whites.length;
  let key = '';
  ui.live.push(() => {
    const act = ui.api.view().activity; const now = performance.now();
    const lit = new Set<number>(live.held); for (const [n, t] of act) if (now - t < 120) lit.add(n);
    const k = [...lit].sort().join(','); if (k === key) return; key = k;
    g.clearRect(0, 0, w, h);
    whites.forEach((n, i) => { g.fillStyle = lit.has(n) ? C.accent : '#D8D8DE'; g.fillRect(i * kw + 0.5, 0, kw - 1, h); });
    whites.forEach((n, i) => {
      if (n === HI || [4, 11].includes(n % 12)) return;
      g.fillStyle = lit.has(n + 1) ? C.accent : '#141418'; g.fillRect(i * kw + kw * 0.62, 0, kw * 0.76, h * 0.6);
    });
    g.fillStyle = C.ground; for (let o = 0; o < 8; o++) { const i = whites.indexOf(LO + o * 12); if (i >= 0) { g.font = '700 8px ui-monospace,Menlo,monospace'; g.fillText(`C${o + 1}`, i * kw + 2, h - 3); } }
  });
  return c;
}
