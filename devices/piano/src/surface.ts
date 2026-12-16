import { formatParam, type ParamSpec, type SurfaceApi } from '@wubl/device';
import { definition } from './device.ts';
import { matchPreset } from './presets.ts';
import { HIGHEST, LOWEST, NO_DAMPER } from './scale.ts';

/**
 * The surface: twenty factory pianos (the eight FELT models of LI-001 §7.9 among them), eight
 * character knobs, the keyboard (keys light as they are struck; the undamped top octave and a half is marked) and the three pedals. Every control goes
 * through `api.setParam`, so the shell schedules it, records it as automation when armed, and
 * echoes it back: these controls, the encoders and PARAMS stay in step. Controls take the pointer,
 * not the keyboard (the studio keeps the keyboard for shortcuts and note keys).
 */

const W = 720; const H = 300;
const C = { ground: '#0B0A09', panel: '#131210', cell: '#1A1815', line: '#26231F', line2: '#332F29', text: '#F1EBE0', muted: '#9C958A', ivory: '#E8DCC4', amber: '#FFB36B', ebony: '#121110' };
const KNOBS: readonly { id: string; key?: string }[] = [
  { id: 'warmth', key: 'Q' }, { id: 'felt', key: 'W' }, { id: 'size', key: 'E' }, { id: 'bloom', key: 'R' },
  { id: 'res' }, { id: 'distance' }, { id: 'air' }, { id: 'age' },
];

const CSS = `
*{box-sizing:border-box;margin:0;padding:0}
.gp{width:${W}px;height:${H}px;background:${C.ground};color:${C.text};font:600 11px/1 ui-monospace,Menlo,monospace;user-select:none;-webkit-user-select:none;display:grid;grid-template-rows:26px 72px 78px minmax(0,1fr);gap:6px;padding:6px 10px 8px}
.top{display:flex;align-items:center;gap:10px;min-width:0}
.name{color:${C.ivory};letter-spacing:.14em}
.pre{color:${C.amber};white-space:nowrap}
.note{color:${C.muted};font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.presets{display:grid;grid-template-columns:repeat(7,1fr);gap:4px}
button{font:inherit;font-size:9px;letter-spacing:-.04em;color:${C.muted};background:${C.cell};border:1px solid ${C.line2};border-radius:3px;padding:0 2px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
button:hover{color:${C.text}}
button.on{color:${C.ground};background:${C.ivory};border-color:${C.ivory}}
.knobs{display:grid;grid-template-columns:repeat(8,1fr);gap:4px}
.knob{display:grid;grid-template-rows:44px 12px 12px;justify-items:center;align-items:center;background:${C.panel};border:1px solid ${C.line};border-radius:3px;cursor:ns-resize;touch-action:none;padding-top:3px}
.knob .k{color:${C.muted};font-size:9.5px;letter-spacing:.04em}
.knob .v{color:${C.text}}
.bottom{display:grid;grid-template-columns:1fr 128px;gap:8px;min-height:0;height:100%;overflow:hidden}
.kb{position:relative;min-height:0;background:${C.panel};border:1px solid ${C.line};border-radius:3px;overflow:hidden}
canvas{position:absolute;inset:0;display:block;width:100%;height:100%}
.pedals{display:grid;grid-template-columns:repeat(3,1fr);gap:4px}
.pedal{display:grid;grid-template-rows:1fr 12px;gap:3px;cursor:ns-resize;touch-action:none;justify-items:center}
.pedal .bar{position:relative;width:100%;background:${C.panel};border:1px solid ${C.line};border-radius:3px;overflow:hidden}
.pedal .fill{position:absolute;left:0;right:0;bottom:0;background:${C.amber};opacity:.85;transform-origin:bottom}
.pedal .k{color:${C.muted};font-size:9.5px}
`;

const SVG = 'http://www.w3.org/2000/svg';
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e;
};
function arc(cx: number, cy: number, r: number, from: number, to: number): string {
  const p = (a: number) => { const t = ((a - 90) * Math.PI) / 180; return `${(cx + r * Math.cos(t)).toFixed(2)} ${(cy + r * Math.sin(t)).toFixed(2)}`; };
  return `M ${p(from)} A ${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${p(to)}`;
}
const BLACK = new Set([1, 3, 6, 8, 10]);

export function surface(root: HTMLElement, api: SurfaceApi): void {
  const spec = new Map<string, ParamSpec>(definition.params.map((p) => [p.id, p]));
  const value = (id: string): number => api.view().params[id] ?? spec.get(id)!.default;
  const set = (id: string, v: number): void => {
    const p = spec.get(id)!;
    v = Math.max(p.min, Math.min(p.max, v));
    v = p.step ? Math.round(v / p.step) * p.step : Math.round(v * 10) / 10;
    if (v !== value(id)) api.setParam(id, v);
  };
  const style = el('style'); style.textContent = CSS; document.head.append(style);
  const gp = el('div', 'gp'); root.append(gp);

  const draggable = (target: HTMLElement, id: string, span: number): void => {
    const p = spec.get(id)!;
    let from = 0; let start = 0; let active = false;
    target.dataset.param = id;
    target.addEventListener('pointerdown', (e) => { active = true; from = e.clientY; start = value(id); target.setPointerCapture(e.pointerId); e.preventDefault(); });
    target.addEventListener('pointermove', (e) => { if (active) set(id, start + ((from - e.clientY) / span) * (p.max - p.min)); });
    const end = (): void => { active = false; };
    target.addEventListener('pointerup', end); target.addEventListener('pointercancel', end);
    target.addEventListener('dblclick', () => set(id, p.default));
    target.addEventListener('wheel', (e) => { e.preventDefault(); set(id, value(id) - (Math.sign(e.deltaY) * (p.max - p.min)) / 50); }, { passive: false });
  };

  // Header: name, the preset in use (or EDITED), its description.
  const top = el('div', 'top'); gp.append(top);
  top.append(el('span', 'name', 'PIANO'));
  const pre = el('span', 'pre'); const note = el('span', 'note');
  top.append(pre, note);

  // Factory pianos: a click sets every parameter (a complete instrument). The same list the shell gets in hello.
  const PRESETS = definition.presets ?? [];
  const grid = el('div', 'presets'); gp.append(grid);
  const buttons = PRESETS.map((pr) => {
    const b = el('button', '', pr.name); b.type = 'button'; b.dataset.preset = pr.name; b.title = pr.note ?? '';
    b.addEventListener('click', () => { for (const [id, v] of Object.entries(pr.values)) if (v !== value(id)) api.setParam(id, v); });
    grid.append(b); return b;
  });

  const knobBox = el('div', 'knobs'); gp.append(knobBox);
  const knobs = KNOBS.map((k) => {
    const box = el('div', 'knob'); knobBox.append(box);
    const svg = document.createElementNS(SVG, 'svg'); svg.setAttribute('width', '42'); svg.setAttribute('height', '42'); svg.setAttribute('viewBox', '0 0 42 42');
    const track = document.createElementNS(SVG, 'path'); track.setAttribute('d', arc(21, 21, 16, -135, 135));
    track.setAttribute('fill', 'none'); track.setAttribute('stroke', C.line2); track.setAttribute('stroke-width', '4'); track.setAttribute('stroke-linecap', 'round');
    const fill = document.createElementNS(SVG, 'path');
    fill.setAttribute('fill', 'none'); fill.setAttribute('stroke', C.ivory); fill.setAttribute('stroke-width', '4'); fill.setAttribute('stroke-linecap', 'round');
    svg.append(track, fill); box.append(svg);
    box.append(el('span', 'k', spec.get(k.id)!.name));
    const v = el('span', 'v'); box.append(v);
    draggable(box, k.id, 140);
    return { id: k.id, fill, v };
  });

  const bottom = el('div', 'bottom'); gp.append(bottom);
  const kb = el('div', 'kb'); bottom.append(kb);
  const canvas = el('canvas'); kb.append(canvas);
  const pedals = el('div', 'pedals'); bottom.append(pedals);
  const pedalUi = (['soft', 'sost', 'pedal'] as const).map((id) => {
    const box = el('div', 'pedal'); pedals.append(box);
    const bar = el('div', 'bar'); const fill = el('div', 'fill'); bar.append(fill); box.append(bar);
    box.append(el('span', 'k', id === 'soft' ? 'U.C.' : id === 'sost' ? 'SOST' : 'SUS'));
    if (id === 'sost') {
      box.style.cursor = 'pointer'; box.dataset.param = id;
      box.addEventListener('click', () => set('sost', value('sost') >= 0.5 ? 0 : 1));
    } else draggable(box, id, 80);
    return { id, fill };
  });

  // Keyboard: 52 white keys; a struck key glows and fades; the top keys without dampers are marked.
  const ctx = canvas.getContext('2d');
  const drawKeys = (now: number): void => {
    if (!ctx) return;
    const r = canvas.getBoundingClientRect();
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(r.width * dpr)); const h = Math.max(1, Math.round(r.height * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    ctx.clearRect(0, 0, w, h);
    const whites: number[] = []; for (let n = LOWEST; n <= HIGHEST; n++) if (!BLACK.has(n % 12)) whites.push(n);
    const kw = (w - 8 * dpr) / whites.length; const x0 = 4 * dpr; const y0 = 14 * dpr; const kh = h - y0 - 4 * dpr;
    const act = api.view().activity;
    const glow = (n: number): number => { const t = act.get(n); return t === undefined ? 0 : Math.max(0, 1 - (now - t) / 1900); };
    const sus = value('pedal') / 100;
    // Damper rail: lifted by the sustain pedal; the undamped top section always clear.
    ctx.fillStyle = C.line2; ctx.fillRect(x0, 4 * dpr, w - 8 * dpr, 4 * dpr);
    ctx.fillStyle = C.amber; ctx.globalAlpha = 0.25 + 0.75 * sus; ctx.fillRect(x0, 4 * dpr, (w - 8 * dpr) * sus, 4 * dpr); ctx.globalAlpha = 1;
    const nd = whites.findIndex((n) => n >= NO_DAMPER);
    ctx.fillStyle = C.muted; ctx.fillRect(x0 + nd * kw, 10 * dpr, (whites.length - nd) * kw, 1 * dpr);
    whites.forEach((n, i) => {
      const g = glow(n);
      ctx.fillStyle = g > 0 ? mixColor(C.ivory, C.amber, g) : C.ivory;
      ctx.fillRect(x0 + i * kw + 0.5 * dpr, y0, kw - 1 * dpr, kh);
    });
    for (let n = LOWEST; n <= HIGHEST; n++) {
      if (!BLACK.has(n % 12)) continue;
      const i = whites.findIndex((m) => m > n);
      const g = glow(n);
      ctx.fillStyle = g > 0 ? mixColor(C.ebony, C.amber, g) : C.ebony;
      ctx.fillRect(x0 + i * kw - kw * 0.29, y0, kw * 0.58, kh * 0.6);
    }
  };

  let visible = true;
  if (typeof IntersectionObserver !== 'undefined') new IntersectionObserver((es) => { visible = es.some((e) => e.isIntersecting); }).observe(gp);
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
      k.fill.setAttribute('d', u > 0.004 ? arc(21, 21, 16, -135, -135 + 270 * u) : '');
      k.v.textContent = formatParam(p, x);
    }
    for (const pu of pedalUi) {
      const p = spec.get(pu.id)!; const u = (value(pu.id) - p.min) / (p.max - p.min);
      pu.fill.style.transform = `scaleY(${u.toFixed(3)})`; pu.fill.style.height = '100%';
    }
    const values = api.view().params;
    const m = matchPreset(values);
    PRESETS.forEach((pr, i) => buttons[i]!.classList.toggle('on', pr.name === m?.name));
    pre.textContent = m ? m.name : 'EDITED';
    note.textContent = m ? m.note : 'Changed from a factory piano. Save it as a preset in the module header.';
    drawKeys(now);
  };
  requestAnimationFrame(frame);
}

function mixColor(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16)); const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `rgb(${pa.map((x, i) => Math.round(x + (pb[i]! - x) * t)).join(',')})`;
}
