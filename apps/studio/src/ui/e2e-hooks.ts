/**
 * Test-only state for the headless header checks (tests/e2e/viewport.mjs). App imports this only when the build
 * runs with `--mode e2e`; `import.meta.env.MODE` is replaced at build time, so a production build has none of it.
 * `signIn` fakes a signed-in, read-only account and an open-song plan with N TO PUBLISH: nothing signs, nothing is sent.
 * The rest (tests/e2e/nostr.mjs) seed the open song with a local module, a sample and a preset, and re-plan it.
 */
import { account } from '../nostr/account.svelte.ts';
import { publishing } from '../nostr/publishing.svelte.ts';
import { shown } from '../nostr/discover.svelte.ts';
import { rollup } from '../nostr/states.ts';
import { savePreset } from '../presets.ts';
import type { Store } from '../state.svelte.ts';

const studio = () => (window as unknown as { __wubl: Store }).__wubl;

export interface E2EHooks {
  /** Show the header as a signed-in account would, with `toPublish` drafts on the open song (0: no chip). */
  signIn(o: { name: string; toPublish: number }): void;
  signOut(): void;
  /** tests/e2e/nostr.mjs: put a local module (built from SDK code) on a track, a synthetic sample in a clip slot. */
  addModule(o: { name: string; code: string; track: number }): Promise<{ ok: boolean; kind?: string; reason?: string }>;
  addSample(o: { name: string; seconds: number; track: number; slot: number }): Promise<{ ok: boolean; id?: string; reason?: string }>;
  /** Keep (or overwrite) a user preset of a module kind. */
  savePreset(o: { kind: string; name: string; params: Record<string, number> }): string | null;
  /** Re-plan the open song now (no debounce). Resolves the number of rows that would send. */
  replan(): Promise<number>;
  /** The open song's plan rows: key, kind and state. */
  /** Every row DISCOVER lists, by key, not only those in view. */
  discoverRows(): string[];
  planRows(): { key: string; kind: string; state: string }[];
}

declare global { interface Window { __wublE2E?: E2EHooks } }

export function install() {
  window.__wublE2E = {
    signIn({ name, toPublish }) {
      Object.assign(account, {
        status: 'ready', pubkey: 'f'.repeat(64), npub: `npub1${'q'.repeat(58)}`, method: 'readonly', methodLabel: 'read-only',
        readOnly: true, profile: { name },
      });
      const parts = Array.from({ length: Math.max(0, toPublish - 1) }, (_, i) => ({ key: `part:${i}`, state: 'draft' as const }));
      const r = rollup(toPublish > 0 ? 'draft' : 'published', parts);
      publishing.plan = { items: [], rollup: r, totals: { items: r.toPublish, events: r.toPublish, files: 0, bytes: 0 } };
    },
    async addModule({ name, code, track }) {
      const [{ moduleHtml }, store] = [await import('../modules.ts'), studio()];
      const r = await store.loadBytes(moduleHtml(name, code), { title: name, track }) as { ok: boolean; kind?: string; reason?: string };
      return { ok: r.ok, kind: r.kind, reason: r.reason };
    },
    async addSample({ name, seconds, track, slot }) {
      const { putSample } = await import('../samples.ts');
      const sr = 48000, n = Math.round(seconds * sr), pcm = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) pcm[2 * i] = pcm[2 * i + 1] = 0.4 * Math.sin(2 * Math.PI * 220 * i / sr) * Math.exp(-4 * i / n);
      const put = await putSample(pcm, name);
      if (!put.ok) return { ok: false, reason: put.reason };
      const placed = await studio().placeSample(put.id, track, slot) as { ok: boolean; reason?: string };
      return { ok: placed.ok, id: put.id, reason: placed.reason };
    },
    savePreset({ kind, name, params }) { return savePreset(kind, name, params, undefined); },
    async replan() { return (await publishing.refresh())?.items.filter((i) => i.send).length ?? -1; },
    discoverRows() { return shown.model?.view.rows.map((r) => r.key) ?? []; },
    planRows() { return (publishing.plan?.items ?? []).map((i) => ({ key: i.key, kind: i.kind, state: i.state })); },
    signOut() {
      publishing.plan = null;
      Object.assign(account, { status: 'idle', pubkey: null, npub: null, method: null, methodLabel: '', readOnly: false, profile: {} });
    },
  };
}
