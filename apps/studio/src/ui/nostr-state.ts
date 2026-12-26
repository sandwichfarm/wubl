import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { BUNDLED_DEVICES } from '../generated/devices.ts';
import { lineage } from '../modules.ts';
import { isLocalKind, localKind, parseLocalKind } from '../module-kind.ts';
import { moduleKeys, moduleRoot, signedOutState } from '../nostr/derive.ts';
import { assetKey } from '../nostr/ledger.ts';
import { publishing } from '../nostr/publishing.svelte.ts';
import type { ItemState } from '../nostr/states.ts';

const BUILT_IN = new Set(BUNDLED_DEVICES.map((d) => d.id));

/** Each local kind's parents (newest first), loaded once: kinds are content addresses, so a lineage never changes. */
const parentsOf = new SvelteMap<string, readonly string[]>();
const asked = new Set<string>();
function parents(kind: string): readonly string[] {
  const got = parentsOf.get(kind);
  if (got) return got;
  if (!asked.has(kind)) {
    asked.add(kind);
    void lineage(kind).then((l) => parentsOf.set(kind, l.slice(1).map((v) => v.kind)), () => parentsOf.set(kind, []));
  }
  return [];
}

/** The kind a local module's lineage is filed under (its root version); other kinds unchanged. */
export function rootKind(kind: string): string {
  if (!isLocalKind(kind)) return kind;
  const root = moduleRoot(kind, parents(kind));
  return root ? localKind(root, parseLocalKind(kind)) : kind;
}

/** Asset keys any account on this device published (for signed-out glyphs); reloaded when the session changes. */
const deviceKnown = new SvelteSet<string>();
let loadedFor: string | null = null;
function device(): ReadonlySet<string> {
  const status = publishing.status;
  if (loadedFor !== status) {
    loadedFor = status;
    void Promise.all([import('../nostr/project-assets.ts'), import('../nostr/ledger.ts')])
      .then(([pa, { Ledger }]) => Ledger.deviceKeys(pa.idbNostrKV()))
      .then((keys) => { for (const k of keys) deviceKnown.add(k); }, () => {});
  }
  return deviceKnown;
}

const signedIn = () => publishing.status === 'ready';

/**
 * A module kind's publishing state: built-in ids, local `sha256:` modules (from the ledger by lineage, so a patched
 * published module shows MODIFIED), anything else is someone else's. Signed out: see derive.ts `signedOutState`.
 */
export function kindState(kind: string): ItemState | null {
  if (BUILT_IN.has(kind)) return 'built-in';
  if (!isLocalKind(kind)) return 'from-others';
  const ps = parents(kind);
  return signedIn() ? publishing.moduleState(kind, ps) : signedOutState('draft', moduleKeys(kind, ps), device());
}

/** A sample in the Browser. */
export function sampleGlyph(id: string): ItemState | null {
  return signedIn() ? publishing.sampleState(id) : signedOutState('draft', [assetKey.sample(id)], device());
}

/**
 * A preset's state in the PARAMS list. Yours come from the ledger (`plan` is read so MODIFIED follows edits), keyed by
 * the module's lineage root; signed out, by the signed-out rule. Factory presets share their module's state when it
 * is built in or someone else's, else none.
 */
export function presetGlyph(kind: string, p: { name: string; user?: boolean }): ItemState | null {
  if (p.user) {
    const root = rootKind(kind);
    if (!signedIn()) return signedOutState('draft', [...new Set([assetKey.preset(root, p.name), assetKey.preset(kind, p.name)])], device());
    void publishing.plan;
    return publishing.presetState(root, p.name);
  }
  const k = kindState(kind);
  return k === 'built-in' || k === 'from-others' ? k : null;
}
