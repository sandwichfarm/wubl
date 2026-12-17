/**
 * Test-only state for the headless header checks (tests/e2e/viewport.mjs). App imports this only when the build
 * runs with `--mode e2e`; `import.meta.env.MODE` is replaced at build time, so a production build has none of it.
 * It fakes a signed-in, read-only account and an open-song plan with N TO PUBLISH: nothing signs, nothing is sent.
 */
import { account } from '../nostr/account.svelte.ts';
import { publishing } from '../nostr/publishing.svelte.ts';
import { rollup } from '../nostr/states.ts';

export interface E2EHooks {
  /** Show the header as a signed-in account would, with `toPublish` drafts on the open song (0: no chip). */
  signIn(o: { name: string; toPublish: number }): void;
  signOut(): void;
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
    signOut() {
      publishing.plan = null;
      Object.assign(account, { status: 'idle', pubkey: null, npub: null, method: null, methodLabel: '', readOnly: false, profile: {} });
    },
  };
}
