import { formatParam, type ParamSpec, type SurfaceApi } from '@wubl/device';
import { DESTS, MATRIX_SLOTS, SOURCES, params } from '../params.ts';

/**
 * prism's control kit: knobs with modulation rings, selectors, toggles, value
 * boxes, popup menus, and drag-and-drop of mod sources onto controls.
 * The shell owns the values and schedules each edit.
 * Pointer only: the studio keeps the keyboard.
 */

export const C = {
  ground: '#08080A', panel: '#101014', cell: '#17171D', line: '#23232B', line2: '#30303A', text: '#EDEDF0', muted: '#8E8E9A', dim: '#5A5A66',
  accent: '#B46CFF', blue: '#3D7BFF', green: '#1FD18A', orange: '#FF6B1A', white: '#F4F4F4', pink: '#FF3D7F', yellow: '#FFD21F',
};
/** Ring colours by source family. */
export function srcColor(src: number): string {
  if (src >= 1 && src <= 3) return C.orange;
  if (src >= 4 && src <= 7) return C.green;
  if (src >= 10 && src <= 13) return C.blue;
  return C.white;
}

export const SPEC = new Map<string, ParamSpec>(params.map((p) => [p.id, p]));
/** Param id → mod destination (option value, 1-based). */
export const DEST_OF = new Map<string, number>(DESTS.flatMap((d, i) => (d.param ? [[d.param, i + 1] as [string, number]] : [])));

export const SVG = 'http://www.w3.org/2000/svg';
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e;
}
export function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v)); return e;
}
/** Arc path around (cx, cy), radius r, from angle a0 to a1 (degrees, 0 = up, clockwise). */
export function arc(cx: number, cy: number, r: number, a0: number, a1: number): string {
  if (a1 < a0) [a0, a1] = [a1, a0];
  if (a1 - a0 < 0.5) return '';
  const p = (a: number) => { const t = ((a - 90) * Math.PI) / 180; return `${(cx + r * Math.cos(t)).toFixed(2)} ${(cy + r * Math.sin(t)).toFixed(2)}`; };
  return `M ${p(a0)} A ${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${p(a1)}`;
}

export interface ModSlot { slot: number; src: number; dst: number; amt: number; bi: boolean }

function controlValue(p: ParamSpec, value: number): number {
  const clamped = Math.max(p.min, Math.min(p.max, value));
  return p.step ? Math.round(clamped / p.step) * p.step : clamped;
}

/** Shared state and helpers for every control on the surface. */
export class Ui {
  /** Called on animation frames after any param changed. */
  readonly frame: (() => void)[] = [];
  /** Called on every animation frame while visible (live displays). */
  readonly live: (() => void)[] = [];
  /** The mod source the user picked in the ENV/LFO tabs (amount drags on rings move this one). */
  focusSrc = 0;
  /** Bumped on every param change, so views can redraw lazily. */
  rev = 0;
  private last: Record<string, number> = {};
  tip: HTMLDivElement;
  menuEl: HTMLDivElement | null = null;
  constructor(readonly api: SurfaceApi, readonly root: HTMLElement) {
    this.tip = el('div', 'tip'); root.append(this.tip);
    root.addEventListener('pointerdown', (e) => { if (this.menuEl && !this.menuEl.contains(e.target as Node)) this.closeMenu(); }, true);
    root.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  get(id: string): number { return this.api.view().params[id] ?? SPEC.get(id)!.default; }
  set(id: string, v: number): void {
    const value = controlValue(SPEC.get(id)!, v);
    if (value !== this.get(id)) this.api.setParam(id, value);
  }
  /** A preset replaces the entire patch, including controls omitted from its sparse values. */
  loadPreset(values: Readonly<Record<string, number>>): void {
    const changes = [];
    for (const p of SPEC.values()) {
      const value = controlValue(p, values[p.id] ?? p.default);
      if (value !== this.get(p.id)) changes.push({ id: p.id, value });
    }
    if (!changes.length) return;
    if (this.api.setParams) this.api.setParams(changes);
    else for (const { id, value } of changes) this.api.setParam(id, value);
  }
  /** Whether any param changed since the last call (cheap: compares the live record). */
  poll(): boolean {
    const v = this.api.view().params; let changed = false;
    for (const id in v) if (this.last[id] !== v[id]) { this.last[id] = v[id]!; changed = true; }
    if (changed) this.rev++;
    return changed;
  }
  unit(id: string, v = this.get(id)): number {
    const p = SPEC.get(id)!;
    if (p.options) return p.options.length > 1 ? v / (p.options.length - 1) : 0;
    return p.curve === 'exp' && p.min > 0 ? Math.log(v / p.min) / Math.log(p.max / p.min) : (v - p.min) / (p.max - p.min);
  }
  fromUnit(id: string, u: number): number {
    const p = SPEC.get(id)!; const x = Math.max(0, Math.min(1, u));
    if (p.options) return Math.round(x * (p.options.length - 1));
    return p.curve === 'exp' && p.min > 0 ? p.min * Math.pow(p.max / p.min, x) : p.min + (p.max - p.min) * x;
  }
  fmt(id: string, v = this.get(id)): string { return formatParam(SPEC.get(id)!, v); }

  // ---------------------------------------------------------------- matrix
  private slotCache: ModSlot[] = []; private slotRev = -1;
  slots(): ModSlot[] {
    if (this.slotRev === this.rev) return this.slotCache;
    this.slotRev = this.rev;
    const out: ModSlot[] = this.slotCache = [];
    for (let s = 1; s <= MATRIX_SLOTS; s++) out.push({ slot: s, src: Math.round(this.get(`x${s}src`)), dst: Math.round(this.get(`x${s}dst`)), amt: this.get(`x${s}amt`), bi: this.get(`x${s}bi`) >= 0.5 });
    return out;
  }
  modsOn(dst: number): ModSlot[] { return this.slots().filter((m) => m.dst === dst && m.src > 0); }
  /** Assign `src` to `dst`: reuse its slot if it has one, else the first empty slot. Returns the slot, or 0 when full. */
  assign(src: number, dst: number): number {
    const all = this.slots();
    const have = all.find((m) => m.src === src && m.dst === dst);
    if (have) return have.slot;
    const free = all.find((m) => m.src === 0 && m.dst === 0) ?? all.find((m) => m.src === 0 || m.dst === 0);
    if (!free) { this.flash('MATRIX FULL (12 SLOTS)'); return 0; }
    const pitch = DESTS[dst - 1]?.param === null;
    this.set(`x${free.slot}src`, src); this.set(`x${free.slot}dst`, dst);
    this.set(`x${free.slot}amt`, pitch ? 12.5 : 50); this.set(`x${free.slot}bi`, src >= 4 && src <= 7 ? 1 : 0);
    return free.slot;
  }
  clear(slot: number): void { for (const k of ['src', 'dst', 'amt', 'bi']) this.set(`x${slot}${k}`, 0); }
  flash(text: string, x = 0, y = 0): void {
    this.tip.textContent = text; this.tip.style.left = `${x}px`; this.tip.style.top = `${y}px`; this.tip.classList.add('on');
    clearTimeout(this.tipTimer); this.tipTimer = window.setTimeout(() => this.tip.classList.remove('on'), 1100);
  }
  private tipTimer = 0;
  /** Show a tip next to `target` (surface coordinates). */
  tipAt(target: Element, text: string): void {
    const r = target.getBoundingClientRect(); const o = this.root.getBoundingClientRect();
    const s = o.width / this.root.offsetWidth || 1;
    this.tip.textContent = text;
    this.tip.style.left = `${(r.left - o.left) / s + r.width / s / 2}px`; this.tip.style.top = `${(r.top - o.top) / s - 4}px`;
    this.tip.classList.add('on'); clearTimeout(this.tipTimer);
  }
  hideTip(): void { this.tipTimer = window.setTimeout(() => this.tip.classList.remove('on'), 500); }

  // ---------------------------------------------------------------- menus
  /** A popup list at a control. `items` are [label, action, active?]. */
  menu(anchor: Element, items: [string, () => void, boolean?][], cols = 1): void {
    this.closeMenu();
    const m = el('div', 'menu'); m.style.gridTemplateColumns = `repeat(${cols}, auto)`;
    for (const [label, act, on] of items) {
      const b = el('button', on ? 'on' : '', label); b.type = 'button';
      b.addEventListener('click', (e) => { e.stopPropagation(); this.closeMenu(); act(); });
      m.append(b);
    }
    this.root.append(m);
    const r = anchor.getBoundingClientRect(); const o = this.root.getBoundingClientRect(); const s = o.width / this.root.offsetWidth || 1;
    let x = (r.left - o.left) / s; let y = (r.bottom - o.top) / s + 2;
    const mw = m.offsetWidth; const mh = m.offsetHeight;
    if (x + mw > this.root.offsetWidth - 4) x = this.root.offsetWidth - 4 - mw;
    if (y + mh > this.root.offsetHeight - 4) y = Math.max(4, (r.top - o.top) / s - mh - 2);
    m.style.left = `${Math.max(4, x)}px`; m.style.top = `${y}px`;
    this.menuEl = m;
  }
  closeMenu(): void { this.menuEl?.remove(); this.menuEl = null; }
  /** Pick from a param's options in a menu. */
  pick(anchor: Element, id: string, cols = 1, labels?: readonly string[]): void {
    const p = SPEC.get(id)!; const cur = Math.round(this.get(id));
    this.menu(anchor, (labels ?? p.options ?? []).map((o, i) => [o, () => this.set(id, i), i === cur]), cols);
  }

  // ---------------------------------------------------------------- dragging
  /**
   * Vertical drag on `target`: `span` px covers the whole range (SHIFT: 5× finer).
   * Wheel nudges; double-click resets. `onTip` shows the value while dragging.
   */
  drag(target: HTMLElement | SVGElement, id: string, span = 160, after?: () => void): void {
    let y0 = 0; let u0 = 0; let active = false;
    target.addEventListener('pointerdown', (e) => {
      const ev = e as PointerEvent; if (ev.button !== 0) return;
      active = true; y0 = ev.clientY; u0 = this.unit(id); target.setPointerCapture(ev.pointerId); ev.preventDefault(); ev.stopPropagation();
      this.tipAt(target, `${SPEC.get(id)!.name} ${this.fmt(id)}`);
    });
    target.addEventListener('pointermove', (e) => {
      if (!active) return; const ev = e as PointerEvent;
      const s = this.scale(); const d = ((y0 - ev.clientY) / s / span) * (ev.shiftKey ? 0.2 : 1);
      this.set(id, this.fromUnit(id, u0 + d));
      this.tipAt(target, `${SPEC.get(id)!.name} ${this.fmt(id, this.fromUnit(id, u0 + d))}`);
      after?.();
    });
    const end = (): void => { if (active) { active = false; this.hideTip(); } };
    target.addEventListener('pointerup', end); target.addEventListener('pointercancel', end);
    target.addEventListener('dblclick', () => this.set(id, SPEC.get(id)!.default));
    target.addEventListener('wheel', (e) => {
      const ev = e as WheelEvent; ev.preventDefault();
      const p = SPEC.get(id)!;
      if (p.step && (p.max - p.min) / p.step < 40) this.set(id, this.get(id) - Math.sign(ev.deltaY) * p.step);
      else this.set(id, this.fromUnit(id, this.unit(id) - Math.sign(ev.deltaY) * (ev.shiftKey ? 0.004 : 0.02)));
    }, { passive: false });
  }
  /** Surface scale (the studio scales the frame to fit). */
  scale(): number { const o = this.root.getBoundingClientRect(); return o.width / this.root.offsetWidth || 1; }

  /** Make `handle` a mod source: drag it onto any control with `data-dest`. */
  source(handle: HTMLElement, src: number): void {
    handle.dataset.src = String(src);
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      handle.setPointerCapture(e.pointerId);
      const ghost = el('div', 'ghost', SOURCES[src]); ghost.style.borderColor = srcColor(src); this.root.append(ghost);
      let over: HTMLElement | null = null;
      const place = (ev: PointerEvent): void => {
        const o = this.root.getBoundingClientRect(); const s = this.scale();
        ghost.style.left = `${(ev.clientX - o.left) / s + 8}px`; ghost.style.top = `${(ev.clientY - o.top) / s + 8}px`;
        ghost.hidden = true;
        const t = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
        ghost.hidden = false;
        const d = t?.closest<HTMLElement>('[data-dest]') ?? null;
        if (d !== over) { over?.classList.remove('drop'); over = d; over?.classList.add('drop'); }
      };
      place(e);
      handle.onpointermove = place;
      handle.onpointerup = () => {
        handle.onpointermove = null; handle.onpointerup = null; ghost.remove();
        if (over) {
          over.classList.remove('drop');
          const slot = this.assign(src, Number(over.dataset.dest));
          if (slot) { this.focusSrc = src; this.flash(`${SOURCES[src]} → ${DESTS[Number(over.dataset.dest) - 1]!.name}`, 12, 40); }
        }
      };
    });
  }
}

/** Ring and knob geometry. */
const KNOB_A0 = -135; const KNOB_A1 = 135;

/**
 * A knob: drag inside for the value, drag the outer ring (or ALT-drag) for the
 * amount of the focused modulator, right-click for its modulators, drop a
 * source on it to assign one.
 */
export function knob(ui: Ui, id: string, label = SPEC.get(id)!.name.replace(/^[A-Z]\d? /, ''), size = 40, color = C.accent): HTMLDivElement {
  const box = el('div', 'knob'); box.dataset.param = id;
  const dest = DEST_OF.get(id);
  if (dest) box.dataset.dest = String(dest);
  const s = size; const c = s / 2; const r = s / 2 - 5;
  const g = svg('svg', { width: s, height: s, viewBox: `0 0 ${s} ${s}` });
  const track = svg('path', { d: arc(c, c, r, KNOB_A0, KNOB_A1), fill: 'none', stroke: C.line2, 'stroke-width': 3.5, 'stroke-linecap': 'round' });
  const fill = svg('path', { fill: 'none', stroke: color, 'stroke-width': 3.5, 'stroke-linecap': 'round' });
  const ring = svg('g');
  const cap = svg('circle', { cx: c, cy: c, r: r - 6, fill: C.cell, stroke: C.line2 });
  const ptr = svg('line', { stroke: C.text, 'stroke-width': 2, 'stroke-linecap': 'round' });
  g.append(track, ring, fill, cap, ptr);
  const lab = el('span', 'kl', label);
  box.append(g, lab);
  const bipolar = SPEC.get(id)!.min < 0 && SPEC.get(id)!.max > 0;
  // Value drag on the cap; amount drag on the ring.
  let mode: 'value' | 'amt' | null = null; let y0 = 0; let u0 = 0; let slot = 0; let a0 = 0;
  g.addEventListener('pointerdown', (e) => {
    if (e.button === 2) return;
    const rect = g.getBoundingClientRect(); const sc = rect.width / s;
    const dx = (e.clientX - rect.left) / sc - c; const dy = (e.clientY - rect.top) / sc - c;
    const mods = dest ? ui.modsOn(dest) : [];
    const onRing = Math.hypot(dx, dy) > r - 3;
    if (mods.length && (onRing || e.altKey)) {
      const m = mods.find((x) => x.src === ui.focusSrc) ?? mods[mods.length - 1]!;
      mode = 'amt'; slot = m.slot; a0 = m.amt; ui.focusSrc = m.src;
    } else { mode = 'value'; u0 = ui.unit(id); }
    y0 = e.clientY; g.setPointerCapture(e.pointerId); e.preventDefault(); e.stopPropagation();
    show();
  });
  const show = (): void => {
    if (mode === 'amt') ui.tipAt(g, `${SOURCES[Math.round(ui.get(`x${slot}src`))]} ${Math.round(ui.get(`x${slot}amt`))}%`);
    else ui.tipAt(g, `${SPEC.get(id)!.name} ${ui.fmt(id)}`);
  };
  g.addEventListener('pointermove', (e) => {
    if (!mode) return;
    const d = ((y0 - e.clientY) / ui.scale()) * (e.shiftKey ? 0.2 : 1);
    if (mode === 'value') ui.set(id, ui.fromUnit(id, u0 + d / 160));
    else ui.set(`x${slot}amt`, a0 + (d / 160) * 200);
    show();
  });
  const end = (): void => { if (mode) { mode = null; ui.hideTip(); } };
  g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
  g.addEventListener('dblclick', () => ui.set(id, SPEC.get(id)!.default));
  g.addEventListener('wheel', (e) => { e.preventDefault(); ui.set(id, ui.fromUnit(id, ui.unit(id) - Math.sign(e.deltaY) * (e.shiftKey ? 0.004 : 0.02))); show(); ui.hideTip(); }, { passive: false });
  g.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const mods = dest ? ui.modsOn(dest) : [];
    const items: [string, () => void, boolean?][] = mods.map((m) => [`✕ ${SOURCES[m.src]} ${Math.round(m.amt)}%${m.bi ? ' BI' : ''}`, () => ui.clear(m.slot)]);
    if (mods.length) items.push(['✕ REMOVE ALL', () => mods.forEach((m) => ui.clear(m.slot))]);
    items.push(['RESET', () => ui.set(id, SPEC.get(id)!.default)]);
    ui.menu(g, items);
  });
  let shown = ''; let modKey = '';
  ui.frame.push(() => {
    const v = ui.get(id); const u = ui.unit(id, v);
    const mods = dest ? ui.modsOn(dest) : [];
    const mk = mods.map((m) => `${m.src}:${m.amt}:${m.bi}`).join(',') + `|${ui.focusSrc}`;
    if (String(v) === shown && mk === modKey) return;
    shown = String(v); modKey = mk;
    const a = KNOB_A0 + (KNOB_A1 - KNOB_A0) * u;
    fill.setAttribute('d', bipolar ? arc(c, c, r, 0, a) : arc(c, c, r, KNOB_A0, a));
    const t = ((a - 90) * Math.PI) / 180;
    ptr.setAttribute('x1', String(c + (r - 12) * Math.cos(t) * 0.2)); ptr.setAttribute('y1', String(c + (r - 12) * Math.sin(t) * 0.2));
    ptr.setAttribute('x2', String(c + (r - 7) * Math.cos(t))); ptr.setAttribute('y2', String(c + (r - 7) * Math.sin(t)));
    // Mod rings: one thin arc per modulator, outside the value arc.
    ring.replaceChildren();
    mods.forEach((m, k) => {
      const rr = r + 2.5 + k * 0; const span = (KNOB_A1 - KNOB_A0) * (m.amt / 100);
      const from = m.bi ? a - span : a; const to = Math.max(KNOB_A0, Math.min(KNOB_A1, a + span));
      const path = svg('path', { d: arc(c, c, rr, Math.max(KNOB_A0, Math.min(KNOB_A1, from)), to), fill: 'none', stroke: srcColor(m.src), 'stroke-width': m.src === ui.focusSrc ? 3 : 2, opacity: m.src === ui.focusSrc ? 1 : 0.7 });
      ring.append(path);
    });
    box.classList.toggle('modded', mods.length > 0);
  });
  return box;
}

/** A labelled two-state switch. */
export function toggle(ui: Ui, id: string, label: string, cls = ''): HTMLButtonElement {
  const b = el('button', `tg ${cls}`, label); b.type = 'button'; b.dataset.param = id;
  b.addEventListener('click', (e) => { e.stopPropagation(); ui.set(id, ui.get(id) >= 0.5 ? 0 : 1); });
  ui.frame.push(() => b.classList.toggle('on', ui.get(id) >= 0.5));
  return b;
}

/** ◀ NAME ▶: steps through options; click the name for a menu. */
export function selector(ui: Ui, id: string, cols = 1, width = 0): HTMLDivElement {
  const box = el('div', 'sel'); box.dataset.param = id;
  const prev = el('button', 'ar', '◀'); const name = el('button', 'nm'); const next = el('button', 'ar', '▶');
  if (width) name.style.width = `${width}px`;
  const n = SPEC.get(id)!.options!.length;
  prev.addEventListener('click', (e) => { e.stopPropagation(); ui.set(id, (Math.round(ui.get(id)) - 1 + n) % n); });
  next.addEventListener('click', (e) => { e.stopPropagation(); ui.set(id, (Math.round(ui.get(id)) + 1) % n); });
  name.addEventListener('click', (e) => { e.stopPropagation(); ui.pick(name, id, cols); });
  name.addEventListener('wheel', (e) => { e.preventDefault(); ui.set(id, Math.max(0, Math.min(n - 1, Math.round(ui.get(id)) + Math.sign(e.deltaY)))); }, { passive: false });
  box.append(prev, name, next);
  ui.frame.push(() => { const t = ui.fmt(id); if (name.textContent !== t) name.textContent = t; });
  return box;
}

/** A small drag-to-change value box (OCT, SEM, FIN…). */
export function valueBox(ui: Ui, id: string, label: string, dest?: number): HTMLDivElement {
  const box = el('div', 'vb'); box.dataset.param = id;
  if (dest) box.dataset.dest = String(dest);
  const k = el('span', 'k', label); const v = el('span', 'v');
  box.append(k, v);
  ui.drag(box, id, 120);
  box.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (!dest) return;
    const mods = ui.modsOn(dest);
    ui.menu(box, [...mods.map((m): [string, () => void] => [`✕ ${SOURCES[m.src]} ${Math.round(m.amt)}%`, () => ui.clear(m.slot)]), ['RESET', () => ui.set(id, SPEC.get(id)!.default)]]);
  });
  ui.frame.push(() => {
    const p = SPEC.get(id)!; const x = ui.get(id);
    const t = p.step === 1 && !p.options ? `${x > 0 ? '+' : ''}${x}` : ui.fmt(id);
    if (v.textContent !== t) v.textContent = t;
    if (dest) box.classList.toggle('modded', ui.modsOn(dest).length > 0);
  });
  return box;
}

/** A horizontal drag bar for a value (matrix amounts, macro strips). */
export function hbar(ui: Ui, id: string, width = 120): HTMLDivElement {
  const box = el('div', 'hb'); box.dataset.param = id; box.style.width = `${width}px`;
  const fillEl = el('i'); const t = el('span'); box.append(fillEl, t);
  const p = SPEC.get(id)!; const bip = p.min < 0;
  let x0 = 0; let u0 = 0; let active = false;
  box.addEventListener('pointerdown', (e) => { active = true; x0 = e.clientX; u0 = ui.unit(id); box.setPointerCapture(e.pointerId); e.preventDefault(); e.stopPropagation(); });
  box.addEventListener('pointermove', (e) => { if (active) ui.set(id, ui.fromUnit(id, u0 + ((e.clientX - x0) / ui.scale() / width) * (e.shiftKey ? 0.2 : 1))); });
  const end = (): void => { active = false; };
  box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
  box.addEventListener('dblclick', () => ui.set(id, p.default));
  ui.frame.push(() => {
    const u = ui.unit(id);
    if (bip) { const l = Math.min(u, 0.5); const w = Math.abs(u - 0.5); fillEl.style.left = `${l * 100}%`; fillEl.style.width = `${w * 100}%`; }
    else { fillEl.style.left = '0'; fillEl.style.width = `${u * 100}%`; }
    const txt = `${Math.round(ui.get(id))}%`; if (t.textContent !== txt) t.textContent = txt;
  });
  return box;
}

export const CSS = `
*{box-sizing:border-box;margin:0;padding:0}
.pz{position:relative;width:1040px;height:660px;background:${C.ground};color:${C.text};font:600 10px/1.15 ui-monospace,"SF Mono",Menlo,monospace;user-select:none;-webkit-user-select:none;overflow:hidden}
button{font:inherit;color:${C.muted};background:${C.cell};border:1px solid ${C.line2};border-radius:3px;cursor:pointer;padding:3px 6px}
button:hover{color:${C.text};border-color:${C.dim}}
.panel{background:${C.panel};border:1px solid ${C.line};border-radius:4px;position:relative}
.ph{display:flex;align-items:center;gap:6px;height:22px;padding:0 6px;border-bottom:1px solid ${C.line};color:${C.muted};letter-spacing:.08em}
.ph b{color:${C.text};font-weight:800}
.tg{padding:2px 5px;font-size:9px}
.tg.on{color:${C.ground};background:${C.accent};border-color:${C.accent}}
.tg.pw{width:16px;height:14px;padding:0;border-radius:50%;font-size:0}
.tg.pw.on{background:${C.green};border-color:${C.green}}
.knob{display:flex;flex-direction:column;align-items:center;gap:1px;width:52px;touch-action:none}
.knob svg{display:block;cursor:ns-resize;touch-action:none}
.knob .kl{color:${C.muted};font-size:9px;letter-spacing:.04em;white-space:nowrap}
.knob.modded .kl{color:${C.blue}}
.drop{outline:2px solid ${C.blue};outline-offset:1px;border-radius:4px}
.sel{display:flex;align-items:center;gap:2px}
.sel .ar{padding:2px 4px;font-size:8px}
.sel .nm{min-width:64px;color:${C.text};font-weight:800;padding:3px 6px;text-align:center}
.vb{display:flex;flex-direction:column;align-items:center;gap:2px;padding:2px 4px;min-width:36px;border:1px solid ${C.line2};border-radius:3px;background:${C.cell};cursor:ns-resize;touch-action:none}
.vb .k{color:${C.muted};font-size:8px}
.vb .v{color:${C.text};font-size:11px;font-weight:800}
.vb.modded{border-color:${C.blue}}
.hb{position:relative;height:16px;background:${C.cell};border:1px solid ${C.line2};border-radius:2px;cursor:ew-resize;touch-action:none;overflow:hidden}
.hb i{position:absolute;top:0;bottom:0;background:${C.blue};opacity:.75}
.hb span{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:${C.text};font-size:9px}
.menu{position:absolute;z-index:50;display:grid;gap:1px;padding:3px;background:${C.panel};border:1px solid ${C.dim};border-radius:4px;box-shadow:0 8px 24px rgba(0,0,0,.6);max-height:600px;overflow:auto}
.menu button{border:0;background:transparent;text-align:left;padding:4px 8px;white-space:nowrap}
.menu button:hover{background:${C.line2};color:${C.text}}
.menu button.on{color:${C.accent}}
.tip{position:absolute;z-index:60;transform:translate(-50%,-100%);padding:3px 6px;background:${C.white};color:${C.ground};border-radius:3px;font-weight:800;font-size:10px;pointer-events:none;opacity:0;transition:opacity .12s;white-space:nowrap}
.tip.on{opacity:1}
.ghost{position:absolute;z-index:70;padding:3px 7px;border:2px solid;border-radius:3px;background:${C.panel};color:${C.text};pointer-events:none;font-weight:800}
.src{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:3px;border:1px solid ${C.dim};color:${C.text};cursor:grab;font-size:10px;touch-action:none}
.src:active{cursor:grabbing}
`;
