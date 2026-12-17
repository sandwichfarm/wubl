/**
 * The studio's settings: the one Settings instance (on localStorage), and the Svelte side of it.
 *
 * - `settingsRev` ticks on every change, so the window redraws values kept here (bound values are Svelte state
 *   already and redraw by themselves).
 * - `watchBound` keeps bound values that change somewhere else (the ♩ CLICK button, the AGENT panel's mode, the
 *   RECORD view's count-in) written to their slots, so each survives a reload whichever control changed it.
 */
import { untrack } from 'svelte';
import { settings } from './instance.ts';
import { hasValue } from './types.ts';

export { settings };

export const settingsRev = $state({ n: 0, open: false, focus: null as string | null });
settings.subscribe(() => { settingsRev.n++; });

/** Open the SETTINGS window; `focus` (a section or setting id) selects that section and lights the setting. */
export function openSettings(focus: string | null = null): void {
  settingsRev.focus = focus;
  settingsRev.open = true;
}

/** Read a setting so the caller redraws when it changes, kept or bound. */
export function useSetting<T>(id: string): T {
  void settingsRev.n;
  return settings.get(id) as T;
}

/** Start following every bound value that reads Svelte state. Call once, after binding (settings/bind.ts). */
export function watchBound(): () => void {
  return $effect.root(() => {
    for (const s of settings.registry.all()) {
      if (!hasValue(s.def) || !settings.binding(s.id)?.read) continue;
      let last: string | undefined;
      $effect(() => {
        const v = JSON.stringify(settings.get(s.id));
        if (v === last) return;
        const first = last === undefined;
        last = v;
        if (!first) untrack(() => settings.persist(s.id));
      });
    }
  });
}
