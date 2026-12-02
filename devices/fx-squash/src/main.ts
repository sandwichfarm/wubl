import { formatParam, runDevice, type ParamSpec, type SurfaceApi } from '@wubl/device';
import { definition, meters, THRESHOLDS } from './device.ts';

/**
 * The surface: three band columns and four bars.
 *
 * Each column shows the band's level going in (grey), the shared threshold
 * (dashed), and what the compressors are doing right now: white rising from
 * the level is UP lifting it, orange falling is DOWN pulling it. Drag a column
 * up or down to set that band's gain. The bars along the bottom are DEPTH,
 * TIME, UP and DOWN in the encoder colours (Q W E R); drag them sideways.
 */

const W = 480; const H = 240;
const C = { ground: '#0A0A0C', panel: '#0F0F12', line: '#22222A', text: '#EDEDF0', muted: '#9A9AA6', blue: '#3D7BFF', green: '#1FD18A', white: '#F4F4F4', orange: '#FF6B1A', pink: '#FF3D7F' };
const TOP = 30; const BOT = 168;
/** The columns' dB scale. */
const DB_HI = 0; const DB_LO = -72;
const COLS = [{ id: 'low', name: 'LOW', x: 16 }, { id: 'mid', name: 'MID', x: 168 }, { id: 'high', name: 'HIGH', x: 320 }];
const COL_W = 144;
const BARS = [{ id: 'depth', color: C.blue }, { id: 'time', color: C.green }, { id: 'up', color: C.white }, { id: 'down', color: C.orange }];
const BAR_Y = 196; const BAR_H = 28; const BAR_W = 108; const BAR_GAP = 8;

const yOf = (d: number): number => TOP + ((DB_HI - Math.max(DB_LO, Math.min(DB_HI, d))) / (DB_HI - DB_LO)) * (BOT - TOP);

function surface(root: HTMLElement, api: SurfaceApi): void {
  const cv = document.createElement('canvas');
  const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
  cv.width = W * dpr; cv.height = H * dpr;
  cv.style.cssText = `width:${W}px;height:${H}px;display:block;background:${C.ground};touch-action:none;cursor:ns-resize`;
  root.append(cv);
  const g = cv.getContext('2d');
  if (!g) return;
  const spec = new Map<string, ParamSpec>(definition.params.map((p) => [p.id, p]));
  const value = (id: string): number => api.view().params[id] ?? spec.get(id)!.default;

  // Dragging: a column sets its band gain (vertical), a bar sets its param (horizontal).
  let drag: { id: string; axis: 'x' | 'y'; from: number; start: number; span: number } | null = null;
  const hit = (x: number, y: number): typeof drag => {
    if (y >= BAR_Y) {
      const i = Math.floor((x - 16) / (BAR_W + BAR_GAP));
      const b = BARS[i];
      return b ? { id: b.id, axis: 'x', from: x, start: value(b.id), span: BAR_W } : null;
    }
    const c = COLS.find((k) => x >= k.x && x < k.x + COL_W);
    return c ? { id: c.id, axis: 'y', from: y, start: value(c.id), span: BOT - TOP } : null;
  };
  cv.addEventListener('pointerdown', (e) => {
    const r = cv.getBoundingClientRect();
    drag = hit(e.clientX - r.left, e.clientY - r.top);
    if (drag) cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const p = spec.get(drag.id)!;
    const r = cv.getBoundingClientRect();
    const d = drag.axis === 'x' ? (e.clientX - r.left - drag.from) : -(e.clientY - r.top - drag.from);
    let v = drag.start + (d / drag.span) * (p.max - p.min);
    v = Math.max(p.min, Math.min(p.max, v));
    v = p.step ? Math.round(v / p.step) * p.step : Math.round(v);
    if (v !== value(drag.id)) api.setParam(drag.id, v);
  });
  const end = (): void => { drag = null; };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  cv.addEventListener('dblclick', (e) => {
    const r = cv.getBoundingClientRect();
    const h = hit(e.clientX - r.left, e.clientY - r.top);
    if (h) api.setParam(h.id, spec.get(h.id)!.default);
  });

  // Draw only while on screen: every module frame shares one process.
  let visible = true;
  if (typeof IntersectionObserver !== 'undefined') new IntersectionObserver((es) => { visible = es.some((e) => e.isIntersecting); }).observe(cv);
  let last = 0;
  const frame = (now: number): void => {
    requestAnimationFrame(frame);
    if (!visible || document.hidden || now - last < 16) return;
    last = now;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = C.ground; g.fillRect(0, 0, W, H);
    g.font = '600 11px ui-monospace, Menlo, monospace'; g.textBaseline = 'middle';

    // Header: name, depth readout, output meter.
    g.fillStyle = C.pink; g.fillText('SQUASH', 16, 14);
    g.fillStyle = C.muted; g.fillText(`DEPTH ${formatParam(spec.get('depth')!, value('depth'))}`, 80, 14);
    g.fillStyle = C.line; g.fillRect(300, 10, 164, 8);
    const o = Math.min(1, meters.out);
    g.fillStyle = o > 0.95 ? C.orange : C.text; g.fillRect(300, 10, 164 * o, 8);

    for (let b = 0; b < 3; b++) {
      const col = COLS[b]!;
      const x = col.x; const cx = x + COL_W / 2;
      g.fillStyle = C.panel; g.fillRect(x, TOP, COL_W, BOT - TOP);
      // Grid every 12 dB.
      g.fillStyle = C.line;
      for (let d = DB_LO; d <= DB_HI; d += 12) g.fillRect(x, Math.round(yOf(d)), COL_W, 1);
      // Level in.
      const lvl = meters.level[b]!;
      const yl = yOf(lvl);
      g.fillStyle = '#3A3A44'; g.fillRect(cx - 18, yl, 36, BOT - yl);
      // Up (white, rising from the level) and down (orange, falling from it).
      const up = meters.up[b]!; const dn = meters.down[b]!;
      if (lvl > DB_LO) {
        if (up > 0.1) { const y2 = yOf(lvl + up); g.fillStyle = C.white; g.fillRect(cx - 6, y2, 12, yl - y2); }
        if (dn < -0.1) { const y2 = yOf(lvl + dn); g.fillStyle = C.orange; g.fillRect(cx - 6, yl, 12, y2 - yl); }
      }
      // Threshold.
      g.fillStyle = C.muted;
      const yt = Math.round(yOf(THRESHOLDS[b]!));
      for (let dx = 0; dx < COL_W; dx += 6) g.fillRect(x + dx, yt, 3, 1);
      // Label and band gain.
      g.fillStyle = C.text; g.textAlign = 'left'; g.fillText(col.name, x + 6, BOT + 12);
      g.textAlign = 'right'; g.fillStyle = value(col.id) === 0 ? C.muted : C.text;
      g.fillText(formatParam(spec.get(col.id)!, value(col.id)), x + COL_W - 6, BOT + 12);
      g.textAlign = 'left';
    }

    // Bars: DEPTH TIME UP DOWN, Q W E R.
    for (let i = 0; i < BARS.length; i++) {
      const bar = BARS[i]!; const p = spec.get(bar.id)!;
      const x = 16 + i * (BAR_W + BAR_GAP);
      const u = (value(bar.id) - p.min) / (p.max - p.min);
      g.fillStyle = C.panel; g.fillRect(x, BAR_Y, BAR_W, BAR_H);
      g.fillStyle = bar.color; g.fillRect(x, BAR_Y + BAR_H - 4, BAR_W * u, 4);
      g.fillStyle = C.text; g.fillText(p.name, x + 6, BAR_Y + 11);
      g.fillStyle = C.muted; g.textAlign = 'right'; g.fillText(formatParam(p, value(bar.id)), x + BAR_W - 6, BAR_Y + 11); g.textAlign = 'left';
    }
  };
  requestAnimationFrame(frame);
}

runDevice(definition, { surface });
