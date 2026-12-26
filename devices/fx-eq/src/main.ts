import { runDevice, type ParamSpec, type SurfaceApi } from '@wubl/device/flow';
import { BANDS, bandFilters, definition, FREQ_MAX, FREQ_MIN, GAIN_RANGE, meters } from './device.ts';

/**
 * The surface: the EQ's summed frequency response on a log-frequency grid,
 * drawn with the same `bandFilters` the audio path uses, one handle per band.
 *
 * Drag a handle: left/right is FREQ, up/down is GAIN (cuts move in frequency
 * only). Wheel over a handle (or while dragging) is Q. Double-click a handle:
 * a cut turns on or off, a shelf or peak goes back to 0 dB. When a band's
 * dynamics are moving it, the live curve is drawn dashed in orange.
 *
 * Every change goes through `api.setParam`; the shell owns the value and echoes
 * it back, so the surface, the encoders and PARAMS stay in step.
 */

const W = 560; const H = 280;
const C = { ground: '#0A0A0C', panel: '#0F0F12', line: '#22222A', line2: '#2A2A32', text: '#EDEDF0', muted: '#9A9AA6', pink: '#FF3D7F', orange: '#FF6B1A', cyan: '#3DD5FF' };
const PLOT = { x: 34, y: 30, w: W - 44, h: H - 52 };
const SR = 48000;
const POINTS = 220;
const FREQS = [50, 100, 200, 500, 1000, 2000, 5000, 10000];
const LOG_LO = Math.log10(FREQ_MIN); const LOG_HI = Math.log10(FREQ_MAX);

const xOf = (hz: number): number => PLOT.x + ((Math.log10(hz) - LOG_LO) / (LOG_HI - LOG_LO)) * PLOT.w;
const hzOf = (x: number): number => Math.pow(10, LOG_LO + ((x - PLOT.x) / PLOT.w) * (LOG_HI - LOG_LO));
const yOf = (db: number): number => PLOT.y + ((GAIN_RANGE - Math.max(-GAIN_RANGE, Math.min(GAIN_RANGE, db))) / (2 * GAIN_RANGE)) * PLOT.h;
const dbOf = (y: number): number => GAIN_RANGE - ((y - PLOT.y) / PLOT.h) * 2 * GAIN_RANGE;
const fmtHz = (hz: number): string => (hz >= 1000 ? `${(hz / 1000).toFixed(hz >= 10000 ? 1 : 2)} kHz` : `${Math.round(hz)} Hz`);
const fmtDb = (d: number): string => `${d > 0 ? '+' : ''}${d.toFixed(1)} dB`;

function surface(root: HTMLElement, api: SurfaceApi): void {
  const spec = new Map<string, ParamSpec>(definition.params.map((p) => [p.id, p]));
  const value = (id: string): number => api.view().params[id] ?? spec.get(id)!.default;
  const set = (id: string, v: number): void => {
    const p = spec.get(id)!;
    v = Math.max(p.min, Math.min(p.max, v));
    if (p.step) v = Math.round(v / p.step) * p.step;
    v = Math.round(v * 1000) / 1000;
    if (v !== value(id)) api.setParam(id, v);
  };

  const style = document.createElement('style');
  style.textContent = `*{margin:0;padding:0;box-sizing:border-box}body{background:${C.ground}}canvas{display:block;touch-action:none;user-select:none;-webkit-user-select:none}`;
  document.head.append(style);
  const canvas = document.createElement('canvas');
  const dpr = Math.max(1, Math.min(3, globalThis.devicePixelRatio || 1));
  canvas.width = W * dpr; canvas.height = H * dpr; canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
  root.append(canvas);
  const g = canvas.getContext('2d')!;
  g.scale(dpr, dpr);

  const isCut = (i: number): boolean => BANDS[i]!.kind === 'hp' || BANDS[i]!.kind === 'lp';
  const handle = (i: number): { x: number; y: number; on: boolean } => {
    const b = BANDS[i]!;
    const on = isCut(i) ? value(`${b.key}_on`) >= 0.5 : true;
    return { x: xOf(value(`${b.key}_f`)), y: yOf(isCut(i) ? 0 : value(`${b.key}_g`)), on };
  };
  const nearest = (x: number, y: number): number => {
    let best = -1; let bd = 14 * 14;
    for (let i = 0; i < BANDS.length; i++) { const h = handle(i); const d = (h.x - x) ** 2 + (h.y - y) ** 2; if (d < bd) { bd = d; best = i; } }
    return best;
  };

  let hover = -1; let drag = -1;
  const local = (e: PointerEvent | WheelEvent | MouseEvent): [number, number] => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  canvas.addEventListener('pointerdown', (e) => {
    const [x, y] = local(e); drag = nearest(x, y);
    if (drag >= 0) { canvas.setPointerCapture(e.pointerId); e.preventDefault(); }
  });
  canvas.addEventListener('pointermove', (e) => {
    const [x, y] = local(e);
    if (drag < 0) { hover = nearest(x, y); canvas.style.cursor = hover >= 0 ? 'grab' : 'default'; return; }
    const b = BANDS[drag]!;
    set(`${b.key}_f`, Math.max(FREQ_MIN, Math.min(FREQ_MAX, hzOf(x))));
    if (!isCut(drag)) set(`${b.key}_g`, dbOf(y));
  });
  const end = (): void => { drag = -1; };
  canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('pointerleave', () => { if (drag < 0) hover = -1; });
  canvas.addEventListener('wheel', (e) => {
    const [x, y] = local(e);
    const i = drag >= 0 ? drag : nearest(x, y);
    if (i < 0) return;
    e.preventDefault();
    const id = `${BANDS[i]!.key}_q`;
    set(id, value(id) * Math.pow(1.12, -Math.sign(e.deltaY)));
  }, { passive: false });
  canvas.addEventListener('dblclick', (e) => {
    const [x, y] = local(e); const i = nearest(x, y);
    if (i < 0) return;
    const b = BANDS[i]!;
    if (isCut(i)) set(`${b.key}_on`, value(`${b.key}_on`) >= 0.5 ? 0 : 1);
    else set(`${b.key}_g`, 0);
  });

  const hz = Array.from({ length: POINTS }, (_, k) => Math.pow(10, LOG_LO + (k / (POINTS - 1)) * (LOG_HI - LOG_LO)));
  const sum = new Float64Array(POINTS); const live = new Float64Array(POINTS);
  const band = BANDS.map(() => new Float64Array(POINTS));

  const curvePath = (ys: Float64Array): Path2D => {
    const p = new Path2D();
    for (let k = 0; k < POINTS; k++) { const x = xOf(hz[k]!); const y = yOf(ys[k]!); if (k) p.lineTo(x, y); else p.moveTo(x, y); }
    return p;
  };

  const draw = (): void => {
    const vals = api.view().params;
    const filters = bandFilters(vals, SR);
    sum.fill(0);
    for (let i = 0; i < BANDS.length; i++) for (let k = 0; k < POINTS; k++) { const d = filters[i]!.response(hz[k]!); band[i]![k] = d; sum[k]! += d; }
    // The live curve: the same filters with each band's dynamic gain added.
    const moving = meters.dyn.some((d) => Math.abs(d) > 0.05);
    if (moving) {
      const dynVals: Record<string, number> = { ...vals };
      BANDS.forEach((b, i) => { if (!isCut(i)) dynVals[`${b.key}_g`] = value(`${b.key}_g`) + meters.dyn[i]!; });
      const lf = bandFilters(dynVals, SR);
      live.fill(0);
      for (const f of lf) for (let k = 0; k < POINTS; k++) live[k]! += f.response(hz[k]!);
    }

    g.fillStyle = C.ground; g.fillRect(0, 0, W, H);
    g.fillStyle = C.panel; g.fillRect(PLOT.x, PLOT.y, PLOT.w, PLOT.h);
    g.font = '600 9px ui-monospace,Menlo,monospace'; g.textBaseline = 'middle';
    // Grid: dB lines every 6 dB, frequency decades and their 2s and 5s.
    for (let d = -GAIN_RANGE + 6; d < GAIN_RANGE; d += 6) {
      const y = Math.round(yOf(d)) + 0.5;
      g.strokeStyle = d === 0 ? C.line2 : C.line; g.lineWidth = d === 0 ? 1.5 : 1;
      g.beginPath(); g.moveTo(PLOT.x, y); g.lineTo(PLOT.x + PLOT.w, y); g.stroke();
      g.fillStyle = C.muted; g.textAlign = 'right'; g.fillText(d > 0 ? `+${d}` : `${d}`, PLOT.x - 5, y);
    }
    g.textAlign = 'center';
    for (const f of FREQS) {
      const x = Math.round(xOf(f)) + 0.5;
      g.strokeStyle = C.line; g.lineWidth = 1; g.beginPath(); g.moveTo(x, PLOT.y); g.lineTo(x, PLOT.y + PLOT.h); g.stroke();
      g.fillStyle = C.muted; g.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, x, PLOT.y + PLOT.h + 10);
    }
    g.save();
    g.beginPath(); g.rect(PLOT.x, PLOT.y, PLOT.w, PLOT.h); g.clip();
    // Each band's own contribution, faint, in its colour.
    BANDS.forEach((b, i) => {
      if (isCut(i) && value(`${b.key}_on`) < 0.5) return;
      if (!isCut(i) && Math.abs(value(`${b.key}_g`)) < 0.05) return;
      const p = curvePath(band[i]!);
      const z = yOf(0);
      p.lineTo(PLOT.x + PLOT.w, z); p.lineTo(PLOT.x, z); p.closePath();
      g.globalAlpha = i === hover || i === drag ? 0.28 : 0.12; g.fillStyle = b.color; g.fill(p);
    });
    g.globalAlpha = 1;
    // The summed curve, with a soft fill to 0 dB.
    const sp = curvePath(sum);
    const fillP = new Path2D(sp); fillP.lineTo(PLOT.x + PLOT.w, yOf(0)); fillP.lineTo(PLOT.x, yOf(0)); fillP.closePath();
    g.fillStyle = 'rgba(61,213,255,0.10)'; g.fill(fillP);
    if (moving) { g.setLineDash([4, 3]); g.strokeStyle = C.orange; g.lineWidth = 1.5; g.stroke(curvePath(live)); g.setLineDash([]); }
    g.strokeStyle = C.text; g.lineWidth = 2; g.lineJoin = 'round'; g.stroke(sp);
    g.restore();
    // Handles.
    BANDS.forEach((b, i) => {
      const h = handle(i); const hot = i === hover || i === drag;
      g.beginPath(); g.arc(h.x, h.y, hot ? 8 : 6.5, 0, Math.PI * 2);
      if (h.on) { g.fillStyle = b.color; g.fill(); } else { g.fillStyle = C.ground; g.fill(); g.strokeStyle = b.color; g.lineWidth = 1.5; g.stroke(); }
      g.fillStyle = h.on ? C.ground : b.color; g.textAlign = 'center'; g.font = '700 8px ui-monospace,Menlo,monospace';
      g.fillText(b.key === 'lc' ? 'L' : b.key === 'hc' ? 'H' : b.key === 'ls' ? 'S' : b.key === 'hs' ? 'S' : b.key.slice(1), h.x, h.y + 0.5);
    });
    // Header: name, readout of the band under the pointer (shrunk to fit), OUT and MIX on the right.
    const FONT = (px: number): string => `600 ${px}px ui-monospace,Menlo,monospace`;
    g.font = FONT(11); g.textAlign = 'left';
    g.fillStyle = C.cyan; g.fillText('EQ', 10, 15);
    const right = `OUT ${fmtDb(value('out'))}  MIX ${Math.round(value('mix'))}%`;
    g.textAlign = 'right'; g.fillStyle = C.muted; g.fillText(right, W - 10, 15);
    const room = W - 10 - g.measureText(right).width - 16 - 40;
    const i = drag >= 0 ? drag : hover;
    let t = 'drag: freq/gain  wheel: Q  double-click: reset';
    g.fillStyle = C.muted;
    if (i >= 0) {
      const b = BANDS[i]!;
      t = `${b.name} ${fmtHz(value(`${b.key}_f`))}`;
      if (isCut(i)) t += `  Q ${value(`${b.key}_q`).toFixed(2)}  ${value(`${b.key}_on`) >= 0.5 ? 'ON' : 'OFF'}`;
      else {
        t += `  ${fmtDb(value(`${b.key}_g`))}  Q ${value(`${b.key}_q`).toFixed(2)}`;
        const dyn = value(`${b.key}_dyn`);
        if (dyn !== 0) t += `  DYN ${fmtDb(dyn)} > ${value(`${b.key}_thr`).toFixed(0)} (now ${fmtDb(meters.dyn[i]!)})`;
      }
      g.fillStyle = b.color;
    }
    let px = 11;
    g.font = FONT(px);
    while (px > 8 && g.measureText(t).width > room) g.font = FONT(--px);
    g.textAlign = 'left';
    while (t.length > 4 && g.measureText(t).width > room) t = `${t.slice(0, -2)}…`;
    g.fillText(t, 40, 15);
  };

  let visible = true;
  if (typeof IntersectionObserver !== 'undefined') new IntersectionObserver((es) => { visible = es.some((e) => e.isIntersecting); }).observe(canvas);
  let lastKey = ''; let last = 0;
  const frame = (now: number): void => {
    requestAnimationFrame(frame);
    if (!visible || document.hidden || now - last < 30) return;
    last = now;
    const key = `${JSON.stringify(api.view().params)}|${hover}|${drag}|${meters.dyn.map((d) => d.toFixed(1)).join(',')}`;
    if (key === lastKey) return;
    lastKey = key;
    draw();
  };
  requestAnimationFrame(frame);
}

runDevice(definition, { surface });
