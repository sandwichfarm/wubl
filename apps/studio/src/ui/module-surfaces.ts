import type { Store } from '../state.svelte.ts';

const PUSH_KEYS = new Set(['Tab', ' ', 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

/** Native controls and Tab stay on the surface. Interactive modules also own the piano keys. */
export function surfaceKeepsKey({ target, key }: KeyboardEvent): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('[data-push-panel]') && PUSH_KEYS.has(key)) return true;
  const surface = target.closest<HTMLElement>('#frames [data-projection="wasm"]');
  return !!surface && (!!surface.dataset.interactive || key === 'Tab' || target.tagName !== 'CANVAS');
}

/**
 * Place each surface over its active slot without reparenting it.
 * Moving an HTML device in the DOM would reload the guest.
 */
export function placeModuleSurfaces(store: Store): () => void {
  const placed = new WeakMap<HTMLElement, string>();
  let raf = 0;
  const hide = (f: HTMLElement) => {
    if (placed.get(f) === 'off') return;
    placed.set(f, 'off');
    f.inert = true;
    f.style.left = '-20000px';
    f.style.transform = '';
  };
  const place = () => {
    raf = requestAnimationFrame(place);
    const blocked = store.overlay > 0 || store.finder || store.help;
    for (const d of store.devices) {
      const frame = store.studio.frameOf(d.instanceId);
      if (!frame) continue;
      const sz = d.hello?.surface;
      const slot = sz && !blocked ? store.slotFor(d.instanceId) : null;
      if (!sz || !slot) { hide(frame); continue; }
      const b = slot.el.getBoundingClientRect();
      if (b.width < 8 || b.height < 8) { hide(frame); continue; }
      // A knob turned on a module's own face changes its sound at once, so it would be in the file being rendered.
      if (frame.inert !== store.studio.exporting) frame.inert = store.studio.exporting;
      const s = Math.min(b.width / sz.w, b.height / sz.h, 3);
      const key = `${b.left},${b.top},${s},${slot.z}`;
      if (placed.get(frame) === key) continue;
      placed.set(frame, key);
      // A WASM surface draws at physical resolution. Resize its layout
      // box so ResizeObserver sees a change when the slot scale changes.
      const wasm = frame.dataset.projection === 'wasm';
      frame.style.width = `${wasm ? sz.w * s : sz.w}px`;
      frame.style.height = `${wasm ? sz.h * s : sz.h}px`;
      frame.style.left = `${b.left + (b.width - sz.w * s) / 2}px`;
      frame.style.top = `${b.top + (b.height - sz.h * s) / 2}px`;
      frame.style.transform = wasm ? '' : `scale(${s})`;
      frame.style.zIndex = String(slot.z);
    }
  };
  raf = requestAnimationFrame(place); // reads the store each frame, outside any reactive tracking
  return () => {
    cancelAnimationFrame(raf);
    for (const d of store.devices) {
      const frame = store.studio.frameOf(d.instanceId);
      if (frame) hide(frame);
    }
  };
}
