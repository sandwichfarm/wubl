import type { SurfaceApi } from '@wubl/device';
import { live } from '../device.ts';
import { DEST, DEST_NAMES, FX, FX_ON, MATRIX_SLOTS, SOURCES, params } from '../params.ts';
import { PRESETS } from '../presets.ts';
import { envView, filterView, keyboardView, lfoView, wavetableView } from './graphs.ts';
import { C, CSS, Ui, el, hbar, knob, selector, srcColor, toggle, valueBox } from './kit.ts';

/**
 * prism's interface, laid out like Serum's: a header with presets, tabs and
 * MASTER; the OSC tab (SUB/NOISE, OSC A/B, FILTER, then the ENV/LFO strip and
 * VOICING); FX, MATRIX and GLOBAL tabs; macros and a keyboard along the bottom.
 * Drag any ⊕ handle (ENV, LFO, VELO, NOTE, RAND, MACRO) onto a knob to modulate it.
 */

const W = 1040; const H = 660;

const LAYOUT = `
.hd{position:absolute;left:0;top:0;right:0;height:36px;display:flex;align-items:center;gap:8px;padding:0 8px;border-bottom:1px solid ${C.line};background:${C.panel}}
.logo{font:900 14px/1 ui-monospace,Menlo,monospace;letter-spacing:.18em;color:${C.accent};margin-right:4px}
.pre{display:flex;align-items:center;gap:2px}
.pre .nm{width:190px;text-align:left;color:${C.text};font-weight:800;padding:4px 8px}
.tabs{display:flex;gap:2px;margin-left:10px}
.tabs button{padding:5px 12px;font-weight:800;letter-spacing:.1em}
.tabs button.on{background:${C.text};color:${C.ground};border-color:${C.text}}
.hd .sp{flex:1}
.vc{color:${C.muted}}
.body{position:absolute;left:0;top:36px;width:${W}px;height:574px}
.body>.tab{position:absolute;inset:0;display:none}
.body>.tab.on{display:block}
.ft{position:absolute;left:0;bottom:0;width:${W}px;height:50px;display:flex;align-items:center;gap:10px;padding:0 8px;border-top:1px solid ${C.line};background:${C.panel}}
.mac{display:flex;align-items:center;gap:4px}
.mac .knob{width:44px}
.abs{position:absolute}
.row{display:flex;align-items:flex-start;gap:2px}
.col{display:flex;flex-direction:column;gap:4px}
.osc .ph .sel .nm{width:96px}
.ksq{display:grid;grid-template-columns:repeat(5,56px);row-gap:6px;padding:6px 4px}
.ksq.k4{grid-template-columns:repeat(4,56px)}
.ksq.k3{grid-template-columns:repeat(3,60px)}
.ksq .knob{width:56px}
.mtabs{display:flex;gap:2px;padding:4px 6px;border-bottom:1px solid ${C.line}}
.mt{display:flex;align-items:center;gap:3px;padding:2px 3px 2px 6px;border:1px solid ${C.line2};border-radius:3px;background:${C.cell};color:${C.muted};cursor:pointer;font-weight:800}
.mt.on{color:${C.text};border-color:${C.text}}
.mt .src{width:15px;height:15px}
.mx{width:100%;border-collapse:collapse}
.mx td,.mx th{padding:3px 6px;border-bottom:1px solid ${C.line};text-align:left}
.mx th{color:${C.muted};font-weight:700;letter-spacing:.08em}
.mx button.pick{width:150px;text-align:left;color:${C.text};font-weight:800}
.mx tr.off button.pick{color:${C.dim}}
.fxg{position:absolute;inset:6px;display:grid;grid-template-columns:1fr 1fr;grid-template-rows:repeat(5,1fr);gap:6px}
.fxp .ph{cursor:grab}
.fxp .ph .grip{color:${C.dim};font-size:12px}
.fxp.dragging{opacity:.4}
.fxp.target{outline:2px solid ${C.accent}}
.fxp .ksq{padding:6px 8px}
.fxp .ksq .knob{width:76px}
.fxp.off .ksq{opacity:.45}
.route{display:flex;gap:2px}
.route .tg{width:20px}
.gl{padding:6px 10px;display:flex;gap:10px;flex-wrap:wrap}
.note{color:${C.muted};font-size:10px;line-height:1.5;padding:8px}
`;

function panel(title: string, x: number, y: number, w: number, h: number, power?: HTMLElement): { p: HTMLDivElement; head: HTMLDivElement } {
  const p = el('div', 'panel abs'); p.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
  const head = el('div', 'ph'); if (power) head.append(power); head.append(el('b', '', title)); p.append(head);
  return { p, head };
}
const box = (cls: string, ...kids: HTMLElement[]): HTMLDivElement => { const d = el('div', cls); d.append(...kids); return d; };

/** Where a source goes: each route's destination, its amount (drag) and ✕. */
function routesList(ui: Ui, src: number, bar = 110): HTMLDivElement {
  const list = el('div', 'col'); list.style.gap = '3px';
  let key = '';
  ui.frame.push(() => {
    const routes = ui.slots().filter((x) => x.src === src && x.dst > 0);
    const k = routes.map((r) => `${r.slot}:${r.dst}`).join(',');
    if (k === key) return; key = k;
    list.replaceChildren(...routes.map((r) => {
      const row = box('row', el('span', '', DEST_NAMES[r.dst]!), hbar(ui, `x${r.slot}amt`, bar));
      const x = el('button', '', '✕'); x.addEventListener('click', () => ui.clear(r.slot)); row.append(x);
      row.style.cssText = 'align-items:center;gap:6px;color:#EDEDF0'; (row.firstChild as HTMLElement).style.width = '82px';
      return row;
    }));
    if (!routes.length) list.append(el('span', 'note', `${SOURCES[src]} · no routes · drag its ⊕ onto a knob`));
  });
  return list;
}

export function surface(root: HTMLElement, api: SurfaceApi): void {
  const style = el('style'); style.textContent = CSS + LAYOUT; document.head.append(style);
  const pz = el('div', 'pz'); root.append(pz);
  const ui = new Ui(api, pz);

  // ---------------------------------------------------------------- header
  const hd = el('div', 'hd'); pz.append(hd);
  hd.append(el('span', 'logo', 'PRISM'));
  let preset = 0;
  const pre = el('div', 'pre');
  const pPrev = el('button', 'ar', '◀'); const pName = el('button', 'nm'); const pNext = el('button', 'ar', '▶');
  pre.append(pPrev, pName, pNext); hd.append(pre);
  const load = (i: number): void => {
    preset = (i + PRESETS.length) % PRESETS.length;
    const vals = PRESETS[preset]!.values;
    for (const p of params) ui.set(p.id, vals[p.id] ?? p.default);
  };
  pPrev.addEventListener('click', () => load(preset - 1));
  pNext.addEventListener('click', () => load(preset + 1));
  pName.addEventListener('click', (e) => { e.stopPropagation(); ui.menu(pName, PRESETS.map((p, i) => [p.name, () => load(i), i === preset]), 2); });
  pName.dataset.role = 'preset';
  ui.frame.push(() => {
    const vals = PRESETS[preset]!.values;
    const edited = params.some((p) => Math.abs(ui.get(p.id) - (vals[p.id] ?? p.default)) > 1e-9);
    const t = `${String(preset).padStart(2, '0')} ${PRESETS[preset]!.name}${edited ? ' *' : ''}`;
    if (pName.textContent !== t) pName.textContent = t;
  });

  const tabs = el('div', 'tabs'); hd.append(tabs);
  const body = el('div', 'body'); pz.append(body);
  const tabEls = new Map<string, HTMLDivElement>(); const tabBtns = new Map<string, HTMLButtonElement>();
  const show = (name: string): void => { for (const [k, t] of tabEls) t.classList.toggle('on', k === name); for (const [k, b] of tabBtns) b.classList.toggle('on', k === name); ui.closeMenu(); };
  for (const name of ['OSC', 'FX', 'MATRIX', 'GLOBAL']) {
    const b = el('button', '', name); b.dataset.tab = name; b.addEventListener('click', () => show(name)); tabs.append(b); tabBtns.set(name, b);
    const t = el('div', 'tab'); t.dataset.tab = name; body.append(t); tabEls.set(name, t);
  }
  hd.append(el('span', 'sp'));
  const vc = el('span', 'vc'); hd.append(vc);
  ui.live.push(() => { const t = `VOICES ${live.voices}`; if (vc.textContent !== t) vc.textContent = t; });
  const mk = knob(ui, 'master', 'MASTER', 30); mk.style.flexDirection = 'row'; mk.style.width = 'auto'; mk.style.gap = '4px'; hd.append(mk);

  // ---------------------------------------------------------------- OSC tab
  const osc = tabEls.get('OSC')!;
  // SUB
  {
    const { p } = panel('SUB', 6, 6, 170, 176, toggle(ui, 'subon', '', 'pw'));
    p.append(box('row', selector(ui, 'subshape')), );
    (p.lastChild as HTMLElement).style.padding = '6px';
    const k = box('ksq k3', knob(ui, 'suboct', 'OCT'), knob(ui, 'sublevel', 'LEVEL'), knob(ui, 'subpan', 'PAN'));
    p.append(k, box('row', toggle(ui, 'subdirect', 'DIRECT OUT')));
    (p.lastChild as HTMLElement).style.padding = '0 6px';
    osc.append(p);
  }
  // NOISE
  {
    const { p } = panel('NOISE', 6, 188, 170, 194, toggle(ui, 'noon', '', 'pw'));
    const r = box('row', selector(ui, 'nocolor')); r.style.padding = '6px'; p.append(r);
    p.append(box('ksq k3', knob(ui, 'nopitch', 'PITCH'), knob(ui, 'nolevel', 'LEVEL'), knob(ui, 'nopan', 'PAN')));
    const r2 = box('row', toggle(ui, 'nokey', 'KEYTRACK')); r2.style.padding = '0 6px'; p.append(r2);
    osc.append(p);
  }
  // OSC A, OSC B
  (['a', 'b'] as const).forEach((x, i) => {
    const X = x.toUpperCase();
    const { p, head } = panel(`OSC ${X}`, 182, 6 + i * 190, 570, 186, toggle(ui, `${x}on`, '', 'pw'));
    p.classList.add('osc');
    head.append(selector(ui, `${x}table`, 2), valueBox(ui, `${x}oct`, 'OCT'), valueBox(ui, `${x}semi`, 'SEM', x === 'a' ? DEST.APITCH : DEST.BPITCH), valueBox(ui, `${x}fine`, 'FIN'));
    head.style.height = '34px';
    const wt = wavetableView(ui, x, 268, 112); wt.style.cssText += ';position:absolute;left:6px;top:40px;border:1px solid #23232B;border-radius:3px';
    p.append(wt);
    const warp = box('row', el('span', '', 'WARP'), selector(ui, `${x}warp`, 2, 70)); warp.style.cssText = 'position:absolute;left:6px;top:158px;align-items:center;gap:6px;color:#8E8E9A';
    p.append(warp);
    const k = box('ksq', knob(ui, `${x}uni`, 'UNISON'), knob(ui, `${x}det`, 'DETUNE'), knob(ui, `${x}blend`, 'BLEND'), knob(ui, `${x}phase`, 'PHASE'), knob(ui, `${x}rand`, 'RAND'),
      knob(ui, `${x}pos`, 'WT POS', 40, C.white), knob(ui, `${x}wamt`, 'WARP'), knob(ui, `${x}pan`, 'PAN'), knob(ui, `${x}level`, 'LEVEL'));
    k.style.cssText = 'position:absolute;left:282px;top:38px';
    p.append(k);
    osc.append(p);
  });
  // FILTER
  {
    const { p, head } = panel('FILTER', 758, 6, 276, 376, toggle(ui, 'fon', '', 'pw'));
    head.append(selector(ui, 'ftype', 3, 70));
    const route = box('route', toggle(ui, 'fa', 'A'), toggle(ui, 'fb', 'B'), toggle(ui, 'fn', 'N'), toggle(ui, 'fs', 'S'));
    const r = box('row', el('span', '', 'ROUTE'), route); r.style.cssText = 'padding:6px;align-items:center;gap:8px;color:#8E8E9A'; p.append(r);
    const fv = filterView(ui, '', 262, 118); fv.style.cssText += ';margin:0 6px;border:1px solid #23232B;border-radius:3px'; p.append(fv);
    p.append(box('ksq k3', knob(ui, 'fcut', 'CUTOFF', 46, C.green), knob(ui, 'fres', 'RES', 46, C.green), knob(ui, 'fpan', 'PAN', 46, C.green),
      knob(ui, 'fdrive', 'DRIVE', 46, C.green), knob(ui, 'fvar', 'VAR', 46, C.green), knob(ui, 'fmix', 'MIX', 46, C.green), knob(ui, 'fkey', 'KEYTRK', 46, C.green)));
    (p.lastChild as HTMLElement).style.cssText = 'padding:8px 30px;row-gap:8px';
    osc.append(p);
  }
  // MOD strip: ENV 1-3, LFO 1-4 editors; VELO, NOTE, RAND handles.
  {
    const { p } = panel('', 6, 388, 752, 180);
    p.querySelector('.ph')!.remove();
    const mt = el('div', 'mtabs'); p.append(mt);
    const ed = el('div', ''); ed.style.cssText = 'position:relative;height:150px'; p.append(ed);
    let cur = 'ENV 1';
    const editors = new Map<string, HTMLDivElement>(); const tabsEl = new Map<string, HTMLDivElement>();
    const selectMod = (name: string): void => {
      cur = name; for (const [k, e] of editors) e.style.display = k === name ? 'block' : 'none';
      for (const [k, t] of tabsEl) t.classList.toggle('on', k === name);
      ui.focusSrc = SOURCES.indexOf(name as (typeof SOURCES)[number]); ui.rev++;
    };
    for (const name of ['ENV 1', 'ENV 2', 'ENV 3', 'LFO 1', 'LFO 2', 'LFO 3', 'LFO 4', 'VELO', 'NOTE', 'RAND 1', 'RAND 2'] as const) {
      const src = SOURCES.indexOf(name);
      const t = el('div', 'mt'); t.dataset.mod = name;
      const h = el('span', 'src', '⊕'); h.style.borderColor = srcColor(src); h.title = `Drag ${name} onto a knob`;
      ui.source(h, src);
      t.append(el('span', '', name), h); mt.append(t); tabsEl.set(name, t);
      const e = el('div', ''); e.style.cssText = 'position:absolute;inset:0;display:none'; ed.append(e); editors.set(name, e);
      t.addEventListener('click', () => selectMod(name));
      if (name.startsWith('ENV')) {
        const n = Number(name[4]);
        const g = envView(ui, () => n, 380, 138); g.dataset.env = String(n); g.style.cssText += ';position:absolute;left:6px;top:6px;border:1px solid #23232B;border-radius:3px'; e.append(g);
        const k = box('ksq', knob(ui, `e${n}a`, 'ATTACK', 40, C.orange), knob(ui, `e${n}h`, 'HOLD', 40, C.orange), knob(ui, `e${n}d`, 'DECAY', 40, C.orange), knob(ui, `e${n}s`, 'SUSTAIN', 40, C.orange), knob(ui, `e${n}r`, 'RELEASE', 40, C.orange),
          knob(ui, `e${n}ac`, 'A CURVE', 40, C.orange), knob(ui, `e${n}dc`, 'D CURVE', 40, C.orange), knob(ui, `e${n}rc`, 'R CURVE', 40, C.orange));
        k.style.cssText = 'position:absolute;left:392px;top:2px'; e.append(k);
        if (n === 1) { const note = el('div', 'note', 'ENV 1 → AMP'); note.style.cssText += ';position:absolute;left:672px;top:118px;padding:0'; e.append(note); }
      } else if (name.startsWith('LFO')) {
        const n = Number(name[4]);
        const g = lfoView(ui, () => n, 380, 138); g.dataset.lfo = String(n); g.style.cssText += ';position:absolute;left:6px;top:6px;border:1px solid #23232B;border-radius:3px'; e.append(g);
        const sels = box('col', box('row', el('span', '', 'SHAPE '), selector(ui, `l${n}shape`, 2, 64)), box('row', el('span', '', 'MODE  '), selector(ui, `l${n}mode`, 1, 64)), box('row', el('span', '', 'SYNC  '), selector(ui, `l${n}div`, 3, 64)));
        sels.style.cssText = 'position:absolute;left:394px;top:8px;color:#8E8E9A;gap:6px'; for (const r of Array.from(sels.children)) (r as HTMLElement).style.alignItems = 'center';
        e.append(sels);
        const k = box('ksq k3', knob(ui, `l${n}rate`, 'RATE', 40, C.green), knob(ui, `l${n}rise`, 'RISE', 40, C.green), knob(ui, `l${n}delay`, 'DELAY', 40, C.green),
          knob(ui, `l${n}smooth`, 'SMOOTH', 40, C.green), knob(ui, `l${n}phase`, 'PHASE', 40, C.green));
        k.style.cssText = 'position:absolute;left:556px;top:2px'; e.append(k);
      } else {
        const l = routesList(ui, src, 150); l.style.cssText += ';position:absolute;left:10px;top:10px'; e.append(l);
      }
    }
    selectMod(cur);
    osc.append(p);
  }
  // VOICING
  {
    const { p } = panel('VOICING', 764, 388, 270, 180);
    const r = box('col', box('row', el('span', '', 'MODE '), selector(ui, 'vmode', 1, 70)), box('row', el('span', '', 'UNI  '), selector(ui, 'unimode', 1, 70)));
    r.style.cssText = 'padding:6px;color:#8E8E9A;gap:4px'; for (const c of Array.from(r.children)) (c as HTMLElement).style.alignItems = 'center';
    p.append(r, box('ksq k3', knob(ui, 'poly', 'POLY'), knob(ui, 'porta', 'PORTA'), knob(ui, 'uniwidth', 'WIDTH')));
    osc.append(p);
  }

  // ---------------------------------------------------------------- FX tab
  {
    const fxTab = tabEls.get('FX')!;
    const grid = el('div', 'fxg'); fxTab.append(grid);
    const PARAMS: Record<string, [string, string][]> = {
      HYPER: [['hydet', 'DETUNE'], ['hyrate', 'RATE'], ['hymix', 'MIX']],
      DIST: [['didrive', 'DRIVE'], ['dimix', 'MIX']],
      FLANGER: [['flrate', 'RATE'], ['flfb', 'FEEDBACK'], ['flmix', 'MIX']],
      PHASER: [['phrate', 'RATE'], ['phfreq', 'FREQ'], ['phfb', 'FEEDBACK'], ['phmix', 'MIX']],
      CHORUS: [['chrate', 'RATE'], ['chdepth', 'DEPTH'], ['chmix', 'MIX']],
      DELAY: [['dlfb', 'FEEDBACK'], ['dlmix', 'MIX']],
      COMP: [['cothresh', 'THRESH'], ['coratio', 'RATIO'], ['comix', 'MIX']],
      EQ: [['eqlow', 'LOW'], ['eqmid', 'MID'], ['eqhigh', 'HIGH']],
      FILTER: [['xfcut', 'CUTOFF'], ['xfres', 'RES'], ['xfmix', 'MIX']],
      REVERB: [['rvsize', 'SIZE'], ['rvdamp', 'DAMP'], ['rvwidth', 'WIDTH'], ['rvmix', 'MIX']],
    };
    const SELS: Record<string, string> = { DIST: 'dimode', DELAY: 'dltime', COMP: 'comode', FILTER: 'xftype' };
    const panels = FX.map((name, m) => {
      const p = el('div', 'panel fxp'); p.dataset.fx = name;
      const head = el('div', 'ph'); head.append(el('span', 'grip', '☰'), toggle(ui, FX_ON[m]!, '', 'pw'), el('b', '', name));
      if (SELS[name]) head.append(selector(ui, SELS[name]!, name === 'FILTER' ? 3 : name === 'DELAY' ? 3 : 1, 70));
      if (name === 'DELAY') head.append(selector(ui, 'dlmode', 1, 64));
      p.append(head);
      const k = box('ksq', ...PARAMS[name]!.map(([id, label]) => knob(ui, id, label, 50)));
      k.style.gridTemplateColumns = 'repeat(4, 76px)';
      const row = box('row', k); row.style.alignItems = 'center';
      if (name === 'FILTER') { const fv = filterView(ui, 'xf', 150, 54); fv.style.cssText += ';border:1px solid #23232B;border-radius:3px;margin-left:4px'; row.append(fv); }
      p.append(row);
      ui.frame.push(() => p.classList.toggle('off', ui.get(FX_ON[m]!) < 0.5));
      // Drag the header onto another module to move this one there.
      head.addEventListener('pointerdown', (e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        e.preventDefault(); head.setPointerCapture(e.pointerId); p.classList.add('dragging');
        let over: HTMLElement | null = null;
        head.onpointermove = (ev) => {
          const t = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('.fxp') ?? null;
          if (t !== over) { over?.classList.remove('target'); over = t && t !== p ? t : null; over?.classList.add('target'); }
        };
        head.onpointerup = () => {
          head.onpointermove = null; head.onpointerup = null; p.classList.remove('dragging'); over?.classList.remove('target');
          if (!over) return;
          const ord = order(); const from = ord.indexOf(m); const to = ord.indexOf(FX.indexOf(over.dataset.fx as (typeof FX)[number]));
          ord.splice(from, 1); ord.splice(to, 0, m);
          ord.forEach((v, k2) => ui.set(`fx${k2 + 1}`, v));
        };
      });
      return p;
    });
    const order = (): number[] => {
      const seen: number[] = [];
      for (let i = 1; i <= 10; i++) { const v = Math.round(ui.get(`fx${i}`)); if (!seen.includes(v)) seen.push(v); }
      for (let m = 0; m < 10; m++) if (!seen.includes(m)) seen.push(m);
      return seen;
    };
    let shown = '';
    ui.frame.push(() => {
      const ord = order(); const k = ord.join(',');
      if (k === shown) return; shown = k;
      grid.replaceChildren(...ord.map((m, i) => { const p = panels[m]!; (p.querySelector('.ph b') as HTMLElement).textContent = `${i + 1} ${FX[m]}`; return p; }));
    });
  }

  // ---------------------------------------------------------------- MATRIX tab
  {
    const mx = tabEls.get('MATRIX')!;
    const wrap = el('div', ''); wrap.style.cssText = 'position:absolute;inset:6px;overflow:auto'; mx.append(wrap);
    const t = el('table', 'mx'); wrap.append(t);
    const hr = el('tr'); for (const h of ['#', 'SOURCE', 'AMOUNT', 'DESTINATION', 'TYPE', '']) hr.append(el('th', '', h)); t.append(hr);
    for (let s = 1; s <= MATRIX_SLOTS; s++) {
      const tr = el('tr'); tr.dataset.slot = String(s);
      const src = el('button', 'pick'); src.addEventListener('click', (e) => { e.stopPropagation(); ui.pick(src, `x${s}src`, 2); });
      const dst = el('button', 'pick'); dst.addEventListener('click', (e) => { e.stopPropagation(); ui.pick(dst, `x${s}dst`, 4); });
      const bi = el('button', 'tg'); bi.addEventListener('click', () => ui.set(`x${s}bi`, ui.get(`x${s}bi`) >= 0.5 ? 0 : 1));
      const clr = el('button', '', '✕'); clr.title = 'Clear this slot'; clr.addEventListener('click', () => ui.clear(s));
      const cells = [el('span', '', String(s)), src, hbar(ui, `x${s}amt`, 240), dst, bi, clr];
      for (const c of cells) { const td = el('td'); td.append(c); tr.append(td); }
      t.append(tr);
      ui.frame.push(() => {
        const sv = Math.round(ui.get(`x${s}src`)); const dv = Math.round(ui.get(`x${s}dst`));
        src.textContent = SOURCES[sv]!; src.style.color = sv ? srcColor(sv) : ''; dst.textContent = DEST_NAMES[dv]!;
        bi.textContent = ui.get(`x${s}bi`) >= 0.5 ? 'BI' : 'UNI'; bi.classList.toggle('on', ui.get(`x${s}bi`) >= 0.5);
        tr.classList.toggle('off', !(sv && dv));
      });
    }
  }

  // ---------------------------------------------------------------- GLOBAL tab
  {
    const gl = tabEls.get('GLOBAL')!;
    const g = el('div', 'gl'); gl.append(g);
    const v = panel('VOICING', 0, 0, 333, 160); v.p.style.position = 'relative';
    const sel = box('col', box('row', el('span', '', 'MODE '), selector(ui, 'vmode', 1, 70))); sel.style.cssText = 'padding:6px;color:#8E8E9A';
    v.p.append(sel, box('ksq k3', knob(ui, 'poly', 'POLY'), knob(ui, 'porta', 'PORTA')));
    const u = panel('UNISON', 0, 0, 333, 160); u.p.style.position = 'relative';
    const us = box('col', box('row', el('span', '', 'MODE '), selector(ui, 'unimode', 1, 70))); us.style.cssText = 'padding:6px;color:#8E8E9A';
    u.p.append(us, box('ksq k3', knob(ui, 'uniwidth', 'WIDTH'), knob(ui, 'auni', 'A VOICES'), knob(ui, 'buni', 'B VOICES')));
    const o = panel('OUTPUT', 0, 0, 333, 160); o.p.style.position = 'relative';
    o.p.append(box('ksq k3', knob(ui, 'master', 'MASTER', 46)));
    const macros = panel('MACROS', 0, 0, 1020, 380); macros.p.style.position = 'relative';
    const mg = el('div', ''); mg.style.cssText = 'display:grid;grid-template-columns:repeat(4,1fr);gap:8px;padding:8px'; macros.p.append(mg);
    for (let m = 1; m <= 4; m++) {
      const src = SOURCES.indexOf(`MACRO ${m}` as (typeof SOURCES)[number]);
      const col = el('div', 'col'); col.style.cssText = 'gap:6px;align-items:flex-start';
      const h = el('span', 'src', '⊕'); h.style.borderColor = C.blue; ui.source(h, src);
      const top = box('row', knob(ui, `m${m}`, `MACRO ${m}`, 46, C.blue), h); top.style.alignItems = 'center'; top.style.gap = '6px';
      col.append(top, routesList(ui, src)); mg.append(col);
    }
    g.append(v.p, u.p, o.p, macros.p);
  }

  // ---------------------------------------------------------------- footer: macros + keyboard
  {
    const ft = el('div', 'ft'); pz.append(ft);
    for (let m = 1; m <= 4; m++) {
      const h = el('span', 'src', '⊕'); h.style.borderColor = C.blue; h.title = `Drag MACRO ${m} onto a knob`;
      ui.source(h, SOURCES.indexOf(`MACRO ${m}` as (typeof SOURCES)[number]));
      const k = knob(ui, `m${m}`, `MACRO ${m}`, 32, C.blue);
      ft.append(box('mac', k, h));
    }
    const kb = keyboardView(ui, 560, 34); ft.append(kb);
  }

  show('OSC');

  // ---------------------------------------------------------------- loop
  let visible = true;
  if (typeof IntersectionObserver !== 'undefined') new IntersectionObserver((es) => { visible = es.some((e) => e.isIntersecting); }).observe(pz);
  let last = 0; let focus = -1; let first = true;
  const frame = (now: number): void => {
    requestAnimationFrame(frame);
    if (!visible || document.hidden || now - last < 30) return;
    last = now;
    const changed = ui.poll();
    if (changed || first || focus !== ui.focusSrc) { first = false; focus = ui.focusSrc; for (const f of ui.frame) f(); }
    for (const f of ui.live) f();
  };
  requestAnimationFrame(frame);
  void W; void H;
}
