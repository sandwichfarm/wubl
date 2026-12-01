import { formatParam, type ParamSpec, type SurfaceApi } from '@wubl/device';
import { WAVES, params } from './device.ts';

const BLUE = '#3D7BFF'; const GREEN = '#1FD18A'; const WHITE = '#F4F4F4'; const ORANGE = '#FF6B1A';
const DIM = '#24242C'; const MUTED = '#9A9AA6';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const W = 760; const H = 240;
const spec = new Map<string, ParamSpec>(params.map((p) => [p.id, p]));
const fmt = (id: string, v: number): string => formatParam(spec.get(id)!, v);

/** One cycle of a waveform, phase 0..1 → -1..1 (the shapes the oscillators make). */
function wave(shape: number, t: number): number {
  switch (shape) {
    case 0: return 2 * t - 1;
    case 1: return t < 0.5 ? 1 : -1;
    case 2: return t < 0.5 ? 4 * t - 1 : 3 - 4 * t;
    default: return Math.sin(2 * Math.PI * t);
  }
}

/** 12 dB/oct state-variable lowpass magnitude, in dB, at `f` for cutoff `fc` and res 0..1. */
function lpDb(f: number, fc: number, res: number): number {
  const k = 2 - 2 * Math.min(0.98, res * 0.97);
  const x = f / fc;
  const mag = 1 / Math.sqrt((1 - x * x) ** 2 + (k * x) ** 2);
  return 20 * Math.log10(mag);
}

/**
 * poly's own display, in the mockup's language: the oscillator shape on the
 * left, the filter curve in the middle, the amp envelope on the right.
 * Redraws only when a parameter it shows has changed.
 */
export function surface(root: HTMLElement, api: SurfaceApi): void {
  const canvas = document.createElement('canvas');
  const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
  canvas.width = W * dpr; canvas.height = H * dpr;
  canvas.style.cssText = `width:${W}px;height:${H}px;display:block;background:#050507`;
  root.append(canvas);
  const g = canvas.getContext('2d');
  if (!g) return;
  g.scale(dpr, dpr);
  let last = '';

  const label = (text: string, x: number, y: number, color: string, size = 14, weight = 800): void => {
    g.fillStyle = color; g.font = `${weight} ${size}px ${MONO}`; g.fillText(text, x, y);
  };

  const draw = (v: Readonly<Record<string, number>>): void => {
    g.clearRect(0, 0, W, H);
    g.lineJoin = 'round'; g.lineCap = 'round';

    // ---- oscillators: two cycles of OSC1 (solid) with OSC2 (thin) behind it
    const w1 = Math.round(v.wave1 ?? 0); const w2 = Math.round(v.wave2 ?? 0);
    const ox = 20; const ow = 220; const oy = 130; const oh = 52;
    const trace = (shape: number, width: number, color: string, amp: number, cycles: number): void => {
      g.beginPath();
      const n = 240;
      for (let i = 0; i <= n; i++) {
        const t = (i / n) * cycles;
        const y = oy - wave(shape, t % 1) * oh * amp;
        const x = ox + (i / n) * ow;
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.strokeStyle = color; g.lineWidth = width; g.stroke();
    };
    g.strokeStyle = DIM; g.lineWidth = 1.5; g.beginPath(); g.moveTo(ox, oy); g.lineTo(ox + ow, oy); g.stroke();
    if ((v.osc2 ?? 0) > 0) { g.globalAlpha = 0.45; trace(w2, 2.5, BLUE, Math.max(0.15, (v.osc2 ?? 0) / 100), 2 * Math.pow(2, (v.tune2 ?? 0) / 12)); g.globalAlpha = 1; }
    trace(w1, 5, BLUE, Math.max(0.15, (v.osc1 ?? 0) / 100), 2);
    label(`OSC · ${WAVES[w1] ?? '?'}+${WAVES[w2] ?? '?'}`, 20, 40, BLUE);
    label(`DET ${fmt('detune', v.detune ?? 0)}ct  SUB ${fmt('sub', v.sub ?? 0)}  ${(v.unison ?? 0) >= 0.5 ? 'UNI' : ''}`, 20, 222, MUTED, 11, 700);

    // ---- filter: log-frequency response, 20 Hz..20 kHz, +18..-36 dB
    const fx = 280; const fw = 220; const top = 60; const bottom = 200;
    const cutoff = v.cutoff ?? 2200; const res = (v.res ?? 0) / 100;
    const yOf = (db: number): number => top + ((18 - Math.max(-36, Math.min(18, db))) / 54) * (bottom - top);
    const xOf = (f: number): number => fx + (Math.log(f / 20) / Math.log(1000)) * fw;
    g.strokeStyle = DIM; g.lineWidth = 1.5; g.beginPath(); g.moveTo(fx, yOf(0)); g.lineTo(fx + fw, yOf(0)); g.stroke();
    g.beginPath();
    for (let i = 0; i <= 160; i++) { const f = 20 * Math.pow(1000, i / 160); const x = xOf(f); const y = yOf(lpDb(f, cutoff, res)); if (i === 0) g.moveTo(x, y); else g.lineTo(x, y); }
    g.strokeStyle = GREEN; g.lineWidth = 5; g.stroke();
    const cx = xOf(Math.min(20000, Math.max(20, cutoff)));
    g.fillStyle = GREEN; g.beginPath(); g.arc(cx, yOf(lpDb(cutoff, cutoff, res)), 9, 0, 2 * Math.PI); g.fill();
    // env amount: an orange arrow from the cutoff, up to where the envelope can push it
    const amt = (v.envamt ?? 0) / 100;
    if (Math.abs(amt) > 0.01) {
      const tx = xOf(Math.min(20000, Math.max(20, cutoff * Math.pow(2, amt * 6))));
      g.strokeStyle = ORANGE; g.lineWidth = 3; g.beginPath(); g.moveTo(cx, bottom + 14); g.lineTo(tx, bottom + 14); g.stroke();
      g.fillStyle = ORANGE; g.beginPath(); g.arc(tx, bottom + 14, 4, 0, 2 * Math.PI); g.fill();
    }
    label(`LP12 · ${fmt('cutoff', cutoff)} · Q${res.toFixed(2)}`, fx, 40, GREEN);

    // ---- amp ADSR: dashed white; times drawn on a compressed (sqrt) scale
    const ax = 540; const aw = 200; const ab = 200; const at = 70;
    const s = (ms: number): number => Math.sqrt(Math.max(1, ms) / 8000);
    const ta = s(v.atk ?? 6); const td = s(v.dec ?? 600); const tr = s(v.rel ?? 420); const hold = 0.35;
    const scale = aw / (ta + td + hold + tr);
    const sus = (v.sus ?? 75) / 100;
    const yS = ab - sus * (ab - at);
    const x1 = ax + ta * scale; const x2 = x1 + td * scale; const x3 = x2 + hold * scale; const x4 = x3 + tr * scale;
    g.setLineDash([6, 6]); g.strokeStyle = WHITE; g.lineWidth = 3;
    g.beginPath(); g.moveTo(ax, ab); g.lineTo(x1, at);
    g.quadraticCurveTo(x1 + (x2 - x1) * 0.2, yS, x2, yS); g.lineTo(x3, yS);
    g.quadraticCurveTo(x3 + (x4 - x3) * 0.2, ab, x4, ab); g.stroke();
    g.setLineDash([]);
    label('AMP', ax, 40, WHITE);
    label(`${fmt('atk', v.atk ?? 0)} ${fmt('dec', v.dec ?? 0)} ${fmt('sus', v.sus ?? 0)} ${fmt('rel', v.rel ?? 0)}`, ax, 222, MUTED, 11, 700);
  };

  const frame = (): void => {
    const v = api.view().params;
    let key = '';
    for (const id in v) key += v[id] + ',';
    if (key !== last) { last = key; draw(v); }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
