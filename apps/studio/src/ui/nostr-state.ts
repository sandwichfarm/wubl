import { BUNDLED_DEVICES } from '../generated/devices.ts';
import { publishing } from '../nostr/publishing.svelte.ts';
import type { ItemState } from '../nostr/states.ts';

const BUILT_IN = new Set(BUNDLED_DEVICES.map((d) => d.id));

/** A module kind's publishing state: built-in ids, local `sha256:` modules (from the ledger), anything else is someone else's. */
export function kindState(kind: string): ItemState {
  if (BUILT_IN.has(kind)) return 'built-in';
  if (kind.startsWith('sha256:')) return publishing.moduleState(kind);
  return 'from-others';
}

/**
 * A preset's state in the PARAMS list. Yours come from the ledger (only while signed in; `plan` is read so MODIFIED
 * follows edits); factory presets share their module's state when it is built in or someone else's, else none.
 */
export function presetGlyph(kind: string, p: { name: string; user?: boolean }): ItemState | null {
  if (p.user) {
    if (publishing.status !== 'ready') return null;
    void publishing.plan;
    return publishing.presetState(kind, p.name);
  }
  const k = kindState(kind);
  return k === 'built-in' || k === 'from-others' ? k : null;
}
