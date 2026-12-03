import { formatParam, runDevice, type ParamSpec, type SurfaceApi } from '@wubl/device';
import { definition, meters, THRESHOLDS } from './device.ts';

/**
 * The surface, built from ordinary HTML: three band faders, four SVG knobs and
 * three preset buttons, inside the module's own frame.
 *
 * Every control calls `api.setParam`; the shell owns the value, schedules it,
 * and echoes it back, so these controls, the encoders and PARAMS stay in step.
 * Controls take the pointer, not the keyboard: the studio keeps the keyboard so
 * its shortcuts and note keys always work.
 *
 * Band faders: each shows the band's level (grey), its threshold (dashed), and
 * what the compressors are doing now: white rising is UP, orange falling is
 * DOWN. Drag up or down for the band's gain. Knobs: drag up or down, or scroll.
 * Double-click any control to reset it.
 */

const W = 480; const H = 240;
const C = { ground: '#0A0A0C', panel: '#0F0F12', cell: '#16161B', line: '#22222A', line2: '#2A2A32', text: '#EDEDF0', muted: '#9A9AA6', blue: '#3D7BFF', green: '#1FD18A', white: '#F4F4F4', orange: '#FF6B1A', pink: '#FF3D7F' };
const DB_HI = 0; const DB_LO = -72;
const FADER_H = 150;
const KNOBS = [{ id: 'depth', color: C.blue, key: 'Q' }, { id: 'time', color: C.green, key: 'W' }, { id: 'up', color: C.white, key: 'E' }, { id: 'down', color: C.orange, key: 'R' }];
const BANDS = [{ id: 'low', name: 'LOW' }, { id: 'mid', name: 'MID' }, { id: 'high', name: 'HIGH' }];
const PRESETS: { name: string; values: Record<string, number> }[] = [
  { name: 'LIGHT', values: { depth: 25, time: 70, up: 50, down: 70 } },
  { name: 'MEDIUM', values: { depth: 50, time: 50, up: 100, down: 100 } },
  { name: 'HEAVY', values: { depth: 100, time: 25, up: 100, down: 100 } },
];

const CSS = `
*{box-sizing:border-box;margin:0;padding:0}
.sq{width:${W}px;height:${H}px;background:${C.ground};color:${C.text};font:600 11px/1 ui-monospace,Menlo,monospace;user-select:none;-webkit-user-select:none;display:grid;grid-template-rows:28px 1fr;padding:0 10px 8px}
.top{display:flex;align-items:center;gap:6px}
.name{color:${C.pink};margin-right:auto;letter-spacing:.06em}
button{font:inherit;color:${C.muted};background:${C.cell};border:1px solid ${C.line2};border-radius:3px;padding:4px 7px;cursor:pointer}
button:hover{color:${C.text}}
button.on{color:${C.ground};background:${C.pink};border-color:${C.pink}}
.out{width:70px;height:6px;background:${C.line};margin-left:6px;overflow:hidden}
.out i{display:block;height:100%;width:100%;background:${C.text};transform-origin:left;transform:scaleX(0)}
.out i.hot{background:${C.orange}}
.body{display:grid;grid-template-columns:repeat(3,58px) 1fr;gap:6px;min-height:0}
.band{display:grid;grid-template-rows:${FADER_H}px 14px 14px;gap:2px;cursor:ns-resize;touch-action:none}
.fader{position:relative;background:${C.panel};border:1px solid ${C.line};overflow:hidden}
.fader .grid{position:absolute;left:0;right:0;height:1px;background:${C.line}}
.fader .lvl{position:absolute;left:14px;right:14px;bottom:0;height:100%;background:#3A3A44;transform-origin:bottom;transform:scaleY(0)}
.fader .up,.fader .dn{position:absolute;left:23px;width:10px;height:1px;transform-origin:top}
.fader .up{background:${C.white}}
.fader .dn{background:${C.orange}}
.fader .th{position:absolute;left:0;right:0;height:0;border-top:1px dashed ${C.muted}}
.fader .gain{position:absolute;left:0;right:0;height:2px;background:${C.pink}}
.band .lab{color:${C.text};text-align:center}
.band .val{color:${C.muted};text-align:center}
.knobs{display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;gap:4px;padding-left:6px}
.knob{display:grid;grid-template-columns:52px 1fr;align-items:center;gap:6px;cursor:ns-resize;touch-action:none;background:${C.panel};border:1px solid ${C.line};border-radius:3px;padding:0 6px}
.knob svg{display:block}
.knob .t{display:grid;gap:5px}
.knob .k{color:${C.muted};white-space:nowrap}
.knob .v{color:${C.text};font-size:13px}
`;

const SVG = 'http://www.w3.org/2000/svg';
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e;
};
const yFrac = (d: number): number => (DB_HI - Math.max(DB_LO, Math.min(DB_HI, d))) / (DB_HI - DB_LO);

/** Arc from -135° to `to` (degrees, 0 = up), radius r, around (cx, cy). */
function arc(cx: number, cy: number, r: number, from: number, to: number): string {
  const p = (a: number) => { const t = ((a - 90) * Math.PI) / 180; return `${(cx + r * Math.cos(t)).toFixed(2)} ${(cy + r * Math.sin(t)).toFixed(2)}`; };
  const large = to - from > 180 ? 1 : 0;
  return `M ${p(from)} A ${r} ${r} 0 ${large} 1 ${p(to)}`;
}

function surface(root: HTMLElement, api: SurfaceApi): void {
  const spec = new Map<string, ParamSpec>(definition.params.map((p) => [p.id, p]));
  const value = (id: string): number => api.view().params[id] ?? spec.get(id)!.default;
  const set = (id: string, v: number): void => {
    const p = spec.get(id)!;
    v = Math.max(p.min, Math.min(p.max, v));
    v = p.step ? Math.round(v / p.step) * p.step : Math.round(v);
    if (v !== value(id)) api.setParam(id, v);
  };
  const style = el('style'); style.textContent = CSS; document.head.append(style);
  const sq = el('div', 'sq'); root.append(sq);

  /** Vertical drag on `target`: `span` px covers the param's whole range. Double-click resets. Wheel nudges. */
  const draggable = (target: HTMLElement, id: string, span: number): void => {
    const p = spec.get(id)!;
    let from = 0; let start = 0; let active = false;
    target.dataset.param = id;
    target.addEventListener('pointerdown', (e) => { active = true; from = e.clientY; start = value(id); target.setPointerCapture(e.pointerId); e.preventDefault(); });
    target.addEventListener('pointermove', (e) => { if (active) set(id, start + ((from - e.clientY) / span) * (p.max - p.min)); });
    const end = (): void => { active = false; };
    target.addEventListener('pointerup', end); target.addEventListener('pointercancel', end);
    target.addEventListener('dblclick', () => set(id, p.default));
    target.addEventListener('wheel', (e) => { e.preventDefault(); set(id, value(id) - Math.sign(e.deltaY) * (p.max - p.min) / 50); }, { passive: false });
  };

  // Header: name, presets, output meter.
  const top = el('div', 'top'); sq.append(top);
  top.append(el('span', 'name', 'SQUASH'));
  const presetButtons = PRESETS.map((pr) => {
    const b = el('button', '', pr.name); b.type = 'button'; b.dataset.preset = pr.name;
    b.addEventListener('click', () => { for (const [id, v] of Object.entries(pr.values)) set(id, v); });
    top.append(b); return b;
  });
  const out = el('div', 'out'); const outBar = el('i'); out.append(outBar); top.append(out);

  const body = el('div', 'body'); sq.append(body);

  // Band faders.
  const bands = BANDS.map((band, b) => {
    const col = el('div', 'band'); body.append(col);
    const fader = el('div', 'fader'); col.append(fader);
    for (let d = DB_LO + 12; d < DB_HI; d += 12) { const g = el('div', 'grid'); g.style.top = `${yFrac(d) * 100}%`; fader.append(g); }
    const lvl = el('div', 'lvl'); const up = el('div', 'up'); const dn = el('div', 'dn');
    const th = el('div', 'th'); th.style.top = `${yFrac(THRESHOLDS[b]!) * 100}%`;
    const gain = el('div', 'gain');
    fader.append(lvl, up, dn, th, gain);
    col.append(el('div', 'lab', band.name));
    const val = el('div', 'val'); col.append(val);
    draggable(col, band.id, FADER_H);
    return { lvl, up, dn, gain, val };
  });

  // Knobs.
  const knobBox = el('div', 'knobs'); body.append(knobBox);
  const knobs = KNOBS.map((k) => {
    const box = el('div', 'knob'); knobBox.append(box);
    const svg = document.createElementNS(SVG, 'svg'); svg.setAttribute('width', '48'); svg.setAttribute('height', '48'); svg.setAttribute('viewBox', '0 0 48 48');
    const track = document.createElementNS(SVG, 'path'); track.setAttribute('d', arc(24, 24, 18, -135, 135));
    track.setAttribute('fill', 'none'); track.setAttribute('stroke', C.line2); track.setAttribute('stroke-width', '5'); track.setAttribute('stroke-linecap', 'round');
    const fill = document.createElementNS(SVG, 'path');
    fill.setAttribute('fill', 'none'); fill.setAttribute('stroke', k.color); fill.setAttribute('stroke-width', '5'); fill.setAttribute('stroke-linecap', 'round');
    const dot = document.createElementNS(SVG, 'circle'); dot.setAttribute('r', '3'); dot.setAttribute('fill', k.color);
    svg.append(track, fill, dot); box.append(svg);
    const t = el('div', 't'); box.append(t);
    t.append(el('span', 'k', `${k.key} · ${spec.get(k.id)!.name}`));
    const v = el('span', 'v'); t.append(v);
    draggable(box, k.id, 140);
    return { id: k.id, fill, dot, v };
  });

  // Draw only what changed, only while on screen: every module frame shares one process.
  let visible = true;
  if (typeof IntersectionObserver !== 'undefined') new IntersectionObserver((es) => { visible = es.some((e) => e.isIntersecting); }).observe(sq);
  const shown = new Map<string, number>();
  let last = 0;
  const frame = (now: number): void => {
    requestAnimationFrame(frame);
    if (!visible || document.hidden || now - last < 30) return;
    last = now;
    for (const k of knobs) {
      const x = value(k.id);
      if (shown.get(k.id) === x) continue;
      shown.set(k.id, x);
      const p = spec.get(k.id)!; const u = (x - p.min) / (p.max - p.min);
      const a = -135 + 270 * u;
      k.fill.setAttribute('d', u > 0.004 ? arc(24, 24, 18, -135, a) : '');
      const t = ((a - 90) * Math.PI) / 180;
      k.dot.setAttribute('cx', (24 + 9 * Math.cos(t)).toFixed(2)); k.dot.setAttribute('cy', (24 + 9 * Math.sin(t)).toFixed(2));
      k.v.textContent = formatParam(p, x);
    }
    BANDS.forEach((band, b) => {
      const ui = bands[b]!;
      const lvl = meters.level[b]!; const up = meters.up[b]!; const dn = meters.down[b]!;
      const yl = yFrac(lvl);
      ui.lvl.style.transform = `scaleY(${(1 - yl).toFixed(3)})`;
      const yu = yFrac(lvl + up); const yd = yFrac(lvl + dn);
      ui.up.style.top = `${(yu * FADER_H).toFixed(1)}px`; ui.up.style.height = `${Math.max(0, (yl - yu) * FADER_H).toFixed(1)}px`;
      ui.dn.style.top = `${(yl * FADER_H).toFixed(1)}px`; ui.dn.style.height = `${Math.max(0, (yd - yl) * FADER_H).toFixed(1)}px`;
      const g = value(band.id);
      if (shown.get(band.id) !== g) {
        shown.set(band.id, g);
        const p = spec.get(band.id)!;
        ui.gain.style.top = `${((1 - (g - p.min) / (p.max - p.min)) * (FADER_H - 2)).toFixed(1)}px`;
        ui.val.textContent = `${g > 0 ? '+' : ''}${g.toFixed(1)}`;
      }
    });
    const o = Math.min(1, meters.out);
    outBar.style.transform = `scaleX(${o.toFixed(3)})`;
    outBar.classList.toggle('hot', o > 0.95);
    PRESETS.forEach((pr, i) => presetButtons[i]!.classList.toggle('on', Object.entries(pr.values).every(([id, v]) => value(id) === v)));
  };
  requestAnimationFrame(frame);
}

runDevice(definition, { surface });
