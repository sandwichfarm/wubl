import { RENDER_REASON } from '../live-render.ts';
import type { Store } from '../state.svelte.ts';

/** Use ARIA so a button that already has focus keeps it when a render starts. */
export function liveControl(store: Store, title?: string, applies = true) {
  return store.liveRender && applies
    ? { title: RENDER_REASON, 'aria-disabled': true, 'aria-describedby': 'render-reason', 'data-live-blocked': '' } as const
    : { title };
}

/** Composite pads still select, drag and edit. Their launch handlers check the hold independently. */
export function blockLiveAction(store: Store, e: MouseEvent | KeyboardEvent): void {
  if (!store.liveRender || !(e.target instanceof Element)) return;
  if (e instanceof KeyboardEvent && e.key !== 'Enter' && e.key !== ' ') return;
  const control = e.target.closest('[data-live-blocked]');
  if (!control) return;
  // GROOVE routes Enter to the current selection, which may have moved to an empty cell.
  const editing = e instanceof MouseEvent || control.hasAttribute('data-drop-cell');
  if (control.hasAttribute('data-live-editable') && editing) return;
  if (!store.renderBlocks()) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}
