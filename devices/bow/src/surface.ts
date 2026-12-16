import { formatParam, type ParamSpec, type SurfaceApi } from '@wubl/device';
import { definition, live, noteName } from './device.ts';
import { PRESETS, matchPreset } from './presets.ts';

/**
 * The surface: twelve factory instruments, eight playing knobs, and every player's bow (§8.4): where on
 * the bow it is (frog at the left, tip at the right), which way it moves, the string and note under it.
 * Every control goes through `api.setParam`, so the shell schedules it, records it as automation when
 * armed, and echoes it back: these controls, the encoders and PARAMS stay in step.
 */

const W = 720; const H = 300;
const C = { ground: '#0B0A09', panel: '#131210', cell: '#1A1815', line: '#26231F', line2: '#332F29', text: '#F1EBE0', muted: '#9C958A', wood: '#C9895B', amber: '#FFB36B', hair: '#E8DCC4' };
const KNOBS = ['dynamic', 'vibrato', 'bowpos', 'pressure', 'speed', 'warmth', 'legato', 'distance'] as const;
const STRINGS = ['I', 'II', 'III', 'IV'];
const SHORT: Record<string, string> = { violin: 'VLN', viola: 'VLA', cello: 'VC', bass: 'CB' };

const CSS = `
*{box-sizing:border-box;margin:0;padding:0}
.gb{width:${W}px;height:${H}px;background:${C.ground};color:${C.text};font:600 11px/1 ui-monospace,Menlo,monospace;user-select:none;-webkit-user-select:none;display:grid;grid-template-rows:22px 46px 74px minmax(0,1fr);gap:6px;padding:6px 10px 8px}
.top{display:flex;align-items:center;gap:10px;min-width:0}
.name{color:${C.wood};letter-spacing:.14em}
.pre{color:${C.amber};white-space:nowrap}
.note{color:${C.muted};font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.presets{display:grid;grid-template-columns:repeat(6,1fr);gap:4px}
button{font:inherit;font-size:10px;color:${C.muted};background:${C.cell};border:1px solid ${C.line2};border-radius:3px;padding:0 4px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
button:hover{color:${C.text}}
button.on{color:${C.ground};background:${C.wood};border-color:${C.wood}}
.knobs{display:grid;grid-template-columns:repeat(8,1fr);gap:4px}
.knob{display:grid;grid-template-rows:42px 12px 12px;justify-items:center;align-items:center;background:${C.panel};border:1px solid ${C.line};border-radius:3px;cursor:ns-resize;touch-action:none;padding-top:2px}
.knob .k{color:${C.muted};font-size:9.5px;letter-spacing:.04em}
.knob .v{color:${C.text}}
.bows{position:relative;min-height:0;background:${C.panel};border:1px solid ${C.line};border-radius:3px;overflow:hidden}
canvas{position:absolute;inset:0;display:block;width:100%;height:100%}
`;

const SVG = 'http://www.w3.org/2000/svg';
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e;
};
function arc(cx: number, cy: number, r: number, from: number, to: number): string {
  const p = (a: number) => { const t = ((a - 90) * Math.PI) / 180; return `${(cx + r * Math.cos(t)).toFixed(2)} ${(cy + r * Math.sin(t)).toFixed(2)}`; };
  return `M ${p(from)} A ${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${p(to)}`;
}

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
  const gb = el('div', 'gb'); root.append(gb);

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

  const top = el('div', 'top'); gb.append(top);
  top.append(el('span', 'name', 'BOW'));
  const pre = el('span', 'pre'); const note = el('span', 'note');
  top.append(pre, note);

  // Factory instruments: a click sets every parameter (a complete instrument).
  const grid = el('div', 'presets'); gb.append(grid);
  const buttons = PRESETS.map((pr) => {
    const b = el('button', '', pr.name); b.type = 'button'; b.dataset.preset = pr.name; b.title = pr.note;
    b.addEventListener('click', () => { for (const [id, v] of Object.entries(pr.values)) if (v !== value(id)) api.setParam(id, v); });
    grid.append(b); return b;
  });

  const knobBox = el('div', 'knobs'); gb.append(knobBox);
  const knobs = KNOBS.map((id) => {
    const box = el('div', 'knob'); knobBox.append(box);
    const svg = document.createElementNS(SVG, 'svg'); svg.setAttribute('width', '40'); svg.setAttribute('height', '40'); svg.setAttribute('viewBox', '0 0 42 42');
    const track = document.createElementNS(SVG, 'path'); track.setAttribute('d', arc(21, 21, 16, -135, 135));
    track.setAttribute('fill', 'none'); track.setAttribute('stroke', C.line2); track.setAttribute('stroke-width', '4'); track.setAttribute('stroke-linecap', 'round');
    const fill = document.createElementNS(SVG, 'path');
    fill.setAttribute('fill', 'none'); fill.setAttribute('stroke', C.wood); fill.setAttribute('stroke-width', '4'); fill.setAttribute('stroke-linecap', 'round');
    svg.append(track, fill); box.append(svg);
    box.append(el('span', 'k', spec.get(id)!.name));
    const v = el('span', 'v'); box.append(v);
    draggable(box, id, 140);
    return { id, fill, v };
  });

  // The bows: one lane per player (a section shows every desk), frog left, tip right.
  const bows = el('div', 'bows'); gb.append(bows);
  const canvas = el('canvas'); bows.append(canvas);
  const ctx = canvas.getContext('2d');
  const drawBows = (): void => {
    if (!ctx) return;
    const r = canvas.getBoundingClientRect();
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(r.width * dpr)); const h = Math.max(1, Math.round(r.height * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    ctx.clearRect(0, 0, w, h);
    const n = Math.max(1, live.players);
    const cols = n > 8 ? 2 : 1; const rows = Math.ceil(n / cols);
    const cw = w / cols; const rh = h / rows;
    ctx.font = `${Math.round(Math.min(10, rh * 0.45) * dpr)}px ui-monospace,Menlo,monospace`;
    ctx.textBaseline = 'middle';
    for (let i = 0; i < n; i++) {
      const x0 = (i % cols) * cw; const y = Math.floor(i / cols) * rh + rh / 2;
      const lab = 46 * dpr; const tail = 74 * dpr;
      const bx = x0 + lab; const bw = cw - lab - tail - 8 * dpr;
      const fam = live.family[i] ?? 'cello';
      ctx.fillStyle = C.muted; ctx.textAlign = 'left';
      ctx.fillText(`${SHORT[fam] ?? fam} ${i + 1}`, x0 + 6 * dpr, y);
      const on = live.bowing[i] === 1;
      // The stick (wood) and the hair.
      ctx.fillStyle = C.line2; ctx.fillRect(bx, y - 1.5 * dpr, bw, 3 * dpr);
      ctx.fillStyle = on ? C.hair : C.line2; ctx.globalAlpha = on ? 0.9 : 0.6; ctx.fillRect(bx, y + 2 * dpr, bw, 1 * dpr); ctx.globalAlpha = 1;
      ctx.fillStyle = C.wood; ctx.fillRect(bx - 3 * dpr, y - 4 * dpr, 6 * dpr, 8 * dpr); // frog
      // The contact point and the direction it moves.
      const px = bx + bw * Math.max(0, Math.min(1, live.pos[i]!));
      ctx.fillStyle = on ? C.amber : C.muted;
      ctx.beginPath(); ctx.arc(px, y, (on ? 4 : 3) * dpr, 0, 2 * Math.PI); ctx.fill();
      if (on) {
        const d = live.dir[i]! > 0 ? 1 : -1; const ax = px + d * 10 * dpr;
        ctx.beginPath(); ctx.moveTo(ax, y); ctx.lineTo(ax - d * 5 * dpr, y - 4 * dpr); ctx.lineTo(ax - d * 5 * dpr, y + 4 * dpr); ctx.closePath(); ctx.fill();
      }
      ctx.textAlign = 'right'; ctx.fillStyle = on ? C.text : C.muted;
      const s = live.string[i]!; const nn = live.note[i]!;
      ctx.fillText(on && nn >= 0 ? `${live.dir[i]! > 0 ? '⊓' : 'V'} ${STRINGS[3 - s] ?? ''} ${noteName(nn)}` : '—', x0 + cw - 6 * dpr, y);
    }
  };

  let visible = true;
  if (typeof IntersectionObserver !== 'undefined') new IntersectionObserver((es) => { visible = es.some((e) => e.isIntersecting); }).observe(gb);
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
    const m = matchPreset(api.view().params);
    PRESETS.forEach((pr, i) => buttons[i]!.classList.toggle('on', pr === m));
    pre.textContent = m ? m.name : 'EDITED';
    note.textContent = m ? m.note : 'Changed from a factory instrument. Save it as a preset in the module header.';
    drawBows();
  };
  requestAnimationFrame(frame);
}
