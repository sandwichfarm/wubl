/**
 * Direct manipulation, in one place: right-click menus and drag-and-drop.
 *
 * Menus: a view calls `openMenu(store, e, title, items)` from its `oncontextmenu`; ContextMenu.svelte draws it.
 * Drags: a view calls `dragGesture(store, e, {...})` from `onpointerdown`. Nothing happens until the pointer has
 * moved 4 px, so a click stays a click. ⌥ held while dropping copies instead of moving; ESC cancels. Drop targets
 * are found under the pointer (`resolve`), so any element with a `data-drop-*` attribute can be one.
 */
import type { Store } from '../state.svelte.ts';

export interface MenuChoice { readonly label: string; readonly run: () => void; readonly on?: boolean; readonly color?: string; readonly title?: string }
export type MenuEntry =
  | { readonly label: string; readonly hint?: string; readonly run?: () => void; readonly danger?: boolean; readonly on?: boolean; readonly disabled?: boolean; readonly live?: boolean }
  | { readonly sep: true }
  | { readonly label: string; readonly row: readonly MenuChoice[] };
export interface CtxMenu { readonly x: number; readonly y: number; readonly title: string; readonly items: readonly MenuEntry[]; readonly at: number }

export const SEP: MenuEntry = { sep: true };

/** Open a menu at the pointer (or at an element, from the keyboard). Stops the browser's own menu. */
export function openMenu(store: Store, e: MouseEvent, title: string, items: readonly (MenuEntry | false | null | undefined)[]): void {
  e.preventDefault();
  e.stopPropagation();
  const list = items.filter((x): x is MenuEntry => !!x);
  // No leading, trailing or doubled separators after the falsy entries drop out.
  const clean = list.filter((x, i) => !('sep' in x) || (i > 0 && i < list.length - 1 && !('sep' in list[i - 1]!)));
  store.ctxMenu = { x: e.clientX, y: e.clientY, title, items: clean, at: performance.now() };
}

export interface DropTarget {
  /** Outline this box (a cell, a header). */
  readonly rect?: DOMRect;
  /** Or draw an insertion bar. */
  readonly bar?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  /** What dropping does, e.g. "ACID · LIFT". */
  readonly label: string;
  /** Whether ⌥ can copy here (default: whatever the drag allows). */
  readonly copyable?: boolean;
  /** Overrides the verb: "ADD", "REPLACE"… */
  readonly verb?: (copy: boolean) => string;
  readonly apply: (copy: boolean) => void;
}

export interface Ghost { readonly label: string; readonly color: string; readonly w: number; readonly h: number; readonly dx: number; readonly dy: number; readonly dark?: boolean }

export interface DragView {
  readonly x: number;
  readonly y: number;
  readonly ghost: Ghost;
  readonly copy: boolean;
  readonly tip: string | null;
  readonly rect: DOMRect | null;
  readonly bar: DropTarget['bar'] | null;
  /** Null once the source is off screen (the view changed under the drag). */
  readonly source: DOMRect | null;
}

export interface DragOptions {
  readonly ghost: { label: string; color: string; dark?: boolean };
  /** The target under the pointer, or null. `el` is the element there (the ghost doesn't count). */
  readonly resolve: (el: Element | null, x: number, y: number) => DropTarget | null;
  /** ⌥ copies (default true). */
  readonly copyable?: boolean;
  readonly onstart?: () => void;
}

const THRESHOLD = 4;

/** True for 300 ms after a drag ends, so the click that follows a drop doesn't also act. */
let justDragged = 0;
export const dragJustEnded = () => performance.now() - justDragged < 300;

/** A press that is a left-button press (macOS ctrl-click is a right-click: it opens the menu instead). */
export const primary = (e: PointerEvent | MouseEvent) => e.button === 0 && !e.ctrlKey;

export function dragGesture(store: Store, e: PointerEvent, o: DragOptions): void {
  if (!primary(e)) return;
  const srcEl = e.currentTarget as HTMLElement;
  const src = srcEl.getBoundingClientRect();
  // Capture, so the release still reaches us over a module frame (iframes swallow pointer events).
  try { srcEl.setPointerCapture(e.pointerId); } catch { /* not capturable: the buttons check below covers it */ }
  const x0 = e.clientX;
  const y0 = e.clientY;
  let started = false;
  let target: DropTarget | null = null;
  let alt = e.altKey;
  let last = { x: x0, y: y0 };
  const copyable = o.copyable ?? true;

  const update = () => {
    const el = document.elementFromPoint(last.x, last.y);
    target = o.resolve(el, last.x, last.y);
    const copy = alt && copyable && (target?.copyable ?? true);
    const verb = target?.verb?.(copy) ?? (copy ? '⌥ COPY' : 'MOVE');
    store.dragView = {
      x: last.x, y: last.y, copy, source: srcEl.isConnected ? src : null,
      // Big sources (a chain card) lift as a title-sized ghost held where it was grabbed.
      ghost: { ...o.ghost, w: Math.min(src.width, 240), h: Math.min(src.height, 44), dx: Math.min(x0 - src.left, 220), dy: Math.min(y0 - src.top, 34) },
      tip: target ? `${verb} → ${target.label}` : null,
      rect: target?.rect ?? null, bar: target?.bar ?? null,
    };
    document.documentElement.dataset.drag = copy ? 'copy' : target ? 'move' : 'none';
  };
  const move = (ev: PointerEvent) => {
    // Released somewhere we didn't hear about: treat it as the drop.
    if (ev.buttons === 0) { up(ev); return; }
    last = { x: ev.clientX, y: ev.clientY };
    alt = ev.altKey;
    if (!started) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < THRESHOLD) return;
      started = true;
      o.onstart?.();
    }
    update();
  };
  const key = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); end(false); return; }
    if (ev.key === 'Alt') { ev.preventDefault(); alt = ev.type === 'keydown'; if (started) update(); }
  };
  const up = (ev: PointerEvent) => { last = { x: ev.clientX, y: ev.clientY }; alt = ev.altKey; end(true); };
  const cancel = () => end(false);
  function end(drop: boolean) {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', cancel, true);
    window.removeEventListener('keydown', key, true);
    window.removeEventListener('keyup', key, true);
    store.dragView = null;
    if (!started) { delete document.documentElement.dataset.drag; return; }
    justDragged = performance.now();
    // Cancelled with the button still down: the release that follows mustn't click either.
    if (!drop) window.addEventListener('pointerup', () => { justDragged = performance.now(); }, { capture: true, once: true });
    if (drop) {
      update();
      store.dragView = null;
      const t = target as DropTarget | null;
      delete document.documentElement.dataset.drag;
      if (t) t.apply(alt && copyable && (t.copyable ?? true));
    }
    delete document.documentElement.dataset.drag;
  }
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', cancel, true);
  window.addEventListener('keydown', key, true);
  window.addEventListener('keyup', key, true);
}

/** The element under the pointer carrying `data-<name>`, if any. */
export const dropEl = (el: Element | null, name: string): HTMLElement | null => (el?.closest(`[data-${name}]`) as HTMLElement | null) ?? null;
