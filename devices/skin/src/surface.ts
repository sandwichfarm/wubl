import { formatParam, type ParamSpec, type SurfaceApi } from '@wubl/device';
import { definition } from './device.ts';
import { BASE, VOICES } from './params.ts';
import { PRESETS, matchPreset } from './presets.ts';

/**
 * The surface: the eleven factory kits, twenty pads that light as the drummer plays them, and four
 * sliders for what is reached for most while a groove plays: the hi-hat OPENING (automatable, so a
 * pattern can open over eight bars), the POCKET, the drummer's ENERGY and the ROOM. Every control goes
 * through `api.setParam`, so the shell schedules, records and echoes it. Pads only show activity: the
 * studio keeps the keyboard and the pointer for notes.
 */

const W = 720; const H = 300;
const C = { ground: '#0C0A08', panel: '#15120F', cell: '#1C1814', line: '#2A241E', line2: '#3A3129', text: '#F2EADF', muted: '#A0968A', skin: '#E9D8BF', amber: '#E0A25E' };
const SLIDERS = ['open', 'pocket', 'energy', 'mic_room'] as const;

const CSS = `
*{box-sizing:border-box;margin:0;padding:0}
.sk{width:${W}px;height:${H}px;background:${C.ground};color:${C.text};font:600 11px/1 ui-monospace,Menlo,monospace;user-select:none;-webkit-user-select:none;display:grid;grid-template-rows:24px 46px minmax(0,1fr);gap:6px;padding:6px 10px 8px}
.top{display:flex;align-items:center;gap:10px;min-width:0}
.name{color:${C.skin};letter-spacing:.14em}
.pre{color:${C.amber};white-space:nowrap}
.note{color:${C.muted};font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.kits{display:grid;grid-template-columns:repeat(6,1fr);grid-auto-rows:20px;gap:4px}
button{font:inherit;font-size:10px;color:${C.muted};background:${C.cell};border:1px solid ${C.line2};border-radius:3px;padding:0 4px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
button:hover{color:${C.text}}
button.on{color:${C.ground};background:${C.skin};border-color:${C.skin}}
.bottom{display:grid;grid-template-columns:1fr 196px;gap:8px;min-height:0}
.pads{display:grid;grid-template-columns:repeat(5,1fr);grid-template-rows:repeat(4,1fr);gap:4px;pointer-events:none}
.pad{position:relative;background:${C.panel};border:1px solid ${C.line};border-radius:3px;overflow:hidden}
.pad .g{position:absolute;inset:0;background:${C.amber};opacity:0}
.pad .l{position:absolute;left:6px;bottom:5px;font-size:11px;color:${C.text}}
.pad .n{position:absolute;right:5px;top:4px;font-size:9px;color:${C.muted}}
.sliders{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}
.sl{display:grid;grid-template-rows:1fr 12px 12px;gap:3px;justify-items:center;cursor:ns-resize;touch-action:none}
.sl .bar{position:relative;width:100%;background:${C.panel};border:1px solid ${C.line};border-radius:3px;overflow:hidden}
.sl .fill{position:absolute;left:0;right:0;bottom:0;height:100%;background:${C.amber};opacity:.85;transform-origin:bottom}
.sl .k{color:${C.muted};font-size:9.5px}
.sl .v{color:${C.text};font-size:9.5px}
`;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e;
};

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
  const sk = el('div', 'sk'); root.append(sk);

  const top = el('div', 'top'); sk.append(top);
  top.append(el('span', 'name', 'SKIN'));
  const pre = el('span', 'pre'); const note = el('span', 'note');
  top.append(pre, note);

  // Factory kits: a click sets every parameter (a complete kit and drummer).
  const kits = el('div', 'kits'); sk.append(kits);
  const buttons = PRESETS.map((pr) => {
    const b = el('button', '', pr.name); b.type = 'button'; b.dataset.preset = pr.name; b.title = pr.note;
    b.addEventListener('click', () => { for (const [id, v] of Object.entries(pr.values)) if (v !== value(id)) api.setParam(id, v); });
    kits.append(b); return b;
  });

  const bottom = el('div', 'bottom'); sk.append(bottom);
  const padBox = el('div', 'pads'); bottom.append(padBox);
  const pads = VOICES.map((name, i) => {
    const pad = el('div', 'pad'); const g = el('div', 'g'); pad.append(g, el('div', 'l', name), el('div', 'n', String(BASE + i)));
    padBox.append(pad);
    return { g, lit: -1 };
  });
  const sliderBox = el('div', 'sliders'); bottom.append(sliderBox);
  const sliders = SLIDERS.map((id) => {
    const p = spec.get(id)!;
    const box = el('div', 'sl'); sliderBox.append(box);
    const bar = el('div', 'bar'); const fill = el('div', 'fill'); bar.append(fill); box.append(bar);
    box.append(el('span', 'k', id === 'mic_room' ? 'ROOM' : p.name));
    const v = el('span', 'v'); box.append(v);
    box.dataset.param = id;
    let from = 0; let start = 0; let active = false;
    box.addEventListener('pointerdown', (e) => { active = true; from = e.clientY; start = value(id); box.setPointerCapture(e.pointerId); e.preventDefault(); });
    box.addEventListener('pointermove', (e) => { if (active) set(id, start + ((from - e.clientY) / 150) * (p.max - p.min)); });
    const end = (): void => { active = false; };
    box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
    box.addEventListener('dblclick', () => set(id, p.default));
    return { id, p, fill, v };
  });

  let visible = true;
  if (typeof IntersectionObserver !== 'undefined') new IntersectionObserver((es) => { visible = es.some((e) => e.isIntersecting); }).observe(sk);
  let last = 0;
  const frame = (now: number): void => {
    requestAnimationFrame(frame);
    if (!visible || document.hidden || now - last < 30) return;
    last = now;
    const { activity, params } = api.view();
    for (let i = 0; i < pads.length; i++) {
      const t = activity.get(BASE + i);
      const k = t === undefined ? 0 : Math.max(0, 1 - (now - t) / 320);
      const q = Math.round(k * 20) / 20;
      if (q !== pads[i]!.lit) { pads[i]!.lit = q; pads[i]!.g.style.opacity = String(q * 0.85); }
    }
    for (const s of sliders) {
      const x = value(s.id); const u = (x - s.p.min) / (s.p.max - s.p.min);
      s.fill.style.transform = `scaleY(${u.toFixed(3)})`;
      s.v.textContent = formatParam(s.p, x);
    }
    const m = matchPreset(params);
    PRESETS.forEach((pr, i) => buttons[i]!.classList.toggle('on', pr === m));
    pre.textContent = m ? m.name : 'EDITED';
    note.textContent = m ? m.note : 'Changed from a factory kit. Save it as a preset in the module header.';
  };
  requestAnimationFrame(frame);
}
