import { SvelteMap } from 'svelte/reactivity';
import { readMusicalMemory, saveMusicalMemory } from '../agent/musical-memory.ts';
import { defineAction, goneView, type ChatActionRef } from './registry.ts';

const TYPE = 'musical-memory';
interface Suggestion {
  readonly note: string;
  readonly outcome?: 'Saved' | 'Dismissed';
}
const pending = new SvelteMap<string, Suggestion>();

/** References from imported conversations cannot approve a suggestion outside the session that created it. */
export function suggestMusicalMemory(note: string): ChatActionRef {
  const ref = crypto.randomUUID();
  if (pending.size >= 64) pending.delete(pending.keys().next().value!);
  pending.set(ref, { note });
  return { type: TYPE, ref, title: 'Musical memory', summary: 'Save a musical preference' };
}

export const musicalMemoryAction = defineAction({
  type: TYPE,
  view(_store, action) {
    const item = pending.get(action.ref);
    if (!item) return goneView(action, 'Suggestion expired');
    return {
      state: item.outcome ? 'settled' : 'open',
      kind: 'MUSICAL MEMORY',
      headline: 'Remember this across projects?',
      lines: [item.note, 'Saved on this device and shared with the studio agent’s selected model.'],
      ...(item.outcome ? { outcome: item.outcome, tone: item.outcome === 'Saved' ? 'ok' : 'warn' } : {}),
      buttons: item.outcome ? [] : [{ id: 'save', label: 'SAVE & SHARE', primary: true }, { id: 'dismiss', label: 'DISMISS' }],
    };
  },
  press(_store, action, button) {
    const item = pending.get(action.ref);
    if (!item || item.outcome) return;
    if (button === 'save') {
      const current = readMusicalMemory();
      if (!current.split('\n').includes(item.note)) saveMusicalMemory([current, item.note].filter(Boolean).join('\n'));
      pending.set(action.ref, { note: item.note, outcome: 'Saved' });
    } else if (button === 'dismiss') {
      pending.set(action.ref, { note: item.note, outcome: 'Dismissed' });
    }
  },
});
