import { formatParam, runDevice, type ParamSpec, type SurfaceApi } from '@wubl/device/flow';
import { definition, meters } from './device.ts';

/**
 * The surface: IN and OUT peak meters with the ceiling marked across both, a gain-reduction meter hanging from
 * the top (with its recent maximum), four knobs, and a loudness panel (momentary, short-term, integrated LUFS;
 * click it to restart integrated). Controls take the pointer, not the keyboard. Drag knobs up or down, scroll to
 * nudge, double-click to reset.
 */

const W = 480; const H = 240;
const C = { ground: '#0A0A0C', panel: '#0F0F12', cell: '#16161B', line: '#22222A', line2: '#2A2A32', text: '#EDEDF0', muted: '#9A9AA6', blue: '#3D7BFF', green: '#1FD18A', white: '#F4F4F4', orange: '#FF6B1A', pink: '#FF3D7F' };
const DB_LO = -48; const GR_LO = -24;
const METER_H = 176;
const KNOBS = [{ id: 'input', color: C.orange }, { id: 'ceiling', color: C.pink }, { id: 'release', color: C.green }, { id: 'mix', color: C.blue }];

const CSS = `
*{box-sizing:border-box;margin:0;padding:0}
.lm{width:${W}px;height:${H}px;background:${C.ground};color:${C.text};font:600 11px/1 ui-monospace,Menlo,monospace;user-select:none;-webkit-user-select:none;display:grid;grid-template-rows:28px 1fr;padding:0 10px 8px}
.top{display:flex;align-items:center;gap:8px}
.name{color:${C.pink};letter-spacing:.06em;margin-right:auto}
.tp{color:${C.muted}}
.tp b{color:${C.text}}
.body{display:grid;grid-template-columns:repeat(3,34px) 1fr 118px;gap:6px;min-height:0}
.col{display:grid;grid-template-rows:${METER_H}px 14px 12px;gap:2px}
.m{position:relative;background:${C.panel};border:1px solid ${C.line};overflow:hidden}
.m .grid{position:absolute;left:0;right:0;height:1px;background:${C.line}}
.m i{position:absolute;left:6px;right:6px;bottom:0;height:100%;transform-origin:bottom;transform:scaleY(0)}
.m.gr i{top:0;bottom:auto;transform-origin:top;background:${C.orange}}
.m .ceil{position:absolute;left:0;right:0;height:0;border-top:2px solid ${C.pink}}
.m .hold{position:absolute;left:3px;right:3px;height:2px;background:${C.white}}
.col .lab{color:${C.text};text-align:center}
.col .val{color:${C.muted};text-align:center;font-size:10px}
.knobs{display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;gap:4px;padding-left:4px}
.knob{display:grid;grid-template-rows:1fr auto auto;justify-items:center;align-items:center;gap:3px;cursor:ns-resize;touch-action:none;background:${C.panel};border:1px solid ${C.line};border-radius:3px;padding:4px 2px}
.knob .k{color:${C.muted}}
.knob .v{color:${C.text};font-size:12px}
.lufs{display:grid;grid-template-rows:auto 1fr 1fr 1fr;gap:4px;background:${C.panel};border:1px solid ${C.line};border-radius:3px;padding:6px 8px;cursor:pointer}
.lufs .h{color:${C.muted};display:flex;justify-content:space-between}
.lufs .row{display:grid;gap:3px;align-content:center}
.lufs .row span{color:${C.muted};font-size:10px}
.lufs .row b{font-size:18px;color:${C.text};font-weight:600}
.lufs .row.big b{font-size:24px;color:${C.green}}
`;

const SVG = 'http://www.w3.org/2000/svg';
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e;
};
/** 0 at the top (0 dB), 1 at the bottom. */
const yFrac = (d: number, lo = DB_LO): number => Math.max(0, Math.min(1, d / lo));
function arc(cx: number, cy: number, r: number, from: number, to: number): string {
  const p = (a: number) => { const t = ((a - 90) * Math.PI) / 180; return `${(cx + r * Math.cos(t)).toFixed(2)} ${(cy + r * Math.sin(t)).toFixed(2)}`; };
  return `M ${p(from)} A ${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${p(to)}`;
}
const lu = (v: number): string => (v <= -70 ? '—' : v.toFixed(1));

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
  const lm = el('div', 'lm'); root.append(lm);

  const draggable = (target: HTMLElement, id: string, span: number): void => {
    const p = spec.get(id)!;
    let from = 0; let start = 0; let active = false;
    target.dataset.param = id;
    target.addEventListener('pointerdown', (e) => { active = true; from = e.clientY; start = value(id); target.setPointerCapture(e.pointerId); e.preventDefault(); });
    target.addEventListener('pointermove', (e) => { if (active) set(id, start + ((from - e.clientY) / span) * (p.max - p.min)); });
    const end = (): void => { active = false; };
    target.addEventListener('pointerup', end); target.addEventListener('pointercancel', end);
    target.addEventListener('dblclick', () => set(id, p.default));
    target.addEventListener('wheel', (e) => { e.preventDefault(); set(id, value(id) - Math.sign(e.deltaY) * (p.max - p.min) / 60); }, { passive: false });
  };

  const top = el('div', 'top'); lm.append(top);
  top.append(el('span', 'name', 'LIMIT'));
  const tp = el('span', 'tp'); top.append(tp);

  const body = el('div', 'body'); lm.append(body);
  const meter = (name: string, gr = false) => {
    const col = el('div', 'col'); body.append(col);
    const m = el('div', gr ? 'm gr' : 'm'); col.append(m);
    const lo = gr ? GR_LO : DB_LO;
    for (let d = gr ? -6 : -12; d > lo; d -= gr ? 6 : 12) { const g = el('div', 'grid'); g.style.top = `${yFrac(d, lo) * 100}%`; m.append(g); }
    const bar = el('i'); m.append(bar);
    const ceil = el('div', 'ceil'); const hold = el('div', 'hold');
    if (!gr) m.append(ceil); else m.append(hold);
    col.append(el('div', 'lab', name));
    const val = el('div', 'val'); col.append(val);
    return { bar, ceil, hold, val };
  };
  const mIn = meter('IN'); const mGr = meter('GR', true); const mOut = meter('OUT');
  mIn.bar.style.background = C.muted; mOut.bar.style.background = C.text;
  draggable(mOut.ceil.parentElement!.parentElement!, 'ceiling', METER_H * 2);

  const knobBox = el('div', 'knobs'); body.append(knobBox);
  const knobs = KNOBS.map((k) => {
    const box = el('div', 'knob'); knobBox.append(box);
    const svg = document.createElementNS(SVG, 'svg'); svg.setAttribute('width', '40'); svg.setAttribute('height', '40'); svg.setAttribute('viewBox', '0 0 48 48');
    const track = document.createElementNS(SVG, 'path'); track.setAttribute('d', arc(24, 24, 18, -135, 135));
    track.setAttribute('fill', 'none'); track.setAttribute('stroke', C.line2); track.setAttribute('stroke-width', '5'); track.setAttribute('stroke-linecap', 'round');
    const fill = document.createElementNS(SVG, 'path');
    fill.setAttribute('fill', 'none'); fill.setAttribute('stroke', k.color); fill.setAttribute('stroke-width', '5'); fill.setAttribute('stroke-linecap', 'round');
    const dot = document.createElementNS(SVG, 'circle'); dot.setAttribute('r', '3'); dot.setAttribute('fill', k.color);
    svg.append(track, fill, dot); box.append(svg);
    box.append(el('span', 'k', spec.get(k.id)!.name));
    const v = el('span', 'v'); box.append(v);
    draggable(box, k.id, 140);
    return { id: k.id, fill, dot, v };
  });

  const loud = el('div', 'lufs'); body.append(loud);
  loud.title = 'Click to restart integrated loudness';
  const head = el('div', 'h'); head.append(el('span', '', 'LUFS'), el('span', '', '↺')); loud.append(head);
  const row = (name: string, big = false) => { const r = el('div', big ? 'row big' : 'row'); r.append(el('span', '', name)); const b = el('b'); r.append(b); loud.append(r); return b; };
  const lI = row('INTEGRATED', true); const lS = row('SHORT-TERM'); const lM = row('MOMENTARY');
  loud.addEventListener('click', () => { meters.resetLoudness = true; meters.grMax = 0; });

  let visible = true;
  if (typeof IntersectionObserver !== 'undefined') new IntersectionObserver((es) => { visible = es.some((e) => e.isIntersecting); }).observe(lm);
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
      const p = spec.get(k.id)!;
      const u = p.curve === 'exp' ? Math.log(x / p.min) / Math.log(p.max / p.min) : (x - p.min) / (p.max - p.min);
      const a = -135 + 270 * u;
      k.fill.setAttribute('d', u > 0.004 ? arc(24, 24, 18, -135, a) : '');
      const t = ((a - 90) * Math.PI) / 180;
      k.dot.setAttribute('cx', (24 + 9 * Math.cos(t)).toFixed(2)); k.dot.setAttribute('cy', (24 + 9 * Math.sin(t)).toFixed(2));
      k.v.textContent = formatParam(p, x);
    }
    const ceil = value('ceiling');
    for (const m of [mIn, mOut]) m.ceil.style.top = `${(yFrac(ceil) * METER_H).toFixed(1)}px`;
    mIn.bar.style.transform = `scaleY(${(1 - yFrac(meters.inPeak)).toFixed(3)})`;
    mOut.bar.style.transform = `scaleY(${(1 - yFrac(meters.outPeak)).toFixed(3)})`;
    mGr.bar.style.transform = `scaleY(${yFrac(meters.gr, GR_LO).toFixed(3)})`;
    mGr.hold.style.top = `${(yFrac(meters.grMax, GR_LO) * (METER_H - 2)).toFixed(1)}px`;
    mIn.val.textContent = lu(meters.inPeak); mOut.val.textContent = lu(meters.outPeak); mGr.val.textContent = meters.gr < -0.05 ? meters.gr.toFixed(1) : '0.0';
    tp.innerHTML = `CEILING <b>${ceil.toFixed(1)} dBTP</b> · GR MAX <b>${meters.grMax.toFixed(1)}</b>`;
    lI.textContent = lu(meters.integrated); lS.textContent = lu(meters.shortTerm); lM.textContent = lu(meters.momentary);
  };
  requestAnimationFrame(frame);
}

runDevice(definition, { surface });
